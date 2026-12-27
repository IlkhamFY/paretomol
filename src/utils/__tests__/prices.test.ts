import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractTopVendors } from '../cost';
import { fetchPrices, parseMolportMolecule } from '../prices';
import { isZincPlaceholderCatalogs } from '../zinc';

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
  it('picks cheapest pack meeting target mg and computes best usdPerG', () => {
    const quote = parseMolportMolecule(
      {
        Data: {
          Molecule: {
            Id: 123,
            'MolPort Id': 'MolPort-003-847-084',
            Catalogues: {
              'Screening Compounds': [
                {
                  'Supplier Name': 'Enamine',
                  Catalogues: {
                    Catalogue: [
                      {
                        'Supplier Name': 'Enamine',
                        Prices: [
                          { Price: 20, Quantity: 5, Measure: 'mg', Currency: 'USD' },
                          { Price: 35, Quantity: 10, Measure: 'mg', Currency: 'USD' },
                          { Price: 120, Quantity: 100, Measure: 'mg', Currency: 'USD' },
                        ],
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
      10,
    );
    expect(quote).not.toBeNull();
    expect(quote?.bestPriceUsd).toBe(35);
    expect(quote?.bestPackQty).toBe(10);
    expect(quote?.bestPackUnit).toBe('mg');
    expect(quote?.usdPerG).toBe(1200);
    expect(quote?.usdPerMg).toBe(1.2);
    expect(quote?.supplier).toBe('Enamine');
    expect(quote?.quotesCount).toBe(3);
    expect(quote?.buyUrl).toBe('https://www.molport.com/shop/molecule-link/MolPort-003-847-084');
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
