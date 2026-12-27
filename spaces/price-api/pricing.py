"""Live multi-provider chemical pricing models, pack optimizer, and async connectors."""

from __future__ import annotations

import asyncio
import math
import os
import time
from urllib.parse import quote

import httpx
from pydantic import BaseModel, Field

CACHE_TTL_SECONDS = 86_400.0
MAX_CACHE_ENTRIES = 5_000
MAX_SMILES_PER_REQUEST = 50
REQUEST_TIMEOUT_SECONDS = 20.0

_UNIT_TO_GRAMS: dict[str, float] = {
    "ug": 1e-6,
    "µg": 1e-6,
    "mcg": 1e-6,
    "mg": 1e-3,
    "g": 1.0,
    "gr": 1.0,
    "gm": 1.0,
    "kg": 1e3,
}


class PriceQuote(BaseModel):
    price_usd: float = Field(..., gt=0)
    pack_qty: float = Field(..., gt=0)
    pack_unit: str
    supplier: str
    source: str
    buy_url: str | None = None


class MoleculePriceResult(BaseModel):
    smiles: str
    best_price_usd: float | None = None
    best_pack_qty: float | None = None
    best_pack_unit: str | None = None
    usd_per_g: float | None = None
    usd_per_mg: float | None = None
    supplier: str | None = None
    source: str | None = None
    buy_url: str | None = None
    quotes_count: int = 0


class PriceRequest(BaseModel):
    smiles: list[str] = Field(..., min_length=1, max_length=MAX_SMILES_PER_REQUEST)
    target_mg: float = Field(default=10.0, gt=0)


class PriceResponse(BaseModel):
    results: list[MoleculePriceResult]
    providers: list[str]


def configured_providers() -> list[str]:
    providers: list[str] = []
    if os.environ.get("MCULE_API_KEY", "").strip():
        providers.append("Mcule")
    if os.environ.get("MOLPORT_API_KEY", "").strip():
        providers.append("MolPort")
    if os.environ.get("CHEMSPACE_API_KEY", "").strip():
        providers.append("ChemSpace")
    return providers


def to_grams(qty: float, unit: str) -> float | None:
    if not math.isfinite(qty) or qty <= 0:
        return None
    factor = _UNIT_TO_GRAMS.get(unit.strip().lower())
    if factor is None:
        return None
    return qty * factor


def select_best_quote(
    smiles: str,
    quotes: list[PriceQuote],
    target_mg: float = 10.0,
) -> MoleculePriceResult:
    valid = [q for q in quotes if math.isfinite(q.price_usd) and q.price_usd > 0 and math.isfinite(q.pack_qty) and q.pack_qty > 0]
    if not valid:
        return MoleculePriceResult(smiles=smiles)

    target_g = target_mg / 1000.0
    sized = [(q, to_grams(q.pack_qty, q.pack_unit)) for q in valid]
    meeting_target = [pair for pair in sized if pair[1] is not None and pair[1] >= target_g]
    pool = [pair[0] for pair in meeting_target] if meeting_target else valid
    best = min(pool, key=lambda q: q.price_usd)

    unit_costs = [q.price_usd / g for q, g in sized if g is not None and g > 0]
    usd_per_g = round(min(unit_costs), 2) if unit_costs else None
    usd_per_mg = round(usd_per_g / 1000.0, 4) if usd_per_g is not None else None

    return MoleculePriceResult(
        smiles=smiles,
        best_price_usd=round(best.price_usd, 2),
        best_pack_qty=best.pack_qty,
        best_pack_unit=best.pack_unit,
        usd_per_g=usd_per_g,
        usd_per_mg=usd_per_mg,
        supplier=best.supplier,
        source=best.source,
        buy_url=best.buy_url,
        quotes_count=len(valid),
    )


def _float_or_none(value: object) -> float | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        num = float(value)
        return num if math.isfinite(num) and num > 0 else None
    if isinstance(value, str):
        try:
            num = float(value.strip())
        except ValueError:
            return None
        return num if math.isfinite(num) and num > 0 else None
    return None


def _dict_items(value: object) -> list[dict[str, object]]:
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, dict)]


def _str_or_default(value: object, default: str) -> str:
    if isinstance(value, str) and value.strip():
        return value.strip()
    return default


def _https_or_none(value: object) -> str | None:
    if isinstance(value, str) and value.strip().startswith("https://"):
        return value.strip()
    return None


def _parse_molport_load(payload: dict[str, object]) -> list[PriceQuote]:
    data = payload.get("Data")
    if not isinstance(data, dict):
        return []
    mol = data.get("Molecule")
    if not isinstance(mol, dict):
        return []
    molport_id = _str_or_default(mol.get("MolPort Id") or mol.get("MolportId"), "")
    buy_url = f"https://www.molport.com/shop/molecule-link/{quote(molport_id)}" if molport_id else None
    catalogues = mol.get("Catalogues")
    if not isinstance(catalogues, dict):
        return []

    groups = _dict_items(catalogues.get("Screening Compounds")) + _dict_items(
        catalogues.get("Building Blocks")
    )
    quotes: list[PriceQuote] = []
    for group in groups:
        base_supplier = _str_or_default(
            group.get("Supplier Name") or group.get("SupplierName") or group.get("Catalog Name"),
            "MolPort supplier",
        )
        entries: list[tuple[str, list[dict[str, object]]]] = [(base_supplier, _dict_items(group.get("Prices")))]
        nested_wrap = group.get("Catalogues")
        if isinstance(nested_wrap, dict):
            for nested in _dict_items(nested_wrap.get("Catalogue")):
                nested_supplier = _str_or_default(nested.get("Supplier Name"), base_supplier)
                entries.append((nested_supplier, _dict_items(nested.get("Prices"))))
        for supplier, prices in entries:
            for entry in prices:
                currency = _str_or_default(entry.get("Currency"), "USD").upper()
                if currency not in ("USD", "$"):
                    continue
                price_usd = _float_or_none(entry.get("Price"))
                pack_qty = _float_or_none(entry.get("Quantity") or entry.get("Amount"))
                if price_usd is None or pack_qty is None:
                    continue
                pack_unit = _str_or_default(entry.get("Measure"), "mg")
                quotes.append(
                    PriceQuote(
                        price_usd=price_usd,
                        pack_qty=pack_qty,
                        pack_unit=pack_unit,
                        supplier=supplier,
                        source="MolPort",
                        buy_url=buy_url,
                    )
                )
    return quotes


async def query_molport(client: httpx.AsyncClient, smiles: str, api_key: str) -> list[PriceQuote]:
    try:
        search = await client.post(
            "https://api.molport.com/api/chemical-search/search",
            json={"APIKey": api_key, "Structure": smiles, "SearchType": 5},
            timeout=REQUEST_TIMEOUT_SECONDS,
        )
        if not search.is_success:
            return []
        payload = search.json()
        data = payload.get("Data") if isinstance(payload, dict) else None
        molecules = _dict_items(data.get("Molecules")) if isinstance(data, dict) else []
        if not molecules:
            return []
        mol_id = molecules[0].get("Id")
        if not mol_id:
            return []
        detail = await client.get(
            "https://api.molport.com/api/molecule/load",
            params={"molecule": str(mol_id), "apikey": api_key},
            timeout=REQUEST_TIMEOUT_SECONDS,
        )
        if not detail.is_success:
            return []
        detail_json = detail.json()
        return _parse_molport_load(detail_json) if isinstance(detail_json, dict) else []
    except (httpx.HTTPError, ValueError):
        return []


async def query_mcule(client: httpx.AsyncClient, smiles: str, api_key: str) -> list[PriceQuote]:
    headers = {"Authorization": f"Token {api_key}"}
    try:
        res = await client.post(
            "https://mcule.com/api/v1/search/exact/",
            json={"query": smiles},
            headers=headers,
            timeout=REQUEST_TIMEOUT_SECONDS,
        )
        if not res.is_success:
            return []
        payload = res.json()
        results = _dict_items(payload.get("results")) if isinstance(payload, dict) else []
        if not results:
            return []
        mcule_id = _str_or_default(results[0].get("mcule_id"), "")
        if not mcule_id:
            return []
        detail = await client.get(
            f"https://mcule.com/api/v1/compound/{quote(mcule_id)}/",
            headers=headers,
            timeout=REQUEST_TIMEOUT_SECONDS,
        )
        if not detail.is_success:
            return []
        body = detail.json()
        if not isinstance(body, dict):
            return []
        buy_url = f"https://mcule.com/{quote(mcule_id)}"
        quotes: list[PriceQuote] = []
        for item in _dict_items(body.get("prices")):
            price_usd = _float_or_none(item.get("price") or item.get("price_usd"))
            pack_qty = _float_or_none(item.get("amount") or item.get("quantity"))
            if price_usd is None or pack_qty is None:
                continue
            pack_unit = _str_or_default(item.get("unit"), "mg")
            supplier = _str_or_default(item.get("supplier_name"), "Mcule")
            quotes.append(
                PriceQuote(
                    price_usd=price_usd,
                    pack_qty=pack_qty,
                    pack_unit=pack_unit,
                    supplier=supplier,
                    source="Mcule",
                    buy_url=buy_url,
                )
            )
        return quotes
    except (httpx.HTTPError, ValueError):
        return []


async def query_chemspace(client: httpx.AsyncClient, smiles: str, api_key: str) -> list[PriceQuote]:
    headers = {"Authorization": f"Bearer {api_key}"}
    try:
        res = await client.post(
            "https://api.chem-space.com/v4/search/exact",
            params={"count": 5, "page": 1, "categories": "CSBB,CSSB"},
            data={"SMILES": smiles},
            headers=headers,
            timeout=REQUEST_TIMEOUT_SECONDS,
        )
        if not res.is_success:
            return []
        payload = res.json()
        items = _dict_items(payload.get("items")) if isinstance(payload, dict) else []
        quotes: list[PriceQuote] = []
        for item in items:
            buy_url = _https_or_none(item.get("link"))
            for offer in _dict_items(item.get("offers")):
                supplier = _str_or_default(offer.get("vendorName"), "ChemSpace")
                for price in _dict_items(offer.get("prices")):
                    price_usd = _float_or_none(price.get("priceUsd"))
                    pack_qty = _float_or_none(price.get("pack"))
                    if price_usd is None or pack_qty is None:
                        continue
                    pack_unit = _str_or_default(price.get("uom"), "mg")
                    quotes.append(
                        PriceQuote(
                            price_usd=price_usd,
                            pack_qty=pack_qty,
                            pack_unit=pack_unit,
                            supplier=supplier,
                            source="ChemSpace",
                            buy_url=buy_url,
                        )
                    )
        return quotes
    except (httpx.HTTPError, ValueError):
        return []


class PriceCache:
    def __init__(self, ttl_seconds: float = CACHE_TTL_SECONDS, max_entries: int = MAX_CACHE_ENTRIES) -> None:
        self._ttl = ttl_seconds
        self._max_entries = max_entries
        self._store: dict[tuple[str, float], tuple[float, MoleculePriceResult]] = {}

    def __len__(self) -> int:
        return len(self._store)

    def get(self, smiles: str, target_mg: float) -> MoleculePriceResult | None:
        key = (smiles, round(target_mg, 4))
        entry = self._store.get(key)
        if entry is None:
            return None
        expires_at, result = entry
        if time.monotonic() > expires_at:
            self._store.pop(key, None)
            return None
        return result

    def set(self, smiles: str, target_mg: float, result: MoleculePriceResult) -> None:
        if len(self._store) >= self._max_entries:
            oldest_key = next(iter(self._store))
            self._store.pop(oldest_key, None)
        key = (smiles, round(target_mg, 4))
        self._store[key] = (time.monotonic() + self._ttl, result)


async def fetch_best_price_for_smiles(
    client: httpx.AsyncClient,
    smiles: str,
    target_mg: float,
) -> MoleculePriceResult:
    tasks: list[asyncio.Future[list[PriceQuote]] | asyncio.Task[list[PriceQuote]]] = []
    mcule_key = os.environ.get("MCULE_API_KEY", "").strip()
    molport_key = os.environ.get("MOLPORT_API_KEY", "").strip()
    chemspace_key = os.environ.get("CHEMSPACE_API_KEY", "").strip()

    if mcule_key:
        tasks.append(asyncio.create_task(query_mcule(client, smiles, mcule_key)))
    if molport_key:
        tasks.append(asyncio.create_task(query_molport(client, smiles, molport_key)))
    if chemspace_key:
        tasks.append(asyncio.create_task(query_chemspace(client, smiles, chemspace_key)))

    if not tasks:
        return MoleculePriceResult(smiles=smiles)

    batches = await asyncio.gather(*tasks)
    all_quotes = [q for batch in batches for q in batch]
    return select_best_quote(smiles, all_quotes, target_mg)
