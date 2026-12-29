import type { Molecule, MolProps, ParetoObjective } from './types';
import { ADMET_AI_PROPERTY_META } from './admetAI';
import { sigmoidDesirability } from './mpo';

export type MpoProfileId = 'off' | 'oral' | 'cns' | 'objectives';
export type MpoBand = 'pass' | 'warn' | 'fail' | 'missing';

export interface MpoComponentBreakdown {
  key: string;
  label: string;
  value: number | null;
  desirability: number | null;
  band: MpoBand;
}

export interface MpoScoreResult {
  score: number | null;
  present: number;
  total: number;
  partial: boolean;
  band: MpoBand;
  components: MpoComponentBreakdown[];
}

interface RangeRule {
  key: keyof MolProps;
  label: string;
  idealMin: number;
  idealMax: number;
  acceptMin: number;
  acceptMax: number;
}

export const MPO_PROFILE_META: Record<Exclude<MpoProfileId, 'off'>, { label: string; short: string; desc: string }> = {
  oral: {
    label: 'Oral Drug MPO',
    short: 'Oral',
    desc: 'Lipinski/Veber desirability across MW, LogP, HBD, HBA, TPSA, RotBonds, and QED (0–100).',
  },
  cns: {
    label: 'CNS MPO (Pfizer)',
    short: 'CNS',
    desc: 'Canonical Pfizer CNS MPO (Wager et al. 2010) across MW, LogP, LogD7.4, TPSA, HBD, and basic pKa (0-100).',
  },
  objectives: {
    label: 'Active Objectives MPO',
    short: 'Active',
    desc: 'Mean desirability across your active Pareto objectives (0–100, probability endpoints on [0, 1]).',
  },
};

const ORAL_RULES: RangeRule[] = [
  { key: 'MW', label: 'MW', idealMin: 150, idealMax: 400, acceptMin: 100, acceptMax: 500 },
  { key: 'LogP', label: 'LogP', idealMin: 0, idealMax: 3.5, acceptMin: -1, acceptMax: 5 },
  { key: 'HBD', label: 'HBD', idealMin: 0, idealMax: 3, acceptMin: 0, acceptMax: 5 },
  { key: 'HBA', label: 'HBA', idealMin: 0, idealMax: 7, acceptMin: 0, acceptMax: 10 },
  { key: 'TPSA', label: 'TPSA', idealMin: 40, idealMax: 100, acceptMin: 20, acceptMax: 140 },
  { key: 'RotBonds', label: 'RotBonds', idealMin: 0, idealMax: 5, acceptMin: 0, acceptMax: 10 },
];

const CNS_WAGER_RULES: RangeRule[] = [
  { key: 'MW', label: 'MW', idealMin: 0, idealMax: 360, acceptMin: 0, acceptMax: 500 },
  { key: 'LogP', label: 'LogP', idealMin: -2, idealMax: 3.0, acceptMin: -4, acceptMax: 5.0 },
  { key: 'LogD74', label: 'LogD7.4', idealMin: -2, idealMax: 2.0, acceptMin: -4, acceptMax: 4.0 },
  { key: 'TPSA', label: 'TPSA', idealMin: 40, idealMax: 90, acceptMin: 20, acceptMax: 120 },
  { key: 'HBD', label: 'HBD', idealMin: 0, idealMax: 0.5, acceptMin: 0, acceptMax: 3.5 },
];

const CNS_PKA_RULE: RangeRule = {
  key: 'pKaBase',
  label: 'pKa (base)',
  idealMin: 0,
  idealMax: 8.0,
  acceptMin: 0,
  acceptMax: 10.0,
};

function scoreCnsWagerProfile(mol: Molecule): MpoScoreResult {
  const components: MpoComponentBreakdown[] = CNS_WAGER_RULES.map((rule) => {
    const rawVal = readNumericProp(mol, rule.key);
    const val = rawVal === null && rule.key === 'LogD74' ? readNumericProp(mol, 'LogP') : rawVal;
    if (val === null) {
      return { key: rule.key, label: rule.label, value: null, desirability: null, band: 'missing' };
    }
    const clamped = Math.min(1, Math.max(0, sigmoidDesirability(val, rule)));
    return { key: rule.key, label: rule.label, value: val, desirability: clamped, band: bandForUnit(clamped) };
  });

  const pKaBase = readNumericProp(mol, 'pKaBase');
  if (pKaBase === null) {
    // Neutral or acidic compounds have no basic center to penalize (Wager et al. 2010).
    components.push({ key: 'pKaBase', label: 'pKa (base)', value: null, desirability: 1.0, band: 'pass' });
  } else {
    const clamped = Math.min(1, Math.max(0, sigmoidDesirability(pKaBase, CNS_PKA_RULE)));
    components.push({ key: 'pKaBase', label: 'pKa (base)', value: pKaBase, desirability: clamped, band: bandForUnit(clamped) });
  }

  return scoreFromComponents(components);
}

const EMPTY_RESULT: MpoScoreResult = {
  score: null,
  present: 0,
  total: 0,
  partial: false,
  band: 'missing',
  components: [],
};

function bandForUnit(d: number | null): MpoBand {
  if (d === null || !Number.isFinite(d)) return 'missing';
  if (d >= 0.7) return 'pass';
  if (d >= 0.45) return 'warn';
  return 'fail';
}

function bandForScore(score: number | null): MpoBand {
  if (score === null || !Number.isFinite(score)) return 'missing';
  if (score >= 70) return 'pass';
  if (score >= 45) return 'warn';
  return 'fail';
}

function readNumericProp(mol: Molecule, key: string): number | null {
  const builtIn = (mol.props as unknown as Record<string, unknown>)[key];
  if (typeof builtIn === 'number' && Number.isFinite(builtIn)) return builtIn;
  const custom = mol.customProps?.[key];
  if (typeof custom === 'number' && Number.isFinite(custom)) return custom;
  return null;
}

function scoreFromComponents(components: MpoComponentBreakdown[]): MpoScoreResult {
  const valid = components.filter((c): c is MpoComponentBreakdown & { desirability: number } => (
    c.desirability !== null && Number.isFinite(c.desirability)
  ));
  const total = components.length;
  const present = valid.length;
  if (present === 0) {
    return { score: null, present: 0, total, partial: total > 0, band: 'missing', components };
  }
  const mean = valid.reduce((sum, c) => sum + c.desirability, 0) / present;
  const score = Math.round(mean * 1000) / 10;
  return {
    score,
    present,
    total,
    partial: present < total,
    band: bandForScore(score),
    components,
  };
}

function scoreFixedProfile(mol: Molecule, rules: RangeRule[], includeQed: boolean): MpoScoreResult {
  const components: MpoComponentBreakdown[] = rules.map((rule) => {
    const val = readNumericProp(mol, rule.key);
    if (val === null) {
      return { key: rule.key, label: rule.label, value: null, desirability: null, band: 'missing' };
    }
    const raw = sigmoidDesirability(val, rule);
    const clamped = Math.min(1, Math.max(0, raw));
    return { key: rule.key, label: rule.label, value: val, desirability: clamped, band: bandForUnit(clamped) };
  });

  if (includeQed) {
    const qed = readNumericProp(mol, 'QED');
    if (qed === null) {
      components.push({ key: 'QED', label: 'QED', value: null, desirability: null, band: 'missing' });
    } else {
      const clamped = Math.min(1, Math.max(0, qed));
      components.push({ key: 'QED', label: 'QED', value: qed, desirability: clamped, band: bandForUnit(clamped) });
    }
  }

  return scoreFromComponents(components);
}

function objectiveBounds(molecules: Molecule[], objectives: ParetoObjective[]): Map<string, { min: number; max: number }> {
  const bounds = new Map<string, { min: number; max: number }>();
  for (const obj of objectives) {
    let min = Infinity;
    let max = -Infinity;
    for (const mol of molecules) {
      const val = readNumericProp(mol, obj.key);
      if (val === null) continue;
      if (val < min) min = val;
      if (val > max) max = val;
    }
    if (Number.isFinite(min) && Number.isFinite(max)) {
      bounds.set(obj.key, { min, max });
    }
  }
  return bounds;
}

function scoreObjectiveValue(val: number, obj: ParetoObjective, bounds: { min: number; max: number } | undefined): number {
  const meta = ADMET_AI_PROPERTY_META[obj.key];
  if (meta?.type === 'classification' || obj.key === 'QED') {
    const clamped = Math.min(1, Math.max(0, val));
    return obj.direction === 'min' ? 1 - clamped : clamped;
  }
  if (!bounds || bounds.max <= bounds.min) return 0.5;
  const norm = (val - bounds.min) / (bounds.max - bounds.min);
  const clamped = Math.min(1, Math.max(0, norm));
  return obj.direction === 'min' ? 1 - clamped : clamped;
}

export function computeMpoScores(
  molecules: Molecule[],
  profileId: MpoProfileId,
  paretoObjectives: ParetoObjective[],
): MpoScoreResult[] {
  if (profileId === 'off') {
    return molecules.map(() => EMPTY_RESULT);
  }
  if (profileId === 'oral') {
    return molecules.map((mol) => scoreFixedProfile(mol, ORAL_RULES, true));
  }
  if (profileId === 'cns') {
    return molecules.map((mol) => scoreCnsWagerProfile(mol));
  }
  if (paretoObjectives.length === 0) {
    return molecules.map(() => EMPTY_RESULT);
  }
  const boundsMap = objectiveBounds(molecules, paretoObjectives);
  return molecules.map((mol) => {
    const components: MpoComponentBreakdown[] = paretoObjectives.map((obj) => {
      const label = ADMET_AI_PROPERTY_META[obj.key]?.label ?? obj.key;
      const val = readNumericProp(mol, obj.key);
      if (val === null) {
        return { key: obj.key, label, value: null, desirability: null, band: 'missing' };
      }
      const d = scoreObjectiveValue(val, obj, boundsMap.get(obj.key));
      return { key: obj.key, label, value: val, desirability: d, band: bandForUnit(d) };
    });
    return scoreFromComponents(components);
  });
}
