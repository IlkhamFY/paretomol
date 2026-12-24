// ─── The decision model ──────────────────────────────────────────────────────
//
// A Pareto front is only as useful as the question it was asked. Three things
// decide that question, and until now only the first was adjustable:
//
//   1. which objectives are active, and in which direction,
//   2. which molecules are admissible at all (hard constraints), and
//   3. how deep into the ranked fronts the chemist is willing to look.
//
// A hard constraint is not an objective. "hERG below 0.3" is not something to
// be traded against molecular weight; a compound that fails it is out of the
// programme. Modelling it as a constraint removes those compounds from the
// dominance relation entirely, which is what makes the remaining front
// actionable: every molecule on it is already admissible.
//
// Constrained-out molecules are kept in the set and marked, never silently
// dropped, so the chemist can see what a cutoff cost them.

import type { Molecule, ParetoObjective } from './types';
import { computeParetoAndDominance } from './chem';

export interface Constraint {
  /** '<=' keeps values at or below `value`; '>=' keeps values at or above it. */
  op: '<=' | '>=';
  value: number;
}

export type Constraints = Record<string, Constraint>;

export interface DecisionResult {
  /** Same order as the input, with ranks recomputed over the admissible set. */
  molecules: Molecule[];
  /** Indices of molecules excluded by at least one constraint. */
  excluded: number[];
  /** Per-objective count of molecules a constraint removed. */
  excludedBy: Record<string, number>;
}

export function molValue(m: Molecule, key: string): number | undefined {
  const v = (m.props as unknown as Record<string, number>)[key] ?? m.customProps?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

export function satisfies(m: Molecule, key: string, c: Constraint): boolean {
  const v = molValue(m, key);
  // A molecule with no value for the constrained property cannot be shown to
  // violate it. Excluding it would read a missing measurement as a failure.
  if (v === undefined) return true;
  return c.op === '<=' ? v <= c.value : v >= c.value;
}

/** Objectives a molecule fails the hard cutoff on. */
export function violatedConstraints(m: Molecule, constraints: Constraints): string[] {
  return Object.entries(constraints)
    .filter(([key, c]) => !satisfies(m, key, c))
    .map(([key]) => key);
}

/**
 * Recompute fronts for the admissible subset and map the ranks back onto the
 * full set. Dominance edges are remapped to original indices so that every
 * consumer of `dominates` / `dominatedBy` keeps working.
 */
export function applyDecisionModel(
  molecules: Molecule[],
  objectives: ParetoObjective[],
  constraints: Constraints,
): DecisionResult {
  const keys = Object.keys(constraints);
  const excluded: number[] = [];
  const excludedBy: Record<string, number> = {};
  for (const k of keys) excludedBy[k] = 0;

  const admissible: Molecule[] = [];
  const originalIndex: number[] = [];
  const out: Molecule[] = molecules.map((m) => ({ ...m, dominates: [], dominatedBy: [] }));

  for (let i = 0; i < molecules.length; i++) {
    const failed = keys.length === 0 ? [] : violatedConstraints(molecules[i], constraints);
    if (failed.length > 0) {
      excluded.push(i);
      for (const k of failed) excludedBy[k]++;
      out[i].paretoRank = null;
      continue;
    }
    admissible.push(out[i]);
    originalIndex.push(i);
  }

  if (admissible.length > 0) {
    computeParetoAndDominance(admissible, objectives);
    // `admissible` holds the same object references as `out`, so ranks are
    // already written back; only the edge indices need translating.
    for (const m of admissible) {
      m.dominates = m.dominates.map((j) => originalIndex[j]);
      m.dominatedBy = m.dominatedBy.map((j) => originalIndex[j]);
    }
  }

  return { molecules: out, excluded, excludedBy };
}

/** Highest front index present, so the layer control knows how deep to offer. */
export function maxFrontRank(molecules: Molecule[]): number {
  let max = 0;
  for (const m of molecules) {
    if (m.paretoRank != null && m.paretoRank > max) max = m.paretoRank;
  }
  return max;
}
