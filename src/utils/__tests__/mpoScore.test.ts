import { describe, expect, it } from 'vitest';
import { computeMpoScores } from '../mpoScore';
import type { Molecule, ParetoObjective } from '../types';

function makeMol(name: string, props: Partial<Molecule['props']>, customProps: Record<string, number> = {}): Molecule {
  return {
    name,
    smiles: 'CCO',
    svg: '',
    formula: 'C2H6O',
    fingerprint: '',
    fpPacked: new Uint32Array(0),
    props: {
      MW: 300,
      LogP: 2.0,
      HBD: 1,
      HBA: 4,
      TPSA: 65,
      RotBonds: 3,
      QED: 0.82,
      FrCSP3: 0.4,
      HeavyAtoms: 22,
      MR: 80,
      Rings: 2,
      AromaticRings: 1,
      NumAtoms: 38,
      SC: 2.0,
      ...props,
    },
    customProps,
    filters: {},
    lipinski: { pass: true, violations: 0 },
    paretoRank: 1,
    dominates: [],
    dominatedBy: [],
  };
}

describe('computeMpoScores', () => {
  it('scores an ideal oral drug-like molecule >= 85 with pass band and full coverage', () => {
    const mol = makeMol('ideal', {});
    const [res] = computeMpoScores([mol], 'oral', []);
    expect(res.score).not.toBeNull();
    expect(res.score as number).toBeGreaterThanOrEqual(85);
    expect(res.band).toBe('pass');
    expect(res.partial).toBe(false);
    expect(res.present).toBe(res.total);
  });

  it('scores a Lipinski violator < 45 with fail band', () => {
    const mol = makeMol('poor', {
      MW: 720,
      LogP: 7.5,
      HBD: 7,
      HBA: 14,
      TPSA: 190,
      RotBonds: 15,
      QED: 0.12,
    });
    const [res] = computeMpoScores([mol], 'oral', []);
    expect(res.score).not.toBeNull();
    expect(res.score as number).toBeLessThan(45);
    expect(res.band).toBe('fail');
  });

  it('separates CNS-like molecules from polar high-TPSA molecules', () => {
    const cnsMol = makeMol('cns', { MW: 280, LogP: 2.4, HBD: 1, HBA: 3, TPSA: 42, RotBonds: 2 });
    const polarMol = makeMol('polar', { MW: 460, LogP: 0.5, HBD: 4, HBA: 9, TPSA: 130, RotBonds: 7 });
    const [cnsRes, polarRes] = computeMpoScores([cnsMol, polarMol], 'cns', []);
    expect((cnsRes.score ?? 0) - (polarRes.score ?? 0)).toBeGreaterThan(35);
    expect(cnsRes.band).toBe('pass');
  });

  it('flags partial data in active objectives mode without failing missing keys', () => {
    const objs: ParetoObjective[] = [
      { key: 'MW', direction: 'min' },
      { key: 'LogP', direction: 'min' },
      { key: 'pChEMBL', direction: 'max' },
      { key: 'hERG', direction: 'min' },
      { key: 'DILI', direction: 'min' },
    ];
    const complete = makeMol('full', { MW: 320, LogP: 2.0 }, { pChEMBL: 8.5, hERG: 0.2, DILI: 0.1 });
    const partial = makeMol('part', { MW: 340, LogP: 2.5 }, { pChEMBL: 8.0 });
    const [, partRes] = computeMpoScores([complete, partial], 'objectives', objs);
    expect(partRes.present).toBe(3);
    expect(partRes.total).toBe(5);
    expect(partRes.partial).toBe(true);
    expect(partRes.score).not.toBeNull();
    expect(partRes.components.filter((c) => c.band === 'missing')).toHaveLength(2);
  });

  it('returns missing/null when no objectives are active or off mode is chosen', () => {
    const mol = makeMol('m', {});
    expect(computeMpoScores([mol], 'objectives', [])[0]).toMatchObject({
      score: null,
      present: 0,
      total: 0,
      band: 'missing',
    });
    expect(computeMpoScores([mol], 'off', [])[0]).toMatchObject({
      score: null,
      band: 'missing',
    });
  });
});
