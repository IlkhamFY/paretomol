// ─── Best-compromise ("knee") of the Pareto front ────────────────────────────
// The front shows the trade-offs; the knee is the one a chemist usually picks —
// the Pareto-optimal molecule closest to the ideal corner, where you stop gaining
// on one objective without paying on another. We compute the compromise solution:
// among rank-1 molecules, the one with the smallest Euclidean distance to the ideal
// point in min–max-normalized objective space (each objective oriented so 0 = best).

import type { Molecule, ParetoObjective } from './types';

function molValue(mol: Molecule, key: string): number | undefined {
  const v = (mol.props as unknown as Record<string, number>)[key] ?? mol.customProps[key];
  return typeof v === 'number' && isFinite(v) ? v : undefined;
}

export interface KneeResult {
  index: number;     // molecule index of the best compromise
  distance: number;  // normalized Euclidean distance to the ideal point (0 = ideal)
  nObjectives: number;
}

/** Find the best-compromise (knee) molecule across the active Pareto objectives. */
export function findBestCompromise(molecules: Molecule[], objectives: ParetoObjective[]): KneeResult | null {
  if (objectives.length === 0 || molecules.length === 0) return null;

  const front = molecules.map((m, i) => ({ m, i })).filter(({ m }) => m.paretoRank === 1);
  if (front.length === 0) return null;

  // Per-objective data range across the full set, for min–max normalization.
  const ranges = objectives.map(({ key }) => {
    let lo = Infinity, hi = -Infinity;
    for (const m of molecules) {
      const v = molValue(m, key);
      if (v === undefined) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return { lo, hi };
  });

  // Count objectives that actually vary (degenerate ones can't discriminate).
  const usable = ranges.filter(r => r.hi > r.lo).length;
  if (usable === 0) return null;

  let best: KneeResult | null = null;
  for (const { m, i } of front) {
    let sumSq = 0;
    for (let o = 0; o < objectives.length; o++) {
      const { hi, lo } = ranges[o];
      if (hi === lo) continue;
      const v = molValue(m, objectives[o].key);
      if (v === undefined) continue;
      const norm = (v - lo) / (hi - lo);                                   // 0..1
      const cost = objectives[o].direction === 'min' ? norm : 1 - norm;    // 0 = ideal
      sumSq += cost * cost;
    }
    const distance = Math.sqrt(sumSq);
    if (best === null || distance < best.distance) best = { index: i, distance, nObjectives: usable };
  }
  return best;
}

export interface CompromiseRow {
  index: number;
  /** Euclidean distance to the ideal point in normalised objective space. */
  distance: number;
  /** Per-objective cost, 0 = best in the set, 1 = worst. Same order as `objectives`. */
  costs: (number | null)[];
  front: number | null;
}

/**
 * Rank molecules by distance to the Utopia point across the active objectives.
 *
 * The front tells a chemist which compounds are not beaten; it does not say
 * which to make. The Utopia distance does, and it is the one number that makes
 * a front of forty compounds a shortlist of five. `front` is carried alongside
 * so that a near-ideal but dominated compound is never mistaken for a
 * non-dominated one.
 *
 * Normalisation spans the whole loaded set, not the front, so the costs stay
 * comparable as fronts are peeled back.
 */
export function rankByUtopiaDistance(
  molecules: Molecule[],
  objectives: ParetoObjective[],
  options: { maxFront?: number } = {},
): CompromiseRow[] {
  if (objectives.length === 0 || molecules.length === 0) return [];
  const maxFront = options.maxFront ?? Infinity;

  const ranges = objectives.map(({ key }) => {
    let lo = Infinity, hi = -Infinity;
    for (const m of molecules) {
      const v = molValue(m, key);
      if (v === undefined) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return { lo, hi };
  });
  if (!ranges.some(r => r.hi > r.lo)) return [];

  const rows: CompromiseRow[] = [];
  for (let i = 0; i < molecules.length; i++) {
    const m = molecules[i];
    if (m.paretoRank == null || m.paretoRank > maxFront) continue;
    const costs: (number | null)[] = [];
    let sumSq = 0;
    for (let o = 0; o < objectives.length; o++) {
      const { hi, lo } = ranges[o];
      const v = molValue(m, objectives[o].key);
      if (v === undefined || hi === lo) { costs.push(null); continue; }
      const norm = (v - lo) / (hi - lo);
      const cost = objectives[o].direction === 'min' ? norm : 1 - norm;
      costs.push(cost);
      sumSq += cost * cost;
    }
    rows.push({ index: i, distance: Math.sqrt(sumSq), costs, front: m.paretoRank });
  }
  rows.sort((a, b) => a.distance - b.distance);
  return rows;
}
