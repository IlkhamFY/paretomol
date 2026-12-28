import { describe, it, expect } from 'vitest';
import { inferObjectiveDirection } from '../objectives';
import { mannWhitneyU } from '../stats';
import { syntheticComplexityFromDescriptors, countAtomsFromFormula, detectStructuralAlerts, computeSandPTpsaDelta, stripCommonSalts } from '../chem';
import { buildExportCSV, buildScoredCSV } from '../export';
import { decompressPayload, compressPayload } from '../share';
import { pruneMolblockKeepingAtoms } from '../molblock';
import { computePCA, computeTSNE } from '../chemSpace';
import { aggregateChEMBLActivities } from '../chembl';
import type { Molecule } from '../types';
import type { RDKitModule } from '../rdkitTypes';

describe('Sprint 1 regressions — objectives, stats, synth', () => {
  it('infers SA_Score and SCScore as min and RAScore as max', () => {
    expect(inferObjectiveDirection('SA_Score')).toBe('min');
    expect(inferObjectiveDirection('sa_score')).toBe('min');
    expect(inferObjectiveDirection('SCScore')).toBe('min');
    expect(inferObjectiveDirection('sc_score')).toBe('min');
    expect(inferObjectiveDirection('SC')).toBe('min');
    expect(inferObjectiveDirection('RAScore')).toBe('max');
    expect(inferObjectiveDirection('ra_score')).toBe('max');
    expect(inferObjectiveDirection('QED')).toBe('max');
  });

  it('applies exact tie-correction to Mann-Whitney U variance', () => {
    const a = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1];
    const b = [0, 0, 1, 1, 1, 1, 1, 1, 1, 1];
    const res = mannWhitneyU(a, b);
    expect(res.U).toBe(20);
    expect(res.z).toBeCloseTo(-2.615339, 5);
    expect(res.p).toBeCloseTo(0.008914, 5);

    const untied = mannWhitneyU([1, 2, 3, 4, 5], [6, 7, 8, 9, 10]);
    expect(untied.U).toBe(0);
    expect(untied.z).toBeCloseTo(-2.611165, 5);
    expect(untied.p).toBeCloseTo(0.009023, 5);
  });

  it('does not double-count saturated rings in synthetic complexity', () => {
    const cyclo = syntheticComplexityFromDescriptors({
      NumAliphaticRings: 1,
      NumSaturatedRings: 1,
      NumHeavyAtoms: 6,
      FractionCSP3: 1,
    });
    const unsat = syntheticComplexityFromDescriptors({
      NumAliphaticRings: 1,
      NumSaturatedRings: 0,
      NumHeavyAtoms: 6,
      FractionCSP3: 1,
    });
    expect(cyclo.score).toBeCloseTo(unsat.score, 10);
    expect(cyclo.factors).not.toContain('2 non-aromatic rings');
  });
});

describe('Sprint 1 regressions — formula atom count and Ghose', () => {
  it('counts total atoms including implicit H, ignoring charges and isotopes', () => {
    expect(countAtomsFromFormula('C9H8O4')).toBe(21); // aspirin
    expect(countAtomsFromFormula('C2H6O')).toBe(9);   // ethanol
    expect(countAtomsFromFormula('H4N+')).toBe(5);    // ammonium
    expect(countAtomsFromFormula('C6H5O-')).toBe(12); // phenolate
    expect(countAtomsFromFormula('CaCl2')).toBe(3);
    expect(countAtomsFromFormula('[13C]H4')).toBe(5);
    expect(countAtomsFromFormula('')).toBe(0);
  });
});

describe('Sprint 1 regressions — molblock pruning preserves M CHG/RAD/ISO', () => {
  it('remaps M  CHG atom indices when removing non-ring atoms', () => {
    const molblock = [
      'test',
      '     RDKit          2D',
      '',
      '  4  3  0  0  0  0  0  0  0  0999 V2000',
      '    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
      '    1.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
      '    2.0000    0.0000    0.0000 N   0  3  0  0  0  0  0  0  0  0  0  0',
      '    3.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
      '  1  2  1  0',
      '  2  3  1  0',
      '  3  4  1  0',
      'M  CHG  1   3   1',
      'M  ISO  1   3  15',
      'M  END',
      '',
    ].join('\n');
    // Keep atoms 1 (idx 1) and 2 (idx 2, the N+ with isotope 15)
    const pruned = pruneMolblockKeepingAtoms(molblock, new Set([1, 2]));
    expect(pruned).toContain('  2  1  0  0  0  0  0  0  0  0999 V2000');
    expect(pruned).toContain('M  CHG  1   2   1');
    expect(pruned).toContain('M  ISO  1   2  15');
    expect(pruned.trimEnd().endsWith('M  END')).toBe(true);
  });
});

describe('Sprint 1 regressions — PCA & t-SNE', () => {
  it('scales PCA projections by sqrt(eigenvalue) and is deterministic', () => {
    const data = [
      [10, 0, 0, 0],
      [-10, 0, 0, 0],
      [0, 1, 0, 0],
      [0, -1, 0, 0],
    ];
    const p1 = computePCA(data);
    const p2 = computePCA(data);
    expect(p1).toEqual(p2);
    const spreadPC1 = Math.max(...p1.map((r) => r[0])) - Math.min(...p1.map((r) => r[0]));
    const spreadPC2 = Math.max(...p1.map((r) => r[1])) - Math.min(...p1.map((r) => r[1]));
    expect(spreadPC1 / spreadPC2).toBeCloseTo(10, 2);
  });

  it('handles small datasets in t-SNE without NaN or Infinity', async () => {
    const small = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    const out = await computeTSNE(small);
    expect(out).toHaveLength(3);
    for (const [x, y] of out) {
      expect(Number.isFinite(x)).toBe(true);
      expect(Number.isFinite(y)).toBe(true);
    }
  });
});

describe('Sprint 1 regressions — ChEMBL aggregation', () => {
  it('aggregates duplicate activities by median pChEMBL and median nM IC50', () => {
    const activities = [
      { canonical_smiles: 'CCO', molecule_chembl_id: 'CHEMBL545', pchembl_value: '10.6', standard_value: '0.0', standard_units: 'nM' },
      { canonical_smiles: 'CCO', molecule_chembl_id: 'CHEMBL545', pchembl_value: '7.1', standard_value: '80', standard_units: 'nM' },
      { canonical_smiles: 'CCO', molecule_chembl_id: 'CHEMBL545', pchembl_value: '7.2', standard_value: '60', standard_units: 'nM' },
      { canonical_smiles: 'CCO', molecule_chembl_id: 'CHEMBL545', pchembl_value: '7.0', standard_value: '1', standard_units: 'uM' },
      { canonical_smiles: '', molecule_chembl_id: 'CHEMBL0', pchembl_value: '8.0', standard_value: '10', standard_units: 'nM' },
      { canonical_smiles: 'CCC', molecule_chembl_id: 'CHEMBL1', pchembl_value: null, standard_value: '100', standard_units: 'nM' },
    ];
    const result = aggregateChEMBLActivities(activities);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('CHEMBL545');
    expect(result[0].pchembl).toBeCloseTo(7.15, 5);
    expect(result[0].ic50).toBeCloseTo(70, 5);
    expect(result[0].count).toBe(4);
  });
});

describe('Sprint 1 regressions — security (CSV formula injection & LZ bounds)', () => {
  it('prefixes dangerous spreadsheet formulas while preserving numeric literals', () => {
    const mol: Molecule = {
      name: '=cmd|"/c calc"!A0',
      smiles: 'CCO',
      svg: '',
      formula: 'C2H6O',
      fingerprint: '',
      fpPacked: new Uint32Array(64),
      props: {
        MW: 46.07, LogP: -0.31, HBD: 1, HBA: 1, TPSA: 20.23, RotBonds: 0,
        FrCSP3: 1, Rings: 0, AromaticRings: 0, HeavyAtoms: 3, MR: 12.78, NumAtoms: 9, QED: 0.4, SC: 1.2,
      },
      customProps: { note: -2.5 },
      filters: { lipinski: { pass: true, violations: 0 } },
      paretoRank: 1,
      dominates: [],
      dominatedBy: [],
    };
    const csv = buildExportCSV([mol]);
    expect(csv).toContain(`"'=cmd`);
    expect(csv).toContain('"-0.3100"');

    const scored = buildScoredCSV([mol], ['note']);
    expect(scored).toContain(`"'=cmd`);
    expect(scored).toContain('-2.5');
  });

  it('rejects oversized compressed URL payloads', () => {
    const huge = compressPayload('C'.repeat(600_000));
    expect(decompressPayload(huge)).toBeNull();
    expect(decompressPayload('a'.repeat(100_001))).toBeNull();
  });
});

async function loadTestRDKit(): Promise<RDKitModule> {
  const mod = (await import('@rdkit/rdkit')) as unknown as { default: () => Promise<RDKitModule> };
  const RDKit = await mod.default();
  (globalThis as { RDKitModule?: RDKitModule }).RDKitModule = RDKit;
  return RDKit;
}

describe('Sprint 1 regressions — RDKit parity (PAINS, S/P TPSA, salt stripping)', () => {
  it('detects PAINS alerts requiring explicit hydrogens', async () => {
    await loadTestRDKit();

    const catHits = await detectStructuralAlerts('Oc1ccccc1O');
    expect(catHits.some((h) => h.ruleSet === 'PAINS' && h.name === 'catechol_A(92)')).toBe(true);
    const cimHits = await detectStructuralAlerts('CN/C(=N\\C#N)NCCSCc1nc[nH]c1C');
    expect(cimHits.some((h) => h.ruleSet === 'PAINS' && h.name === 'imidazole_B(2)')).toBe(true);
  }, 15_000);

  it('computes S/P TPSA delta matching RDKit CalcTPSA(includeSandP=True)', async () => {
    const RDKit = await loadTestRDKit();
    const cases: [string, number][] = [
      ['CC(=O)Oc1ccccc1C(=O)O', 0], // aspirin
      ['COc1ccc(Cl)cc1C(=O)NCCc1ccc(S(=O)(=O)NC(=O)NC2CCCCC2)cc1', 8.38], // glyburide
      ['NS(=O)(=O)c1cc2c(cc1Cl)NCNS2(=O)=O', 16.76], // hydrochlorothiazide
      ['Cc1nc[nH]c1CSCCNC(=NC)NC#N', 25.3], // cimetidine (thioether)
      ['CC(=O)Nc1nnc(S(N)(=O)=O)s1', 36.62], // acetazolamide (sulfonamide + thiadiazole)
      ['CC(C)(C)C(=O)OCOP(=O)(COCCn1cnc2c(N)ncnc21)OCOC(=O)C(C)(C)C', 9.81], // adefovir dipivoxil
    ];
    for (const [smiles, expected] of cases) {
      const mol = RDKit.get_mol(smiles);
      expect(mol).not.toBeNull();
      const delta = computeSandPTpsaDelta(mol!, RDKit);
      mol!.delete();
      expect(delta, smiles).toBeCloseTo(expected, 1);
    }
  }, 15_000);

  it('strips common inorganic counter-ions without dropping large organic ions', async () => {
    const RDKit = await loadTestRDKit();
    const naSal = stripCommonSalts('[Na+].O=C([O-])c1ccccc1O', RDKit);
    expect(naSal.stripped).toBe(true);
    expect(naSal.smiles).toBe('O=C([O-])c1ccccc1O');

    const aspirin = stripCommonSalts('CC(=O)Oc1ccccc1C(=O)O', RDKit);
    expect(aspirin.stripped).toBe(false);
    expect(aspirin.smiles).toBe('CC(=O)Oc1ccccc1C(=O)O');

    const largeIon = stripCommonSalts('CN(C)C(=N)NC(=N)N.O=C(O)c1cc2ccccc2c(Cc2c(O)c(C(=O)O)cc3ccccc23)c1O', RDKit);
    expect(largeIon.stripped).toBe(false);
  }, 15_000);

  it('parses RFC 4180 quoted CSV rows with embedded commas and converts units', async () => {
    await loadTestRDKit();
    const { parseAndAnalyze } = await import('../chem');
    const csv = 'SMILES,Name,IC50 (nM)\r\nCc1ccccc1C,"1,2-dimethylbenzene",100\r\nCC(=O)Oc1ccccc1C(=O)O,"aspirin, pure",1000\r\n';
    const res = await parseAndAnalyze(csv, { allowExternalLookups: false });
    expect(res.molecules).toHaveLength(2);
    expect(res.molecules[0].name).toBe('1,2-dimethylbenzene');
    expect(res.molecules[1].name).toBe('aspirin, pure');
    expect(res.molecules[1].filters.ghose.pass).toBe(true);
    expect(res.molecules[1].props.NumAtoms).toBe(21);
    expect(res.molecules[0].customProps.pIC50).toBeCloseTo(7, 5);
  }, 15_000);
});
