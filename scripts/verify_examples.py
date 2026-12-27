"""Verify every named molecule in src/utils/types.ts EXAMPLES against PubChem.

Run with:
    uv run --with rdkit --with requests python scripts/verify_examples.py
"""

from __future__ import annotations

import json
import re
import sys
import time
import urllib.parse
from pathlib import Path

import requests
from rdkit import Chem, RDLogger

RDLogger.DisableLog("rdApp.*")

REPO_ROOT = Path(__file__).resolve().parent.parent
TYPES_PATH = REPO_ROOT / "src" / "utils" / "types.ts"
CACHE_PATH = REPO_ROOT / "scripts" / ".pubchem_verify_cache.json"

NAME_ALIASES: dict[str, str] = {
    "penicillin_G": "penicillin g",
    "beta_carotene": "beta-carotene",
    "salicylic_acid": "salicylic acid",
    "LSD": "lysergic acid diethylamide",
    "amphetamine_MDA": "3,4-methylenedioxyamphetamine",
}


def extract_examples(ts_source: str) -> dict[str, list[tuple[str, str]]]:
    match = re.search(r"export const EXAMPLES\s*=\s*\{([\s\S]*?)\};", ts_source)
    if not match:
        raise RuntimeError("Could not locate EXAMPLES object in src/utils/types.ts")
    body = match.group(1)
    datasets: dict[str, list[tuple[str, str]]] = {}
    for block in re.finditer(r"(\w+):\s*`([^`]*)`", body):
        key = block.group(1)
        lines = [line.strip() for line in block.group(2).splitlines() if line.strip()]
        entries: list[tuple[str, str]] = []
        for line in lines:
            parts = line.split(None, 1)
            if len(parts) == 2:
                entries.append((parts[0], parts[1].strip()))
        datasets[key] = entries
    return datasets


def query_pubchem(name: str, session: requests.Session, cache: dict[str, dict[str, str] | None]) -> dict[str, str] | None:
    query_name = NAME_ALIASES.get(name, name.replace("_", " "))
    key = query_name.lower()
    if key in cache:
        return cache[key]
    encoded = urllib.parse.quote(query_name, safe="")
    url = f"https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/{encoded}/property/InChIKey,IsomericSMILES/JSON"
    time.sleep(0.22)
    resp = session.get(url, timeout=20)
    if resp.status_code == 404:
        cache[key] = None
        return None
    resp.raise_for_status()
    props = resp.json().get("PropertyTable", {}).get("Properties", [])
    if not props:
        cache[key] = None
        return None
    first = props[0]
    result = {
        "inchikey": str(first.get("InChIKey", "")),
        "smiles": str(first.get("IsomericSMILES", first.get("SMILES", ""))),
    }
    cache[key] = result
    return result


def load_cache() -> dict[str, dict[str, str] | None]:
    if not CACHE_PATH.exists():
        return {}
    return json.loads(CACHE_PATH.read_text(encoding="utf-8"))


def save_cache(cache: dict[str, dict[str, str] | None]) -> None:
    CACHE_PATH.write_text(json.dumps(cache, indent=2), encoding="utf-8")


def main() -> int:
    datasets = extract_examples(TYPES_PATH.read_text(encoding="utf-8"))
    cache = load_cache()
    session = requests.Session()
    session.headers.update({"User-Agent": "ParetoMol-ExamplesVerifier/1.0"})

    mismatches = 0
    stereo_diffs = 0
    not_found = 0
    exact_matches = 0
    total = 0

    try:
        for group, entries in datasets.items():
            for smiles, name in entries:
                total += 1
                mol = Chem.MolFromSmiles(smiles)
                if mol is None:
                    print(f"[INVALID]  {group}/{name}: {smiles}")
                    mismatches += 1
                    continue
                local_ik = Chem.MolToInchiKey(mol)
                pc = query_pubchem(name, session, cache)
                if pc is None:
                    print(f"[NOTFOUND] {group}/{name}")
                    not_found += 1
                    continue
                pc_ik = pc["inchikey"]
                if local_ik == pc_ik:
                    exact_matches += 1
                    continue
                if local_ik.split("-")[0] == pc_ik.split("-")[0]:
                    stereo_diffs += 1
                    print(f"[STEREO]   {group}/{name}: local={local_ik} pubchem={pc_ik} pc_smiles={pc['smiles']}")
                    continue
                mismatches += 1
                print(f"[MISMATCH] {group}/{name}: local={local_ik} pubchem={pc_ik} pc_smiles={pc['smiles']}")
    finally:
        save_cache(cache)

    print(
        f"\nSummary: total={total}, exact={exact_matches}, "
        f"stereo_diff={stereo_diffs}, mismatch={mismatches}, not_found={not_found}"
    )
    return 1 if mismatches > 0 else 0


if __name__ == "__main__":
    raise SystemExit(main())
