#!/usr/bin/env python3
"""Fine-tune Contrastive KERMT v2.1 on the four Oral Profile TDC endpoints.

Run this from the KERMT v2.1.0 conda env, on a machine with a CUDA GPU.
It clones the pinned KERMT source if needed, downloads
``nvidia/NV-KERMT-70M-v2-1``, writes scaffold-split CSVs, and calls
``python main.py finetune``. The best checkpoint is copied to
``checkpoints/oral-profile/model.pt`` only after its state dict is checked
for task-head keys. This script does not invent a checkpoint if training
does not run.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

from finetune_cmd import build_finetune_argv
from prepare_oral_profile import SCAFFOLD_FRAC, SCAFFOLD_SEED, write_oral_profile_csvs
from splits import ORAL_PROFILE_TASKS

HERE = Path(__file__).resolve().parent
# Tag v2.1.0. Verified as the commit that contains main.py finetune and the
# task-head prefixes mol_atom_from_atom_ffn. / mol_atom_from_bond_ffn.
KERMT_COMMIT = "5134ace11f9448d2f6a9cfe57c003f042611c840"
KERMT_TAG = "v2.1.0"
# skills/kermt-finetune/config/released_model.json
HF_REPO = "nvidia/NV-KERMT-70M-v2-1"
HF_REVISION = "6a53abeb85e6ce8fa549c7bc6d6d4ed42ff0367b"
CKPT_NAME = "kermt_contrastive_v2.1.pt"
TASK_FFN_PREFIXES = (
    "mol_atom_from_atom_ffn.",
    "mol_atom_from_bond_ffn.",
)


def _run(argv: list[str], **kwargs) -> None:
    print("+", " ".join(argv), flush=True)
    subprocess.run(argv, check=True, **kwargs)


def ensure_kermt_repo(dest: Path) -> Path:
    if os.environ.get("KERMT_REPO"):
        repo = Path(os.environ["KERMT_REPO"]).resolve()
        if not (repo / "main.py").is_file():
            raise SystemExit(f"KERMT_REPO={repo} has no main.py")
        return repo
    if (dest / "main.py").is_file():
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    _run([
        "git", "clone", "--branch", KERMT_TAG, "--depth", "1",
        "https://github.com/NVIDIA-BioNeMo/KERMT.git", str(dest),
    ])
    commit = subprocess.check_output(
        ["git", "-C", str(dest), "rev-parse", "HEAD"], text=True,
    ).strip()
    if commit != KERMT_COMMIT:
        raise SystemExit(
            f"KERMT tag {KERMT_TAG} resolved to {commit}, expected {KERMT_COMMIT}. "
            "Refusing to fine-tune against a different source tree."
        )
    return dest


def ensure_backbone(dest: Path) -> Path:
    ckpt = dest / CKPT_NAME
    vocab = [
        dest / "pretrain_atom_vocab.json",
        dest / "pretrain_bond_vocab.json",
        dest / "pretrain_smiles_vocab.pkl",
    ]
    if ckpt.is_file() and all(path.is_file() for path in vocab):
        return ckpt
    try:
        from huggingface_hub import snapshot_download
    except ImportError as exc:
        raise SystemExit(
            "huggingface_hub is not installed. It ships in the KERMT conda env."
        ) from exc
    dest.mkdir(parents=True, exist_ok=True)
    snapshot_download(repo_id=HF_REPO, revision=HF_REVISION, local_dir=str(dest))
    if not ckpt.is_file():
        raise SystemExit(f"Download finished but {ckpt} is missing")
    return ckpt


def _saved_args(checkpoint: Path):
    import torch
    state = torch.load(checkpoint, map_location="cpu", weights_only=False)
    if "args" not in state or "state_dict" not in state:
        raise SystemExit(f"{checkpoint} is not a KERMT save_checkpoint file")
    return state["args"]


def _require_gpu() -> None:
    import torch
    if not torch.cuda.is_available() or torch.cuda.device_count() < 1:
        raise SystemExit(
            "No CUDA GPU is visible, so finetuning was not started and no "
            "checkpoint was written. KERMT main.py finetune requires a GPU "
            "(the --gpu choices are the visible CUDA devices). Need an NVIDIA "
            "GPU with a driver that supports CUDA 12.6."
        )


def _best_checkpoint(save_dir: Path) -> Path:
    # task/cross_validate.py writes fold_{n}; task/train.py writes model_{m}/model.pt.
    path = save_dir / "fold_0" / "model_0" / "model.pt"
    if not path.is_file():
        found = sorted(save_dir.rglob("model.pt"))
        found = [item for item in found if item.name == "model.pt"]
        if len(found) != 1:
            raise SystemExit(
                f"Expected {path} after finetune. Found {found or 'nothing'}. "
                "No checkpoint was copied."
            )
        path = found[0]
    return path


def _assert_task_heads(path: Path) -> list[str]:
    import torch
    state = torch.load(path, map_location="cpu", weights_only=False)
    keys = list(state["state_dict"].keys())
    if keys and all(key.startswith("module.") for key in keys):
        keys = [key[len("module."):] for key in keys]
    # Same prefixes as skills/kermt-finetune/scripts/check_checkpoint.py TASK_FFN_PREFIXES.
    if not any(key.startswith(TASK_FFN_PREFIXES) for key in keys):
        raise SystemExit(
            f"{path} has no mol_atom_from_*_ffn weights. It is not a fine-tuned "
            "checkpoint. Nothing was published as the oral-profile model."
        )
    args = state["args"]
    names = list(getattr(args, "task_names", []) or [])
    if names != list(ORAL_PROFILE_TASKS):
        raise SystemExit(
            f"{path} task_names={names}, expected {list(ORAL_PROFILE_TASKS)}. "
            "The checkpoint was not copied."
        )
    return names


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--epochs", type=int, default=30)
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument(
        "--out",
        type=Path,
        default=HERE / "checkpoints" / "oral-profile" / "model.pt",
        help="Where to copy fold_0/model_0/model.pt after a successful run",
    )
    args = parser.parse_args()

    repo = ensure_kermt_repo(HERE / ".kermt")
    backbone = ensure_backbone(HERE / "models" / "NV-KERMT-70M-v2-1")
    data_dir = HERE / "data"
    counts = write_oral_profile_csvs(data_dir)
    print(
        f"TDC scaffold splits (seed {SCAFFOLD_SEED}, frac {list(SCAFFOLD_FRAC)}): "
        f"train={counts['train']} valid={counts['valid']} test={counts['test']} "
        f"dropped_invalid_or_duplicate={counts['dropped']}",
        flush=True,
    )

    saved = _saved_args(backbone)
    save_dir = HERE / "runs" / "finetune"
    argv = build_finetune_argv(
        kermt_repo=repo,
        train_csv=data_dir / "train.csv",
        val_csv=data_dir / "val.csv",
        test_csv=data_dir / "test.csv",
        checkpoint=backbone,
        save_dir=save_dir,
        saved_args=saved,
        epochs=args.epochs,
        batch_size=args.batch_size,
        seed=args.seed,
    )
    (HERE / "runs").mkdir(parents=True, exist_ok=True)
    (HERE / "runs" / "finetune-argv.txt").write_text(" ".join(argv) + "\n")
    print("Finetune command:", " ".join(argv), flush=True)

    _require_gpu()
    env = os.environ.copy()
    env["PYTHONPATH"] = str(repo) + os.pathsep + env.get("PYTHONPATH", "")
    env.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")
    _run(argv, cwd=repo, env=env)

    best = _best_checkpoint(save_dir)
    tasks = _assert_task_heads(best)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(best, args.out)
    manifest = {
        "checkpoint": str(args.out.resolve()),
        "source": str(best),
        "backbone": HF_REPO,
        "backbone_revision": HF_REVISION,
        "kermt_commit": KERMT_COMMIT,
        "tasks": tasks,
        "dataset_type": "classification",
        "scores_are": "class probability after sigmoid, in [0, 1]",
        "epochs": args.epochs,
        "batch_size": args.batch_size,
    }
    args.out.with_suffix(".json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(f"Wrote fine-tuned checkpoint to {args.out}", flush=True)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except subprocess.CalledProcessError as exc:
        print(f"Command failed with exit code {exc.returncode}", file=sys.stderr)
        raise SystemExit(exc.returncode) from exc
