#!/usr/bin/env python3
"""Clean 3-stream scaffold-OOF meta-blend across the 22 TDC ADMET endpoints.

Streams (clean, zero supervised ADMET pretraining; no externally supervised embeddings):
  1. kermt_single_task       fine-tuned single-task NV-KERMT-70M-v2-1
  2. MapLight v2 family      maplight_true / maplight_v2_kermt_svd / lgbm_v2_kermt_svd
  3. frozen_resmlp           frozen pretrained KERMT embeddings + residual MLP head

Reads only saved per-seed OOF and test predictions. Writes only to
results/v2/clean_3stream_meta/.

Alignment fix: in results/v2/maplight_v2/<ep>/seed_{2..5}_preds.npz the cached
oof_maplight_true array is stored in seed-1 train_val row order (it was cached on
seed 1 and reused), while tv_y is in that seed's own order. It is re-ordered into
the seed's order by matching train_val SMILES (with occurrence index for
duplicates) from results/single/<ep>/seed_{s}/oof_and_test_embeddings.npz.
All other OOF arrays are verified to be in the seed's own order.

Pre-registered fixed recipes (same rule on all 22 endpoints, per seed):
  clean_3stream_meta    PRIMARY. Streams = kermt_single_task, the MapLight-family
                        member with the best scaffold-OOF score for that seed
                        (tie -> fixed order maplight_v2_kermt_svd, maplight_true,
                        lgbm_v2_kermt_svd), frozen_resmlp. Weights + transform
                        (raw/logit/rank for classification, rank/log10 for
                        Spearman, raw for MAE) chosen by the unchanged
                        select_oof_blend() from maplight_v2_hybrid.py, on OOF only.
  clean_3stream_fixed   SENSITIVITY. Same, but MapLight stream fixed to
                        maplight_v2_kermt_svd.
  clean_5stream_meta    SENSITIVITY. blend_v2_kermt candidate set (kermt +
                        3 MapLight members, maplight_true realigned) + frozen.
  blend_v2_kermt_realigned  DIAGNOSTIC. blend_v2_kermt recipe re-run with
                        maplight_true OOF realigned.
Selection never uses test labels. Test predictions are only passed to
group.evaluate_many after all weights are fixed.
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sys
import time
from pathlib import Path

import numpy as np

ROOT = Path(os.environ.get("PARETOADMET_ROOT", "."))
_HERE = Path(__file__).resolve().parent
for _p in (str(_HERE), str(_HERE.parent)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from endpoints_22 import ENDPOINTS_22, TDC_SEEDS  # noqa: E402
import maplight_v2_hybrid as M  # noqa: E402

MAPLIGHT_FAMILY = ["maplight_v2_kermt_svd", "maplight_true", "lgbm_v2_kermt_svd"]
MODELS = [
    "kermt_single_task",
    "blend_v2_kermt",
    "clean_3stream_meta",
    "clean_3stream_fixed",
    "clean_5stream_meta",
    "blend_v2_kermt_realigned",
    "frozen_resmlp",
]


def keyed(smiles):
    cnt, out = {}, []
    for x in smiles:
        x = str(x)
        k = cnt.get(x, 0)
        cnt[x] = k + 1
        out.append((x, k))
    return out


def better(a, b, hib):
    return a > b if hib else a < b


def load_seed(ep, seed, seed1_pos):
    ml = np.load(ROOT / "results/v2/maplight_v2" / ep / f"seed_{seed}_preds.npz")
    fr = np.load(ROOT / "results/v2/frozen_resmlp" / ep / f"seed_{seed}_preds.npz")
    sg = np.load(ROOT / "results/single" / ep / f"seed_{seed}/oof_and_test_embeddings.npz", allow_pickle=True)
    tv_y = np.asarray(ml["tv_y"], dtype=np.float64)
    align = {
        "frozen_tv_y_equal": bool(np.array_equal(fr["tv_y"], tv_y)),
        "single_tv_y_equal": bool(np.array_equal(sg["tv_y"], tv_y)),
        "frozen_tv_smiles_equal_single": bool(np.array_equal(fr["tv_smiles"].astype(str), sg["tv_smiles"].astype(str))),
        "frozen_test_smiles_equal_single": bool(np.array_equal(fr["test_smiles"].astype(str), sg["test_smiles"].astype(str))),
        "kermt_oof_equal_single": bool(np.allclose(ml["oof_kermt_single_task"], sg["oof_preds"])),
        "kermt_test_equal_single": bool(np.allclose(ml["test_kermt_single_task"], sg["test_preds"])),
    }
    to1 = np.array([seed1_pos[k] for k in keyed(sg["tv_smiles"].astype(str))], dtype=np.int64)
    oof = {
        "kermt_single_task": np.asarray(ml["oof_kermt_single_task"], dtype=np.float64),
        "maplight_true": np.asarray(ml["oof_maplight_true"], dtype=np.float64)[to1],
        "maplight_v2_kermt_svd": np.asarray(ml["oof_maplight_v2_kermt_svd"], dtype=np.float64),
        "lgbm_v2_kermt_svd": np.asarray(ml["oof_lgbm_v2_kermt_svd"], dtype=np.float64),
        "frozen_resmlp": np.asarray(fr["oof_preds"], dtype=np.float64),
    }
    test = {
        "kermt_single_task": np.asarray(ml["test_kermt_single_task"], dtype=np.float64),
        "maplight_true": np.asarray(ml["test_maplight_true"], dtype=np.float64),
        "maplight_v2_kermt_svd": np.asarray(ml["test_maplight_v2_kermt_svd"], dtype=np.float64),
        "lgbm_v2_kermt_svd": np.asarray(ml["test_lgbm_v2_kermt_svd"], dtype=np.float64),
        "frozen_resmlp": np.asarray(fr["test_preds"], dtype=np.float64),
        "blend_v2_kermt": np.asarray(ml["test_blend_v2_kermt"], dtype=np.float64),
    }
    align["maplight_true_was_reordered"] = bool(seed != 1 and not np.array_equal(to1, np.arange(len(to1))))
    return tv_y, oof, test, align


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tdc-data-dir", default=str(ROOT / "tdc_data"))
    ap.add_argument("--out-root", default=str(ROOT / "results/v2/clean_3stream_meta"))
    args = ap.parse_args()
    out_root = Path(args.out_root)
    out_root.mkdir(parents=True, exist_ok=True)

    from tdc.benchmark_group import admet_group

    group = admet_group(path=args.tdc_data_dir)
    t0 = time.perf_counter()
    summary = {"recipes": __doc__, "endpoints": {}}

    for spec in ENDPOINTS_22:
        ep = spec.name
        hib = spec.higher_is_better
        sg1 = np.load(ROOT / "results/single" / ep / "seed_1/oof_and_test_embeddings.npz", allow_pickle=True)
        seed1_pos = {k: i for i, k in enumerate(keyed(sg1["tv_smiles"].astype(str)))}
        preds = {m: [] for m in MODELS}
        info = {}
        align_all = {}
        ep_dir = out_root / ep
        ep_dir.mkdir(parents=True, exist_ok=True)
        for seed in TDC_SEEDS:
            tv_y, oof, test, align = load_seed(ep, seed, seed1_pos)
            if not all(v for k, v in align.items() if k != "maplight_true_was_reordered"):
                raise SystemExit(f"Alignment failure {ep} seed {seed}: {align}")
            align_all[str(seed)] = align

            oof_scores = {k: float(M.eval_metric(tv_y, v, spec)) for k, v in oof.items()}
            ml_choice = MAPLIGHT_FAMILY[0]
            for k in MAPLIGHT_FAMILY[1:]:
                if better(oof_scores[k], oof_scores[ml_choice], hib):
                    ml_choice = k

            seed_info = {"oof_scores": {k: round(v, 5) for k, v in oof_scores.items()}, "maplight_choice": ml_choice}
            out_arrays = {"tv_y": tv_y}

            names = ["kermt_single_task", ml_choice, "frozen_resmlp"]
            te, bi = M.select_oof_blend({n: oof[n] for n in names}, {n: test[n] for n in names}, tv_y, spec)
            preds["clean_3stream_meta"].append({ep: te})
            seed_info["clean_3stream_meta"] = bi
            out_arrays["test_clean_3stream_meta"] = te

            names = ["kermt_single_task", "maplight_v2_kermt_svd", "frozen_resmlp"]
            te, bi = M.select_oof_blend({n: oof[n] for n in names}, {n: test[n] for n in names}, tv_y, spec)
            preds["clean_3stream_fixed"].append({ep: te})
            seed_info["clean_3stream_fixed"] = bi
            out_arrays["test_clean_3stream_fixed"] = te

            names = ["kermt_single_task", "maplight_true", "maplight_v2_kermt_svd", "lgbm_v2_kermt_svd", "frozen_resmlp"]
            te, bi = M.select_oof_blend({n: oof[n] for n in names}, {n: test[n] for n in names}, tv_y, spec)
            preds["clean_5stream_meta"].append({ep: te})
            seed_info["clean_5stream_meta"] = bi
            out_arrays["test_clean_5stream_meta"] = te

            names = ["kermt_single_task", "maplight_true", "maplight_v2_kermt_svd", "lgbm_v2_kermt_svd"]
            te, bi = M.select_oof_blend({n: oof[n] for n in names}, {n: test[n] for n in names}, tv_y, spec)
            preds["blend_v2_kermt_realigned"].append({ep: te})
            seed_info["blend_v2_kermt_realigned"] = bi
            out_arrays["test_blend_v2_kermt_realigned"] = te

            preds["kermt_single_task"].append({ep: test["kermt_single_task"]})
            preds["blend_v2_kermt"].append({ep: test["blend_v2_kermt"]})
            preds["frozen_resmlp"].append({ep: test["frozen_resmlp"]})
            np.savez_compressed(ep_dir / f"seed_{seed}_preds.npz", **out_arrays)
            info[str(seed)] = seed_info
            print(f"[{ep}] seed {seed} ml_choice={ml_choice} 3stream={seed_info['clean_3stream_meta']}", flush=True)

        evals = {m: group.evaluate_many(preds[m])[ep] for m in MODELS}
        summary["endpoints"][ep] = {
            "metric": spec.tdc_metric,
            "higher_is_better": hib,
            "evaluate_many": evals,
            "per_seed": info,
            "alignment": align_all,
        }
        print(f"=== {ep}: " + json.dumps(evals), flush=True)

    summary["elapsed_seconds"] = round(time.perf_counter() - t0, 1)
    (out_root / "summary_all22.json").write_text(json.dumps(summary, indent=2) + "\n")
    with open(out_root / "summary_all22.csv", "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["endpoint", "metric"] + [f"{m}_mean" for m in MODELS] + [f"{m}_std" for m in MODELS])
        for ep, d in summary["endpoints"].items():
            ev = d["evaluate_many"]
            w.writerow([ep, d["metric"]] + [ev[m][0] for m in MODELS] + [ev[m][1] for m in MODELS])
    print(f"done in {summary['elapsed_seconds']}s", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
