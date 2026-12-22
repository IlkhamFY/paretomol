#!/usr/bin/env python3
"""Tier A1+A2+A4: True MapLight + KERMT v2 Hybrid across all 22 TDC ADMET endpoints.

Implements exact True MapLight features & training from github.com/maplightrx/MapLight-TDC:
  - 1024-dim COUNT Morgan fingerprint (radius=2, GetHashedMorganFingerprint)
  - 1024-dim COUNT Avalon fingerprint (GetAvalonCountFP)
  - 315-dim ErG fingerprint (rdReducedGraphs.GetErGFingerprint)
  - Exact fixed 200 RDKit 2D physicochemical descriptors
  - Exact MapLightScaler: shift non-negative + log10(y + 1) on the 4 skewed PK endpoints
    (vdss_lombardo, half_life_obach, clearance_hepatocyte_az, clearance_microsome_az)
    + StandardScaler
  - CatBoost with random_strength=2, loss_function='MAE' on ALL regression endpoints
    (including Spearman PK endpoints), loss_function='Logloss' on binary classification,
    trained on full train_val per TDC seed (1..5).

Evaluates strictly leak-free via official TDC group.evaluate_many across seeds 1..5:
  1. kermt_single_task        : saved single-task KERMT neural head baseline
  2. maplight_true            : True MapLight classical features only (CatBoost)
  3. maplight_v2_kermt_svd    : True MapLight + PCA-128 OOF KERMT embeddings (CatBoost)
  4. maplight_v2_kermt_full   : True MapLight + full 3400-dim OOF KERMT embeddings (CatBoost)
  5. lgbm_v2_kermt_svd        : True MapLight + PCA-128 OOF KERMT embeddings (LightGBM)
  6. blend_v2_kermt           : Strictly leak-free scaffold-OOF validation-selected convex blend
                                of the above models (test set NEVER touched for selection).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import warnings
from collections import defaultdict
from pathlib import Path

import numpy as np
from catboost import CatBoostClassifier, CatBoostRegressor
import lightgbm as lgb
from rdkit import Chem, DataStructs, RDLogger
from rdkit.Avalon.pyAvalonTools import GetAvalonCountFP
from rdkit.Chem import rdReducedGraphs
from rdkit.Chem.rdMolDescriptors import GetHashedMorganFingerprint
from rdkit.Chem.Scaffolds import MurckoScaffold
from rdkit.ML.Descriptors.MoleculeDescriptors import MolecularDescriptorCalculator
from scipy.optimize import minimize
from scipy.stats import rankdata, spearmanr
from sklearn import preprocessing
from sklearn.decomposition import PCA
from sklearn.metrics import average_precision_score, mean_absolute_error, roc_auc_score
from sklearn.model_selection import StratifiedKFold

RDLogger.DisableLog("rdApp.*")
warnings.filterwarnings("ignore")

# Allow importing endpoints_22 from parent scripts dir or current dir
_THIS_DIR = Path(__file__).resolve().parent
for _p in (str(_THIS_DIR), str(_THIS_DIR.parent)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from endpoints_22 import ENDPOINT_BY_NAME, ENDPOINTS_22, TDC_SEEDS, EndpointSpec

LOG_SCALE_ENDPOINTS = frozenset({
    "vdss_lombardo",
    "half_life_obach",
    "clearance_hepatocyte_az",
    "clearance_microsome_az",
})

# Exact 200 RDKit 2D descriptors from MapLight-TDC/maplight_gnn.py
CHOSEN_DESCRIPTORS: list[str] = [
    "BalabanJ", "BertzCT", "Chi0", "Chi0n", "Chi0v", "Chi1",
    "Chi1n", "Chi1v", "Chi2n", "Chi2v", "Chi3n", "Chi3v", "Chi4n", "Chi4v",
    "EState_VSA1", "EState_VSA10", "EState_VSA11", "EState_VSA2", "EState_VSA3",
    "EState_VSA4", "EState_VSA5", "EState_VSA6", "EState_VSA7", "EState_VSA8",
    "EState_VSA9", "ExactMolWt", "FpDensityMorgan1", "FpDensityMorgan2",
    "FpDensityMorgan3", "FractionCSP3", "HallKierAlpha", "HeavyAtomCount",
    "HeavyAtomMolWt", "Ipc", "Kappa1", "Kappa2", "Kappa3", "LabuteASA",
    "MaxAbsEStateIndex", "MaxAbsPartialCharge", "MaxEStateIndex", "MaxPartialCharge",
    "MinAbsEStateIndex", "MinAbsPartialCharge", "MinEStateIndex", "MinPartialCharge",
    "MolLogP", "MolMR", "MolWt", "NHOHCount", "NOCount", "NumAliphaticCarbocycles",
    "NumAliphaticHeterocycles", "NumAliphaticRings", "NumAromaticCarbocycles",
    "NumAromaticHeterocycles", "NumAromaticRings", "NumHAcceptors", "NumHDonors",
    "NumHeteroatoms", "NumRadicalElectrons", "NumRotatableBonds",
    "NumSaturatedCarbocycles", "NumSaturatedHeterocycles", "NumSaturatedRings",
    "NumValenceElectrons", "PEOE_VSA1", "PEOE_VSA10", "PEOE_VSA11", "PEOE_VSA12",
    "PEOE_VSA13", "PEOE_VSA14", "PEOE_VSA2", "PEOE_VSA3", "PEOE_VSA4", "PEOE_VSA5",
    "PEOE_VSA6", "PEOE_VSA7", "PEOE_VSA8", "PEOE_VSA9", "RingCount", "SMR_VSA1",
    "SMR_VSA10", "SMR_VSA2", "SMR_VSA3", "SMR_VSA4", "SMR_VSA5", "SMR_VSA6", "SMR_VSA7",
    "SMR_VSA8", "SMR_VSA9", "SlogP_VSA1", "SlogP_VSA10", "SlogP_VSA11", "SlogP_VSA12",
    "SlogP_VSA2", "SlogP_VSA3", "SlogP_VSA4", "SlogP_VSA5", "SlogP_VSA6", "SlogP_VSA7",
    "SlogP_VSA8", "SlogP_VSA9", "TPSA", "VSA_EState1", "VSA_EState10", "VSA_EState2",
    "VSA_EState3", "VSA_EState4", "VSA_EState5", "VSA_EState6", "VSA_EState7",
    "VSA_EState8", "VSA_EState9", "fr_Al_COO", "fr_Al_OH", "fr_Al_OH_noTert", "fr_ArN",
    "fr_Ar_COO", "fr_Ar_N", "fr_Ar_NH", "fr_Ar_OH", "fr_COO", "fr_COO2", "fr_C_O",
    "fr_C_O_noCOO", "fr_C_S", "fr_HOCCN", "fr_Imine", "fr_NH0", "fr_NH1", "fr_NH2",
    "fr_N_O", "fr_Ndealkylation1", "fr_Ndealkylation2", "fr_Nhpyrrole", "fr_SH",
    "fr_aldehyde", "fr_alkyl_carbamate", "fr_alkyl_halide", "fr_allylic_oxid",
    "fr_amide", "fr_amidine", "fr_aniline", "fr_aryl_methyl", "fr_azide", "fr_azo",
    "fr_barbitur", "fr_benzene", "fr_benzodiazepine", "fr_bicyclic", "fr_diazo",
    "fr_dihydropyridine", "fr_epoxide", "fr_ester", "fr_ether", "fr_furan", "fr_guanido",
    "fr_halogen", "fr_hdrzine", "fr_hdrzone", "fr_imidazole", "fr_imide", "fr_isocyan",
    "fr_isothiocyan", "fr_ketone", "fr_ketone_Topliss", "fr_lactam", "fr_lactone",
    "fr_methoxy", "fr_morpholine", "fr_nitrile", "fr_nitro", "fr_nitro_arom",
    "fr_nitro_arom_nonortho", "fr_nitroso", "fr_oxazole", "fr_oxime",
    "fr_para_hydroxylation", "fr_phenol", "fr_phenol_noOrthoHbond", "fr_phos_acid",
    "fr_phos_ester", "fr_piperdine", "fr_piperzine", "fr_priamide", "fr_prisulfonamd",
    "fr_pyridine", "fr_quatN", "fr_sulfide", "fr_sulfonamd", "fr_sulfone",
    "fr_term_acetylene", "fr_tetrazole", "fr_thiazole", "fr_thiocyan", "fr_thiophene",
    "fr_unbrch_alkane", "fr_urea", "qed",
]


class MapLightScaler:
    """Exact target scaler from MapLight-TDC/maplight_gnn.py."""

    def __init__(self, log: bool = False):
        self.log = log
        self.offset: float = 0.0
        self.scaler: preprocessing.StandardScaler | None = None

    def fit(self, y: np.ndarray) -> "MapLightScaler":
        y_arr = np.asarray(y, dtype=np.float64)
        self.offset = float(min(np.min(y_arr), 0.0))
        y_s = y_arr.reshape(-1, 1) - self.offset
        if self.log:
            y_s = np.log10(y_s + 1.0)
        self.scaler = preprocessing.StandardScaler().fit(y_s)
        return self

    def transform(self, y: np.ndarray) -> np.ndarray:
        assert self.scaler is not None
        y_arr = np.asarray(y, dtype=np.float64).reshape(-1, 1) - self.offset
        if self.log:
            y_arr = np.log10(np.maximum(y_arr, 0.0) + 1.0)
        return self.scaler.transform(y_arr).reshape(-1)

    def inverse_transform(self, y_scale: np.ndarray) -> np.ndarray:
        assert self.scaler is not None
        y = self.scaler.inverse_transform(np.asarray(y_scale, dtype=np.float64).reshape(-1, 1))
        if self.log:
            y = np.power(10.0, np.clip(y, -20.0, 20.0)) - 1.0
        y = y + self.offset
        return y.reshape(-1)


_DESCRIPTOR_CALC = MolecularDescriptorCalculator(CHOSEN_DESCRIPTORS)
_FEAT_CACHE: dict[str, np.ndarray] = {}


def _fp_count_to_array(fp, n_bits: int) -> np.ndarray:
    arr = np.zeros((n_bits,), dtype=np.int32)
    DataStructs.ConvertToNumpyArray(fp, arr)
    return arr.astype(np.float32)


def featurize_single_smiles(smi: str) -> np.ndarray:
    cached = _FEAT_CACHE.get(smi)
    if cached is not None:
        return cached
    mol = Chem.MolFromSmiles(smi)
    if mol is None:
        vec = np.zeros(1024 + 1024 + 315 + len(CHOSEN_DESCRIPTORS), dtype=np.float32)
        _FEAT_CACHE[smi] = vec
        return vec

    morgan = _fp_count_to_array(GetHashedMorganFingerprint(mol, radius=2, nBits=1024), 1024)
    avalon = _fp_count_to_array(GetAvalonCountFP(mol, nBits=1024), 1024)
    erg = np.asarray(rdReducedGraphs.GetErGFingerprint(mol), dtype=np.float32)

    raw_desc = np.asarray(_DESCRIPTOR_CALC.CalcDescriptors(mol), dtype=np.float64)
    # Keep NaNs for CatBoost native handling, replace +/-inf with NaN, clip extreme values (e.g. Ipc)
    bad = ~np.isfinite(raw_desc)
    desc = np.where(bad, np.nan, np.clip(raw_desc, -1e15, 1e15)).astype(np.float32)

    vec = np.concatenate([morgan, avalon, erg, desc], axis=0)
    _FEAT_CACHE[smi] = vec
    return vec


def featurize_smiles(smiles_list: list[str]) -> np.ndarray:
    return np.vstack([featurize_single_smiles(str(s)) for s in smiles_list])



def murcko_scaffold_smiles(smi: str) -> str:
    """Exact same Bemis-Murcko scaffold key as kermt_scaffold_cv.py and frozen_kermt_resmlp.py."""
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

    Identical to kermt_scaffold_cv.py and frozen_kermt_resmlp.py so all 3 streams
    evaluate OOF on the exact same per-seed scaffold folds.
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

    print(f"[make_scaffold_folds] WARNING: falling back to StratifiedKFold for seed={seed}", flush=True)
    splitter = StratifiedKFold(n_splits=n_folds, shuffle=True, random_state=seed * 100 + 7)
    return list(splitter.split(np.zeros(n), y_arr.astype(int)))

def eval_metric(y_true: np.ndarray, y_pred: np.ndarray, spec: EndpointSpec) -> float:
    y_true = np.asarray(y_true, dtype=np.float64)
    y_pred = np.asarray(y_pred, dtype=np.float64)
    if spec.tdc_metric == "roc-auc":
        return float(roc_auc_score(y_true.astype(int), y_pred))
    if spec.tdc_metric == "pr-auc":
        return float(average_precision_score(y_true.astype(int), y_pred))
    if spec.tdc_metric == "mae":
        return float(mean_absolute_error(y_true, y_pred))
    if spec.tdc_metric == "spearman":
        val = spearmanr(y_true, y_pred).statistic
        return float(val) if np.isfinite(val) else 0.0
    raise ValueError(f"Unknown metric: {spec.tdc_metric}")


def _fit_predict_catboost(
    x_tr: np.ndarray,
    y_tr: np.ndarray,
    x_te: np.ndarray,
    spec: EndpointSpec,
    log_scale: bool,
    seed: int,
    threads: int,
) -> np.ndarray:
    params = {
        "random_strength": 2,
        "random_seed": int(seed),
        "verbose": 0,
        "thread_count": int(threads),
    }
    if spec.dataset_type == "regression":
        y_scaler = MapLightScaler(log=log_scale).fit(y_tr)
        y_tr_scaled = y_scaler.transform(y_tr)
        params["loss_function"] = "MAE"
        model = CatBoostRegressor(**params)
        model.fit(x_tr, y_tr_scaled)
        pred_scaled = model.predict(x_te)
        return y_scaler.inverse_transform(pred_scaled)
    else:
        params["loss_function"] = "Logloss"
        model = CatBoostClassifier(**params)
        model.fit(x_tr, y_tr.astype(int))
        return model.predict_proba(x_te)[:, 1]


def _fit_predict_lgbm(
    x_tr: np.ndarray,
    y_tr: np.ndarray,
    x_te: np.ndarray,
    spec: EndpointSpec,
    log_scale: bool,
    seed: int,
    threads: int,
) -> np.ndarray:
    common_params = {
        "learning_rate": 0.03,
        "num_leaves": 31,
        "subsample": 0.8,
        "subsample_freq": 1,
        "feature_fraction": 0.5,
        "min_data_in_leaf": 15,
        "lambda_l1": 0.1,
        "lambda_l2": 1.0,
        "seed": int(seed),
        "num_threads": int(threads),
        "verbose": -1,
        "force_col_wise": True,
    }
    if spec.dataset_type == "regression":
        y_scaler = MapLightScaler(log=log_scale).fit(y_tr)
        y_tr_scaled = y_scaler.transform(y_tr)
        dtrain = lgb.Dataset(x_tr, label=y_tr_scaled, free_raw_data=False)
        params = {**common_params, "objective": "regression_l1"}
        booster = lgb.train(params, dtrain, num_boost_round=1000)
        pred_scaled = booster.predict(x_te)
        return y_scaler.inverse_transform(pred_scaled)
    else:
        dtrain = lgb.Dataset(x_tr, label=y_tr.astype(np.float32), free_raw_data=False)
        params = {**common_params, "objective": "binary"}
        booster = lgb.train(params, dtrain, num_boost_round=1000)
        return booster.predict(x_te)


def _fit_transform_pca(emb_tr: np.ndarray, emb_te: np.ndarray, n_components: int, seed: int) -> tuple[np.ndarray, np.ndarray]:
    scaler = preprocessing.StandardScaler()
    z_tr = scaler.fit_transform(np.nan_to_num(emb_tr, nan=0.0, posinf=0.0, neginf=0.0))
    z_te = scaler.transform(np.nan_to_num(emb_te, nan=0.0, posinf=0.0, neginf=0.0))
    k = min(n_components, z_tr.shape[0] - 1, z_tr.shape[1])
    pca = PCA(n_components=k, svd_solver="randomized", random_state=int(seed))
    return pca.fit_transform(z_tr).astype(np.float32), pca.transform(z_te).astype(np.float32)


def _to_rank_01(arr: np.ndarray) -> np.ndarray:
    return rankdata(arr) / float(len(arr))


def _to_logit(p: np.ndarray) -> np.ndarray:
    p_clip = np.clip(p, 1e-6, 1.0 - 1e-6)
    return np.log(p_clip / (1.0 - p_clip))


def _to_log10_shift(arr: np.ndarray, offset: float) -> np.ndarray:
    return np.log10(np.maximum(arr - offset, 0.0) + 1.0)


def _combine_preds(preds_list: list[np.ndarray], weights: np.ndarray, mode: str, offset: float = 0.0) -> np.ndarray:
    if mode == "raw":
        stacked = np.stack(preds_list, axis=0)
        return np.tensordot(weights, stacked, axes=(0, 0))
    if mode == "rank":
        stacked = np.stack([_to_rank_01(p) for p in preds_list], axis=0)
        return np.tensordot(weights, stacked, axes=(0, 0))
    if mode == "logit":
        stacked = np.stack([_to_logit(p) for p in preds_list], axis=0)
        z = np.tensordot(weights, stacked, axes=(0, 0))
        return 1.0 / (1.0 + np.exp(-np.clip(z, -30.0, 30.0)))
    if mode == "log10":
        stacked = np.stack([_to_log10_shift(p, offset) for p in preds_list], axis=0)
        z = np.tensordot(weights, stacked, axes=(0, 0))
        return np.power(10.0, np.clip(z, -20.0, 20.0)) - 1.0 + offset
    raise ValueError(f"Unknown blend mode: {mode}")


def select_oof_blend(
    oof_dict: dict[str, np.ndarray],
    test_dict: dict[str, np.ndarray],
    y_tv: np.ndarray,
    spec: EndpointSpec,
) -> tuple[np.ndarray, dict]:
    """Strictly leak-free convex blend weight selection on OOF predictions only."""
    names = list(oof_dict.keys())
    m = len(names)
    oof_list = [oof_dict[k] for k in names]
    test_list = [test_dict[k] for k in names]
    offset = float(min(np.min(y_tv), 0.0))

    if spec.dataset_type == "classification":
        modes = ["raw", "logit", "rank"]
    elif spec.tdc_metric == "spearman":
        modes = ["rank", "log10"]
    else:
        modes = ["raw"]

    # Build a clean deterministic candidate weight set:
    # single models, all pairs (step 0.1), equal weights, and Dirichlet-like grid + Nelder-Mead refinement
    candidates: list[np.ndarray] = []
    # 1. Single models
    for i in range(m):
        w = np.zeros(m, dtype=np.float64)
        w[i] = 1.0
        candidates.append(w)
    # 2. Equal weights
    candidates.append(np.full(m, 1.0 / m, dtype=np.float64))
    # 3. Pairwise grid (step 0.1)
    for i in range(m):
        for j in range(i + 1, m):
            for a in (0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9):
                w = np.zeros(m, dtype=np.float64)
                w[i] = a
                w[j] = 1.0 - a
                candidates.append(w)
    # 4. 3-way coarse grid (step 0.2)
    for i in range(m):
        for j in range(i + 1, m):
            for k in range(j + 1, m):
                for a in (0.2, 0.4, 0.6):
                    for b in (0.2, 0.4, 0.6):
                        c = round(1.0 - a - b, 6)
                        if c >= 0.19:
                            w = np.zeros(m, dtype=np.float64)
                            w[i], w[j], w[k] = a, b, c
                            candidates.append(w)
    # 5. Deterministic Dirichlet samples on simplex
    rng = np.random.default_rng(42)
    for _ in range(300):
        candidates.append(rng.dirichlet(np.ones(m)))

    best_score = -np.inf if spec.higher_is_better else np.inf
    best_w = np.zeros(m, dtype=np.float64)
    best_w[0] = 1.0
    best_mode = modes[0]

    def _is_better(new_s: float, old_s: float) -> bool:
        return new_s > old_s if spec.higher_is_better else new_s < old_s

    for mode in modes:
        for w in candidates:
            pred = _combine_preds(oof_list, w, mode, offset)
            s = eval_metric(y_tv, pred, spec)
            if _is_better(s, best_score):
                best_score = s
                best_w = w.copy()
                best_mode = mode

        # Local coordinate refinement around best_w in this mode (if mode won or near-won)
        def _obj(raw_w: np.ndarray) -> float:
            w_pos = np.maximum(raw_w, 0.0)
            tot = w_pos.sum()
            if tot <= 1e-12:
                return 1e9
            w_norm = w_pos / tot
            pred = _combine_preds(oof_list, w_norm, mode, offset)
            s = eval_metric(y_tv, pred, spec)
            return -s if spec.higher_is_better else s

        res = minimize(_obj, best_w, method="Nelder-Mead", options={"maxiter": 200, "xatol": 1e-3, "fatol": 1e-5})
        w_opt = np.maximum(res.x, 0.0)
        if w_opt.sum() > 1e-12:
            w_opt = w_opt / w_opt.sum()
            s_opt = eval_metric(y_tv, _combine_preds(oof_list, w_opt, mode, offset), spec)
            if _is_better(s_opt, best_score):
                best_score = s_opt
                best_w = w_opt
                best_mode = mode

    test_blend = _combine_preds(test_list, best_w, best_mode, offset)
    info = {
        "mode": best_mode,
        "oof_score": round(float(best_score), 5),
        "weights": {names[i]: round(float(best_w[i]), 4) for i in range(m)},
        "individual_oof_scores": {
            k: round(eval_metric(y_tv, oof_dict[k], spec), 5) for k in names
        },
    }
    return test_blend, info



def run_endpoint(
    spec: EndpointSpec,
    group,
    kermt_root: Path,
    out_root: Path,
    pca_dim: int = 128,
    n_cv_folds: int = 5,
    threads: int = 16,
    skip_full_emb_above: int = 0,
) -> dict:
    t0 = time.perf_counter()
    log_scale = spec.name in LOG_SCALE_ENDPOINTS
    ep_kermt_dir = kermt_root / spec.name
    ep_out_dir = out_root / spec.name
    ep_out_dir.mkdir(parents=True, exist_ok=True)

    model_names = [
        "kermt_single_task",
        "maplight_true",
        "maplight_v2_kermt_svd",
        "lgbm_v2_kermt_svd",
    ]
    npz1_path = ep_kermt_dir / "seed_1" / "oof_and_test_embeddings.npz"
    if not npz1_path.is_file():
        raise SystemExit(f"Missing scaffold KERMT embeddings: {npz1_path}")
    npz1 = np.load(npz1_path, allow_pickle=True)
    n_tv = len(npz1["tv_smiles"])
    run_full_emb = n_tv <= skip_full_emb_above
    if run_full_emb:
        model_names.append("maplight_v2_kermt_full")

    print(
        f"[{spec.name}] n_tv={n_tv}, metric={spec.tdc_metric}, log_scale={log_scale}, "
        f"n_cv_folds={n_cv_folds} (per-seed scaffold), run_full_emb={run_full_emb}, threads={threads}",
        flush=True,
    )

    preds_by_model: dict[str, list[dict[str, np.ndarray]]] = {
        m: [] for m in model_names + ["blend_v2_kermt"]
    }
    per_seed_blend_info: dict[str, dict] = {}

    # NO cached_splits and NO cached_cls_oof: compute per-seed scaffold folds and
    # per-seed maplight_true OOF fresh for every TDC seed 1..5.
    for seed in TDC_SEEDS:
        ts = time.perf_counter()
        npz_path = ep_kermt_dir / f"seed_{seed}" / "oof_and_test_embeddings.npz"
        if not npz_path.is_file():
            raise SystemExit(f"Missing OOF embeddings: {npz_path}")
        d = np.load(npz_path, allow_pickle=True)
        tv_smiles = [str(s) for s in d["tv_smiles"].tolist()]
        tv_y = np.asarray(d["tv_y"], dtype=np.float64)
        kermt_oof = np.asarray(d["oof_preds"], dtype=np.float64)
        oof_emb = np.asarray(d["oof_emb"], dtype=np.float32)
        test_smiles = [str(s) for s in d["test_smiles"].tolist()]
        kermt_test = np.asarray(d["test_preds"], dtype=np.float64)
        test_emb = np.asarray(d["test_emb"], dtype=np.float32)

        seed_out_npz = ep_out_dir / f"seed_{seed}_preds.npz"
        resumed_seed = False
        if seed_out_npz.is_file():
            try:
                prev = np.load(seed_out_npz, allow_pickle=True)
                req_keys = (
                    ["tv_y", "test_blend_v2_kermt"]
                    + [f"oof_{m}" for m in model_names]
                    + [f"test_{m}" for m in model_names]
                )
                if (
                    all(k in prev.files for k in req_keys)
                    and len(prev["tv_y"]) == len(tv_y)
                    and np.allclose(prev["tv_y"], tv_y)
                    and np.allclose(prev["oof_kermt_single_task"], kermt_oof)
                    and np.allclose(prev["test_kermt_single_task"], kermt_test)
                    and all(np.isfinite(prev[f"oof_{m}"]).all() and np.isfinite(prev[f"test_{m}"]).all() for m in model_names)
                ):
                    oof_map = {m: np.asarray(prev[f"oof_{m}"], dtype=np.float64) for m in model_names}
                    test_map = {m: np.asarray(prev[f"test_{m}"], dtype=np.float64) for m in model_names}
                    te_blend, blend_info = select_oof_blend(oof_map, test_map, tv_y, spec)
                    per_seed_blend_info[str(seed)] = blend_info
                    for m in model_names:
                        preds_by_model[m].append({spec.name: test_map[m]})
                    preds_by_model["blend_v2_kermt"].append({spec.name: te_blend})
                    print(f"  [{spec.name}] seed={seed} resumed from {seed_out_npz.name}", flush=True)
                    resumed_seed = True
            except Exception:
                resumed_seed = False
        if resumed_seed:
            continue

        x_cls_tv = featurize_smiles(tv_smiles)
        x_cls_te = featurize_smiles(test_smiles)

        # Fresh per-seed Bemis-Murcko scaffold 5-fold CV (matches kermt_scaffold_cv & frozen_resmlp)
        splits = make_scaffold_folds(tv_smiles, tv_y, spec.dataset_type, n_cv_folds, seed=seed)

        # 1. maplight_true (full train_val for test + fresh per-seed scaffold CV OOF)
        te_ml_true = _fit_predict_catboost(x_cls_tv, tv_y, x_cls_te, spec, log_scale, seed, threads)
        oof_ml_true = np.zeros(len(tv_y), dtype=np.float64)
        for f_idx, (tr_i, va_i) in enumerate(splits):
            oof_ml_true[va_i] = _fit_predict_catboost(
                x_cls_tv[tr_i], tv_y[tr_i], x_cls_tv[va_i], spec, log_scale, seed * 10 + f_idx, threads
            )

        # 2. maplight_v2_kermt_svd & lgbm_v2_kermt_svd (PCA fit strictly inside each fold / full train_val)
        emb_tv_pca, emb_te_pca = _fit_transform_pca(oof_emb, test_emb, pca_dim, seed)
        x_svd_tv = np.hstack([x_cls_tv, emb_tv_pca])
        x_svd_te = np.hstack([x_cls_te, emb_te_pca])

        te_ml_svd = _fit_predict_catboost(x_svd_tv, tv_y, x_svd_te, spec, log_scale, seed, threads)
        te_lgb_svd = _fit_predict_lgbm(x_svd_tv, tv_y, x_svd_te, spec, log_scale, seed, threads)

        oof_ml_svd = np.zeros(len(tv_y), dtype=np.float64)
        oof_lgb_svd = np.zeros(len(tv_y), dtype=np.float64)
        for f_idx, (tr_i, va_i) in enumerate(splits):
            f_emb_tr, f_emb_va = _fit_transform_pca(oof_emb[tr_i], oof_emb[va_i], pca_dim, seed * 10 + f_idx)
            fx_tr = np.hstack([x_cls_tv[tr_i], f_emb_tr])
            fx_va = np.hstack([x_cls_tv[va_i], f_emb_va])
            oof_ml_svd[va_i] = _fit_predict_catboost(
                fx_tr, tv_y[tr_i], fx_va, spec, log_scale, seed * 10 + f_idx, threads
            )
            oof_lgb_svd[va_i] = _fit_predict_lgbm(
                fx_tr, tv_y[tr_i], fx_va, spec, log_scale, seed * 10 + f_idx, threads
            )

        oof_map = {
            "kermt_single_task": kermt_oof,
            "maplight_true": oof_ml_true,
            "maplight_v2_kermt_svd": oof_ml_svd,
            "lgbm_v2_kermt_svd": oof_lgb_svd,
        }
        test_map = {
            "kermt_single_task": kermt_test,
            "maplight_true": te_ml_true,
            "maplight_v2_kermt_svd": te_ml_svd,
            "lgbm_v2_kermt_svd": te_lgb_svd,
        }

        # 3. Optional full 3400-dim OOF KERMT embeddings + True MapLight
        if run_full_emb:
            x_full_tv = np.hstack([x_cls_tv, oof_emb])
            x_full_te = np.hstack([x_cls_te, test_emb])
            te_ml_full = _fit_predict_catboost(x_full_tv, tv_y, x_full_te, spec, log_scale, seed, threads)
            oof_ml_full = np.zeros(len(tv_y), dtype=np.float64)
            for f_idx, (tr_i, va_i) in enumerate(splits):
                oof_ml_full[va_i] = _fit_predict_catboost(
                    x_full_tv[tr_i], tv_y[tr_i], x_full_tv[va_i], spec, log_scale, seed * 10 + f_idx, threads
                )
            oof_map["maplight_v2_kermt_full"] = oof_ml_full
            test_map["maplight_v2_kermt_full"] = te_ml_full

        # 4. Strictly leak-free OOF-selected blend
        te_blend, blend_info = select_oof_blend(oof_map, test_map, tv_y, spec)
        per_seed_blend_info[str(seed)] = blend_info

        for m in model_names:
            preds_by_model[m].append({spec.name: test_map[m]})
        preds_by_model["blend_v2_kermt"].append({spec.name: te_blend})

        # Save per-seed OOF + test predictions (including SMILES order for alignment verification)
        save_kw = {
            "tv_smiles": np.asarray(tv_smiles),
            "test_smiles": np.asarray(test_smiles),
            "tv_y": tv_y,
            "test_blend_v2_kermt": te_blend,
        }
        for k, v in oof_map.items():
            save_kw[f"oof_{k}"] = v
        for k, v in test_map.items():
            save_kw[f"test_{k}"] = v
        np.savez_compressed(seed_out_npz, **save_kw)

        print(
            f"  [{spec.name}] seed={seed} done in {time.perf_counter() - ts:.1f}s | "
            f"OOF={blend_info['individual_oof_scores']} | blend_oof={blend_info['oof_score']} ({blend_info['mode']}) w={blend_info['weights']}",
            flush=True,
        )

    eval_results = {}
    for m, pred_list in preds_by_model.items():
        res = group.evaluate_many(pred_list)
        eval_results[m] = res[spec.name]

    summary = {
        "endpoint": spec.name,
        "dataset_type": spec.dataset_type,
        "tdc_metric": spec.tdc_metric,
        "higher_is_better": spec.higher_is_better,
        "log_scale": log_scale,
        "cv_type": "per_seed_bemis_murcko_scaffold",
        "n_tv": n_tv,
        "n_cv_folds": n_cv_folds,
        "pca_dim": pca_dim,
        "run_full_emb": run_full_emb,
        "kermt_root": str(kermt_root),
        "evaluate_many": eval_results,
        "per_seed_blend": per_seed_blend_info,
        "elapsed_seconds": round(time.perf_counter() - t0, 2),
    }
    (ep_out_dir / "results.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(f"=== FINAL [{spec.name}] ({summary['elapsed_seconds']}s) ===", flush=True)
    print(json.dumps(eval_results, indent=2), flush=True)
    return summary


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--endpoint", type=str, default=None)
    ap.add_argument("--endpoint-index", type=int, default=None)
    ap.add_argument("--kermt-root", type=Path, default=Path(os.environ.get("PARETOADMET_ROOT", "."), "results/v2/kermt_scaffold"))
    ap.add_argument("--out-root", type=Path, default=Path(os.environ.get("PARETOADMET_ROOT", "."), "results/v2/maplight_v2_scaffold"))
    ap.add_argument("--tdc-data-dir", type=Path, required=True)
    ap.add_argument("--pca-dim", type=int, default=128)
    ap.add_argument("--n-cv-folds", type=int, default=5)
    ap.add_argument("--threads", type=int, default=int(os.environ.get("SLURM_CPUS_PER_TASK", "16")))
    ap.add_argument("--skip-full-emb-above", type=int, default=0)
    args = ap.parse_args()

    from tdc.benchmark_group import admet_group
    group = admet_group(path=str(args.tdc_data_dir))

    if args.endpoint is not None:
        spec = ENDPOINT_BY_NAME[args.endpoint.lower()]
    elif args.endpoint_index is not None:
        spec = ENDPOINTS_22[args.endpoint_index]
    else:
        raise SystemExit("Must pass --endpoint or --endpoint-index")

    run_endpoint(
        spec=spec,
        group=group,
        kermt_root=args.kermt_root,
        out_root=args.out_root,
        pca_dim=args.pca_dim,
        n_cv_folds=args.n_cv_folds,
        threads=args.threads,
        skip_full_emb_above=args.skip_full_emb_above,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
