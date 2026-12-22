#!/usr/bin/env python3
"""Tier B1: Frozen Pretrained NV-KERMT-70M-v2-1 + Residual MLP Head.

Two stages (both idempotent / resumable):
  Stage 1 (--stage extract | all):
    Extract 3,400-dim frozen pretrained KERMT v2.1 embeddings ONCE for all unique
    molecules across all 22 TDC ADMET endpoints using kermt/main.py fingerprint
    (dual-view GNN 3,200-dim + rdkit_2d_normalized_cuik_molmaker 200-dim).
    Saves compact compressed .npz lookup table for reuse by Tier B1 & Tier A2.

  Stage 2 (--stage train | all):
    For each of the 22 TDC ADMET endpoints:
      - ResidualTaskHead (Linear -> BatchNorm1d -> ReLU -> Dropout,
        depth in {3, 4}, skip-concatenation of input embedding into final Linear).
      - Strictly leak-free 5-fold Murcko scaffold CV over train_val.
      - Target transforms & loss aligned to TDC metrics:
          * Classification (13): BCEWithLogitsLoss
          * Skewed PK regression (4: vdss, half_life, clearance_hep, clearance_mic):
            log10(y + shift + 1) + standardized L1Loss (MAE)
          * Other regression (5): standardized L1Loss (MAE)
      - AdamW (weight_decay=1e-4), 5-epoch linear warmup + cosine decay, 30 epochs.
      - Sweep 6 head configs on seed-1 5-fold scaffold CV, pick best strictly by
        OOF TDC metric (zero test peeking), then train 5-fold scaffold ensembles
        for all 5 TDC seeds (1..5) and evaluate via group.evaluate_many.
      - Also compute strictly leak-free OOF blend with existing single-task KERMT
        predictions from results/single/<endpoint>/seed_{s}/oof_and_test_embeddings.npz.
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import os
import subprocess
import sys
import time
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd
import torch
import torch.nn as nn
from rdkit import Chem, RDLogger
from rdkit.Chem.Scaffolds import MurckoScaffold
from scipy.special import expit, logit
from scipy.stats import spearmanr
from sklearn.metrics import average_precision_score, mean_absolute_error, roc_auc_score
from torch.utils.data import DataLoader, TensorDataset

RDLogger.DisableLog("rdApp.*")

LOG10_PK_ENDPOINTS = {
    "vdss_lombardo",
    "half_life_obach",
    "clearance_hepatocyte_az",
    "clearance_microsome_az",
}


@dataclass(frozen=True)
class EndpointSpec:
    name: str
    dataset_type: str  # "classification" | "regression"
    tdc_metric: str    # "roc-auc" | "pr-auc" | "mae" | "spearman"


ENDPOINTS_22: tuple[EndpointSpec, ...] = (
    # Absorption (6)
    EndpointSpec("caco2_wang", "regression", "mae"),
    EndpointSpec("hia_hou", "classification", "roc-auc"),
    EndpointSpec("pgp_broccatelli", "classification", "roc-auc"),
    EndpointSpec("bioavailability_ma", "classification", "roc-auc"),
    EndpointSpec("lipophilicity_astrazeneca", "regression", "mae"),
    EndpointSpec("solubility_aqsoldb", "regression", "mae"),
    # Distribution (3)
    EndpointSpec("bbb_martins", "classification", "roc-auc"),
    EndpointSpec("ppbr_az", "regression", "mae"),
    EndpointSpec("vdss_lombardo", "regression", "spearman"),
    # Metabolism (6)
    EndpointSpec("cyp2d6_veith", "classification", "pr-auc"),
    EndpointSpec("cyp3a4_veith", "classification", "pr-auc"),
    EndpointSpec("cyp2c9_veith", "classification", "pr-auc"),
    EndpointSpec("cyp2d6_substrate_carbonmangels", "classification", "pr-auc"),
    EndpointSpec("cyp3a4_substrate_carbonmangels", "classification", "roc-auc"),
    EndpointSpec("cyp2c9_substrate_carbonmangels", "classification", "pr-auc"),
    # Excretion (3)
    EndpointSpec("half_life_obach", "regression", "spearman"),
    EndpointSpec("clearance_hepatocyte_az", "regression", "spearman"),
    EndpointSpec("clearance_microsome_az", "regression", "spearman"),
    # Toxicity (4)
    EndpointSpec("ld50_zhu", "regression", "mae"),
    EndpointSpec("herg", "classification", "roc-auc"),
    EndpointSpec("ames", "classification", "roc-auc"),
    EndpointSpec("dili", "classification", "roc-auc"),
)

# 6-config grid spanning a broad hyperparameter space adapted to 3,400-dim KERMT
HEAD_CONFIGS: list[dict] = [
    {"name": "h512_d3_do010_lr3e4",  "hidden_dim": 512,  "depth": 3, "dropout": 0.10, "lr": 3e-4, "combine": True},
    {"name": "h512_d4_do020_lr5e4",  "hidden_dim": 512,  "depth": 4, "dropout": 0.20, "lr": 5e-4, "combine": True},
    {"name": "h1024_d3_do015_lr3e4", "hidden_dim": 1024, "depth": 3, "dropout": 0.15, "lr": 3e-4, "combine": True},
    {"name": "h1024_d4_do025_lr3e4", "hidden_dim": 1024, "depth": 4, "dropout": 0.25, "lr": 3e-4, "combine": True},
    {"name": "h512_d3_do025_lr1e3",  "hidden_dim": 512,  "depth": 3, "dropout": 0.25, "lr": 1e-3, "combine": True},
    {"name": "h1024_d3_do030_lr1e4", "hidden_dim": 1024, "depth": 3, "dropout": 0.30, "lr": 1e-4, "combine": True},
]


def set_seed(seed: int) -> None:
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)


def valid_smiles_mask(smiles: list[str]) -> np.ndarray:
    mask = np.zeros(len(smiles), dtype=bool)
    for i, s in enumerate(smiles):
        mol = Chem.MolFromSmiles(s) if s else None
        if mol is not None and mol.GetNumHeavyAtoms() > 0:
            mask[i] = True
    return mask


def compute_metric(y_true: np.ndarray, y_pred: np.ndarray, tdc_metric: str) -> float:
    """Returns metric value (higher is better for roc-auc/pr-auc/spearman; lower for mae)."""
    y_true = np.asarray(y_true, dtype=np.float64)
    y_pred = np.asarray(y_pred, dtype=np.float64)
    if tdc_metric == "roc-auc":
        if len(np.unique(y_true)) < 2:
            return 0.5
        return float(roc_auc_score(y_true, y_pred))
    if tdc_metric == "pr-auc":
        if len(np.unique(y_true)) < 2:
            return 0.0
        return float(average_precision_score(y_true, y_pred))
    if tdc_metric == "spearman":
        r = spearmanr(y_true, y_pred).statistic
        return float(r) if np.isfinite(r) else 0.0
    if tdc_metric == "mae":
        return float(mean_absolute_error(y_true, y_pred))
    raise ValueError(f"Unknown metric: {tdc_metric}")


def metric_score_for_selection(val: float, tdc_metric: str) -> float:
    """Higher is always better for model/config selection."""
    return -val if tdc_metric == "mae" else val


# ---------------------------------------------------------------------------
# Stage 1: Extract frozen pretrained KERMT v2.1 embeddings for all 22 endpoints
# ---------------------------------------------------------------------------

def extract_all_pretrained_embeddings(
    *,
    tdc_data_dir: Path,
    kermt_repo: Path,
    backbone: Path,
    out_npz: Path,
) -> Path:
    if out_npz.is_file():
        try:
            z = np.load(out_npz, allow_pickle=False)
            if (
                "smiles" in z
                and "embeddings" in z
                and z["embeddings"].ndim == 2
                and z["embeddings"].shape[0] == len(z["smiles"])
            ):
                print(
                    f"[Stage 1] Reusing existing pretrained embeddings: {out_npz} "
                    f"shape={z['embeddings'].shape}",
                    flush=True,
                )
                return out_npz
        except Exception as exc:
            print(f"[Stage 1] Existing {out_npz} unreadable ({exc}); regenerating.", flush=True)

    from tdc.benchmark_group import admet_group

    t0 = time.perf_counter()
    group = admet_group(path=str(tdc_data_dir))
    unique_smiles: set[str] = set()
    for spec in ENDPOINTS_22:
        bm = group.get(spec.name)
        for s in bm["train_val"]["Drug"].astype(str).tolist():
            unique_smiles.add(s)
        for s in bm["test"]["Drug"].astype(str).tolist():
            unique_smiles.add(s)

    smiles_list = sorted(unique_smiles)
    valid = valid_smiles_mask(smiles_list)
    n_total = len(smiles_list)
    n_valid = int(valid.sum())
    n_invalid = n_total - n_valid
    print(
        f"[Stage 1] Collected {n_total:,} unique SMILES across 22 endpoints "
        f"({n_valid:,} valid, {n_invalid} invalid -> zero rows)",
        flush=True,
    )

    out_npz.parent.mkdir(parents=True, exist_ok=True)
    tmp_csv = out_npz.parent / "_tmp_all22_valid.csv"
    tmp_fp = out_npz.parent / "_tmp_all22_valid_fp.npz"
    fp_smiles = [s for s, v in zip(smiles_list, valid) if v]
    pd.DataFrame({"smiles": fp_smiles}).to_csv(tmp_csv, index=False)

    env = os.environ.copy()
    env.setdefault("PYTHONNOUSERSITE", "1")
    argv = [
        sys.executable, "-u", str(kermt_repo / "main.py"), "fingerprint",
        "--data_path", str(tmp_csv),
        "--output_path", str(tmp_fp),
        "--checkpoint_path", str(backbone),
        "--fingerprint_source", "both",
        "--features_generator", "rdkit_2d_normalized_cuik_molmaker",
        "--use_cuikmolmaker_featurization",
        "--no_features_scaling",
    ]
    print(f"[Stage 1] Running: {' '.join(argv)}", flush=True)
    subprocess.run(argv, cwd=str(kermt_repo), env=env, check=True)

    raw = np.load(tmp_fp)
    fps = np.asarray(raw["fps"], dtype=np.float32)
    if fps.shape[0] != n_valid:
        raise RuntimeError(f"Expected {n_valid} fingerprint rows, got {fps.shape[0]}")

    n_nonfinite = int((~np.isfinite(fps)).sum())
    if n_nonfinite > 0:
        print(f"[Stage 1] Replacing {n_nonfinite} non-finite values with 0.0", flush=True)
        fps = np.nan_to_num(fps, nan=0.0, posinf=0.0, neginf=0.0)

    full = np.zeros((n_total, fps.shape[1]), dtype=np.float32)
    full[valid] = fps

    tmp_out = out_npz.with_suffix(".tmp.npz")
    np.savez_compressed(
        tmp_out,
        smiles=np.asarray(smiles_list),
        valid=valid,
        embeddings=full,
    )
    os.replace(tmp_out, out_npz)
    tmp_csv.unlink(missing_ok=True)
    tmp_fp.unlink(missing_ok=True)

    dt = time.perf_counter() - t0
    size_mb = out_npz.stat().st_size / (1024 * 1024)
    print(
        f"[Stage 1] Saved {out_npz} shape={full.shape} ({size_mb:.1f} MB) in {dt:.1f}s",
        flush=True,
    )
    return out_npz


# ---------------------------------------------------------------------------
# Stage 2: ResidualTaskHead + 5-fold Murcko Scaffold CV
# ---------------------------------------------------------------------------

class ResidualTaskHead(nn.Module):
    """Residual task head generalized to arbitrary input_dim (3,400 for KERMT).

    depth=3 -> 2 dense+BN+ReLU+Dropout blocks + skip-concat(h, x) -> Linear
    depth=4 -> 3 dense+BN+ReLU+Dropout blocks + skip-concat(h, x) -> Linear
    """

    def __init__(
        self,
        input_dim: int,
        hidden_dim: int = 512,
        depth: int = 3,
        dropout: float = 0.1,
        combine: bool = True,
    ) -> None:
        super().__init__()
        n_hidden = max(1, depth - 1)
        blocks = []
        in_d = input_dim
        for _ in range(n_hidden):
            blocks.append(
                nn.Sequential(
                    nn.Linear(in_d, hidden_dim),
                    nn.BatchNorm1d(hidden_dim),
                    nn.ReLU(inplace=True),
                    nn.Dropout(dropout),
                )
            )
            in_d = hidden_dim
        self.blocks = nn.ModuleList(blocks)
        self.combine = combine
        final_in = (hidden_dim + input_dim) if combine else hidden_dim
        self.final_dense = nn.Linear(final_in, 1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        orig = x
        h = x
        for blk in self.blocks:
            h = blk(h)
        if self.combine:
            h = torch.cat((h, orig), dim=1)
        return self.final_dense(h).squeeze(-1)


def murcko_scaffold_smiles(smi: str) -> str:
    mol = Chem.MolFromSmiles(smi) if smi else None
    if mol is None:
        return f"__invalid__{smi}"
    try:
        scaf = MurckoScaffold.MurckoScaffoldSmiles(mol=mol, includeChirality=False)
        return scaf if scaf else f"__acyclic__{Chem.MolToSmiles(mol)}"
    except Exception:
        return f"__err__{smi}"


def make_scaffold_folds(
    smiles: list[str],
    y: np.ndarray,
    dataset_type: str,
    n_folds: int,
    seed: int,
) -> list[tuple[np.ndarray, np.ndarray]]:
    """Deterministic seed-varied balanced Murcko scaffold k-fold split."""
    rng = np.random.RandomState(seed * 1009 + 17)
    scaf_to_idx: dict[str, list[int]] = defaultdict(list)
    for i, s in enumerate(smiles):
        scaf_to_idx[murcko_scaffold_smiles(s)].append(i)

    groups = list(scaf_to_idx.values())
    rng.shuffle(groups)
    groups.sort(key=lambda g: len(g) + rng.uniform(0.0, 0.5), reverse=True)

    folds: list[list[int]] = [[] for _ in range(n_folds)]
    fold_pos = np.zeros(n_folds, dtype=np.float64)
    fold_cnt = np.zeros(n_folds, dtype=np.float64)

    for grp in groups:
        if dataset_type == "classification":
            grp_pos = float(np.sum(y[grp]))
            if grp_pos > 0:
                target = int(np.argmin(fold_cnt + 0.5 * fold_pos))
            else:
                target = int(np.argmin(fold_cnt))
            fold_pos[target] += grp_pos
        else:
            target = int(np.argmin(fold_cnt))
        folds[target].extend(grp)
        fold_cnt[target] += len(grp)

    n = len(smiles)
    all_idx = np.arange(n)
    splits: list[tuple[np.ndarray, np.ndarray]] = []
    for k in range(n_folds):
        va_idx = np.array(sorted(folds[k]), dtype=np.int64)
        tr_mask = np.ones(n, dtype=bool)
        tr_mask[va_idx] = False
        tr_idx = all_idx[tr_mask]
        splits.append((tr_idx, va_idx))
    return splits


class TargetTransform:
    """Fit strictly on training fold targets; handles log10(y+shift+1) + standardization."""

    def __init__(self, dataset_type: str, use_log10: bool) -> None:
        self.dataset_type = dataset_type
        self.use_log10 = use_log10
        self.shift = 0.0
        self.mean = 0.0
        self.std = 1.0

    def fit_transform(self, y: np.ndarray) -> np.ndarray:
        y = np.asarray(y, dtype=np.float64)
        if self.dataset_type == "classification":
            return y.astype(np.float32)
        if self.use_log10:
            min_y = float(np.min(y))
            self.shift = max(0.0, -min_y)
            y_t = np.log10(np.maximum(y + self.shift, 0.0) + 1.0)
        else:
            y_t = y
        self.mean = float(np.mean(y_t))
        self.std = float(np.std(y_t))
        if not np.isfinite(self.std) or self.std < 1e-8:
            self.std = 1.0
        return ((y_t - self.mean) / self.std).astype(np.float32)

    def inverse_transform(self, y_pred: np.ndarray) -> np.ndarray:
        y_pred = np.asarray(y_pred, dtype=np.float64)
        if self.dataset_type == "classification":
            return y_pred
        y_t = y_pred * self.std + self.mean
        if self.use_log10:
            return np.power(10.0, np.clip(y_t, -10.0, 10.0)) - 1.0 - self.shift
        return y_t


def fit_standardizer(X_tr: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    mean = X_tr.mean(axis=0, dtype=np.float64).astype(np.float32)
    std = X_tr.std(axis=0, dtype=np.float64).astype(np.float32)
    std[std < 1e-6] = 1.0
    return mean, std


def apply_standardizer(X: np.ndarray, mean: np.ndarray, std: np.ndarray) -> np.ndarray:
    return np.clip((X - mean) / std, -10.0, 10.0).astype(np.float32)


def train_one_fold(
    *,
    X_tr: np.ndarray,
    y_tr: np.ndarray,
    X_va: np.ndarray,
    y_va_raw: np.ndarray,
    X_te: np.ndarray | None,
    spec: EndpointSpec,
    cfg: dict,
    epochs: int,
    warmup: int,
    seed: int,
    device: torch.device,
) -> tuple[np.ndarray, np.ndarray | None, float]:
    """Train one ResidualTaskHead fold; return (va_raw_or_logits, te_raw_or_logits, best_val_metric)."""
    set_seed(seed)
    use_log10 = spec.name in LOG10_PK_ENDPOINTS
    mean, std = fit_standardizer(X_tr)
    X_tr_s = apply_standardizer(X_tr, mean, std)
    X_va_s = apply_standardizer(X_va, mean, std)
    X_te_s = apply_standardizer(X_te, mean, std) if X_te is not None else None

    t_tf = TargetTransform(spec.dataset_type, use_log10)
    y_tr_t = t_tf.fit_transform(y_tr)

    batch_size = 32 if len(X_tr_s) <= 3000 else 64
    drop_last = (len(X_tr_s) > batch_size) and (len(X_tr_s) % batch_size == 1)

    tr_ds = TensorDataset(torch.from_numpy(X_tr_s), torch.from_numpy(y_tr_t))
    tr_loader = DataLoader(tr_ds, batch_size=batch_size, shuffle=True, drop_last=drop_last)

    X_va_t = torch.from_numpy(X_va_s).to(device)
    X_te_t = torch.from_numpy(X_te_s).to(device) if X_te_s is not None else None

    model = ResidualTaskHead(
        input_dim=X_tr_s.shape[1],
        hidden_dim=cfg["hidden_dim"],
        depth=cfg["depth"],
        dropout=cfg["dropout"],
        combine=cfg["combine"],
    ).to(device)

    optimizer = torch.optim.AdamW(model.parameters(), lr=cfg["lr"], weight_decay=1e-4)
    loss_fn = nn.BCEWithLogitsLoss() if spec.dataset_type == "classification" else nn.L1Loss()

    def lr_lambda(ep: int) -> float:
        if ep < warmup:
            return float(ep + 1) / float(max(1, warmup))
        progress = float(ep - warmup) / float(max(1, epochs - warmup))
        return 0.5 * (1.0 + math.cos(math.pi * progress))

    scheduler = torch.optim.lr_scheduler.LambdaLR(optimizer, lr_lambda=lr_lambda)

    best_sel = -float("inf")
    best_metric = float("nan")
    best_state = None

    for ep in range(epochs):
        model.train()
        for bx, by in tr_loader:
            bx = bx.to(device, non_blocking=True)
            by = by.to(device, non_blocking=True)
            optimizer.zero_grad(set_to_none=True)
            out = model(bx)
            loss = loss_fn(out, by)
            loss.backward()
            optimizer.step()
        scheduler.step()

        model.eval()
        with torch.no_grad():
            va_out = model(X_va_t).detach().cpu().numpy().astype(np.float64)
        if spec.dataset_type == "classification":
            va_eval = expit(va_out)
        else:
            va_eval = t_tf.inverse_transform(va_out)
        m = compute_metric(y_va_raw, va_eval, spec.tdc_metric)
        sel = metric_score_for_selection(m, spec.tdc_metric)
        if sel > best_sel:
            best_sel = sel
            best_metric = m
            best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}

    if best_state is not None:
        model.load_state_dict(best_state)
    model.eval()
    with torch.no_grad():
        va_final = model(X_va_t).detach().cpu().numpy().astype(np.float64)
        te_final = model(X_te_t).detach().cpu().numpy().astype(np.float64) if X_te_t is not None else None

    if spec.dataset_type == "regression":
        va_final = t_tf.inverse_transform(va_final)
        if te_final is not None:
            te_final = t_tf.inverse_transform(te_final)

    return va_final, te_final, best_metric


def eval_config_cv(
    *,
    X_tv: np.ndarray,
    y_tv: np.ndarray,
    X_te: np.ndarray | None,
    splits: list[tuple[np.ndarray, np.ndarray]],
    spec: EndpointSpec,
    cfg: dict,
    epochs: int,
    warmup: int,
    base_seed: int,
    device: torch.device,
) -> tuple[np.ndarray, np.ndarray | None, float]:
    """Run 5-fold scaffold CV for one config. Returns (oof_preds, test_preds, oof_metric)."""
    oof_raw = np.zeros(len(y_tv), dtype=np.float64)
    te_folds: list[np.ndarray] = []
    for f_idx, (tr_idx, va_idx) in enumerate(splits):
        va_out, te_out, _ = train_one_fold(
            X_tr=X_tv[tr_idx],
            y_tr=y_tv[tr_idx],
            X_va=X_tv[va_idx],
            y_va_raw=y_tv[va_idx],
            X_te=X_te,
            spec=spec,
            cfg=cfg,
            epochs=epochs,
            warmup=warmup,
            seed=base_seed * 31 + f_idx * 7 + 13,
            device=device,
        )
        oof_raw[va_idx] = va_out
        if te_out is not None:
            te_folds.append(te_out)

    if spec.dataset_type == "classification":
        oof_pred = expit(oof_raw)
        te_pred = expit(np.mean(np.stack(te_folds, axis=0), axis=0)) if te_folds else None
    else:
        oof_pred = oof_raw
        te_pred = np.mean(np.stack(te_folds, axis=0), axis=0) if te_folds else None

    oof_metric = compute_metric(y_tv, oof_pred, spec.tdc_metric)
    return oof_pred, te_pred, oof_metric


def _blend_pair(a: np.ndarray, b: np.ndarray, w: float, spec: EndpointSpec) -> np.ndarray:
    """Blend w * a + (1 - w) * b in the appropriate space."""
    if spec.dataset_type == "classification":
        la = logit(np.clip(a, 1e-6, 1.0 - 1e-6))
        lb = logit(np.clip(b, 1e-6, 1.0 - 1e-6))
        return expit(w * la + (1.0 - w) * lb)
    if spec.name in LOG10_PK_ENDPOINTS:
        la = np.log10(np.maximum(a, 0.0) + 1.0)
        lb = np.log10(np.maximum(b, 0.0) + 1.0)
        return np.power(10.0, w * la + (1.0 - w) * lb) - 1.0
    return w * a + (1.0 - w) * b


def run_endpoint(
    *,
    spec: EndpointSpec,
    group,
    smi_to_idx: dict[str, int],
    emb_matrix: np.ndarray,
    single_results_dir: Path,
    out_dir: Path,
    epochs: int,
    warmup: int,
    n_folds: int,
    device: torch.device,
) -> dict:
    ep_dir = out_dir / spec.name
    ep_dir.mkdir(parents=True, exist_ok=True)
    res_json = ep_dir / "results.json"

    t0 = time.perf_counter()
    bm = group.get(spec.name)
    test_df = bm["test"].reset_index(drop=True)
    test_smiles = test_df["Drug"].astype(str).tolist()
    X_te = emb_matrix[[smi_to_idx[s] for s in test_smiles]]

    # Step 1: Config selection strictly on seed-1 5-fold Murcko scaffold CV (no test set!)
    tr1, va1 = group.get_train_valid_split(benchmark=spec.name, split_type="default", seed=1)
    tv1 = pd.concat([tr1, va1], ignore_index=True)
    tv1_smiles = tv1["Drug"].astype(str).tolist()
    tv1_y = tv1["Y"].to_numpy(dtype=np.float64)
    X_tv1 = emb_matrix[[smi_to_idx[s] for s in tv1_smiles]]
    splits1 = make_scaffold_folds(tv1_smiles, tv1_y, spec.dataset_type, n_folds, seed=1)

    sweep_log: list[dict] = []
    best_cfg = HEAD_CONFIGS[0]
    best_sel = -float("inf")
    for cfg_idx, cfg in enumerate(HEAD_CONFIGS):
        _, _, m = eval_config_cv(
            X_tv=X_tv1,
            y_tv=tv1_y,
            X_te=None,
            splits=splits1,
            spec=spec,
            cfg=cfg,
            epochs=epochs,
            warmup=warmup,
            base_seed=100 + cfg_idx,
            device=device,
        )
        sel = metric_score_for_selection(m, spec.tdc_metric)
        sweep_log.append({"config": cfg["name"], "oof_metric": round(m, 6)})
        if sel > best_sel:
            best_sel = sel
            best_cfg = cfg

    # Step 2: Train 5-fold scaffold CV ensemble for each TDC seed 1..5 using best_cfg
    preds_list: list[dict[str, np.ndarray]] = []
    blend_preds_list: list[dict[str, np.ndarray]] = []
    single_preds_list: list[dict[str, np.ndarray]] = []
    per_seed: dict[str, dict] = {}
    blend_available = True

    for seed in (1, 2, 3, 4, 5):
        tr_df, va_df = group.get_train_valid_split(benchmark=spec.name, split_type="default", seed=seed)
        tv_df = pd.concat([tr_df, va_df], ignore_index=True)
        tv_smiles = tv_df["Drug"].astype(str).tolist()
        tv_y = tv_df["Y"].to_numpy(dtype=np.float64)
        X_tv = emb_matrix[[smi_to_idx[s] for s in tv_smiles]]
        splits = make_scaffold_folds(tv_smiles, tv_y, spec.dataset_type, n_folds, seed=seed)

        oof_pred, te_pred, oof_m = eval_config_cv(
            X_tv=X_tv,
            y_tv=tv_y,
            X_te=X_te,
            splits=splits,
            spec=spec,
            cfg=best_cfg,
            epochs=epochs,
            warmup=warmup,
            base_seed=1000 + seed * 10,
            device=device,
        )
        assert te_pred is not None
        ev = group.evaluate({spec.name: te_pred})
        preds_list.append({spec.name: te_pred})

        seed_info: dict = {
            "oof_metric": round(oof_m, 6),
            "test_eval": ev,
        }

        # Strictly leak-free OOF blend with single-task KERMT if available
        st_npz = single_results_dir / spec.name / f"seed_{seed}" / "oof_and_test_embeddings.npz"
        if st_npz.is_file():
            z = np.load(st_npz, allow_pickle=False)
            st_tv_smiles = [str(x) for x in z["tv_smiles"].tolist()]
            st_oof = np.asarray(z["oof_preds"], dtype=np.float64)
            st_te = np.asarray(z["test_preds"], dtype=np.float64)
            if st_tv_smiles == tv_smiles and len(st_te) == len(test_smiles):
                best_w = 0.5
                best_b_sel = -float("inf")
                best_b_oof = float("nan")
                for w in np.linspace(0.0, 1.0, 21):
                    b_oof = _blend_pair(oof_pred, st_oof, float(w), spec)
                    bm_val = compute_metric(tv_y, b_oof, spec.tdc_metric)
                    b_sel = metric_score_for_selection(bm_val, spec.tdc_metric)
                    if b_sel > best_b_sel:
                        best_b_sel = b_sel
                        best_b_oof = bm_val
                        best_w = float(w)
                b_te = _blend_pair(te_pred, st_te, best_w, spec)
                b_ev = group.evaluate({spec.name: b_te})
                blend_preds_list.append({spec.name: b_te})
                single_preds_list.append({spec.name: st_te})
                seed_info["blend_w_resmlp"] = round(best_w, 3)
                seed_info["blend_oof_metric"] = round(best_b_oof, 6)
                seed_info["blend_test_eval"] = b_ev
            else:
                blend_available = False
        else:
            blend_available = False

        np.savez_compressed(
            ep_dir / f"seed_{seed}_preds.npz",
            tv_smiles=np.asarray(tv_smiles),
            tv_y=tv_y,
            oof_preds=oof_pred,
            test_smiles=np.asarray(test_smiles),
            test_preds=te_pred,
        )
        per_seed[str(seed)] = seed_info

    ev_many = group.evaluate_many(preds_list)
    summary: dict = {
        "endpoint": spec.name,
        "dataset_type": spec.dataset_type,
        "tdc_metric": spec.tdc_metric,
        "use_log10_target": spec.name in LOG10_PK_ENDPOINTS,
        "best_config": best_cfg,
        "sweep_seed1_oof": sweep_log,
        "evaluate_many": ev_many,
        "per_seed": per_seed,
        "elapsed_seconds": round(time.perf_counter() - t0, 2),
    }

    if blend_available and len(blend_preds_list) == 5:
        summary["single_kermt_evaluate_many"] = group.evaluate_many(single_preds_list)
        summary["blend_evaluate_many"] = group.evaluate_many(blend_preds_list)

    res_json.write_text(json.dumps(summary, indent=2) + "\n")

    score_res = ev_many[spec.name]
    msg = (
        f"[{spec.name:30s}] cfg={best_cfg['name']} "
        f"ResMLP={score_res[0]:.4f}+/-{score_res[1]:.4f}"
    )
    if "blend_evaluate_many" in summary:
        st_s = summary["single_kermt_evaluate_many"][spec.name]
        bl_s = summary["blend_evaluate_many"][spec.name]
        msg += f" | Single={st_s[0]:.4f}+/-{st_s[1]:.4f} | Blend={bl_s[0]:.4f}+/-{bl_s[1]:.4f}"
    msg += f" ({summary['elapsed_seconds']:.1f}s)"
    print(msg, flush=True)
    return summary


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--stage", choices=["extract", "train", "all"], default="all")
    ap.add_argument("--work-dir", type=Path, default=Path(os.environ.get("PARETOADMET_ROOT", ".")))
    ap.add_argument("--kermt-repo", type=Path, default=Path(os.environ.get("PARETOADMET_ROOT", "."), "kermt"))
    ap.add_argument(
        "--backbone",
        type=Path,
        default=Path(os.environ.get("PARETOADMET_ROOT", "."), "models/NV-KERMT-70M-v2-1/kermt_contrastive_v2.1.pt"),
    )
    ap.add_argument("--tdc-data-dir", type=Path, default=Path(os.environ.get("PARETOADMET_ROOT", "."), "tdc_data"))
    ap.add_argument(
        "--emb-npz",
        type=Path,
        default=Path(os.environ.get("PARETOADMET_ROOT", "."), "results/v2/pretrained_kermt_emb/kermt_v21_pretrained_3400.npz"),
    )
    ap.add_argument(
        "--out-dir",
        type=Path,
        default=Path(os.environ.get("PARETOADMET_ROOT", "."), "results/v2/frozen_resmlp"),
    )
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--warmup", type=int, default=5)
    ap.add_argument("--n-folds", type=int, default=5)
    ap.add_argument("--endpoints", nargs="*", default=None, help="Optional subset of endpoint names")
    args = ap.parse_args()

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"Device: {device} (cuda_available={torch.cuda.is_available()})", flush=True)
    if torch.cuda.is_available():
        print(f"GPU: {torch.cuda.get_device_name(0)}", flush=True)

    if args.stage in ("extract", "all"):
        extract_all_pretrained_embeddings(
            tdc_data_dir=args.tdc_data_dir,
            kermt_repo=args.kermt_repo,
            backbone=args.backbone,
            out_npz=args.emb_npz,
        )

    if args.stage == "extract":
        return 0

    from tdc.benchmark_group import admet_group

    print(f"[Stage 2] Loading pretrained embeddings from {args.emb_npz}...", flush=True)
    z = np.load(args.emb_npz, allow_pickle=False)
    smiles_arr = [str(s) for s in z["smiles"].tolist()]
    emb_matrix = np.asarray(z["embeddings"], dtype=np.float32)
    smi_to_idx = {s: i for i, s in enumerate(smiles_arr)}
    print(f"[Stage 2] Loaded {len(smi_to_idx):,} embeddings of dim {emb_matrix.shape[1]}", flush=True)

    group = admet_group(path=str(args.tdc_data_dir))
    single_dir = args.work_dir / "results" / "single"
    args.out_dir.mkdir(parents=True, exist_ok=True)

    specs = list(ENDPOINTS_22)
    if args.endpoints:
        wanted = set(args.endpoints)
        specs = [s for s in specs if s.name in wanted]

    all_summaries: list[dict] = []
    for spec in specs:
        s = run_endpoint(
            spec=spec,
            group=group,
            smi_to_idx=smi_to_idx,
            emb_matrix=emb_matrix,
            single_results_dir=single_dir,
            out_dir=args.out_dir,
            epochs=args.epochs,
            warmup=args.warmup,
            n_folds=args.n_folds,
            device=device,
        )
        all_summaries.append(s)

    (args.out_dir / "summary_all22.json").write_text(json.dumps(all_summaries, indent=2) + "\n")
    csv_path = args.out_dir / "summary_all22.csv"
    with csv_path.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow([
            "endpoint", "metric", "best_config",
            "resmlp_mean", "resmlp_std",
            "single_mean", "single_std",
            "blend_mean", "blend_std",
            "elapsed_s",
        ])
        for s in all_summaries:
            ep = s["endpoint"]
            rm = s["evaluate_many"][ep]
            st = s.get("single_kermt_evaluate_many", {}).get(ep, [None, None])
            bl = s.get("blend_evaluate_many", {}).get(ep, [None, None])
            w.writerow([
                ep, s["tdc_metric"], s["best_config"]["name"],
                f"{rm[0]:.4f}", f"{rm[1]:.4f}",
                f"{st[0]:.4f}" if st[0] is not None else "",
                f"{st[1]:.4f}" if st[1] is not None else "",
                f"{bl[0]:.4f}" if bl[0] is not None else "",
                f"{bl[1]:.4f}" if bl[1] is not None else "",
                s["elapsed_seconds"],
            ])
    print(f"[Stage 2] Done! Wrote {csv_path}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
