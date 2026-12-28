import { describe, expect, it } from 'vitest';
import type { Molecule } from '../types';
import {
  auditMoleculesHygiene,
  cleanMoleculesToLines,
  netFormalCharge,
  type HygieneRDKit,
} from '../inputHygiene';

function makeMockRDKit(): HygieneRDKit {
  return {
    get_mol: (input: string) => {
      if (!input || input.includes('INVALID')) return null;
      const heavy = input.replace(/[^A-Za-z]/g, '').length;
      return {
        is_valid: () => true,
        delete: () => {},
        get_smiles: () => input,
        get_descriptors: () => JSON.stringify({ NumHeavyAtoms: heavy }),
      };
    },
  };
}

function makeMol(smiles: string, name: string): Molecule {
  return {
    name,
    smiles,
    svg: '',
    formula: '',
    fingerprint: '',
    fpPacked: new Uint32Array(64),
    props: {
      MW: 100,
      LogP: 1,
      HBD: 0,
      HBA: 1,
      TPSA: 20,
      RotBonds: 0,
      FrCSP3: 0.5,
      Rings: 0,
      AromaticRings: 0,
      HeavyAtoms: 5,
      MR: 20,
      NumAtoms: 5,
      QED: 0.5,
      SC: 1,
    },
    customProps: {},
    filters: {},
    paretoRank: 1,
    dominates: [],
    dominatedBy: [],
  };
}

describe('netFormalCharge', () => {
  it('sums bracket charges accurately and treats neutral zwitterions as 0', () => {
    expect(netFormalCharge('CCO')).toBe(0);
    expect(netFormalCharge('O=[N+]([O-])c1ccccc1')).toBe(0);
    expect(netFormalCharge('CC[NH3+]')).toBe(1);
    expect(netFormalCharge('CC(=O)[O-]')).toBe(-1);
    expect(netFormalCharge('C[N+2]C')).toBe(2);
    expect(netFormalCharge('CC[NH2+]CC[NH2+]C')).toBe(2);
  });
});

describe('auditMoleculesHygiene', () => {
  it('reports clean datasets as having no issues', () => {
    const report = auditMoleculesHygiene([
      { smiles: 'CCO' },
      { smiles: 'O=[N+]([O-])c1ccccc1' },
    ]);
    expect(report).toEqual({
      total: 2,
      saltCount: 0,
      duplicateCount: 0,
      chargedCount: 0,
      hasIssues: false,
    });
  });

  it('counts salts, duplicates, and net-charged species accurately', () => {
    const report = auditMoleculesHygiene([
      { smiles: 'CC(=O)Oc1ccccc1C(=O)O.[Na+]' },
      { smiles: 'CC(=O)Oc1ccccc1C(=O)O' },
      { smiles: 'CC(=O)Oc1ccccc1C(=O)O' },
      { smiles: 'CC(=O)[O-]' },
    ]);
    expect(report).toEqual({
      total: 4,
      saltCount: 1,
      duplicateCount: 1,
      chargedCount: 2,
      hasIssues: true,
    });
  });
});

describe('cleanMoleculesToLines', () => {
  it('desalts known counter-ions, keeps largest fragment for unknown mixtures, neutralizes charges, and deduplicates', () => {
    const rdkit = makeMockRDKit();
    const mols = [
      makeMol('CCO.Cl', 'ethanol_hcl'),
      makeMol('CCO', 'ethanol_dup'),
      makeMol('CCCC(=O)O.CC', 'mixture_acid'),
      makeMol('CC(=O)[O-]', 'acetate'),
    ];
    const result = cleanMoleculesToLines(mols, rdkit);
    expect(result.desalted).toBe(2);
    expect(result.deduplicated).toBe(1);
    expect(result.neutralized).toBe(1);
    expect(result.keptCount).toBe(3);
    expect(result.lines).toBe([
      'CCO ethanol_hcl',
      'CCCC(=O)O mixture_acid',
      'CC(=O)O acetate',
    ].join('\n'));
  });
});
