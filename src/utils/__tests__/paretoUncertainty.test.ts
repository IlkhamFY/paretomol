import { describe, expect, it } from 'vitest';
import type { Molecule } from '../types';
import { computeProbabilisticFront } from '../paretoUncertainty';

function makeMol(
  name: string,
  props: Partial<Molecule['props']>,
  customProps: Record<string, number>,
  paretoRank: number | null,
): Molecule {
  return {
    name,
    smiles: 'CCO',
    svg: '',
    formula: 'C2H6O',
    fingerprint: '',
    fpPacked: new Uint32Array(64),
    props: {
      MW: 300,
      LogP: 2,
      HBD: 1,
      HBA: 2,
      TPSA: 40,
      RotBonds: 2,
      FrCSP3: 0.3,
      Rings: 1,
      AromaticRings: 1,
      HeavyAtoms: 20,
      MR: 80,
      NumAtoms: 20,
      QED: 0.7,
      SC: 2,
      ...props,
    },
    customProps,
    filters: {},
    paretoRank,
    dominates: [],
    dominatedBy: [],
  };
}

describe('computeProbabilisticFront', () => {
  it('short-circuits deterministically when all active objectives are exact RDKit properties', () => {
    const mols = [
      makeMol('best', { MW: 250, LogP: 1.5 }, {}, 1),
      makeMol('worse', { MW: 450, LogP: 4.5 }, {}, 2),
    ];
    const res = computeProbabilisticFront(mols, [
      { key: 'MW', direction: 'min' },
      { key: 'LogP', direction: 'min' },
    ]);
    expect(res.draws).toBe(0);
    expect(res.robustCount).toBe(1);
    expect(res.sensitiveCount).toBe(0);
    expect(res.byIndex.get(0)?.pFront1).toBe(100);
    expect(res.byIndex.get(0)?.tier).toBe('robust');
    expect(res.byIndex.get(1)?.pFront1).toBe(0);
    expect(res.byIndex.get(1)?.tier).toBe('dominated');
  });

  it('separates robust leads from noise-sensitive Front 1 and flags hidden contenders', () => {
    const mols = [
      makeMol('clear_lead', {}, { pChEMBL: 9.5, pChEMBL_std: 0.05, hERG: 0.65, hERG_std: 0.01 }, 1),
      makeMol('borderline_f1', {}, { pChEMBL: 7.46, pChEMBL_std: 0.4, hERG: 0.21, hERG_std: 0.1 }, 1),
      makeMol('hidden_r2', {}, { pChEMBL: 7.45, pChEMBL_std: 0.4, hERG: 0.22, hERG_std: 0.1 }, 2),
      makeMol('hidden_r3', {}, { pChEMBL: 7.44, pChEMBL_std: 0.4, hERG: 0.23, hERG_std: 0.1 }, 2),
    ];
    const objectives = [
      { key: 'pChEMBL', direction: 'max' as const },
      { key: 'hERG', direction: 'min' as const },
    ];
    const r1 = computeProbabilisticFront(mols, objectives, { draws: 300, seed: 42 });
    const r2 = computeProbabilisticFront(mols, objectives, { draws: 300, seed: 42 });

    expect(r1.byIndex.get(0)?.pFront1).toBe(100);
    expect(r1.byIndex.get(0)?.tier).toBe('robust');
    expect(r1.byIndex.get(1)?.pFront1).toBeLessThan(75);
    expect(r1.byIndex.get(1)?.tier).toBe('sensitive');
    expect(r1.byIndex.get(2)?.pFront1).toBeGreaterThanOrEqual(25);
    expect(r1.byIndex.get(2)?.tier).toBe('contender');
    expect(r1.byIndex.get(1)?.pFront1).toBe(r2.byIndex.get(1)?.pFront1);
  });
});
