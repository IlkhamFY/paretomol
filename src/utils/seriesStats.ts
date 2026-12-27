import type { Molecule, ParetoObjective } from './types';
import { tanimotoPacked } from './chem';
import { inferObjectiveDirection } from './objectives';

export interface DrugThreshold {
  value: number;
  op: '<=' | '>=';
  label: string;
}

export const DRUG_THRESHOLDS: Record<string, DrugThreshold> = {
  MW: { value: 500, op: '<=', label: '≤500' },
  LogP: { value: 5, op: '<=', label: '≤5' },
  TPSA: { value: 140, op: '<=', label: '≤140' },
  HBD: { value: 5, op: '<=', label: '≤5' },
  HBA: { value: 10, op: '<=', label: '≤10' },
  RotBonds: { value: 10, op: '<=', label: '≤10' },
  QED: { value: 0.5, op: '>=', label: '≥0.5' },
  FrCSP3: { value: 0.25, op: '>=', label: '≥0.25' },
};

export interface DescriptiveStats {
  n: number;
  mean: number;
  std: number;
  min: number;
  q1: number;
  median: number;
  q3: number;
  iqr: number;
  max: number;
  wLow: number;
  wHigh: number;
  skewness: number;
}

export interface HistogramEntry {
  value: number;
  isPareto: boolean;
  molIdx: number;
  name: string;
}

export interface HistogramBin {
  x0: number;
  x1: number;
  count: number;
  paretoCount: number;
  molIndices: number[];
  names: string[];
}

export interface KdePoint {
  x: number;
  y: number;
}

export interface HistogramData {
  bins: HistogramBin[];
  min: number;
  max: number;
  maxCount: number;
  discrete: boolean;
  kde: KdePoint[];
}

export interface MannWhitneyResult {
  u: number;
  pValue: number;
  cliffsDelta: number;
  sig: '***' | '**' | '*' | 'ns';
}

export interface RegressionResult {
  slope: number;
  intercept: number;
  r2: number;
}

export interface FilterRate {
  pass: number;
  total: number;
  pct: number;
}

export interface SeriesHealth {
  total: number;
  paretoCount: number;
  paretoPct: number;
  filters: {
    lipinski: FilterRate;
    veber: FilterRate;
    ghose: FilterRate;
    leadlike: FilterRate;
  };
  diversity: number;
  diversityLabel: string;
}

export interface StatsSummaryRow {
  property: string;
  n: number;
  mean: number;
  std: number;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  front1Median: number | null;
  restMedian: number | null;
  cliffsDelta: number | null;
  mwuPValue: number | null;
}

export function getMolNumericValue(m: Molecule, key: string): number | null {
  const propsMap = m.props as unknown as Record<string, number | undefined>;
  const raw = propsMap[key] ?? m.customProps?.[key];
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

export function formatStatValue(v: number): string {
  if (!Number.isFinite(v)) return '—';
  if (Math.abs(v) >= 1000) return v.toFixed(0);
  if (Math.abs(v) >= 10) return v.toFixed(1);
  return v.toFixed(2);
}

export function formatPValue(p: number): string {
  if (!Number.isFinite(p)) return '—';
  if (p < 0.001) return '<0.001';
  if (p < 0.01) return p.toFixed(3);
  return p.toFixed(2);
}

export function percentileSorted(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (idx - lo) * (sorted[hi] - sorted[lo]);
}

export function describeSeries(values: readonly number[]): DescriptiveStats | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = sorted.reduce((acc, v) => acc + v, 0) / n;
  const variance = sorted.reduce((acc, v) => acc + (v - mean) ** 2, 0) / n;
  const std = Math.sqrt(variance);
  const q1 = percentileSorted(sorted, 25);
  const median = percentileSorted(sorted, 50);
  const q3 = percentileSorted(sorted, 75);
  const iqr = q3 - q1;
  const wLow = Math.max(sorted[0], q1 - 1.5 * iqr);
  const wHigh = Math.min(sorted[n - 1], q3 + 1.5 * iqr);
  const m3 = sorted.reduce((acc, v) => acc + (v - mean) ** 3, 0) / n;
  const skewness = std > 1e-12 ? m3 / std ** 3 : 0;

  return {
    n,
    mean,
    std,
    min: sorted[0],
    q1,
    median,
    q3,
    iqr,
    max: sorted[n - 1],
    wLow,
    wHigh,
    skewness,
  };
}

function computeKde(values: readonly number[], min: number, max: number, std: number): KdePoint[] {
  if (values.length < 4 || std <= 1e-12 || max <= min) return [];
  const bw = 1.06 * std * values.length ** -0.2;
  if (!Number.isFinite(bw) || bw <= 1e-12) return [];
  const steps = 36;
  const invNorm = 1 / (values.length * bw * Math.sqrt(2 * Math.PI));
  const raw: KdePoint[] = [];
  let peak = 0;
  for (let i = 0; i < steps; i++) {
    const x = min + (i / (steps - 1)) * (max - min);
    let sum = 0;
    for (const v of values) {
      const z = (x - v) / bw;
      sum += Math.exp(-0.5 * z * z);
    }
    const y = sum * invNorm;
    if (y > peak) peak = y;
    raw.push({ x, y });
  }
  if (peak <= 0) return [];
  return raw.map((pt) => ({ x: pt.x, y: pt.y / peak }));
}

export function buildAdaptiveBins(entries: readonly HistogramEntry[]): HistogramData {
  if (entries.length === 0) {
    return { bins: [], min: 0, max: 0, maxCount: 0, discrete: false, kde: [] };
  }
  const values = entries.map((e) => e.value);
  const stats = describeSeries(values);
  if (!stats) {
    return { bins: [], min: 0, max: 0, maxCount: 0, discrete: false, kde: [] };
  }
  const { min, max, iqr, std, n } = stats;
  const allInt = values.every((v) => Number.isInteger(v));
  const intSpan = max - min;

  if (allInt && intSpan <= 16) {
    const bins: HistogramBin[] = [];
    for (let val = min; val <= max; val++) {
      bins.push({ x0: val, x1: val, count: 0, paretoCount: 0, molIndices: [], names: [] });
    }
    for (const e of entries) {
      const idx = Math.min(Math.max(Math.round(e.value - min), 0), bins.length - 1);
      const bin = bins[idx];
      bin.count++;
      if (e.isPareto) bin.paretoCount++;
      bin.molIndices.push(e.molIdx);
      bin.names.push(e.name);
    }
    const maxCount = Math.max(1, ...bins.map((b) => b.count));
    return { bins, min, max, maxCount, discrete: true, kde: [] };
  }

  const range = max - min;
  if (range <= 1e-12) {
    return {
      bins: [
        {
          x0: min,
          x1: max,
          count: entries.length,
          paretoCount: entries.filter((e) => e.isPareto).length,
          molIndices: entries.map((e) => e.molIdx),
          names: entries.map((e) => e.name),
        },
      ],
      min,
      max,
      maxCount: entries.length,
      discrete: false,
      kde: [],
    };
  }

  const fdWidth = iqr > 1e-12 ? 2 * iqr * n ** (-1 / 3) : 0;
  const sturgesCount = Math.ceil(Math.log2(n) + 1);
  const rawCount = fdWidth > 0 ? Math.round(range / fdWidth) : sturgesCount;
  const binCount = Math.max(6, Math.min(16, rawCount));
  const width = range / binCount;

  const bins: HistogramBin[] = Array.from({ length: binCount }, (_, i) => ({
    x0: min + i * width,
    x1: min + (i + 1) * width,
    count: 0,
    paretoCount: 0,
    molIndices: [],
    names: [],
  }));

  for (const e of entries) {
    const idx = Math.min(Math.max(Math.floor((e.value - min) / width), 0), binCount - 1);
    const bin = bins[idx];
    bin.count++;
    if (e.isPareto) bin.paretoCount++;
    bin.molIndices.push(e.molIdx);
    bin.names.push(e.name);
  }

  const maxCount = Math.max(1, ...bins.map((b) => b.count));
  const kde = computeKde(values, min, max, std);
  return { bins, min, max, maxCount, discrete: false, kde };
}

/** Abramowitz & Stegun 7.1.26 approximation for erfc(x), accurate to < 1.5e-7. */
function erfcApprox(x: number): number {
  const absX = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * absX);
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  const approx = poly * Math.exp(-absX * absX);
  return x >= 0 ? approx : 2 - approx;
}

export function mannWhitneyU(
  groupA: readonly number[],
  groupB: readonly number[],
): MannWhitneyResult {
  const nA = groupA.length;
  const nB = groupB.length;
  if (nA < 2 || nB < 2) {
    return { u: 0, pValue: 1, cliffsDelta: 0, sig: 'ns' };
  }

  let more = 0;
  let less = 0;
  for (const a of groupA) {
    for (const b of groupB) {
      if (a > b) more++;
      else if (a < b) less++;
    }
  }
  const cliffsDelta = (more - less) / (nA * nB);
  const uA = more + 0.5 * (nA * nB - more - less);
  const u = Math.min(uA, nA * nB - uA);

  const combined = [...groupA, ...groupB].sort((a, b) => a - b);
  const nTotal = nA + nB;
  let tieCorrection = 0;
  let i = 0;
  while (i < nTotal) {
    let j = i + 1;
    while (j < nTotal && combined[j] === combined[i]) j++;
    const t = j - i;
    if (t > 1) tieCorrection += t ** 3 - t;
    i = j;
  }

  const denom = nTotal * (nTotal - 1);
  const variance = ((nA * nB) / 12) * (nTotal + 1 - (denom > 0 ? tieCorrection / denom : 0));
  if (variance <= 1e-12) {
    return { u, pValue: 1, cliffsDelta, sig: 'ns' };
  }
  const meanU = (nA * nB) / 2;
  const diff = Math.abs(uA - meanU);
  const z = Math.max(0, diff - 0.5) / Math.sqrt(variance);
  const pValue = Math.min(1, Math.max(0, erfcApprox(z / Math.SQRT2)));
  const sig: MannWhitneyResult['sig'] =
    pValue < 0.001 ? '***' : pValue < 0.01 ? '**' : pValue < 0.05 ? '*' : 'ns';
  return { u, pValue, cliffsDelta, sig };
}

export function pearsonCorrelation(xs: readonly number[], ys: readonly number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return 0;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const den = Math.sqrt(dx2 * dy2);
  return den <= 1e-12 ? 0 : Math.max(-1, Math.min(1, num / den));
}

function averageRanks(values: readonly number[]): number[] {
  const indexed = values.map((value, idx) => ({ value, idx })).sort((a, b) => a.value - b.value);
  const ranks = new Array<number>(values.length).fill(0);
  let i = 0;
  while (i < indexed.length) {
    let j = i + 1;
    while (j < indexed.length && indexed[j].value === indexed[i].value) j++;
    const avgRank = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) ranks[indexed[k].idx] = avgRank;
    i = j;
  }
  return ranks;
}

export function spearmanCorrelation(xs: readonly number[], ys: readonly number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return 0;
  return pearsonCorrelation(averageRanks(xs.slice(0, n)), averageRanks(ys.slice(0, n)));
}

function logGamma(z: number): number {
  const coef = [
    76.1800917294715,
    -86.5053203294168,
    24.0140982408309,
    -1.23173957245016,
    0.00120865097386618,
    -5.395239385e-6,
  ];
  const x = z;
  let y = z;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (const c of coef) {
    y += 1;
    ser += c / y;
  }
  return -tmp + Math.log((2.5066282746310007 * ser) / x);
}

function betaContinuedFraction(x: number, a: number, b: number): number {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 100; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-7) break;
  }
  return h;
}

function regularizedBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x),
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betaContinuedFraction(x, a, b)) / a;
  }
  return 1 - (bt * betaContinuedFraction(1 - x, b, a)) / b;
}

export function correlationPValue(r: number, n: number): number {
  if (n < 3) return 1;
  const absR = Math.abs(r);
  if (absR >= 1 - 1e-12) return 0;
  const df = n - 2;
  const t2 = (absR * absR * df) / (1 - absR * absR);
  const x = df / (df + t2);
  return Math.min(1, Math.max(0, regularizedBeta(x, df / 2, 0.5)));
}

export function linearRegression(
  xs: readonly number[],
  ys: readonly number[],
): RegressionResult | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return null;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    num += dx * (ys[i] - meanY);
    den += dx * dx;
  }
  if (den <= 1e-12) return null;
  const slope = num / den;
  const intercept = meanY - slope * meanX;
  const r = pearsonCorrelation(xs, ys);
  return { slope, intercept, r2: r * r };
}

function calcFilterRate(molecules: readonly Molecule[], key: string): FilterRate {
  const total = molecules.length;
  if (total === 0) return { pass: 0, total: 0, pct: 0 };
  const pass = molecules.filter((m) => m.filters[key]?.pass).length;
  return { pass, total, pct: Math.round((pass / total) * 100) };
}

function diversityDescriptor(score: number): string {
  if (score >= 0.75) return 'High diversity';
  if (score >= 0.55) return 'Moderate diversity';
  if (score >= 0.35) return 'Focused series';
  return 'Tight series';
}

export function computeSeriesHealth(molecules: readonly Molecule[]): SeriesHealth {
  const total = molecules.length;
  const paretoCount = molecules.filter((m) => m.paretoRank === 1).length;
  const paretoPct = total > 0 ? Math.round((paretoCount / total) * 100) : 0;

  let sample = molecules;
  if (total > 100) {
    const picked: Molecule[] = [];
    for (let i = 0; i < 100; i++) {
      picked.push(molecules[Math.floor((i * total) / 100)]);
    }
    sample = picked;
  }

  let distSum = 0;
  let pairCount = 0;
  for (let i = 0; i < sample.length; i++) {
    const fpA = sample[i].fpPacked;
    if (!fpA) continue;
    for (let j = i + 1; j < sample.length; j++) {
      const fpB = sample[j].fpPacked;
      if (!fpB) continue;
      distSum += 1 - tanimotoPacked(fpA, fpB);
      pairCount++;
    }
  }
  const diversity = pairCount > 0 ? distSum / pairCount : 0;

  return {
    total,
    paretoCount,
    paretoPct,
    filters: {
      lipinski: calcFilterRate(molecules, 'lipinski'),
      veber: calcFilterRate(molecules, 'veber'),
      ghose: calcFilterRate(molecules, 'ghose'),
      leadlike: calcFilterRate(molecules, 'leadlike'),
    },
    diversity,
    diversityLabel: diversityDescriptor(diversity),
  };
}

export function resolveDirection(
  key: string,
  paretoObjectives: readonly ParetoObjective[],
): 'min' | 'max' {
  const active = paretoObjectives.find((o) => o.key === key);
  if (active) return active.direction;
  return inferObjectiveDirection(key) ?? 'min';
}

function escapeCsvCell(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function buildStatsSummaryCsv(rows: readonly StatsSummaryRow[]): string {
  const header = [
    'property',
    'n',
    'mean',
    'std',
    'min',
    'q1',
    'median',
    'q3',
    'max',
    'front1_median',
    'rest_median',
    'cliffs_delta',
    'mwu_p_value',
  ].join(',');
  const num = (v: number | null) => (v === null || !Number.isFinite(v) ? '' : v.toFixed(4));
  const lines = rows.map((r) =>
    [
      escapeCsvCell(r.property),
      String(r.n),
      num(r.mean),
      num(r.std),
      num(r.min),
      num(r.q1),
      num(r.median),
      num(r.q3),
      num(r.max),
      num(r.front1Median),
      num(r.restMedian),
      num(r.cliffsDelta),
      num(r.mwuPValue),
    ].join(','),
  );
  return [header, ...lines].join('\n');
}
