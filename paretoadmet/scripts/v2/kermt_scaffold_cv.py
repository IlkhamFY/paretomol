#!/usr/bin/env python3
"""GPU KERMT-70M pipeline with per-seed Bemis-Murcko scaffold 5-fold CV for all 22 TDC ADMET endpoints.

Fixes Bug #1 from the ParetoADMET audit: replaces random StratifiedKFold/KFold
internal CV with deterministic per-seed Bemis-Murcko scaffold 5-fold CV matching
frozen_kermt_resmlp.py and maplight_v2_scaffold.py identically.

Protocol guarantees:
- Official TDC scaffold splits via admet_group.get & get_train_valid_split (seeds 1..5).
- Per-seed Bemis-Murcko scaffold 5-fold CV on train_val (never across TDC seeds).
- Checkpoint selection on validation metric only; test set is never touched during
  training, early stopping, or model selection.
- OOF predictions & embeddings for fold k come strictly from the model trained on folds != k.
- Final five-seed reporting uses group.evaluate_many.
- Outputs written strictly under --out-root/<endpoint>/ (default: results/v2/kermt_scaffold).
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from collections import defaultdict
from pathlib import Path

import numpy as np
import pandas as pd
from rdkit import Chem, RDLogger
from rdkit.Chem.Scaffolds import MurckoScaffold
from sklearn.model_selection import StratifiedKFold

RDLogger.DisableLog("rdApp.*")

# Allow importing endpoints_22 from parent scripts dir or current dir
_THIS_DIR = Path(__file__).resolve().parent
for _p in (str(_THIS_DIR), str(_THIS_DIR.parent)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from endpoints_22 import (
    ENDPOINT_BY_NAME,
    ENDPOINTS_22,
    TDC_SEEDS,
    EndpointSpec,
)


def _child_env(kermt_repo: Path, extra_py: Path | None = None) -> dict[str, str]:
    env = os.environ.copy()
    parts = [str(kermt_repo)]
    if extra_py is not None:
        parts.append(str(extra_py))
    if env.get("PYTHONPATH"):
        parts.append(env["PYTHONPATH"])
    env["PYTHONPATH"] = os.pathsep.join(parts)
    env.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")
    env.setdefault("PYTHONUNBUFFERED", "1")
    env.pop("WORLD_SIZE", None)
    return env


def _run(argv: list[str], cwd: Path, env: dict[str, str], log_path: Path) -> float:
    log_path.parent.mkdir(parents=True, exist_ok=True)
    t0 = time.perf_counter()
    with log_path.open("a") as fh:
        fh.write("+ " + " ".join(argv) + "\n")
        fh.flush()
        proc = subprocess.run(argv, cwd=cwd, env=env, stdout=fh, stderr=subprocess.STDOUT)
    dt = time.perf_counter() - t0
    if proc.returncode != 0:
        raise SystemExit(f"Command failed (rc={proc.returncode}, {dt:.1f}s). See {log_path}")
    return dt


def _load_saved_args(backbone: Path):
    import torch
    state = torch.load(backbone, map_location="cpu", weights_only=False)
    return state["args"]


def _best_ckpt(save_dir: Path) -> Path:
    p = save_dir / "fold_0" / "model_0" / "model.pt"
    if p.is_file():
        return p
    found = sorted(save_dir.rglob("model.pt"))
    if len(found) != 1:
        raise SystemExit(f"Expected 1 model.pt under {save_dir}, found {found}")
    return found[0]


def _build_argv(
    *,
    kermt_repo: Path,
    paretomol_kermt_dir: Path,
    train_csv: Path,
    val_csv: Path,
    test_csv: Path,
    backbone: Path,
    save_dir: Path,
    saved_args,
    dataset_type: str,
    metric: str,
    loss_fn: str | None,
    epochs: int,
    batch_size: int,
    seed: int,
    init_lr: float,
    max_lr: float,
    final_lr: float,
    dropout: float,
) -> list[str]:
    sys.path.insert(0, str(paretomol_kermt_dir))
    from finetune_cmd import HEAD_FLAGS, arch_argv_from_saved_args

    argv = [
        sys.executable, "-u", str(kermt_repo / "main.py"), "finetune",
        "--data_path", str(train_csv),
        "--separate_val_path", str(val_csv),
        "--separate_test_path", str(test_csv),
        "--save_dir", str(save_dir),
        "--checkpoint_path", str(backbone),
        "--dataset_type", dataset_type,
        "--metric", metric,
        "--split_type", "scaffold_balanced",
        "--ensemble_size", "1",
        "--num_folds", "1",
        "--epochs", str(epochs),
        "--batch_size", str(batch_size),
        "--init_lr", str(init_lr),
        "--max_lr", str(max_lr),
        "--final_lr", str(final_lr),
        "--dropout", str(dropout),
        "--bond_drop_rate", "0.1",
        "--dist_coff", "0.15",
        "--seed", str(seed),
        "--no_features_scaling",
        "--features_generator", "rdkit_2d_normalized_cuik_molmaker",
        "--rdkit2D_normalization_type", "fast",
        "--use_cuikmolmaker_featurization",
        "--show_individual_scores",
        "--keep_cli_args", "dropout", "bond_drop_rate", "dist_coff",
    ]
    if loss_fn is not None:
        argv += ["--loss_function", loss_fn]
    for k, v in HEAD_FLAGS.items():
        argv += [f"--{k}", str(v)]
    argv += arch_argv_from_saved_args(saved_args)
    return argv


def _predict(
    *,
    kermt_repo: Path,
    ckpt: Path,
    smiles: list[str],
    out_csv: Path,
    env: dict[str, str],
    log_path: Path,
    batch_size: int = 64,
) -> pd.DataFrame:
    in_csv = out_csv.with_suffix(".input.csv")
    in_csv.parent.mkdir(parents=True, exist_ok=True)
    pd.DataFrame({"smiles": smiles}).to_csv(in_csv, index=False)
    argv = [
        sys.executable, "-u", str(kermt_repo / "main.py"), "predict",
        "--data_path", str(in_csv),
        "--output_path", str(out_csv),
        "--checkpoint_path", str(ckpt),
        "--features_generator", "rdkit_2d_normalized_cuik_molmaker",
        "--use_cuikmolmaker_featurization",
        "--no_features_scaling",
        "--batch_size", str(batch_size),
    ]
    _run(argv, cwd=kermt_repo, env=env, log_path=log_path)
    return pd.read_csv(out_csv)


def _extract_embeddings(
    *,
    kermt_repo: Path,
    ckpt: Path,
    smiles: list[str],
    out_npz: Path,
    env: dict[str, str],
    log_path: Path,
    fingerprint_source: str = "both",
) -> np.ndarray:
    in_csv = out_npz.with_suffix(".input.csv")
    in_csv.parent.mkdir(parents=True, exist_ok=True)
    smiles = [str(s) for s in smiles]
    valid = _valid_smiles_mask(smiles)
    n_invalid = int((~valid).sum())
    if n_invalid:
        print(f"{out_npz.name}: {n_invalid} invalid SMILES -> zero embedding rows", flush=True)
    if n_invalid == len(smiles):
        raise SystemExit(f"All {len(smiles)} SMILES invalid for {out_npz}")
    fp_smiles = smiles if n_invalid == 0 else [s for s, v in zip(smiles, valid) if v]
    pd.DataFrame({"smiles": fp_smiles}).to_csv(in_csv, index=False)
    argv = [
        sys.executable, "-u", str(kermt_repo / "main.py"), "fingerprint",
        "--data_path", str(in_csv),
        "--output_path", str(out_npz),
        "--checkpoint_path", str(ckpt),
        "--fingerprint_source", fingerprint_source,
        "--features_generator", "rdkit_2d_normalized_cuik_molmaker",
        "--use_cuikmolmaker_featurization",
        "--no_features_scaling",
    ]
    _run(argv, cwd=kermt_repo, env=env, log_path=log_path)
    data = np.load(out_npz)
    fps = np.asarray(data["fps"], dtype=np.float32)
    if fps.shape[0] != len(fp_smiles):
        raise SystemExit(f"fingerprint rows {fps.shape[0]} != input rows {len(fp_smiles)} for {out_npz}")
    if n_invalid == 0:
        return fps
    full = np.zeros((len(smiles), fps.shape[1]), dtype=np.float32)
    full[valid] = fps
    np.savez_compressed(out_npz, fps=full)
    return full


def _valid_smiles_mask(smiles: list[str]) -> np.ndarray:
    """True where RDKit parses the SMILES and the molecule has >= 1 heavy atom."""
    RDLogger.DisableLog("rdApp.*")
    mask = np.zeros(len(smiles), dtype=bool)
    for i, s in enumerate(smiles):
        s = str(s) if s is not None else ""
        mol = Chem.MolFromSmiles(s) if s else None
        mask[i] = mol is not None and mol.GetNumHeavyAtoms() > 0
    return mask


def _fill_value(dataset_type: str, train_y: np.ndarray) -> float:
    """Imputation value for predictions KERMT cannot make (invalid SMILES)."""
    if dataset_type == "classification":
        return 0.5
    return float(np.mean(np.asarray(train_y, dtype=np.float64)))


def _impute_preds(preds: np.ndarray, fill: float) -> np.ndarray:
    preds = np.asarray(preds, dtype=np.float64).copy()
    bad = ~np.isfinite(preds)
    if bad.any():
        print(f"Imputing {int(bad.sum())} non-finite prediction(s) with {fill:.6g}", flush=True)
        preds[bad] = fill
    return preds


def _load_pred_csv(path: Path, col: str, n_rows: int) -> np.ndarray | None:
    if not path.is_file():
        return None
    try:
        df = pd.read_csv(path)
    except Exception:
        return None
    if col not in df.columns or len(df) != n_rows:
        return None
    return df[col].to_numpy(dtype=np.float64)


def _load_emb_npz(path: Path, n_rows: int) -> np.ndarray | None:
    if not path.is_file():
        return None
    try:
        arr = np.asarray(np.load(path)["fps"], dtype=np.float32)
    except Exception:
        return None
    if arr.ndim != 2 or arr.shape[0] != n_rows:
        return None
    return arr


def murcko_scaffold_smiles(smi: str) -> str:
    """Exact same Bemis-Murcko scaffold key as frozen_kermt_resmlp.py."""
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
    """Deterministic seed-varied balanced Bemis-Murcko scaffold k-fold split.

    Identical to frozen_kermt_resmlp.make_scaffold_folds (and maplight_v2_scaffold.py)
    so all 3 ParetoADMET streams evaluate OOF on the exact same per-seed scaffold folds.
    Includes a safety check ensuring every classification fold has both classes.
    """
    y_arr = np.asarray(y, dtype=np.float64)
    scaf_to_idx: dict[str, list[int]] = defaultdict(list)
    for i, s in enumerate(smiles):
        scaf_to_idx[murcko_scaffold_smiles(str(s))].append(i)
    base_groups = list(scaf_to_idx.values())
    n = len(smiles)
    all_idx = np.arange(n)

    for attempt in range(20):
        rng = np.random.RandomState((seed + 1000 * attempt) * 1009 + 17)
        groups = [list(g) for g in base_groups]
        rng.shuffle(groups)
        groups.sort(key=lambda g: len(g) + rng.uniform(0.0, 0.5), reverse=True)

        folds: list[list[int]] = [[] for _ in range(n_folds)]
        fold_pos = np.zeros(n_folds, dtype=np.float64)
        fold_cnt = np.zeros(n_folds, dtype=np.float64)

        for grp in groups:
            if dataset_type == "classification":
                grp_pos = float(np.sum(y_arr[grp]))
                if grp_pos > 0:
                    target = int(np.argmin(fold_cnt + 0.5 * fold_pos))
                else:
                    target = int(np.argmin(fold_cnt))
                fold_pos[target] += grp_pos
            else:
                target = int(np.argmin(fold_cnt))
            folds[target].extend(grp)
            fold_cnt[target] += len(grp)

        splits: list[tuple[np.ndarray, np.ndarray]] = []
        valid_cls = True
        for k in range(n_folds):
            va_idx = np.array(sorted(folds[k]), dtype=np.int64)
            tr_mask = np.ones(n, dtype=bool)
            tr_mask[va_idx] = False
            tr_idx = all_idx[tr_mask]
            if dataset_type == "classification":
                if len(np.unique(y_arr[va_idx].astype(int))) < 2 or len(np.unique(y_arr[tr_idx].astype(int))) < 2:
                    valid_cls = False
                    break
            splits.append((tr_idx, va_idx))

        if valid_cls:
            if attempt > 0:
                print(f"[make_scaffold_folds] seed={seed} required attempt={attempt} for 2-class folds", flush=True)
            return splits

    # Fallback only if 20 scaffold attempts fail to give 2 classes in every fold
    print(f"[make_scaffold_folds] WARNING: falling back to StratifiedKFold for seed={seed}", flush=True)
    splitter = StratifiedKFold(n_splits=n_folds, shuffle=True, random_state=seed * 100 + 7)
    return list(splitter.split(np.zeros(n), y_arr.astype(int)))


def run_single_endpoint(
    *,
    spec: EndpointSpec,
    group,
    kermt_repo: Path,
    paretomol_kermt_dir: Path,
    backbone: Path,
    out_root: Path,
    seeds: tuple[int, ...],
    n_folds: int,
    epochs: int,
    batch_size: int,
    init_lr: float,
    max_lr: float,
    final_lr: float,
    dropout: float,
    extract_oof: bool,
) -> dict:
    saved_args = _load_saved_args(backbone)
    env = _child_env(kermt_repo, extra_py=paretomol_kermt_dir)
    ep_dir = out_root / spec.name
    ep_dir.mkdir(parents=True, exist_ok=True)

    out_json = ep_dir / "results.json"
    if out_json.is_file():
        seeds_done = (not extract_oof) or all(
            (ep_dir / f"seed_{s}" / "oof_and_test_embeddings.npz").is_file() for s in seeds
        )
        if seeds_done:
            try:
                prev = json.loads(out_json.read_text())
                print(f"[{spec.name}] results.json exists, skipping endpoint", flush=True)
                return prev
            except Exception:
                pass

    benchmark = group.get(spec.name)
    test_df = benchmark["test"].reset_index(drop=True)
    test_smiles = test_df["Drug"].astype(str).tolist()

    preds_list: list[dict[str, np.ndarray]] = []
    seed_summaries: dict[str, dict] = {}

    for seed in seeds:
        t_seed = time.perf_counter()
        seed_dir = ep_dir / f"seed_{seed}"
        seed_dir.mkdir(parents=True, exist_ok=True)

        tr_df, va_df = group.get_train_valid_split(
            benchmark=spec.name, split_type="default", seed=seed
        )
        tv_df = pd.concat([tr_df, va_df], ignore_index=True)
        tv_smiles = tv_df["Drug"].astype(str).tolist()
        tv_y = tv_df["Y"].to_numpy(dtype=np.float64)

        seed_npz = seed_dir / "oof_and_test_embeddings.npz"
        if extract_oof and seed_npz.is_file():
            try:
                z = np.load(seed_npz, allow_pickle=True)
                ens_prev = np.asarray(z["test_preds"], dtype=np.float64)
                oof_prev = np.asarray(z["oof_preds"], dtype=np.float64)
                ok = (
                    len(ens_prev) == len(test_df)
                    and np.isfinite(ens_prev).all()
                    and len(oof_prev) == len(tv_df)
                    and np.isfinite(oof_prev).all()
                    and z["oof_emb"].shape[0] == len(tv_df)
                    and z["test_emb"].shape[0] == len(test_df)
                    and [str(x) for x in z["tv_smiles"].tolist()] == tv_smiles
                )
            except Exception:
                ok = False
            if ok:
                for stale in seed_dir.glob("fold_*/ckpt"):
                    shutil.rmtree(stale, ignore_errors=True)
                preds_list.append({spec.name: ens_prev})
                ev = group.evaluate({spec.name: ens_prev})
                seed_summaries[str(seed)] = {
                    "evaluate": ev,
                    "fold_train_seconds": [],
                    "seed_total_seconds": 0.0,
                    "resumed_from": str(seed_npz),
                }
                print(f"[{spec.name} seed={seed}] resumed from {seed_npz.name}: {ev}", flush=True)
                continue

        if n_folds == 1:
            fold_specs = [(tr_df.reset_index(drop=True), va_df.reset_index(drop=True), None)]
        else:
            splits = make_scaffold_folds(tv_smiles, tv_y, spec.dataset_type, n_folds, seed)
            fold_specs = [
                (tv_df.iloc[tr_idx].reset_index(drop=True), tv_df.iloc[va_idx].reset_index(drop=True), va_idx)
                for tr_idx, va_idx in splits
            ]

        oof_preds = np.full(len(tv_df), np.nan, dtype=np.float64)
        oof_emb: np.ndarray | None = None
        test_preds_folds: list[np.ndarray] = []
        test_emb_folds: list[np.ndarray] = []
        fold_times: list[float] = []

        for f_idx, (f_tr, f_va, va_idx) in enumerate(fold_specs):
            f_dir = seed_dir / f"fold_{f_idx}"
            data_dir = f_dir / "data"
            data_dir.mkdir(parents=True, exist_ok=True)
            log_path = f_dir / "run.log"

            tr_csv = data_dir / "train.csv"
            va_csv = data_dir / "val.csv"
            te_csv = data_dir / "test.csv"
            pd.DataFrame({"smiles": f_tr["Drug"].astype(str), spec.name: f_tr["Y"]}).to_csv(tr_csv, index=False)
            pd.DataFrame({"smiles": f_va["Drug"].astype(str), spec.name: f_va["Y"]}).to_csv(va_csv, index=False)
            pd.DataFrame({"smiles": test_smiles, spec.name: test_df["Y"]}).to_csv(te_csv, index=False)

            save_dir = f_dir / "ckpt"
            ckpt_file = save_dir / "fold_0" / "model_0" / "model.pt"
            fill = _fill_value(spec.dataset_type, f_tr["Y"].to_numpy(dtype=np.float64))
            va_smiles = f_va["Drug"].astype(str).tolist()
            need_val = va_idx is not None
            need_emb = extract_oof and va_idx is not None

            te_pred = _load_pred_csv(f_dir / "test_preds.csv", spec.name, len(test_smiles))
            va_pred = _load_pred_csv(f_dir / "val_preds.csv", spec.name, len(va_smiles)) if need_val else None
            va_emb = _load_emb_npz(f_dir / "val_emb.npz", len(va_smiles)) if need_emb else None
            te_emb = _load_emb_npz(f_dir / "test_emb.npz", len(test_smiles)) if need_emb else None
            resumed = (
                te_pred is not None
                and (not need_val or va_pred is not None)
                and (not need_emb or (va_emb is not None and te_emb is not None))
            )

            if resumed:
                dt = 0.0
                print(f"[{spec.name} seed={seed} fold={f_idx}] reusing saved fold artifacts", flush=True)
            else:
                if ckpt_file.is_file():
                    dt = 0.0
                else:
                    argv = _build_argv(
                        kermt_repo=kermt_repo,
                        paretomol_kermt_dir=paretomol_kermt_dir,
                        train_csv=tr_csv,
                        val_csv=va_csv,
                        test_csv=te_csv,
                        backbone=backbone,
                        save_dir=save_dir,
                        saved_args=saved_args,
                        dataset_type=spec.dataset_type,
                        metric=spec.kermt_metric,
                        loss_fn=spec.kermt_loss,
                        epochs=epochs,
                        batch_size=batch_size,
                        seed=seed * 10 + f_idx,
                        init_lr=init_lr,
                        max_lr=max_lr,
                        final_lr=final_lr,
                        dropout=dropout,
                    )
                    dt = _run(argv, cwd=kermt_repo, env=env, log_path=log_path)
                best = _best_ckpt(save_dir)

                te_pred_df = _predict(
                    kermt_repo=kermt_repo,
                    ckpt=best,
                    smiles=test_smiles,
                    out_csv=f_dir / "test_preds.csv",
                    env=env,
                    log_path=log_path,
                )
                te_pred = te_pred_df[spec.name].to_numpy(dtype=np.float64)
                if len(te_pred) != len(test_smiles):
                    raise SystemExit(f"test prediction rows {len(te_pred)} != {len(test_smiles)}")

                if need_val:
                    va_pred_df = _predict(
                        kermt_repo=kermt_repo,
                        ckpt=best,
                        smiles=va_smiles,
                        out_csv=f_dir / "val_preds.csv",
                        env=env,
                        log_path=log_path,
                    )
                    va_pred = va_pred_df[spec.name].to_numpy(dtype=np.float64)
                    if len(va_pred) != len(va_smiles):
                        raise SystemExit(f"val prediction rows {len(va_pred)} != {len(va_smiles)}")

                    if need_emb:
                        va_emb = _extract_embeddings(
                            kermt_repo=kermt_repo,
                            ckpt=best,
                            smiles=va_smiles,
                            out_npz=f_dir / "val_emb.npz",
                            env=env,
                            log_path=log_path,
                        )
                        te_emb = _extract_embeddings(
                            kermt_repo=kermt_repo,
                            ckpt=best,
                            smiles=test_smiles,
                            out_npz=f_dir / "test_emb.npz",
                            env=env,
                            log_path=log_path,
                        )
            fold_times.append(dt)

            shutil.rmtree(save_dir, ignore_errors=True)

            test_preds_folds.append(_impute_preds(te_pred, fill))

            if need_val:
                oof_preds[va_idx] = _impute_preds(va_pred, fill)

                if need_emb:
                    if oof_emb is None:
                        oof_emb = np.zeros((len(tv_df), va_emb.shape[1]), dtype=np.float32)
                    oof_emb[va_idx] = va_emb
                    test_emb_folds.append(te_emb)

        ens_test_pred = np.mean(np.stack(test_preds_folds, axis=0), axis=0)
        preds_list.append({spec.name: ens_test_pred})
        ev = group.evaluate({spec.name: ens_test_pred})

        if extract_oof and oof_emb is not None and test_emb_folds:
            np.savez_compressed(
                seed_dir / "oof_and_test_embeddings.npz",
                tv_smiles=np.asarray(tv_smiles),
                tv_y=tv_y,
                oof_preds=oof_preds,
                oof_emb=oof_emb,
                test_smiles=np.asarray(test_smiles),
                test_preds=ens_test_pred,
                test_emb=np.mean(np.stack(test_emb_folds, axis=0), axis=0),
            )

        seed_dt = time.perf_counter() - t_seed
        seed_summaries[str(seed)] = {
            "evaluate": ev,
            "fold_train_seconds": [round(x, 2) for x in fold_times],
            "seed_total_seconds": round(seed_dt, 2),
        }
        print(f"[{spec.name} seed={seed}] {ev} ({seed_dt:.1f}s)", flush=True)

    summary: dict = {
        "endpoint": spec.name,
        "dataset_type": spec.dataset_type,
        "tdc_metric": spec.tdc_metric,
        "kermt_metric": spec.kermt_metric,
        "cv_type": "bemis_murcko_scaffold",
        "n_folds": n_folds,
        "epochs": epochs,
        "batch_size": batch_size,
        "seeds": list(seeds),
        "per_seed": seed_summaries,
    }
    if len(preds_list) == 5:
        summary["evaluate_many"] = group.evaluate_many(preds_list)

    out_json.write_text(json.dumps(summary, indent=2) + "\n")
    print(f"Wrote {out_json}", flush=True)
    return summary


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--endpoint", type=str, default=None, help="Canonical TDC endpoint name")
    ap.add_argument("--endpoint-index", type=int, default=None, help="0..21 index for Slurm array")
    ap.add_argument("--work-dir", type=Path, required=True)
    ap.add_argument("--out-root", type=Path, default=None, help="Output root (default: <work-dir>/results/v2/kermt_scaffold)")
    ap.add_argument("--kermt-repo", type=Path, required=True)
    ap.add_argument("--paretomol-kermt-dir", type=Path, required=True)
    ap.add_argument("--backbone", type=Path, required=True)
    ap.add_argument("--tdc-data-dir", type=Path, required=True)
    ap.add_argument("--n-folds", type=int, default=5)
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--batch-size", type=int, default=32)
    ap.add_argument("--init-lr", type=float, default=1e-4)
    ap.add_argument("--max-lr", type=float, default=1e-4)
    ap.add_argument("--final-lr", type=float, default=2e-5)
    ap.add_argument("--dropout", type=float, default=0.0)
    ap.add_argument("--no-oof", action="store_true")
    args = ap.parse_args()

    import torch
    if not torch.cuda.is_available():
        raise SystemExit("CUDA GPU is required for Nibi GPU runs; torch.cuda.is_available() is False.")
    print(f"GPU: {torch.cuda.get_device_name(0)} (count={torch.cuda.device_count()})", flush=True)

    from tdc.benchmark_group import admet_group
    group = admet_group(path=str(args.tdc_data_dir))

    if args.endpoint_index is not None:
        spec = ENDPOINTS_22[args.endpoint_index]
    elif args.endpoint is not None:
        spec = ENDPOINT_BY_NAME[args.endpoint.lower()]
    else:
        raise SystemExit("Provide --endpoint or --endpoint-index")

    out_root = args.out_root if args.out_root is not None else (args.work_dir / "results" / "v2" / "kermt_scaffold")

    run_single_endpoint(
        spec=spec,
        group=group,
        kermt_repo=args.kermt_repo,
        paretomol_kermt_dir=args.paretomol_kermt_dir,
        backbone=args.backbone,
        out_root=out_root,
        seeds=TDC_SEEDS,
        n_folds=args.n_folds,
        epochs=args.epochs,
        batch_size=args.batch_size,
        init_lr=args.init_lr,
        max_lr=args.max_lr,
        final_lr=args.final_lr,
        dropout=args.dropout,
        extract_oof=not args.no_oof,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
