import { isStrictOfflineMode } from './privacy';

export interface AtomRecord {
  serial: number;
  name: string;
  resName: string;
  chain: string;
  resSeq: number;
  x: number;
  y: number;
  z: number;
  bFactor: number;
  element: string;
  isHet: boolean;
}

export interface ChainSequence {
  chain: string;
  sequence: string;
  residueCount: number;
  startResSeq: number;
  endResSeq: number;
}

export interface LigandGroup {
  id: string;
  resName: string;
  chain: string;
  resSeq: number;
  atoms: AtomRecord[];
  heavyAtomCount: number;
  centroid: [number, number, number];
}

export interface ParsedStructure {
  format: 'pdb' | 'cif';
  raw: string;
  title: string;
  proteinAtoms: AtomRecord[];
  hetAtoms: AtomRecord[];
  chains: ChainSequence[];
  ligands: LigandGroup[];
  meanPLDDT: number | null;
  isConfidenceBFactor: boolean;
}

export interface StructureMetadata {
  source: 'rcsb' | 'alphafold' | 'local';
  id: string;
  title: string;
  resolution?: number | null;
  method?: string | null;
  organism?: string | null;
}

export type InteractionType =
  | 'covalent'
  | 'hbond'
  | 'salt_bridge'
  | 'water_bridge'
  | 'halogen'
  | 'pi_stack'
  | 'cation_pi'
  | 'hydrophobic'
  | 'clash';

export interface PocketInteraction {
  id: string;
  type: InteractionType;
  chain: string;
  resName: string;
  resSeq: number;
  residueLabel: string;
  proteinAtom: string;
  ligandAtom: string;
  distance: number;
  pPos: [number, number, number];
  lPos: [number, number, number];
  bridgePos?: [number, number, number];
  detail: string;
}

export interface PocketResidue {
  chain: string;
  resName: string;
  resSeq: number;
  label: string;
  minDist: number;
  bFactor: number;
  centroid: [number, number, number];
  interactions: InteractionType[];
}

export interface PocketAnalysis {
  residues: PocketResidue[];
  interactions: PocketInteraction[];
  counts: Record<InteractionType, number>;
  centroid: [number, number, number];
  boxSize: [number, number, number];
  pocketPLDDT: number | null;
  polarFraction: number;
  bridgingWaters: AtomRecord[];
  activeMetals: AtomRecord[];
}

export interface ProjectedLabelInput {
  id: string;
  anchorX: number;
  anchorY: number;
  width: number;
  height: number;
  priority: number;
}

export interface PlacedLabel {
  id: string;
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
  width: number;
  height: number;
  displaced: boolean;
}

export interface OverlayAtom {
  name: string;
  element: string;
  x: number;
  y: number;
  z: number;
}

export interface ParsedSdfBlock {
  headerLines: string[];
  countsLine: string;
  atomLines: string[];
  restLines: string[];
  atoms: OverlayAtom[];
  atomCount: number;
  bondCount: number;
}

export interface OverlayResult {
  transformedSdf: string;
  alignedAtoms: OverlayAtom[];
  pocketAnalysis: PocketAnalysis;
  shapeOverlapPct: number;
  rotationDet: number;
}

export interface CofoldExportInput {
  name: string;
  proteinSequence: string;
  ligandSmiles: string;
  chainId?: string;
  ligandId?: string;
  seed?: number;
  pocketResidues?: number[];
}

export interface ParsedCofoldMetrics {
  sourceEngine: 'alphafold3' | 'boltz2' | 'boltz-api' | 'unknown';
  metrics: Record<string, number>;
  summary: string;
  matchedNameHint: string;
}

export interface FetchedStructure {
  structure: ParsedStructure;
  metadata: StructureMetadata;
}

const AA_THREE_TO_ONE: Record<string, string> = {
  ALA: 'A', ARG: 'R', ASN: 'N', ASP: 'D', CYS: 'C',
  GLN: 'Q', GLU: 'E', GLY: 'G', HIS: 'H', ILE: 'I',
  LEU: 'L', LYS: 'K', MET: 'M', PHE: 'F', PRO: 'P',
  SER: 'S', THR: 'T', TRP: 'W', TYR: 'Y', VAL: 'V',
  MSE: 'M', SEC: 'C',
};

const IGNORED_HET_NAMES = new Set([
  'HOH', 'WAT', 'DOD', 'TIP', 'H2O',
  'SO4', 'PO4', 'GOL', 'EDO', 'PEG', 'PGE', 'DMS', 'DMSO',
  'CL', 'NA', 'K', 'MG', 'ZN', 'CA', 'MN', 'FE', 'CU', 'NI', 'CO', 'BR', 'IOD',
  'ACT', 'ACY', 'FMT', 'CIT', 'MES', 'TRS', 'EPE', 'MPD', 'BME', 'IPA',
  'UNX', '1PE', 'PG4', 'PE4', 'PE5', 'PE8', 'BTB', 'HEP', 'NAG',
  'TAR', 'MLI', 'SUC', 'TRE', 'FUC', 'MAN', 'BMA', 'GLC', 'ACE', 'NME',
]);

const COVALENT_SIDECHAIN_ATOMS: Record<string, Set<string>> = {
  CYS: new Set(['SG']),
  SER: new Set(['OG']),
  THR: new Set(['OG1']),
  LYS: new Set(['NZ']),
};

const CATIONIC_SIDECHAIN_ATOMS: Record<string, Set<string>> = {
  LYS: new Set(['NZ']),
  ARG: new Set(['NH1', 'NH2', 'NE']),
  HIS: new Set(['ND1', 'NE2']),
};

const ANIONIC_SIDECHAIN_ATOMS: Record<string, Set<string>> = {
  ASP: new Set(['OD1', 'OD2']),
  GLU: new Set(['OE1', 'OE2']),
};

const AROMATIC_RES_ATOMS: Record<string, Set<string>> = {
  PHE: new Set(['CG', 'CD1', 'CD2', 'CE1', 'CE2', 'CZ']),
  TYR: new Set(['CG', 'CD1', 'CD2', 'CE1', 'CE2', 'CZ']),
  HIS: new Set(['CG', 'ND1', 'CD2', 'CE1', 'NE2']),
  TRP: new Set(['CG', 'CD1', 'CD2', 'NE1', 'CE2', 'CE3', 'CZ2', 'CZ3', 'CH2']),
};

const HYDROPHOBIC_RESIDUES = new Set([
  'ALA', 'VAL', 'LEU', 'ILE', 'MET', 'PHE', 'TRP', 'PRO', 'TYR',
]);

const BACKBONE_ATOMS = new Set(['N', 'CA', 'C', 'O', 'OXT']);
const POLAR_PROTEIN_ELEMENTS = new Set(['N', 'O', 'S']);
const POLAR_LIGAND_ELEMENTS = new Set(['N', 'O', 'F', 'S']);
const BRIDGE_POLAR_ELEMENTS = new Set(['N', 'O', 'S']);
const HALOGEN_ELEMENTS = new Set(['CL', 'BR', 'I']);
const HYDROPHOBIC_LIGAND_ELEMENTS = new Set(['C', 'CL', 'BR', 'I', 'F']);
const WATER_RES_NAMES = new Set(['HOH', 'WAT', 'DOD', 'H2O', 'TIP']);
const METAL_ELEMENTS = new Set(['ZN', 'MG', 'MN', 'FE', 'CA', 'CU', 'NI', 'CO']);

const ACCEPTOR_ONLY_SIDECHAIN_ATOMS: Record<string, Set<string>> = {
  ASP: new Set(['OD1', 'OD2']),
  GLU: new Set(['OE1', 'OE2']),
  ASN: new Set(['OD1']),
  GLN: new Set(['OE1']),
};

const HBOND_DONOR_SIDECHAIN_ATOMS: Record<string, Set<string>> = {
  SER: new Set(['OG']),
  THR: new Set(['OG1']),
  TYR: new Set(['OH']),
  LYS: new Set(['NZ']),
  ARG: new Set(['NE', 'NH1', 'NH2']),
  ASN: new Set(['ND2']),
  GLN: new Set(['NE2']),
  TRP: new Set(['NE1']),
  HIS: new Set(['ND1', 'NE2']),
};

function isProteinAcceptorOnly(p: AtomRecord): boolean {
  if (p.name === 'O') return true;
  return ACCEPTOR_ONLY_SIDECHAIN_ATOMS[p.resName]?.has(p.name) ?? false;
}

function isProteinHBondDonor(p: AtomRecord): boolean {
  if (p.name === 'N') return true;
  return HBOND_DONOR_SIDECHAIN_ATOMS[p.resName]?.has(p.name) ?? false;
}

function angleDegAtVertex(
  vertex: [number, number, number],
  a: [number, number, number],
  b: [number, number, number],
): number {
  const ux = a[0] - vertex[0];
  const uy = a[1] - vertex[1];
  const uz = a[2] - vertex[2];
  const vx = b[0] - vertex[0];
  const vy = b[1] - vertex[1];
  const vz = b[2] - vertex[2];
  const uLen = Math.sqrt(ux * ux + uy * uy + uz * uz);
  const vLen = Math.sqrt(vx * vx + vy * vy + vz * vz);
  if (uLen < 1e-6 || vLen < 1e-6) return 0;
  const cosTheta = Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / (uLen * vLen)));
  return (Math.acos(cosTheta) * 180) / Math.PI;
}

function lateralOffset(
  origin: [number, number, number],
  target: [number, number, number],
  normal: [number, number, number],
  dist: number,
): number {
  const vx = target[0] - origin[0];
  const vy = target[1] - origin[1];
  const vz = target[2] - origin[2];
  const proj = vx * normal[0] + vy * normal[1] + vz * normal[2];
  return Math.sqrt(Math.max(0, dist * dist - proj * proj));
}

const PDB_ID_RE = /^[A-Za-z0-9]{4}$/;
const UNIPROT_ID_RE = /^[A-Za-z0-9_-]{4,16}$/;

function distSq(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): number {
  const dx = ax - bx;
  const dy = ay - by;
  const dz = az - bz;
  return dx * dx + dy * dy + dz * dz;
}

function dist3(a: [number, number, number], b: [number, number, number]): number {
  return Math.sqrt(distSq(a[0], a[1], a[2], b[0], b[1], b[2]));
}

function meanPoint(points: Array<{ x: number; y: number; z: number }>): [number, number, number] {
  if (points.length === 0) return [0, 0, 0];
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
    sz += p.z;
  }
  const n = points.length;
  return [sx / n, sy / n, sz / n];
}

function normalizeElement(raw: string, atomName: string): string {
  const cleaned = raw.replace(/[^A-Za-z]/g, '').toUpperCase();
  if (cleaned) return cleaned;
  const guess = atomName.replace(/[^A-Za-z]/g, '').toUpperCase();
  if (guess.startsWith('CL') || guess.startsWith('BR') || guess.startsWith('FE') || guess.startsWith('MG') || guess.startsWith('ZN') || guess.startsWith('CA')) {
    return guess.slice(0, 2);
  }
  return guess.slice(0, 1) || 'C';
}

function tokenizeCifLine(line: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  const len = line.length;
  while (i < len) {
    while (i < len && (line[i] === ' ' || line[i] === '\t')) i++;
    if (i >= len) break;
    const ch = line[i];
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      i++;
      const start = i;
      while (i < len && line[i] !== quote) i++;
      tokens.push(line.slice(start, i));
      if (i < len) i++;
    } else {
      const start = i;
      while (i < len && line[i] !== ' ' && line[i] !== '\t') i++;
      tokens.push(line.slice(start, i));
    }
  }
  return tokens;
}

function cifValue(rec: Record<string, string>, keys: string[], fallback = ''): string {
  for (const k of keys) {
    const v = rec[k];
    if (v !== undefined && v !== '' && v !== '?' && v !== '.') return v;
  }
  return fallback;
}

function buildChains(proteinAtoms: AtomRecord[]): ChainSequence[] {
  const byChain = new Map<string, Map<number, string>>();
  for (const atom of proteinAtoms) {
    if (atom.name !== 'CA') continue;
    let resMap = byChain.get(atom.chain);
    if (!resMap) {
      resMap = new Map<number, string>();
      byChain.set(atom.chain, resMap);
    }
    if (!resMap.has(atom.resSeq)) {
      resMap.set(atom.resSeq, AA_THREE_TO_ONE[atom.resName] ?? 'X');
    }
  }
  const chains: ChainSequence[] = [];
  for (const [chain, resMap] of byChain.entries()) {
    const nums = Array.from(resMap.keys()).sort((a, b) => a - b);
    const seq = nums.map((n) => resMap.get(n) ?? 'X').join('');
    chains.push({
      chain,
      sequence: seq,
      residueCount: nums.length,
      startResSeq: nums[0] ?? 1,
      endResSeq: nums[nums.length - 1] ?? 1,
    });
  }
  return chains.sort((a, b) => a.chain.localeCompare(b.chain));
}

function detectLigands(hetAtoms: AtomRecord[]): LigandGroup[] {
  const groups = new Map<string, AtomRecord[]>();
  for (const atom of hetAtoms) {
    if (atom.element === 'H' || atom.element === 'D') continue;
    if (IGNORED_HET_NAMES.has(atom.resName)) continue;
    const key = `${atom.chain}:${atom.resName}:${atom.resSeq}`;
    const list = groups.get(key);
    if (list) list.push(atom);
    else groups.set(key, [atom]);
  }
  const ligands: LigandGroup[] = [];
  for (const [id, atoms] of groups.entries()) {
    if (atoms.length < 6) continue;
    const first = atoms[0];
    ligands.push({
      id,
      resName: first.resName,
      chain: first.chain,
      resSeq: first.resSeq,
      atoms,
      heavyAtomCount: atoms.length,
      centroid: meanPoint(atoms),
    });
  }
  return ligands.sort((a, b) => b.heavyAtomCount - a.heavyAtomCount);
}

function computeConfidenceStats(
  title: string,
  headerHintsConfidence: boolean,
  proteinAtoms: AtomRecord[],
): { meanPLDDT: number | null; isConfidenceBFactor: boolean } {
  const caAtoms = proteinAtoms.filter((a) => a.name === 'CA');
  if (caAtoms.length === 0) return { meanPLDDT: null, isConfidenceBFactor: false };
  let sum = 0;
  let allInRange = true;
  for (const a of caAtoms) {
    sum += a.bFactor;
    if (a.bFactor < 0 || a.bFactor > 100) allInRange = false;
  }
  const mean = sum / caAtoms.length;
  const titleLooksPredicted = /alphafold|boltz|chai|esmfold|af3|predicted model/i.test(title);
  const isConfidenceBFactor = allInRange && (headerHintsConfidence || titleLooksPredicted);
  return {
    meanPLDDT: isConfidenceBFactor ? Number(mean.toFixed(1)) : null,
    isConfidenceBFactor,
  };
}

function parsePdb(raw: string): ParsedStructure {
  const lines = raw.split(/\r?\n/);
  const proteinAtoms: AtomRecord[] = [];
  const hetAtoms: AtomRecord[] = [];
  const titleParts: string[] = [];
  let headerHintsConfidence = false;

  for (const line of lines) {
    if (line.startsWith('TITLE ')) {
      titleParts.push(line.slice(10).trim());
      continue;
    }
    if (line.startsWith('HEADER') || line.startsWith('REMARK') || line.startsWith('COMPND')) {
      if (/alphafold|boltz|chai|af3|plddt/i.test(line)) headerHintsConfidence = true;
      continue;
    }
    const isAtom = line.startsWith('ATOM  ');
    const isHet = line.startsWith('HETATM');
    if (!isAtom && !isHet) continue;

    const altLoc = line.length > 16 ? line[16] : ' ';
    if (altLoc !== ' ' && altLoc !== 'A') continue;

    const serial = parseInt(line.slice(6, 11).trim(), 10) || 0;
    const name = line.slice(12, 16).trim().toUpperCase();
    const resName = line.slice(17, 20).trim().toUpperCase();
    const chain = (line[21] ?? 'A').trim() || 'A';
    const resSeq = parseInt(line.slice(22, 26).trim(), 10) || 0;
    const x = parseFloat(line.slice(30, 38).trim());
    const y = parseFloat(line.slice(38, 46).trim());
    const z = parseFloat(line.slice(46, 54).trim());
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    const bFactor = parseFloat(line.slice(60, 66).trim()) || 0;
    const rawElem = line.length >= 78 ? line.slice(76, 78).trim() : '';
    const element = normalizeElement(rawElem, name);
    if (element === 'H' || element === 'D') continue;

    const atom: AtomRecord = {
      serial, name, resName, chain, resSeq, x, y, z, bFactor, element, isHet,
    };
    if (isHet || !AA_THREE_TO_ONE[resName]) hetAtoms.push(atom);
    else proteinAtoms.push(atom);
  }

  const title = titleParts.join(' ').replace(/\s+/g, ' ').trim() || 'Loaded PDB structure';
  const chains = buildChains(proteinAtoms);
  const ligands = detectLigands(hetAtoms);
  const { meanPLDDT, isConfidenceBFactor } = computeConfidenceStats(title, headerHintsConfidence, proteinAtoms);

  return {
    format: 'pdb',
    raw,
    title,
    proteinAtoms,
    hetAtoms,
    chains,
    ligands,
    meanPLDDT,
    isConfidenceBFactor,
  };
}

function parseCif(raw: string): ParsedStructure {
  const lines = raw.split(/\r?\n/);
  const proteinAtoms: AtomRecord[] = [];
  const hetAtoms: AtomRecord[] = [];
  let inAtomSite = false;
  let columns: string[] = [];
  let title = '';
  let headerHintsConfidence = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    if (line.startsWith('_struct.title')) {
      const rest = line.slice('_struct.title'.length).trim().replace(/^['"]|['"]$/g, '');
      if (rest && rest !== ';') title = rest;
      continue;
    }
    if (!inAtomSite && /alphafold|boltz|chai|af3|plddt/i.test(line) && (line.startsWith('_') || line.startsWith('data_'))) {
      headerHintsConfidence = true;
    }
    if (line.startsWith('loop_')) {
      inAtomSite = false;
      columns = [];
      continue;
    }
    if (line.startsWith('_atom_site.')) {
      inAtomSite = true;
      columns.push(line.slice('_atom_site.'.length).trim());
      continue;
    }
    if (!inAtomSite) continue;
    if (line.startsWith('_') || line.startsWith('loop_')) {
      inAtomSite = false;
      columns = [];
      continue;
    }

    const parts = tokenizeCifLine(line);
    if (parts.length < columns.length) continue;
    const rec: Record<string, string> = {};
    for (let i = 0; i < columns.length; i++) rec[columns[i]] = parts[i];

    const altLoc = cifValue(rec, ['label_alt_id'], '.');
    if (altLoc !== '.' && altLoc !== '?' && altLoc !== 'A') continue;

    const group = cifValue(rec, ['group_PDB'], 'ATOM').toUpperCase();
    const isHet = group === 'HETATM';
    const serial = parseInt(cifValue(rec, ['id'], '0'), 10) || 0;
    const name = cifValue(rec, ['label_atom_id', 'auth_atom_id'], 'C').toUpperCase();
    const resName = cifValue(rec, ['auth_comp_id', 'label_comp_id'], 'UNK').toUpperCase();
    const chain = cifValue(rec, ['auth_asym_id', 'label_asym_id'], 'A');
    const resSeq = parseInt(cifValue(rec, ['auth_seq_id', 'label_seq_id'], '0'), 10) || 0;
    const x = parseFloat(cifValue(rec, ['Cartn_x'], 'NaN'));
    const y = parseFloat(cifValue(rec, ['Cartn_y'], 'NaN'));
    const z = parseFloat(cifValue(rec, ['Cartn_z'], 'NaN'));
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    const bFactor = parseFloat(cifValue(rec, ['B_iso_or_equiv'], '0')) || 0;
    const element = normalizeElement(cifValue(rec, ['type_symbol'], ''), name);
    if (element === 'H' || element === 'D') continue;

    const atom: AtomRecord = {
      serial, name, resName, chain, resSeq, x, y, z, bFactor, element, isHet,
    };
    if (isHet || !AA_THREE_TO_ONE[resName]) hetAtoms.push(atom);
    else proteinAtoms.push(atom);
  }

  const finalTitle = title || 'Loaded mmCIF structure';
  const chains = buildChains(proteinAtoms);
  const ligands = detectLigands(hetAtoms);
  const { meanPLDDT, isConfidenceBFactor } = computeConfidenceStats(finalTitle, headerHintsConfidence, proteinAtoms);

  return {
    format: 'cif',
    raw,
    title: finalTitle,
    proteinAtoms,
    hetAtoms,
    chains,
    ligands,
    meanPLDDT,
    isConfidenceBFactor,
  };
}

export function parseStructure(raw: string, formatHint?: 'pdb' | 'cif'): ParsedStructure {
  const isCif = formatHint === 'cif' || (!formatHint && (raw.includes('_atom_site.') || /^data_/m.test(raw.slice(0, 600))));
  return isCif ? parseCif(raw) : parsePdb(raw);
}

interface RingPlane {
  centroid: [number, number, number];
  normal: [number, number, number];
  label: string;
}

function fitPlaneNormal(pts: Array<[number, number, number]>, centroid: [number, number, number]): [number, number, number] | null {
  if (pts.length < 3) return null;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const ax = a[0] - centroid[0];
    const ay = a[1] - centroid[1];
    const az = a[2] - centroid[2];
    const bx = b[0] - centroid[0];
    const by = b[1] - centroid[1];
    const bz = b[2] - centroid[2];
    nx += ay * bz - az * by;
    ny += az * bx - ax * bz;
    nz += ax * by - ay * bx;
  }
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (len < 1e-6) return null;
  return [nx / len, ny / len, nz / len];
}

function detectLigandRings(ligandAtoms: OverlayAtom[]): RingPlane[] {
  const heavy = ligandAtoms.filter((a) => a.element !== 'H' && a.element !== 'D');
  const n = heavy.length;
  if (n < 5 || n > 160) return [];
  const adj: number[][] = Array.from({ length: n }, () => []);
  const bondMaxSq = 1.72 * 1.72;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (distSq(heavy[i].x, heavy[i].y, heavy[i].z, heavy[j].x, heavy[j].y, heavy[j].z) <= bondMaxSq) {
        adj[i].push(j);
        adj[j].push(i);
      }
    }
  }

  const seen = new Set<string>();
  const rings: RingPlane[] = [];

  for (let start = 0; start < n; start++) {
    const stack: number[] = [start];
    const dfs = (curr: number, depth: number) => {
      for (const next of adj[curr]) {
        if (next === start && depth >= 5 && depth <= 6) {
          const sorted = [...stack].sort((a, b) => a - b);
          const key = sorted.join(',');
          if (!seen.has(key)) {
            seen.add(key);
            const pts: Array<[number, number, number]> = stack.map((idx) => [heavy[idx].x, heavy[idx].y, heavy[idx].z]);
            const centroid = meanPoint(stack.map((idx) => heavy[idx]));
            const normal = fitPlaneNormal(pts, centroid);
            if (normal) {
              rings.push({ centroid, normal, label: `${depth}-ring` });
            }
          }
          continue;
        }
        if (next <= start || depth >= 6 || stack.includes(next)) continue;
        stack.push(next);
        dfs(next, depth + 1);
        stack.pop();
      }
    };
    dfs(start, 1);
  }
  return rings;
}

function emptyCounts(): Record<InteractionType, number> {
  return {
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
}

export function analyzePocket(
  structure: ParsedStructure,
  ligandAtoms: OverlayAtom[],
  pocketCutoff = 4.5,
  options?: { allowCovalent?: boolean },
): PocketAnalysis {
  const heavyLigand = ligandAtoms.filter((a) => a.element !== 'H' && a.element !== 'D');
  if (heavyLigand.length === 0) {
    return {
      residues: [],
      interactions: [],
      counts: emptyCounts(),
      centroid: [0, 0, 0],
      boxSize: [16, 16, 16],
      pocketPLDDT: null,
      polarFraction: 0,
      bridgingWaters: [],
      activeMetals: [],
    };
  }

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const l of heavyLigand) {
    if (l.x < minX) minX = l.x;
    if (l.y < minY) minY = l.y;
    if (l.z < minZ) minZ = l.z;
    if (l.x > maxX) maxX = l.x;
    if (l.y > maxY) maxY = l.y;
    if (l.z > maxZ) maxZ = l.z;
  }

  const centroid = meanPoint(heavyLigand);
  const pad = 6.0;
  const boxSize: [number, number, number] = [
    Number(Math.max(16, maxX - minX + pad * 2).toFixed(1)),
    Number(Math.max(16, maxY - minY + pad * 2).toFixed(1)),
    Number(Math.max(16, maxZ - minZ + pad * 2).toFixed(1)),
  ];

  // Build ligand covalent neighbor stats (<= 1.65 Å) and bonded carbons for halogens (<= 2.2 Å).
  const ligAcceptorOnly: boolean[] = new Array<boolean>(heavyLigand.length).fill(false);
  const ligBondedCarbon: Array<OverlayAtom | null> = new Array<OverlayAtom | null>(heavyLigand.length).fill(null);
  const ligBondedCarbonDist: number[] = new Array<number>(heavyLigand.length).fill(Infinity);
  const ligNeighborCount: number[] = new Array<number>(heavyLigand.length).fill(0);
  const ligMinNeighborDist: number[] = new Array<number>(heavyLigand.length).fill(Infinity);

  for (let i = 0; i < heavyLigand.length; i++) {
    const a = heavyLigand[i];
    for (let j = i + 1; j < heavyLigand.length; j++) {
      const b = heavyLigand[j];
      const d = Math.sqrt(distSq(a.x, a.y, a.z, b.x, b.y, b.z));
      if (d <= 1.65) {
        ligNeighborCount[i]++;
        ligNeighborCount[j]++;
        if (d < ligMinNeighborDist[i]) ligMinNeighborDist[i] = d;
        if (d < ligMinNeighborDist[j]) ligMinNeighborDist[j] = d;
      }
      if (d <= 2.2) {
        if (HALOGEN_ELEMENTS.has(a.element) && b.element === 'C' && d < ligBondedCarbonDist[i]) {
          ligBondedCarbon[i] = b;
          ligBondedCarbonDist[i] = d;
        }
        if (HALOGEN_ELEMENTS.has(b.element) && a.element === 'C' && d < ligBondedCarbonDist[j]) {
          ligBondedCarbon[j] = a;
          ligBondedCarbonDist[j] = d;
        }
      }
    }
    if (a.element === 'O') {
      ligAcceptorOnly[i] = ligNeighborCount[i] >= 2 || (ligNeighborCount[i] === 1 && ligMinNeighborDist[i] < 1.29);
    }
  }

  const expand = Math.max(pocketCutoff, 5.8);
  const nearAtoms = structure.proteinAtoms.filter(
    (p) =>
      p.x >= minX - expand && p.x <= maxX + expand &&
      p.y >= minY - expand && p.y <= maxY + expand &&
      p.z >= minZ - expand && p.z <= maxZ + expand,
  );

  const residueMap = new Map<string, { atoms: AtomRecord[]; minDist: number; interactions: Set<InteractionType> }>();
  const ensureRes = (p: AtomRecord) => {
    const key = `${p.chain}:${p.resName}${p.resSeq}`;
    let entry = residueMap.get(key);
    if (!entry) {
      entry = { atoms: [], minDist: Infinity, interactions: new Set<InteractionType>() };
      residueMap.set(key, entry);
    }
    return entry;
  };

  const interactions: PocketInteraction[] = [];
  const bestCovalent = new Map<string, PocketInteraction>();
  const bestHydrophobic = new Map<string, PocketInteraction>();
  const seenPairKey = new Set<string>();
  const pocketAtomByRes = new Map<string, AtomRecord[]>();

  for (const p of nearAtoms) {
    const rKey = `${p.chain}:${p.resName}${p.resSeq}`;
    const list = pocketAtomByRes.get(rKey);
    if (list) list.push(p);
    else pocketAtomByRes.set(rKey, [p]);

    let minD = Infinity;
    for (let li = 0; li < heavyLigand.length; li++) {
      const l = heavyLigand[li];
      const d = Math.sqrt(distSq(p.x, p.y, p.z, l.x, l.y, l.z));
      if (d < minD) minD = d;

      const label = `${p.resName}${p.resSeq}`;
      const pPos: [number, number, number] = [p.x, p.y, p.z];
      const lPos: [number, number, number] = [l.x, l.y, l.z];

      const isCovalentAtom = COVALENT_SIDECHAIN_ATOMS[p.resName]?.has(p.name) ?? false;
      const isElectrophile =
        l.element === 'C' || l.element === 'B' || l.element === 'P' || l.element === 'S';
      if (options?.allowCovalent !== false && isCovalentAtom && isElectrophile && d >= 1.25 && d < 2.05) {
        const covKey = `${rKey}:${p.name}`;
        const prevCov = bestCovalent.get(covKey);
        if (!prevCov || d < prevCov.distance) {
          bestCovalent.set(covKey, {
            id: `cov:${covKey}`,
            type: 'covalent',
            chain: p.chain,
            resName: p.resName,
            resSeq: p.resSeq,
            residueLabel: label,
            proteinAtom: p.name,
            ligandAtom: l.name,
            distance: Number(d.toFixed(2)),
            pPos,
            lPos,
            detail: 'Covalent bond',
          });
        }
        continue;
      }

      if (d < 2.0) {
        const key = `clash:${rKey}:${p.name}:${l.name}`;
        if (!seenPairKey.has(key)) {
          seenPairKey.add(key);
          interactions.push({
            id: key,
            type: 'clash',
            chain: p.chain,
            resName: p.resName,
            resSeq: p.resSeq,
            residueLabel: label,
            proteinAtom: p.name,
            ligandAtom: l.name,
            distance: Number(d.toFixed(2)),
            pPos,
            lPos,
            detail: 'Steric clash',
          });
          ensureRes(p).interactions.add('clash');
        }
        continue;
      }

      const isCat = CATIONIC_SIDECHAIN_ATOMS[p.resName]?.has(p.name) ?? false;
      const isAn = ANIONIC_SIDECHAIN_ATOMS[p.resName]?.has(p.name) ?? false;
      const isSaltBridge = (isCat && l.element === 'O' && d <= 4.0) || (isAn && l.element === 'N' && d <= 4.0);
      if (isSaltBridge) {
        const key = `salt:${rKey}:${p.name}:${l.name}`;
        if (!seenPairKey.has(key)) {
          seenPairKey.add(key);
          interactions.push({
            id: key,
            type: 'salt_bridge',
            chain: p.chain,
            resName: p.resName,
            resSeq: p.resSeq,
            residueLabel: label,
            proteinAtom: p.name,
            ligandAtom: l.name,
            distance: Number(d.toFixed(2)),
            pPos,
            lPos,
            detail: isCat ? 'Cationic' : 'Anionic',
          });
          ensureRes(p).interactions.add('salt_bridge');
        }
      }

      if (
        !isSaltBridge &&
        d >= 2.3 &&
        d <= 3.5 &&
        POLAR_PROTEIN_ELEMENTS.has(p.element) &&
        POLAR_LIGAND_ELEMENTS.has(l.element)
      ) {
        const bothAcceptorOnly = isProteinAcceptorOnly(p) && ligAcceptorOnly[li];
        const invalidFluorine = l.element === 'F' && !isProteinHBondDonor(p);
        if (!bothAcceptorOnly && !invalidFluorine) {
          const key = `hb:${rKey}:${p.name}:${l.name}`;
          if (!seenPairKey.has(key)) {
            seenPairKey.add(key);
            const isBackbone = p.name === 'N' || p.name === 'O';
            interactions.push({
              id: key,
              type: 'hbond',
              chain: p.chain,
              resName: p.resName,
              resSeq: p.resSeq,
              residueLabel: label,
              proteinAtom: p.name,
              ligandAtom: l.name,
              distance: Number(d.toFixed(2)),
              pPos,
              lPos,
              detail: isBackbone ? 'Backbone' : 'Sidechain',
            });
            ensureRes(p).interactions.add('hbond');
          }
        }
      }

      if (d <= 4.0 && HALOGEN_ELEMENTS.has(l.element) && POLAR_PROTEIN_ELEMENTS.has(p.element)) {
        const bondedC = ligBondedCarbon[li];
        const sigmaHoleOk =
          !bondedC || angleDegAtVertex(lPos, [bondedC.x, bondedC.y, bondedC.z], pPos) >= 130;
        if (sigmaHoleOk) {
          const key = `hal:${rKey}:${p.name}:${l.name}`;
          if (!seenPairKey.has(key)) {
            seenPairKey.add(key);
            interactions.push({
              id: key,
              type: 'halogen',
              chain: p.chain,
              resName: p.resName,
              resSeq: p.resSeq,
              residueLabel: label,
              proteinAtom: p.name,
              ligandAtom: l.name,
              distance: Number(d.toFixed(2)),
              pPos,
              lPos,
              detail: `${l.element} bond`,
            });
            ensureRes(p).interactions.add('halogen');
          }
        }
      }

      if (
        d <= 4.0 &&
        HYDROPHOBIC_RESIDUES.has(p.resName) &&
        !BACKBONE_ATOMS.has(p.name) &&
        p.element === 'C' &&
        HYDROPHOBIC_LIGAND_ELEMENTS.has(l.element)
      ) {
        const prev = bestHydrophobic.get(rKey);
        if (!prev || d < prev.distance) {
          bestHydrophobic.set(rKey, {
            id: `hyd:${rKey}`,
            type: 'hydrophobic',
            chain: p.chain,
            resName: p.resName,
            resSeq: p.resSeq,
            residueLabel: label,
            proteinAtom: p.name,
            ligandAtom: l.name,
            distance: Number(d.toFixed(2)),
            pPos,
            lPos,
            detail: 'Apolar',
          });
        }
      }
    }

    if (minD <= pocketCutoff) {
      const entry = ensureRes(p);
      entry.atoms.push(p);
      if (minD < entry.minDist) entry.minDist = minD;
    }
  }

  if (bestCovalent.size > 0) {
    const covAtomKeys = new Set(bestCovalent.keys());
    const covResKeys = new Set<string>();
    for (let i = interactions.length - 1; i >= 0; i--) {
      const ix = interactions[i];
      if (ix.type !== 'clash') continue;
      const rKey = `${ix.chain}:${ix.resName}${ix.resSeq}`;
      if (covAtomKeys.has(`${rKey}:${ix.proteinAtom}`)) {
        interactions.splice(i, 1);
        covResKeys.add(rKey);
      }
    }
    for (const rKey of covResKeys) {
      const stillClashes = interactions.some(
        (ix) => ix.type === 'clash' && `${ix.chain}:${ix.resName}${ix.resSeq}` === rKey,
      );
      if (!stillClashes) residueMap.get(rKey)?.interactions.delete('clash');
    }
  }

  for (const [covKey, c] of bestCovalent.entries()) {
    interactions.push(c);
    const rKey = covKey.slice(0, covKey.lastIndexOf(':'));
    const entry = residueMap.get(rKey);
    if (entry) entry.interactions.add('covalent');
  }

  for (const [rKey, h] of bestHydrophobic.entries()) {
    interactions.push(h);
    const entry = residueMap.get(rKey);
    if (entry) entry.interactions.add('hydrophobic');
  }

  const ligandRings = detectLigandRings(heavyLigand);
  if (ligandRings.length > 0) {
    const bestCationPi = new Map<string, PocketInteraction>();
    for (const [rKey, atoms] of pocketAtomByRes.entries()) {
      const first = atoms[0];
      const ringSet = AROMATIC_RES_ATOMS[first.resName];
      if (ringSet) {
        const ringAtoms = atoms.filter((a) => ringSet.has(a.name));
        if (ringAtoms.length >= 5) {
          const pCentroid = meanPoint(ringAtoms);
          const pNormal = fitPlaneNormal(
            ringAtoms.map((a) => [a.x, a.y, a.z]),
            pCentroid,
          );
          if (pNormal) {
            for (const lRing of ligandRings) {
              const d = dist3(pCentroid, lRing.centroid);
              if (d > 5.5) continue;
              if (lateralOffset(pCentroid, lRing.centroid, pNormal, d) > 2.2) continue;
              const dot = Math.abs(
                pNormal[0] * lRing.normal[0] + pNormal[1] * lRing.normal[1] + pNormal[2] * lRing.normal[2],
              );
              const angleDeg = (Math.acos(Math.min(1, dot)) * 180) / Math.PI;
              const geometry = angleDeg < 35 ? 'Parallel' : angleDeg > 55 ? 'T-shaped' : 'Tilted';
              interactions.push({
                id: `pi:${rKey}:${lRing.label}`,
                type: 'pi_stack',
                chain: first.chain,
                resName: first.resName,
                resSeq: first.resSeq,
                residueLabel: `${first.resName}${first.resSeq}`,
                proteinAtom: 'ring',
                ligandAtom: lRing.label,
                distance: Number(d.toFixed(2)),
                pPos: pCentroid,
                lPos: lRing.centroid,
                detail: geometry,
              });
              ensureRes(first).interactions.add('pi_stack');
              break;
            }
          }
        }
      }

      const catSet = CATIONIC_SIDECHAIN_ATOMS[first.resName];
      if (catSet) {
        for (const p of atoms) {
          if (!catSet.has(p.name)) continue;
          const pPos: [number, number, number] = [p.x, p.y, p.z];
          for (const lRing of ligandRings) {
            const d = dist3(pPos, lRing.centroid);
            if (d > 5.5) continue;
            if (lateralOffset(lRing.centroid, pPos, lRing.normal, d) > 2.2) continue;
            const prev = bestCationPi.get(rKey);
            if (!prev || d < prev.distance) {
              bestCationPi.set(rKey, {
                id: `catpi:${rKey}`,
                type: 'cation_pi',
                chain: p.chain,
                resName: p.resName,
                resSeq: p.resSeq,
                residueLabel: `${p.resName}${p.resSeq}`,
                proteinAtom: p.name,
                ligandAtom: lRing.label,
                distance: Number(d.toFixed(2)),
                pPos,
                lPos: lRing.centroid,
                detail: 'Cation-pi',
              });
            }
          }
        }
      }
    }

    for (const [rKey, cp] of bestCationPi.entries()) {
      interactions.push(cp);
      const entry = residueMap.get(rKey);
      if (entry) entry.interactions.add('cation_pi');
    }
  }

  // Water bridge detection (HOH/WAT/DOD/H2O/TIP O within 3.5 Å of both polar ligand & polar protein).
  const polarLigand = heavyLigand.filter((l) => BRIDGE_POLAR_ELEMENTS.has(l.element));
  const bestWaterBridge = new Map<string, { ix: PocketInteraction; water: AtomRecord }>();
  const bridgingWaterMap = new Map<string, AtomRecord>();
  const waterExpand = 3.55;
  const candidateWaters = polarLigand.length > 0
    ? structure.hetAtoms.filter(
      (h) =>
        WATER_RES_NAMES.has(h.resName) &&
        h.element === 'O' &&
        h.x >= minX - waterExpand && h.x <= maxX + waterExpand &&
        h.y >= minY - waterExpand && h.y <= maxY + waterExpand &&
        h.z >= minZ - waterExpand && h.z <= maxZ + waterExpand,
    )
    : [];

  if (candidateWaters.length > 0) {
    const protExpand = Math.max(pocketCutoff, 7.1);
    const polarProteinNear = structure.proteinAtoms.filter(
      (p) =>
        BRIDGE_POLAR_ELEMENTS.has(p.element) &&
        p.x >= minX - protExpand && p.x <= maxX + protExpand &&
        p.y >= minY - protExpand && p.y <= maxY + protExpand &&
        p.z >= minZ - protExpand && p.z <= maxZ + protExpand,
    );

    for (const w of candidateWaters) {
      let bestLig: OverlayAtom | null = null;
      let dWL = Infinity;
      for (const l of polarLigand) {
        const d = Math.sqrt(distSq(w.x, w.y, w.z, l.x, l.y, l.z));
        if (d <= 3.5 && d < dWL) {
          dWL = d;
          bestLig = l;
        }
      }
      if (!bestLig) continue;

      const wPos: [number, number, number] = [w.x, w.y, w.z];
      const lPos: [number, number, number] = [bestLig.x, bestLig.y, bestLig.z];
      for (const p of polarProteinNear) {
        const dPW = Math.sqrt(distSq(p.x, p.y, p.z, w.x, w.y, w.z));
        if (dPW > 3.5) continue;
        const rKey = `${p.chain}:${p.resName}${p.resSeq}`;
        const scoreDist = Number(Math.max(dPW, dWL).toFixed(2));
        const prev = bestWaterBridge.get(rKey);
        if (!prev || scoreDist < prev.ix.distance) {
          bestWaterBridge.set(rKey, {
            ix: {
              id: `wb:${rKey}`,
              type: 'water_bridge',
              chain: p.chain,
              resName: p.resName,
              resSeq: p.resSeq,
              residueLabel: `${p.resName}${p.resSeq}`,
              proteinAtom: p.name,
              ligandAtom: bestLig.name,
              distance: scoreDist,
              pPos: [p.x, p.y, p.z],
              lPos,
              bridgePos: wPos,
              detail: 'H2O bridge',
            },
            water: w,
          });
        }
      }
    }

    for (const [rKey, { ix, water }] of bestWaterBridge.entries()) {
      interactions.push(ix);
      const entry = residueMap.get(rKey);
      if (entry) entry.interactions.add('water_bridge');
      const wKey = `${water.chain}:${water.resName}:${water.resSeq}:${water.serial}`;
      bridgingWaterMap.set(wKey, water);
    }
  }
  const bridgingWaters = Array.from(bridgingWaterMap.values());

  // Active-site metal ions within 5.0 Å of any heavy ligand atom.
  const activeMetals: AtomRecord[] = [];
  for (const h of structure.hetAtoms) {
    if (!METAL_ELEMENTS.has(h.element)) continue;
    const isNear = heavyLigand.some((l) => distSq(h.x, h.y, h.z, l.x, l.y, l.z) <= 25.0);
    if (isNear) activeMetals.push(h);
  }

  const counts = emptyCounts();
  for (const ix of interactions) counts[ix.type]++;

  const typeOrder: Record<InteractionType, number> = {
    covalent: 0,
    clash: 1,
    salt_bridge: 2,
    hbond: 3,
    water_bridge: 4,
    halogen: 5,
    pi_stack: 6,
    cation_pi: 7,
    hydrophobic: 8,
  };
  interactions.sort((a, b) => typeOrder[a.type] - typeOrder[b.type] || a.distance - b.distance);

  const residues: PocketResidue[] = [];
  let plddtSum = 0;
  let plddtCount = 0;
  for (const entry of residueMap.values()) {
    if (entry.atoms.length === 0) continue;
    const first = entry.atoms[0];
    const bMean = entry.atoms.reduce((acc, a) => acc + a.bFactor, 0) / entry.atoms.length;
    plddtSum += bMean;
    plddtCount++;
    residues.push({
      chain: first.chain,
      resName: first.resName,
      resSeq: first.resSeq,
      label: `${first.resName}${first.resSeq}`,
      minDist: Number(entry.minDist.toFixed(2)),
      bFactor: Number(bMean.toFixed(1)),
      centroid: meanPoint(entry.atoms),
      interactions: Array.from(entry.interactions).sort((a, b) => typeOrder[a] - typeOrder[b]),
    });
  }
  residues.sort((a, b) => a.minDist - b.minDist);

  const polarCount = counts.hbond + counts.salt_bridge + counts.water_bridge + counts.halogen;
  const totalContacts = polarCount + counts.hydrophobic + counts.pi_stack + counts.cation_pi;
  const polarFraction = totalContacts > 0 ? Number((polarCount / totalContacts).toFixed(2)) : 0;

  return {
    residues,
    interactions,
    counts,
    centroid,
    boxSize,
    pocketPLDDT: structure.isConfidenceBFactor && plddtCount > 0 ? Number((plddtSum / plddtCount).toFixed(1)) : null,
    polarFraction,
    bridgingWaters,
    activeMetals,
  };
}

// ─── Screen-Space Label Collision Avoidance (Pure, Deterministic) ──────────

function clampCenter(val: number, half: number, limit: number, pad: number): number {
  const lo = pad + half;
  const hi = limit - pad - half;
  if (lo > hi) return limit / 2;
  return Math.min(hi, Math.max(lo, val));
}

export function layoutProjectedLabels(
  inputs: ProjectedLabelInput[],
  bounds: { width: number; height: number; pad?: number; centerX?: number; centerY?: number },
): PlacedLabel[] {
  if (inputs.length === 0) return [];
  const pad = bounds.pad ?? 8;
  const cx = bounds.centerX ?? bounds.width / 2;
  const cy = bounds.centerY ?? bounds.height / 2;
  const gap = 6;
  const radialPush = 18;
  const spring = 0.08;
  const iterations = 12;

  interface WorkingLabel {
    origIdx: number;
    id: string;
    anchorX: number;
    anchorY: number;
    initX: number;
    initY: number;
    x: number;
    y: number;
    width: number;
    height: number;
    priority: number;
  }

  const working: WorkingLabel[] = inputs
    .map((item, origIdx) => {
      const dx = item.anchorX - cx;
      const dy = item.anchorY - cy;
      const len = Math.hypot(dx, dy);
      const fallbackAngle = (origIdx / inputs.length) * Math.PI * 2 - Math.PI / 2;
      const ux = len > 1e-3 ? dx / len : Math.cos(fallbackAngle);
      const uy = len > 1e-3 ? dy / len : Math.sin(fallbackAngle);
      const initX = clampCenter(item.anchorX + ux * radialPush, item.width / 2, bounds.width, pad);
      const initY = clampCenter(item.anchorY + uy * radialPush, item.height / 2, bounds.height, pad);
      return {
        origIdx,
        id: item.id,
        anchorX: item.anchorX,
        anchorY: item.anchorY,
        initX,
        initY,
        x: initX,
        y: initY,
        width: item.width,
        height: item.height,
        priority: item.priority,
      };
    })
    .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));

  for (let iter = 0; iter < iterations; iter++) {
    if (iter < iterations - 2) {
      for (const item of working) {
        item.x += (item.initX - item.x) * spring;
        item.y += (item.initY - item.y) * spring;
      }
    }

    for (let i = 0; i < working.length; i++) {
      const a = working[i];
      for (let j = i + 1; j < working.length; j++) {
        const b = working[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const minW = (a.width + b.width) / 2 + gap;
        const minH = (a.height + b.height) / 2 + gap;
        if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) {
          const angle = ((j - i) * 2.3999632) % (Math.PI * 2);
          dx = Math.cos(angle) * 0.5;
          dy = Math.sin(angle) * 0.5;
        }
        const overlapX = minW - Math.abs(dx);
        const overlapY = minH - Math.abs(dy);
        if (overlapX <= 0 || overlapY <= 0) continue;

        const wA = a.priority > b.priority ? 0.35 : 0.5;
        const wB = 1 - wA;
        if (overlapX < overlapY) {
          const sign = dx >= 0 ? 1 : -1;
          a.x -= sign * overlapX * wA;
          b.x += sign * overlapX * wB;
        } else {
          const sign = dy >= 0 ? 1 : -1;
          a.y -= sign * overlapY * wA;
          b.y += sign * overlapY * wB;
        }
      }
    }

    for (const item of working) {
      item.x = clampCenter(item.x, item.width / 2, bounds.width, pad);
      item.y = clampCenter(item.y, item.height / 2, bounds.height, pad);
    }
  }

  const out = new Array<PlacedLabel>(inputs.length);
  for (const item of working) {
    out[item.origIdx] = {
      id: item.id,
      anchorX: item.anchorX,
      anchorY: item.anchorY,
      x: item.x,
      y: item.y,
      width: item.width,
      height: item.height,
      displaced: Math.hypot(item.x - item.anchorX, item.y - item.anchorY) > 10,
    };
  }
  return out;
}

// ─── Rigid 3D Conformer Overlay (Proper SO(3) Principal Axes) ──────────────

export function parseSdfAtoms(sdf: string): ParsedSdfBlock | null {
  const lines = sdf.split(/\r?\n/);
  if (lines.length < 4) return null;
  const countsLine = lines[3];
  const atomCount = parseInt(countsLine.slice(0, 3).trim(), 10);
  const bondCount = parseInt(countsLine.slice(3, 6).trim(), 10);
  if (!Number.isFinite(atomCount) || atomCount <= 0 || lines.length < 4 + atomCount) return null;

  const atomLines = lines.slice(4, 4 + atomCount);
  const atoms: OverlayAtom[] = [];
  for (let i = 0; i < atomLines.length; i++) {
    const line = atomLines[i];
    const x = parseFloat(line.slice(0, 10).trim());
    const y = parseFloat(line.slice(10, 20).trim());
    const z = parseFloat(line.slice(20, 30).trim());
    const elem = normalizeElement(line.slice(31, 34).trim(), '');
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
    atoms.push({ name: `${elem}${i + 1}`, element: elem, x, y, z });
  }

  return {
    headerLines: lines.slice(0, 3),
    countsLine,
    atomLines,
    restLines: lines.slice(4 + atomCount),
    atoms,
    atomCount,
    bondCount: Number.isFinite(bondCount) ? bondCount : 0,
  };
}

type Mat3 = [
  [number, number, number],
  [number, number, number],
  [number, number, number],
];

function jacobiEigen3x3(sym: Mat3): { values: [number, number, number]; vectors: Mat3 } {
  const a: Mat3 = [
    [sym[0][0], sym[0][1], sym[0][2]],
    [sym[1][0], sym[1][1], sym[1][2]],
    [sym[2][0], sym[2][1], sym[2][2]],
  ];
  const v: Mat3 = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];

  for (let iter = 0; iter < 40; iter++) {
    let p = 0;
    let q = 1;
    let maxVal = Math.abs(a[0][1]);
    if (Math.abs(a[0][2]) > maxVal) { maxVal = Math.abs(a[0][2]); p = 0; q = 2; }
    if (Math.abs(a[1][2]) > maxVal) { maxVal = Math.abs(a[1][2]); p = 1; q = 2; }
    if (maxVal < 1e-10) break;

    const app = a[p][p];
    const aqq = a[q][q];
    const apq = a[p][q];
    const phi = 0.5 * Math.atan2(2 * apq, aqq - app);
    const c = Math.cos(phi);
    const s = Math.sin(phi);

    for (let i = 0; i < 3; i++) {
      if (i !== p && i !== q) {
        const aip = a[i][p];
        const aiq = a[i][q];
        a[i][p] = c * aip - s * aiq;
        a[p][i] = a[i][p];
        a[i][q] = s * aip + c * aiq;
        a[q][i] = a[i][q];
      }
    }
    a[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq;
    a[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq;
    a[p][q] = 0;
    a[q][p] = 0;

    for (let i = 0; i < 3; i++) {
      const vip = v[i][p];
      const viq = v[i][q];
      v[i][p] = c * vip - s * viq;
      v[i][q] = s * vip + c * viq;
    }
  }

  const order = [0, 1, 2].sort((i, j) => a[j][j] - a[i][i]);
  const values: [number, number, number] = [a[order[0]][order[0]], a[order[1]][order[1]], a[order[2]][order[2]]];
  const vectors: Mat3 = [
    [v[0][order[0]], v[0][order[1]], v[0][order[2]]],
    [v[1][order[0]], v[1][order[1]], v[1][order[2]]],
    [v[2][order[0]], v[2][order[1]], v[2][order[2]]],
  ];
  // Enforce right-handed basis (det = +1)
  const det = mat3Det(vectors);
  if (det < 0) {
    vectors[0][2] = -vectors[0][2];
    vectors[1][2] = -vectors[1][2];
    vectors[2][2] = -vectors[2][2];
  }
  return { values, vectors };
}

function mat3Det(m: Mat3): number {
  return (
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  );
}

function principalFrame(points: Array<{ x: number; y: number; z: number }>): { centroid: [number, number, number]; basis: Mat3 } {
  const c = meanPoint(points);
  const cov: Mat3 = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of points) {
    const dx = p.x - c[0];
    const dy = p.y - c[1];
    const dz = p.z - c[2];
    cov[0][0] += dx * dx;
    cov[0][1] += dx * dy;
    cov[0][2] += dx * dz;
    cov[1][1] += dy * dy;
    cov[1][2] += dy * dz;
    cov[2][2] += dz * dz;
  }
  cov[1][0] = cov[0][1];
  cov[2][0] = cov[0][2];
  cov[2][1] = cov[1][2];
  return { centroid: c, basis: jacobiEigen3x3(cov).vectors };
}

function buildProperRotation(srcBasis: Mat3, refBasis: Mat3, signs: [number, number, number]): Mat3 {
  const r: Mat3 = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      r[i][j] =
        refBasis[i][0] * signs[0] * srcBasis[j][0] +
        refBasis[i][1] * signs[1] * srcBasis[j][1] +
        refBasis[i][2] * signs[2] * srcBasis[j][2];
    }
  }
  return r;
}

function applyTransform(
  x: number,
  y: number,
  z: number,
  srcCentroid: [number, number, number],
  rot: Mat3,
  refCentroid: [number, number, number],
): [number, number, number] {
  const dx = x - srcCentroid[0];
  const dy = y - srcCentroid[1];
  const dz = z - srcCentroid[2];
  return [
    rot[0][0] * dx + rot[0][1] * dy + rot[0][2] * dz + refCentroid[0],
    rot[1][0] * dx + rot[1][1] * dy + rot[1][2] * dz + refCentroid[1],
    rot[2][0] * dx + rot[2][1] * dy + rot[2][2] * dz + refCentroid[2],
  ];
}

function formatCoord10(val: number): string {
  return val.toFixed(4).padStart(10, ' ');
}

export function buildTransformedSdf(
  block: ParsedSdfBlock,
  srcCentroid: [number, number, number],
  rot: Mat3,
  refCentroid: [number, number, number],
): string {
  const newAtomLines = block.atomLines.map((line) => {
    const x = parseFloat(line.slice(0, 10).trim());
    const y = parseFloat(line.slice(10, 20).trim());
    const z = parseFloat(line.slice(20, 30).trim());
    const [nx, ny, nz] = applyTransform(x, y, z, srcCentroid, rot, refCentroid);
    return `${formatCoord10(nx)}${formatCoord10(ny)}${formatCoord10(nz)}${line.slice(30)}`;
  });
  return [...block.headerLines, block.countsLine, ...newAtomLines, ...block.restLines].join('\n');
}

function bidirectionalShapeOverlap(
  a: OverlayAtom[],
  b: OverlayAtom[],
  cutoff = 1.8,
): number {
  if (a.length === 0 || b.length === 0) return 0;
  const cSq = cutoff * cutoff;
  let hitsA = 0;
  for (const pa of a) {
    if (b.some((pb) => distSq(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z) <= cSq)) hitsA++;
  }
  let hitsB = 0;
  for (const pb of b) {
    if (a.some((pa) => distSq(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z) <= cSq)) hitsB++;
  }
  return 0.5 * (hitsA / a.length + hitsB / b.length);
}

const PROPER_SIGN_FLIPS: Array<[number, number, number]> = [
  [1, 1, 1],
  [1, -1, -1],
  [-1, 1, -1],
  [-1, -1, 1],
];

export function alignConformerToPocket(
  sdf: string,
  structure: ParsedStructure,
  referenceLigand: LigandGroup,
): OverlayResult | null {
  const block = parseSdfAtoms(sdf);
  if (!block) return null;
  const heavySrc = block.atoms.filter((a) => a.element !== 'H' && a.element !== 'D');
  const heavyRef = referenceLigand.atoms.filter((a) => a.element !== 'H' && a.element !== 'D');
  if (heavySrc.length < 3 || heavyRef.length < 3) return null;

  const srcFrame = principalFrame(heavySrc);
  const refFrame = principalFrame(heavyRef);

  let bestScore = -Infinity;
  let bestRot: Mat3 = buildProperRotation(srcFrame.basis, refFrame.basis, [1, 1, 1]);
  let bestAtoms: OverlayAtom[] = [];
  let bestOverlap = 0;
  let bestAnalysis: PocketAnalysis | null = null;

  for (const signs of PROPER_SIGN_FLIPS) {
    const rot = buildProperRotation(srcFrame.basis, refFrame.basis, signs);
    const transformedHeavy: OverlayAtom[] = heavySrc.map((a) => {
      const [nx, ny, nz] = applyTransform(a.x, a.y, a.z, srcFrame.centroid, rot, refFrame.centroid);
      return { ...a, x: nx, y: ny, z: nz };
    });
    const overlap = bidirectionalShapeOverlap(transformedHeavy, heavyRef, 1.8);
    const analysis = analyzePocket(structure, transformedHeavy, 4.5, { allowCovalent: false });
    const score = overlap - 0.15 * analysis.counts.clash;
    if (score > bestScore) {
      bestScore = score;
      bestRot = rot;
      bestAtoms = transformedHeavy;
      bestOverlap = overlap;
      bestAnalysis = analysis;
    }
  }

  if (!bestAnalysis) return null;
  const transformedSdf = buildTransformedSdf(block, srcFrame.centroid, bestRot, refFrame.centroid);
  return {
    transformedSdf,
    alignedAtoms: bestAtoms,
    pocketAnalysis: bestAnalysis,
    shapeOverlapPct: Number((bestOverlap * 100).toFixed(1)),
    rotationDet: Number(mat3Det(bestRot).toFixed(6)),
  };
}

// ─── Co-Folding Exporters (Boltz-2 YAML, AlphaFold 3 JSON, Boltz API JSON) ──

function yamlSingleQuote(value: string): string {
  return `'${value.replace(/'/g, '\'\'')}'`;
}

export function exportBoltz2Yaml(input: CofoldExportInput): string {
  const chainId = input.chainId ?? 'A';
  const ligandId = input.ligandId ?? 'L';
  const cleanSeq = input.proteinSequence.replace(/\s+/g, '').toUpperCase();
  const lines = [
    'version: 1',
    'sequences:',
    '  - protein:',
    `      id: ${chainId}`,
    `      sequence: ${cleanSeq}`,
    '  - ligand:',
    `      id: ${ligandId}`,
    `      smiles: ${yamlSingleQuote(input.ligandSmiles)}`,
    'properties:',
    '  - affinity:',
    `      binder: ${ligandId}`,
  ];
  return `${lines.join('\n')}\n`;
}

export function exportAf3Json(input: CofoldExportInput): string {
  const chainId = input.chainId ?? 'A';
  const ligandId = input.ligandId ?? 'L';
  const payload = {
    name: input.name,
    modelSeeds: [input.seed ?? 1],
    sequences: [
      {
        protein: {
          id: chainId,
          sequence: input.proteinSequence.replace(/\s+/g, '').toUpperCase(),
        },
      },
      {
        ligand: {
          id: ligandId,
          smiles: input.ligandSmiles,
        },
      },
    ],
    dialect: 'alphafold3',
    version: 1,
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function exportBoltzApiJson(input: CofoldExportInput): string {
  const chainId = input.chainId ?? 'A';
  const ligandId = input.ligandId ?? 'L';
  const payload: Record<string, unknown> = {
    entities: [
      {
        type: 'protein',
        value: input.proteinSequence.replace(/\s+/g, '').toUpperCase(),
        chain_ids: [chainId],
      },
      {
        type: 'ligand_smiles',
        value: input.ligandSmiles,
        chain_ids: [ligandId],
      },
    ],
    binding: {
      type: 'ligand_protein_binding',
      binder_chain_id: ligandId,
    },
  };
  if (input.pocketResidues && input.pocketResidues.length > 0) {
    payload.constraints = [
      {
        type: 'pocket',
        binder: ligandId,
        contact_residues: input.pocketResidues
          .filter((r) => Number.isFinite(r) && r > 0)
          .map((r) => ({ chain_id: chainId, residue_index: Math.round(r) - 1 })),
        max_distance_angstrom: 6.0,
      },
    ];
  }
  return `${JSON.stringify(payload, null, 2)}\n`;
}

// ─── Co-Fold Confidence & Affinity JSON Parser ──────────────────────────────

function asFiniteNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function round3(n: number): number {
  return Number(n.toFixed(3));
}

export function parseCofoldMetrics(filename: string, rawJson: string): ParsedCofoldMetrics {
  const parsed: unknown = JSON.parse(rawJson);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Expected a JSON object containing confidence or affinity metrics.');
  }
  const obj = parsed as Record<string, unknown>;
  const metrics: Record<string, number> = {};
  let sourceEngine: ParsedCofoldMetrics['sourceEngine'] = 'unknown';

  const bindingConf = asFiniteNumber(obj.binding_confidence);
  const optScore = asFiniteNumber(obj.optimization_score);
  const affPred = asFiniteNumber(obj.affinity_pred_value);
  const affProb = asFiniteNumber(obj.affinity_probability_binary);
  const iptm = asFiniteNumber(obj.ligand_iptm) ?? asFiniteNumber(obj.iptm);
  const ptm = asFiniteNumber(obj.ptm);
  const complexPlddt = asFiniteNumber(obj.complex_plddt) ?? asFiniteNumber(obj.plddt);
  const structureConf = asFiniteNumber(obj.structure_confidence);
  const rankingScore = asFiniteNumber(obj.ranking_score);

  if (bindingConf !== null || optScore !== null || structureConf !== null) {
    sourceEngine = 'boltz-api';
  } else if (affPred !== null || affProb !== null || asFiniteNumber(obj.complex_plddt) !== null) {
    sourceEngine = 'boltz2';
  } else if (rankingScore !== null || obj.has_clash !== undefined || obj.fraction_disordered !== undefined) {
    sourceEngine = 'alphafold3';
  }

  if (iptm !== null) metrics.ipTM = round3(iptm);
  if (ptm !== null) metrics.pTM = round3(ptm);
  if (complexPlddt !== null) {
    metrics.pLDDT = Number((complexPlddt <= 1 ? complexPlddt * 100 : complexPlddt).toFixed(1));
  }
  if (affPred !== null) {
    metrics.Boltz_pIC50 = Number((6 - affPred).toFixed(2));
  }
  if (affProb !== null) metrics.Boltz_Prob = round3(affProb);
  if (bindingConf !== null) metrics.Boltz_Prob = round3(bindingConf);
  if (optScore !== null) metrics.Boltz_Opt = round3(optScore);

  const summaryParts = Object.entries(metrics).map(([k, v]) => `${k} ${v}`);
  const matchedNameHint = filename
    .replace(/\.(json|cif|pdb)$/i, '')
    .replace(/^(summary_confidences(_\d+)?|confidences?|affinity_?|model_?\d*)[_-]?/i, '')
    .replace(/[_-]?(summary_confidences|confidences?|affinity|model)[_-]?\d*$/i, '')
    .trim();

  return {
    sourceEngine,
    metrics,
    summary: summaryParts.length > 0 ? summaryParts.join(' · ') : 'No supported numeric metrics found',
    matchedNameHint,
  };
}

// ─── Remote Fetchers (Strictly Blocked in Offline Mode) ─────────────────────

const OFFLINE_ERROR = 'Strict offline mode blocks remote protein fetches. Drop a local .pdb or .cif file instead.';

const structureCache = new Map<string, FetchedStructure>();
const inflightStructureFetches = new Map<string, Promise<FetchedStructure>>();

export function clearStructureCache(): void {
  structureCache.clear();
  inflightStructureFetches.clear();
}

export async function fetchPdbStructure(rawId: string): Promise<FetchedStructure> {
  if (isStrictOfflineMode()) throw new Error(OFFLINE_ERROR);
  const id = rawId.trim().toUpperCase();
  if (!PDB_ID_RE.test(id)) {
    throw new Error('Enter a 4-character PDB ID (e.g. 1M17) or a UniProt accession (e.g. P00533).');
  }

  const cacheKey = `pdb:${id}`;
  const cached = structureCache.get(cacheKey);
  if (cached) return cached;
  const inflight = inflightStructureFetches.get(cacheKey);
  if (inflight) return inflight;

  const task = (async (): Promise<FetchedStructure> => {
    const metaPromise = fetch(`https://data.rcsb.org/rest/v1/core/entry/${id}`)
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as Record<string, unknown>;
      })
      .catch(() => null);

    let format: 'pdb' | 'cif' = 'pdb';
    let resp = await fetch(`https://files.rcsb.org/download/${id}.pdb`);
    if (!resp.ok) {
      format = 'cif';
      resp = await fetch(`https://files.rcsb.org/download/${id}.cif`);
    }
    if (!resp.ok) {
      throw new Error(`RCSB PDB entry ${id} not found (HTTP ${resp.status}).`);
    }
    const text = await resp.text();
    const structure = parseStructure(text, format);
    const metaJson = await metaPromise;

    let resolution: number | null = null;
    let method: string | null = null;
    let title = structure.title;
    if (metaJson) {
      const structObj = metaJson.struct as Record<string, unknown> | undefined;
      if (typeof structObj?.title === 'string' && structObj.title.trim()) {
        title = structObj.title.trim();
      }
      const entryInfo = metaJson.rcsb_entry_info as Record<string, unknown> | undefined;
      const resArr = entryInfo?.resolution_combined;
      if (Array.isArray(resArr) && typeof resArr[0] === 'number') {
        resolution = Number(resArr[0].toFixed(2));
      }
      const exptl = metaJson.exptl;
      if (Array.isArray(exptl) && exptl[0] && typeof (exptl[0] as Record<string, unknown>).method === 'string') {
        method = String((exptl[0] as Record<string, unknown>).method);
      }
    }

    const result: FetchedStructure = {
      structure: { ...structure, title },
      metadata: {
        source: 'rcsb',
        id,
        title,
        resolution,
        method,
      },
    };
    structureCache.set(cacheKey, result);
    return result;
  })().finally(() => {
    inflightStructureFetches.delete(cacheKey);
  });

  inflightStructureFetches.set(cacheKey, task);
  return task;
}

export async function fetchAlphaFoldStructure(rawId: string): Promise<FetchedStructure> {
  if (isStrictOfflineMode()) throw new Error(OFFLINE_ERROR);
  const id = rawId.trim().toUpperCase();
  if (!UNIPROT_ID_RE.test(id)) {
    throw new Error('Enter a valid UniProt accession (e.g. P00533).');
  }

  const cacheKey = `af:${id}`;
  const cached = structureCache.get(cacheKey);
  if (cached) return cached;
  const inflight = inflightStructureFetches.get(cacheKey);
  if (inflight) return inflight;

  const task = (async (): Promise<FetchedStructure> => {
    const apiResp = await fetch(`https://alphafold.ebi.ac.uk/api/prediction/${encodeURIComponent(id)}`);
    if (!apiResp.ok) {
      throw new Error(`AlphaFold DB entry ${id} not found (HTTP ${apiResp.status}).`);
    }
    const entries = (await apiResp.json()) as Array<Record<string, unknown>>;
    const first = Array.isArray(entries) ? entries[0] : null;
    if (!first) {
      throw new Error(`AlphaFold DB returned no predicted models for ${id}.`);
    }

    const pdbUrl = typeof first.pdbUrl === 'string' ? first.pdbUrl : null;
    const cifUrl = typeof first.cifUrl === 'string' ? first.cifUrl : null;
    const modelUrl = pdbUrl ?? cifUrl;
    const format: 'pdb' | 'cif' = pdbUrl ? 'pdb' : 'cif';
    if (!modelUrl) {
      throw new Error(`AlphaFold DB entry ${id} has no downloadable coordinates.`);
    }

    const modelResp = await fetch(modelUrl);
    if (!modelResp.ok) {
      throw new Error(`Failed to download AlphaFold model for ${id} (HTTP ${modelResp.status}).`);
    }
    const text = await modelResp.text();
    const parsed = parseStructure(text, format);
    const gene = typeof first.gene === 'string' ? first.gene : id;
    const desc = typeof first.uniprotDescription === 'string' ? first.uniprotDescription : parsed.title;
    const organism = typeof first.organismScientificName === 'string' ? first.organismScientificName : null;
    const entryId = typeof first.entryId === 'string' ? first.entryId : `AF-${id}`;

    const result: FetchedStructure = {
      structure: { ...parsed, title: `${gene} (${desc})`, isConfidenceBFactor: true },
      metadata: {
        source: 'alphafold',
        id: entryId,
        title: `${gene}: ${desc}`,
        method: 'AlphaFold DB',
        organism,
      },
    };
    structureCache.set(cacheKey, result);
    return result;
  })().finally(() => {
    inflightStructureFetches.delete(cacheKey);
  });

  inflightStructureFetches.set(cacheKey, task);
  return task;
}
