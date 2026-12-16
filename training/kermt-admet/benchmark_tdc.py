#!/usr/bin/env python3
"""Official TDC ADMET Group five-seed evaluation of the oral-profile fine-tune.

The model, loss, and flags are the multitask command in ``finetune_cmd.py``.
This script only changes the tables: each seed uses
``admet_group.get`` and ``get_train_valid_split(..., split_type='default')``.
The checkpoint kept for prediction is the one KERMT already selects on
validation AUC. The test tables are not used to stop or to pick that
checkpoint. Scores reported as the submission are ``group.evaluate_many``.

KERMT v2.1.0 refuses to parse ``--gpu`` when ``torch.cuda.device_count()``
is 0, and calls ``torch.cuda.set_device`` before it honors ``--no_cuda``.
On a machine with no CUDA device this script patches those three sites in
the local ``.kermt`` checkout (gitignored) and passes ``--no_cuda``. The
architecture, hyperparameters, and selection rule stay the ones in
``finetune_cmd.py``.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd

from finetune_cmd import build_finetune_argv
from prepare_oral_profile import _rows_from_frame
from splits import ORAL_PROFILE_TASKS, merge_labeled_splits, write_kermt_csv
from train import HERE, ensure_backbone, ensure_kermt_repo

SEEDS = (1, 2, 3, 4, 5)
# Reported on the TDC ADMET leaderboard as mean +/- std. Used only to
# compare intervals after evaluate_many; not used to train or to select.
LEADERBOARD = {
    "HIA_Hou": {"mean": 0.993, "std": 0.005, "method": "MiniMol"},
    "BBB_Martins": {"mean": 0.924, "std": 0.003, "method": "MiniMol"},
    "Pgp_Broccatelli": {"mean": 0.942, "std": 0.002, "method": "MiniMol"},
    "Bioavailability_Ma": {
        "mean": 0.753,
        "std": 0.000,
        "method": "HistGradientBoostingClassifier, DeepMol",
    },
}

_GPU_CHOICES_OLD = """    parser.add_argument('--gpu', type=int, default=0,
                        choices=list(range(torch.cuda.device_count())),
                        help='Which GPU to use')"""
_GPU_CHOICES_NEW = """    _gpu_choices = list(range(torch.cuda.device_count())) or [0]
    parser.add_argument('--gpu', type=int, default=0,
                        choices=_gpu_choices,
                        help='Which GPU to use')"""
_TRAIN_SET_DEVICE_OLD = """    if not is_distributed and args.gpu is not None:
        torch.cuda.set_device(args.gpu)"""
_TRAIN_SET_DEVICE_NEW = """    if not is_distributed and args.gpu is not None and torch.cuda.is_available():
        torch.cuda.set_device(args.gpu)"""
_PREDICT_SET_DEVICE_OLD = """    if args.gpu is not None:
        torch.cuda.set_device(args.gpu)"""
_PREDICT_SET_DEVICE_NEW = """    if args.gpu is not None and torch.cuda.is_available():
        torch.cuda.set_device(args.gpu)"""


def _cuda_available() -> bool:
    import torch
    return bool(torch.cuda.is_available() and torch.cuda.device_count() > 0)


def _patch_cpu_entrypoint(repo: Path) -> None:
    """Let ``main.py finetune`` and ``predict`` start when no CUDA device exists."""
    replacements = (
        (repo / "kermt" / "util" / "parsing.py", _GPU_CHOICES_OLD, _GPU_CHOICES_NEW),
        (repo / "task" / "train.py", _TRAIN_SET_DEVICE_OLD, _TRAIN_SET_DEVICE_NEW),
        (repo / "task" / "predict.py", _PREDICT_SET_DEVICE_OLD, _PREDICT_SET_DEVICE_NEW),
    )
    for path, old, new in replacements:
        text = path.read_text()
        if new in text:
            continue
        if old not in text:
            raise SystemExit(
                f"Cannot patch {path} for CPU. The KERMT checkout does not "
                "contain the expected --gpu / set_device lines, so training "
                "was not started."
            )
        path.write_text(text.replace(old, new, 1))


def _load_group(data_root: Path):
    try:
        from tdc.benchmark_group import admet_group
    except ImportError as exc:
        raise SystemExit(
            "PyTDC is not installed. pip install -r training/kermt-admet/requirements.txt"
        ) from exc
    return admet_group(path=str(data_root))


def _official_tables(group, seed: int):
    """Train/valid from the seeded official split; test from ``group.get``."""
    per_task: dict[str, dict[str, list]] = {}
    tests: dict[str, pd.DataFrame] = {}
    dropped: dict[str, int] = {}
    for name in ORAL_PROFILE_TASKS:
        benchmark = group.get(name)
        train, valid = group.get_train_valid_split(
            benchmark=name, split_type="default", seed=seed,
        )
        test = benchmark["test"]
        if list(test.columns)[:1] != ["Drug"] and "Drug" not in test.columns:
            raise SystemExit(f"{name} test frame has no Drug column: {list(test.columns)}")
        per_task[name] = {}
        dropped[name] = 0
        for key, frame in (("train", train), ("valid", valid), ("test", test)):
            rows, n_dropped = _rows_from_frame(frame)
            per_task[name][key] = rows
            dropped[name] += n_dropped
        tests[name] = test.reset_index(drop=True)
    return per_task, tests, dropped


def _write_split_csvs(seed_dir: Path, per_task) -> dict[str, int]:
    merged = merge_labeled_splits(per_task, ORAL_PROFILE_TASKS)
    data_dir = seed_dir / "data"
    write_kermt_csv(data_dir / "train.csv", merged["train"])
    write_kermt_csv(data_dir / "val.csv", merged["valid"])
    write_kermt_csv(data_dir / "test.csv", merged["test"])
    return {name: len(merged[name]) for name in ("train", "valid", "test")}


def _run(argv: list[str], cwd: Path, env: dict[str, str], log_path: Path) -> None:
    log_path.parent.mkdir(parents=True, exist_ok=True)
    print("+", " ".join(argv), flush=True)
    with log_path.open("a") as handle:
        handle.write("+ " + " ".join(argv) + "\n")
        handle.flush()
        proc = subprocess.run(argv, cwd=cwd, env=env, stdout=handle, stderr=subprocess.STDOUT)
    if proc.returncode != 0:
        raise SystemExit(
            f"Command failed with exit code {proc.returncode}. Log: {log_path}"
        )


def _child_env(repo: Path) -> dict[str, str]:
    env = os.environ.copy()
    env["PYTHONPATH"] = str(repo) + os.pathsep + env.get("PYTHONPATH", "")
    env.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")
    env.setdefault("PYTHONUNBUFFERED", "1")
    # Unset so main.py stays on the single-process path. WORLD_SIZE would
    # require a GPU even when the value is 1.
    env.pop("WORLD_SIZE", None)
    return env


def _best_checkpoint(save_dir: Path) -> Path:
    path = save_dir / "fold_0" / "model_0" / "model.pt"
    if path.is_file():
        return path
    found = [item for item in save_dir.rglob("model.pt") if item.name == "model.pt"]
    if len(found) != 1:
        raise SystemExit(f"Expected one model.pt under {save_dir}, found {found or 'nothing'}")
    return found[0]


def _predict_one(
    *,
    repo: Path,
    checkpoint: Path,
    smiles: list[str],
    out_csv: Path,
    env: dict[str, str],
    log_path: Path,
    no_cuda: bool,
) -> pd.DataFrame:
    data_csv = out_csv.with_suffix(".input.csv")
    data_csv.parent.mkdir(parents=True, exist_ok=True)
    pd.DataFrame({"smiles": smiles}).to_csv(data_csv, index=False)
    argv = [
        sys.executable, "-u", str(repo / "main.py"), "predict",
        "--data_path", str(data_csv),
        "--output_path", str(out_csv),
        "--checkpoint_path", str(checkpoint),
        "--features_generator", "rdkit_2d_normalized_cuik_molmaker",
        "--use_cuikmolmaker_featurization",
        "--no_features_scaling",
        "--batch_size", "32",
    ]
    if no_cuda:
        argv.append("--no_cuda")
    _run(argv, cwd=repo, env=env, log_path=log_path)
    return pd.read_csv(out_csv)


def _canonical(group, name: str) -> str:
    return group.get(name)["name"]


def _endpoint_scores(group, preds_by_name: dict[str, list[float]]) -> dict:
    """One ``group.evaluate`` call. Values are the 3-decimal scores it stores.

    ``evaluate`` renames each endpoint to the benchmark-group id
    (``hia_hou``, ``bbb_martins``, ...). The returned dict keeps the Oral
    Profile names used everywhere else in this directory.
    """
    from sklearn.metrics import roc_auc_score
    evaluated = group.evaluate(preds_by_name)
    out = {}
    for name in ORAL_PROFILE_TASKS:
        block = evaluated[_canonical(group, name)]
        metric, value = next(iter(block.items()))
        y = np.asarray(preds_by_name[name], dtype=float)
        test = group.get(name)["test"]
        raw = float(roc_auc_score(test["Y"].to_numpy(), y))
        out[name] = {
            "tdc_name": _canonical(group, name),
            "metric": metric,
            "auroc_tdc_rounded": value,
            "auroc_raw": raw,
            "n_test": int(len(y)),
        }
    return out


def _intervals_overlap(a_mean: float, a_std: float, b_mean: float, b_std: float) -> bool:
    a_lo, a_hi = a_mean - a_std, a_mean + a_std
    b_lo, b_hi = b_mean - b_std, b_mean + b_std
    return bool(a_lo <= b_hi and b_lo <= a_hi)


def _jsonable(value):
    """Drop NumPy scalars so ``json.dumps`` can write ``evaluate_many``."""
    if isinstance(value, dict):
        return {str(key): _jsonable(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(item) for item in value]
    if isinstance(value, np.ndarray):
        return _jsonable(value.tolist())
    if isinstance(value, np.bool_):
        return bool(value)
    if isinstance(value, np.integer):
        return int(value)
    if isinstance(value, np.floating):
        return float(value)
    return value


def _write_results(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(_jsonable(payload), indent=2) + "\n")


def _train_seed(
    *,
    repo: Path,
    backbone: Path,
    saved_args,
    seed: int,
    seed_dir: Path,
    epochs: int,
    batch_size: int,
    no_cuda: bool,
    env: dict[str, str],
) -> Path:
    data_dir = seed_dir / "data"
    save_dir = seed_dir / "finetune"
    argv = build_finetune_argv(
        kermt_repo=repo,
        train_csv=data_dir / "train.csv",
        val_csv=data_dir / "val.csv",
        test_csv=data_dir / "test.csv",
        checkpoint=backbone,
        save_dir=save_dir,
        saved_args=saved_args,
        epochs=epochs,
        batch_size=batch_size,
        seed=seed,
    )
    if no_cuda:
        argv.append("--no_cuda")
    (seed_dir / "finetune-argv.txt").write_text(" ".join(argv) + "\n")
    _run(argv, cwd=repo, env=env, log_path=seed_dir / "train.log")
    return _best_checkpoint(save_dir)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--epochs", type=int, default=30)
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--seeds", type=int, nargs="+", default=list(SEEDS))
    parser.add_argument(
        "--results",
        type=Path,
        default=HERE / "tdc_five_seed_results.json",
    )
    parser.add_argument(
        "--tdc-data",
        type=Path,
        default=HERE / "runs" / "tdc-admet-group",
        help="Where admet_group caches the official train_val and test tables",
    )
    args = parser.parse_args()
    for seed in args.seeds:
        if seed not in SEEDS:
            raise SystemExit(f"Seed {seed} is outside the official five seeds {list(SEEDS)}")

    repo = ensure_kermt_repo(HERE / ".kermt")
    no_cuda = not _cuda_available()
    if no_cuda:
        _patch_cpu_entrypoint(repo)
        print("No CUDA device. Training with --no_cuda on CPU.", flush=True)
    else:
        print("CUDA device visible. Training on GPU.", flush=True)

    backbone = ensure_backbone(HERE / "models" / "NV-KERMT-70M-v2-1")
    import torch
    saved_state = torch.load(backbone, map_location="cpu", weights_only=False)
    saved_args = saved_state["args"]
    del saved_state

    group = _load_group(args.tdc_data)
    env = _child_env(repo)
    results_path = args.results
    if results_path.is_file():
        payload = json.loads(results_path.read_text())
    else:
        payload = {
            "benchmark": "TDC ADMET Group",
            "evaluator": "admet_group.evaluate_many",
            "endpoints": list(ORAL_PROFILE_TASKS),
            "seeds_requested": list(SEEDS),
            "split": "group.get + get_train_valid_split(split_type='default', seed)",
            "model_selection": (
                "KERMT keeps the checkpoint with the best validation AUC. "
                "The test set is not used to stop training or to choose the checkpoint. "
                "Early stopping in task/train.py is commented out, so each run "
                "trains for the full epoch budget and then predicts with the best "
                "validation checkpoint."
            ),
            "method": (
                "Multitask finetune of nvidia/NV-KERMT-70M-v2-1 via "
                "finetune_cmd.build_finetune_argv. One model per seed covers all "
                "four endpoints. A molecule in any endpoint's test split is held "
                "out of train and valid for every endpoint (splits.merge_labeled_splits)."
            ),
            "epochs": args.epochs,
            "batch_size": args.batch_size,
            "device": "cpu" if no_cuda else "cuda",
            "per_seed": {},
            "completed_seeds": [],
        }
    payload["epochs"] = args.epochs
    payload["batch_size"] = args.batch_size
    payload["device"] = "cpu" if no_cuda else "cuda"

    for seed in args.seeds:
        key = str(seed)
        if key in payload["per_seed"] and payload["per_seed"][key].get("status") == "complete":
            print(f"Seed {seed} already complete. Skipping.", flush=True)
            continue
        seed_dir = HERE / "runs" / "tdc-five-seed" / f"seed_{seed}"
        seed_dir.mkdir(parents=True, exist_ok=True)
        started = time.time()
        print(f"=== seed {seed}: official splits ===", flush=True)
        per_task, tests, dropped = _official_tables(group, seed)
        counts = _write_split_csvs(seed_dir, per_task)
        print(
            f"seed {seed} merged rows train={counts['train']} valid={counts['valid']} "
            f"test={counts['test']} dropped_invalid_or_duplicate={dropped}",
            flush=True,
        )
        checkpoint = _train_seed(
            repo=repo,
            backbone=backbone,
            saved_args=saved_args,
            seed=seed,
            seed_dir=seed_dir,
            epochs=args.epochs,
            batch_size=args.batch_size,
            no_cuda=no_cuda,
            env=env,
        )
        preds_by_name: dict[str, list[float]] = {}
        for name in ORAL_PROFILE_TASKS:
            frame = tests[name]
            pred_path = seed_dir / f"pred_{name}.csv"
            table = _predict_one(
                repo=repo,
                checkpoint=checkpoint,
                smiles=frame["Drug"].astype(str).tolist(),
                out_csv=pred_path,
                env=env,
                log_path=seed_dir / "predict.log",
                no_cuda=no_cuda,
            )
            if len(table) != len(frame):
                raise SystemExit(
                    f"seed {seed} {name}: prediction rows {len(table)} != test rows {len(frame)}"
                )
            if name not in table.columns:
                raise SystemExit(
                    f"seed {seed} {name}: prediction CSV columns {list(table.columns)}"
                )
            column = table[name]
            if column.isna().any():
                n_missing = int(column.isna().sum())
                raise SystemExit(
                    f"seed {seed} {name}: {n_missing} test SMILES produced no prediction. "
                    "Those rows were not scored."
                )
            preds_by_name[name] = [float(value) for value in column.tolist()]
        scores = _endpoint_scores(group, preds_by_name)
        payload["per_seed"][key] = {
            "status": "complete",
            "seconds": round(time.time() - started, 1),
            "merged_rows": counts,
            "dropped_invalid_or_duplicate": dropped,
            "checkpoint": str(checkpoint),
            "scores": scores,
            "predictions": preds_by_name,
        }
        done = sorted(int(item) for item, block in payload["per_seed"].items()
                      if block.get("status") == "complete")
        payload["completed_seeds"] = done
        _write_results(results_path, payload)
        print(f"seed {seed} scores: {json.dumps(scores)}", flush=True)

    done = payload["completed_seeds"]
    if done == list(SEEDS):
        ordered = []
        for seed in SEEDS:
            block = payload["per_seed"][str(seed)]
            ordered.append({
                name: block["predictions"][name] for name in ORAL_PROFILE_TASKS
            })
        summary = group.evaluate_many(ordered)
        if isinstance(summary, ValueError):
            raise SystemExit(str(summary))
        by_display = {_canonical(group, name): name for name in ORAL_PROFILE_TASKS}
        comparisons = {}
        summary_by_display = {}
        for canon, (mean, std) in summary.items():
            name = by_display[canon]
            summary_by_display[name] = [mean, std]
            board = LEADERBOARD[name]
            overlap = _intervals_overlap(mean, std, board["mean"], board["std"])
            comparisons[name] = {
                "ours_mean": mean,
                "ours_std": std,
                "leaderboard_mean": board["mean"],
                "leaderboard_std": board["std"],
                "leaderboard_method": board["method"],
                "intervals_overlap": overlap,
            }
        raw_means = []
        for name in ORAL_PROFILE_TASKS:
            raw_means.append(float(np.mean([
                payload["per_seed"][str(seed)]["scores"][name]["auroc_raw"]
                for seed in SEEDS
            ])))
        payload["evaluate_many"] = summary_by_display
        payload["evaluate_many_tdc_names"] = summary
        payload["leaderboard_comparison"] = comparisons
        payload["mean_of_endpoint_means"] = round(float(np.mean([
            summary_by_display[name][0] for name in ORAL_PROFILE_TASKS
        ])), 3)
        payload["mean_of_raw_endpoint_means"] = float(np.mean(raw_means))
        _write_results(results_path, payload)
        print("evaluate_many:", json.dumps(summary), flush=True)
        print("comparison:", json.dumps(comparisons), flush=True)
    else:
        print(
            f"Incomplete. Completed seeds: {done}. "
            f"Not calling evaluate_many (it requires all five).",
            flush=True,
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
