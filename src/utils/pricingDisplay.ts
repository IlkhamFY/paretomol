import type { Molecule } from './types';
import { isZincPlaceholderCatalogs } from './zinc';

export type PriceStatus = 'priced' | 'catalog' | 'vendors' | 'custom_synth' | 'unchecked';
export type PriceTone = 'pass' | 'warn' | 'neutral';

export interface MoleculePriceDisplay {
  status: PriceStatus;
  text: string;
  detail: string;
  tone: PriceTone;
  url: string | null;
  linkLabel: string | null;
}

const CUSTOM_PRICE_G_KEYS = ['USD_per_g', 'usd_per_g', 'PricePerG'] as const;
const CUSTOM_PRICE_FLAT_KEYS = ['Price_USD', 'Price'] as const;

function zincUrl(zincId: string | null | undefined): string | null {
  if (!zincId) return null;
  return `https://zinc22.docking.org/substances/${encodeURIComponent(zincId)}/`;
}

function pubchemVendorsUrl(cid: number | undefined): string | null {
  if (typeof cid !== 'number' || cid <= 0) return null;
  return `https://pubchem.ncbi.nlm.nih.gov/compound/${cid}#section=Chemical-Vendors`;
}

function formatUsd(amount: number): string {
  if (amount >= 10) return `$${Math.round(amount)}`;
  return `$${amount.toFixed(2)}`;
}

function readPositiveNumber(props: Record<string, number>, key: string): number | null {
  const val = props[key];
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return null;
  return val;
}

function readNonNegativeNumber(props: Record<string, number>, key: string): number | null {
  const val = props[key];
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return null;
  return val;
}

function isNominalZincCheapest(cheapest: NonNullable<Molecule['cost']>['cheapest']): boolean {
  if (!cheapest) return false;
  return isZincPlaceholderCatalogs([cheapest]);
}

export function formatMoleculePrice(
  mol: Pick<Molecule, 'cost' | 'customProps' | 'priceQuote' | 'topVendors'>,
): MoleculePriceDisplay {
  const quote = mol.priceQuote;
  const cost = mol.cost;
  const props = mol.customProps ?? {};
  const cid = readPositiveNumber(props, 'PubChemCID') ?? undefined;
  const vendors = readNonNegativeNumber(props, 'Vendors');
  const topVendorNames = (mol.topVendors ?? []).map((v) => v.name);
  const firstVendorUrl = mol.topVendors?.[0]?.url ?? null;

  if (quote?.bestPriceUsd !== null && quote?.bestPriceUsd !== undefined && quote.bestPriceUsd > 0) {
    const qty = quote.bestPackQty && quote.bestPackUnit ? ` / ${quote.bestPackQty}${quote.bestPackUnit}` : '';
    const tone: PriceTone = quote.usdPerG !== null
      ? (quote.usdPerG <= 500 ? 'pass' : 'warn')
      : (quote.bestPriceUsd <= 150 ? 'pass' : 'warn');
    const parts = [
      quote.supplier,
      quote.usdPerG !== null ? `${formatUsd(quote.usdPerG)}/g` : null,
      quote.source && quote.source !== quote.supplier ? `via ${quote.source}` : null,
      quote.quotesCount > 1 ? `${quote.quotesCount} quotes` : null,
      quote.virtual ? 'made to order' : null,
    ].filter((part): part is string => Boolean(part));
    return {
      status: 'priced',
      text: `${formatUsd(quote.bestPriceUsd)}${qty}`,
      detail: parts.length > 0 ? parts.join(' · ') : 'Live commercial quote',
      tone,
      url: quote.buyUrl ?? firstVendorUrl ?? pubchemVendorsUrl(cid),
      linkLabel: quote.supplier ?? 'Quote',
    };
  }

  if (quote?.usdPerG !== null && quote?.usdPerG !== undefined && quote.usdPerG > 0) {
    const tone: PriceTone = quote.usdPerG <= 500 ? 'pass' : 'warn';
    const parts = [
      quote.supplier,
      quote.source && quote.source !== quote.supplier ? `via ${quote.source}` : null,
      quote.quotesCount > 1 ? `${quote.quotesCount} quotes` : null,
      quote.virtual ? 'made to order' : null,
    ].filter((part): part is string => Boolean(part));
    return {
      status: 'priced',
      text: `${formatUsd(quote.usdPerG)}/g`,
      detail: parts.length > 0 ? parts.join(' · ') : 'Best price per gram',
      tone,
      url: quote.buyUrl ?? firstVendorUrl ?? pubchemVendorsUrl(cid),
      linkLabel: quote.supplier ?? 'Quote',
    };
  }

  for (const key of CUSTOM_PRICE_G_KEYS) {
    const perG = readPositiveNumber(props, key);
    if (perG !== null) {
      return {
        status: 'priced',
        text: `${formatUsd(perG)}/g`,
        detail: `Price per gram (${key})`,
        tone: perG <= 500 ? 'pass' : 'warn',
        url: firstVendorUrl ?? pubchemVendorsUrl(cid),
        linkLabel: cid ? 'Vendors' : null,
      };
    }
  }

  for (const key of CUSTOM_PRICE_FLAT_KEYS) {
    const flat = readPositiveNumber(props, key);
    if (flat !== null) {
      return {
        status: 'priced',
        text: formatUsd(flat),
        detail: `Imported price (${key})`,
        tone: flat <= 150 ? 'pass' : 'warn',
        url: firstVendorUrl ?? pubchemVendorsUrl(cid),
        linkLabel: cid ? 'Vendors' : null,
      };
    }
  }

  if (cost?.cheapest && cost.cheapest.price > 0 && !isNominalZincCheapest(cost.cheapest)) {
    const qty = cost.cheapest.quantity > 0 ? ` / ${cost.cheapest.quantity}${cost.cheapest.unit}` : '';
    const perMg = cost.pricePerMg;
    const tone: PriceTone = perMg !== null && perMg <= 1 ? 'pass' : 'warn';
    const perMgText = perMg !== null ? ` · $${perMg.toFixed(2)}/mg` : '';
    const detail = `${cost.cheapest.catalog}${perMgText}${cost.catalogs > 0 ? ` · ${cost.catalogs} catalog quotes` : ''}`;
    return {
      status: 'priced',
      text: `${formatUsd(cost.cheapest.price)}${qty}`,
      detail,
      tone,
      url: zincUrl(cost.zincId) ?? pubchemVendorsUrl(cid),
      linkLabel: cost.zincId ? 'ZINC' : cid ? 'Vendors' : null,
    };
  }

  if (vendors !== null) {
    const count = Math.round(vendors);
    if (count === 0) {
      return {
        status: 'custom_synth',
        text: 'Custom synth',
        detail: 'No chemical vendors listed on PubChem',
        tone: 'neutral',
        url: pubchemVendorsUrl(cid),
        linkLabel: cid ? 'PubChem' : null,
      };
    }
    const vendorSuffix = topVendorNames.length > 0 ? ` · ${topVendorNames.join(', ')}` : '';
    return {
      status: 'vendors',
      text: `${count} vendor${count === 1 ? '' : 's'}`,
      detail: `${count} PubChem chemical vendor${count === 1 ? '' : 's'}${vendorSuffix} — click to view quotes`,
      tone: count >= 50 ? 'pass' : 'warn',
      url: pubchemVendorsUrl(cid),
      linkLabel: cid ? 'Vendors' : null,
    };
  }

  if (cost?.purchasable && cost.catalogs > 0) {
    return {
      status: 'catalog',
      text: `${cost.catalogs} catalog${cost.catalogs === 1 ? '' : 's'}`,
      detail: 'Listed in ZINC-22 catalogs (nominal placeholder prices omitted)',
      tone: 'pass',
      url: zincUrl(cost.zincId) ?? pubchemVendorsUrl(cid),
      linkLabel: cost.zincId ? 'ZINC' : cid ? 'Vendors' : null,
    };
  }

  return {
    status: 'unchecked',
    text: 'Check $',
    detail: 'Fetch live USD quotes or PubChem vendor counts',
    tone: 'neutral',
    url: null,
    linkLabel: null,
  };
}
