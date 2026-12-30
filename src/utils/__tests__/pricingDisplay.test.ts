import { describe, expect, it } from 'vitest';
import { formatMoleculePrice } from '../pricingDisplay';

describe('formatMoleculePrice', () => {
  it('prefers live USD priceQuote pack details over everything else', () => {
    const res = formatMoleculePrice({
      priceQuote: {
        bestPriceUsd: 28,
        bestPackQty: 10,
        bestPackUnit: 'mg',
        usdPerG: 2800,
        usdPerMg: 2.8,
        supplier: 'Enamine',
        source: 'MolPort',
        buyUrl: 'https://www.molport.com/shop/molecule-link/MolPort-001',
        quotesCount: 6,
      },
      cost: {
        zincId: 'ZINC000001234',
        catalogs: 4,
        pricePerMg: 24,
        cheapest: { price: 240, quantity: 10, unit: 'mg', catalog: 'eMolecules' },
        purchasable: true,
      },
      customProps: { Vendors: 94, PubChemCID: 176870 },
    });
    expect(res.status).toBe('priced');
    expect(res.text).toBe('$28 / 10mg');
    expect(res.tone).toBe('warn');
    expect(res.detail).toContain('Enamine');
    expect(res.detail).toContain('via MolPort');
    expect(res.detail).toContain('6 quotes');
    expect(res.url).toContain('MolPort-001');
    expect(res.linkLabel).toBe('Enamine');
  });

  it('marks virtual MolPort quotes as made to order', () => {
    const res = formatMoleculePrice({
      priceQuote: {
        bestPriceUsd: 42,
        bestPackQty: 10,
        bestPackUnit: 'mg',
        usdPerG: 4200,
        usdPerMg: 4.2,
        supplier: 'Enamine',
        source: 'MolPort',
        buyUrl: 'https://www.molport.com/shop/compound/MolPort-001',
        quotesCount: 2,
        virtual: true,
      },
      customProps: {},
    });
    expect(res.status).toBe('priced');
    expect(res.detail).toContain('made to order');
    expect(res.detail).toContain('via MolPort');
    expect(res.url).toContain('MolPort-001');
    expect(res.linkLabel).toBe('Enamine');
  });

  it('formats live usdPerG priceQuote when pack price is absent', () => {
    const res = formatMoleculePrice({
      priceQuote: {
        bestPriceUsd: null,
        bestPackQty: null,
        bestPackUnit: null,
        usdPerG: 140,
        usdPerMg: 0.14,
        supplier: 'Mcule',
        source: 'Mcule',
        buyUrl: null,
        quotesCount: 1,
      },
      customProps: { Vendors: 12, PubChemCID: 55 },
      topVendors: [{ name: 'MolPort', url: 'https://www.molport.com/shop/molecule-link/1' }],
    });
    expect(res.status).toBe('priced');
    expect(res.text).toBe('$140/g');
    expect(res.tone).toBe('pass');
    expect(res.url).toContain('molport.com');
  });

  it('rejects ZINC $240 / 10mg placeholder and falls back to PubChem vendors', () => {
    const res = formatMoleculePrice({
      cost: {
        zincId: 'ZINC000000000053',
        catalogs: 451,
        pricePerMg: 24,
        cheapest: { price: 240, quantity: 10, unit: 'mg', catalog: 'eMolecules' },
        purchasable: true,
      },
      customProps: { Vendors: 94, PubChemCID: 176870 },
      topVendors: [
        { name: 'MolPort', url: 'https://www.molport.com/shop/molecule-link/1' },
        { name: 'Enamine', url: 'https://www.enaminestore.com/catalog/1' },
      ],
    });
    expect(res.status).toBe('vendors');
    expect(res.text).toBe('94 vendors');
    expect(res.text).not.toContain('240');
    expect(res.detail).toContain('MolPort, Enamine');
    expect(res.url).toContain('176870');
  });

  it('falls back to ZINC catalog count honestly when ZINC has only placeholder prices and no PubChem vendors', () => {
    const res = formatMoleculePrice({
      cost: {
        zincId: 'ZINC000000000053',
        catalogs: 12,
        pricePerMg: null,
        cheapest: { price: 240, quantity: 10, unit: 'mg', catalog: 'eMolecules' },
        purchasable: true,
      },
      customProps: {},
    });
    expect(res.status).toBe('catalog');
    expect(res.text).toBe('12 catalogs');
    expect(res.detail).toContain('nominal placeholder');
  });

  it('uses genuine non-placeholder ZINC cheapest pack quote', () => {
    const res = formatMoleculePrice({
      cost: {
        zincId: 'ZINC000001234',
        catalogs: 4,
        pricePerMg: 0.28,
        cheapest: { price: 28, quantity: 100, unit: 'mg', catalog: 'Enamine' },
        purchasable: true,
      },
      customProps: { Vendors: 14 },
    });
    expect(res.status).toBe('priced');
    expect(res.text).toBe('$28 / 100mg');
    expect(res.tone).toBe('pass');
    expect(res.detail).toContain('Enamine');
    expect(res.linkLabel).toBe('ZINC');
  });

  it('supports custom USD_per_g and Price_USD columns', () => {
    const perG = formatMoleculePrice({ cost: undefined, customProps: { USD_per_g: 120 } });
    expect(perG.status).toBe('priced');
    expect(perG.text).toBe('$120/g');
    expect(perG.tone).toBe('pass');

    const flat = formatMoleculePrice({ cost: undefined, customProps: { Price_USD: 45 } });
    expect(flat.status).toBe('priced');
    expect(flat.text).toBe('$45');
    expect(flat.tone).toBe('pass');
  });

  it('returns custom_synth for 0 vendors and unchecked when missing', () => {
    const none = formatMoleculePrice({ cost: undefined, customProps: { Vendors: 0 } });
    expect(none.status).toBe('custom_synth');
    expect(none.text).toBe('Custom synth');

    const unchecked = formatMoleculePrice({ cost: undefined, customProps: {} });
    expect(unchecked.status).toBe('unchecked');
    expect(unchecked.text).toBe('Check $');
    expect(unchecked.url).toBeNull();
  });
});
