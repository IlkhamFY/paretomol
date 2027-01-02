import type {
  AtomRecord,
  InteractionType,
  ParsedStructure,
  PocketAnalysis,
} from './proteinPocket';

type Vec3 = [number, number, number];

export interface GrowCavity {
  id: string;
  centroid: [number, number, number];
  volumeA3: number;
  voxelPoints: [number, number, number][];
  character: 'hydrophobic' | 'polar' | 'mixed';
  nearestLigandAtom: {
    name: string;
    serial: number;
    element: string;
    pos: [number, number, number];
    distance: number;
  };
  nearbyResidues: string[];
  estimatedHeavyAtoms: number;
  hint: string;
}

export interface AtomContribution {
  atomName: string;
  serial: number;
  element: string;
  pos: [number, number, number];
  score: number;
  radius: number;
  tone: 'favorable' | 'neutral' | 'penalty';
  reason: string;
}

export interface AtomScoreSummary {
  atoms: AtomContribution[];
  netScore: number;
  favorableCount: number;
  penaltyCount: number;
  unsatisfiedPolarCount: number;
}

export interface PoseCheckItem {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export interface PosePlausibilityAudit {
  overallPass: boolean;
  passCount: number;
  totalChecks: number;
  checks: PoseCheckItem[];
  unsatisfiedPolarCount: number;
  le: number | null;
  lle: number | null;
  burialPct: number;
}

export interface DetectedPocket {
  id: string;
  label: string;
  centroid: [number, number, number];
  boxSize: [number, number, number];
  volumeA3: number;
  enclosure: number;
  hydrophobicFraction: number;
  meanPLDDT: number | null;
  druggabilityScore: number;
  tier: 'Druggable' | 'Moderate' | 'Difficult';
  residues: { chain: string; resName: string; resSeq: number; label: string }[];
  voxelPoints: [number, number, number][];
}

const VDW_RADIUS: Record<string, number> = {
  H: 1.2,
  C: 1.7,
  N: 1.55,
  O: 1.52,
  S: 1.8,
  P: 1.8,
  F: 1.47,
  CL: 1.75,
  BR: 1.85,
  I: 1.98,
};

const HYDROPHOBIC_RESIDUES = new Set([
  'ALA',
  'VAL',
  'LEU',
  'ILE',
  'MET',
  'PHE',
  'TRP',
  'PRO',
  'TYR',
]);

const POLAR_RESIDUES = new Set([
  'SER',
  'THR',
  'ASN',
  'GLN',
  'ASP',
  'GLU',
  'LYS',
  'ARG',
  'HIS',
  'CYS',
  'TYR',
]);

const POLAR_ATOM_ELEMENTS = new Set(['N', 'O']);
const PROTEIN_POLAR_ELEMENTS = new Set(['N', 'O', 'S']);
const APOLAR_LIGAND_ELEMENTS = new Set(['C', 'S', 'CL', 'BR', 'I', 'F']);
const POLAR_CONTACT_TYPES = new Set<InteractionType>([
  'hbond',
  'salt_bridge',
  'water_bridge',
  'covalent',
]);
const CARDINAL_DIRS: ReadonlyArray<Vec3> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

const INV_SQRT3 = 1 / Math.sqrt(3);
const RAY_DIRS_14: ReadonlyArray<Vec3> = [
  ...CARDINAL_DIRS,
  [INV_SQRT3, INV_SQRT3, INV_SQRT3],
  [INV_SQRT3, INV_SQRT3, -INV_SQRT3],
  [INV_SQRT3, -INV_SQRT3, INV_SQRT3],
  [INV_SQRT3, -INV_SQRT3, -INV_SQRT3],
  [-INV_SQRT3, INV_SQRT3, INV_SQRT3],
  [-INV_SQRT3, INV_SQRT3, -INV_SQRT3],
  [-INV_SQRT3, -INV_SQRT3, INV_SQRT3],
  [-INV_SQRT3, -INV_SQRT3, -INV_SQRT3],
];

const NEIGHBORS_6: ReadonlyArray<readonly [number, number, number]> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

function vdwRadius(elem: string): number {
  return VDW_RADIUS[elem.toUpperCase()] ?? 1.7;
}

function round(val: number, digits = 2): number {
  const factor = Math.pow(10, digits);
  return Math.round(val * factor) / factor;
}

function clamp01(val: number): number {
  if (val < 0) return 0;
  if (val > 1) return 1;
  return val;
}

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

function dist3(a: Vec3, b: Vec3): number {
  return Math.sqrt(distSq(a[0], a[1], a[2], b[0], b[1], b[2]));
}

function isHeavy(atom: AtomRecord): boolean {
  const e = atom.element.toUpperCase();
  return e !== 'H' && e !== 'D';
}

function meanPoints(pts: Vec3[]): Vec3 {
  if (pts.length === 0) return [0, 0, 0];
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (const p of pts) {
    sx += p[0];
    sy += p[1];
    sz += p[2];
  }
  const n = pts.length;
  return [sx / n, sy / n, sz / n];
}

function subsamplePoints(pts: Vec3[], maxCount: number): Vec3[] {
  if (pts.length <= maxCount) {
    return pts.map((p) => [round(p[0], 2), round(p[1], 2), round(p[2], 2)]);
  }
  const out: Vec3[] = [];
  const stride = pts.length / maxCount;
  for (let i = 0; i < maxCount; i++) {
    const p = pts[Math.min(pts.length - 1, Math.floor(i * stride))];
    out.push([round(p[0], 2), round(p[1], 2), round(p[2], 2)]);
  }
  return out;
}

interface SpatialHash {
  atoms: AtomRecord[];
  cellSize: number;
  originX: number;
  originY: number;
  originZ: number;
  buckets: Map<number, number[]>;
}

function cellKey(ix: number, iy: number, iz: number): number {
  return ((ix + 256) & 0x3ff) | (((iy + 256) & 0x3ff) << 10) | (((iz + 256) & 0x3ff) << 20);
}

function buildSpatialHash(atoms: AtomRecord[], cellSize: number): SpatialHash {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  for (const a of atoms) {
    if (a.x < minX) minX = a.x;
    if (a.y < minY) minY = a.y;
    if (a.z < minZ) minZ = a.z;
  }
  const originX = Number.isFinite(minX) ? minX : 0;
  const originY = Number.isFinite(minY) ? minY : 0;
  const originZ = Number.isFinite(minZ) ? minZ : 0;
  const buckets = new Map<number, number[]>();
  const inv = 1 / cellSize;
  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i];
    const k = cellKey(
      Math.floor((a.x - originX) * inv),
      Math.floor((a.y - originY) * inv),
      Math.floor((a.z - originZ) * inv),
    );
    const list = buckets.get(k);
    if (list) list.push(i);
    else buckets.set(k, [i]);
  }
  return { atoms, cellSize, originX, originY, originZ, buckets };
}

function forEachInRadius(
  hash: SpatialHash,
  x: number,
  y: number,
  z: number,
  radius: number,
  cb: (atom: AtomRecord, dSq: number) => void,
): void {
  const inv = 1 / hash.cellSize;
  const cx = Math.floor((x - hash.originX) * inv);
  const cy = Math.floor((y - hash.originY) * inv);
  const cz = Math.floor((z - hash.originZ) * inv);
  const span = Math.ceil(radius * inv);
  const rSq = radius * radius;
  for (let ix = cx - span; ix <= cx + span; ix++) {
    for (let iy = cy - span; iy <= cy + span; iy++) {
      for (let iz = cz - span; iz <= cz + span; iz++) {
        const list = hash.buckets.get(cellKey(ix, iy, iz));
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const atom = hash.atoms[list[k]];
          const d2 = distSq(x, y, z, atom.x, atom.y, atom.z);
          if (d2 <= rSq) cb(atom, d2);
        }
      }
    }
  }
}

export function computeEmptySpace(
  structure: ParsedStructure,
  ligandAtoms: AtomRecord[],
): GrowCavity[] {
  const heavyLigand = ligandAtoms.filter(isHeavy);
  if (heavyLigand.length === 0 || structure.proteinAtoms.length === 0) return [];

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

  const pad = 4.2;
  minX -= pad;
  minY -= pad;
  minZ -= pad;
  maxX += pad;
  maxY += pad;
  maxZ += pad;

  const wx = Math.max(1, maxX - minX);
  const wy = Math.max(1, maxY - minY);
  const wz = Math.max(1, maxZ - minZ);
  let step = 0.9;
  const maxPoints = 20000;
  let nx = Math.floor(wx / step) + 1;
  let ny = Math.floor(wy / step) + 1;
  let nz = Math.floor(wz / step) + 1;
  if (nx * ny * nz > maxPoints) {
    step = Math.max(0.9, Math.cbrt((wx * wy * wz) / maxPoints));
    nx = Math.max(1, Math.floor(wx / step) + 1);
    ny = Math.max(1, Math.floor(wy / step) + 1);
    nz = Math.max(1, Math.floor(wz / step) + 1);
    while (nx * ny * nz > maxPoints) {
      step *= 1.05;
      nx = Math.max(1, Math.floor(wx / step) + 1);
      ny = Math.max(1, Math.floor(wy / step) + 1);
      nz = Math.max(1, Math.floor(wz / step) + 1);
    }
  }

  const protPad = 10.0;
  const nearProtein = structure.proteinAtoms.filter(
    (p) =>
      isHeavy(p) &&
      p.x >= minX - protPad &&
      p.x <= maxX + protPad &&
      p.y >= minY - protPad &&
      p.y <= maxY + protPad &&
      p.z >= minZ - protPad &&
      p.z <= maxZ + protPad,
  );
  if (nearProtein.length === 0) return [];

  const hash = buildSpatialHash(nearProtein, 3.6);
  const total = nx * ny * nz;
  const slice = nx * ny;
  const valid = new Uint8Array(total);
  const ligClearance = heavyLigand.map((l) => {
    const r = vdwRadius(l.element) + 0.75;
    return r * r;
  });

  const rayHitDistSq = 2.4 * 2.4;
  const rayMaxLen = 9.5;
  const shellRadius = 6.8;

  for (let iz = 0; iz < nz; iz++) {
    const z = minZ + iz * step;
    for (let iy = 0; iy < ny; iy++) {
      const y = minY + iy * step;
      for (let ix = 0; ix < nx; ix++) {
        const x = minX + ix * step;

        let minLigSq = Infinity;
        let blockedByLig = false;
        for (let li = 0; li < heavyLigand.length; li++) {
          const l = heavyLigand[li];
          const d2 = distSq(x, y, z, l.x, l.y, l.z);
          if (d2 < ligClearance[li]) {
            blockedByLig = true;
            break;
          }
          if (d2 < minLigSq) minLigSq = d2;
        }
        if (blockedByLig || minLigSq < 2.2 * 2.2 || minLigSq > 5.6 * 5.6) continue;

        let blockedByProt = false;
        forEachInRadius(hash, x, y, z, 3.5, (p, d2) => {
          if (blockedByProt) return;
          const minR = vdwRadius(p.element) + 1.35;
          if (d2 < minR * minR) blockedByProt = true;
        });
        if (blockedByProt) continue;

        let rayHits = 0;
        let nearCount = 0;
        let sumDx = 0;
        let sumDy = 0;
        let sumDz = 0;
        const vecs: Vec3[] = [];
        let hitPX = false;
        let hitNX = false;
        let hitPY = false;
        let hitNY = false;
        let hitPZ = false;
        let hitNZ = false;

        forEachInRadius(hash, x, y, z, rayMaxLen, (p, d2) => {
          const dx = p.x - x;
          const dy = p.y - y;
          const dz = p.z - z;
          if (d2 <= shellRadius * shellRadius) {
            nearCount++;
            sumDx += dx;
            sumDy += dy;
            sumDz += dz;
            vecs.push([dx, dy, dz]);
          }
          if (!hitPX && dx > 0 && dx <= rayMaxLen && dy * dy + dz * dz <= rayHitDistSq) {
            hitPX = true;
          }
          if (!hitNX && dx < 0 && -dx <= rayMaxLen && dy * dy + dz * dz <= rayHitDistSq) {
            hitNX = true;
          }
          if (!hitPY && dy > 0 && dy <= rayMaxLen && dx * dx + dz * dz <= rayHitDistSq) {
            hitPY = true;
          }
          if (!hitNY && dy < 0 && -dy <= rayMaxLen && dx * dx + dz * dz <= rayHitDistSq) {
            hitNY = true;
          }
          if (!hitPZ && dz > 0 && dz <= rayMaxLen && dx * dx + dy * dy <= rayHitDistSq) {
            hitPZ = true;
          }
          if (!hitNZ && dz < 0 && -dz <= rayMaxLen && dx * dx + dy * dy <= rayHitDistSq) {
            hitNZ = true;
          }
        });

        if (hitPX) rayHits++;
        if (hitNX) rayHits++;
        if (hitPY) rayHits++;
        if (hitNY) rayHits++;
        if (hitPZ) rayHits++;
        if (hitNZ) rayHits++;

        let oppositeHemispheres = false;
        if (rayHits === 3 && nearCount >= 8) {
          const mLen = Math.sqrt(sumDx * sumDx + sumDy * sumDy + sumDz * sumDz);
          if (mLen < 1e-3) {
            oppositeHemispheres = true;
          } else {
            const mx = sumDx / mLen;
            const my = sumDy / mLen;
            const mz = sumDz / mLen;
            for (const v of vecs) {
              const vLen = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
              if (vLen > 0.1 && (v[0] * mx + v[1] * my + v[2] * mz) / vLen < -0.3) {
                oppositeHemispheres = true;
                break;
              }
            }
          }
        }

        if (rayHits >= 4 || oppositeHemispheres) {
          valid[iz * slice + iy * nx + ix] = 1;
        }
      }
    }
  }

  const visited = new Uint8Array(total);
  const clusters: Vec3[][] = [];
  const queue: number[] = [];

  for (let idx = 0; idx < total; idx++) {
    if (!valid[idx] || visited[idx]) continue;
    visited[idx] = 1;
    queue.length = 0;
    queue.push(idx);
    const pts: Vec3[] = [];
    for (let head = 0; head < queue.length; head++) {
      const curr = queue[head];
      const iz = Math.floor(curr / slice);
      const rem = curr - iz * slice;
      const iy = Math.floor(rem / nx);
      const ix = rem - iy * nx;
      pts.push([minX + ix * step, minY + iy * step, minZ + iz * step]);

      for (const [dx, dy, dz] of NEIGHBORS_6) {
        const jx = ix + dx;
        const jy = iy + dy;
        const jz = iz + dz;
        if (jx < 0 || jx >= nx || jy < 0 || jy >= ny || jz < 0 || jz >= nz) continue;
        const nIdx = jz * slice + jy * nx + jx;
        if (valid[nIdx] && !visited[nIdx]) {
          visited[nIdx] = 1;
          queue.push(nIdx);
        }
      }
    }
    if (pts.length >= 4) clusters.push(pts);
  }

  const voxelVol = step * step * step;
  const cavities: GrowCavity[] = clusters
    .filter((pts) => pts.length * voxelVol >= 28)
    .map((pts) => {
    const volumeA3 = round(pts.length * voxelVol, 1);
    const rawCentroid = meanPoints(pts);
    const centroid: Vec3 = [
      round(rawCentroid[0], 2),
      round(rawCentroid[1], 2),
      round(rawCentroid[2], 2),
    ];

    let bestLig = heavyLigand[0];
    let bestLigDistSq = Infinity;
    for (const p of pts) {
      for (const l of heavyLigand) {
        const d2 = distSq(p[0], p[1], p[2], l.x, l.y, l.z);
        if (d2 < bestLigDistSq) {
          bestLigDistSq = d2;
          bestLig = l;
        }
      }
    }

    const resDistMap = new Map<string, { label: string; minD2: number; resName: string }>();
    let hydAtoms = 0;
    let polAtoms = 0;
    const seenAtoms = new Set<AtomRecord>();
    const sampleForEnv = pts.length > 24 ? subsamplePoints(pts, 24) : pts;
    for (const p of sampleForEnv) {
      forEachInRadius(hash, p[0], p[1], p[2], 5.2, (a, d2) => {
        if (!seenAtoms.has(a)) {
          seenAtoms.add(a);
          if (PROTEIN_POLAR_ELEMENTS.has(a.element.toUpperCase())) polAtoms++;
          else if (HYDROPHOBIC_RESIDUES.has(a.resName)) hydAtoms++;
        }
        const key = `${a.chain}:${a.resName}${a.resSeq}`;
        const prev = resDistMap.get(key);
        if (!prev || d2 < prev.minD2) {
          resDistMap.set(key, {
            label: `${a.resName}${a.resSeq}`,
            minD2: d2,
            resName: a.resName,
          });
        }
      });
    }

    const nearbyEntries = Array.from(resDistMap.values()).sort((a, b) => a.minD2 - b.minD2);
    const nearbyResidues = nearbyEntries.slice(0, 8).map((e) => e.label);

    const totalEnv = hydAtoms + polAtoms;
    let character: GrowCavity['character'] = 'mixed';
    if (totalEnv > 0) {
      const hydFrac = hydAtoms / totalEnv;
      const polFrac = polAtoms / totalEnv;
      if (hydFrac >= 0.65) character = 'hydrophobic';
      else if (polFrac >= 0.6) character = 'polar';
    }

    const estimatedHeavyAtoms = Math.max(1, Math.round(volumeA3 / 18));
    const targetPhrase = nearbyResidues.slice(0, 2).join('/') || 'pocket wall';
    const charWord =
      character === 'hydrophobic'
        ? 'lipophilic'
        : character === 'polar'
          ? 'polar'
          : 'mixed';
    const hint = `Grow ~${estimatedHeavyAtoms} ${charWord} heavy atoms from ${bestLig.name} toward ${targetPhrase}.`;

    return {
      id: '',
      centroid,
      volumeA3,
      voxelPoints: subsamplePoints(pts, 14),
      character,
      nearestLigandAtom: {
        name: bestLig.name,
        serial: bestLig.serial,
        element: bestLig.element,
        pos: [round(bestLig.x, 2), round(bestLig.y, 2), round(bestLig.z, 2)],
        distance: round(Math.sqrt(bestLigDistSq), 2),
      },
      nearbyResidues,
      estimatedHeavyAtoms,
      hint,
    };
  });

  cavities.sort((a, b) => b.volumeA3 - a.volumeA3);
  return cavities.slice(0, 4).map((c, idx) => ({ ...c, id: `cavity-${idx + 1}` }));
}

export function computeAtomContributions(
  structure: ParsedStructure,
  ligandAtoms: AtomRecord[],
  analysis: PocketAnalysis,
): AtomScoreSummary {
  const heavyLigand = ligandAtoms.filter(isHeavy);
  if (heavyLigand.length === 0) {
    return {
      atoms: [],
      netScore: 0,
      favorableCount: 0,
      penaltyCount: 0,
      unsatisfiedPolarCount: 0,
    };
  }

  const heavyProtein = structure.proteinAtoms.filter(isHeavy);
  const hash = buildSpatialHash(heavyProtein, 4.0);
  const crystalWaters = structure.hetAtoms.filter(
    (a) => (a.resName === 'HOH' || a.resName === 'WAT' || a.resName === 'DOD') && a.element.toUpperCase() === 'O',
  );

  const perAtomInteractions: Array<Array<{ type: InteractionType; detail: string }>> =
    heavyLigand.map(() => []);

  for (const ix of analysis.interactions) {
    let targetIdx = -1;
    let bestD = Infinity;
    const isRingIx = ix.type === 'pi_stack' || ix.type === 'cation_pi';
    for (let i = 0; i < heavyLigand.length; i++) {
      const l = heavyLigand[i];
      const d = dist3([l.x, l.y, l.z], ix.lPos);
      if (isRingIx) {
        if (d <= 2.2 && d < bestD) {
          bestD = d;
          targetIdx = i;
        }
        continue;
      }
      if (l.name === ix.ligandAtom && d <= 0.35 && d < bestD) {
        bestD = d;
        targetIdx = i;
      }
    }
    if (targetIdx < 0) {
      for (let i = 0; i < heavyLigand.length; i++) {
        const l = heavyLigand[i];
        const d = dist3([l.x, l.y, l.z], ix.lPos);
        if (d <= (isRingIx ? 2.5 : 0.4) && d < bestD) {
          bestD = d;
          targetIdx = i;
        }
      }
    }
    if (targetIdx >= 0) {
      perAtomInteractions[targetIdx].push({ type: ix.type, detail: ix.detail });
    }
  }

  let netScore = 0;
  let favorableCount = 0;
  let penaltyCount = 0;
  let unsatisfiedPolarCount = 0;
  const atoms: AtomContribution[] = [];

  for (let i = 0; i < heavyLigand.length; i++) {
    const l = heavyLigand[i];
    const elem = l.element.toUpperCase();
    const ixList = perAtomInteractions[i];
    let score = 0;
    let polarContactCount = 0;
    let clashCount = 0;
    const reasons: string[] = [];

    for (const ix of ixList) {
      if (POLAR_CONTACT_TYPES.has(ix.type)) polarContactCount++;
      if (ix.type === 'hbond') {
        score += 1.8;
        reasons.push('H-bond (+1.8)');
      } else if (ix.type === 'salt_bridge') {
        score += 2.2;
        reasons.push('Salt bridge (+2.2)');
      } else if (ix.type === 'covalent') {
        score += 2.0;
        reasons.push('Covalent (+2.0)');
      } else if (ix.type === 'water_bridge') {
        score += 1.1;
        reasons.push('Water bridge (+1.1)');
      } else if (ix.type === 'pi_stack') {
        score += 1.2;
        reasons.push('Pi-stack (+1.2)');
      } else if (ix.type === 'cation_pi') {
        score += 1.2;
        reasons.push('Cation-pi (+1.2)');
      } else if (ix.type === 'halogen') {
        score += 1.0;
        reasons.push('Halogen (+1.0)');
      } else if (ix.type === 'clash') {
        clashCount++;
      }
    }

    if (clashCount > 0) {
      const pen = -2.5 * clashCount;
      score += pen;
      reasons.push(`${clashCount} clash${clashCount > 1 ? 'es' : ''} (${round(pen, 1)})`);
    }

    let nearProtHeavy = 0;
    let nearProtPolar = 0;
    let nHyd = 0;
    let sumUx = 0;
    let sumUy = 0;
    let sumUz = 0;
    forEachInRadius(hash, l.x, l.y, l.z, 5.2, (p, d2) => {
      nearProtHeavy++;
      const d = Math.sqrt(d2);
      if (d > 1e-4) {
        sumUx += (p.x - l.x) / d;
        sumUy += (p.y - l.y) / d;
        sumUz += (p.z - l.z) / d;
      }
      const pElem = p.element.toUpperCase();
      if (PROTEIN_POLAR_ELEMENTS.has(pElem)) nearProtPolar++;
      if (
        d2 <= 4.3 * 4.3 &&
        pElem === 'C' &&
        HYDROPHOBIC_RESIDUES.has(p.resName)
      ) {
        nHyd++;
      }
    });

    if (APOLAR_LIGAND_ELEMENTS.has(elem) && nHyd > 0) {
      const bonus = round(0.35 * Math.min(3, nHyd), 2);
      score += bonus;
      reasons.push(`Hydrophobic (+${bonus.toFixed(2)})`);
    }

    if (POLAR_ATOM_ELEMENTS.has(elem)) {
      const burialAsymmetry =
        nearProtHeavy > 0 ? Math.hypot(sumUx, sumUy, sumUz) / nearProtHeavy : 1;
      const hydratedByCrystalWater = crystalWaters.some(
        (w) => distSq(l.x, l.y, l.z, w.x, w.y, w.z) <= 3.5 * 3.5,
      );
      if (
        nearProtHeavy >= 6 &&
        burialAsymmetry <= 0.48 &&
        !hydratedByCrystalWater &&
        polarContactCount === 0
      ) {
        score -= 1.9;
        unsatisfiedPolarCount++;
        reasons.push('Buried unsatisfied polar (-1.9)');
      }
      if (
        nearProtHeavy >= 5 &&
        burialAsymmetry <= 0.55 &&
        !hydratedByCrystalWater &&
        nearProtPolar === 0 &&
        polarContactCount === 0
      ) {
        score -= 0.7;
        reasons.push('Apolar shell penalty (-0.7)');
      }
    }

    const finalScore = round(score, 2);
    netScore += finalScore;
    let tone: AtomContribution['tone'] = 'neutral';
    if (finalScore >= 0.35) {
      tone = 'favorable';
      favorableCount++;
    } else if (finalScore <= -0.5) {
      tone = 'penalty';
      penaltyCount++;
    }

    const radius = round(
      Math.min(0.95, 0.42 + Math.min(1, Math.abs(finalScore) / 3.0) * 0.53),
      2,
    );

    atoms.push({
      atomName: l.name,
      serial: l.serial,
      element: elem,
      pos: [round(l.x, 2), round(l.y, 2), round(l.z, 2)],
      score: finalScore,
      radius,
      tone,
      reason: reasons.length > 0 ? reasons.slice(0, 2).join('; ') : 'Neutral contact',
    });
  }

  return {
    atoms,
    netScore: round(netScore, 2),
    favorableCount,
    penaltyCount,
    unsatisfiedPolarCount,
  };
}

function smallestEigenNormal(pts: Vec3[], centroid: Vec3): Vec3 | null {
  if (pts.length < 3) return null;
  let cxx = 0;
  let cxy = 0;
  let cxz = 0;
  let cyy = 0;
  let cyz = 0;
  let czz = 0;
  for (const p of pts) {
    const dx = p[0] - centroid[0];
    const dy = p[1] - centroid[1];
    const dz = p[2] - centroid[2];
    cxx += dx * dx;
    cxy += dx * dy;
    cxz += dx * dz;
    cyy += dy * dy;
    cyz += dy * dz;
    czz += dz * dz;
  }

  const a = [
    [cxx, cxy, cxz],
    [cxy, cyy, cyz],
    [cxz, cyz, czz],
  ];
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];

  for (let iter = 0; iter < 24; iter++) {
    let p = 0;
    let q = 1;
    let maxOff = Math.abs(a[0][1]);
    if (Math.abs(a[0][2]) > maxOff) {
      p = 0;
      q = 2;
      maxOff = Math.abs(a[0][2]);
    }
    if (Math.abs(a[1][2]) > maxOff) {
      p = 1;
      q = 2;
      maxOff = Math.abs(a[1][2]);
    }
    if (maxOff < 1e-12) break;

    const app = a[p][p];
    const aqq = a[q][q];
    const apq = a[p][q];
    const phi = 0.5 * Math.atan2(2 * apq, aqq - app);
    const c = Math.cos(phi);
    const s = Math.sin(phi);

    for (let i = 0; i < 3; i++) {
      if (i === p || i === q) continue;
      const aip = a[i][p];
      const aiq = a[i][q];
      a[i][p] = c * aip - s * aiq;
      a[p][i] = a[i][p];
      a[i][q] = s * aip + c * aiq;
      a[q][i] = a[i][q];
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

  let minCol = 0;
  if (a[1][1] < a[minCol][minCol]) minCol = 1;
  if (a[2][2] < a[minCol][minCol]) minCol = 2;
  const nx = v[0][minCol];
  const ny = v[1][minCol];
  const nz = v[2][minCol];
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (len < 1e-8) return null;
  return [nx / len, ny / len, nz / len];
}

function detectConjugatedRings(heavyLigand: AtomRecord[]): Vec3[][] {
  const n = heavyLigand.length;
  if (n < 5 || n > 160) return [];
  const adj: number[][] = Array.from({ length: n }, () => []);
  const bondMaxSq = 1.75 * 1.75;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d2 = distSq(
        heavyLigand[i].x,
        heavyLigand[i].y,
        heavyLigand[i].z,
        heavyLigand[j].x,
        heavyLigand[j].y,
        heavyLigand[j].z,
      );
      if (d2 >= 1.0 * 1.0 && d2 <= bondMaxSq) {
        adj[i].push(j);
        adj[j].push(i);
      }
    }
  }

  const seen = new Set<string>();
  const rings: Vec3[][] = [];

  for (let start = 0; start < n; start++) {
    const stack: number[] = [start];
    const dfs = (curr: number, depth: number): void => {
      for (const next of adj[curr]) {
        if (next === start && depth >= 5 && depth <= 6) {
          const sorted = [...stack].sort((a, b) => a - b);
          const key = sorted.join(',');
          if (!seen.has(key)) {
            seen.add(key);
            let sumBond = 0;
            const pts: Vec3[] = [];
            for (let k = 0; k < stack.length; k++) {
              const curAtom = heavyLigand[stack[k]];
              const nxtAtom = heavyLigand[stack[(k + 1) % stack.length]];
              pts.push([curAtom.x, curAtom.y, curAtom.z]);
              sumBond += Math.sqrt(
                distSq(curAtom.x, curAtom.y, curAtom.z, nxtAtom.x, nxtAtom.y, nxtAtom.z),
              );
            }
            const avgBond = sumBond / stack.length;
            if (avgBond <= 1.505) {
              rings.push(pts);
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

export function auditPosePlausibility(
  structure: ParsedStructure,
  ligandAtoms: AtomRecord[],
  analysis: PocketAnalysis,
  atomSummary: AtomScoreSummary,
  metrics?: { pchembl?: number | null; logP?: number | null },
): PosePlausibilityAudit {
  const heavyLigand = ligandAtoms.filter(isHeavy);
  const heavyProtein = structure.proteinAtoms.filter(isHeavy);
  const hash = buildSpatialHash(heavyProtein, 4.0);

  let buriedCount = 0;
  for (const l of heavyLigand) {
    let protNear = 0;
    forEachInRadius(hash, l.x, l.y, l.z, 5.2, () => {
      protNear++;
    });
    if (protNear >= 4) buriedCount++;
  }
  const burialPct =
    heavyLigand.length > 0 ? Math.round((buriedCount / heavyLigand.length) * 100) : 0;

  const clashCount = analysis.counts.clash;
  const clashCheck: PoseCheckItem = {
    id: 'clashes',
    label: 'Protein-ligand clashes',
    status: clashCount === 0 ? 'pass' : clashCount === 1 ? 'warn' : 'fail',
    detail:
      clashCount === 0
        ? 'No steric clashes below 2.0 Å'
        : `${clashCount} steric clash${clashCount > 1 ? 'es' : ''} below 2.0 Å`,
  };

  let minPairDist = Infinity;
  let maxBondDist = 0;
  let minNonBondDist = Infinity;
  let invalidLowCount = 0;
  let stretchedAtomCount = 0;
  let longLightBondCount = 0;

  const n = heavyLigand.length;
  for (let i = 0; i < n; i++) {
    let nearest = Infinity;
    const ai = heavyLigand[i];
    const ei = ai.element.toUpperCase();
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const aj = heavyLigand[j];
      const d = Math.sqrt(distSq(ai.x, ai.y, ai.z, aj.x, aj.y, aj.z));
      if (d < nearest) nearest = d;
      if (j <= i) continue;
      if (d < minPairDist) minPairDist = d;
      if (d < 1.15) {
        invalidLowCount++;
      } else if (d <= 2.15) {
        if (d > maxBondDist) maxBondDist = d;
        const ej = aj.element.toUpperCase();
        if (
          d > 1.9 &&
          (ei === 'C' || ei === 'N' || ei === 'O') &&
          (ej === 'C' || ej === 'N' || ej === 'O')
        ) {
          longLightBondCount++;
        }
      } else if (d < minNonBondDist) {
        minNonBondDist = d;
      }
    }
    if (n >= 2 && nearest > 2.15) stretchedAtomCount++;
  }

  let geoStatus: PoseCheckItem['status'] = 'pass';
  let geoDetail = 'Single heavy atom ligand';
  if (n >= 2) {
    if (invalidLowCount > 0 || stretchedAtomCount > 0) {
      geoStatus = 'fail';
      const parts: string[] = [];
      if (invalidLowCount > 0) {
        parts.push(`${invalidLowCount} pair${invalidLowCount > 1 ? 's' : ''} below 1.15 Å`);
      }
      if (stretchedAtomCount > 0) {
        parts.push(`${stretchedAtomCount} disconnected/stretched atom${stretchedAtomCount > 1 ? 's' : ''} above 2.15 Å`);
      }
      geoDetail = parts.join(', ');
    } else if (longLightBondCount > 0) {
      geoStatus = 'warn';
      geoDetail = `${longLightBondCount} elongated C/N/O bond${longLightBondCount > 1 ? 's' : ''} (1.90-2.15 Å)`;
    } else {
      const nbText = Number.isFinite(minNonBondDist)
        ? `, min non-bonded ${minNonBondDist.toFixed(2)} Å`
        : '';
      geoDetail = `Bonds ${minPairDist.toFixed(2)}-${maxBondDist.toFixed(2)} Å${nbText}`;
    }
  }
  const geometryCheck: PoseCheckItem = {
    id: 'geometry',
    label: 'Internal ligand geometry',
    status: geoStatus,
    detail: geoDetail,
  };

  const rings = detectConjugatedRings(heavyLigand);
  let maxRmsd = 0;
  for (const ring of rings) {
    const centroid = meanPoints(ring);
    const normal = smallestEigenNormal(ring, centroid);
    if (!normal) continue;
    let sumSq = 0;
    for (const p of ring) {
      const proj =
        (p[0] - centroid[0]) * normal[0] +
        (p[1] - centroid[1]) * normal[1] +
        (p[2] - centroid[2]) * normal[2];
      sumSq += proj * proj;
    }
    const rmsd = Math.sqrt(sumSq / ring.length);
    if (rmsd > maxRmsd) maxRmsd = rmsd;
  }

  let ringStatus: PoseCheckItem['status'] = 'pass';
  let ringDetail = 'No conjugated 5/6-rings detected';
  if (rings.length > 0) {
    ringStatus = maxRmsd <= 0.1 ? 'pass' : maxRmsd <= 0.18 ? 'warn' : 'fail';
    ringDetail = `${rings.length} conjugated ring${rings.length > 1 ? 's' : ''}, max RMSD ${maxRmsd.toFixed(2)} Å`;
  }
  const ringCheck: PoseCheckItem = {
    id: 'ring_planarity',
    label: 'Conjugated ring planarity',
    status: ringStatus,
    detail: ringDetail,
  };

  const unsat = atomSummary.unsatisfiedPolarCount;
  const unsatCheck: PoseCheckItem = {
    id: 'unsatisfied_polar',
    label: 'Buried unsatisfied polars',
    status: unsat <= 1 ? 'pass' : unsat === 2 ? 'warn' : 'fail',
    detail:
      unsat === 0
        ? 'All buried N/O atoms satisfy polar contacts'
        : `${unsat} buried N/O atom${unsat > 1 ? 's' : ''} without polar partner`,
  };

  const totalContacts = analysis.interactions.length - clashCount;
  const engageStatus: PoseCheckItem['status'] =
    totalContacts >= 3 && burialPct >= 40
      ? 'pass'
      : totalContacts >= 1 || burialPct >= 20
        ? 'warn'
        : 'fail';
  const engageCheck: PoseCheckItem = {
    id: 'engagement',
    label: 'Pocket contact engagement',
    status: engageStatus,
    detail: `${Math.max(0, totalContacts)} contact${totalContacts === 1 ? '' : 's'}, ${burialPct}% burial`,
  };

  const pchembl = metrics?.pchembl ?? null;
  const logP = metrics?.logP ?? null;
  let le: number | null = null;
  let lle: number | null = null;
  let effStatus: PoseCheckItem['status'];
  let effDetail: string;

  if (pchembl !== null && Number.isFinite(pchembl) && n > 0) {
    le = round((1.37 * pchembl) / n, 2);
    lle = logP !== null && Number.isFinite(logP) ? round(pchembl - logP, 2) : null;
    if (le >= 0.3 && (lle === null || lle >= 5.0)) {
      effStatus = 'pass';
    } else if (le >= 0.24 && (lle === null || lle >= 3.0)) {
      effStatus = 'warn';
    } else {
      effStatus = 'fail';
    }
    const llePart = lle !== null ? `, LLE ${lle.toFixed(2)}` : '';
    effDetail = `LE ${le.toFixed(2)}${llePart} (HA ${n})`;
  } else {
    effStatus = burialPct >= 50 ? 'pass' : burialPct >= 25 ? 'warn' : 'fail';
    effDetail = `Burial ${burialPct}% (provide pChEMBL/LogP for LE/LLE)`;
  }

  const effCheck: PoseCheckItem = {
    id: 'efficiency',
    label: 'Ligand efficiency',
    status: effStatus,
    detail: effDetail,
  };

  const checks: PoseCheckItem[] = [
    clashCheck,
    geometryCheck,
    ringCheck,
    unsatCheck,
    engageCheck,
    effCheck,
  ];
  const passCount = checks.filter((c) => c.status === 'pass').length;
  const overallPass = checks.every((c) => c.status !== 'fail');

  return {
    overallPass,
    passCount,
    totalChecks: checks.length,
    checks,
    unsatisfiedPolarCount: unsat,
    le,
    lle,
    burialPct,
  };
}

function plddtConfidenceFactor(meanPLDDT: number | null): number {
  if (meanPLDDT === null || meanPLDDT >= 75) return 1.0;
  if (meanPLDDT >= 55) return 0.5 + ((meanPLDDT - 55) / 20) * 0.5;
  return Math.max(0.15, (meanPLDDT / 55) * 0.5);
}

function classifyPocketTier(
  druggabilityScore: number,
  meanPLDDT: number | null,
): DetectedPocket['tier'] {
  if (meanPLDDT !== null && meanPLDDT < 50) return 'Difficult';
  const rawTier: DetectedPocket['tier'] =
    druggabilityScore >= 0.65
      ? 'Druggable'
      : druggabilityScore >= 0.45
        ? 'Moderate'
        : 'Difficult';
  if (meanPLDDT !== null && meanPLDDT < 65 && rawTier === 'Druggable') {
    return 'Moderate';
  }
  return rawTier;
}

export function detectApoPockets(structure: ParsedStructure): DetectedPocket[] {
  const heavyProtein = structure.proteinAtoms.filter(isHeavy);
  if (heavyProtein.length === 0) return [];

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const p of heavyProtein) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.z < minZ) minZ = p.z;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    if (p.z > maxZ) maxZ = p.z;
  }

  const pad = 2.0;
  minX -= pad;
  minY -= pad;
  minZ -= pad;
  maxX += pad;
  maxY += pad;
  maxZ += pad;

  const wx = Math.max(2, maxX - minX);
  const wy = Math.max(2, maxY - minY);
  const wz = Math.max(2, maxZ - minZ);
  const maxGridPoints = 35000;
  let step = 1.7;
  let nx = Math.max(1, Math.floor(wx / step) + 1);
  let ny = Math.max(1, Math.floor(wy / step) + 1);
  let nz = Math.max(1, Math.floor(wz / step) + 1);
  if (nx * ny * nz > maxGridPoints) {
    step = Math.max(1.7, Math.cbrt((wx * wy * wz) / maxGridPoints));
    if (step > 2.2 && nx * ny * nz > maxGridPoints) {
      step = Math.cbrt((wx * wy * wz) / maxGridPoints);
    }
    nx = Math.max(1, Math.floor(wx / step) + 1);
    ny = Math.max(1, Math.floor(wy / step) + 1);
    nz = Math.max(1, Math.floor(wz / step) + 1);
    while (nx * ny * nz > maxGridPoints) {
      step *= 1.05;
      nx = Math.max(1, Math.floor(wx / step) + 1);
      ny = Math.max(1, Math.floor(wy / step) + 1);
      nz = Math.max(1, Math.floor(wz / step) + 1);
    }
  }

  const slice = nx * ny;
  const total = slice * nz;
  const invStep = 1 / step;

  const occupied = new Uint8Array(total);
  for (const p of heavyProtein) {
    const r = Math.max(vdwRadius(p.element), step * 0.95);
    const rSq = r * r;
    const cx = Math.floor((p.x - minX) * invStep + 0.5);
    const cy = Math.floor((p.y - minY) * invStep + 0.5);
    const cz = Math.floor((p.z - minZ) * invStep + 0.5);
    const span = Math.ceil(r * invStep);
    const x0 = Math.max(0, cx - span);
    const x1 = Math.min(nx - 1, cx + span);
    const y0 = Math.max(0, cy - span);
    const y1 = Math.min(ny - 1, cy + span);
    const z0 = Math.max(0, cz - span);
    const z1 = Math.min(nz - 1, cz + span);
    for (let iz = z0; iz <= z1; iz++) {
      const gz = minZ + iz * step;
      for (let iy = y0; iy <= y1; iy++) {
        const gy = minY + iy * step;
        const rowOffset = iz * slice + iy * nx;
        for (let ix = x0; ix <= x1; ix++) {
          const gx = minX + ix * step;
          if (distSq(gx, gy, gz, p.x, p.y, p.z) <= rSq) {
            occupied[rowOffset + ix] = 1;
          }
        }
      }
    }
  }

  const hash = buildSpatialHash(heavyProtein, 5.5);
  const pocketMask = new Uint8Array(total);
  const rayHitArr = new Float32Array(total);

  const minDistSq = 2.8 * 2.8;
  const maxDistSq = 5.4 * 5.4;
  const maxRayDist = Math.max(10.5, step * 5.5);
  const rayStep = step * 0.9;

  for (let iz = 0; iz < nz; iz++) {
    const z = minZ + iz * step;
    for (let iy = 0; iy < ny; iy++) {
      const y = minY + iy * step;
      for (let ix = 0; ix < nx; ix++) {
        const idx = iz * slice + iy * nx + ix;
        if (occupied[idx]) continue;
        const x = minX + ix * step;

        let nearestSq = Infinity;
        forEachInRadius(hash, x, y, z, 5.4, (_p, d2) => {
          if (d2 < nearestSq) nearestSq = d2;
        });
        if (nearestSq < minDistSq || nearestSq > maxDistSq) continue;

        let hits = 0;
        for (const dir of RAY_DIRS_14) {
          for (let t = step; t <= maxRayDist; t += rayStep) {
            const rx = Math.floor((x + dir[0] * t - minX) * invStep + 0.5);
            const ry = Math.floor((y + dir[1] * t - minY) * invStep + 0.5);
            const rz = Math.floor((z + dir[2] * t - minZ) * invStep + 0.5);
            if (rx < 0 || rx >= nx || ry < 0 || ry >= ny || rz < 0 || rz >= nz) break;
            if (occupied[rz * slice + ry * nx + rx]) {
              hits++;
              break;
            }
          }
        }

        const enc = hits / RAY_DIRS_14.length;
        if (enc >= 0.5) {
          pocketMask[idx] = 1;
          rayHitArr[idx] = enc;
        }
      }
    }
  }

  const visited = new Uint8Array(total);
  const voxelVol = step * step * step;
  const pockets: DetectedPocket[] = [];
  const queue: number[] = [];

  for (let startIdx = 0; startIdx < total; startIdx++) {
    if (!pocketMask[startIdx] || visited[startIdx]) continue;
    visited[startIdx] = 1;
    queue.length = 0;
    queue.push(startIdx);
    const pts: Vec3[] = [];
    let encSum = 0;
    let cMinX = Infinity;
    let cMinY = Infinity;
    let cMinZ = Infinity;
    let cMaxX = -Infinity;
    let cMaxY = -Infinity;
    let cMaxZ = -Infinity;

    for (let head = 0; head < queue.length; head++) {
      const curr = queue[head];
      const iz = Math.floor(curr / slice);
      const rem = curr - iz * slice;
      const iy = Math.floor(rem / nx);
      const ix = rem - iy * nx;
      const px = minX + ix * step;
      const py = minY + iy * step;
      const pz = minZ + iz * step;
      pts.push([px, py, pz]);
      encSum += rayHitArr[curr];
      if (px < cMinX) cMinX = px;
      if (py < cMinY) cMinY = py;
      if (pz < cMinZ) cMinZ = pz;
      if (px > cMaxX) cMaxX = px;
      if (py > cMaxY) cMaxY = py;
      if (pz > cMaxZ) cMaxZ = pz;

      for (const [dx, dy, dz] of NEIGHBORS_6) {
        const jx = ix + dx;
        const jy = iy + dy;
        const jz = iz + dz;
        if (jx < 0 || jx >= nx || jy < 0 || jy >= ny || jz < 0 || jz >= nz) continue;
        const nIdx = jz * slice + jy * nx + jx;
        if (pocketMask[nIdx] && !visited[nIdx]) {
          visited[nIdx] = 1;
          queue.push(nIdx);
        }
      }
    }

    const volumeA3 = round(pts.length * voxelVol, 1);
    if (volumeA3 < 110) continue;

    const rawCentroid = meanPoints(pts);
    const centroid: Vec3 = [
      round(rawCentroid[0], 2),
      round(rawCentroid[1], 2),
      round(rawCentroid[2], 2),
    ];
    const boxSize: Vec3 = [
      round(cMaxX - cMinX + step, 1),
      round(cMaxY - cMinY + step, 1),
      round(cMaxZ - cMinZ + step, 1),
    ];
    const enclosure = round(encSum / pts.length, 2);

    const liningResMap = new Map<
      string,
      { chain: string; resName: string; resSeq: number; label: string; minD2: number }
    >();
    const seenAtom = new Set<AtomRecord>();
    let plddtSum = 0;
    let plddtCount = 0;
    const samplePts = pts.length > 36 ? subsamplePoints(pts, 36) : pts;

    for (const p of samplePts) {
      forEachInRadius(hash, p[0], p[1], p[2], 5.6, (a, d2) => {
        if (!seenAtom.has(a)) {
          seenAtom.add(a);
          plddtSum += a.bFactor;
          plddtCount++;
        }
        const key = `${a.chain}:${a.resName}${a.resSeq}`;
        const prev = liningResMap.get(key);
        if (!prev || d2 < prev.minD2) {
          liningResMap.set(key, {
            chain: a.chain,
            resName: a.resName,
            resSeq: a.resSeq,
            label: `${a.resName}${a.resSeq}`,
            minD2: d2,
          });
        }
      });
    }

    const liningSorted = Array.from(liningResMap.values()).sort((a, b) => a.minD2 - b.minD2);
    const topResidues = liningSorted.slice(0, 18).map(({ chain, resName, resSeq, label }) => ({
      chain,
      resName,
      resSeq,
      label,
    }));

    const hydResCount = liningSorted.filter((r) => HYDROPHOBIC_RESIDUES.has(r.resName)).length;
    const polOnlyCount = liningSorted.filter(
      (r) => POLAR_RESIDUES.has(r.resName) && !HYDROPHOBIC_RESIDUES.has(r.resName),
    ).length;
    const resTotal = hydResCount + polOnlyCount;
    const hydrophobicFraction = resTotal > 0 ? round(hydResCount / resTotal, 2) : 0;

    const meanPLDDT =
      structure.isConfidenceBFactor && plddtCount > 0
        ? round(plddtSum / plddtCount, 1)
        : null;

    const volScore =
      clamp01(1 - Math.exp(-volumeA3 / 350)) *
      (volumeA3 > 2500 ? Math.max(0.55, 1 - (volumeA3 - 2500) / 5000) : 1);
    const hydScore = clamp01(hydrophobicFraction / 0.65);
    const encScore = clamp01((enclosure - 0.35) / 0.55);
    const rawDruggability = clamp01(0.4 * volScore + 0.35 * hydScore + 0.25 * encScore);
    const confFactor = plddtConfidenceFactor(meanPLDDT);
    const druggabilityScore = round(clamp01(rawDruggability * confFactor), 2);
    const tier = classifyPocketTier(druggabilityScore, meanPLDDT);

    pockets.push({
      id: '',
      label: '',
      centroid,
      boxSize,
      volumeA3,
      enclosure,
      hydrophobicFraction,
      meanPLDDT,
      druggabilityScore,
      tier,
      residues: topResidues,
      voxelPoints: subsamplePoints(pts, 28),
    });
  }

  pockets.sort((a, b) => b.druggabilityScore - a.druggabilityScore || b.volumeA3 - a.volumeA3);
  return pockets.slice(0, 5).map((p, idx) => ({
    ...p,
    id: `pocket-${idx + 1}`,
    label: `Pocket ${idx + 1}`,
  }));
}
