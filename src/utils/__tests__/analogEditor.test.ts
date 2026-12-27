import { describe, expect, it } from 'vitest';
import type { Molecule } from '../types';
import {
  attachGroupToAtomInMolblock,
  deleteAtomInMolblock,
  evaluateAnalogAgainstSeries,
  mutateAtomElementInMolblock,
  parseMolblock2D,
} from '../analogEditor';

const ETHANE_MOLBLOCK = [
  'ethane',
  '     RDKit          2D',
  '',
  '  2  1  0  0  0  0  0  0  0  0999 V2000',
  '    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
  '    1.5000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
  '  1  2  1  0  0  0  0',
  'M  END',
  '',
].join('\n');

function makeMol(name: string, mw: number, logp: number, paretoRank: number): Molecule {
  return {
    name,
    smiles: 'CC',
    svg: '',
    formula: 'C2H6',
    fingerprint: '',
    fpPacked: new Uint32Array(64),
    props: {
      MW: mw,
      LogP: logp,
      HBD: 0,
      HBA: 0,
      TPSA: 0,
      RotBonds: 0,
      FrCSP3: 1,
      Rings: 0,
      AromaticRings: 0,
      HeavyAtoms: 2,
      MR: 10,
      NumAtoms: 2,
      QED: 0.4,
      SC: 1,
    },
    customProps: { pChEMBL: 7.5 },
    filters: {},
    paretoRank,
    dominates: [],
    dominatedBy: [],
  };
}

describe('analogEditor molblock primitives', () => {
  it('parses V2000 2D atoms and bonds accurately', () => {
    const parsed = parseMolblock2D(ETHANE_MOLBLOCK);
    expect(parsed).not.toBeNull();
    expect(parsed?.atoms).toHaveLength(2);
    expect(parsed?.bonds).toEqual([{ a1: 0, a2: 1, order: 1 }]);
    expect(parsed?.atoms[1].x).toBe(1.5);
  });

  it('mutates atom element symbol cleanly while preserving alignment', () => {
    const edited = mutateAtomElementInMolblock(ETHANE_MOLBLOCK, 1, 'O');
    const parsed = parseMolblock2D(edited);
    expect(parsed?.atoms[0].symbol).toBe('C');
    expect(parsed?.atoms[1].symbol).toBe('O');
  });

  it('attaches multi-atom substituents outward from existing bond vector', () => {
    const withCf3 = attachGroupToAtomInMolblock(ETHANE_MOLBLOCK, 1, 'CF3');
    const parsed = parseMolblock2D(withCf3);
    expect(parsed?.atoms).toHaveLength(6);
    expect(parsed?.bonds).toHaveLength(5);
    expect(parsed?.atoms[2].symbol).toBe('C');
    expect(parsed?.atoms[2].x).toBeGreaterThan(2.5);

    const withCpr = attachGroupToAtomInMolblock(ETHANE_MOLBLOCK, 1, 'cPr');
    const parsedCpr = parseMolblock2D(withCpr);
    expect(parsedCpr?.atoms).toHaveLength(5);
    expect(parsedCpr?.bonds).toHaveLength(5);
  });

  it('deletes an atom safely when more than 2 atoms remain', () => {
    const withF = attachGroupToAtomInMolblock(ETHANE_MOLBLOCK, 1, 'F');
    const deleted = deleteAtomInMolblock(withF, 2);
    const parsed = parseMolblock2D(deleted);
    expect(parsed?.atoms).toHaveLength(2);
    expect(parsed?.bonds).toHaveLength(1);
  });
});

describe('evaluateAnalogAgainstSeries', () => {
  it('detects when an analog jumps onto Front 1, stays, or drops off', () => {
    const series = [makeMol('lead', 300, 2, 1), makeMol('weak', 420, 4, 2)];
    const objs = [
      { key: 'MW', direction: 'min' as const },
      { key: 'LogP', direction: 'min' as const },
    ];

    const jump = evaluateAnalogAgainstSeries(makeMol('super', 250, 1.5, 2), 1, series, objs);
    expect(jump.status).toBe('jumped_to_front');
    expect(jump.analogRank).toBe(1);
    expect(jump.dominatesCount).toBe(2);

    const stay = evaluateAnalogAgainstSeries(makeMol('alt_f1', 280, 2.5, 1), 0, series, objs);
    expect(stay.status).toBe('stayed_on_front');

    const drop = evaluateAnalogAgainstSeries(makeMol('bulky', 500, 5, 1), 0, series, objs);
    expect(drop.status).toBe('dropped_off_front');
    expect(drop.analogRank).toBeGreaterThan(1);
  });
});
