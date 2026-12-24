import { describe, it, expect } from 'vitest';
import type { Molecule, ParetoObjective } from '../types';
import { applyDecisionModel, molValue, satisfies } from '../decisionModel';
import { rankByUtopiaDistance } from '../paretoKnee';

function mol(name: string, props: Record<string, number>): Molecule {
  return {
    name,
    smiles: name,
    svg: '',
    formula: '',
    fingerprint: '',
    fpPacked: new Uint32Array(0),
    props: {
      MW: props.MW ?? 0,
      LogP: props.LogP ?? 0,
      HBD: props.HBD ?? 0,
      HBA: props.HBA ?? 0,
      TPSA: props.TPSA ?? 0,
      RotBonds: props.RotBonds ?? 0,
      FrCSP3: props.FrCSP3 ?? 0,
      Rings: 0,
      AromaticRings: 0,
      HeavyAtoms: 0,
      MR: 0,
      NumAtoms: 0,
      QED: props.QED ?? 0,
      SC: props.SC ?? 1,
    },
    customProps: {},
    filters: {},
    lipinski: { pass: true, violations: 0 },
    scFactors: [],
    paretoRank: null,
    dominates: [],
    dominatedBy: [],
  };
}

const OBJS: ParetoObjective[] = [
  { key: 'MW', direction: 'min' },
  { key: 'LogP', direction: 'min' },
];

describe('applyDecisionModel', () => {
  it('recomputes ranks over the admissible set only', () => {
    const molecules = [
      mol('a', { MW: 100, LogP: 1 }),
      mol('b', { MW: 200, LogP: 2 }),
      mol('c', { MW: 150, LogP: 0.5 }),
    ];
    const { molecules: out, excluded, excludedBy } = applyDecisionModel(
      molecules,
      OBJS,
      { MW: { op: '<=', value: 160 } },
    );
    expect(excluded).toEqual([1]);
    expect(excludedBy.MW).toBe(1);
    expect(out[1].paretoRank).toBeNull();
    expect(out[0].paretoRank).toBe(1);
    expect(out[2].paretoRank).toBe(1);
  });

  it('treats missing values as satisfying a cutoff', () => {
    const m = mol('x', { MW: 100 });
    expect(satisfies(m, 'hERG', { op: '<=', value: 0.3 })).toBe(true);
    expect(molValue(m, 'hERG')).toBeUndefined();
  });
});

describe('rankByUtopiaDistance', () => {
  it('orders the front by distance to the ideal', () => {
    const molecules = [
      mol('near', { MW: 100, LogP: 1 }),
      mol('far', { MW: 300, LogP: 4 }),
      mol('mid', { MW: 200, LogP: 2 }),
    ];
    const ranked = applyDecisionModel(molecules, OBJS, {}).molecules;
    // Force all on front 1 for a stable ordering check
    ranked.forEach((m) => { m.paretoRank = 1; });
    const rows = rankByUtopiaDistance(ranked, OBJS, { maxFront: 1 });
    expect(rows[0].index).toBe(0);
    expect(rows[rows.length - 1].index).toBe(1);
    expect(rows[0].distance).toBeLessThan(rows[rows.length - 1].distance);
  });
});
