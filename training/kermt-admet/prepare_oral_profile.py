"""Download the four Oral Profile TDC ADME sets and write KERMT CSVs.

TDC (``tdc/single_pred/single_pred_dataset.py``) returns
``get_split(method="scaffold")`` as dataframes with columns ``Drug_ID``,
``Drug`` (SMILES), and ``Y``, and keys ``train``, ``valid``, ``test``.
"""

from __future__ import annotations

from pathlib import Path

from splits import ORAL_PROFILE_TASKS, merge_labeled_splits, write_kermt_csv

# TDC scaffold-split defaults (seed and fractions on ``get_split``).
SCAFFOLD_SEED = 42
SCAFFOLD_FRAC = (0.7, 0.1, 0.2)


def _canonicalize(smiles: str) -> str | None:
    from rdkit import Chem
    mol = Chem.MolFromSmiles(smiles) if smiles else None
    if mol is None or mol.GetNumHeavyAtoms() == 0:
        return None
    return Chem.MolToSmiles(mol, isomericSmiles=True)


def _rows_from_frame(frame) -> tuple[list[tuple[str, float]], int]:
    rows: list[tuple[str, float]] = []
    dropped = 0
    seen: set[str] = set()
    for smiles, label in zip(frame["Drug"].tolist(), frame["Y"].tolist()):
        canonical = _canonicalize(str(smiles))
        if canonical is None or canonical in seen:
            dropped += 1
            continue
        seen.add(canonical)
        rows.append((canonical, float(label)))
    return rows, dropped


def load_tdc_scaffold_splits():
    """Fetch each endpoint and return ``(per_task, dropped_counts)``."""
    try:
        from tdc.single_pred import ADME
    except ImportError as exc:
        raise SystemExit(
            "PyTDC is not installed. From the KERMT conda env run: "
            "pip install -r training/kermt-admet/requirements.txt"
        ) from exc

    per_task: dict[str, dict[str, list[tuple[str, float]]]] = {}
    dropped: dict[str, int] = {}
    for name in ORAL_PROFILE_TASKS:
        dataset = ADME(name=name)
        split = dataset.get_split(
            method="scaffold",
            seed=SCAFFOLD_SEED,
            frac=list(SCAFFOLD_FRAC),
        )
        per_task[name] = {}
        dropped[name] = 0
        for key in ("train", "valid", "test"):
            if key not in split:
                raise SystemExit(f"TDC split for {name} has no {key!r} frame (keys: {sorted(split)})")
            rows, n_dropped = _rows_from_frame(split[key])
            per_task[name][key] = rows
            dropped[name] += n_dropped
    return per_task, dropped


def write_oral_profile_csvs(data_dir: Path) -> dict[str, int]:
    per_task, dropped = load_tdc_scaffold_splits()
    merged = merge_labeled_splits(per_task, ORAL_PROFILE_TASKS)
    data_dir.mkdir(parents=True, exist_ok=True)
    write_kermt_csv(data_dir / "train.csv", merged["train"])
    write_kermt_csv(data_dir / "val.csv", merged["valid"])
    write_kermt_csv(data_dir / "test.csv", merged["test"])
    counts = {name: len(merged[name]) for name in ("train", "valid", "test")}
    counts["dropped"] = sum(dropped.values())
    return counts
