import { isStrictOfflineMode } from './privacy';
import {
  analyzePocket,
  parseSdfAtoms,
  type AtomRecord,
  type InteractionType,
  type LigandGroup,
  type OverlayAtom,
  type ParsedSdfBlock,
  type ParsedStructure,
  type PocketAnalysis,
} from './proteinPocket';
import { sanitizeHttpUrl } from './security';

// ─── Shared Geometry & PRNG Helpers ──────────────────────────────────────────

type Vec3 = [number, number, number];
type Mat3 = [Vec3, Vec3, Vec3];

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function distSq3(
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

function meanCoords(points: ReadonlyArray<{ x: number; y: number; z: number }>): Vec3 {
  if (points.length === 0) return [0, 0, 0];
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
    sz += p.z;
  }
  const inv = 1 / points.length;
  return [sx * inv, sy * inv, sz * inv];
}

function mat3Det(m: Mat3): number {
  return (
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  );
}

function jacobiEigenSymmetric(matrix: number[][], maxIter = 50): { values: number[]; vectors: number[][] } {
  const n = matrix.length;
  const a = matrix.map((row) => row.slice());
  const v: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j): number => (i === j ? 1 : 0)),
  );

  for (let iter = 0; iter < maxIter; iter++) {
    let p = 0;
    let q = 1;
    let maxOff = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const val = Math.abs(a[i][j]);
        if (val > maxOff) {
          maxOff = val;
          p = i;
          q = j;
        }
      }
    }
    if (maxOff < 1e-11) break;

    const app = a[p][p];
    const aqq = a[q][q];
    const apq = a[p][q];
    const phi = 0.5 * Math.atan2(2 * apq, aqq - app);
    const c = Math.cos(phi);
    const s = Math.sin(phi);

    for (let i = 0; i < n; i++) {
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

    for (let i = 0; i < n; i++) {
      const vip = v[i][p];
      const viq = v[i][q];
      v[i][p] = c * vip - s * viq;
      v[i][q] = s * vip + c * viq;
    }
  }

  return {
    values: a.map((row, i) => row[i]),
    vectors: v,
  };
}

function principalFrame3(points: ReadonlyArray<{ x: number; y: number; z: number }>): { centroid: Vec3; basis: Mat3 } {
  const c = meanCoords(points);
  const cov: number[][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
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

  const { values, vectors } = jacobiEigenSymmetric(cov, 40);
  const order = [0, 1, 2].sort((i, j) => values[j] - values[i]);
  const basis: Mat3 = [
    [vectors[0][order[0]], vectors[0][order[1]], vectors[0][order[2]]],
    [vectors[1][order[0]], vectors[1][order[1]], vectors[1][order[2]]],
    [vectors[2][order[0]], vectors[2][order[1]], vectors[2][order[2]]],
  ];
  if (mat3Det(basis) < 0) {
    basis[0][2] = -basis[0][2];
    basis[1][2] = -basis[1][2];
    basis[2][2] = -basis[2][2];
  }
  return { centroid: c, basis };
}

function rotationFromAxisAngle(ux: number, uy: number, uz: number, angle: number): Mat3 {
  const len = Math.hypot(ux, uy, uz);
  if (len < 1e-9) {
    return [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
  }
  const x = ux / len;
  const y = uy / len;
  const z = uz / len;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return [
    [t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c],
  ];
}

function rotationFromEuler(rx: number, ry: number, rz: number): Mat3 {
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  return [
    [cy * cz, sx * sy * cz - cx * sz, cx * sy * cz + sx * sz],
    [cy * sz, sx * sy * sz + cx * cz, cx * sy * sz - sx * cz],
    [-sy, sx * cy, cx * cy],
  ];
}

function properRotationBetweenBases(src: Mat3, ref: Mat3, signs: Vec3): Mat3 {
  return [
    [
      ref[0][0] * signs[0] * src[0][0] + ref[0][1] * signs[1] * src[0][1] + ref[0][2] * signs[2] * src[0][2],
      ref[0][0] * signs[0] * src[1][0] + ref[0][1] * signs[1] * src[1][1] + ref[0][2] * signs[2] * src[1][2],
      ref[0][0] * signs[0] * src[2][0] + ref[0][1] * signs[1] * src[2][1] + ref[0][2] * signs[2] * src[2][2],
    ],
    [
      ref[1][0] * signs[0] * src[0][0] + ref[1][1] * signs[1] * src[0][1] + ref[1][2] * signs[2] * src[0][2],
      ref[1][0] * signs[0] * src[1][0] + ref[1][1] * signs[1] * src[1][1] + ref[1][2] * signs[2] * src[1][2],
      ref[1][0] * signs[0] * src[2][0] + ref[1][1] * signs[1] * src[2][1] + ref[1][2] * signs[2] * src[2][2],
    ],
    [
      ref[2][0] * signs[0] * src[0][0] + ref[2][1] * signs[1] * src[0][1] + ref[2][2] * signs[2] * src[0][2],
      ref[2][0] * signs[0] * src[1][0] + ref[2][1] * signs[1] * src[1][1] + ref[2][2] * signs[2] * src[1][2],
      ref[2][0] * signs[0] * src[2][0] + ref[2][1] * signs[1] * src[2][1] + ref[2][2] * signs[2] * src[2][2],
    ],
  ];
}

function rotatePoint(x: number, y: number, z: number, rot: Mat3): Vec3 {
  return [
    rot[0][0] * x + rot[0][1] * y + rot[0][2] * z,
    rot[1][0] * x + rot[1][1] * y + rot[1][2] * z,
    rot[2][0] * x + rot[2][1] * y + rot[2][2] * z,
  ];
}

function computeRmsd(a: ReadonlyArray<{ x: number; y: number; z: number }>, b: ReadonlyArray<{ x: number; y: number; z: number }>): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += distSq3(a[i].x, a[i].y, a[i].z, b[i].x, b[i].y, b[i].z);
  }
  return Math.sqrt(sum / n);
}

function bidirectionalOverlapPct(a: ReadonlyArray<OverlayAtom>, b: ReadonlyArray<OverlayAtom>, cutoff = 1.8): number {
  if (a.length === 0 || b.length === 0) return 0;
  const cSq = cutoff * cutoff;
  let hitsA = 0;
  for (const pa of a) {
    if (b.some((pb) => distSq3(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z) <= cSq)) hitsA++;
  }
  let hitsB = 0;
  for (const pb of b) {
    if (a.some((pa) => distSq3(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z) <= cSq)) hitsB++;
  }
  return Number((50 * (hitsA / a.length + hitsB / b.length)).toFixed(1));
}

// ─── 1. AutoDock Vina Empirical Scoring & Multi-Pose Docking ────────────────

// Trott & Olson, J. Comput. Chem. 2010 (31:455-461) empirical weights & XS radii.
const VINA_CUTOFF = 8.0;
const VINA_CUTOFF_SQ = VINA_CUTOFF * VINA_CUTOFF;
const VINA_W_GAUSS1 = -0.035579;
const VINA_W_GAUSS2 = -0.005156;
const VINA_W_REPULSION = 0.840245;
const VINA_W_HYDROPHOBIC = -0.035069;
const VINA_W_HBOND = -0.587439;
const VINA_W_ROT = 0.05846;

const VINA_VDW_RADIUS: Record<string, number> = {
  C: 1.9,
  N: 1.8,
  O: 1.7,
  S: 2.0,
  P: 2.1,
  F: 1.5,
  CL: 1.8,
  BR: 2.0,
  I: 2.2,
  ZN: 1.2,
  MG: 1.2,
  MN: 1.2,
  FE: 1.2,
  CA: 1.2,
  CU: 1.2,
  NI: 1.2,
  CO: 1.2,
};

const PROTEIN_ACCEPTOR_ONLY = new Map<string, Set<string>>([
  ['ASP', new Set(['OD1', 'OD2'])],
  ['GLU', new Set(['OE1', 'OE2'])],
  ['ASN', new Set(['OD1'])],
  ['GLN', new Set(['OE1'])],
]);

const PROTEIN_DONOR_ONLY = new Map<string, Set<string>>([
  ['ARG', new Set(['NE', 'NH1', 'NH2'])],
  ['LYS', new Set(['NZ'])],
  ['ASN', new Set(['ND2'])],
  ['GLN', new Set(['NE2'])],
  ['TRP', new Set(['NE1'])],
]);

const PROTEIN_DONOR_ACCEPTOR = new Map<string, Set<string>>([
  ['SER', new Set(['OG'])],
  ['THR', new Set(['OG1'])],
  ['TYR', new Set(['OH'])],
  ['HIS', new Set(['ND1', 'NE2'])],
]);

const PROTEIN_POLAR_CARBONS = new Set(['C', 'CA']);
const HALOGEN_HYDROPHOBIC = new Set(['CL', 'BR', 'I', 'F']);
const POLAR_HET_ELEMENTS = new Set(['N', 'O', 'S', 'F']);

interface VinaAtomType {
  radius: number;
  hydrophobic: boolean;
  donor: boolean;
  acceptor: boolean;
}

interface IndexedVinaProteinAtom extends VinaAtomType {
  x: number;
  y: number;
  z: number;
}

export interface VinaSpatialIndex {
  atoms: IndexedVinaProteinAtom[];
  buckets: Map<number, number[]>;
  cellSize: number;
  originX: number;
  originY: number;
  originZ: number;
  flatCoords: Float64Array;
  flatRadii: Float64Array;
  flatFlags: Uint8Array;
}

function vdwRadius(element: string): number {
  return VINA_VDW_RADIUS[element.toUpperCase()] ?? 1.9;
}

function ramp(d: number, lo: number, hi: number): number {
  if (d <= lo) return 1;
  if (d >= hi) return 0;
  return (hi - d) / (hi - lo);
}

function cellHashKey(ix: number, iy: number, iz: number): number {
  return ((ix + 2048) * 4096 + (iy + 2048)) * 4096 + (iz + 2048);
}

function classifyProteinVinaAtom(atom: AtomRecord): VinaAtomType {
  const elem = atom.element.toUpperCase();
  const radius = vdwRadius(elem);
  if (elem === 'O') {
    if (atom.name === 'O' || PROTEIN_ACCEPTOR_ONLY.get(atom.resName)?.has(atom.name)) {
      return { radius, hydrophobic: false, donor: false, acceptor: true };
    }
    if (PROTEIN_DONOR_ACCEPTOR.get(atom.resName)?.has(atom.name)) {
      return { radius, hydrophobic: false, donor: true, acceptor: true };
    }
    return { radius, hydrophobic: false, donor: true, acceptor: true };
  }
  if (elem === 'N') {
    if (atom.name === 'N' || PROTEIN_DONOR_ONLY.get(atom.resName)?.has(atom.name)) {
      return { radius, hydrophobic: false, donor: true, acceptor: false };
    }
    if (PROTEIN_DONOR_ACCEPTOR.get(atom.resName)?.has(atom.name)) {
      return { radius, hydrophobic: false, donor: true, acceptor: true };
    }
    return { radius, hydrophobic: false, donor: true, acceptor: true };
  }
  if (elem === 'C') {
    const isPolar =
      PROTEIN_POLAR_CARBONS.has(atom.name) ||
      (atom.resName === 'ARG' && atom.name === 'CZ') ||
      (atom.resName === 'ASP' && atom.name === 'CG') ||
      (atom.resName === 'GLU' && atom.name === 'CD') ||
      (atom.resName === 'ASN' && atom.name === 'CG') ||
      (atom.resName === 'GLN' && atom.name === 'CD') ||
      (atom.resName === 'TYR' && atom.name === 'CZ') ||
      (atom.resName === 'SER' && atom.name === 'CB') ||
      (atom.resName === 'THR' && atom.name === 'CB');
    return { radius, hydrophobic: !isPolar, donor: false, acceptor: false };
  }
  if (HALOGEN_HYDROPHOBIC.has(elem)) {
    return { radius, hydrophobic: true, donor: false, acceptor: false };
  }
  return { radius, hydrophobic: false, donor: false, acceptor: false };
}

function classifyLigandVinaAtoms(heavyAtoms: ReadonlyArray<OverlayAtom>): VinaAtomType[] {
  const n = heavyAtoms.length;
  const neighbors: number[][] = Array.from({ length: n }, () => []);
  const minDist = new Array<number>(n).fill(Infinity);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = Math.sqrt(
        distSq3(
          heavyAtoms[i].x,
          heavyAtoms[i].y,
          heavyAtoms[i].z,
          heavyAtoms[j].x,
          heavyAtoms[j].y,
          heavyAtoms[j].z,
        ),
      );
      if (d <= 1.72) {
        neighbors[i].push(j);
        neighbors[j].push(i);
        if (d < minDist[i]) minDist[i] = d;
        if (d < minDist[j]) minDist[j] = d;
      }
    }
  }

  return heavyAtoms.map((atom, i) => {
    const elem = atom.element.toUpperCase();
    const radius = vdwRadius(elem);
    const nbrs = neighbors[i];
    if (elem === 'C') {
      const bondedToPolar = nbrs.some((j) => POLAR_HET_ELEMENTS.has(heavyAtoms[j].element.toUpperCase()));
      return { radius, hydrophobic: !bondedToPolar, donor: false, acceptor: false };
    }
    if (elem === 'O') {
      const isAcceptorOnly = nbrs.length >= 2 || (nbrs.length === 1 && minDist[i] < 1.29);
      return { radius, hydrophobic: false, donor: !isAcceptorOnly, acceptor: true };
    }
    if (elem === 'N') {
      const isAcceptorOnly = nbrs.length >= 3;
      return { radius, hydrophobic: false, donor: !isAcceptorOnly, acceptor: true };
    }
    if (HALOGEN_HYDROPHOBIC.has(elem)) {
      return { radius, hydrophobic: true, donor: false, acceptor: false };
    }
    return { radius, hydrophobic: false, donor: false, acceptor: false };
  });
}

function buildVinaSpatialIndex(
  proteinAtoms: ReadonlyArray<AtomRecord>,
  boxCenter?: Vec3,
  boxSize?: Vec3,
): VinaSpatialIndex {
  const cellSize = VINA_CUTOFF;
  const pad = 12.0;
  const useBox = boxCenter !== undefined && boxSize !== undefined;
  const minX = useBox ? boxCenter[0] - boxSize[0] / 2 - pad : -Infinity;
  const maxX = useBox ? boxCenter[0] + boxSize[0] / 2 + pad : Infinity;
  const minY = useBox ? boxCenter[1] - boxSize[1] / 2 - pad : -Infinity;
  const maxY = useBox ? boxCenter[1] + boxSize[1] / 2 + pad : Infinity;
  const minZ = useBox ? boxCenter[2] - boxSize[2] / 2 - pad : -Infinity;
  const maxZ = useBox ? boxCenter[2] + boxSize[2] / 2 + pad : Infinity;

  const originX = useBox ? boxCenter[0] : 0;
  const originY = useBox ? boxCenter[1] : 0;
  const originZ = useBox ? boxCenter[2] : 0;

  const atoms: IndexedVinaProteinAtom[] = [];
  const buckets = new Map<number, number[]>();

  for (const p of proteinAtoms) {
    if (p.element === 'H' || p.element === 'D') continue;
    if (p.x < minX || p.x > maxX || p.y < minY || p.y > maxY || p.z < minZ || p.z > maxZ) continue;
    const t = classifyProteinVinaAtom(p);
    const idx = atoms.length;
    atoms.push({ x: p.x, y: p.y, z: p.z, ...t });
    const ix = Math.floor((p.x - originX) / cellSize);
    const iy = Math.floor((p.y - originY) / cellSize);
    const iz = Math.floor((p.z - originZ) / cellSize);
    const key = cellHashKey(ix, iy, iz);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(idx);
    else buckets.set(key, [idx]);
  }

  const nAtoms = atoms.length;
  const flatCoords = new Float64Array(nAtoms * 3);
  const flatRadii = new Float64Array(nAtoms);
  const flatFlags = new Uint8Array(nAtoms);
  for (let i = 0; i < nAtoms; i++) {
    const a = atoms[i];
    flatCoords[i * 3] = a.x;
    flatCoords[i * 3 + 1] = a.y;
    flatCoords[i * 3 + 2] = a.z;
    flatRadii[i] = a.radius;
    flatFlags[i] = (a.hydrophobic ? 1 : 0) | (a.donor ? 2 : 0) | (a.acceptor ? 4 : 0);
  }

  return { atoms, buckets, cellSize, originX, originY, originZ, flatCoords, flatRadii, flatFlags };
}

function vinaRawEnergyCoords(
  coords: Float64Array,
  ligTypes: ReadonlyArray<VinaAtomType>,
  index: VinaSpatialIndex,
): number {
  const { atoms, buckets, cellSize, originX, originY, originZ, flatCoords, flatRadii, flatFlags } = index;
  let energy = 0;

  // Fast contiguous typed-array path for pocket-sized protein subsets avoids 27 Map.get calls per atom.
  if (atoms.length <= 750) {
    const nProt = atoms.length;
    for (let i = 0; i < ligTypes.length; i++) {
      const lx = coords[i * 3];
      const ly = coords[i * 3 + 1];
      const lz = coords[i * 3 + 2];
      const lt = ligTypes[i];
      const lRad = lt.radius;
      const lHyd = lt.hydrophobic;
      const lDon = lt.donor;
      const lAcc = lt.acceptor;

      for (let pi = 0; pi < nProt; pi++) {
        const pOff = pi * 3;
        const rx = lx - flatCoords[pOff];
        if (rx > VINA_CUTOFF || rx < -VINA_CUTOFF) continue;
        const ry = ly - flatCoords[pOff + 1];
        if (ry > VINA_CUTOFF || ry < -VINA_CUTOFF) continue;
        const rz = lz - flatCoords[pOff + 2];
        if (rz > VINA_CUTOFF || rz < -VINA_CUTOFF) continue;
        const rSq = rx * rx + ry * ry + rz * rz;
        if (rSq > VINA_CUTOFF_SQ) continue;

        const r = Math.sqrt(rSq);
        const d = r - lRad - flatRadii[pi];
        const g1Arg = d * 2.0;
        const g2Arg = (d - 3.0) * 0.5;
        let term = VINA_W_GAUSS1 * Math.exp(-(g1Arg * g1Arg)) + VINA_W_GAUSS2 * Math.exp(-(g2Arg * g2Arg));
        if (d < 0) term += VINA_W_REPULSION * d * d;
        const pf = flatFlags[pi];
        if (lHyd && (pf & 1) !== 0 && d < 1.5) {
          term += VINA_W_HYDROPHOBIC * (d <= 0.5 ? 1 : 1.5 - d);
        }
        if (((lDon && (pf & 4) !== 0) || (lAcc && (pf & 2) !== 0)) && d < 0) {
          term += VINA_W_HBOND * (d <= -0.7 ? 1 : -d / 0.7);
        }
        energy += term;
      }
    }
    return energy;
  }

  for (let i = 0; i < ligTypes.length; i++) {
    const lx = coords[i * 3];
    const ly = coords[i * 3 + 1];
    const lz = coords[i * 3 + 2];
    const lt = ligTypes[i];

    const cx = Math.floor((lx - originX) / cellSize);
    const cy = Math.floor((ly - originY) / cellSize);
    const cz = Math.floor((lz - originZ) / cellSize);

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = buckets.get(cellHashKey(cx + dx, cy + dy, cz + dz));
          if (!bucket) continue;
          for (let bi = 0; bi < bucket.length; bi++) {
            const p = atoms[bucket[bi]];
            const rx = lx - p.x;
            const ry = ly - p.y;
            const rz = lz - p.z;
            const rSq = rx * rx + ry * ry + rz * rz;
            if (rSq > VINA_CUTOFF_SQ) continue;
            const r = Math.sqrt(rSq);
            const d = r - lt.radius - p.radius;

            const g1 = Math.exp(-((d / 0.5) * (d / 0.5)));
            const g2 = Math.exp(-(((d - 3.0) / 2.0) * ((d - 3.0) / 2.0)));
            let term = VINA_W_GAUSS1 * g1 + VINA_W_GAUSS2 * g2;
            if (d < 0) term += VINA_W_REPULSION * d * d;
            if (lt.hydrophobic && p.hydrophobic) {
              term += VINA_W_HYDROPHOBIC * ramp(d, 0.5, 1.5);
            }
            if ((lt.donor && p.acceptor) || (lt.acceptor && p.donor)) {
              term += VINA_W_HBOND * ramp(d, -0.7, 0.0);
            }
            energy += term;
          }
        }
      }
    }
  }

  return energy;
}

export function scoreVinaPose(
  proteinAtoms: ReadonlyArray<AtomRecord>,
  ligandAtoms: ReadonlyArray<OverlayAtom>,
  rotBonds = 0,
  options?: {
    boxCenter?: Vec3;
    boxSize?: Vec3;
    proteinIndex?: VinaSpatialIndex;
  },
): number {
  const heavy = ligandAtoms.filter((a) => a.element !== 'H' && a.element !== 'D');
  if (heavy.length === 0 || proteinAtoms.length === 0) return 0;

  const index = options?.proteinIndex ?? buildVinaSpatialIndex(proteinAtoms, options?.boxCenter, options?.boxSize);
  const ligTypes = classifyLigandVinaAtoms(heavy);
  const coords = new Float64Array(heavy.length * 3);
  for (let i = 0; i < heavy.length; i++) {
    coords[i * 3] = heavy[i].x;
    coords[i * 3 + 1] = heavy[i].y;
    coords[i * 3 + 2] = heavy[i].z;
  }

  const raw = vinaRawEnergyCoords(coords, ligTypes, index);
  const scaled = raw / (1 + VINA_W_ROT * Math.max(0, rotBonds));
  return Number(scaled.toFixed(3));
}

export interface DockedPose {
  rank: number;
  affinityKcal: number;
  transformedSdf: string;
  atoms: AtomRecord[];
  pocketAnalysis: PocketAnalysis;
  shapeOverlapPct: number;
  rmsdToTop: number;
}

export interface LocalDockResult {
  poses: DockedPose[];
  bestAffinityKcal: number;
  runtimeMs: number;
  rotBonds: number;
  method: 'vina-empirical-local';
}

interface ParsedBond {
  a: number;
  b: number;
  order: number;
}

interface RotatableBond {
  axisA: number;
  axisB: number;
  movingHeavyIndices: number[];
}

function parseSdfBonds(block: ParsedSdfBlock): ParsedBond[] {
  const bonds: ParsedBond[] = [];
  const count = Math.max(0, block.bondCount);
  for (let i = 0; i < count && i < block.restLines.length; i++) {
    const line = block.restLines[i];
    if (line.length < 9) break;
    const a = parseInt(line.slice(0, 3).trim(), 10) - 1;
    const b = parseInt(line.slice(3, 6).trim(), 10) - 1;
    const order = parseInt(line.slice(6, 9).trim(), 10);
    if (a >= 0 && b >= 0 && a < block.atomCount && b < block.atomCount && Number.isFinite(order)) {
      bonds.push({ a, b, order });
    }
  }
  return bonds;
}

function findRotatableBonds(
  heavyCount: number,
  fullToHeavy: number[],
  bonds: ParsedBond[],
  heavyAtoms: ReadonlyArray<OverlayAtom>,
): RotatableBond[] {
  if (heavyCount < 4) return [];

  const heavyAdj: Array<Array<{ to: number; order: number }>> = Array.from({ length: heavyCount }, () => []);
  const edgeKeys = new Set<string>();
  const addEdge = (u: number, v: number, order: number) => {
    if (u === v) return;
    const lo = u < v ? u : v;
    const hi = u < v ? v : u;
    const key = `${lo}:${hi}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    heavyAdj[u].push({ to: v, order });
    heavyAdj[v].push({ to: u, order });
  };

  if (bonds.length > 0) {
    for (const bond of bonds) {
      const ha = fullToHeavy[bond.a];
      const hb = fullToHeavy[bond.b];
      if (ha >= 0 && hb >= 0) addEdge(ha, hb, bond.order);
    }
  } else {
    for (let i = 0; i < heavyCount; i++) {
      for (let j = i + 1; j < heavyCount; j++) {
        if (
          distSq3(
            heavyAtoms[i].x,
            heavyAtoms[i].y,
            heavyAtoms[i].z,
            heavyAtoms[j].x,
            heavyAtoms[j].y,
            heavyAtoms[j].z,
          ) <= 1.72 * 1.72
        ) {
          addEdge(i, j, 1);
        }
      }
    }
  }

  // Tarjan bridge-finding identifies all acyclic bonds in O(V + E).
  const disc = new Int32Array(heavyCount).fill(-1);
  const low = new Int32Array(heavyCount);
  const bridges: Array<{ u: number; v: number }> = [];
  let timer = 0;

  const dfs = (u: number, parent: number) => {
    disc[u] = timer;
    low[u] = timer;
    timer++;
    for (const edge of heavyAdj[u]) {
      const v = edge.to;
      if (v === parent) continue;
      if (disc[v] === -1) {
        dfs(v, u);
        low[u] = Math.min(low[u], low[v]);
        if (low[v] > disc[u] && edge.order === 1) {
          bridges.push({ u, v });
        }
      } else {
        low[u] = Math.min(low[u], disc[v]);
      }
    }
  };

  for (let i = 0; i < heavyCount; i++) {
    if (disc[i] === -1) dfs(i, -1);
  }

  const isAmideCarbon = (idx: number): boolean => {
    if (heavyAtoms[idx].element.toUpperCase() !== 'C') return false;
    return heavyAdj[idx].some(
      (e) => e.order === 2 && heavyAtoms[e.to].element.toUpperCase() === 'O',
    );
  };

  const rotBonds: RotatableBond[] = [];
  for (const { u, v } of bridges) {
    if (heavyAdj[u].length < 2 || heavyAdj[v].length < 2) continue;
    // Exclude planar amide C(=O)-N bonds (partial double-bond character).
    const eu = heavyAtoms[u].element.toUpperCase();
    const ev = heavyAtoms[v].element.toUpperCase();
    if ((eu === 'N' && isAmideCarbon(v)) || (ev === 'N' && isAmideCarbon(u))) continue;
    const compV: number[] = [];
    const visited = new Uint8Array(heavyCount);
    visited[u] = 1;
    const queue = [v];
    visited[v] = 1;
    for (let qi = 0; qi < queue.length; qi++) {
      const curr = queue[qi];
      compV.push(curr);
      for (const e of heavyAdj[curr]) {
        if (!visited[e.to]) {
          visited[e.to] = 1;
          queue.push(e.to);
        }
      }
    }
    const compU: number[] = [];
    for (let i = 0; i < heavyCount; i++) {
      if (!visited[i]) compU.push(i);
    }
    if (compV.length <= compU.length) {
      rotBonds.push({ axisA: u, axisB: v, movingHeavyIndices: compV.filter((idx) => idx !== v) });
    } else {
      rotBonds.push({ axisA: v, axisB: u, movingHeavyIndices: compU.filter((idx) => idx !== u) });
    }
  }

  return rotBonds.filter((r) => r.movingHeavyIndices.length > 0);
}

function applyBoxPenalty(coords: Float64Array, boxCenter: Vec3, halfBox: Vec3): number {
  let pen = 0;
  const cx = boxCenter[0];
  const cy = boxCenter[1];
  const cz = boxCenter[2];
  const hx = halfBox[0];
  const hy = halfBox[1];
  const hz = halfBox[2];
  for (let i = 0; i < coords.length; i += 3) {
    const ox = Math.max(0, Math.abs(coords[i] - cx) - hx);
    const oy = Math.max(0, Math.abs(coords[i + 1] - cy) - hy);
    const oz = Math.max(0, Math.abs(coords[i + 2] - cz) - hz);
    pen += ox * ox + oy * oy + oz * oz;
  }
  return 10.0 * pen;
}

function translateCoords(coords: Float64Array, dx: number, dy: number, dz: number): void {
  for (let i = 0; i < coords.length; i += 3) {
    coords[i] += dx;
    coords[i + 1] += dy;
    coords[i + 2] += dz;
  }
}

function rotateCoordsAroundCentroid(coords: Float64Array, rot: Mat3): void {
  const n = coords.length / 3;
  if (n === 0) return;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let i = 0; i < coords.length; i += 3) {
    cx += coords[i];
    cy += coords[i + 1];
    cz += coords[i + 2];
  }
  cx /= n;
  cy /= n;
  cz /= n;
  for (let i = 0; i < coords.length; i += 3) {
    const dx = coords[i] - cx;
    const dy = coords[i + 1] - cy;
    const dz = coords[i + 2] - cz;
    coords[i] = rot[0][0] * dx + rot[0][1] * dy + rot[0][2] * dz + cx;
    coords[i + 1] = rot[1][0] * dx + rot[1][1] * dy + rot[1][2] * dz + cy;
    coords[i + 2] = rot[2][0] * dx + rot[2][1] * dy + rot[2][2] * dz + cz;
  }
}

function rotateTorsionCoords(coords: Float64Array, rb: RotatableBond, angle: number): void {
  const ax = coords[rb.axisA * 3];
  const ay = coords[rb.axisA * 3 + 1];
  const az = coords[rb.axisA * 3 + 2];
  const bx = coords[rb.axisB * 3];
  const by = coords[rb.axisB * 3 + 1];
  const bz = coords[rb.axisB * 3 + 2];
  const rot = rotationFromAxisAngle(bx - ax, by - ay, bz - az, angle);
  for (let i = 0; i < rb.movingHeavyIndices.length; i++) {
    const idx = rb.movingHeavyIndices[i] * 3;
    const dx = coords[idx] - bx;
    const dy = coords[idx + 1] - by;
    const dz = coords[idx + 2] - bz;
    coords[idx] = rot[0][0] * dx + rot[0][1] * dy + rot[0][2] * dz + bx;
    coords[idx + 1] = rot[1][0] * dx + rot[1][1] * dy + rot[1][2] * dz + by;
    coords[idx + 2] = rot[2][0] * dx + rot[2][1] * dy + rot[2][2] * dz + bz;
  }
}

function formatSdfCoord10(val: number): string {
  return val.toFixed(4).padStart(10, ' ');
}

function rebuildSdfWithPoseCoords(
  block: ParsedSdfBlock,
  heavyIndices: number[],
  fullToHeavy: number[],
  poseCoords: Float64Array,
): string {
  const newAtomLines = block.atomLines.slice();
  const heavySet = new Map<number, Vec3>();
  for (let hi = 0; hi < heavyIndices.length; hi++) {
    const fi = heavyIndices[hi];
    const line = block.atomLines[fi];
    const nx = poseCoords[hi * 3];
    const ny = poseCoords[hi * 3 + 1];
    const nz = poseCoords[hi * 3 + 2];
    const orig = block.atoms[fi];
    heavySet.set(fi, [nx - orig.x, ny - orig.y, nz - orig.z]);
    newAtomLines[fi] = `${formatSdfCoord10(nx)}${formatSdfCoord10(ny)}${formatSdfCoord10(nz)}${line.slice(30)}`;
  }

  for (let fi = 0; fi < block.atomCount; fi++) {
    if (fullToHeavy[fi] >= 0) continue;
    const h = block.atoms[fi];
    let bestDelta: Vec3 = [0, 0, 0];
    let bestDSq = Infinity;
    for (let hi = 0; hi < heavyIndices.length; hi++) {
      const parentIdx = heavyIndices[hi];
      const p = block.atoms[parentIdx];
      const dSq = distSq3(h.x, h.y, h.z, p.x, p.y, p.z);
      if (dSq < bestDSq) {
        bestDSq = dSq;
        bestDelta = heavySet.get(parentIdx) ?? [0, 0, 0];
      }
    }
    const line = block.atomLines[fi];
    newAtomLines[fi] = `${formatSdfCoord10(h.x + bestDelta[0])}${formatSdfCoord10(h.y + bestDelta[1])}${formatSdfCoord10(h.z + bestDelta[2])}${line.slice(30)}`;
  }

  return [...block.headerLines, block.countsLine, ...newAtomLines, ...block.restLines].join('\n');
}

function coordsRmsd(a: Float64Array, b: Float64Array): number {
  const n = a.length / 3;
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < a.length; i += 3) {
    const dx = a[i] - b[i];
    const dy = a[i + 1] - b[i + 1];
    const dz = a[i + 2] - b[i + 2];
    sum += dx * dx + dy * dy + dz * dz;
  }
  return Math.sqrt(sum / n);
}

const PROPER_SIGN_FLIPS: Vec3[] = [
  [1, 1, 1],
  [1, -1, -1],
  [-1, 1, -1],
  [-1, -1, 1],
];

const SYSTEMATIC_EULER_STARTS: Vec3[] = [
  [0, 0, 0],
  [Math.PI / 2, 0, 0],
  [Math.PI, 0, 0],
  [-Math.PI / 2, 0, 0],
  [0, Math.PI / 2, 0],
  [0, -Math.PI / 2, 0],
  [0, 0, Math.PI / 2],
  [0, 0, -Math.PI / 2],
  [Math.PI / 2, Math.PI / 2, 0],
  [Math.PI / 2, 0, Math.PI / 2],
  [0, Math.PI / 2, Math.PI / 2],
  [Math.PI, 0, Math.PI / 2],
];

export function dockConformerInPocket(
  sdf: string,
  structure: ParsedStructure,
  boxCenter: Vec3,
  boxSize: Vec3,
  options?: {
    referenceLigand?: LigandGroup | null;
    maxPoses?: number;
    seed?: number;
  },
): LocalDockResult | null {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const block = parseSdfAtoms(sdf);
  if (!block) return null;

  const heavyIndices: number[] = [];
  const fullToHeavy = new Array<number>(block.atomCount).fill(-1);
  const heavyAtoms: OverlayAtom[] = [];
  for (let i = 0; i < block.atomCount; i++) {
    const a = block.atoms[i];
    if (a.element === 'H' || a.element === 'D') continue;
    fullToHeavy[i] = heavyAtoms.length;
    heavyIndices.push(i);
    heavyAtoms.push(a);
  }
  if (heavyAtoms.length === 0) return null;

  const maxPoses = Math.max(1, options?.maxPoses ?? 3);
  const rng = createRng(options?.seed ?? 1337);
  const bonds = parseSdfBonds(block);
  const allRotBonds = findRotatableBonds(heavyAtoms.length, fullToHeavy, bonds, heavyAtoms);
  const rotBondCount = allRotBonds.length;
  const activeRotBonds = allRotBonds.slice(0, 10);
  const invRotScale = 1 / (1 + VINA_W_ROT * rotBondCount);

  const ligTypes = classifyLigandVinaAtoms(heavyAtoms);
  const spatialIndex = buildVinaSpatialIndex(structure.proteinAtoms, boxCenter, boxSize);
  const halfBox: Vec3 = [Math.max(4, boxSize[0] / 2), Math.max(4, boxSize[1] / 2), Math.max(4, boxSize[2] / 2)];

  const srcCentroid = meanCoords(heavyAtoms);
  const makeStartCoords = (rot: Mat3, targetCenter: Vec3): Float64Array => {
    const coords = new Float64Array(heavyAtoms.length * 3);
    for (let i = 0; i < heavyAtoms.length; i++) {
      const a = heavyAtoms[i];
      const [rx, ry, rz] = rotatePoint(a.x - srcCentroid[0], a.y - srcCentroid[1], a.z - srcCentroid[2], rot);
      coords[i * 3] = rx + targetCenter[0];
      coords[i * 3 + 1] = ry + targetCenter[1];
      coords[i * 3 + 2] = rz + targetCenter[2];
    }
    return coords;
  };

  interface ScoredCandidate {
    coords: Float64Array;
    rawEnergy: number;
    scoreWithPenalty: number;
  }

  const starts: ScoredCandidate[] = [];
  const evaluate = (coords: Float64Array): { raw: number; total: number } => {
    const raw = vinaRawEnergyCoords(coords, ligTypes, spatialIndex);
    return { raw, total: raw + applyBoxPenalty(coords, boxCenter, halfBox) };
  };

  const refHeavy = options?.referenceLigand
    ? options.referenceLigand.atoms.filter((a) => a.element !== 'H' && a.element !== 'D')
    : [];
  if (refHeavy.length >= 3 && heavyAtoms.length >= 3) {
    const srcFrame = principalFrame3(heavyAtoms);
    const refFrame = principalFrame3(refHeavy);
    for (const signs of PROPER_SIGN_FLIPS) {
      const rot = properRotationBetweenBases(srcFrame.basis, refFrame.basis, signs);
      const coords = makeStartCoords(rot, refFrame.centroid);
      const ev = evaluate(coords);
      starts.push({ coords, rawEnergy: ev.raw, scoreWithPenalty: ev.total });
    }
  }

  for (const [rx, ry, rz] of SYSTEMATIC_EULER_STARTS) {
    const coords = makeStartCoords(rotationFromEuler(rx, ry, rz), boxCenter);
    const ev = evaluate(coords);
    starts.push({ coords, rawEnergy: ev.raw, scoreWithPenalty: ev.total });
  }

  starts.sort((a, b) => a.scoreWithPenalty - b.scoreWithPenalty);
  const selectedStarts = starts.slice(0, Math.min(6, starts.length));
  const pool: ScoredCandidate[] = starts.slice(0, 2);

  const mcSteps = 200;
  for (const start of selectedStarts) {
    const curr = new Float64Array(start.coords);
    const trial = new Float64Array(start.coords);
    let currScore = start.scoreWithPenalty;
    let bestCoords = new Float64Array(start.coords);
    let bestRaw = start.rawEnergy;
    let bestScore = start.scoreWithPenalty;

    for (let step = 0; step < mcSteps; step++) {
      const progress = step / mcSteps;
      const temp = 1.8 * (1 - progress) + 0.08;
      const transScale = 0.55 * (1 - progress) + 0.08;
      const rotScale = 0.4 * (1 - progress) + 0.05;
      const torScale = 1.0 * (1 - progress) + 0.1;

      trial.set(curr);
      const move = rng();
      if (move < 0.4 || activeRotBonds.length === 0) {
        if (move < 0.55) {
          translateCoords(
            trial,
            (rng() * 2 - 1) * transScale,
            (rng() * 2 - 1) * transScale,
            (rng() * 2 - 1) * transScale,
          );
        } else {
          const rot = rotationFromAxisAngle(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1, (rng() * 2 - 1) * rotScale);
          rotateCoordsAroundCentroid(trial, rot);
        }
      } else if (move < 0.75) {
        const rot = rotationFromAxisAngle(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1, (rng() * 2 - 1) * rotScale);
        rotateCoordsAroundCentroid(trial, rot);
      } else {
        const rb = activeRotBonds[Math.floor(rng() * activeRotBonds.length)];
        rotateTorsionCoords(trial, rb, (rng() * 2 - 1) * torScale);
      }

      const ev = evaluate(trial);
      const delta = ev.total - currScore;
      if (delta <= 0 || rng() < Math.exp(-delta / temp)) {
        curr.set(trial);
        currScore = ev.total;
        if (ev.total < bestScore) {
          bestScore = ev.total;
          bestRaw = ev.raw;
          bestCoords = new Float64Array(trial);
        }
      }
    }

    // Fine greedy polish around the best MC state.
    for (let pStep = 0; pStep < 44; pStep++) {
      trial.set(bestCoords);
      const move = rng();
      if (move < 0.5) {
        translateCoords(trial, (rng() * 2 - 1) * 0.12, (rng() * 2 - 1) * 0.12, (rng() * 2 - 1) * 0.12);
      } else if (move < 0.8 || activeRotBonds.length === 0) {
        const rot = rotationFromAxisAngle(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1, (rng() * 2 - 1) * 0.06);
        rotateCoordsAroundCentroid(trial, rot);
      } else {
        const rb = activeRotBonds[Math.floor(rng() * activeRotBonds.length)];
        rotateTorsionCoords(trial, rb, (rng() * 2 - 1) * 0.1);
      }
      const ev = evaluate(trial);
      if (ev.total < bestScore) {
        bestScore = ev.total;
        bestRaw = ev.raw;
        bestCoords.set(trial);
      }
    }

    pool.push({ coords: bestCoords, rawEnergy: bestRaw, scoreWithPenalty: bestScore });
  }

  pool.sort((a, b) => a.rawEnergy - b.rawEnergy);
  const diverse: ScoredCandidate[] = [];
  for (const cand of pool) {
    if (diverse.length >= maxPoses) break;
    const tooClose = diverse.some((kept) => coordsRmsd(kept.coords, cand.coords) < 1.2);
    if (!tooClose) diverse.push(cand);
  }

  const topCoords = diverse[0]?.coords;
  const poses: DockedPose[] = diverse.map((cand, idx) => {
    const poseAtoms: AtomRecord[] = heavyAtoms.map((a, ai) => ({
      serial: ai + 1,
      name: a.name,
      resName: 'LIG',
      chain: 'L',
      resSeq: 1,
      x: cand.coords[ai * 3],
      y: cand.coords[ai * 3 + 1],
      z: cand.coords[ai * 3 + 2],
      bFactor: 0,
      element: a.element,
      isHet: true,
    }));
    const pocketAnalysis = analyzePocket(structure, poseAtoms, 4.6, { allowCovalent: false });
    const shapeOverlapPct = refHeavy.length > 0 ? bidirectionalOverlapPct(poseAtoms, refHeavy, 1.8) : 0;
    const rmsdToTop = topCoords ? Number(coordsRmsd(topCoords, cand.coords).toFixed(2)) : 0;
    return {
      rank: idx + 1,
      affinityKcal: Number((cand.rawEnergy * invRotScale).toFixed(2)),
      transformedSdf: rebuildSdfWithPoseCoords(block, heavyIndices, fullToHeavy, cand.coords),
      atoms: poseAtoms,
      pocketAnalysis,
      shapeOverlapPct,
      rmsdToTop,
    };
  });

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    poses,
    bestAffinityKcal: poses[0]?.affinityKcal ?? 0,
    runtimeMs: Number(Math.max(0, t1 - t0).toFixed(1)),
    rotBonds: rotBondCount,
    method: 'vina-empirical-local',
  };
}

// ─── 2. ProLIF Batch Series IFP Matrix ────────────────────────────────────────

const IFP_PRIORITY: Record<InteractionType, number> = {
  covalent: 0,
  salt_bridge: 1,
  hbond: 2,
  water_bridge: 3,
  halogen: 4,
  pi_stack: 5,
  cation_pi: 6,
  clash: 7,
  hydrophobic: 8,
};

export interface SeriesIFPInput {
  molIdx: number;
  molName: string;
  paretoRank: number;
  pChEMBL?: number | null;
  dockKcal?: number | null;
  shapeOverlapPct?: number | null;
  transformedSdf: string;
  pocketAnalysis: PocketAnalysis;
}

export interface SeriesIFPRow {
  molIdx: number;
  molName: string;
  paretoRank: number;
  pChEMBL: number | null;
  dockKcal: number | null;
  shapeOverlapPct: number | null;
  clashCount: number;
  hbondCount: number;
  contactsByResidue: Record<string, InteractionType | null>;
  transformedSdf: string;
  pocketAnalysis: PocketAnalysis;
}

export interface SeriesIFPColumn {
  resKey: string;
  residueLabel: string;
  frequencyPct: number;
  conserved: boolean;
  dominantType: InteractionType;
}

export interface SeriesIFPMatrixData {
  rows: SeriesIFPRow[];
  columns: SeriesIFPColumn[];
  conservedCount: number;
}

export function computeSeriesIFP(entries: ReadonlyArray<SeriesIFPInput>): SeriesIFPMatrixData {
  if (entries.length === 0) {
    return { rows: [], columns: [], conservedCount: 0 };
  }

  const perRowBest: Array<Map<string, InteractionType>> = [];
  const resMeta = new Map<string, { label: string; hitCount: number; typeCounts: Map<InteractionType, number> }>();

  for (const entry of entries) {
    const rowMap = new Map<string, InteractionType>();
    for (const ix of entry.pocketAnalysis.interactions) {
      const resKey = `${ix.chain}:${ix.resName}${ix.resSeq}`;
      const prev = rowMap.get(resKey);
      if (!prev || IFP_PRIORITY[ix.type] < IFP_PRIORITY[prev]) {
        rowMap.set(resKey, ix.type);
      }
      if (!resMeta.has(resKey)) {
        resMeta.set(resKey, { label: ix.residueLabel, hitCount: 0, typeCounts: new Map<InteractionType, number>() });
      }
    }
    for (const [resKey, type] of rowMap.entries()) {
      const meta = resMeta.get(resKey);
      if (!meta) continue;
      meta.hitCount++;
      meta.typeCounts.set(type, (meta.typeCounts.get(type) ?? 0) + 1);
    }
    perRowBest.push(rowMap);
  }

  const allColumns: SeriesIFPColumn[] = [];
  for (const [resKey, meta] of resMeta.entries()) {
    let dominantType: InteractionType = 'hydrophobic';
    let bestCount = -1;
    for (const [type, count] of meta.typeCounts.entries()) {
      if (count > bestCount || (count === bestCount && IFP_PRIORITY[type] < IFP_PRIORITY[dominantType])) {
        bestCount = count;
        dominantType = type;
      }
    }
    const frequencyPct = Number(((meta.hitCount / entries.length) * 100).toFixed(1));
    allColumns.push({
      resKey,
      residueLabel: meta.label,
      frequencyPct,
      conserved: frequencyPct >= 65,
      dominantType,
    });
  }

  allColumns.sort(
    (a, b) =>
      b.frequencyPct - a.frequencyPct ||
      IFP_PRIORITY[a.dominantType] - IFP_PRIORITY[b.dominantType] ||
      a.resKey.localeCompare(b.resKey),
  );
  const columns = allColumns.slice(0, 18);

  const rows: SeriesIFPRow[] = entries.map((entry, idx) => {
    const rowMap = perRowBest[idx];
    const contactsByResidue: Record<string, InteractionType | null> = {};
    for (const col of columns) {
      contactsByResidue[col.resKey] = rowMap.get(col.resKey) ?? null;
    }
    return {
      molIdx: entry.molIdx,
      molName: entry.molName,
      paretoRank: entry.paretoRank,
      pChEMBL: entry.pChEMBL ?? null,
      dockKcal: entry.dockKcal ?? null,
      shapeOverlapPct: entry.shapeOverlapPct ?? null,
      clashCount: entry.pocketAnalysis.counts.clash,
      hbondCount: entry.pocketAnalysis.counts.hbond,
      contactsByResidue,
      transformedSdf: entry.transformedSdf,
      pocketAnalysis: entry.pocketAnalysis,
    };
  });

  const conservedCount = columns.filter((col) => col.conserved).length;
  return { rows, columns, conservedCount };
}

// ─── 3. Multi-Receptor Selectivity Compare (Horn/Kabsch Rigid Alignment) ─────

export interface PocketResidueDiff {
  resKey: string;
  primaryLabel: string;
  secondaryLabel: string | null;
  status: 'identical' | 'mutated' | 'shifted' | 'missing';
  caShiftA: number | null;
}

export interface ContactDiffItem {
  resKey: string;
  residueLabel: string;
  type: InteractionType;
  status: 'conserved' | 'gained' | 'lost' | 'new_clash';
  detail: string;
}

export interface SelectivityCompareResult {
  secondaryId: string;
  secondaryTitle: string;
  alignedSecondaryPdb: string;
  pocketCaRmsd: number;
  pairedCaCount: number;
  residueDiffs: PocketResidueDiff[];
  contactDiffs: ContactDiffItem[];
  secondaryAnalysis: PocketAnalysis;
  summary: string;
}

interface RigidTransform {
  srcCentroid: Vec3;
  dstCentroid: Vec3;
  rot: Mat3;
}

function applyRigid(x: number, y: number, z: number, tf: RigidTransform): Vec3 {
  const dx = x - tf.srcCentroid[0];
  const dy = y - tf.srcCentroid[1];
  const dz = z - tf.srcCentroid[2];
  return [
    tf.rot[0][0] * dx + tf.rot[0][1] * dy + tf.rot[0][2] * dz + tf.dstCentroid[0],
    tf.rot[1][0] * dx + tf.rot[1][1] * dy + tf.rot[1][2] * dz + tf.dstCentroid[1],
    tf.rot[2][0] * dx + tf.rot[2][1] * dy + tf.rot[2][2] * dz + tf.dstCentroid[2],
  ];
}

// Horn's closed-form quaternion alignment is mathematically equivalent to proper Kabsch SVD (det = +1)
// and avoids reflection singularities on planar or collinear pockets.
function kabschHornTransform(
  moving: ReadonlyArray<{ x: number; y: number; z: number }>,
  target: ReadonlyArray<{ x: number; y: number; z: number }>,
): RigidTransform {
  const n = Math.min(moving.length, target.length);
  const srcCentroid = meanCoords(moving.slice(0, n));
  const dstCentroid = meanCoords(target.slice(0, n));
  const identity: Mat3 = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  if (n < 3) return { srcCentroid, dstCentroid, rot: identity };

  let sxx = 0;
  let sxy = 0;
  let sxz = 0;
  let syx = 0;
  let syy = 0;
  let syz = 0;
  let szx = 0;
  let szy = 0;
  let szz = 0;
  for (let i = 0; i < n; i++) {
    const mx = moving[i].x - srcCentroid[0];
    const my = moving[i].y - srcCentroid[1];
    const mz = moving[i].z - srcCentroid[2];
    const tx = target[i].x - dstCentroid[0];
    const ty = target[i].y - dstCentroid[1];
    const tz = target[i].z - dstCentroid[2];
    sxx += mx * tx;
    sxy += mx * ty;
    sxz += mx * tz;
    syx += my * tx;
    syy += my * ty;
    syz += my * tz;
    szx += mz * tx;
    szy += mz * ty;
    szz += mz * tz;
  }

  const nMat: number[][] = [
    [sxx + syy + szz, syz - szy, szx - sxz, sxy - syx],
    [syz - szy, sxx - syy - szz, sxy + syx, szx + sxz],
    [szx - sxz, sxy + syx, -sxx + syy - szz, syz + szy],
    [sxy - syx, szx + sxz, syz + szy, -sxx - syy + szz],
  ];

  const { values, vectors } = jacobiEigenSymmetric(nMat, 50);
  let bestIdx = 0;
  for (let i = 1; i < 4; i++) {
    if (values[i] > values[bestIdx]) bestIdx = i;
  }
  const qw = vectors[0][bestIdx];
  const qx = vectors[1][bestIdx];
  const qy = vectors[2][bestIdx];
  const qz = vectors[3][bestIdx];
  const qNorm = Math.hypot(qw, qx, qy, qz) || 1;
  const w = qw / qNorm;
  const x = qx / qNorm;
  const y = qy / qNorm;
  const z = qz / qNorm;

  const rot: Mat3 = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
  return { srcCentroid, dstCentroid, rot };
}

function formatPdbAtomLine(atom: AtomRecord): string {
  const rec = atom.isHet ? 'HETATM' : 'ATOM  ';
  const serial = String(atom.serial % 100000).padStart(5, ' ');
  const rawName = atom.name.slice(0, 4);
  const nameField = rawName.length === 4 ? rawName : ` ${rawName.padEnd(3, ' ')}`;
  const resName = atom.resName.slice(0, 3).padStart(3, ' ');
  const chain = (atom.chain[0] ?? 'A').slice(0, 1);
  const resSeq = String(atom.resSeq % 10000).padStart(4, ' ');
  const x = atom.x.toFixed(3).padStart(8, ' ');
  const y = atom.y.toFixed(3).padStart(8, ' ');
  const z = atom.z.toFixed(3).padStart(8, ' ');
  const occ = '  1.00';
  const bFac = atom.bFactor.toFixed(2).padStart(6, ' ');
  const elem = atom.element.slice(0, 2).toUpperCase().padStart(2, ' ');
  return `${rec}${serial} ${nameField} ${resName} ${chain}${resSeq}    ${x}${y}${z}${occ}${bFac}          ${elem}`;
}

function pickPrimaryChain(structure: ParsedStructure, analysis: PocketAnalysis): string {
  if (analysis.residues.length > 0) {
    const counts = new Map<string, number>();
    for (const r of analysis.residues) {
      counts.set(r.chain, (counts.get(r.chain) ?? 0) + 1);
    }
    let best = analysis.residues[0].chain;
    let bestC = -1;
    for (const [c, n] of counts.entries()) {
      if (n > bestC) {
        bestC = n;
        best = c;
      }
    }
    return best;
  }
  return structure.chains[0]?.chain ?? 'A';
}

function caByChain(structure: ParsedStructure): Map<string, AtomRecord[]> {
  const map = new Map<string, AtomRecord[]>();
  for (const a of structure.proteinAtoms) {
    if (a.name !== 'CA') continue;
    const list = map.get(a.chain);
    if (list) list.push(a);
    else map.set(a.chain, [a]);
  }
  return map;
}

function nearestCaMatches(
  primCas: ReadonlyArray<AtomRecord>,
  secCas: ReadonlyArray<AtomRecord>,
  cutoff: number,
  tf?: RigidTransform,
): { moving: AtomRecord[]; target: AtomRecord[] } {
  const cSq = cutoff * cutoff;
  const usedSec = new Set<number>();
  const moving: AtomRecord[] = [];
  const target: AtomRecord[] = [];

  for (const p of primCas) {
    let bestIdx = -1;
    let bestDSq = cSq;
    for (let j = 0; j < secCas.length; j++) {
      if (usedSec.has(j)) continue;
      const s = secCas[j];
      const [sx, sy, sz] = tf ? applyRigid(s.x, s.y, s.z, tf) : [s.x, s.y, s.z];
      const dSq = distSq3(p.x, p.y, p.z, sx, sy, sz);
      if (dSq <= bestDSq) {
        bestDSq = dSq;
        bestIdx = j;
      }
    }
    if (bestIdx >= 0) {
      usedSec.add(bestIdx);
      target.push(p);
      moving.push(secCas[bestIdx]);
    }
  }
  return { moving, target };
}

interface AlignmentCandidate {
  mode: 'offset' | 'spatial';
  chain: string;
  delta: number | null;
  moving: AtomRecord[];
  target: AtomRecord[];
  tf: RigidTransform;
  rmsd: number;
}

const MAX_OFFSET_DELTA = 120;
const OFFSET_FLANK_RADIUS = 20;
const MIN_OFFSET_IDENTITY = 0.5;
const MAX_OFFSET_RMSD = 4.5;

function findBestOffsetCandidate(
  primPocketCas: ReadonlyArray<AtomRecord>,
  primChainCas: ReadonlyArray<AtomRecord>,
  primChain: string,
  secCaMap: ReadonlyMap<string, AtomRecord[]>,
): AlignmentCandidate | null {
  const pocketBySeq = new Map<number, AtomRecord>();
  for (const p of primPocketCas) {
    if (!pocketBySeq.has(p.resSeq)) pocketBySeq.set(p.resSeq, p);
  }
  const pocketSeqs = Array.from(pocketBySeq.keys());

  const flankBySeq = new Map<number, AtomRecord>();
  for (const p of primChainCas) {
    if (flankBySeq.has(p.resSeq)) continue;
    if (pocketSeqs.some((seq) => Math.abs(p.resSeq - seq) <= OFFSET_FLANK_RADIUS)) {
      flankBySeq.set(p.resSeq, p);
    }
  }
  const flankCas = Array.from(flankBySeq.values());
  const minOffsetPairs = Math.min(6, Math.max(3, flankCas.length));
  if (flankCas.length < 3 || pocketSeqs.length < 3) return null;

  let bestScore: {
    identityMatches: number;
    absDelta: number;
    sameChain: boolean;
    chain: string;
    delta: number;
    moving: AtomRecord[];
    target: AtomRecord[];
  } | null = null;

  for (const [chain, secCas] of secCaMap.entries()) {
    const byResSeq = new Map<number, AtomRecord>();
    const resSeqsByName = new Map<string, number[]>();
    for (const s of secCas) {
      if (byResSeq.has(s.resSeq)) continue;
      byResSeq.set(s.resSeq, s);
      const list = resSeqsByName.get(s.resName);
      if (list) list.push(s.resSeq);
      else resSeqsByName.set(s.resName, [s.resSeq]);
    }

    const deltaIdentityCounts = new Map<number, number>();
    for (const p of flankCas) {
      const sameNameSeqs = resSeqsByName.get(p.resName);
      if (!sameNameSeqs) continue;
      for (const sSeq of sameNameSeqs) {
        const delta = sSeq - p.resSeq;
        if (Math.abs(delta) > MAX_OFFSET_DELTA) continue;
        deltaIdentityCounts.set(delta, (deltaIdentityCounts.get(delta) ?? 0) + 1);
      }
    }

    const minIdentityMatches = Math.ceil(minOffsetPairs * MIN_OFFSET_IDENTITY);
    const rankedDeltas = Array.from(deltaIdentityCounts.entries())
      .filter(([, count]) => count >= minIdentityMatches)
      .sort((a, b) => b[1] - a[1] || Math.abs(a[0]) - Math.abs(b[0]));

    for (const [delta, identityMatches] of rankedDeltas) {
      if (
        bestScore &&
        (identityMatches < bestScore.identityMatches ||
          (identityMatches === bestScore.identityMatches && Math.abs(delta) > bestScore.absDelta))
      ) {
        break;
      }

      let flankPaired = 0;
      for (const p of flankCas) {
        if (byResSeq.has(p.resSeq + delta)) flankPaired++;
      }
      if (flankPaired < minOffsetPairs) continue;
      if (identityMatches / flankPaired < MIN_OFFSET_IDENTITY) continue;

      const moving: AtomRecord[] = [];
      const target: AtomRecord[] = [];
      for (const p of primPocketCas) {
        const match = byResSeq.get(p.resSeq + delta);
        if (!match) continue;
        moving.push(match);
        target.push(p);
      }
      if (moving.length < 3) continue;

      const absDelta = Math.abs(delta);
      const sameChain = chain === primChain;
      const beatsBest =
        !bestScore ||
        identityMatches > bestScore.identityMatches ||
        (identityMatches === bestScore.identityMatches && absDelta < bestScore.absDelta) ||
        (identityMatches === bestScore.identityMatches &&
          absDelta === bestScore.absDelta &&
          sameChain &&
          !bestScore.sameChain);

      if (beatsBest) {
        bestScore = { identityMatches, absDelta, sameChain, chain, delta, moving, target };
      }
      break;
    }
  }

  if (!bestScore) return null;
  const tf = kabschHornTransform(bestScore.moving, bestScore.target);
  const transformed = bestScore.moving.map((a) => {
    const [x, y, z] = applyRigid(a.x, a.y, a.z, tf);
    return { x, y, z };
  });
  return {
    mode: 'offset',
    chain: bestScore.chain,
    delta: bestScore.delta,
    moving: bestScore.moving,
    target: bestScore.target,
    tf,
    rmsd: computeRmsd(transformed, bestScore.target),
  };
}

function findSpatialCandidate(
  primPocketCas: ReadonlyArray<AtomRecord>,
  primCenter: Vec3,
  secondary: ParsedStructure,
): { candidate: AlignmentCandidate | null; fallbackTf: RigidTransform } {
  const secAllCas = secondary.proteinAtoms.filter((a) => a.name === 'CA');
  const secCenter: Vec3 = secondary.ligands[0]?.centroid ?? meanCoords(secAllCas);
  const initShift: RigidTransform = {
    srcCentroid: secCenter,
    dstCentroid: primCenter,
    rot: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
  };

  let matches = nearestCaMatches(primPocketCas, secAllCas, 6.0, initShift);
  if (matches.moving.length < 3) {
    matches = nearestCaMatches(primPocketCas, secAllCas, 12.0, initShift);
  }
  let tf = matches.moving.length >= 3 ? kabschHornTransform(matches.moving, matches.target) : initShift;
  for (let iter = 0; iter < 2; iter++) {
    const refined = nearestCaMatches(primPocketCas, secAllCas, 4.5, tf);
    if (refined.moving.length < 3) break;
    matches = refined;
    tf = kabschHornTransform(matches.moving, matches.target);
  }

  if (matches.moving.length < 3) {
    return { candidate: null, fallbackTf: initShift };
  }
  const transformed = matches.moving.map((a) => {
    const [x, y, z] = applyRigid(a.x, a.y, a.z, tf);
    return { x, y, z };
  });
  return {
    candidate: {
      mode: 'spatial',
      chain: matches.moving[0]?.chain ?? secondary.chains[0]?.chain ?? 'A',
      delta: null,
      moving: matches.moving,
      target: matches.target,
      tf,
      rmsd: computeRmsd(transformed, matches.target),
    },
    fallbackTf: initShift,
  };
}

function selectBestAlignment(
  offsetCandidate: AlignmentCandidate | null,
  spatialCandidate: AlignmentCandidate | null,
): AlignmentCandidate | null {
  if (!offsetCandidate) return spatialCandidate;
  if (!spatialCandidate) return offsetCandidate;
  // Never keep a high-RMSD sequence-offset fit when spatial matching is tighter.
  if (offsetCandidate.rmsd > MAX_OFFSET_RMSD && spatialCandidate.rmsd < offsetCandidate.rmsd) {
    return spatialCandidate;
  }
  const minComparablePairs = Math.max(
    Math.min(6, offsetCandidate.moving.length),
    Math.ceil(offsetCandidate.moving.length * 0.8),
  );
  if (
    spatialCandidate.moving.length >= minComparablePairs &&
    spatialCandidate.rmsd + 0.05 < offsetCandidate.rmsd
  ) {
    return spatialCandidate;
  }
  return offsetCandidate;
}

export function alignAndCompareProteins(
  primary: ParsedStructure,
  primaryLigandAtoms: ReadonlyArray<OverlayAtom>,
  primaryAnalysis: PocketAnalysis,
  secondary: ParsedStructure,
  secondaryMeta: { id: string; title?: string },
  options?: { pocketRadius?: number },
): SelectivityCompareResult {
  const pocketRadius = options?.pocketRadius ?? 12.0;
  const rSq = pocketRadius * pocketRadius;
  const primCenter: Vec3 = primaryLigandAtoms.length > 0 ? meanCoords(primaryLigandAtoms) : primaryAnalysis.centroid;

  const primChain = pickPrimaryChain(primary, primaryAnalysis);
  const primCaMap = caByChain(primary);
  const secCaMap = caByChain(secondary);

  const primChainCas = primCaMap.get(primChain) ?? primary.proteinAtoms.filter((a) => a.name === 'CA');
  let primPocketCas = primChainCas.filter((a) => distSq3(a.x, a.y, a.z, primCenter[0], primCenter[1], primCenter[2]) <= rSq);
  if (primPocketCas.length < 3) {
    primPocketCas = primChainCas
      .slice()
      .sort(
        (a, b) =>
          distSq3(a.x, a.y, a.z, primCenter[0], primCenter[1], primCenter[2]) -
          distSq3(b.x, b.y, b.z, primCenter[0], primCenter[1], primCenter[2]),
      )
      .slice(0, 40);
  }

  const offsetCandidate = findBestOffsetCandidate(primPocketCas, primChainCas, primChain, secCaMap);
  const { candidate: spatialCandidate, fallbackTf } = findSpatialCandidate(primPocketCas, primCenter, secondary);
  const chosen = selectBestAlignment(offsetCandidate, spatialCandidate);

  const tf: RigidTransform = chosen ? chosen.tf : fallbackTf;
  const pairedMoving: AtomRecord[] = chosen ? chosen.moving : [];
  const pairedTarget: AtomRecord[] = chosen ? chosen.target : [];
  const chosenDelta: number | null = chosen ? chosen.delta : null;
  const bestSecChain = chosen?.chain ?? secondary.chains[0]?.chain ?? 'A';

  const transformedMoving = pairedMoving.map((a) => {
    const [x, y, z] = applyRigid(a.x, a.y, a.z, tf);
    return { x, y, z };
  });
  const pocketCaRmsd = Number(computeRmsd(transformedMoving, pairedTarget).toFixed(2));

  const transformAtom = (a: AtomRecord): AtomRecord => {
    const [x, y, z] = applyRigid(a.x, a.y, a.z, tf);
    return { ...a, x, y, z };
  };
  const alignedProteinAtoms = secondary.proteinAtoms.map(transformAtom);
  const alignedHetAtoms = secondary.hetAtoms.map(transformAtom);
  const alignedSecondary: ParsedStructure = {
    ...secondary,
    proteinAtoms: alignedProteinAtoms,
    hetAtoms: alignedHetAtoms,
    ligands: secondary.ligands.map((lig) => {
      const atoms = lig.atoms.map(transformAtom);
      return { ...lig, atoms, centroid: meanCoords(atoms) };
    }),
  };

  const pdbLines = [
    `TITLE     ALIGNED ${secondaryMeta.id}`,
    ...alignedProteinAtoms.map(formatPdbAtomLine),
    'END',
  ];
  const alignedSecondaryPdb = `${pdbLines.join('\n')}\n`;

  const secondaryAnalysis = analyzePocket(alignedSecondary, Array.from(primaryLigandAtoms));

  // Build lookup maps for aligned secondary Cα atoms and residue names.
  const secResByChainSeq = new Map<string, { resName: string; resSeq: number; chain: string; ca: AtomRecord | null; atoms: AtomRecord[] }>();
  const secCaList: AtomRecord[] = [];
  for (const a of alignedProteinAtoms) {
    const key = `${a.chain}:${a.resSeq}`;
    let entry = secResByChainSeq.get(key);
    if (!entry) {
      entry = { resName: a.resName, resSeq: a.resSeq, chain: a.chain, ca: null, atoms: [] };
      secResByChainSeq.set(key, entry);
    }
    entry.atoms.push(a);
    if (a.name === 'CA' && !entry.ca) {
      entry.ca = a;
      secCaList.push(a);
    }
  }

  const primCaByRes = new Map<string, AtomRecord>();
  for (const a of primary.proteinAtoms) {
    if (a.name === 'CA') primCaByRes.set(`${a.chain}:${a.resSeq}`, a);
  }

  const pairedResMap = new Map<string, string>();
  const residueDiffs: PocketResidueDiff[] = [];

  for (const pRes of primaryAnalysis.residues) {
    const pKey = `${pRes.chain}:${pRes.resName}${pRes.resSeq}`;
    const pCa = primCaByRes.get(`${pRes.chain}:${pRes.resSeq}`);
    const pAnchor: Vec3 = pCa ? [pCa.x, pCa.y, pCa.z] : pRes.centroid;

    let secMatch: { resName: string; resSeq: number; chain: string; ca: AtomRecord | null; atoms: AtomRecord[] } | undefined;
    if (chosenDelta !== null) {
      const targetSeq = pRes.resSeq + chosenDelta;
      secMatch =
        secResByChainSeq.get(`${bestSecChain}:${targetSeq}`) ??
        secResByChainSeq.get(`${pRes.chain}:${targetSeq}`);
    }
    if (!secMatch) {
      let bestDistSq = 3.5 * 3.5;
      for (const sCa of secCaList) {
        const dSq = distSq3(pAnchor[0], pAnchor[1], pAnchor[2], sCa.x, sCa.y, sCa.z);
        if (dSq <= bestDistSq) {
          bestDistSq = dSq;
          secMatch = secResByChainSeq.get(`${sCa.chain}:${sCa.resSeq}`);
        }
      }
    }

    if (!secMatch) {
      residueDiffs.push({
        resKey: pKey,
        primaryLabel: pRes.label,
        secondaryLabel: null,
        status: 'missing',
        caShiftA: null,
      });
      continue;
    }

    const sAnchor: Vec3 = secMatch.ca ? [secMatch.ca.x, secMatch.ca.y, secMatch.ca.z] : meanCoords(secMatch.atoms);
    const shift = Number(Math.sqrt(distSq3(pAnchor[0], pAnchor[1], pAnchor[2], sAnchor[0], sAnchor[1], sAnchor[2])).toFixed(2));
    const secLabel = `${secMatch.resName}${secMatch.resSeq}`;
    pairedResMap.set(`${pRes.chain}:${pRes.resSeq}`, `${secMatch.chain}:${secMatch.resSeq}`);

    let status: PocketResidueDiff['status'] = 'identical';
    if (secMatch.resName !== pRes.resName) status = 'mutated';
    else if (shift >= 1.5) status = 'shifted';

    residueDiffs.push({
      resKey: pKey,
      primaryLabel: pRes.label,
      secondaryLabel: secLabel,
      status,
      caShiftA: shift,
    });
  }

  // Contact diffs between primary pocket and aligned secondary pocket.
  const secIxKeys = new Map<string, string>();
  for (const ix of secondaryAnalysis.interactions) {
    const k = `${ix.chain}:${ix.resSeq}:${ix.type}`;
    if (!secIxKeys.has(k)) secIxKeys.set(k, ix.detail);
  }

  const matchedSecKeys = new Set<string>();
  const seenPrimContact = new Set<string>();
  const contactDiffs: ContactDiffItem[] = [];

  for (const ix of primaryAnalysis.interactions) {
    const dedup = `${ix.chain}:${ix.resSeq}:${ix.type}`;
    if (seenPrimContact.has(dedup)) continue;
    seenPrimContact.add(dedup);
    const fallbackSecKey = chosenDelta !== null ? `${bestSecChain}:${ix.resSeq + chosenDelta}` : '';
    const pairedSecRes = pairedResMap.get(`${ix.chain}:${ix.resSeq}`) ?? fallbackSecKey;
    const sKey = pairedSecRes ? `${pairedSecRes}:${ix.type}` : '';
    if (sKey && secIxKeys.has(sKey)) {
      matchedSecKeys.add(sKey);
      contactDiffs.push({
        resKey: `${ix.chain}:${ix.resName}${ix.resSeq}`,
        residueLabel: ix.residueLabel,
        type: ix.type,
        status: 'conserved',
        detail: `${ix.detail} (retained)`,
      });
    } else {
      contactDiffs.push({
        resKey: `${ix.chain}:${ix.resName}${ix.resSeq}`,
        residueLabel: ix.residueLabel,
        type: ix.type,
        status: 'lost',
        detail: `${ix.detail} (lost in ${secondaryMeta.id})`,
      });
    }
  }

  const seenSecContact = new Set<string>();
  for (const ix of secondaryAnalysis.interactions) {
    const sKey = `${ix.chain}:${ix.resSeq}:${ix.type}`;
    if (matchedSecKeys.has(sKey) || seenSecContact.has(sKey)) continue;
    seenSecContact.add(sKey);
    contactDiffs.push({
      resKey: `${ix.chain}:${ix.resName}${ix.resSeq}`,
      residueLabel: ix.residueLabel,
      type: ix.type,
      status: ix.type === 'clash' ? 'new_clash' : 'gained',
      detail: ix.type === 'clash' ? `Steric clash at ${ix.distance} A` : `${ix.detail} (new in ${secondaryMeta.id})`,
    });
  }

  const diffOrder: Record<ContactDiffItem['status'], number> = {
    new_clash: 0,
    lost: 1,
    gained: 2,
    conserved: 3,
  };
  contactDiffs.sort((a, b) => diffOrder[a.status] - diffOrder[b.status] || a.residueLabel.localeCompare(b.residueLabel));

  const mutations = residueDiffs.filter((d) => d.status === 'mutated').length;
  const clashes = contactDiffs.filter((d) => d.status === 'new_clash').length;
  const lost = contactDiffs.filter((d) => d.status === 'lost').length;
  const gained = contactDiffs.filter((d) => d.status === 'gained').length;
  const parts = [
    `CA RMSD ${pocketCaRmsd.toFixed(2)} A (${pairedMoving.length} pairs)`,
    `${mutations} mutation${mutations === 1 ? '' : 's'}`,
  ];
  if (clashes > 0) parts.push(`${clashes} new clash${clashes === 1 ? '' : 'es'}`);
  parts.push(`${lost} lost, ${gained} gained`);

  return {
    secondaryId: secondaryMeta.id,
    secondaryTitle: secondaryMeta.title ?? secondary.title,
    alignedSecondaryPdb,
    pocketCaRmsd,
    pairedCaCount: pairedMoving.length,
    residueDiffs,
    contactDiffs,
    secondaryAnalysis,
    summary: parts.join(' · '),
  };
}

// ─── 4. PAE Matrix Parser (AF DB, AF3, Boltz-2) ──────────────────────────────

export interface ParsedPAEMatrix {
  size: number;
  fullLength: number;
  grid: number[][];
  meanPae: number;
  maxPae: number;
  chainBreaks: number[];
}

function isNumberMatrix(v: unknown): v is number[][] {
  return (
    Array.isArray(v) &&
    v.length > 0 &&
    Array.isArray(v[0]) &&
    v[0].length > 0 &&
    typeof v[0][0] === 'number'
  );
}

function extractChainBreaks(ids: unknown, fullLength: number): number[] {
  if (!Array.isArray(ids) || ids.length < 2) return [];
  const breaks: number[] = [];
  const limit = Math.min(ids.length, fullLength);
  for (let i = 1; i < limit; i++) {
    if (String(ids[i]) !== String(ids[i - 1])) {
      breaks.push(i);
    }
  }
  return breaks;
}

function extractPaePayload(input: unknown): { matrix: number[][]; rawBreaks: number[] } | null {
  if (Array.isArray(input)) {
    const first = input[0];
    if (first && typeof first === 'object' && !Array.isArray(first)) {
      const rec = first as Record<string, unknown>;
      if (isNumberMatrix(rec.predicted_aligned_error)) {
        const m = rec.predicted_aligned_error;
        return { matrix: m, rawBreaks: extractChainBreaks(rec.token_chain_ids ?? rec.chain_ids, m.length) };
      }
      if (isNumberMatrix(rec.pae)) {
        const m = rec.pae;
        return { matrix: m, rawBreaks: extractChainBreaks(rec.token_chain_ids ?? rec.chain_ids, m.length) };
      }
    }
    return null;
  }

  if (!input || typeof input !== 'object') return null;
  const obj = input as Record<string, unknown>;
  const direct = obj.predicted_aligned_error ?? obj.pae ?? obj.pae_matrix;
  if (isNumberMatrix(direct)) {
    return {
      matrix: direct,
      rawBreaks: extractChainBreaks(obj.token_chain_ids ?? obj.chain_ids, direct.length),
    };
  }
  if (obj.confidence_scores && typeof obj.confidence_scores === 'object') {
    const cs = obj.confidence_scores as Record<string, unknown>;
    if (isNumberMatrix(cs.pae)) {
      return {
        matrix: cs.pae,
        rawBreaks: extractChainBreaks(cs.token_chain_ids ?? obj.token_chain_ids, cs.pae.length),
      };
    }
  }
  return null;
}

export function parsePAEMatrix(raw: string | unknown, maxSize = 64): ParsedPAEMatrix | null {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }

  const extracted = extractPaePayload(parsed);
  if (!extracted) return null;

  const { matrix, rawBreaks } = extracted;
  const fullLength = matrix.length;
  const targetSize = Math.max(1, Math.min(maxSize, fullLength));

  let sum = 0;
  let count = 0;
  let maxPae = 0;
  for (let r = 0; r < fullLength; r++) {
    const row = matrix[r];
    if (!Array.isArray(row)) continue;
    const cols = Math.min(fullLength, row.length);
    for (let c = 0; c < cols; c++) {
      const val = row[c];
      if (typeof val !== 'number' || !Number.isFinite(val)) continue;
      sum += val;
      count++;
      if (val > maxPae) maxPae = val;
    }
  }

  const grid: number[][] = [];
  for (let bi = 0; bi < targetSize; bi++) {
    const r0 = Math.floor((bi * fullLength) / targetSize);
    const r1 = Math.max(r0 + 1, Math.floor(((bi + 1) * fullLength) / targetSize));
    const outRow: number[] = [];
    for (let bj = 0; bj < targetSize; bj++) {
      const c0 = Math.floor((bj * fullLength) / targetSize);
      const c1 = Math.max(c0 + 1, Math.floor(((bj + 1) * fullLength) / targetSize));
      let bSum = 0;
      let bCount = 0;
      for (let r = r0; r < r1 && r < fullLength; r++) {
        const row = matrix[r];
        if (!Array.isArray(row)) continue;
        for (let c = c0; c < c1 && c < row.length; c++) {
          const val = row[c];
          if (typeof val === 'number' && Number.isFinite(val)) {
            bSum += val;
            bCount++;
          }
        }
      }
      outRow.push(bCount > 0 ? Number((bSum / bCount).toFixed(2)) : 0);
    }
    grid.push(outRow);
  }

  const breakSet = new Set<number>();
  for (const idx of rawBreaks) {
    const mapped = Math.round((idx / fullLength) * targetSize);
    if (mapped > 0 && mapped < targetSize) breakSet.add(mapped);
  }
  const chainBreaks = Array.from(breakSet).sort((a, b) => a - b);

  return {
    size: targetSize,
    fullLength,
    grid,
    meanPae: count > 0 ? Number((sum / count).toFixed(2)) : 0,
    maxPae: Number(maxPae.toFixed(2)),
    chainBreaks,
  };
}

// ─── 5. PyMOL Publication .pml Script Generator ──────────────────────────────

export interface PyMOLScriptOptions {
  structureId: string;
  isLocalFile?: boolean;
  ligandResName?: string | null;
  ligandChain?: string | null;
  ligandResSeq?: number | null;
  analysis?: PocketAnalysis | null;
  surfaceMode?: string;
}

function sanitizePmlToken(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._-]/g, '');
}

export function buildPyMOLScript(options: PyMOLScriptOptions): string {
  const safeId = options.structureId.replace(/[\r\n;]/g, '').trim() || 'structure';
  const loadCmd = options.isLocalFile
    ? `load "${safeId.replace(/"/g, '\\"')}"`
    : `fetch ${sanitizePmlToken(safeId).toUpperCase()}, async=0`;

  const ligParts: string[] = [];
  if (options.ligandResName) ligParts.push(`resn ${sanitizePmlToken(options.ligandResName)}`);
  if (options.ligandChain) ligParts.push(`chain ${sanitizePmlToken(options.ligandChain)}`);
  if (options.ligandResSeq !== undefined && options.ligandResSeq !== null && Number.isFinite(options.ligandResSeq)) {
    ligParts.push(`resi ${Math.round(options.ligandResSeq)}`);
  }
  const ligSelector = ligParts.length > 0 ? ligParts.join(' and ') : 'organic';

  const lines: string[] = [
    `# ParetoMol publication PyMOL script for ${safeId}`,
    loadCmd,
    'remove solvent',
    'bg_color black',
    'set ray_opaque_background, 1',
    'set depth_cue, 1',
    'set fog_start, 0.5',
    'set antialias, 2',
    'set ray_shadow, 0',
    'set spec_reflect, 0.2',
    'set cartoon_fancy_helices, 1',
    'set stick_radius, 0.18',
    'hide everything',
    'show cartoon, polymer.protein',
    'color grey60, polymer.protein',
    `select ligand, ${ligSelector}`,
    'show sticks, ligand',
    'util.cbac ligand',
  ];

  const analysis = options.analysis ?? null;
  if (analysis && analysis.residues.length > 0) {
    const resSelectors = analysis.residues.map(
      (r) => `(chain ${sanitizePmlToken(r.chain)} and resi ${Math.round(r.resSeq)})`,
    );
    lines.push(`select pocket, ${resSelectors.join(' or ')}`);
    lines.push('show sticks, pocket');
    lines.push('color grey80, pocket and elem C');

    const surfaceMode = (options.surfaceMode ?? 'translucent').toLowerCase();
    if (surfaceMode !== 'none' && surfaceMode !== 'off') {
      lines.push('create pocket_surf, pocket');
      lines.push('show surface, pocket_surf');
      lines.push('set transparency, 0.55, pocket_surf');
      if (surfaceMode === 'hydrophobic') {
        lines.push('color yelloworange, pocket_surf');
      } else if (surfaceMode === 'electrostatic') {
        lines.push('color marine, pocket_surf');
      } else {
        lines.push('color slate, pocket_surf');
      }
    }

    const polarIx = analysis.interactions.filter(
      (ix) => ix.type === 'hbond' || ix.type === 'water_bridge' || ix.type === 'salt_bridge',
    );
    let distCount = 0;
    for (const ix of polarIx.slice(0, 16)) {
      distCount++;
      const pSel = `chain ${sanitizePmlToken(ix.chain)} and resi ${Math.round(ix.resSeq)} and name ${sanitizePmlToken(ix.proteinAtom)}`;
      const objName = `${ix.type}_${distCount}`;
      const color = ix.type === 'salt_bridge' ? 'tv_orange' : ix.type === 'water_bridge' ? 'skyblue' : 'tv_yellow';
      lines.push(`distance ${objName}, (${pSel}), (ligand), 4.0`);
      lines.push(`color ${color}, ${objName}`);
    }
    if (distCount > 0) {
      lines.push('hide labels, hbond_* or water_bridge_* or salt_bridge_*');
      lines.push('set dash_gap, 0.35');
      lines.push('set dash_width, 2.2');
    }
  }

  lines.push('zoom ligand, 8');
  lines.push('deselect');
  return `${lines.join('\n')}\n`;
}

// ─── 6. BYO Boltz-2 Live Endpoint Runner ─────────────────────────────────────

export interface BoltzEndpointConfig {
  url: string;
  apiKey?: string;
  format: 'auto' | 'custom' | 'nim';
}

export interface BoltzRunRequest {
  sequence: string;
  ligandSmiles: string;
  ligandName: string;
  pocketResidues?: { chain: string; resSeq: number }[];
}

export interface BoltzRunResponse {
  cifOrPdb: string;
  format: 'cif' | 'pdb';
  metrics: {
    pIC50?: number;
    affinityProb?: number;
    ipTM?: number;
    pTM?: number;
    pLDDT?: number;
  };
  pae: ParsedPAEMatrix | null;
}

export interface BoltzEndpointValidation {
  valid: boolean;
  normalizedUrl: string | null;
  error: string | null;
}

export function validateBoltzEndpoint(url: string): BoltzEndpointValidation {
  const sanitized = sanitizeHttpUrl(url);
  if (!sanitized) {
    return {
      valid: false,
      normalizedUrl: null,
      error: 'Endpoint URL must use https:// (or http://localhost / http://127.0.0.1 for local servers) without credentials.',
    };
  }
  return { valid: true, normalizedUrl: sanitized, error: null };
}

function asFinite(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function scalePlddt(val: number): number {
  return Number((val <= 1 ? val * 100 : val).toFixed(1));
}

function extractBoltzStructure(obj: Record<string, unknown>): { text: string; format: 'cif' | 'pdb' } | null {
  const structures = obj.structures;
  if (Array.isArray(structures) && structures[0] && typeof structures[0] === 'object') {
    const first = structures[0] as Record<string, unknown>;
    const body = typeof first.structure === 'string' ? first.structure : null;
    if (body) {
      const fmtHint = String(first.format ?? '').toLowerCase();
      const format: 'cif' | 'pdb' =
        fmtHint === 'pdb' || (!fmtHint.includes('cif') && /^ATOM\s/m.test(body)) ? 'pdb' : 'cif';
      return { text: body, format };
    }
  }
  const cifField = obj.mmcif ?? obj.cif ?? obj.output_cif;
  if (typeof cifField === 'string' && cifField.trim()) {
    return { text: cifField, format: 'cif' };
  }
  const pdbField = obj.pdb ?? obj.output_pdb;
  if (typeof pdbField === 'string' && pdbField.trim()) {
    return { text: pdbField, format: 'pdb' };
  }
  const generic = obj.structure;
  if (typeof generic === 'string' && generic.trim()) {
    const isCif = generic.includes('_atom_site.') || /^data_/m.test(generic.slice(0, 400));
    return { text: generic, format: isCif ? 'cif' : 'pdb' };
  }
  return null;
}

export async function runBoltz2Endpoint(
  config: BoltzEndpointConfig,
  request: BoltzRunRequest,
): Promise<BoltzRunResponse> {
  if (isStrictOfflineMode()) {
    throw new Error('Strict offline mode blocks BYO Boltz-2 endpoint requests. Disable strict offline mode to run remote predictions.');
  }

  const validation = validateBoltzEndpoint(config.url);
  if (!validation.valid || !validation.normalizedUrl) {
    throw new Error(validation.error ?? 'Invalid Boltz-2 endpoint URL.');
  }

  const url = validation.normalizedUrl;
  const useNim =
    config.format === 'nim' ||
    (config.format === 'auto' && /nvidia\.com|\/biology\/mit\/boltz2/i.test(url));

  const cleanSeq = request.sequence.replace(/\s+/g, '').toUpperCase();
  const payload: Record<string, unknown> = useNim
    ? {
        polymers: [{ molecule_type: 'protein', sequence: cleanSeq }],
        ligands: [{ smiles: request.ligandSmiles, id: 'LIG', predict_affinity: true }],
        ...(request.pocketResidues && request.pocketResidues.length > 0
          ? {
              constraints: [
                {
                  constraint_type: 'pocket',
                  binder: 'LIG',
                  contacts: request.pocketResidues.map((r) => [r.chain, r.resSeq]),
                },
              ],
            }
          : {}),
      }
    : {
        name: request.ligandName,
        sequence: cleanSeq,
        smiles: request.ligandSmiles,
        ...(request.pocketResidues && request.pocketResidues.length > 0
          ? { pocket_residues: request.pocketResidues }
          : {}),
      };

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = config.apiKey?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;

  const resp = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    throw new Error(`Boltz-2 endpoint request failed (HTTP ${resp.status}).`);
  }

  const rawJson: unknown = await resp.json();
  if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) {
    throw new Error('Boltz-2 endpoint returned an invalid JSON response.');
  }
  const obj = rawJson as Record<string, unknown>;
  const extracted = extractBoltzStructure(obj);
  if (!extracted) {
    throw new Error('Boltz-2 endpoint response did not include CIF or PDB coordinates.');
  }

  const confScores =
    obj.confidence_scores && typeof obj.confidence_scores === 'object' && !Array.isArray(obj.confidence_scores)
      ? (obj.confidence_scores as Record<string, unknown>)
      : obj;

  const metrics: BoltzRunResponse['metrics'] = {};
  const explicitPic50 = asFinite(obj.pIC50) ?? asFinite(obj.pic50) ?? asFinite(confScores.pIC50);
  const affPred = asFinite(obj.affinity_pred_value) ?? asFinite(confScores.affinity_pred_value);
  if (explicitPic50 !== undefined) metrics.pIC50 = Number(explicitPic50.toFixed(2));
  else if (affPred !== undefined) metrics.pIC50 = Number((6 - affPred).toFixed(2));

  const affProb =
    asFinite(obj.affinity_probability_binary) ??
    asFinite(obj.affinity_prob) ??
    asFinite(obj.binding_confidence) ??
    asFinite(confScores.affinity_probability_binary);
  if (affProb !== undefined) metrics.affinityProb = Number(affProb.toFixed(3));

  const iptm = asFinite(obj.ligand_iptm) ?? asFinite(obj.iptm) ?? asFinite(confScores.ligand_iptm) ?? asFinite(confScores.iptm);
  if (iptm !== undefined) metrics.ipTM = Number(iptm.toFixed(3));

  const ptm = asFinite(obj.ptm) ?? asFinite(confScores.ptm);
  if (ptm !== undefined) metrics.pTM = Number(ptm.toFixed(3));

  const plddt = asFinite(obj.complex_plddt) ?? asFinite(obj.plddt) ?? asFinite(confScores.complex_plddt) ?? asFinite(confScores.plddt);
  if (plddt !== undefined) metrics.pLDDT = scalePlddt(plddt);

  return {
    cifOrPdb: extracted.text,
    format: extracted.format,
    metrics,
    pae: parsePAEMatrix(obj),
  };
}
