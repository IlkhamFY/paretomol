"""Merge per-endpoint TDC scaffold splits into KERMT multitask CSVs.

KERMT reads a header whose first column is ``smiles`` and whose remaining
columns are tasks (``kermt/util/utils.py`` ``get_task_names``). An empty
field is a missing label (``kermt/data/moldataset.py`` stores ``''`` as
``None``, and ``MolCollator`` masks those cells out of the loss).
"""

from __future__ import annotations

import csv
from pathlib import Path

# Oral Profile objectives in the ParetoMol sidebar, in column order.
# These four TDC ADME sets are binary classification.
ORAL_PROFILE_TASKS = (
    "HIA_Hou",
    "BBB_Martins",
    "Pgp_Broccatelli",
    "Bioavailability_Ma",
)

# A molecule that is held out for any endpoint stays held out for all of them,
# so a train label cannot leak through another endpoint's test split.
SPLIT_RANK = {"train": 0, "valid": 1, "test": 2}
SPLIT_NAMES = ("train", "valid", "test")


def merge_labeled_splits(
    per_task: dict[str, dict[str, list[tuple[str, float]]]],
    tasks: tuple[str, ...] | list[str] = ORAL_PROFILE_TASKS,
) -> dict[str, list[tuple[str, dict[str, float]]]]:
    """Return ``{split: [(smiles, {task: label})]}``.

    ``per_task[task][split]`` is the TDC scaffold split for that endpoint.
    The strictest split wins (test > valid > train). The first label seen
    for a (smiles, task) pair is kept.
    """
    assigned: dict[str, str] = {}
    labels: dict[str, dict[str, float]] = {}
    for task in tasks:
        splits = per_task[task]
        unknown = set(splits) - set(SPLIT_RANK)
        if unknown:
            raise ValueError(f"{task}: unknown split name(s) {sorted(unknown)}")
        for split, rows in splits.items():
            for smiles, label in rows:
                current = assigned.get(smiles)
                if current is None or SPLIT_RANK[split] > SPLIT_RANK[current]:
                    assigned[smiles] = split
                slot = labels.setdefault(smiles, {})
                if task not in slot:
                    slot[task] = float(label)
    buckets: dict[str, list[tuple[str, dict[str, float]]]] = {name: [] for name in SPLIT_NAMES}
    for smiles, split in assigned.items():
        buckets[split].append((smiles, labels[smiles]))
    for name in SPLIT_NAMES:
        buckets[name].sort(key=lambda item: item[0])
    return buckets


def write_kermt_csv(
    path: Path,
    rows: list[tuple[str, dict[str, float]]],
    tasks: tuple[str, ...] | list[str] = ORAL_PROFILE_TASKS,
) -> None:
    """Write a KERMT finetune CSV. Missing labels are empty fields, not ``nan``."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["smiles", *tasks])
        for smiles, labels in rows:
            writer.writerow([
                smiles,
                *["" if task not in labels else _format_label(labels[task]) for task in tasks],
            ])


def _format_label(value: float) -> str:
    if float(value).is_integer():
        return str(int(value))
    return repr(float(value))
