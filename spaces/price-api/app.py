"""Hugging Face Space: live chemical pricing proxy for ParetoMol."""

from __future__ import annotations

import asyncio

import httpx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from pricing import (
    PriceCache,
    PriceRequest,
    PriceResponse,
    configured_providers,
    fetch_best_price_for_smiles,
)

app = FastAPI(title="ParetoMol Price API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

cache = PriceCache()
_semaphore = asyncio.Semaphore(5)


@app.get("/health")
def health() -> dict[str, object]:
    return {
        "status": "ok",
        "providers": configured_providers(),
        "cache_entries": len(cache),
    }


@app.post("/price", response_model=PriceResponse)
async def price(body: PriceRequest) -> PriceResponse | JSONResponse:
    providers = configured_providers()
    if not providers:
        return JSONResponse(
            {
                "error": (
                    "No pricing provider API key configured. "
                    "Set MCULE_API_KEY, MOLPORT_API_KEY, or CHEMSPACE_API_KEY in Space secrets."
                )
            },
            status_code=503,
        )

    async def resolve_one(client: httpx.AsyncClient, smi: str) -> object:
        cached = cache.get(smi, body.target_mg)
        if cached is not None:
            return cached
        async with _semaphore:
            result = await fetch_best_price_for_smiles(client, smi, body.target_mg)
        cache.set(smi, body.target_mg, result)
        return result

    async with httpx.AsyncClient() as client:
        resolved = await asyncio.gather(*(resolve_one(client, smi) for smi in body.smiles))

    return PriceResponse(results=resolved, providers=providers)  # type: ignore[arg-type] # gather preserves MoleculePriceResult order
