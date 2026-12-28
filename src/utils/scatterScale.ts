export interface ScatterAxisScale {
  min: number;
  max: number;
  stepSize?: number;
  precision?: number;
}

const NON_NEGATIVE_KEYS = new Set([
  'MW',
  'TPSA',
  'HBD',
  'HBA',
  'RotBonds',
  'FrCSP3',
  'QED',
  'SA_Score',
  'SC',
  'SCScore',
  'RAScore',
  'Vendors',
  'ZincCatalogs',
  'Price',
  'IC50_nM',
  'hERG',
  'AMES',
  'DILI',
  'ClinTox',
  'Rings',
  'AromaticRings',
  'HeavyAtoms',
  'MR',
  'NumAtoms',
]);

const INTEGER_KEYS = new Set([
  'HBD',
  'HBA',
  'RotBonds',
  'Vendors',
  'ZincCatalogs',
  'Rings',
  'AromaticRings',
  'HeavyAtoms',
  'NumAtoms',
]);

export function isIntegerAxis(propKey: string): boolean {
  return INTEGER_KEYS.has(propKey);
}

function niceStep(span: number, targetTicks = 6): number {
  const safeSpan = span > 0 ? span : 1;
  const rough = safeSpan / Math.max(2, targetTicks);
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  if (norm <= 1.2) return mag;
  if (norm <= 2.5) return 2 * mag;
  if (norm <= 5.5) return 5 * mag;
  return 10 * mag;
}

export function computeScatterAxisScale(
  values: readonly number[],
  propKey: string,
): ScatterAxisScale {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return { min: 0, max: 1 };

  const rawMin = Math.min(...finite);
  const rawMax = Math.max(...finite);
  const nonNegative = NON_NEGATIVE_KEYS.has(propKey);

  if (INTEGER_KEYS.has(propKey)) {
    const intMin = Math.floor(rawMin);
    const intMax = Math.ceil(rawMax);
    const span = intMax - intMin;
    const step = span <= 12 ? 1 : Math.max(1, Math.ceil(niceStep(span, 6)));
    const minVal = Math.floor((intMin - step * 0.5) / step) * step;
    const maxVal = Math.ceil((intMax + step * 0.5) / step) * step;
    return {
      min: nonNegative ? Math.max(0, minVal) : minVal,
      max: maxVal <= (nonNegative ? Math.max(0, minVal) : minVal) ? maxVal + step : maxVal,
      stepSize: step,
      precision: 0,
    };
  }

  const baseSpan = rawMax - rawMin || Math.max(Math.abs(rawMax) * 0.2, 1);
  const step = niceStep(baseSpan * 1.15, 6);
  const paddedMin = rawMin - baseSpan * 0.08;
  const paddedMax = rawMax + baseSpan * 0.08;
  const snappedMin = Math.floor(paddedMin / step) * step;
  const snappedMax = Math.ceil(paddedMax / step) * step;
  const min = nonNegative ? Math.max(0, snappedMin) : snappedMin;
  const max = snappedMax <= min ? min + step : snappedMax;

  return { min, max, stepSize: step };
}

export function formatScatterTick(value: number, propKey: string): string {
  if (!Number.isFinite(value)) return '';
  if (Math.abs(value) < 1e-9) return '0';
  if (INTEGER_KEYS.has(propKey)) return String(Math.round(value));
  const abs = Math.abs(value);
  if (abs >= 10 || Math.abs(value - Math.round(value)) < 0.02) {
    return String(Math.round(value));
  }
  const rounded1 = Math.round(value * 10) / 10;
  if (Math.abs(value - rounded1) < 0.005) return String(rounded1);
  return (Math.round(value * 100) / 100).toFixed(2).replace(/\.?0+$/, '');
}
