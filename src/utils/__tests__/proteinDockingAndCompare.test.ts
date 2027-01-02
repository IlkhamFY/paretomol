import { afterEach, describe, expect, it, vi } from 'vitest';
import { inferObjectiveDirection } from '../../../packages/core/src/objectives';
import {
  analyzePocket,
  parseStructure,
  type AtomRecord,
  type InteractionType,
  type LigandGroup,
  type OverlayAtom,
  type PocketAnalysis,
} from '../proteinPocket';
import {
  alignAndCompareProteins,
  buildPyMOLScript,
  computeSeriesIFP,
  dockConformerInPocket,
  parsePAEMatrix,
  runBoltz2Endpoint,
  scoreVinaPose,
  validateBoltzEndpoint,
  type SeriesIFPInput,
} from '../proteinDockingAndCompare';

function installStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  });
  return store;
}

function makeAtom(overrides: Partial<AtomRecord> = {}): AtomRecord {
  return {
    serial: 1,
    name: 'CA',
    resName: 'ALA',
    chain: 'A',
    resSeq: 1,
    x: 0,
    y: 0,
    z: 0,
    bFactor: 20,
    element: 'C',
    isHet: false,
    ...overrides,
  };
}

function formatPdbAtom(a: AtomRecord): string {
  const rec = a.isHet ? 'HETATM' : 'ATOM  ';
  const serial = String(a.serial).padStart(5, ' ');
  const name = a.name.length === 4 ? a.name : ` ${a.name.padEnd(3, ' ')}`;
  const resName = a.resName.padStart(3, ' ');
  const chain = a.chain.slice(0, 1);
  const resSeq = String(a.resSeq).padStart(4, ' ');
  const x = a.x.toFixed(3).padStart(8, ' ');
  const y = a.y.toFixed(3).padStart(8, ' ');
  const z = a.z.toFixed(3).padStart(8, ' ');
  const b = a.bFactor.toFixed(2).padStart(6, ' ');
  const elem = a.element.padStart(2, ' ');
  return `${rec}${serial} ${name} ${resName} ${chain}${resSeq}    ${x}${y}${z}  1.00${b}          ${elem}`;
}

function makeSdf(atoms: Array<{ elem: string; x: number; y: number; z: number }>, bonds: Array<[number, number, number]> = []): string {
  const lines = [
    'test_mol',
    '  vitest',
    '',
    `${String(atoms.length).padStart(3, ' ')}${String(bonds.length).padStart(3, ' ')}  0  0  0  0  0  0  0  0999 V2000`,
    ...atoms.map(
      (a) =>
        `${a.x.toFixed(4).padStart(10, ' ')}${a.y.toFixed(4).padStart(10, ' ')}${a.z.toFixed(4).padStart(10, ' ')} ${a.elem.padEnd(3, ' ')} 0  0  0  0  0  0  0  0  0  0  0  0`,
    ),
    ...bonds.map(
      ([i, j, order]) =>
        `${String(i).padStart(3, ' ')}${String(j).padStart(3, ' ')}${String(order).padStart(3, ' ')}  0  0  0  0`,
    ),
    'M  END',
    '$$$$',
  ];
  return lines.join('\n');
}

function makeAnalysisStub(
  interactions: PocketAnalysis['interactions'],
  residues: PocketAnalysis['residues'] = [],
): PocketAnalysis {
  const counts: Record<InteractionType, number> = {
    covalent: 0,
    hbond: 0,
    salt_bridge: 0,
    water_bridge: 0,
    halogen: 0,
    pi_stack: 0,
    cation_pi: 0,
    hydrophobic: 0,
    clash: 0,
  };
  for (const ix of interactions) counts[ix.type]++;
  return {
    residues,
    interactions,
    counts,
    centroid: [0, 0, 0],
    boxSize: [16, 16, 16],
    pocketPLDDT: null,
    polarFraction: 0.5,
    bridgingWaters: [],
    activeMetals: [],
  };
}

function rotateTranslate(
  a: AtomRecord,
  angleZ: number,
  shift: [number, number, number],
): AtomRecord {
  const c = Math.cos(angleZ);
  const s = Math.sin(angleZ);
  return {
    ...a,
    x: a.x * c - a.y * s + shift[0],
    y: a.x * s + a.y * c + shift[1],
    z: a.z + shift[2],
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SBDD objective directions', () => {
  it('infers exact directions for all new structural SBDD columns', () => {
    expect(inferObjectiveDirection('dock_kcal')).toBe('min');
    expect(inferObjectiveDirection('Vina kcal')).toBe('min');
    expect(inferObjectiveDirection('hyde_score')).toBe('max');
    expect(inferObjectiveDirection('posebusters_pass')).toBe('max');
    expect(inferObjectiveDirection('unsat_polar')).toBe('min');
    expect(inferObjectiveDirection('LE')).toBe('max');
    expect(inferObjectiveDirection('LLE')).toBe('max');
    expect(inferObjectiveDirection('pocket_druggability')).toBe('max');
  });
});

describe('AutoDock Vina empirical scoring', () => {
  it('rewards H-bonds, penalizes steric clashes, and scales by rotatable bonds', () => {
    const protDonor = [makeAtom({ name: 'N', resName: 'MET', resSeq: 793, element: 'N', x: 0, y: 0, z: 0 })];
    const ligAcceptor28: OverlayAtom[] = [{ name: 'O1', element: 'O', x: 2.8, y: 0, z: 0 }];
    const ligAcceptorOpt: OverlayAtom[] = [{ name: 'O1', element: 'O', x: 3.1, y: 0, z: 0 }];
    const ligClash: OverlayAtom[] = [{ name: 'O1', element: 'O', x: 1.6, y: 0, z: 0 }];
    const ligFar: OverlayAtom[] = [{ name: 'O1', element: 'O', x: 10.0, y: 0, z: 0 }];

    const sHbond28 = scoreVinaPose(protDonor, ligAcceptor28, 0);
    const sHbondOpt = scoreVinaPose(protDonor, ligAcceptorOpt, 0);
    const sClash = scoreVinaPose(protDonor, ligClash, 0);
    const sFar = scoreVinaPose(protDonor, ligFar, 0);

    // Exact Trott & Olson (2010) pair energy at d = -0.7 (r = 2.8 A, r_N + r_O = 3.5 A):
    // hbond (-0.5874) + repulsion (+0.4117) + gauss1 (-0.0050) + gauss2 (-0.0002) = -0.181.
    expect(sHbond28).toBeCloseTo(-0.181, 2);
    expect(sHbondOpt).toBeLessThan(sHbond28);
    expect(sClash).toBeGreaterThan(1.0);
    expect(sFar).toBe(0);

    const sRot5 = scoreVinaPose(protDonor, ligAcceptorOpt, 5);
    expect(sRot5).toBeCloseTo(sHbondOpt / (1 + 0.05846 * 5), 2);
    expect(sRot5).toBeGreaterThan(sHbondOpt);
  });

  it('rewards hydrophobic contacts inside the ramp window', () => {
    const protCarbon = [makeAtom({ name: 'CD1', resName: 'LEU', resSeq: 718, element: 'C', x: 0, y: 0, z: 0 })];
    const ligCarbonOpt: OverlayAtom[] = [{ name: 'C1', element: 'C', x: 4.0, y: 0, z: 0 }];
    const ligCarbonFar: OverlayAtom[] = [{ name: 'C1', element: 'C', x: 9.0, y: 0, z: 0 }];

    expect(scoreVinaPose(protCarbon, ligCarbonOpt, 0)).toBeLessThan(0);
    expect(scoreVinaPose(protCarbon, ligCarbonFar, 0)).toBe(0);
  });
});

describe('local multi-pose docking', () => {
  it('improves energy from a clashing start, detects rotatable bonds, and stays deterministic', () => {
    const pocketAtoms: AtomRecord[] = [
      makeAtom({ serial: 1, name: 'CA', resName: 'LEU', resSeq: 718, element: 'C', x: -5.0, y: 4.0, z: 0 }),
      makeAtom({ serial: 2, name: 'CD1', resName: 'LEU', resSeq: 718, element: 'C', x: -3.2, y: 3.8, z: 0 }),
      makeAtom({ serial: 3, name: 'CA', resName: 'VAL', resSeq: 726, element: 'C', x: 5.0, y: 4.0, z: 0 }),
      makeAtom({ serial: 4, name: 'CG1', resName: 'VAL', resSeq: 726, element: 'C', x: 3.4, y: 3.6, z: 0.4 }),
      makeAtom({ serial: 5, name: 'CA', resName: 'MET', resSeq: 793, element: 'C', x: 0, y: -4.8, z: 0 }),
      makeAtom({ serial: 6, name: 'N', resName: 'MET', resSeq: 793, element: 'N', x: 0, y: -3.4, z: 0 }),
      makeAtom({ serial: 7, name: 'O', resName: 'MET', resSeq: 793, element: 'O', x: 2.2, y: -3.4, z: 0 }),
      makeAtom({ serial: 8, name: 'CA', resName: 'ALA', resSeq: 743, element: 'C', x: 0, y: 0, z: 4.8 }),
      makeAtom({ serial: 9, name: 'CB', resName: 'ALA', resSeq: 743, element: 'C', x: 0, y: 0, z: 3.7 }),
      makeAtom({ serial: 10, name: 'CA', resName: 'LEU', resSeq: 844, element: 'C', x: 0, y: 0, z: -4.8 }),
      makeAtom({ serial: 11, name: 'CD2', resName: 'LEU', resSeq: 844, element: 'C', x: 0, y: 0, z: -3.7 }),
    ];
    const pdb = pocketAtoms.map(formatPdbAtom).join('\n');
    const structure = parseStructure(pdb, 'pdb');

    // Flexible ligand placed directly on top of LEU718 CD1 to force a harsh initial clash.
    const clashingSdf = makeSdf(
      [
        { elem: 'C', x: -3.2, y: 3.8, z: 0.0 },
        { elem: 'C', x: -1.8, y: 3.8, z: 0.0 },
        { elem: 'N', x: -1.0, y: 2.6, z: 0.0 },
        { elem: 'C', x: 0.4, y: 2.6, z: 0.0 },
        { elem: 'O', x: 1.1, y: 3.7, z: 0.0 },
      ],
      [
        [1, 2, 1],
        [2, 3, 1],
        [3, 4, 1],
        [4, 5, 1],
      ],
    );

    const initialAtoms: OverlayAtom[] = [
      { name: 'C1', element: 'C', x: -3.2, y: 3.8, z: 0.0 },
      { name: 'C2', element: 'C', x: -1.8, y: 3.8, z: 0.0 },
      { name: 'N3', element: 'N', x: -1.0, y: 2.6, z: 0.0 },
      { name: 'C4', element: 'C', x: 0.4, y: 2.6, z: 0.0 },
      { name: 'O5', element: 'O', x: 1.1, y: 3.7, z: 0.0 },
    ];
    const initialScore = scoreVinaPose(structure.proteinAtoms, initialAtoms, 2);

    const refLigand: LigandGroup = {
      id: 'L:REF:1',
      resName: 'REF',
      chain: 'L',
      resSeq: 1,
      atoms: initialAtoms.map((a, i) => makeAtom({ serial: i + 1, name: a.name, element: a.element, x: a.x + 3.2, y: a.y - 3.8, z: a.z, isHet: true })),
      heavyAtomCount: initialAtoms.length,
      centroid: [0, 0, 0],
    };

    const resA = dockConformerInPocket(clashingSdf, structure, [0, 0, 0], [12, 12, 12], {
      referenceLigand: refLigand,
      maxPoses: 3,
      seed: 42,
    });
    const resB = dockConformerInPocket(clashingSdf, structure, [0, 0, 0], [12, 12, 12], {
      referenceLigand: refLigand,
      maxPoses: 3,
      seed: 42,
    });

    expect(resA).not.toBeNull();
    expect(resA!.method).toBe('vina-empirical-local');
    expect(resA!.rotBonds).toBe(2);
    expect(resA!.bestAffinityKcal).toBeLessThan(initialScore);
    expect(resA!.runtimeMs).toBeLessThan(200);
    expect(resA!.poses.length).toBeGreaterThanOrEqual(1);
    expect(resA!.poses[0].rmsdToTop).toBe(0);
    if (resA!.poses.length > 1) {
      expect(resA!.poses[1].rmsdToTop).toBeGreaterThanOrEqual(1.2);
    }
    expect(resA!.bestAffinityKcal).toBe(resB!.bestAffinityKcal);
    expect(resA!.poses[0].transformedSdf).toBe(resB!.poses[0].transformedSdf);
  });
});

describe('ProLIF batch series IFP matrix', () => {
  it('picks highest-priority interaction per cell and marks >= 65% conserved columns', () => {
    const mkIx = (resSeq: number, resName: string, type: InteractionType) => ({
      id: `${resSeq}:${type}`,
      type,
      chain: 'A',
      resName,
      resSeq,
      residueLabel: `${resName}${resSeq}`,
      proteinAtom: 'N',
      ligandAtom: 'O1',
      distance: 2.9,
      pPos: [0, 0, 0] as [number, number, number],
      lPos: [2.9, 0, 0] as [number, number, number],
      detail: type,
    });

    const entries: SeriesIFPInput[] = [
      {
        molIdx: 0,
        molName: 'Mol1',
        paretoRank: 1,
        pChEMBL: 8.1,
        dockKcal: -8.5,
        transformedSdf: '',
        pocketAnalysis: makeAnalysisStub([
          mkIx(793, 'MET', 'hydrophobic'),
          mkIx(793, 'MET', 'hbond'),
          mkIx(790, 'THR', 'hbond'),
        ]),
      },
      {
        molIdx: 1,
        molName: 'Mol2',
        paretoRank: 1,
        pChEMBL: 7.5,
        dockKcal: -7.9,
        transformedSdf: '',
        pocketAnalysis: makeAnalysisStub([
          mkIx(793, 'MET', 'hbond'),
          mkIx(745, 'LYS', 'salt_bridge'),
          mkIx(745, 'LYS', 'clash'),
        ]),
      },
      {
        molIdx: 2,
        molName: 'Mol3',
        paretoRank: 2,
        pChEMBL: 6.8,
        dockKcal: -7.2,
        transformedSdf: '',
        pocketAnalysis: makeAnalysisStub([mkIx(793, 'MET', 'hbond')]),
      },
    ];

    const matrix = computeSeriesIFP(entries);
    expect(matrix.rows).toHaveLength(3);
    expect(matrix.conservedCount).toBe(1);
    expect(matrix.columns[0].resKey).toBe('A:MET793');
    expect(matrix.columns[0].frequencyPct).toBe(100);
    expect(matrix.columns[0].conserved).toBe(true);
    expect(matrix.columns[0].dominantType).toBe('hbond');
    expect(matrix.rows[0].contactsByResidue['A:MET793']).toBe('hbond');
    expect(matrix.rows[1].contactsByResidue['A:LYS745']).toBe('salt_bridge');
    expect(matrix.rows[1].clashCount).toBe(1);
  });

  it('caps columns at 18 and handles empty input', () => {
    expect(computeSeriesIFP([])).toEqual({ rows: [], columns: [], conservedCount: 0 });
    const many = Array.from({ length: 24 }, (_, idx) => ({
      id: `${idx}:h`,
      type: 'hydrophobic' as InteractionType,
      chain: 'A',
      resName: 'ALA',
      resSeq: 100 + idx,
      residueLabel: `ALA${100 + idx}`,
      proteinAtom: 'CB',
      ligandAtom: 'C1',
      distance: 3.7,
      pPos: [0, 0, 0] as [number, number, number],
      lPos: [3.7, 0, 0] as [number, number, number],
      detail: 'Apolar',
    }));
    const matrix = computeSeriesIFP([
      { molIdx: 0, molName: 'M', paretoRank: 1, transformedSdf: '', pocketAnalysis: makeAnalysisStub(many) },
    ]);
    expect(matrix.columns).toHaveLength(18);
  });
});

describe('multi-receptor selectivity compare', () => {
  it('aligns rotated/translated WT vs T790M mutant via Kabsch/Horn and flags mutation + clash', () => {
    const wtAtoms: AtomRecord[] = [
      makeAtom({ serial: 1, name: 'CA', resName: 'MET', resSeq: 793, element: 'C', x: 0, y: -5, z: 0 }),
      makeAtom({ serial: 2, name: 'N', resName: 'MET', resSeq: 793, element: 'N', x: 0, y: -3, z: 0 }),
      makeAtom({ serial: 3, name: 'CA', resName: 'LEU', resSeq: 718, element: 'C', x: 6, y: 0, z: 0 }),
      makeAtom({ serial: 4, name: 'CA', resName: 'VAL', resSeq: 726, element: 'C', x: -6, y: 0, z: 0 }),
      makeAtom({ serial: 5, name: 'CA', resName: 'THR', resSeq: 790, element: 'C', x: 0, y: 5, z: 0 }),
      makeAtom({ serial: 6, name: 'OG1', resName: 'THR', resSeq: 790, element: 'O', x: 0, y: 3.0, z: 0 }),
    ];

    const mutLocal: AtomRecord[] = [
      makeAtom({ serial: 1, name: 'CA', resName: 'MET', resSeq: 793, element: 'C', x: 0, y: -5, z: 0 }),
      makeAtom({ serial: 2, name: 'N', resName: 'MET', resSeq: 793, element: 'N', x: 0, y: -3, z: 0 }),
      makeAtom({ serial: 3, name: 'CA', resName: 'LEU', resSeq: 718, element: 'C', x: 6, y: 0, z: 0 }),
      makeAtom({ serial: 4, name: 'CA', resName: 'VAL', resSeq: 726, element: 'C', x: -6, y: 0, z: 0 }),
      makeAtom({ serial: 5, name: 'CA', resName: 'MET', resSeq: 790, element: 'C', x: 0, y: 5, z: 0 }),
      makeAtom({ serial: 6, name: 'CE', resName: 'MET', resSeq: 790, element: 'C', x: 0, y: 1.1, z: 0 }),
    ];
    const mutTransformed = mutLocal.map((a) => rotateTranslate(a, 1.15, [22, -14, 9]));

    const primary = parseStructure(wtAtoms.map(formatPdbAtom).join('\n'), 'pdb');
    const secondary = parseStructure(mutTransformed.map(formatPdbAtom).join('\n'), 'pdb');
    const ligandAtoms: OverlayAtom[] = [
      { name: 'O1', element: 'O', x: 0, y: -0.1, z: 0 },
      { name: 'N1', element: 'N', x: 0, y: 0.2, z: 0 },
    ];
    const primaryAnalysis = analyzePocket(primary, ligandAtoms);

    const compare = alignAndCompareProteins(primary, ligandAtoms, primaryAnalysis, secondary, {
      id: '4ZAU',
      title: 'EGFR T790M',
    });

    expect(compare.pairedCaCount).toBe(4);
    expect(compare.pocketCaRmsd).toBeLessThan(0.05);
    expect(compare.alignedSecondaryPdb).toContain('ATOM  ');
    const t790m = compare.residueDiffs.find((d) => d.primaryLabel === 'THR790');
    expect(t790m?.status).toBe('mutated');
    expect(t790m?.secondaryLabel).toBe('MET790');
    expect(compare.contactDiffs.some((c) => c.status === 'new_clash' && c.residueLabel === 'MET790')).toBe(true);
    expect(compare.summary).not.toContain('—');
  });

  it('aligns +24 residue-numbered EGFR pocket without bogus mutations and flags true THR766->MET790', () => {
    const matureAtoms: AtomRecord[] = [
      makeAtom({ serial: 1, name: 'CA', resName: 'LEU', resSeq: 694, element: 'C', x: -6.5, y: 2.0, z: 0.5 }),
      makeAtom({ serial: 2, name: 'CA', resName: 'VAL', resSeq: 702, element: 'C', x: -5.5, y: -2.2, z: 1.5 }),
      makeAtom({ serial: 3, name: 'CA', resName: 'ALA', resSeq: 719, element: 'C', x: 0.5, y: 5.5, z: -1.5 }),
      makeAtom({ serial: 4, name: 'CA', resName: 'LYS', resSeq: 721, element: 'C', x: 5.5, y: 2.0, z: 1.0 }),
      makeAtom({ serial: 5, name: 'CA', resName: 'THR', resSeq: 766, element: 'C', x: 0.0, y: 4.8, z: 1.2 }),
      makeAtom({ serial: 6, name: 'OG1', resName: 'THR', resSeq: 766, element: 'O', x: 0.0, y: 3.1, z: 0.8 }),
      makeAtom({ serial: 7, name: 'CA', resName: 'MET', resSeq: 769, element: 'C', x: 0.0, y: -4.8, z: 0.0 }),
      makeAtom({ serial: 8, name: 'N', resName: 'MET', resSeq: 769, element: 'N', x: 0.0, y: -3.1, z: 0.0 }),
      makeAtom({ serial: 9, name: 'CA', resName: 'LEU', resSeq: 820, element: 'C', x: 4.8, y: -3.2, z: -1.8 }),
      makeAtom({ serial: 10, name: 'CA', resName: 'ASP', resSeq: 831, element: 'C', x: -2.0, y: 1.5, z: -5.2 }),
    ];

    // +24 UniProt offset with one genuine gatekeeper mutation (THR766 -> MET790).
    const uniprotOffsetLocal: AtomRecord[] = matureAtoms.map((a) => {
      const shiftedSeq = a.resSeq + 24;
      if (a.resSeq === 766) {
        return {
          ...a,
          resSeq: shiftedSeq,
          resName: 'MET',
          name: a.name === 'OG1' ? 'CE' : a.name,
          element: a.name === 'OG1' ? 'C' : a.element,
        };
      }
      return { ...a, resSeq: shiftedSeq };
    });
    const secondaryAtoms = uniprotOffsetLocal.map((a) => rotateTranslate(a, 0.85, [-18, 25, -11]));

    const primary = parseStructure(matureAtoms.map(formatPdbAtom).join('\n'), 'pdb');
    const secondary = parseStructure(secondaryAtoms.map(formatPdbAtom).join('\n'), 'pdb');
    const ligandAtoms: OverlayAtom[] = [
      { name: 'O1', element: 'O', x: 0, y: 0, z: 0 },
      { name: 'N1', element: 'N', x: 0, y: -0.3, z: 0 },
    ];
    const primaryAnalysis = analyzePocket(primary, ligandAtoms);

    const compare = alignAndCompareProteins(primary, ligandAtoms, primaryAnalysis, secondary, {
      id: '4ZAU',
      title: 'EGFR UniProt +24 numbering',
    });

    expect(compare.pairedCaCount).toBe(8);
    expect(compare.pocketCaRmsd).toBeLessThan(0.25);

    const met769 = compare.residueDiffs.find((d) => d.primaryLabel === 'MET769');
    expect(met769?.secondaryLabel).toBe('MET793');
    expect(met769?.status).toBe('identical');

    const thr766 = compare.residueDiffs.find((d) => d.primaryLabel === 'THR766');
    expect(thr766?.secondaryLabel).toBe('MET790');
    expect(thr766?.status).toBe('mutated');

    const mutated = compare.residueDiffs.filter((d) => d.status === 'mutated');
    expect(mutated).toHaveLength(1);
    expect(mutated[0].primaryLabel).toBe('THR766');
  });
});

describe('PAE matrix parser', () => {
  it('parses AF DB, AF3, and Boltz-2 shapes and downsamples to <= 64x64', () => {
    const afDb = parsePAEMatrix([{ predicted_aligned_error: [[0, 2.5], [3.0, 0]] }]);
    expect(afDb).not.toBeNull();
    expect(afDb!.size).toBe(2);
    expect(afDb!.maxPae).toBe(3);

    const fullLen = 128;
    const big = Array.from({ length: fullLen }, (_, r) =>
      Array.from({ length: fullLen }, (_, c) => (r < 64 && c >= 64 ? 20 : 2)),
    );
    const tokenChainIds = Array.from({ length: fullLen }, (_, i) => (i < 64 ? 'A' : 'B'));
    const af3 = parsePAEMatrix({ pae: big, token_chain_ids: tokenChainIds });
    expect(af3).not.toBeNull();
    expect(af3!.size).toBe(64);
    expect(af3!.fullLength).toBe(128);
    expect(af3!.chainBreaks).toEqual([32]);
    expect(af3!.grid[0][40]).toBe(20);
    expect(af3!.grid[0][0]).toBe(2);

    const boltz = parsePAEMatrix(JSON.stringify({ pae_matrix: [[1, 4], [4, 1]] }));
    expect(boltz?.meanPae).toBe(2.5);

    expect(parsePAEMatrix('not-json')).toBeNull();
    expect(parsePAEMatrix({ foo: 'bar' })).toBeNull();
  });
});

describe('PyMOL script generator', () => {
  it('emits publication-ready .pml commands without em dashes', () => {
    const analysis = makeAnalysisStub(
      [
        {
          id: 'hb1',
          type: 'hbond',
          chain: 'A',
          resName: 'MET',
          resSeq: 793,
          residueLabel: 'MET793',
          proteinAtom: 'N',
          ligandAtom: 'N1',
          distance: 2.9,
          pPos: [0, 0, 0],
          lPos: [2.9, 0, 0],
          detail: 'Backbone',
        },
        {
          id: 'wb1',
          type: 'water_bridge',
          chain: 'A',
          resName: 'THR',
          resSeq: 790,
          residueLabel: 'THR790',
          proteinAtom: 'OG1',
          ligandAtom: 'N2',
          distance: 3.1,
          pPos: [0, 0, 0],
          lPos: [3.1, 0, 0],
          detail: 'H2O bridge',
        },
      ],
      [
        {
          chain: 'A',
          resName: 'MET',
          resSeq: 793,
          label: 'MET793',
          minDist: 2.9,
          bFactor: 18,
          centroid: [0, 0, 0],
          interactions: ['hbond'],
        },
      ],
    );

    const script = buildPyMOLScript({
      structureId: '1M17',
      ligandResName: 'AQ4',
      ligandChain: 'A',
      ligandResSeq: 1101,
      analysis,
      surfaceMode: 'translucent',
    });
    expect(script).toContain('fetch 1M17, async=0');
    expect(script).toContain('bg_color black');
    expect(script).toContain('util.cbac ligand');
    expect(script).toContain('select ligand, resn AQ4 and chain A and resi 1101');
    expect(script).toContain('show sticks, pocket');
    expect(script).toContain('distance hbond_1,');
    expect(script).toContain('distance water_bridge_2,');
    expect(script).toContain('show surface, pocket_surf');
    expect(script).toContain('zoom ligand, 8');
    expect(script).not.toContain('—');

    const localScript = buildPyMOLScript({ structureId: 'my_model.cif', isLocalFile: true });
    expect(localScript).toContain('load "my_model.cif"');
  });
});

describe('BYO Boltz-2 endpoint validation and runner', () => {
  it('allows https and loopback http only', () => {
    expect(validateBoltzEndpoint('https://health.api.nvidia.com/v1/biology/mit/boltz2/predict').valid).toBe(true);
    expect(validateBoltzEndpoint('http://localhost:8000/predict').valid).toBe(true);
    expect(validateBoltzEndpoint('http://127.0.0.1:9000/predict').valid).toBe(true);

    expect(validateBoltzEndpoint('file:///etc/passwd').valid).toBe(false);
    expect(validateBoltzEndpoint('javascript:alert(1)').valid).toBe(false);
    expect(validateBoltzEndpoint('http://remote.example.com/predict').valid).toBe(false);
    expect(validateBoltzEndpoint('https://user:pass@example.com/predict').valid).toBe(false);
  });

  it('strictly blocks requests in strict offline mode', async () => {
    installStorage({ paretomol_strict_offline: 'true' });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      runBoltz2Endpoint(
        { url: 'http://localhost:8000/predict', format: 'auto' },
        { sequence: 'MKFL', ligandSmiles: 'CCO', ligandName: 'ethanol' },
      ),
    ).rejects.toThrow(/offline/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('parses NVIDIA NIM response format with metrics and PAE', async () => {
    installStorage({ paretomol_strict_offline: 'false' });
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        structures: [{ structure: 'data_model\n_atom_site.id\n', format: 'mmcif' }],
        confidence_scores: { ligand_iptm: 0.91, ptm: 0.87, complex_plddt: 0.89 },
        affinity_pred_value: -2.1,
        affinity_probability_binary: 0.94,
        pae: [
          [0.5, 4.2],
          [4.2, 0.5],
        ],
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const out = await runBoltz2Endpoint(
      { url: 'https://health.api.nvidia.com/v1/biology/mit/boltz2/predict', apiKey: 'nv-test', format: 'auto' },
      { sequence: 'MKFL', ligandSmiles: 'CCO', ligandName: 'ethanol', pocketResidues: [{ chain: 'A', resSeq: 793 }] },
    );
    expect(out.format).toBe('cif');
    expect(out.metrics.pIC50).toBe(8.1);
    expect(out.metrics.affinityProb).toBe(0.94);
    expect(out.metrics.ipTM).toBe(0.91);
    expect(out.metrics.pTM).toBe(0.87);
    expect(out.metrics.pLDDT).toBe(89);
    expect(out.pae?.maxPae).toBe(4.2);

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer nv-test');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(Array.isArray(body.polymers)).toBe(true);
  });
});
