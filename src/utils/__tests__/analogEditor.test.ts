import { describe, expect, it } from 'vitest';
import type { Molecule } from '../types';
import {
  attachGroupToAtomInMolblock,
  cycleBondOrderInMolblock,
  deleteAtomInMolblock,
  evaluateAnalogAgainstSeries,
  formatHeteroatomLabel,
  MEDCHEM_SUBSTITUENT_LIST,
  mutateAtomElementInMolblock,
  parseMolblock2D,
  rankAnalogSuggestions,
  type AnalogSuggestion,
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

  it('cycles bond order 1 -> 2 -> 3 -> 1 cleanly', () => {
    const d = cycleBondOrderInMolblock(ETHANE_MOLBLOCK, 0);
    expect(parseMolblock2D(d)?.bonds[0].order).toBe(2);
    const t = cycleBondOrderInMolblock(d, 0);
    expect(parseMolblock2D(t)?.bonds[0].order).toBe(3);
    const s = cycleBondOrderInMolblock(t, 0);
    expect(parseMolblock2D(s)?.bonds[0].order).toBe(1);
  });

  it('attaches all 6 medchem substituents cleanly', () => {
    const expectedAtoms: Record<string, number> = {
      Et: 4,
      iPr: 5,
      OCF3: 7,
      SO2Me: 6,
      CONH2: 5,
      COOH: 5,
    };
    for (const { id } of MEDCHEM_SUBSTITUENT_LIST) {
      const edited = attachGroupToAtomInMolblock(ETHANE_MOLBLOCK, 1, id);
      const parsed = parseMolblock2D(edited);
      expect(parsed?.atoms).toHaveLength(expectedAtoms[id]);
    }
  });

  it('formats implicit hydrogens on neutral heteroatoms', () => {
    expect(formatHeteroatomLabel({ index: 0, x: 0, y: 0, symbol: 'O', charge: 0 }, [{ a1: 0, a2: 1, order: 1 }])).toBe('OH');
    expect(formatHeteroatomLabel({ index: 0, x: 0, y: 0, symbol: 'N', charge: 0 }, [{ a1: 0, a2: 1, order: 1 }])).toBe('NH₂');
    expect(formatHeteroatomLabel({ index: 0, x: 0, y: 0, symbol: 'N', charge: 0 }, [{ a1: 0, a2: 1, order: 1 }, { a1: 0, a2: 2, order: 1 }])).toBe('NH');
    expect(formatHeteroatomLabel({ index: 0, x: 0, y: 0, symbol: 'S', charge: 0 }, [{ a1: 0, a2: 1, order: 1 }])).toBe('SH');
    expect(formatHeteroatomLabel({ index: 0, x: 0, y: 0, symbol: 'F', charge: 0 }, [{ a1: 0, a2: 1, order: 1 }])).toBe('F');
    expect(formatHeteroatomLabel({ index: 0, x: 0, y: 0, symbol: 'C', charge: 0 }, [{ a1: 0, a2: 1, order: 1 }])).toBe('C');
  });
});

describe('rankAnalogSuggestions', () => {
  it('ranks Pareto-front jumps ahead of unchanged edits, then by MPO delta', () => {
    const baseImpact = {
      parentRank: 2,
      analogRank: 2,
      status: 'unchanged' as const,
      dominatesCount: 0,
      dominatedByCount: 1,
      inheritedKeys: [],
    };
    const list: AnalogSuggestion[] = [
      { smiles: 'A', molblock: '', editLabel: 'unchanged_low', impact: baseImpact, mpo: 50, mpoDelta: 1, qedDelta: 0.01, logpDelta: 0, mwDelta: 18 },
      { smiles: 'B', molblock: '', editLabel: 'unchanged_high', impact: baseImpact, mpo: 62, mpoDelta: 8, qedDelta: 0.02, logpDelta: -0.2, mwDelta: 1 },
      { smiles: 'C', molblock: '', editLabel: 'jump', impact: { ...baseImpact, analogRank: 1, status: 'jumped_to_front' }, mpo: 58, mpoDelta: 4, qedDelta: 0.05, logpDelta: -0.1, mwDelta: 2 },
    ];
    expect(rankAnalogSuggestions(list).map((x) => x.editLabel)).toEqual([
      'jump',
      'unchanged_high',
      'unchanged_low',
    ]);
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
