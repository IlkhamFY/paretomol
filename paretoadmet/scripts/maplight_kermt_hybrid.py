#!/usr/bin/env python3
"""Lever 1: MapLight + strictly out-of-fold KERMT hybrid under CatBoost/LightGBM.

Features per molecule:
- ECFP4 (Morgan radius=2, 2048-bit)
- Avalon fingerprint (1024-bit, when RDKit Avalon is available)
- ErG fingerprint (315-dim)
- ~200 RDKit 2D physicochemical descriptors (median-imputed + clipped strictly on train fold)
- Strictly out-of-fold KERMT embeddings (from kermt_tdc22.py oof_and_test_embeddings.npz)

Reports both:
1. classical_only (MapLight-style GBDT without KERMT embeddings)
2. hybrid_oof_kermt (MapLight classical features + strictly OOF KERMT embeddings)
Evaluated via official TDC group.evaluate_many across seeds 1-5.
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
from rdkit import Chem, RDLogger
from rdkit.Chem import AllChem, Descriptors, rdReducedGraphs
from sklearn.model_selection import KFold, StratifiedKFold

from endpoints_22 import ENDPOINT_BY_NAME, ENDPOINTS_22, TDC_SEEDS, EndpointSpec

RDLogger.DisableLog("rdApp.*")

try:
    from rdkit.Avalon import pyAvalonTools
    HAS_AVALON = True
except Exception:
    HAS_AVALON = False


def featurize_smiles(smiles_list: list[str]) -> np.ndarray:
    desc_fns = [fn for _, fn in Descriptors._descList]
    rows = []
    for smi in smiles_list:
        mol = Chem.MolFromSmiles(str(smi))
        if mol is None:
            n_av = 1024 if HAS_AVALON else 0
            rows.append(np.zeros(2048 + n_av + 315 + len(desc_fns), dtype=np.float32))
            continue
        ecfp = np.asarray(AllChem.GetMorganFingerprintAsBitVect(mol, 2, nBits=2048), dtype=np.float32)
        parts = [ecfp]
        if HAS_AVALON:
            av = np.asarray(pyAvalonTools.GetAvalonFP(mol, nBits=1024), dtype=np.float32)
            parts.append(av)
        erg = np.asarray(rdReducedGraphs.GetErGFingerprint(mol), dtype=np.float32)
        parts.append(erg)
        dvals = []
        for fn in desc_fns:
            try:
                v = float(fn(mol))
                if not np.isfinite(v):
                    v = np.nan
            except Exception:
                v = np.nan
            dvals.append(v)
        parts.append(np.asarray(dvals, dtype=np.float32))
        rows.append(np.concatenate(parts))
    return np.vstack(rows)


def _impute_fit_transform(x_tr: np.ndarray, x_va: np.ndarray, x_te: np.ndarray):
    med = np.nanmedian(x_tr, axis=0)
    med = np.where(np.isfinite(med), med, 0.0).astype(np.float32)
    def _clean(a: np.ndarray) -> np.ndarray:
        out = np.where(np.isfinite(a), a, med)
        return np.clip(out, -1e6, 1e6).astype(np.float32)
    return _clean(x_tr), _clean(x_va), _clean(x_te)


def _fit_gbdt(x_tr, y_tr, x_va, y_va, x_te, spec: EndpointSpec, seed: int):
    try:
        from catboost import CatBoostClassifier, CatBoostRegressor
        use_cb = True
    except ImportError:
        use_cb = False

    if use_cb:
        if spec.dataset_type == "classification":
            eval_m = "PRAUC" if spec.tdc_metric == "pr-auc" else "AUC"
            model = CatBoostClassifier(
                iterations=1500,
                learning_rate=0.03,
                depth=6,
                l2_leaf_reg=3.0,
                eval_metric=eval_m,
                random_seed=seed,
                verbose=False,
                thread_count=-1,
            )
            model.fit(x_tr, y_tr.astype(int), eval_set=(x_va, y_va.astype(int)), early_stopping_rounds=100, verbose=False)
            return model.predict_proba(x_te)[:, 1]
        loss_fn = "MAE" if spec.tdc_metric == "mae" else "RMSE"
        model = CatBoostRegressor(
            iterations=1500,
            learning_rate=0.03,
            depth=6,
            l2_leaf_reg=3.0,
            loss_function=loss_fn,
            random_seed=seed,
            verbose=False,
            thread_count=-1,
        )
        model.fit(x_tr, y_tr, eval_set=(x_va, y_va), early_stopping_rounds=100, verbose=False)
        return model.predict(x_te)

    import lightgbm as lgb
    if spec.dataset_type == "classification":
        model = lgb.LGBMClassifier(
            n_estimators=1500, learning_rate=0.03, num_leaves=31,
            subsample_for_bin=50000, colsample_bytree=0.7, subsample=0.8,
            random_state=seed, n_jobs=-1, verbosity=-1,
        )
        model.fit(
            x_tr, y_tr.astype(int),
            eval_set=[(x_va, y_va.astype(int))],
            callbacks=[lgb.early_stopping(100, verbose=False)],
        )
        return model.predict_proba(x_te)[:, 1]
    obj = "mae" if spec.tdc_metric == "mae" else "regression"
    model = lgb.LGBMRegressor(
        objective=obj, n_estimators=1500, learning_rate=0.03, num_leaves=31,
        colsample_bytree=0.7, subsample=0.8, random_state=seed, n_jobs=-1, verbosity=-1,
    )
    model.fit(
        x_tr, y_tr,
        eval_set=[(x_va, y_va)],
        callbacks=[lgb.early_stopping(100, verbose=False)],
    )
    return model.predict(x_te)


def run_hybrid(spec: EndpointSpec, group, results_root: Path, n_folds: int = 5) -> dict:
    t0 = time.perf_counter()
    ep_dir = results_root / "single" / spec.name
    classical_preds_list = []
    hybrid_preds_list = []

    for seed in TDC_SEEDS:
        npz_path = ep_dir / f"seed_{seed}" / "oof_and_test_embeddings.npz"
        if not npz_path.is_file():
            raise SystemExit(f"Missing OOF embeddings: {npz_path}. Run kermt_tdc22.py first.")
        d = np.load(npz_path, allow_pickle=True)
        tv_smiles = [str(s) for s in d["tv_smiles"].tolist()]
        tv_y = np.asarray(d["tv_y"], dtype=np.float64)
        oof_emb = np.asarray(d["oof_emb"], dtype=np.float32)
        test_smiles = [str(s) for s in d["test_smiles"].tolist()]
        test_emb = np.asarray(d["test_emb"], dtype=np.float32)

        x_cls_tv = featurize_smiles(tv_smiles)
        x_cls_te = featurize_smiles(test_smiles)
        x_hyb_tv = np.hstack([x_cls_tv, oof_emb])
        x_hyb_te = np.hstack([x_cls_te, test_emb])

        if spec.dataset_type == "classification":
            splitter = StratifiedKFold(n_splits=n_folds, shuffle=True, random_state=seed * 100 + 7)
            splits = list(splitter.split(x_cls_tv, tv_y.astype(int)))
        else:
            splitter = KFold(n_splits=n_folds, shuffle=True, random_state=seed * 100 + 7)
            splits = list(splitter.split(x_cls_tv))

        cls_folds, hyb_folds = [], []
        for f_idx, (tr_i, va_i) in enumerate(splits):
            c_tr, c_va, c_te = _impute_fit_transform(x_cls_tv[tr_i], x_cls_tv[va_i], x_cls_te)
            cls_folds.append(_fit_gbdt(c_tr, tv_y[tr_i], c_va, tv_y[va_i], c_te, spec, seed * 10 + f_idx))

            h_tr, h_va, h_te = _impute_fit_transform(x_hyb_tv[tr_i], x_hyb_tv[va_i], x_hyb_te)
            hyb_folds.append(_fit_gbdt(h_tr, tv_y[tr_i], h_va, tv_y[va_i], h_te, spec, seed * 10 + f_idx))

        classical_preds_list.append({spec.name: np.mean(np.stack(cls_folds, axis=0), axis=0)})
        hybrid_preds_list.append({spec.name: np.mean(np.stack(hyb_folds, axis=0), axis=0)})

    summary = {
        "endpoint": spec.name,
        "tdc_metric": spec.tdc_metric,
        "has_avalon": HAS_AVALON,
        "classical_only_evaluate_many": group.evaluate_many(classical_preds_list),
        "hybrid_oof_kermt_evaluate_many": group.evaluate_many(hybrid_preds_list),
        "elapsed_seconds": round(time.perf_counter() - t0, 2),
    }
    out_json = ep_dir / "maplight_hybrid_results.json"
    out_json.write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary, indent=2), flush=True)
    return summary


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--endpoint", type=str, default=None)
    ap.add_argument("--endpoint-index", type=int, default=None)
    ap.add_argument("--results-root", type=Path, required=True)
    ap.add_argument("--tdc-data-dir", type=Path, required=True)
    ap.add_argument("--n-folds", type=int, default=5)
    args = ap.parse_args()

    from tdc.benchmark_group import admet_group
    group = admet_group(path=str(args.tdc_data_dir))
    spec = ENDPOINTS_22[args.endpoint_index] if args.endpoint_index is not None else ENDPOINT_BY_NAME[args.endpoint.lower()]
    run_hybrid(spec, group, args.results_root, n_folds=args.n_folds)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
