import { describe, expect, it } from 'vitest';
import {
  buildMol3DElemMap,
  createRainbowColorFunc,
  MOL3D_METAL_COLOR,
  MOL3D_OVERLAY_CARBON,
  MOL3D_POCKET_CARBON,
  MOL3D_REF_CARBON,
  MOL3D_WATER_COLOR,
  plddtColor,
  pocketSurfaceElectrostaticColor,
  pocketSurfaceLipophilicityColor,
  proteinCartoonColor,
  proteinChainColor,
} from '../mol3dTheme';
import {
  auditPosePlausibility,
  computeAtomContributions,
  computeEmptySpace,
  detectApoPockets,
} from '../proteinAnalytics';
import { analyzePocket, type AtomRecord, type ParsedStructure } from '../proteinPocket';

function makeAtom(
  serial: number,
  name: string,
  resName: string,
  chain: string,
  resSeq: number,
  x: number,
  y: number,
  z: number,
  element: string,
  options?: { bFactor?: number; isHet?: boolean },
): AtomRecord {
  return {
    serial,
    name,
    resName,
    chain,
    resSeq,
    x,
    y,
    z,
    bFactor: options?.bFactor ?? 85,
    element,
    isHet: options?.isHet ?? false,
  };
}

function makeStructure(
  proteinAtoms: AtomRecord[],
  hetAtoms: AtomRecord[] = [],
  isConfidenceBFactor = false,
): ParsedStructure {
  return {
    format: 'pdb',
    raw: '',
    title: 'Synthetic test structure',
    proteinAtoms,
    hetAtoms,
    chains: [],
    ligands: [],
    meanPLDDT: isConfidenceBFactor ? 85 : null,
    isConfidenceBFactor,
  };
}

function buildHollowBoxAtoms(
  cx: number,
  cy: number,
  cz: number,
  halfExtent: number,
  resName: string,
  element: string,
  startSerial: number,
  startResSeq: number,
  options?: { openTop?: boolean; bFactor?: number },
): AtomRecord[] {
  const atoms: AtomRecord[] = [];
  let serial = startSerial;
  let resSeq = startResSeq;
  const step = 2.6;
  const coords: number[] = [];
  for (let v = -halfExtent; v <= halfExtent + 0.01; v += step) {
    coords.push(v);
  }
  for (const a of coords) {
    for (const b of coords) {
      const faces: Array<[number, number, number]> = [
        [cx - halfExtent, cy + a, cz + b],
        [cx + halfExtent, cy + a, cz + b],
        [cx + a, cy - halfExtent, cz + b],
        [cx + a, cy + halfExtent, cz + b],
        [cx + a, cy + b, cz - halfExtent],
      ];
      if (!options?.openTop) {
        faces.push([cx + a, cy + b, cz + halfExtent]);
      }
      for (const [x, y, z] of faces) {
        atoms.push(
          makeAtom(serial++, element === 'C' ? 'CB' : 'OD1', resName, 'A', resSeq++, x, y, z, element, {
            bFactor: options?.bFactor ?? 88,
          }),
        );
      }
    }
  }
  return atoms;
}

describe('mol3dTheme extensions', () => {
  it('preserves all existing theme exports', () => {
    expect(MOL3D_REF_CARBON).toBe('#5CB8AE');
    expect(MOL3D_OVERLAY_CARBON).toBe('#E5B96F');
    expect(MOL3D_POCKET_CARBON).toBe('#A8A29E');
    expect(MOL3D_WATER_COLOR).toBe('#4CC9F0');
    expect(MOL3D_METAL_COLOR).toBe('#4ADE80');
    expect(buildMol3DElemMap('#5CB8AE').C).toBe('#5CB8AE');
    expect(plddtColor({ b: 92 })).toBe('#0053D6');
    expect(proteinCartoonColor({ ss: 'h' })).toBe('#547D88');
  });

  it('colors pocket surfaces by lipophilicity', () => {
    expect(pocketSurfaceLipophilicityColor({ resn: 'ALA', elem: 'N', atom: 'N' })).toBe('#4CC9F0');
    expect(pocketSurfaceLipophilicityColor({ resn: 'ASP', elem: 'O', atom: 'OD1' })).toBe('#4CC9F0');
    expect(pocketSurfaceLipophilicityColor({ resn: 'ILE', elem: 'C', atom: 'CD1' })).toBe('#E5B96F');
    expect(pocketSurfaceLipophilicityColor({ resn: 'MET', elem: 'S', atom: 'SD' })).toBe('#E5B96F');
    expect(pocketSurfaceLipophilicityColor({ resn: 'TYR', elem: 'C', atom: 'CZ' })).toBe('#D4B584');
    expect(pocketSurfaceLipophilicityColor({ resn: 'CYS', elem: 'S', atom: 'SG' })).toBe('#D4B584');
    expect(pocketSurfaceLipophilicityColor({ resn: 'LYS', elem: 'C', atom: 'CD' })).toBe('#4A90D9');
    expect(pocketSurfaceLipophilicityColor({ resn: 'SER', elem: 'C', atom: 'CB' })).toBe('#A8B5B2');
  });

  it('colors pocket surfaces by qualitative electrostatics', () => {
    expect(pocketSurfaceElectrostaticColor({ resn: 'ASP', elem: 'O', atom: 'OD1' })).toBe('#E05252');
    expect(pocketSurfaceElectrostaticColor({ resn: 'GLU', elem: 'O', atom: 'OE2' })).toBe('#E05252');
    expect(pocketSurfaceElectrostaticColor({ resn: 'ALA', elem: 'O', atom: 'O' })).toBe('#E05252');
    expect(pocketSurfaceElectrostaticColor({ resn: 'ASP', elem: 'C', atom: 'CG' })).toBe('#C96D6D');
    expect(pocketSurfaceElectrostaticColor({ resn: 'LYS', elem: 'N', atom: 'NZ' })).toBe('#3066F6');
    expect(pocketSurfaceElectrostaticColor({ resn: 'ARG', elem: 'N', atom: 'NH1' })).toBe('#3066F6');
    expect(pocketSurfaceElectrostaticColor({ resn: 'ARG', elem: 'N', atom: 'NE' })).toBe('#3066F6');
    expect(pocketSurfaceElectrostaticColor({ resn: 'HIS', elem: 'N', atom: 'ND1' })).toBe('#3066F6');
    expect(pocketSurfaceElectrostaticColor({ resn: 'HIS', elem: 'N', atom: 'NE2' })).toBe('#3066F6');
    expect(pocketSurfaceElectrostaticColor({ resn: 'LYS', elem: 'C', atom: 'CE' })).toBe('#5E8AE6');
    expect(pocketSurfaceElectrostaticColor({ resn: 'LEU', elem: 'C', atom: 'CD1' })).toBe('#D4D2CE');
  });

  it('assigns deterministic chain colors and smooth rainbow colors', () => {
    const cA = proteinChainColor({ chain: 'A' });
    const cB = proteinChainColor({ chain: 'B' });
    expect(cA).toMatch(/^#[0-9a-f]{6}$/i);
    expect(cB).toMatch(/^#[0-9a-f]{6}$/i);
    expect(cA).not.toBe(cB);
    expect(proteinChainColor({ chain: 'I' })).toBe(cA);

    const rainbow = createRainbowColorFunc(1, 100);
    const start = rainbow({ resi: 1 });
    const mid = rainbow({ resi: 50 });
    const end = rainbow({ resi: 100 });
    expect(start).toMatch(/^#[0-9a-f]{6}$/i);
    expect(mid).toMatch(/^#[0-9a-f]{6}$/i);
    expect(end).toMatch(/^#[0-9a-f]{6}$/i);
    expect(start).not.toBe(end);
    expect(mid).not.toBe(start);
    expect(mid).not.toBe(end);
    expect(rainbow({ resi: -20 })).toBe(start);
    expect(rainbow({ resi: 999 })).toBe(end);
  });
});

describe('computeEmptySpace', () => {
  it('detects an enclosed hydrophobic grow cavity next to the ligand with exit vector', () => {
    const protein = buildHollowBoxAtoms(2.5, 0, 0, 7.5, 'LEU', 'C', 1, 10);
    const ligand = [
      makeAtom(900, 'C1', 'LIG', 'A', 999, -2.2, 0, 0, 'C', { isHet: true }),
      makeAtom(901, 'C2', 'LIG', 'A', 999, -0.8, 0, 0, 'C', { isHet: true }),
    ];
    const structure = makeStructure(protein, ligand);
    const t0 = performance.now();
    const cavities = computeEmptySpace(structure, ligand);
    const elapsed = performance.now() - t0;

    expect(elapsed).toBeLessThan(1500);
    expect(cavities.length).toBeGreaterThanOrEqual(1);
    expect(cavities.length).toBeLessThanOrEqual(4);

    const top = cavities[0];
    expect(top.id).toBe('cavity-1');
    expect(top.volumeA3).toBeGreaterThan(0);
    expect(top.voxelPoints.length).toBeGreaterThan(0);
    expect(top.voxelPoints.length).toBeLessThanOrEqual(14);
    expect(top.character).toBe('hydrophobic');
    expect(top.nearestLigandAtom.name).toBe('C2');
    expect(top.estimatedHeavyAtoms).toBe(Math.max(1, Math.round(top.volumeA3 / 18)));
    expect(top.nearbyResidues.length).toBeGreaterThan(0);
    expect(top.hint).not.toContain('—');
    expect(top.hint.toLowerCase()).toContain('c2');
  });

  it('returns empty array when ligand or protein is missing', () => {
    expect(computeEmptySpace(makeStructure([]), [])).toEqual([]);
    const lig = [makeAtom(1, 'C1', 'LIG', 'A', 1, 0, 0, 0, 'C', { isHet: true })];
    expect(computeEmptySpace(makeStructure([]), lig)).toEqual([]);
  });
});

describe('computeAtomContributions', () => {
  it('rewards H-bonds and penalizes buried unsatisfied polar atoms and clashes', () => {
    const protein: AtomRecord[] = [
      // H-bond donor near ligand N1 at (0,0,0) -> Met10 N at (0, 2.9, 0)
      makeAtom(1, 'N', 'MET', 'A', 10, 0, 2.9, 0, 'N'),
      // Hydrophobic carbon shell burying ligand O2 at (8, 0, 0) with >=5 atoms within 5.2 A, 0 polar
      makeAtom(2, 'CD1', 'LEU', 'A', 20, 11.4, 0, 0, 'C'),
      makeAtom(3, 'CD2', 'LEU', 'A', 21, 4.6, 0, 0, 'C'),
      makeAtom(4, 'CB', 'VAL', 'A', 22, 8.0, 3.5, 0, 'C'),
      makeAtom(5, 'CB', 'ILE', 'A', 23, 8.0, -3.5, 0, 'C'),
      makeAtom(6, 'CB', 'PHE', 'A', 24, 8.0, 0, 3.5, 'C'),
      makeAtom(7, 'CB', 'ALA', 'A', 25, 8.0, 0, -3.5, 'C'),
      // Steric clash with ligand C3 at (16, 0, 0)
      makeAtom(8, 'CB', 'VAL', 'A', 30, 17.5, 0, 0, 'C'),
    ];
    const ligand: AtomRecord[] = [
      makeAtom(101, 'N1', 'LIG', 'A', 999, 0, 0, 0, 'N', { isHet: true }),
      makeAtom(102, 'O2', 'LIG', 'A', 999, 8, 0, 0, 'O', { isHet: true }),
      makeAtom(103, 'C3', 'LIG', 'A', 999, 16, 0, 0, 'C', { isHet: true }),
    ];
    const structure = makeStructure(protein, ligand);
    const analysis = analyzePocket(structure, ligand);
    const summary = computeAtomContributions(structure, ligand, analysis);

    const n1 = summary.atoms.find((a) => a.atomName === 'N1');
    const o2 = summary.atoms.find((a) => a.atomName === 'O2');
    const c3 = summary.atoms.find((a) => a.atomName === 'C3');

    expect(n1).toBeDefined();
    expect(n1?.score).toBeGreaterThanOrEqual(1.8);
    expect(n1?.tone).toBe('favorable');
    expect(n1?.radius).toBeGreaterThanOrEqual(0.42);
    expect(n1?.radius).toBeLessThanOrEqual(0.95);

    expect(o2).toBeDefined();
    expect(o2?.score).toBeLessThanOrEqual(-1.9);
    expect(o2?.tone).toBe('penalty');
    expect(summary.unsatisfiedPolarCount).toBe(1);

    expect(c3).toBeDefined();
    expect(c3?.score).toBeLessThanOrEqual(-2.0);
    expect(c3?.tone).toBe('penalty');
    expect(summary.favorableCount).toBeGreaterThanOrEqual(1);
    expect(summary.penaltyCount).toBeGreaterThanOrEqual(2);
    expect(summary.atoms.every((a) => !a.reason.includes('—'))).toBe(true);
  });
});

describe('auditPosePlausibility', () => {
  function planarBenzene(cx: number, cy: number, cz: number, zBump = 0): AtomRecord[] {
    const r = 1.4;
    return [0, 1, 2, 3, 4, 5].map((i) => {
      const ang = (i * Math.PI) / 3;
      const z = cz + (i === 0 ? zBump : i === 3 ? -zBump : 0);
      return makeAtom(
        500 + i,
        `C${i + 1}`,
        'LIG',
        'A',
        999,
        cx + r * Math.cos(ang),
        cy + r * Math.sin(ang),
        z,
        'C',
        { isHet: true },
      );
    });
  }

  it('passes clean planar pose and calculates LE and LLE', () => {
    const ligand = planarBenzene(0, 0, 0);
    const protein: AtomRecord[] = [
      makeAtom(1, 'CB', 'LEU', 'A', 10, 0, 0, 3.6, 'C'),
      makeAtom(2, 'CB', 'VAL', 'A', 11, 0, 0, -3.6, 'C'),
      makeAtom(3, 'CD1', 'ILE', 'A', 12, 3.8, 0, 0, 'C'),
      makeAtom(4, 'CD1', 'LEU', 'A', 13, -3.8, 0, 0, 'C'),
      makeAtom(5, 'CB', 'PHE', 'A', 14, 0, 3.8, 0, 'C'),
      makeAtom(6, 'CB', 'ALA', 'A', 15, 0, -3.8, 0, 'C'),
    ];
    const structure = makeStructure(protein, ligand);
    const analysis = analyzePocket(structure, ligand);
    const summary = computeAtomContributions(structure, ligand, analysis);
    const audit = auditPosePlausibility(structure, ligand, analysis, summary, {
      pchembl: 7.5,
      logP: 2.0,
    });

    expect(audit.totalChecks).toBe(6);
    expect(audit.overallPass).toBe(true);
    expect(audit.le).toBeCloseTo((1.37 * 7.5) / 6, 2);
    expect(audit.lle).toBeCloseTo(5.5, 2);
    expect(audit.checks.find((c) => c.id === 'clashes')?.status).toBe('pass');
    expect(audit.checks.find((c) => c.id === 'geometry')?.status).toBe('pass');
    expect(audit.checks.find((c) => c.id === 'ring_planarity')?.status).toBe('pass');
    expect(audit.checks.find((c) => c.id === 'efficiency')?.status).toBe('pass');
    expect(audit.checks.every((c) => !c.detail.includes('—'))).toBe(true);
  });

  it('flags steric clashes, distorted internal bonds, and non-planar conjugated rings', () => {
    const ligand = [
      ...planarBenzene(0, 0, 0, 0.65),
      // Overlapping atom causing internal geometry failure (<1.15 A)
      makeAtom(510, 'C7', 'LIG', 'A', 999, 1.4, 0.5, 0.65, 'C', { isHet: true }),
    ];
    const protein: AtomRecord[] = [
      // Two protein-ligand clashes (<2.0 A)
      makeAtom(1, 'CB', 'VAL', 'A', 10, -1.4, 0, 0, 'C'),
      makeAtom(2, 'CB', 'LEU', 'A', 11, 0, 1.2, 0, 'C'),
    ];
    const structure = makeStructure(protein, ligand);
    const analysis = analyzePocket(structure, ligand);
    const summary = computeAtomContributions(structure, ligand, analysis);
    const audit = auditPosePlausibility(structure, ligand, analysis, summary);

    expect(audit.overallPass).toBe(false);
    expect(audit.le).toBeNull();
    expect(audit.lle).toBeNull();
    expect(audit.checks.find((c) => c.id === 'clashes')?.status).toBe('fail');
    expect(audit.checks.find((c) => c.id === 'geometry')?.status).toBe('fail');
    expect(audit.checks.find((c) => c.id === 'ring_planarity')?.status).toBe('fail');
    expect(audit.checks.every((c) => !c.detail.includes('—'))).toBe(true);
  });

  it('warns on 2 buried unsatisfied polar atoms and fails on 3', () => {
    const protein = buildHollowBoxAtoms(0, 0, 0, 4.2, 'LEU', 'C', 1, 1);
    const twoPolars = [
      makeAtom(900, 'O1', 'LIG', 'A', 99, -0.7, 0, 0, 'O', { isHet: true }),
      makeAtom(901, 'N1', 'LIG', 'A', 99, 0.7, 0, 0, 'N', { isHet: true }),
    ];
    const s2 = makeStructure(protein, twoPolars);
    const a2 = analyzePocket(s2, twoPolars);
    const c2 = computeAtomContributions(s2, twoPolars, a2);
    const audit2 = auditPosePlausibility(s2, twoPolars, a2, c2);
    expect(audit2.checks.find((c) => c.id === 'unsatisfied_polar')?.status).toBe('warn');

    const threePolars = [
      ...twoPolars,
      makeAtom(902, 'O2', 'LIG', 'A', 99, 0, 1.4, 0, 'O', { isHet: true }),
    ];
    const s3 = makeStructure(protein, threePolars);
    const a3 = analyzePocket(s3, threePolars);
    const c3 = computeAtomContributions(s3, threePolars, a3);
    const audit3 = auditPosePlausibility(s3, threePolars, a3, c3);
    expect(audit3.checks.find((c) => c.id === 'unsatisfied_polar')?.status).toBe('fail');
  });
});

describe('detectApoPockets', () => {
  it('ranks enclosed hydrophobic apo pocket higher than smaller polar cavity', () => {
    const hydrophobicPocket = buildHollowBoxAtoms(0, 0, 0, 7.0, 'PHE', 'C', 1, 10, {
      bFactor: 93,
    });
    const polarPocket = buildHollowBoxAtoms(26, 0, 0, 6.2, 'ASP', 'O', 2000, 500, {
      openTop: true,
      bFactor: 74,
    });
    const structure = makeStructure([...hydrophobicPocket, ...polarPocket], [], true);

    const t0 = performance.now();
    const pockets = detectApoPockets(structure);
    const elapsed = performance.now() - t0;

    expect(elapsed).toBeLessThan(1500);
    expect(pockets.length).toBeGreaterThanOrEqual(2);
    expect(pockets.length).toBeLessThanOrEqual(5);

    const top = pockets[0];
    expect(top.id).toBe('pocket-1');
    expect(top.label).toBe('Pocket 1');
    expect(top.volumeA3).toBeGreaterThanOrEqual(110);
    expect(top.enclosure).toBeGreaterThanOrEqual(0.5);
    expect(top.hydrophobicFraction).toBeGreaterThan(0.7);
    expect(top.druggabilityScore).toBeGreaterThan(pockets[1].druggabilityScore);
    expect(top.tier).toBe('Druggable');
    expect(top.meanPLDDT).not.toBeNull();
    expect(top.meanPLDDT).toBeGreaterThan(85);
    expect(top.residues.length).toBeGreaterThan(0);
    expect(top.residues.length).toBeLessThanOrEqual(18);
    expect(top.voxelPoints.length).toBeGreaterThan(0);
    expect(top.voxelPoints.length).toBeLessThanOrEqual(28);
  });

  it('returns empty array for empty structure', () => {
    expect(detectApoPockets(makeStructure([]))).toEqual([]);
  });

  it('downweights disordered low-pLDDT loop cavities below structured pockets and gates Druggable tier', () => {
    const structuredPocket = buildHollowBoxAtoms(0, 0, 0, 6.2, 'VAL', 'C', 1, 10, {
      bFactor: 88,
    });
    const disorderedLoop = buildHollowBoxAtoms(30, 0, 0, 7.2, 'PHE', 'C', 2000, 500, {
      bFactor: 30,
    });
    const structure = makeStructure([...structuredPocket, ...disorderedLoop], [], true);
    const pockets = detectApoPockets(structure);

    expect(pockets.length).toBeGreaterThanOrEqual(2);
    const top = pockets[0];
    const loop = pockets.find((p) => (p.meanPLDDT ?? 100) < 50);

    expect(top.meanPLDDT).toBeGreaterThan(80);
    expect(loop).toBeDefined();
    expect(top.druggabilityScore).toBeGreaterThan(loop!.druggabilityScore);
    expect(loop!.tier).not.toBe('Druggable');
    expect(loop!.tier).toBe('Difficult');
  });
});
