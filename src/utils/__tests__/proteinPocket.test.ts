import { afterEach, describe, expect, it, vi } from 'vitest';
import { inferObjectiveDirection } from '../objectives';
import {
  alignConformerToPocket,
  analyzePocket,
  clearStructureCache,
  exportAf3Json,
  exportBoltz2Yaml,
  exportBoltzApiJson,
  fetchAlphaFoldStructure,
  fetchPdbStructure,
  layoutProjectedLabels,
  parseCofoldMetrics,
  parseSdfAtoms,
  parseStructure,
} from '../proteinPocket';

function padAtomLine(
  record: 'ATOM  ' | 'HETATM',
  serial: number,
  name: string,
  resName: string,
  chain: string,
  resSeq: number,
  x: number,
  y: number,
  z: number,
  bFactor: number,
  element: string,
): string {
  return (
    record +
    String(serial).padStart(5, ' ') +
    ' ' +
    (name.length === 4 ? name : ` ${name}`.padEnd(4, ' ')) +
    ' ' +
    resName.padStart(3, ' ') +
    ' ' +
    chain +
    String(resSeq).padStart(4, ' ') +
    '    ' +
    x.toFixed(3).padStart(8, ' ') +
    y.toFixed(3).padStart(8, ' ') +
    z.toFixed(3).padStart(8, ' ') +
    '  1.00' +
    bFactor.toFixed(2).padStart(6, ' ') +
    '          ' +
    element.padStart(2, ' ')
  );
}

const SAMPLE_PDB = [
  'TITLE     SYNTHETIC EGFR KINASE TEST COMPLEX',
  // Backbone Met769 N for hinge H-bond at 2.9 Å from ligand N1
  padAtomLine('ATOM  ', 1, 'N', 'MET', 'A', 769, 0.0, 2.9, 0.0, 22.5, 'N'),
  padAtomLine('ATOM  ', 2, 'CA', 'MET', 'A', 769, 0.0, 4.3, 0.0, 22.5, 'C'),
  // Covalent Cys797 SG at 1.82 Å from ligand C2 (must be covalent, not clash)
  padAtomLine('ATOM  ', 3, 'CA', 'CYS', 'A', 797, 3.6, 0.0, 0.0, 24.0, 'C'),
  padAtomLine('ATOM  ', 4, 'SG', 'CYS', 'A', 797, 1.4, 1.82, 0.0, 24.0, 'S'),
  // Asp855 OD1 for salt bridge with ligand N1 (3.6 Å)
  padAtomLine('ATOM  ', 5, 'CA', 'ASP', 'A', 855, -4.0, 0.0, 0.0, 25.0, 'C'),
  padAtomLine('ATOM  ', 6, 'OD1', 'ASP', 'A', 855, -3.6, 0.0, 0.0, 25.0, 'O'),
  // Leu718 CD1 for hydrophobic contact
  padAtomLine('ATOM  ', 7, 'CA', 'LEU', 'A', 718, 0.0, -4.5, 0.0, 20.0, 'C'),
  padAtomLine('ATOM  ', 8, 'CD1', 'LEU', 'A', 718, 0.0, -3.4, 0.0, 20.0, 'C'),
  // Phe723 aromatic ring parallel at z = 3.6 Å
  padAtomLine('ATOM  ', 9, 'CG', 'PHE', 'A', 723, 0.0, 0.0, 3.6, 21.0, 'C'),
  padAtomLine('ATOM  ', 10, 'CD1', 'PHE', 'A', 723, 1.2, 0.7, 3.6, 21.0, 'C'),
  padAtomLine('ATOM  ', 11, 'CE1', 'PHE', 'A', 723, 1.2, 2.1, 3.6, 21.0, 'C'),
  padAtomLine('ATOM  ', 12, 'CZ', 'PHE', 'A', 723, 0.0, 2.8, 3.6, 21.0, 'C'),
  padAtomLine('ATOM  ', 13, 'CE2', 'PHE', 'A', 723, -1.2, 2.1, 3.6, 21.0, 'C'),
  padAtomLine('ATOM  ', 14, 'CD2', 'PHE', 'A', 723, -1.2, 0.7, 3.6, 21.0, 'C'),
  // Val726 steric clash with ligand C6 (1.6 Å)
  padAtomLine('ATOM  ', 15, 'CB', 'VAL', 'A', 726, -1.2, 2.1, -1.6, 21.0, 'C'),
  // Ligand AQ4 (6-membered benzene ring + 1 chlorine + 1 nitrogen)
  padAtomLine('HETATM', 101, 'N1', 'AQ4', 'A', 999, 0.0, 0.0, 0.0, 18.0, 'N'),
  padAtomLine('HETATM', 102, 'C2', 'AQ4', 'A', 999, 1.4, 0.0, 0.0, 18.0, 'C'),
  padAtomLine('HETATM', 103, 'C3', 'AQ4', 'A', 999, 1.2, 0.7, 0.0, 18.0, 'C'),
  padAtomLine('HETATM', 104, 'C4', 'AQ4', 'A', 999, 1.2, 2.1, 0.0, 18.0, 'C'),
  padAtomLine('HETATM', 105, 'C5', 'AQ4', 'A', 999, 0.0, 2.8, 0.0, 18.0, 'C'),
  padAtomLine('HETATM', 106, 'C6', 'AQ4', 'A', 999, -1.2, 2.1, 0.0, 18.0, 'C'),
  padAtomLine('HETATM', 107, 'CL1', 'AQ4', 'A', 999, -1.2, 0.7, 0.0, 18.0, 'CL'),
  // Water and buffer ion that must be ignored
  padAtomLine('HETATM', 201, 'O', 'HOH', 'A', 1001, 5.0, 5.0, 5.0, 30.0, 'O'),
  padAtomLine('HETATM', 202, 'S', 'SO4', 'A', 1002, 8.0, 8.0, 8.0, 30.0, 'S'),
  'END',
].join('\n');

const SAMPLE_CIF = `data_AF-TEST
_struct.title 'AlphaFold predicted test kinase'
loop_
_atom_site.group_PDB
_atom_site.id
_atom_site.type_symbol
_atom_site.label_atom_id
_atom_site.label_comp_id
_atom_site.auth_asym_id
_atom_site.auth_seq_id
_atom_site.label_alt_id
_atom_site.Cartn_x
_atom_site.Cartn_y
_atom_site.Cartn_z
_atom_site.B_iso_or_equiv
ATOM 1 N N MET A 1 . 0.000 0.000 0.000 92.40
ATOM 2 C CA MET A 1 . 1.450 0.000 0.000 92.40
ATOM 3 C CA ALA A 2 . 4.200 0.000 0.000 88.60
HETATM 4 N N1 LIG B 50 . 1.000 2.900 0.000 85.00
HETATM 5 C C1 LIG B 50 . 2.400 2.900 0.000 85.00
HETATM 6 C C2 LIG B 50 . 3.100 4.100 0.000 85.00
HETATM 7 C C3 LIG B 50 . 2.400 5.300 0.000 85.00
HETATM 8 C C4 LIG B 50 . 1.000 5.300 0.000 85.00
HETATM 9 C C5 LIG B 50 . 0.300 4.100 0.000 85.00
`;

const SAMPLE_SDF = [
  'test_ligand',
  '  RDKit          3D',
  '',
  '  6  6  0  0  0  0  0  0  0  0999 V2000',
  '   10.0000   10.0000   10.0000 N   0  0  0  0  0  0  0  0  0  0  0  0',
  '   11.2000   10.7000   10.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
  '   11.2000   12.1000   10.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
  '   10.0000   12.8000   10.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
  '    8.8000   12.1000   10.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
  '    8.8000   10.7000   10.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
  '  1  2  1  0',
  '  2  3  2  0',
  '  3  4  1  0',
  '  4  5  2  0',
  '  5  6  1  0',
  '  6  1  2  0',
  'M  END',
].join('\n');

afterEach(() => {
  clearStructureCache();
  vi.unstubAllGlobals();
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem('paretomol_strict_offline');
  }
});

describe('proteinPocket', () => {
  it('parses PDB structures, builds chain sequences, and ignores waters/buffers', () => {
    const s = parseStructure(SAMPLE_PDB, 'pdb');
    expect(s.format).toBe('pdb');
    expect(s.title).toContain('EGFR');
    expect(s.chains).toHaveLength(1);
    expect(s.chains[0].chain).toBe('A');
    expect(s.chains[0].sequence).toBe('LMCD');
    expect(s.ligands).toHaveLength(1);
    expect(s.ligands[0].resName).toBe('AQ4');
    expect(s.ligands[0].heavyAtomCount).toBe(7);
  });

  it('parses mmCIF structures and detects pLDDT confidence B-factors', () => {
    const s = parseStructure(SAMPLE_CIF, 'cif');
    expect(s.format).toBe('cif');
    expect(s.chains[0].sequence).toBe('MA');
    expect(s.ligands).toHaveLength(1);
    expect(s.ligands[0].resName).toBe('LIG');
    expect(s.isConfidenceBFactor).toBe(true);
    expect(s.meanPLDDT).toBe(90.5);
  });

  it('detects covalent bond, H-bond, salt bridge, pi-stack, hydrophobic, and true clash separately', () => {
    const s = parseStructure(SAMPLE_PDB, 'pdb');
    const analysis = analyzePocket(s, s.ligands[0].atoms);

    expect(analysis.counts.covalent).toBe(1);
    expect(analysis.interactions.some((i) => i.type === 'covalent' && i.residueLabel === 'CYS797')).toBe(true);
    expect(analysis.interactions.some((i) => i.type === 'clash' && i.residueLabel === 'CYS797')).toBe(false);
    expect(analysis.interactions.some((i) => i.type === 'clash' && i.residueLabel === 'VAL726')).toBe(true);
    expect(analysis.interactions.some((i) => i.type === 'hbond' && i.residueLabel === 'MET769')).toBe(true);
    expect(analysis.interactions.some((i) => i.type === 'salt_bridge' && i.residueLabel === 'ASP855')).toBe(true);
    expect(analysis.interactions.some((i) => i.type === 'hydrophobic' && i.residueLabel === 'LEU718')).toBe(true);
    expect(analysis.interactions.some((i) => i.type === 'pi_stack' && i.residueLabel === 'PHE723' && i.detail === 'Parallel')).toBe(true);
    expect(analysis.boxSize[0]).toBeGreaterThanOrEqual(16);
  });

  it('aligns a 3D SDF conformer to the binding pocket using a proper SO(3) rotation (det = +1)', () => {
    const s = parseStructure(SAMPLE_PDB, 'pdb');
    const block = parseSdfAtoms(SAMPLE_SDF);
    expect(block).not.toBeNull();
    expect(block?.atomCount).toBe(6);

    const res = alignConformerToPocket(SAMPLE_SDF, s, s.ligands[0]);
    expect(res).not.toBeNull();
    expect(res!.rotationDet).toBeCloseTo(1, 5);
    expect(res!.shapeOverlapPct).toBeGreaterThan(50);
    const transformedBlock = parseSdfAtoms(res!.transformedSdf);
    expect(transformedBlock?.atomCount).toBe(6);
    expect(transformedBlock?.bondCount).toBe(6);
  });

  it('exports Boltz-2 YAML, AlphaFold 3 JSON with escaped SMILES, and Boltz API JSON', () => {
    const smiles = "C/C=C\\C'1";
    const yaml = exportBoltz2Yaml({
      name: 'test_cmpd',
      proteinSequence: 'acdef',
      ligandSmiles: smiles,
    });
    expect(yaml).toContain('version: 1');
    expect(yaml).toContain('sequence: ACDEF');
    expect(yaml).toContain("smiles: 'C/C=C\\C''1'");

    const af3Raw = exportAf3Json({
      name: 'test_cmpd',
      proteinSequence: 'acdef',
      ligandSmiles: 'C/C=C\\C',
    });
    const af3 = JSON.parse(af3Raw) as { dialect: string; sequences: Array<{ ligand?: { smiles: string } }> };
    expect(af3.dialect).toBe('alphafold3');
    expect(af3.sequences[1].ligand?.smiles).toBe('C/C=C\\C');

    const apiRaw = exportBoltzApiJson({
      name: 'test_cmpd',
      proteinSequence: 'ACDEF',
      ligandSmiles: 'CCO',
      pocketResidues: [769, 797],
    });
    const api = JSON.parse(apiRaw) as {
      binding: { binder_chain_id: string };
      constraints: Array<{ contact_residues: Array<{ chain_id: string; residue_index: number }> }>;
    };
    expect(api.binding.binder_chain_id).toBe('L');
    expect(api.constraints[0].contact_residues).toEqual([
      { chain_id: 'A', residue_index: 768 },
      { chain_id: 'A', residue_index: 796 },
    ]);
  });

  it('parses AlphaFold 3, Boltz-2, and Boltz API confidence/affinity JSON files', () => {
    const af3 = parseCofoldMetrics(
      'summary_confidences_erlotinib.json',
      JSON.stringify({ iptm: 0.87, ptm: 0.91, ranking_score: 0.89, has_clash: false }),
    );
    expect(af3.sourceEngine).toBe('alphafold3');
    expect(af3.metrics.ipTM).toBe(0.87);
    expect(af3.metrics.pTM).toBe(0.91);
    expect(af3.matchedNameHint).toBe('erlotinib');

    const boltz = parseCofoldMetrics(
      'affinity_osimertinib.json',
      JSON.stringify({ affinity_pred_value: -2.1, affinity_probability_binary: 0.92, complex_plddt: 0.86 }),
    );
    expect(boltz.sourceEngine).toBe('boltz2');
    expect(boltz.metrics.Boltz_pIC50).toBe(8.1);
    expect(boltz.metrics.Boltz_Prob).toBe(0.92);
    expect(boltz.metrics.pLDDT).toBe(86);

    const api = parseCofoldMetrics(
      'gefitinib_confidences.json',
      JSON.stringify({ binding_confidence: 0.78, optimization_score: 1.42, ligand_iptm: 0.84 }),
    );
    expect(api.sourceEngine).toBe('boltz-api');
    expect(api.metrics.Boltz_Prob).toBe(0.78);
    expect(api.metrics.Boltz_Opt).toBe(1.42);
    expect(api.metrics.ipTM).toBe(0.84);
  });

  it('blocks remote RCSB and AlphaFold fetches when strict offline mode is enabled', async () => {
    const storage = new Map<string, string>([['paretomol_strict_offline', 'true']]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, v); },
      removeItem: (k: string) => { storage.delete(k); },
    });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    await expect(fetchPdbStructure('1M17')).rejects.toThrow(/Strict offline mode/i);
    await expect(fetchAlphaFoldStructure('P00533')).rejects.toThrow(/Strict offline mode/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('caches and deduplicates fetchPdbStructure calls in memory', async () => {
    const fetchSpy = vi.fn(async (url: string) => {
      if (url.includes('/rest/v1/core/entry/')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            struct: { title: 'Cached EGFR Test Complex' },
            rcsb_entry_info: { resolution_combined: [2.6] },
            exptl: [{ method: 'X-RAY DIFFRACTION' }],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => SAMPLE_PDB,
      };
    });
    vi.stubGlobal('fetch', fetchSpy);

    const [first, concurrent] = await Promise.all([
      fetchPdbStructure('1M17'),
      fetchPdbStructure('1m17'),
    ]);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(concurrent).toBe(first);

    const cached = await fetchPdbStructure('1M17');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(cached).toBe(first);
    expect(cached.metadata.id).toBe('1M17');
    expect(cached.metadata.title).toBe('Cached EGFR Test Complex');
    expect(cached.metadata.resolution).toBe(2.6);
  });

  it('infers Pareto objective directions for structural and co-folding metrics', () => {
    expect(inferObjectiveDirection('ipTM')).toBe('max');
    expect(inferObjectiveDirection('pTM')).toBe('max');
    expect(inferObjectiveDirection('pLDDT')).toBe('max');
    expect(inferObjectiveDirection('Boltz_pIC50')).toBe('max');
    expect(inferObjectiveDirection('Boltz_Prob')).toBe('max');
    expect(inferObjectiveDirection('Boltz_Opt')).toBe('max');
    expect(inferObjectiveDirection('Pocket_HBonds')).toBe('max');
    expect(inferObjectiveDirection('Pocket_Contacts')).toBe('max');
    expect(inferObjectiveDirection('Pocket_Overlap')).toBe('max');
    expect(inferObjectiveDirection('Pocket_Clashes')).toBe('min');
  });

  it('does not double-count a salt bridge as an H-bond for the same atom pair', () => {
    const pdb = [
      padAtomLine('ATOM  ', 1, 'CA', 'ASP', 'A', 855, 0.0, 4.0, 0.0, 20.0, 'C'),
      padAtomLine('ATOM  ', 2, 'OD1', 'ASP', 'A', 855, 0.0, 2.9, 0.0, 20.0, 'O'),
      padAtomLine('HETATM', 101, 'N1', 'LIG', 'A', 900, 0.0, 0.0, 0.0, 18.0, 'N'),
      padAtomLine('HETATM', 102, 'C1', 'LIG', 'A', 900, 1.4, 0.0, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 103, 'C2', 'LIG', 'A', 900, 2.8, 0.0, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 104, 'C3', 'LIG', 'A', 900, 4.2, 0.0, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 105, 'C4', 'LIG', 'A', 900, 5.6, 0.0, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 106, 'C5', 'LIG', 'A', 900, 7.0, 0.0, 0.0, 18.0, 'C'),
      'END',
    ].join('\n');

    const s = parseStructure(pdb, 'pdb');
    const analysis = analyzePocket(s, s.ligands[0].atoms);

    expect(
      analysis.interactions.some(
        (i) => i.type === 'salt_bridge' && i.residueLabel === 'ASP855' && i.proteinAtom === 'OD1' && i.ligandAtom === 'N1',
      ),
    ).toBe(true);
    expect(
      analysis.interactions.some(
        (i) => i.type === 'hbond' && i.residueLabel === 'ASP855' && i.proteinAtom === 'OD1' && i.ligandAtom === 'N1',
      ),
    ).toBe(false);
  });

  it('rejects acceptor-only O...O and F...O pairs as H-bonds', () => {
    const pdb = [
      // Backbone carbonyl O close to ligand carbonyl O (1.22 Å C=O) and ligand ether O (2 heavy neighbors)
      padAtomLine('ATOM  ', 1, 'O', 'MET', 'A', 769, 0.0, 2.9, 0.0, 20.0, 'O'),
      padAtomLine('ATOM  ', 2, 'O', 'LEU', 'A', 770, 5.0, 2.9, 0.0, 20.0, 'O'),
      // Acceptor-only sidechain O close to ligand F
      padAtomLine('ATOM  ', 3, 'OD1', 'ASP', 'A', 771, 10.0, 2.9, 0.0, 20.0, 'O'),
      // Valid protein donor N near ligand carbonyl O (must still pass)
      padAtomLine('ATOM  ', 4, 'N', 'GLY', 'A', 772, 0.0, -2.9, 0.0, 20.0, 'N'),
      // Ligand carbonyl O1 (C1-O1 = 1.22 Å)
      padAtomLine('HETATM', 101, 'O1', 'LIG', 'A', 900, 0.0, 0.0, 0.0, 18.0, 'O'),
      padAtomLine('HETATM', 102, 'C1', 'LIG', 'A', 900, 1.22, 0.0, 0.0, 18.0, 'C'),
      // Ligand ether O2 (2 carbon neighbors at 1.42 Å each)
      padAtomLine('HETATM', 103, 'C2', 'LIG', 'A', 900, 3.58, 0.0, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 104, 'O2', 'LIG', 'A', 900, 5.0, 0.0, 0.0, 18.0, 'O'),
      padAtomLine('HETATM', 105, 'C3', 'LIG', 'A', 900, 6.42, 0.0, 0.0, 18.0, 'C'),
      // Ligand F1
      padAtomLine('HETATM', 106, 'F1', 'LIG', 'A', 900, 10.0, 0.0, 0.0, 18.0, 'F'),
      'END',
    ].join('\n');

    const s = parseStructure(pdb, 'pdb');
    const analysis = analyzePocket(s, s.ligands[0].atoms);

    expect(analysis.interactions.some((i) => i.type === 'hbond' && i.residueLabel === 'MET769')).toBe(false);
    expect(analysis.interactions.some((i) => i.type === 'hbond' && i.residueLabel === 'LEU770')).toBe(false);
    expect(analysis.interactions.some((i) => i.type === 'hbond' && i.residueLabel === 'ASP771')).toBe(false);
    expect(analysis.interactions.some((i) => i.type === 'hbond' && i.residueLabel === 'GLY772')).toBe(true);
  });

  it('detects water bridges with bridgePos and populates bridgingWaters', () => {
    const pdb = [
      padAtomLine('ATOM  ', 1, 'CA', 'THR', 'A', 766, 0.0, 6.8, 0.0, 20.0, 'C'),
      padAtomLine('ATOM  ', 2, 'OG1', 'THR', 'A', 766, 0.0, 5.6, 0.0, 20.0, 'O'),
      padAtomLine('HETATM', 101, 'N1', 'LIG', 'A', 900, 0.0, 0.0, 0.0, 18.0, 'N'),
      padAtomLine('HETATM', 102, 'C1', 'LIG', 'A', 900, 1.4, 0.0, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 103, 'C2', 'LIG', 'A', 900, 2.8, 0.0, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 104, 'C3', 'LIG', 'A', 900, 4.2, 0.0, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 105, 'C4', 'LIG', 'A', 900, 5.6, 0.0, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 106, 'C5', 'LIG', 'A', 900, 7.0, 0.0, 0.0, 18.0, 'C'),
      // Bridging water at y = 2.8 (2.8 Å from both THR766:OG1 and LIG:N1)
      padAtomLine('HETATM', 201, 'O', 'HOH', 'A', 1001, 0.0, 2.8, 0.0, 25.0, 'O'),
      // Distant non-bridging water
      padAtomLine('HETATM', 202, 'O', 'HOH', 'A', 1002, 15.0, 15.0, 15.0, 30.0, 'O'),
      'END',
    ].join('\n');

    const s = parseStructure(pdb, 'pdb');
    const analysis = analyzePocket(s, s.ligands[0].atoms);

    expect(analysis.counts.water_bridge).toBeGreaterThanOrEqual(1);
    const wb = analysis.interactions.find((i) => i.type === 'water_bridge' && i.residueLabel === 'THR766');
    expect(wb).toBeDefined();
    expect(wb?.bridgePos).toEqual([0, 2.8, 0]);
    expect(wb?.detail).toBe('H2O bridge');
    expect(analysis.bridgingWaters).toHaveLength(1);
    expect(analysis.bridgingWaters[0].resSeq).toBe(1001);
  });

  it('collects only active-site metal ions within 5 Å into activeMetals', () => {
    const pdb = [
      padAtomLine('ATOM  ', 1, 'CA', 'HIS', 'A', 100, 0.0, 5.0, 0.0, 20.0, 'C'),
      padAtomLine('HETATM', 101, 'O1', 'LIG', 'A', 900, 0.0, 0.0, 0.0, 18.0, 'O'),
      padAtomLine('HETATM', 102, 'C1', 'LIG', 'A', 900, 1.4, 0.0, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 103, 'C2', 'LIG', 'A', 900, 2.8, 0.0, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 104, 'C3', 'LIG', 'A', 900, 4.2, 0.0, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 105, 'C4', 'LIG', 'A', 900, 5.6, 0.0, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 106, 'C5', 'LIG', 'A', 900, 7.0, 0.0, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 201, 'ZN', 'ZN', 'A', 1101, 0.0, 2.3, 0.0, 15.0, 'ZN'),
      padAtomLine('HETATM', 202, 'ZN', 'ZN', 'A', 1102, 15.0, 0.0, 0.0, 15.0, 'ZN'),
      'END',
    ].join('\n');

    const s = parseStructure(pdb, 'pdb');
    const analysis = analyzePocket(s, s.ligands[0].atoms);

    expect(analysis.activeMetals).toHaveLength(1);
    expect(analysis.activeMetals[0].element).toBe('ZN');
    expect(analysis.activeMetals[0].resSeq).toBe(1101);
  });

  it('detects cation_pi interaction between LYS:NZ and a ligand aromatic ring', () => {
    const pdb = [
      padAtomLine('ATOM  ', 1, 'CA', 'LYS', 'A', 745, 0.0, 1.4, 6.0, 20.0, 'C'),
      padAtomLine('ATOM  ', 2, 'NZ', 'LYS', 'A', 745, 0.0, 1.4, 3.8, 20.0, 'N'),
      padAtomLine('HETATM', 101, 'C1', 'LIG', 'A', 900, 0.0, 0.0, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 102, 'C2', 'LIG', 'A', 900, 1.2, 0.7, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 103, 'C3', 'LIG', 'A', 900, 1.2, 2.1, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 104, 'C4', 'LIG', 'A', 900, 0.0, 2.8, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 105, 'C5', 'LIG', 'A', 900, -1.2, 2.1, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 106, 'C6', 'LIG', 'A', 900, -1.2, 0.7, 0.0, 18.0, 'C'),
      'END',
    ].join('\n');

    const s = parseStructure(pdb, 'pdb');
    const analysis = analyzePocket(s, s.ligands[0].atoms);

    expect(analysis.counts.cation_pi).toBe(1);
    const cp = analysis.interactions.find((i) => i.type === 'cation_pi');
    expect(cp?.residueLabel).toBe('LYS745');
    expect(cp?.proteinAtom).toBe('NZ');
    expect(cp?.detail).toBe('Cation-pi');
  });

  it('enforces halogen sigma-hole angle >= 130 deg and pi-stack lateral offset <= 2.2 A', () => {
    const pdb = [
      // Bent halogen approach (90 deg at CL1): C1-CL1 along +X, O at +Y from CL1
      padAtomLine('ATOM  ', 1, 'O', 'THR', 'A', 10, 0.0, 3.2, 0.0, 20.0, 'O'),
      // Linear halogen approach (180 deg at CL1): C1-CL1 along +X, O along -X from CL1? Wait C1 at (1.7,0,0), CL1 at (0,0,0), O at (-3.2,0,0) -> 180 deg
      padAtomLine('ATOM  ', 2, 'O', 'SER', 'A', 11, -3.2, 0.0, 0.0, 20.0, 'O'),
      // Side-by-side PHE ring (d = 4.03 Å <= 5.5, lateral offset = 3.5 Å > 2.2)
      padAtomLine('ATOM  ', 3, 'CG', 'PHE', 'A', 20, 3.5, 0.0, 0.0, 20.0, 'C'),
      padAtomLine('ATOM  ', 4, 'CD1', 'PHE', 'A', 20, 4.7, 0.7, 0.0, 20.0, 'C'),
      padAtomLine('ATOM  ', 5, 'CE1', 'PHE', 'A', 20, 4.7, 2.1, 0.0, 20.0, 'C'),
      padAtomLine('ATOM  ', 6, 'CZ', 'PHE', 'A', 20, 3.5, 2.8, 0.0, 20.0, 'C'),
      padAtomLine('ATOM  ', 7, 'CE2', 'PHE', 'A', 20, 2.3, 2.1, 0.0, 20.0, 'C'),
      padAtomLine('ATOM  ', 8, 'CD2', 'PHE', 'A', 20, 2.3, 0.7, 0.0, 20.0, 'C'),
      padAtomLine('HETATM', 101, 'CL1', 'LIG', 'A', 900, 0.0, 0.0, 0.0, 18.0, 'CL'),
      padAtomLine('HETATM', 102, 'C1', 'LIG', 'A', 900, 1.7, 0.0, 0.0, 18.0, 'C'),
      padAtomLine('HETATM', 103, 'C2', 'LIG', 'A', 900, 1.2, 0.7, 2.0, 18.0, 'C'),
      padAtomLine('HETATM', 104, 'C3', 'LIG', 'A', 900, 1.2, 2.1, 2.0, 18.0, 'C'),
      padAtomLine('HETATM', 105, 'C4', 'LIG', 'A', 900, 0.0, 2.8, 2.0, 18.0, 'C'),
      padAtomLine('HETATM', 106, 'C5', 'LIG', 'A', 900, -1.2, 2.1, 2.0, 18.0, 'C'),
      padAtomLine('HETATM', 107, 'C6', 'LIG', 'A', 900, -1.2, 0.7, 2.0, 18.0, 'C'),
      padAtomLine('HETATM', 108, 'C7', 'LIG', 'A', 900, 0.0, 0.0, 2.0, 18.0, 'C'),
      'END',
    ].join('\n');

    const s = parseStructure(pdb, 'pdb');
    const analysis = analyzePocket(s, s.ligands[0].atoms);

    expect(analysis.interactions.some((i) => i.type === 'halogen' && i.residueLabel === 'THR10')).toBe(false);
    expect(analysis.interactions.some((i) => i.type === 'halogen' && i.residueLabel === 'SER11')).toBe(true);
    expect(analysis.interactions.some((i) => i.type === 'pi_stack' && i.residueLabel === 'PHE20')).toBe(false);
  });

  it('layoutProjectedLabels separates 4 identical overlapping labels within canvas bounds', () => {
    const inputs = [
      { id: 'a', anchorX: 200, anchorY: 150, width: 72, height: 22, priority: 10 },
      { id: 'b', anchorX: 200, anchorY: 150, width: 72, height: 22, priority: 8 },
      { id: 'c', anchorX: 200, anchorY: 150, width: 72, height: 22, priority: 6 },
      { id: 'd', anchorX: 200, anchorY: 150, width: 72, height: 22, priority: 4 },
    ];
    const bounds = { width: 400, height: 300, pad: 8 };
    const placed = layoutProjectedLabels(inputs, bounds);

    expect(placed).toHaveLength(4);
    expect(placed.map((p) => p.id)).toEqual(['a', 'b', 'c', 'd']);

    for (const p of placed) {
      expect(p.x - p.width / 2).toBeGreaterThanOrEqual(bounds.pad);
      expect(p.x + p.width / 2).toBeLessThanOrEqual(bounds.width - bounds.pad);
      expect(p.y - p.height / 2).toBeGreaterThanOrEqual(bounds.pad);
      expect(p.y + p.height / 2).toBeLessThanOrEqual(bounds.height - bounds.pad);
      expect(p.displaced).toBe(true);
    }

    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i];
        const b = placed[j];
        const overlapX = (a.width + b.width) / 2 - Math.abs(b.x - a.x);
        const overlapY = (a.height + b.height) / 2 - Math.abs(b.y - a.y);
        expect(overlapX > 0 && overlapY > 0).toBe(false);
      }
    }
  });
});
