import { describe, expect, it } from 'vitest';
import {
  buildMmpPairsFromCuts,
  classifyTransformation,
  computeFragmentShifts,
  summarizeTransformations,
  type MolCut,
} from '../mmp';
import type { Molecule, ParetoObjective } from '../types';

function makeMol(
  name: string,
  smiles: string,
  props: Partial<Molecule['props']>,
  customProps: Record<string, number> = {},
  paretoRank: number | null = 1,
): Molecule {
  return {
    name,
    smiles,
    svg: '',
    formula: 'C10H10',
    fingerprint: '',
    fpPacked: new Uint32Array(0),
    props: {
      MW: 300,
      LogP: 2.5,
      HBD: 1,
      HBA: 4,
      TPSA: 65,
      RotBonds: 3,
      FrCSP3: 0.3,
      HeavyAtoms: 20,
      MR: 75,
      Rings: 2,
      AromaticRings: 2,
      NumAtoms: 30,
      QED: 0.7,
      SC: 2.2,
      ...props,
    },
    customProps,
    filters: {},
    lipinski: { pass: true, violations: 0 },
    paretoRank,
    dominates: [],
    dominatedBy: [],
  };
}

describe('computeFragmentShifts', () => {
  it('computes median shifts and favorable flags respecting objective directions', () => {
    const objs: ParetoObjective[] = [
      { key: 'MW', direction: 'min' },
      { key: 'pChEMBL', direction: 'max' },
      { key: 'hERG', direction: 'min' },
    ];
    const mols = [
      makeMol('a', 'C', { MW: 320 }, { pChEMBL: 9.0, hERG: 0.4 }),
      makeMol('b', 'CC', { MW: 340 }, { pChEMBL: 8.6, hERG: 0.5 }),
      makeMol('c', 'CCC', { MW: 450 }, { pChEMBL: 7.0, hERG: 0.8 }),
      makeMol('d', 'CCCC', { MW: 470 }, { pChEMBL: 7.4 }),
    ];
    const shifts = computeFragmentShifts(mols, [0, 1], objs);
    const mw = shifts.find((s) => s.key === 'MW');
    const pch = shifts.find((s) => s.key === 'pChEMBL');
    const herg = shifts.find((s) => s.key === 'hERG');

    expect(mw).toMatchObject({ medianIn: 330, medianOut: 460, delta: -130, favorable: true, nIn: 2, nOut: 2 });
    expect(pch).toMatchObject({ medianIn: 8.8, medianOut: 7.2, favorable: true });
    expect(pch?.delta).toBeCloseTo(1.6, 5);
    expect(herg).toMatchObject({ medianIn: 0.45, medianOut: 0.8, nIn: 2, nOut: 1, favorable: true });
  });

  it('handles all molecules in fragment cleanly', () => {
    const mols = [makeMol('a', 'C', { MW: 300 }), makeMol('b', 'CC', { MW: 320 })];
    const shifts = computeFragmentShifts(mols, [0, 1], [{ key: 'MW', direction: 'min' }]);
    expect(shifts[0].medianOut).toBeNull();
    expect(shifts[0].delta).toBeNull();
    expect(shifts[0].favorable).toBeNull();
  });
});

describe('classifyTransformation & buildMmpPairsFromCuts', () => {
  const objs: ParetoObjective[] = [
    { key: 'pChEMBL', direction: 'max' },
    { key: 'hERG', direction: 'min' },
  ];

  it('classifies dominating, worsening, tradeoff, and equal transformations', () => {
    expect(classifyTransformation({ pChEMBL: 0.5, hERG: -0.2 }, objs).outcome).toBe('dominating');
    expect(classifyTransformation({ pChEMBL: -0.4, hERG: 0.1 }, objs).outcome).toBe('worsening');
    expect(classifyTransformation({ pChEMBL: 0.5, hERG: 0.2 }, objs).outcome).toBe('tradeoff');
    expect(classifyTransformation({ pChEMBL: 0, hERG: 0 }, objs).outcome).toBe('equal');
  });

  it('pairs analogs sharing a core, orients dominating direction, deduplicates, and summarizes swaps', () => {
    const mols = [
      makeMol('leadA', 'c1ccccc1C', {}, { pChEMBL: 7.5, hERG: 0.7 }, 2),
      makeMol('leadB', 'c1ccccc1F', {}, { pChEMBL: 8.5, hERG: 0.4 }, 1),
      makeMol('leadC', 'c1cnccc1C', {}, { pChEMBL: 7.0, hERG: 0.6 }, 2),
      makeMol('leadD', 'c1cnccc1F', {}, { pChEMBL: 8.0, hERG: 0.35 }, 1),
    ];
    const cuts: MolCut[][] = [
      [{ coreSmiles: '[*]c1ccccc1', rSmiles: '[*]C', rHeavyAtoms: 1 }],
      [{ coreSmiles: '[*]c1ccccc1', rSmiles: '[*]F', rHeavyAtoms: 1 }],
      [{ coreSmiles: '[*]c1cnccc1', rSmiles: '[*]C', rHeavyAtoms: 1 }],
      [{ coreSmiles: '[*]c1cnccc1', rSmiles: '[*]F', rHeavyAtoms: 1 }],
    ];

    const pairs = buildMmpPairsFromCuts(mols, cuts, objs);
    expect(pairs).toHaveLength(2);
    expect(pairs[0].outcome).toBe('dominating');
    expect(pairs[0].rFrom).toBe('[*]C');
    expect(pairs[0].rTo).toBe('[*]F');
    expect(pairs[0].deltas.pChEMBL).toBeCloseTo(1.0, 5);
    expect(pairs[0].deltas.hERG).toBeLessThan(0);

    const summary = summarizeTransformations(pairs, objs);
    expect(summary).toHaveLength(1);
    expect(summary[0]).toMatchObject({ rFrom: '[*]C', rTo: '[*]F', count: 2, dominatingCount: 2 });
    expect(summary[0].medianDeltas.pChEMBL).toBeCloseTo(1.0, 5);
  });
});
