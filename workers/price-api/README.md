# ParetoMol price API

Cloudflare Worker returning live MolPort USD prices for ParetoMol.

Live URL: https://paretomol-price-api.ilkhamfy.workers.dev

## API

`GET /health` returns service status, configured providers, cache size and upstream usage.

`POST /price`

```json
{ "smiles": ["CC(=O)Oc1ccccc1C(=O)O"], "target_mg": 10 }
```

- `smiles`: an array of 1 to 40 entries. Each valid SMILES is a non-empty string of at most 500 printable ASCII characters. An invalid entry makes only that row `unavailable`.
- `target_mg`: optional, default 10, greater than 0 and at most 1000000.
- Request body limit: 128 KiB.

The response contains `results` in input order, `providers`, `target_mg`, `unavailable`, `degraded` and `upstream_calls`. Each result echoes the input string and has `best_price_usd`, `best_pack_qty`, `best_pack_unit`, `usd_per_g`, `usd_per_mg`, `supplier`, `source`, `buy_url`, `quotes_count`, `molport_id`, `status`, `cached`, and, for priced rows, `virtual` and `meets_target`.

`status` is `priced`, `not_found` or `unavailable`. Lookups are synchronous; there is no pending state.

Errors: 400 malformed request, 403 foreign origin, 413 body too large, 415 wrong content type, 429 client rate limit, 503 secret not configured.

## Price selection

MolPort perfect search finds the compound, then molecule load returns its packs. An uncached molecule normally uses two upstream calls.

- Only packs that explicitly state USD and a supported unit are used. Mass is calculated from mass units, or from molar units when the molecular weight is available.
- A pack priced below its supplier's `Minimum Order` is skipped, because it cannot be bought on its own. This avoids reporting a modified price.
- The service chooses, in order: physical in-stock packs meeting the target amount, virtual or out-of-stock packs meeting the target amount, then physical in-stock packs, then remaining packs. Among the chosen group it takes the lowest price, and the larger pack when prices are equal.
- `usd_per_g` and `usd_per_mg` are calculated from the chosen pack without rounding.
- `buy_url` points to `https://www.molport.com/shop/compound/<MolPort ID>`.

## Limits and storage

- A SQLite Durable Object caches successful results for 24 hours per molecule, independently of `target_mg`. Not-found results are cached for 6 hours. Upstream failures are not cached.
- Identical molecules in a request or in concurrent lookups share one lookup.
- At most two molecule lookups run at once, below MolPort's limit of three. A concurrency-limit response from MolPort is retried once; the retry counts toward the upstream budget.
- Browser requests with an origin other than `https://paretomol.com` or `https://www.paretomol.com` are rejected. Requests without an Origin header are allowed.
- Each client can make 30 price requests per 10 minutes.
- Upstream budget: 300 calls per UTC day and 9,000 per UTC month. When exhausted, cached results are still returned and other molecules are `unavailable`.

## Secret and logging

Set the Worker secret `MOLPORT_API_KEY`. Do not store it in source or configuration.

MolPort's legacy molecule-load endpoint requires the key in the query string. Tracing, logs, Logpush and tail consumers are disabled, and query-string redaction is enabled. The Worker itself writes no logs.

## Develop and deploy

```bash
npm install
npx tsc -p tsconfig.json --noEmit
npx vitest run
npx wrangler deploy --dry-run
```

Wrangler preserves existing secrets when redeploying. For an upload through the Cloudflare API, bundle with `npx wrangler deploy --dry-run --outdir dist`, upload `dist/index.js` as `index.js`, and use `deploy-metadata.json` as the metadata part. That metadata retains secret bindings through `keep_bindings`.
