"""Build the ``python main.py finetune`` command for the oral-profile run.

Flags are the ones ``kermt/util/parsing.py`` ``add_finetune_args`` actually
defines, checked against NVIDIA-BioNeMo/KERMT v2.1.0 (commit
5134ace11f9448d2f6a9cfe57c003f042611c840). ``load_checkpoint`` copies every
key in ``get_model_args()`` from the pretrained checkpoint onto the run
before the model is built, so encoder flags are taken from that checkpoint
rather than from the finetune parser defaults (``activation=ReLU``,
``embedding_output_type=atom``), which are not the v2.1 backbone.
"""

from __future__ import annotations

import sys
from argparse import Namespace
from pathlib import Path
from typing import Any

# Value flags present on the finetune parser. Passed only when the
# checkpoint's saved args contain them.
ARCH_VALUE_FLAGS = (
    "hidden_size",
    "depth",
    "num_attn_head",
    "num_mt_block",
    "activation",
    "embedding_output_type",
    "attn_scope",
    "dyn_depth_share",
)

# ``load_checkpoint`` will not correct these if the checkpoint omits them,
# and the finetune defaults disagree with the v2.1 model card.
REQUIRED_ARCH_KEYS = (
    "hidden_size",
    "depth",
    "num_attn_head",
    "activation",
    "embedding_output_type",
)

# Per-task heads. ``ffn_num_task_specific_layers > 0`` with no
# ``--task_groups`` gives each task column its own head
# (``add_finetune_args`` help text, and ``kermt/model/models.py``).
HEAD_FLAGS = {
    # README finetune example uses a 700-wide, 3-layer trunk. The task-affinity
    # example adds two per-task layers of width 400. With no --task_groups,
    # each endpoint is its own group.
    "ffn_hidden_size": 700,
    "ffn_num_layers": 3,
    "ffn_num_task_specific_layers": 2,
    "ffn_task_specific_hidden_size": 400,
}

def _as_dict(saved: Any) -> dict[str, Any]:
    if isinstance(saved, Namespace):
        return vars(saved)
    if isinstance(saved, dict):
        return saved
    raise TypeError(f"checkpoint args must be a Namespace or dict, got {type(saved).__name__}")


def _flag_value(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, str):
        return value
    # The pretrain parser types ``hidden_size`` as float (possibly a numpy
    # scalar). The finetune parser types it as int, and argparse rejects
    # ``"800.0"``.
    try:
        number = float(value)
    except (TypeError, ValueError):
        return str(value)
    if number.is_integer():
        return str(int(number))
    return str(number)


def assert_checkpoint_can_grow_heads(saved: Any, num_tasks: int) -> None:
    """Refuse a checkpoint whose saved args would rebuild the wrong head.

    ``kermt/util/utils.py`` ``load_checkpoint`` copies ``get_model_args()``
    from the checkpoint after the CSV has set ``num_tasks``. A pretrained
    file that already stores ``num_tasks`` or a different FFN geometry would
    ignore the flags below.
    """
    raw = _as_dict(saved)
    missing = [key for key in REQUIRED_ARCH_KEYS if raw.get(key) is None]
    if missing:
        raise ValueError(
            "Checkpoint saved_args is missing "
            + ", ".join(missing)
            + ". Those keys are not inferred, and the finetune parser defaults "
            "are not the Contrastive KERMT v2.1 backbone."
        )
    if "num_tasks" in raw and raw["num_tasks"] not in (None, num_tasks):
        raise ValueError(
            f"Checkpoint saved_args.num_tasks={raw['num_tasks']!r}, but this "
            f"CSV has {num_tasks} tasks. load_checkpoint would build that "
            "head instead of one output per endpoint."
        )
    for key, want in HEAD_FLAGS.items():
        if key in raw and raw[key] not in (None, want):
            raise ValueError(
                f"Checkpoint saved_args.{key}={raw[key]!r} would override "
                f"--{key} {want}. Fine-tune from the pretrained backbone, "
                "not from a checkpoint that already has a different head."
            )
    if raw.get("task_groups") not in (None,):
        raise ValueError(
            f"Checkpoint saved_args.task_groups={raw['task_groups']!r} would "
            "override the per-endpoint heads this pipeline attaches."
        )


def arch_argv_from_saved_args(saved: Any) -> list[str]:
    """Encoder flags copied from the checkpoint so the command matches what loads."""
    raw = _as_dict(saved)
    argv: list[str] = []
    for key in ARCH_VALUE_FLAGS:
        if key in raw and raw[key] is not None:
            argv += [f"--{key}", _flag_value(raw[key])]
    if raw.get("self_attention"):
        argv.append("--self_attention")
        for key in ("attn_hidden", "attn_out"):
            if raw.get(key) is not None:
                argv += [f"--{key}", _flag_value(raw[key])]
    for key in ("attach_fea", "encode_dyn_depth"):
        if raw.get(key):
            argv.append(f"--{key}")
    for key in ("zero_pad_row", "res_connection"):
        if key not in raw or raw[key] is None:
            continue
        argv.append(f"--{key}" if raw[key] else f"--no-{key}")
    return argv


def build_finetune_argv(
    *,
    kermt_repo: Path,
    train_csv: Path,
    val_csv: Path,
    test_csv: Path,
    checkpoint: Path,
    save_dir: Path,
    saved_args: Any,
    epochs: int = 30,
    batch_size: int = 32,
    seed: int = 0,
) -> list[str]:
    """Argv for ``main.py finetune`` inside the KERMT checkout.

    Separate val and test paths are the TDC scaffold splits.
    ``task/train.py`` ``load_data`` does not re-split when both are set.
    ``--split_type scaffold_balanced`` is still required by the parser.
    """
    assert_checkpoint_can_grow_heads(saved_args, num_tasks=4)
    main_py = kermt_repo / "main.py"
    argv = [
        sys.executable,
        "-u",
        str(main_py),
        "finetune",
        "--data_path", str(train_csv),
        "--separate_val_path", str(val_csv),
        "--separate_test_path", str(test_csv),
        "--save_dir", str(save_dir),
        "--checkpoint_path", str(checkpoint),
        "--dataset_type", "classification",
        "--metric", "auc",
        "--split_type", "scaffold_balanced",
        "--ensemble_size", "1",
        "--num_folds", "1",
        "--epochs", str(epochs),
        "--batch_size", str(batch_size),
        "--init_lr", "1e-4",
        "--max_lr", "1e-4",
        "--final_lr", "2e-5",
        "--dropout", "0.0",
        "--bond_drop_rate", "0.1",
        "--dist_coff", "0.15",
        "--seed", str(seed),
        "--no_features_scaling",
        "--features_generator", "rdkit_2d_normalized_cuik_molmaker",
        "--rdkit2D_normalization_type", "fast",
        "--use_cuikmolmaker_featurization",
        "--show_individual_scores",
        # load_checkpoint overwrites these from the backbone unless named here.
        # They do not change a restored tensor's shape (KEEP_CLI_ALLOWED).
        "--keep_cli_args", "dropout", "bond_drop_rate", "dist_coff",
    ]
    for key, value in HEAD_FLAGS.items():
        argv += [f"--{key}", str(value)]
    argv += arch_argv_from_saved_args(saved_args)
    return argv
