import { describe, expect, it } from 'vitest';
import { computeLogD74AndState } from '../ionization';
import { computeMpoScores } from '../mpoScore';
import { parseAndAnalyze } from '../chem';
import type { Molecule } from '../types';
import type { RDKitModule } from '../rdkitTypes';

async function loadTestRDKit(): Promise<RDKitModule> {
  const mod = (await import('@rdkit/rdkit')) as unknown as { default: () => Promise<RDKitModule> };
  const RDKit = await mod.default();
  (globalThis as { RDKitModule?: RDKitModule }).RDKitModule = RDKit;
  return RDKit;
}

function makeMol(props: Partial<Molecule['props']>): Molecule {
  return {
    name: 'test',
    smiles: 'CCO',
    svg: '',
    formula: 'C2H6O',
    fingerprint: '',
    fpPacked: new Uint32Array(0),
    props: {
      MW: 300,
      LogP: 2.0,
      HBD: 0,
      HBA: 3,
      TPSA: 55,
      RotBonds: 2,
      QED: 0.8,
      FrCSP3: 0.4,
      HeavyAtoms: 22,
      MR: 80,
      Rings: 2,
      AromaticRings: 1,
      NumAtoms: 38,
      SC: 2.0,
      ...props,
    },
    customProps: {},
    filters: {},
    lipinski: { pass: true, violations: 0 },
    paretoRank: 1,
    dominates: [],
    dominatedBy: [],
  };
}

describe('pH 7.4 ionization and LogD7.4 (Henderson-Hasselbalch)', () => {
  it('computes neutral, acid, base, morpholine, zwitterion, and quaternary states', () => {
    expect(computeLogD74AndState(2.5, null, null)).toEqual({
      pKaAcid: null, pKaBase: null, ionState: 'neutral', logD74: 2.5, basicAlert: false,
    });

    const acid = computeLogD74AndState(3.0, 4.2, null);
    expect(acid.ionState).toBe('anion');
    expect(acid.basicAlert).toBe(false);
    expect(acid.logD74).toBeCloseTo(-0.2, 2);

    const base = computeLogD74AndState(3.0, null, 9.8);
    expect(base.ionState).toBe('cation');
    expect(base.basicAlert).toBe(true);
    expect(base.logD74).toBeCloseTo(0.6, 2);

    const morph = computeLogD74AndState(2.0, null, 7.4);
    expect(morph.ionState).toBe('neutral');
    expect(morph.basicAlert).toBe(false);
    expect(morph.logD74).toBeCloseTo(1.7, 2);

    const zwit = computeLogD74AndState(2.0, 4.2, 9.8);
    expect(zwit.ionState).toBe('zwitterion');
    expect(zwit.basicAlert).toBe(true);
    expect(zwit.logD74).toBeCloseTo(-0.5, 2);

    const quat = computeLogD74AndState(1.5, null, null, true);
    expect(quat.ionState).toBe('cation');
    expect(quat.basicAlert).toBe(true);
    expect(quat.logD74).toBeCloseTo(-1.5, 2);

    expect(computeLogD74AndState(2.0, null, 8.3).basicAlert).toBe(false);
    expect(computeLogD74AndState(2.0, null, 8.5).basicAlert).toBe(true);
  });

  it('classifies all 9 reference drugs accurately through RDKit WASM', async () => {
    await loadTestRDKit();
    const input = [
      'CC(=O)Oc1ccccc1C(=O)O aspirin',
      'CC(C)Cc1ccc(cc1)C(C)C(=O)O ibuprofen',
      'CN1C=NC2=C1C(=O)N(C(=O)N2C)C caffeine',
      'CN(C)C(=N)NC(=N)N metformin',
      'C#Cc1cccc(Nc2ncnc3cc(OCCOC)c(OCCOC)cc23)c1 erlotinib',
      'COc1cc(N(C)CCN(C)C)c(NC(=O)C=C)cc1Nc2nccc(n2)c3cn(C)c4ccccc34 osimertinib',
      'CNCCC(Oc1ccc(C(F)(F)F)cc1)c2ccccc2 fluoxetine',
      'CC1COc2c(N3CCN(C)CC3)c(F)cc3c(=O)c(C(=O)O)cn1c23 levofloxacin',
      'COc1cc2ncnc(Nc3ccc(F)c(Cl)c3)c2cc1OCCCN1CCOCC1 gefitinib',
    ].join('\n');
    const res = await parseAndAnalyze(input, { allowExternalLookups: false });
    const byName = new Map(res.molecules.map((m) => [m.name, m]));

    expect(byName.get('aspirin')?.ionState).toBe('anion');
    expect(byName.get('aspirin')?.props.pKaAcid).toBe(4.2);

    expect(byName.get('ibuprofen')?.ionState).toBe('anion');
    expect(byName.get('ibuprofen')?.props.pKaAcid).toBe(4.2);

    expect(byName.get('caffeine')?.ionState).toBe('neutral');
    expect(byName.get('caffeine')?.props.LogD74).toBeCloseTo(byName.get('caffeine')!.props.LogP, 2);

    expect(byName.get('metformin')?.ionState).toBe('cation');
    expect(byName.get('metformin')?.props.pKaBase).toBe(12.5);

    expect(byName.get('erlotinib')?.ionState).toBe('neutral');
    expect(byName.get('erlotinib')?.props.pKaBase).toBe(4.6);

    expect(byName.get('osimertinib')?.ionState).toBe('cation');
    expect(byName.get('osimertinib')?.props.pKaBase).toBe(8.3);

    expect(byName.get('fluoxetine')?.ionState).toBe('cation');
    expect(byName.get('fluoxetine')?.props.pKaBase).toBe(9.8);

    expect(byName.get('levofloxacin')?.ionState).toBe('zwitterion');
    expect(byName.get('levofloxacin')?.props.pKaAcid).toBe(4.2);
    expect(byName.get('levofloxacin')?.props.pKaBase).toBe(8.3);

    expect(byName.get('gefitinib')?.ionState).toBe('neutral');
    expect(byName.get('gefitinib')?.props.pKaBase).toBe(7.4);
  }, 15_000);

  it('penalizes strongly basic high-LogD7.4 compounds in canonical Pfizer CNS MPO', () => {
    const neutral = makeMol({ LogP: 2.0, LogD74: 1.8, pKaBase: undefined });
    const basic = makeMol({ LogP: 3.5, LogD74: 3.5, pKaBase: 9.8 });
    const [neutralRes, basicRes] = computeMpoScores([neutral, basic], 'cns', []);
    expect((neutralRes.score ?? 0) - (basicRes.score ?? 0)).toBeGreaterThan(25);
    expect(neutralRes.present).toBe(6);
    expect(basicRes.present).toBe(6);
    expect(neutralRes.components.find((c) => c.key === 'pKaBase')?.desirability).toBe(1);
    expect(basicRes.components.find((c) => c.key === 'pKaBase')?.desirability).toBeLessThan(0.2);
  });
});
