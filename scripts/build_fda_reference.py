"""Rebuild src/data/fda_oral_drugs.json from live ChEMBL approved oral small molecules.

Run with:
    uv run --with rdkit --with requests python scripts/build_fda_reference.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import TypedDict

import requests
from rdkit import Chem, RDLogger
from rdkit.Chem import Descriptors, rdMolDescriptors
from rdkit.Chem.MolStandardize import rdMolStandardize

RDLogger.DisableLog("rdApp.*")

CHEMBL_BASE = "https://www.ebi.ac.uk"
INITIAL_URL = (
    f"{CHEMBL_BASE}/chembl/api/data/molecule.json"
    "?max_phase=4&oral=true&molecule_type=Small%20molecule&withdrawn_flag=false&limit=1000"
)
OUTPUT_PATH = Path(__file__).resolve().parent.parent / "src" / "data" / "fda_oral_drugs.json"

SPOT_CHECK_DRUGS = [
    "atorvastatin",
    "rosuvastatin",
    "irbesartan",
    "esomeprazole",
    "glibenclamide",
    "efavirenz",
    "cimetidine",
    "ranitidine",
    "fluconazole",
    "metronidazole",
    "acyclovir",
    "sumatriptan",
    "hydrochlorothiazide",
    "amoxicillin",
    "aspirin",
    "ibuprofen",
    "imatinib",
    "erlotinib",
    "metformin",
    "warfarin",
]


class FDARecord(TypedDict):
    n: str
    s: str
    mw: float
    logp: float
    hbd: int
    hba: int
    tpsa: float
    tpsa_sp: float
    rb: int


def has_carbon(mol: Chem.Mol) -> bool:
    return any(atom.GetAtomicNum() == 6 for atom in mol.GetAtoms())


def build_record(raw: dict[str, object], chooser: rdMolStandardize.LargestFragmentChooser) -> tuple[str, FDARecord] | None:
    if raw.get("withdrawn_flag"):
        return None
    pref_name = raw.get("pref_name")
    if not isinstance(pref_name, str) or not pref_name.strip():
        return None
    structures = raw.get("molecule_structures")
    if not isinstance(structures, dict):
        return None
    raw_smiles = structures.get("canonical_smiles")
    if not isinstance(raw_smiles, str) or not raw_smiles.strip():
        return None

    mol = Chem.MolFromSmiles(raw_smiles)
    if mol is None:
        return None
    parent = chooser.choose(mol)
    if parent is None or not has_carbon(parent):
        return None
    inchikey = Chem.MolToInchiKey(parent)
    if not inchikey:
        return None

    canon_smiles = Chem.MolToSmiles(parent, isomericSmiles=True, canonical=True)
    record: FDARecord = {
        "n": pref_name.strip().lower(),
        "s": canon_smiles,
        "mw": round(float(Descriptors.MolWt(parent)), 2),
        "logp": round(float(Descriptors.MolLogP(parent)), 2),
        "hbd": int(Descriptors.NumHDonors(parent)),
        "hba": int(Descriptors.NumHAcceptors(parent)),
        "tpsa": round(float(rdMolDescriptors.CalcTPSA(parent, includeSandP=False)), 1),
        "tpsa_sp": round(float(rdMolDescriptors.CalcTPSA(parent, includeSandP=True)), 1),
        "rb": int(Descriptors.NumRotatableBonds(parent)),
    }
    return inchikey, record


def fetch_all_molecules() -> list[dict[str, object]]:
    session = requests.Session()
    session.headers.update({"Accept": "application/json", "User-Agent": "ParetoMol-ReferenceBuilder/1.0"})
    url: str | None = INITIAL_URL
    collected: list[dict[str, object]] = []
    page = 0
    while url:
        page += 1
        resp = session.get(url, timeout=60)
        resp.raise_for_status()
        payload = resp.json()
        mols = payload.get("molecules", [])
        collected.extend(mols)
        page_meta = payload.get("page_meta", {})
        next_rel = page_meta.get("next")
        print(f"Page {page}: fetched {len(mols)} (total {len(collected)} / {page_meta.get('total_count', '?')})")
        url = f"{CHEMBL_BASE}{next_rel}" if isinstance(next_rel, str) and next_rel else None
    return collected


def main() -> int:
    raw_molecules = fetch_all_molecules()
    chooser = rdMolStandardize.LargestFragmentChooser(preferOrganic=True)

    deduped: dict[str, FDARecord] = {}
    for raw in raw_molecules:
        parsed = build_record(raw, chooser)
        if parsed is None:
            continue
        inchikey, record = parsed
        if inchikey not in deduped:
            deduped[inchikey] = record

    records = sorted(deduped.values(), key=lambda r: r["n"])
    # Ensure no _alt / _analog / withdrawn phenacetin leaked in.
    bad_names = [r["n"] for r in records if "_alt" in r["n"] or "_analog" in r["n"] or r["n"] in ("phenacetin", "phenacetine")]
    if bad_names:
        print(f"ERROR: unexpected entries found: {bad_names}", file=sys.stderr)
        return 1

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(records, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    print(f"Wrote {len(records)} unique approved oral small-molecule records to {OUTPUT_PATH}")

    by_name = {r["n"]: r for r in records}
    missing = [name for name in SPOT_CHECK_DRUGS if name not in by_name]
    print(f"Spot-check present: {len(SPOT_CHECK_DRUGS) - len(missing)}/{len(SPOT_CHECK_DRUGS)}")
    if missing:
        print(f"Spot-check absent by exact pref_name (check salt/synonym if expected): {missing}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
