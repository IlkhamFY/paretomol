// ESOL (Estimated SOLubility) — Delaney, J. Chem. Inf. Comput. Sci. 2004, 44, 1000-1005.
// LogS (log10 mol/L) = 0.16 - 0.63*cLogP - 0.0062*MW + 0.066*RB - 0.74*AP

export interface EsolInput {
  logP: number;
  mw: number;
  rotBonds: number;
  aromaticAtoms: number;
  heavyAtoms: number;
}

export interface EsolClass {
  label: string;
  short: string;
  tone: 'pass' | 'warn' | 'fail';
}

export function computeEsolLogS(input: EsolInput): number {
  const ap = input.heavyAtoms > 0 ? input.aromaticAtoms / input.heavyAtoms : 0;
  const raw = 0.16 - 0.63 * input.logP - 0.0062 * input.mw + 0.066 * input.rotBonds - 0.74 * ap;
  return Math.round(raw * 100) / 100;
}

export function esolClass(logS: number): EsolClass {
  if (logS >= 0) return { label: 'Highly soluble', short: 'High', tone: 'pass' };
  if (logS >= -2) return { label: 'Very soluble', short: 'Very sol.', tone: 'pass' };
  if (logS >= -4) return { label: 'Soluble', short: 'Soluble', tone: 'pass' };
  if (logS >= -6) return { label: 'Moderately soluble', short: 'Moderate', tone: 'warn' };
  if (logS >= -10) return { label: 'Poorly soluble', short: 'Poor', tone: 'fail' };
  return { label: 'Insoluble', short: 'Insoluble', tone: 'fail' };
}

interface EsolQueryMol {
  is_valid?: () => boolean;
  delete?: () => void;
}

const aromaticQmolCache = new WeakMap<object, EsolQueryMol | null>();

/** Count aromatic atoms via SMARTS `[a]`, caching the compiled query per RDKit module. */
export function countAromaticAtoms<Q extends EsolQueryMol>(
  mol: { get_substruct_matches?: (q: Q) => string },
  RDKit: object & { get_qmol: (smarts: string) => Q | null },
): number {
  if (typeof mol.get_substruct_matches !== 'function') return 0;
  let q = aromaticQmolCache.get(RDKit) as Q | null | undefined;
  if (q === undefined) {
    try {
      q = RDKit.get_qmol('[a]');
      if (q && typeof q.is_valid === 'function' && !q.is_valid()) {
        q.delete?.();
        q = null;
      }
    } catch {
      q = null;
    }
    aromaticQmolCache.set(RDKit, q);
  }
  if (!q) return 0;
  try {
    const raw = mol.get_substruct_matches(q);
    // RDKit.js returns '{}' when an aliphatic molecule has zero matches.
    if (!raw || raw === '[]' || raw === '{}') return 0;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}
