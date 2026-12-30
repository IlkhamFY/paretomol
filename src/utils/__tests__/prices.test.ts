import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extractTopVendors } from '../cost';
import {
  DEFAULT_PRICE_API_URL,
  fetchLiveUsdPrices,
  fetchMolportPrices,
  fetchPrices,
  parseMolportMolecule,
  resetPriceSessionCache,
  setMolportKey,
  setPriceUrl,
} from '../prices';
import { isZincPlaceholderCatalogs } from '../zinc';
const searchAspirin = {
  Result: { Status: 1, Message: 'Perfect search completed!' },
  Data: {
    Molecules: [
      {
        Id: 871622,
        'MolPort Id': 'Molport-000-871-622',
        SMILES: 'CC(=O)Oc1ccccc1C(O)=O',
        'Similarity Index': 1.0,
      },
    ],
  },
};

const loadAspirin = {
  Result: { Status: 1, Message: 'Molecule found!' },
  Data: {
    Molecule: {
      Id: 871622,
      'Molport Id': 'Molport-000-871-622',
      SMILES: 'CC(=O)Oc1ccccc1C(O)=O',
      'Molecular Weight': 180.159,
      Catalogues: {
        'Screening Block Suppliers': [
          {
            'Supplier Name': 'Molnova',
            'Minimum Order': 0,
            Currency: 'USD',
            Catalogues: [
              {
                'Available Packings': [
                  { Amount: 200, Measure: 'mg', Price: 28.0, Currency: 'USD' },
                ],
              },
            ],
          },
        ],
        'Building Block Suppliers': [
          {
            'Supplier Name': 'Fulfilled by Molport',
            'Minimum Order': 0,
            Currency: 'USD',
            Catalogues: [
              {
                'Available Packings': [
                  { Amount: 2, Measure: 'μmol', Price: 5.0, Currency: 'USD' },
                  { Amount: 10, Measure: 'mg', Price: 5.0, Currency: 'USD' },
                  { Amount: 100, Measure: 'mg', Price: 5.0, Currency: 'USD' },
                ],
              },
            ],
          },
        ],
      },
    },
  },
};

function installStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  });
  return store;
}

describe('isZincPlaceholderCatalogs', () => {
  it('detects all-$240/10mg placeholder catalogs', () => {
    expect(
      isZincPlaceholderCatalogs([
        { price: 240, quantity: 10, unit: 'mg' },
        { price: 240, quantity: 10, unit: 'mg' },
      ]),
    ).toBe(true);
  });

  it('returns false for empty, unpriced, or genuinely varying quotes', () => {
    expect(isZincPlaceholderCatalogs([])).toBe(false);
    expect(isZincPlaceholderCatalogs([{ price: null, quantity: 10, unit: 'mg' }])).toBe(false);
    expect(
      isZincPlaceholderCatalogs([
        { price: 240, quantity: 10, unit: 'mg' },
        { price: 42, quantity: 25, unit: 'mg' },
      ]),
    ).toBe(false);
  });
});

describe('extractTopVendors', () => {
  it('prioritizes known chemical vendors, deduplicates, and filters to https URLs', () => {
    const res = extractTopVendors([
      { SourceName: 'Random Chem', SourceRecordURL: 'https://random.example/1' },
      { SourceName: 'BLD Pharm', SourceRecordURL: 'http://www.bldpharm.com/1' },
      { SourceName: 'Enamine', SourceRecordURL: 'https://www.enaminestore.com/catalog/EN300' },
      { SourceName: 'Enamine', SourceRecordURL: 'https://www.enaminestore.com/catalog/Z999' },
      { SourceName: 'Molport', SourceRecordURL: 'https://www.molport.com/shop/molecule-link/MP-1' },
      { SourceName: 'Chem-Space.com Database', SourceRecordURL: 'https://chem-space.com/CS-1' },
      { SourceName: 'Mcule', SourceURL: 'https://mcule.com' },
    ]);
    expect(res).toEqual([
      { name: 'MolPort', url: 'https://www.molport.com/shop/molecule-link/MP-1' },
      { name: 'Enamine', url: 'https://www.enaminestore.com/catalog/EN300' },
      { name: 'Chem-Space', url: 'https://chem-space.com/CS-1' },
    ]);
  });
});

describe('parseMolportMolecule', () => {
  it('parses MolPort v3 catalogues and prefers a physical pack meeting the target', () => {
    const quote = parseMolportMolecule(loadAspirin, 10);
    expect(quote).not.toBeNull();
    expect(quote?.bestPriceUsd).toBe(5);
    expect(quote?.bestPackQty).toBe(100);
    expect(quote?.bestPackUnit).toBe('mg');
    expect(quote?.usdPerG).toBe(50);
    expect(quote?.supplier).toBe('Fulfilled by Molport');
    expect(quote?.source).toBe('MolPort');
    expect(quote?.buyUrl).toBe('https://www.molport.com/shop/compound/Molport-000-871-622');
    expect(quote?.virtual).toBe(false);
    expect(quote?.meetsTarget).toBe(true);
    expect(quote?.quotesCount).toBe(4);
  });

  it('returns null when no valid USD prices are present', () => {
    expect(parseMolportMolecule({ Data: { Molecule: { Catalogues: {} } } })).toBeNull();
  });
});

describe('fetchPrices', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('normalizes both rich spaces/price-api payloads and legacy usd_per_g payloads', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          results: [
            {
              smiles: 'CCO',
              best_price_usd: 18,
              best_pack_qty: 25,
              best_pack_unit: 'mg',
              usd_per_g: 720,
              usd_per_mg: 0.72,
              supplier: 'Enamine',
              source: 'MolPort',
              buy_url: 'https://www.molport.com/shop/molecule-link/1',
              quotes_count: 5,
            },
            {
              smiles: 'CC(=O)Oc1ccccc1C(=O)O',
              usd_per_g: 95,
              supplier: 'Mcule',
              source: 'Mcule',
            },
            {
              smiles: 'INVALID',
              best_price_usd: null,
              usd_per_g: null,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const map = await fetchPrices(['CCO', 'CC(=O)Oc1ccccc1C(=O)O', 'INVALID'], 'https://example.hf.space/');
    expect(map.size).toBe(2);
    expect(map.get('CCO')?.bestPriceUsd).toBe(18);
    expect(map.get('CCO')?.quotesCount).toBe(5);
    expect(map.get('CC(=O)Oc1ccccc1C(=O)O')?.usdPerG).toBe(95);
    expect(map.get('CC(=O)Oc1ccccc1C(=O)O')?.usdPerMg).toBe(0.095);
  });
});

describe('built-in Worker and BYOK MolPort client', () => {
  beforeEach(() => {
    installStorage();
    resetPriceSessionCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetPriceSessionCache();
  });

  it('uses the built-in Worker when no custom proxy or MolPort key is saved', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          results: [
            {
              smiles: 'CC(=O)Oc1ccccc1C(=O)O',
              best_price_usd: 5,
              best_pack_qty: 100,
              best_pack_unit: 'mg',
              usd_per_g: 50,
              usd_per_mg: 0.05,
              supplier: 'Fulfilled by Molport',
              source: 'MolPort',
              buy_url: 'https://www.molport.com/shop/compound/Molport-000-871-622',
              quotes_count: 4,
              status: 'priced',
              virtual: false,
              meets_target: true,
            },
            {
              smiles: 'CCO',
              status: 'not_found',
              best_price_usd: null,
            },
          ],
          unavailable: 0,
          degraded: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const lookup = await fetchLiveUsdPrices(['CC(=O)Oc1ccccc1C(=O)O', 'CCO']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`${DEFAULT_PRICE_API_URL}/price`);
    expect(lookup.source).toBe('default');
    expect(lookup.quotes.get('CC(=O)Oc1ccccc1C(=O)O')?.bestPriceUsd).toBe(5);
    expect(lookup.notFound).toEqual(['CCO']);

    fetchMock.mockClear();
    const again = await fetchLiveUsdPrices(['CCO']);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(again.notFound).toEqual(['CCO']);
    expect(again.queried).toBe(0);
  });

  it('keeps a custom proxy ahead of the built-in Worker', async () => {
    setPriceUrl('https://example.hf.space/');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ results: [{ smiles: 'CCO', usd_per_g: 12, source: 'Mcule' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const lookup = await fetchLiveUsdPrices(['CCO']);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('https://example.hf.space/price');
    expect(lookup.source).toBe('proxy');
    expect(lookup.quotes.get('CCO')?.usdPerG).toBe(12);
  });

  it('caps a default Worker lookup at 40 molecules', async () => {
    const smiles = Array.from({ length: 41 }, (_, i) => `C${'C'.repeat(i)}`);
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ results: [], unavailable: 0, degraded: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const lookup = await fetchLiveUsdPrices(smiles);
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { smiles: string[] };
    expect(body.smiles).toHaveLength(40);
    expect(lookup.capped).toBe(true);
    expect(lookup.queried).toBe(40);
  });

  it('reports rate limits separately from missing quotes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 429 }));
    await expect(fetchLiveUsdPrices(['CCO'])).rejects.toMatchObject({
      kind: 'rate_limited',
      message: 'MolPort price lookups are rate limited. Try again later.',
    });
  });

  it('sends MolPort v3 search fields and parses the load payload', async () => {
    setMolportKey('test-key');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/chemical-search/search')) {
        expect(JSON.parse(String(init?.body))).toEqual({
          'API Key': 'test-key',
          Structure: 'CC(=O)Oc1ccccc1C(=O)O',
          'Search Type': 5,
          'Maximum Result Count': 10,
        });
        return new Response(JSON.stringify(searchAspirin), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/molecule/load?')) {
        return new Response(JSON.stringify(loadAspirin), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      throw new Error(`unexpected ${url}`);
    });

    const map = await fetchMolportPrices(['CC(=O)Oc1ccccc1C(=O)O'], 'test-key');
    expect(fetchMock).toHaveBeenCalled();
    expect(map.get('CC(=O)Oc1ccccc1C(=O)O')?.buyUrl).toBe('https://www.molport.com/shop/compound/Molport-000-871-622');
  });
});
