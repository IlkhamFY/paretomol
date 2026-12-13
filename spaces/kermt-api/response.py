"""Turn KERMT prediction rows into the ParetoMol ``POST /predict`` body.

The client (``src/utils/admetBackend.ts`` ``mapKermtPredictResponse``) keeps
finite scalar fields on each result and drops everything else. Classification
heads already apply sigmoid in ``eval`` (``kermt/model/models.py``
``KermtFinetuneTask.forward``), so these numbers are probabilities.
"""

from __future__ import annotations

import math
from typing import Sequence

BACKBONE = "nvidia/NV-KERMT-70M-v2-1"

# skills/kermt-finetune/scripts/check_checkpoint.py TASK_FFN_PREFIXES.
# A state dict with one of these prefixes is a fine-tune (has_task_ffn).
TASK_FFN_PREFIXES = (
    "mol_atom_from_atom_ffn.",
    "mol_atom_from_bond_ffn.",
)

NO_CHECKPOINT_ERROR = (
    "No fine-tuned KERMT checkpoint is mounted. "
    "Train one with `python training/kermt-admet/train.py` and mount the saved "
    "model.pt at CHECKPOINT_PATH (on a Hugging Face Space, persistent storage "
    "is /data/kermt-admet/model.pt). The pretrained nvidia/NV-KERMT-70M-v2-1 "
    "weights have no ADMET task heads and are not used to invent scores."
)


def no_heads_error(path: str) -> str:
    return (
        f"The checkpoint at {path} has no task heads (has_task_ffn is false). "
        "It looks like a pretrained backbone. Mount the model.pt written by "
        "training/kermt-admet/train.py. This service does not turn embeddings "
        "into ADMET scores."
    )


def state_dict_has_task_heads(keys: Sequence[str]) -> bool:
    normalized = list(keys)
    if normalized and all(key.startswith("module.") for key in normalized):
        normalized = [key[len("module."):] for key in normalized]
    return any(key.startswith(TASK_FFN_PREFIXES) for key in normalized)


def prediction_payload(
    smiles: Sequence[str],
    names: Sequence[str] | None,
    task_names: Sequence[str],
    full_preds: Sequence[Sequence[float] | None],
) -> dict:
    """``full_preds[i]`` is ``None`` when that SMILES could not be featurized."""
    if len(full_preds) != len(smiles):
        raise ValueError(
            f"predictions ({len(full_preds)}) and smiles ({len(smiles)}) differ in length"
        )
    results = []
    properties: list[str] = []
    seen: set[str] = set()
    for index, smi in enumerate(smiles):
        name = smi
        if names is not None and index < len(names) and names[index]:
            name = names[index]
        row: dict[str, str | float] = {"name": name, "smiles": smi}
        preds = full_preds[index]
        if preds is not None:
            for task, value in zip(task_names, preds):
                number = _finite(value)
                if number is None:
                    continue
                row[task] = number
                if task not in seen:
                    seen.add(task)
                    properties.append(task)
        results.append(row)
    return {
        "results": results,
        "properties": properties,
        "task_heads": True,
        "backbone": BACKBONE,
    }


def _finite(value) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(number):
        return None
    return number
