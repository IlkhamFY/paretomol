#!/usr/bin/env python3
"""Resume MapLight v2 for one endpoint from saved seed_*_preds.npz files.

Reuses the exact functions of maplight_v2_hybrid.py (imported, not modified).
Seeds whose seed_<k>_preds.npz already exists are loaded from disk; their
per_seed_blend info is recomputed deterministically with select_oof_blend and
checked against the saved test blend. Missing seeds are trained with the same
code path as run_endpoint, including the seed-1 caches (scaffold splits and
classical maplight_true OOF) exactly as the uninterrupted run would have them.
Writes results.json with the same schema as the finished endpoints.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

import numpy as np

_THIS_DIR = Path(__file__).resolve().parent
for _p in (str(_THIS_DIR), str(_THIS_DIR.parent)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import maplight_v2_hybrid as M  # noqa: E402
from endpoints_22 import ENDPOINT_BY_NAME, TDC_SEEDS  # noqa: E402


def md5(p: Path) -> str:
    return hashlib.md5(p.read_bytes()).hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--endpoint", required=True)
    ap.add_argument("--results-root", type=Path, required=True)
    ap.add_argument("--out-root", type=Path, required=True)
    ap.add_argument("--tdc-data-dir", type=Path, required=True)
    ap.add_argument("--pca-dim", type=int, default=128)
    ap.add_argument("--threads", type=int, default=8)
    ap.add_argument("--skip-full-emb-above", type=int, default=0)
    args = ap.parse_args()

    t0 = time.perf_counter()
    spec = ENDPOINT_BY_NAME[args.endpoint.lower()]
    log_scale = spec.name in M.LOG_SCALE_ENDPOINTS
    ep_single_dir = args.results_root / "single" / spec.name
    ep_out_dir = args.out_root / spec.name
    if (ep_out_dir / "results.json").exists():
        raise SystemExit(f"results.json already exists in {ep_out_dir}; refusing to overwrite")

    model_names = ["kermt_single_task", "maplight_true", "maplight_v2_kermt_svd", "lgbm_v2_kermt_svd"]
    npz1 = np.load(ep_single_dir / "seed_1" / "oof_and_test_embeddings.npz", allow_pickle=True)
    n_tv = len(npz1["tv_smiles"])
    run_full_emb = n_tv <= args.skip_full_emb_above
    if run_full_emb:
        model_names.append("maplight_v2_kermt_full")
    n_cv_folds = 5 if n_tv <= 4000 else 3
    pca_dim = args.pca_dim
    threads = args.threads
    print(f"[{spec.name}] RESUME n_tv={n_tv}, metric={spec.tdc_metric}, log_scale={log_scale}, "
          f"n_cv_folds={n_cv_folds}, run_full_emb={run_full_emb}, threads={threads}", flush=True)

    # Seed-1 caches exactly as in run_endpoint (computed on seed 1 tv_smiles order)
    tv_smiles_1 = [str(s) for s in npz1["tv_smiles"].tolist()]
    splits = M.scaffold_kfold_splits(tv_smiles_1, n_splits=n_cv_folds)

    expected_keys = {"tv_y", "test_blend_v2_kermt"} | {f"oof_{m}" for m in model_names} | {f"test_{m}" for m in model_names}

    preds_by_model = {m: [] for m in model_names + ["blend_v2_kermt"]}
    per_seed_blend_info: dict[str, dict] = {}
    cached_cls_oof = None
    saved_md5 = {}

    from tdc.benchmark_group import admet_group
    group = admet_group(path=str(args.tdc_data_dir))

    for seed in TDC_SEEDS:
        ts = time.perf_counter()
        saved_path = ep_out_dir / f"seed_{seed}_preds.npz"
        npz_path = ep_single_dir / f"seed_{seed}" / "oof_and_test_embeddings.npz"
        if not npz_path.is_file():
            raise SystemExit(f"Missing OOF embeddings: {npz_path}")
        d = np.load(npz_path, allow_pickle=True)
        tv_smiles = [str(s) for s in d["tv_smiles"].tolist()]
        tv_y = np.asarray(d["tv_y"], dtype=np.float64)

        if saved_path.is_file():
            saved_md5[seed] = md5(saved_path)
            sd = np.load(saved_path)
            if set(sd.files) != expected_keys:
                raise SystemExit(f"Unexpected keys in {saved_path}: {sd.files}")
            if not np.array_equal(sd["tv_y"], tv_y):
                raise SystemExit(f"tv_y mismatch between {saved_path} and single-task npz")
            if not np.array_equal(sd["oof_kermt_single_task"], np.asarray(d["oof_preds"], dtype=np.float64)):
                raise SystemExit(f"oof kermt mismatch in {saved_path}")
            if not np.array_equal(sd["test_kermt_single_task"], np.asarray(d["test_preds"], dtype=np.float64)):
                raise SystemExit(f"test kermt mismatch in {saved_path}")
            oof_map = {m: np.asarray(sd[f"oof_{m}"], dtype=np.float64) for m in model_names}
            test_map = {m: np.asarray(sd[f"test_{m}"], dtype=np.float64) for m in model_names}
            te_blend, blend_info = M.select_oof_blend(oof_map, test_map, tv_y, spec)
            if not np.allclose(te_blend, sd["test_blend_v2_kermt"], rtol=0, atol=1e-12):
                raise SystemExit(f"Recomputed blend differs from saved blend in {saved_path}")
            te_blend = np.asarray(sd["test_blend_v2_kermt"], dtype=np.float64)
            if seed == 1:
                cached_cls_oof = oof_map["maplight_true"].copy()
            per_seed_blend_info[str(seed)] = blend_info
            for m in model_names:
                preds_by_model[m].append({spec.name: test_map[m]})
            preds_by_model["blend_v2_kermt"].append({spec.name: te_blend})
            print(f"  [{spec.name}] seed={seed} LOADED from {saved_path.name} | "
                  f"OOF={blend_info['individual_oof_scores']} | blend_oof={blend_info['oof_score']} ({blend_info['mode']}) w={blend_info['weights']}",
                  flush=True)
            continue

        if cached_cls_oof is None:
            raise SystemExit("seed_1_preds.npz must exist to restore the cached classical OOF")

        # ---- identical to run_endpoint body for a non-first seed ----
        kermt_oof = np.asarray(d["oof_preds"], dtype=np.float64)
        oof_emb = np.asarray(d["oof_emb"], dtype=np.float32)
        test_smiles = [str(s) for s in d["test_smiles"].tolist()]
        kermt_test = np.asarray(d["test_preds"], dtype=np.float64)
        test_emb = np.asarray(d["test_emb"], dtype=np.float32)

        x_cls_tv = M.featurize_smiles(tv_smiles)
        x_cls_te = M.featurize_smiles(test_smiles)

        te_ml_true = M._fit_predict_catboost(x_cls_tv, tv_y, x_cls_te, spec, log_scale, seed, threads)
        oof_ml_true = cached_cls_oof

        emb_tv_pca, emb_te_pca = M._fit_transform_pca(oof_emb, test_emb, pca_dim, seed)
        x_svd_tv = np.hstack([x_cls_tv, emb_tv_pca])
        x_svd_te = np.hstack([x_cls_te, emb_te_pca])

        te_ml_svd = M._fit_predict_catboost(x_svd_tv, tv_y, x_svd_te, spec, log_scale, seed, threads)
        te_lgb_svd = M._fit_predict_lgbm(x_svd_tv, tv_y, x_svd_te, spec, log_scale, seed, threads)

        oof_ml_svd = np.zeros(len(tv_y), dtype=np.float64)
        oof_lgb_svd = np.zeros(len(tv_y), dtype=np.float64)
        for f_idx, (tr_i, va_i) in enumerate(splits):
            f_emb_tr, f_emb_va = M._fit_transform_pca(oof_emb[tr_i], oof_emb[va_i], pca_dim, seed * 10 + f_idx)
            fx_tr = np.hstack([x_cls_tv[tr_i], f_emb_tr])
            fx_va = np.hstack([x_cls_tv[va_i], f_emb_va])
            oof_ml_svd[va_i] = M._fit_predict_catboost(fx_tr, tv_y[tr_i], fx_va, spec, log_scale, seed * 10 + f_idx, threads)
            oof_lgb_svd[va_i] = M._fit_predict_lgbm(fx_tr, tv_y[tr_i], fx_va, spec, log_scale, seed * 10 + f_idx, threads)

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

        if run_full_emb:
            x_full_tv = np.hstack([x_cls_tv, oof_emb])
            x_full_te = np.hstack([x_cls_te, test_emb])
            te_ml_full = M._fit_predict_catboost(x_full_tv, tv_y, x_full_te, spec, log_scale, seed, threads)
            oof_ml_full = np.zeros(len(tv_y), dtype=np.float64)
            for f_idx, (tr_i, va_i) in enumerate(splits):
                oof_ml_full[va_i] = M._fit_predict_catboost(x_full_tv[tr_i], tv_y[tr_i], x_full_tv[va_i], spec, log_scale, seed * 10 + f_idx, threads)
            oof_map["maplight_v2_kermt_full"] = oof_ml_full
            test_map["maplight_v2_kermt_full"] = te_ml_full

        te_blend, blend_info = M.select_oof_blend(oof_map, test_map, tv_y, spec)
        per_seed_blend_info[str(seed)] = blend_info

        for m in model_names:
            preds_by_model[m].append({spec.name: test_map[m]})
        preds_by_model["blend_v2_kermt"].append({spec.name: te_blend})

        save_kw = {"tv_y": tv_y, "test_blend_v2_kermt": te_blend}
        for k, v in oof_map.items():
            save_kw[f"oof_{k}"] = v
        for k, v in test_map.items():
            save_kw[f"test_{k}"] = v
        np.savez_compressed(saved_path, **save_kw)

        print(f"  [{spec.name}] seed={seed} done in {time.perf_counter() - ts:.1f}s | "
              f"OOF={blend_info['individual_oof_scores']} | blend_oof={blend_info['oof_score']} ({blend_info['mode']}) w={blend_info['weights']}",
              flush=True)

    for seed, h in saved_md5.items():
        if md5(ep_out_dir / f"seed_{seed}_preds.npz") != h:
            raise SystemExit(f"seed_{seed}_preds.npz changed during resume")
    print(f"saved seeds unchanged: {sorted(saved_md5)}", flush=True)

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
        "n_tv": n_tv,
        "n_cv_folds": n_cv_folds,
        "pca_dim": pca_dim,
        "run_full_emb": run_full_emb,
        "evaluate_many": eval_results,
        "per_seed_blend": per_seed_blend_info,
        "elapsed_seconds": round(time.perf_counter() - t0, 2),
    }
    (ep_out_dir / "results.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(f"=== FINAL [{spec.name}] ({summary['elapsed_seconds']}s) ===", flush=True)
    print(json.dumps(eval_results, indent=2), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
