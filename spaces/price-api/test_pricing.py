"""Unit tests for spaces/price-api pricing logic and FastAPI endpoints."""

from __future__ import annotations

import asyncio

import pytest
from fastapi.testclient import TestClient

import app as price_app
from pricing import (
    MoleculePriceResult,
    PriceQuote,
    select_best_quote,
    to_grams,
)


def test_to_grams_converts_supported_units() -> None:
    assert to_grams(10, "mg") == pytest.approx(0.01)
    assert to_grams(2.5, "g") == pytest.approx(2.5)
    assert to_grams(1, "kg") == pytest.approx(1000.0)
    assert to_grams(500, "ug") == pytest.approx(0.0005)
    assert to_grams(0, "mg") is None
    assert to_grams(5, "mL") is None


def test_select_best_quote_prefers_cheapest_pack_meeting_target() -> None:
    quotes = [
        PriceQuote(price_usd=18, pack_qty=5, pack_unit="mg", supplier="SmallCo", source="MolPort"),
        PriceQuote(price_usd=35, pack_qty=10, pack_unit="mg", supplier="Enamine", source="MolPort"),
        PriceQuote(price_usd=95, pack_qty=100, pack_unit="mg", supplier="ChemDiv", source="ChemSpace"),
    ]
    result = select_best_quote("CCO", quotes, target_mg=10.0)
    assert result.best_price_usd == 35.0
    assert result.best_pack_qty == 10.0
    assert result.best_pack_unit == "mg"
    assert result.supplier == "Enamine"
    assert result.usd_per_g == 950.0
    assert result.usd_per_mg == 0.95
    assert result.quotes_count == 3


def test_select_best_quote_falls_back_when_all_packs_below_target() -> None:
    quotes = [
        PriceQuote(price_usd=22, pack_qty=2, pack_unit="mg", supplier="VendorA", source="Mcule"),
        PriceQuote(price_usd=14, pack_qty=1, pack_unit="mg", supplier="VendorB", source="Mcule"),
    ]
    result = select_best_quote("CCO", quotes, target_mg=10.0)
    assert result.best_price_usd == 14.0
    assert result.supplier == "VendorB"


def test_select_best_quote_empty_returns_null_fields() -> None:
    result = select_best_quote("CCO", [], target_mg=10.0)
    assert result.best_price_usd is None
    assert result.usd_per_g is None
    assert result.quotes_count == 0


def test_health_and_unconfigured_price_return_expected_status(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("MCULE_API_KEY", raising=False)
    monkeypatch.delenv("MOLPORT_API_KEY", raising=False)
    monkeypatch.delenv("CHEMSPACE_API_KEY", raising=False)

    client = TestClient(price_app.app)
    health_res = client.get("/health")
    assert health_res.status_code == 200
    assert health_res.json()["providers"] == []

    price_res = client.post("/price", json={"smiles": ["CCO"]})
    assert price_res.status_code == 503
    assert "API key" in price_res.json()["error"]


def test_price_endpoint_returns_live_result(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MOLPORT_API_KEY", "test-key")
    price_app.cache._store.clear()  # noqa: SLF001

    async def fake_fetch(_client: object, smi: str, _target_mg: float) -> MoleculePriceResult:
        await asyncio.sleep(0)
        return MoleculePriceResult(
            smiles=smi,
            best_price_usd=28.0,
            best_pack_qty=10.0,
            best_pack_unit="mg",
            usd_per_g=2800.0,
            usd_per_mg=2.8,
            supplier="Enamine",
            source="MolPort",
            quotes_count=4,
        )

    monkeypatch.setattr(price_app, "fetch_best_price_for_smiles", fake_fetch)

    client = TestClient(price_app.app)
    res = client.post("/price", json={"smiles": ["CCO"], "target_mg": 10})
    assert res.status_code == 200
    body = res.json()
    assert body["providers"] == ["MolPort"]
    assert body["results"][0]["best_price_usd"] == 28.0
    assert body["results"][0]["supplier"] == "Enamine"
