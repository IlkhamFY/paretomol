---
title: ParetoMol Price API
emoji: 💲
colorFrom: green
colorTo: gray
sdk: docker
app_port: 7860
pinned: false
---

# ParetoMol Price API

Production live USD quotes on paretomol.com use the Cloudflare Worker at `https://paretomol-price-api.ilkhamfy.workers.dev` (source in `workers/price-api`). This Hugging Face Space remains available as an optional self-hosted proxy.

Lightweight FastAPI Hugging Face Space that queries live commercial chemical pricing APIs server-side (no CORS issues, keys never exposed to browsers) and returns the cheapest USD pack meeting `target_mg` plus best `usd_per_g` / `usd_per_mg`.

## Supported Secrets

Set at least one secret in your Space settings:

- `MCULE_API_KEY` (Mcule REST API v1)
- `MOLPORT_API_KEY` (MolPort API)
- `CHEMSPACE_API_KEY` (ChemSpace API v4)

## Endpoints

- `GET /health` → `{ "status": "ok", "providers": [...], "cache_entries": N }`
- `POST /price` → `{ "smiles": ["CCO"], "target_mg": 10 }`

## Local Test

```bash
uv run --with fastapi --with httpx --with pydantic --with pytest pytest spaces/price-api/test_pricing.py
```
