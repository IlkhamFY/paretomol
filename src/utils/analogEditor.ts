// Local V2000 molblock 2D graph editor & live Pareto-shift evaluator (100% browser-side).

import type { Molecule, ParetoObjective } from './types';
import { pruneMolblockKeepingAtoms } from './molblock';
import { computeParetoAndDominance, parseAndAnalyze } from './chem';
import { computeMpoScores } from './mpoScore';

export interface ParsedAtom {
  index: number;
  x: number;
  y: number;
  symbol: string;
  charge: number;
}

export interface ParsedBond {
  a1: number;
  a2: number;
  order: number;
}

export interface ParsedMol2D {
  atoms: ParsedAtom[];
  bonds: ParsedBond[];
}

export type SubstituentId =
  | 'F'
  | 'Cl'
  | 'Me'
  | 'OMe'
  | 'OH'
  | 'NH2'
  | 'CN'
  | 'CF3'
  | 'cPr'
  | 'Et'
  | 'iPr'
  | 'OCF3'
  | 'SO2Me'
  | 'CONH2'
  | 'COOH';

export const SUBSTITUENT_LIST: readonly { id: SubstituentId; label: string; title: string }[] = [
  { id: 'F', label: '+F', title: 'Attach fluorine' },
  { id: 'Cl', label: '+Cl', title: 'Attach chlorine' },
  { id: 'Me', label: '+Me', title: 'Attach methyl' },
  { id: 'OMe', label: '+OMe', title: 'Attach methoxy' },
  { id: 'OH', label: '+OH', title: 'Attach hydroxyl' },
  { id: 'NH2', label: '+NH₂', title: 'Attach amine' },
  { id: 'CN', label: '+CN', title: 'Attach nitrile' },
  { id: 'CF3', label: '+CF₃', title: 'Attach trifluoromethyl' },
  { id: 'cPr', label: '+cPr', title: 'Attach cyclopropyl' },
];

export const MEDCHEM_SUBSTITUENT_LIST: readonly { id: SubstituentId; label: string; title: string }[] = [
  { id: 'Et', label: '+Et', title: 'Attach ethyl' },
  { id: 'iPr', label: '+iPr', title: 'Attach isopropyl' },
  { id: 'OCF3', label: '+OCF₃', title: 'Attach trifluoromethoxy' },
  { id: 'SO2Me', label: '+SO₂Me', title: 'Attach methylsulfonyl' },
  { id: 'CONH2', label: '+CONH₂', title: 'Attach carboxamide' },
  { id: 'COOH', label: '+CO₂H', title: 'Attach carboxylic acid' },
];

export const SWAP_ELEMENTS: readonly string[] = ['C', 'N', 'O', 'S', 'F', 'Cl', 'Br'];

interface SubstituentNode {
  symbol: string;
  dx: number;
  dy: number;
}

interface SubstituentEdge {
  from: number; // -1 means anchor atom
  to: number;   // index into nodes
  order: number;
}

// Local frame: +x points outward from the anchor atom away from existing neighbors.
const SUBSTITUENT_TEMPLATES: Record<SubstituentId, { nodes: SubstituentNode[]; edges: SubstituentEdge[] }> = {
  F: { nodes: [{ symbol: 'F', dx: 1.5, dy: 0 }], edges: [{ from: -1, to: 0, order: 1 }] },
  Cl: { nodes: [{ symbol: 'Cl', dx: 1.5, dy: 0 }], edges: [{ from: -1, to: 0, order: 1 }] },
  Me: { nodes: [{ symbol: 'C', dx: 1.5, dy: 0 }], edges: [{ from: -1, to: 0, order: 1 }] },
  OH: { nodes: [{ symbol: 'O', dx: 1.5, dy: 0 }], edges: [{ from: -1, to: 0, order: 1 }] },
  NH2: { nodes: [{ symbol: 'N', dx: 1.5, dy: 0 }], edges: [{ from: -1, to: 0, order: 1 }] },
  OMe: {
    nodes: [
      { symbol: 'O', dx: 1.5, dy: 0 },
      { symbol: 'C', dx: 2.8, dy: 0.75 },
    ],
    edges: [
      { from: -1, to: 0, order: 1 },
      { from: 0, to: 1, order: 1 },
    ],
  },
  CN: {
    nodes: [
      { symbol: 'C', dx: 1.5, dy: 0 },
      { symbol: 'N', dx: 2.95, dy: 0 },
    ],
    edges: [
      { from: -1, to: 0, order: 1 },
      { from: 0, to: 1, order: 3 },
    ],
  },
  CF3: {
    nodes: [
      { symbol: 'C', dx: 1.5, dy: 0 },
      { symbol: 'F', dx: 2.55, dy: 1.05 },
      { symbol: 'F', dx: 2.95, dy: 0 },
      { symbol: 'F', dx: 2.55, dy: -1.05 },
    ],
    edges: [
      { from: -1, to: 0, order: 1 },
      { from: 0, to: 1, order: 1 },
      { from: 0, to: 2, order: 1 },
      { from: 0, to: 3, order: 1 },
    ],
  },
  cPr: {
    nodes: [
      { symbol: 'C', dx: 1.5, dy: 0 },
      { symbol: 'C', dx: 2.8, dy: 0.75 },
      { symbol: 'C', dx: 2.8, dy: -0.75 },
    ],
    edges: [
      { from: -1, to: 0, order: 1 },
      { from: 0, to: 1, order: 1 },
      { from: 1, to: 2, order: 1 },
      { from: 2, to: 0, order: 1 },
    ],
  },
  Et: {
    nodes: [
      { symbol: 'C', dx: 1.5, dy: 0 },
      { symbol: 'C', dx: 2.8, dy: 0.75 },
    ],
    edges: [
      { from: -1, to: 0, order: 1 },
      { from: 0, to: 1, order: 1 },
    ],
  },
  iPr: {
    nodes: [
      { symbol: 'C', dx: 1.5, dy: 0 },
      { symbol: 'C', dx: 2.6, dy: 0.95 },
      { symbol: 'C', dx: 2.6, dy: -0.95 },
    ],
    edges: [
      { from: -1, to: 0, order: 1 },
      { from: 0, to: 1, order: 1 },
      { from: 0, to: 2, order: 1 },
    ],
  },
  OCF3: {
    nodes: [
      { symbol: 'O', dx: 1.5, dy: 0 },
      { symbol: 'C', dx: 2.8, dy: 0 },
      { symbol: 'F', dx: 3.7, dy: 0.95 },
      { symbol: 'F', dx: 4.2, dy: 0 },
      { symbol: 'F', dx: 3.7, dy: -0.95 },
    ],
    edges: [
      { from: -1, to: 0, order: 1 },
      { from: 0, to: 1, order: 1 },
      { from: 1, to: 2, order: 1 },
      { from: 1, to: 3, order: 1 },
      { from: 1, to: 4, order: 1 },
    ],
  },
  SO2Me: {
    nodes: [
      { symbol: 'S', dx: 1.5, dy: 0 },
      { symbol: 'O', dx: 1.5, dy: 1.35 },
      { symbol: 'O', dx: 1.5, dy: -1.35 },
      { symbol: 'C', dx: 3.0, dy: 0 },
    ],
    edges: [
      { from: -1, to: 0, order: 1 },
      { from: 0, to: 1, order: 2 },
      { from: 0, to: 2, order: 2 },
      { from: 0, to: 3, order: 1 },
    ],
  },
  CONH2: {
    nodes: [
      { symbol: 'C', dx: 1.5, dy: 0 },
      { symbol: 'O', dx: 2.6, dy: 0.95 },
      { symbol: 'N', dx: 2.6, dy: -0.95 },
    ],
    edges: [
      { from: -1, to: 0, order: 1 },
      { from: 0, to: 1, order: 2 },
      { from: 0, to: 2, order: 1 },
    ],
  },
  COOH: {
    nodes: [
      { symbol: 'C', dx: 1.5, dy: 0 },
      { symbol: 'O', dx: 2.6, dy: 0.95 },
      { symbol: 'O', dx: 2.6, dy: -0.95 },
    ],
    edges: [
      { from: -1, to: 0, order: 1 },
      { from: 0, to: 1, order: 2 },
      { from: 0, to: 2, order: 1 },
    ],
  },
};

export function parseMolblock2D(molblock: string): ParsedMol2D | null {
  const lines = molblock.split(/\r?\n/);
  if (lines.length < 5) return null;
  const countsLine = lines[3];
  const nAtoms = parseInt(countsLine.slice(0, 3).trim(), 10);
  const nBonds = parseInt(countsLine.slice(3, 6).trim(), 10);
  if (!Number.isFinite(nAtoms) || !Number.isFinite(nBonds) || nAtoms <= 0) return null;
  if (lines.length < 4 + nAtoms + nBonds) return null;

  const atoms: ParsedAtom[] = [];
  for (let i = 0; i < nAtoms; i++) {
    const line = lines[4 + i];
    const x = parseFloat(line.slice(0, 10).trim());
    const y = parseFloat(line.slice(10, 20).trim());
    const symbol = line.slice(31, 34).trim();
    if (!Number.isFinite(x) || !Number.isFinite(y) || !symbol) return null;
    atoms.push({ index: i, x, y, symbol, charge: 0 });
  }

  const bonds: ParsedBond[] = [];
  const bondStart = 4 + nAtoms;
  for (let b = 0; b < nBonds; b++) {
    const line = lines[bondStart + b];
    const a1 = parseInt(line.slice(0, 3).trim(), 10) - 1;
    const a2 = parseInt(line.slice(3, 6).trim(), 10) - 1;
    const order = parseInt(line.slice(6, 9).trim(), 10);
    if (!Number.isFinite(a1) || !Number.isFinite(a2) || !Number.isFinite(order)) continue;
    bonds.push({ a1, a2, order });
  }

  return { atoms, bonds };
}

export function mutateAtomElementInMolblock(
  molblock: string,
  atomIdx: number,
  newSymbol: string,
): string {
  const lines = molblock.split(/\r?\n/);
  if (lines.length < 5) return molblock;
  const nAtoms = parseInt(lines[3].slice(0, 3).trim(), 10);
  if (!Number.isFinite(nAtoms) || atomIdx < 0 || atomIdx >= nAtoms) return molblock;

  const lineIdx = 4 + atomIdx;
  const line = lines[lineIdx];
  const sym = newSymbol.trim().slice(0, 3).padEnd(3, ' ');
  lines[lineIdx] = line.slice(0, 31) + sym + line.slice(34);
  return lines.join('\n');
}

function formatCoord(val: number): string {
  return val.toFixed(4).padStart(10, ' ');
}

function buildAtomLine(x: number, y: number, symbol: string): string {
  const sym = symbol.slice(0, 3).padEnd(3, ' ');
  return `${formatCoord(x)}${formatCoord(y)}${formatCoord(0)} ${sym} 0  0  0  0  0  0  0  0  0  0  0  0`;
}

function buildBondLine(a1OneBased: number, a2OneBased: number, order: number): string {
  return `${String(a1OneBased).padStart(3, ' ')}${String(a2OneBased).padStart(3, ' ')}${String(order).padStart(3, ' ')}  0  0  0  0`;
}

export function attachGroupToAtomInMolblock(
  molblock: string,
  atomIdx: number,
  groupId: SubstituentId,
): string {
  const parsed = parseMolblock2D(molblock);
  if (!parsed || atomIdx < 0 || atomIdx >= parsed.atoms.length) return molblock;
  const template = SUBSTITUENT_TEMPLATES[groupId];
  const anchor = parsed.atoms[atomIdx];

  // Compute outward unit vector pointing away from existing neighbors of anchor atom.
  let vx = 0;
  let vy = 0;
  for (const bond of parsed.bonds) {
    if (bond.a1 === atomIdx) {
      const nb = parsed.atoms[bond.a2];
      vx += anchor.x - nb.x;
      vy += anchor.y - nb.y;
    } else if (bond.a2 === atomIdx) {
      const nb = parsed.atoms[bond.a1];
      vx += anchor.x - nb.x;
      vy += anchor.y - nb.y;
    }
  }
  const len = Math.hypot(vx, vy);
  const ux = len > 1e-4 ? vx / len : 1;
  const uy = len > 1e-4 ? vy / len : 0;

  const lines = molblock.split(/\r?\n/);
  const nAtoms = parsed.atoms.length;
  const nBonds = parsed.bonds.length;
  const bondStart = 4 + nAtoms;
  const propStart = bondStart + nBonds;

  const newAtomLines = template.nodes.map((n) => {
    const x = anchor.x + n.dx * ux - n.dy * uy;
    const y = anchor.y + n.dx * uy + n.dy * ux;
    return buildAtomLine(x, y, n.symbol);
  });

  const newBondLines = template.edges.map((e) => {
    const a1 = e.from === -1 ? atomIdx + 1 : nAtoms + e.from + 1;
    const a2 = nAtoms + e.to + 1;
    return buildBondLine(a1, a2, e.order);
  });

  const countsLine = lines[3];
  const newCounts =
    String(nAtoms + newAtomLines.length).padStart(3, ' ') +
    String(nBonds + newBondLines.length).padStart(3, ' ') +
    countsLine.slice(6);

  return [
    lines[0],
    lines[1],
    lines[2],
    newCounts,
    ...lines.slice(4, bondStart),
    ...newAtomLines,
    ...lines.slice(bondStart, propStart),
    ...newBondLines,
    ...lines.slice(propStart),
  ].join('\n');
}

export function deleteAtomInMolblock(molblock: string, atomIdx: number): string {
  const parsed = parseMolblock2D(molblock);
  if (!parsed || parsed.atoms.length <= 2) return molblock;
  const alive = new Set<number>();
  for (let i = 0; i < parsed.atoms.length; i++) {
    if (i !== atomIdx) alive.add(i);
  }
  const pruned = pruneMolblockKeepingAtoms(molblock, alive);
  return pruned || molblock;
}

export function cycleBondOrderInMolblock(molblock: string, bondIdx: number): string {
  const lines = molblock.split(/\r?\n/);
  if (lines.length < 5) return molblock;
  const nAtoms = parseInt(lines[3].slice(0, 3).trim(), 10);
  const nBonds = parseInt(lines[3].slice(3, 6).trim(), 10);
  if (!Number.isFinite(nAtoms) || !Number.isFinite(nBonds) || bondIdx < 0 || bondIdx >= nBonds) {
    return molblock;
  }
  const lineIdx = 4 + nAtoms + bondIdx;
  if (lineIdx >= lines.length) return molblock;
  const line = lines[lineIdx];
  const currentOrder = parseInt(line.slice(6, 9).trim(), 10);
  const nextOrder =
    currentOrder === 1 ? 2
      : currentOrder === 2 ? 3
        : currentOrder === 3 ? 1
          : currentOrder === 4 ? 2
            : 1;
  lines[lineIdx] = line.slice(0, 6) + String(nextOrder).padStart(3, ' ') + line.slice(9);
  return lines.join('\n');
}

const NEUTRAL_VALENCE: Record<string, number> = {
  N: 3,
  O: 2,
  S: 2,
  P: 3,
};

const SUBSCRIPT_DIGITS = ['', '', '₂', '₃', '₄'];

export function formatHeteroatomLabel(atom: ParsedAtom, bonds: readonly ParsedBond[]): string {
  if (atom.symbol === 'C') return 'C';
  const valence = NEUTRAL_VALENCE[atom.symbol];
  if (valence === undefined) return atom.symbol;
  let bondSum = 0;
  for (const b of bonds) {
    if (b.a1 === atom.index || b.a2 === atom.index) {
      bondSum += b.order === 4 ? 1.5 : b.order;
    }
  }
  const hCount = Math.max(0, Math.floor(valence - bondSum + 1e-6));
  if (hCount === 0) return atom.symbol;
  if (hCount === 1) return `${atom.symbol}H`;
  return `${atom.symbol}H${SUBSCRIPT_DIGITS[hCount] ?? String(hCount)}`;
}

export function orientMol2DHorizontally(
  parsed: ParsedMol2D,
): { parsed: ParsedMol2D; avgBondLen: number } {
  const n = parsed.atoms.length;
  if (n === 0) return { parsed, avgBondLen: 1.5 };

  let mx = 0;
  let my = 0;
  for (const a of parsed.atoms) {
    mx += a.x;
    my += a.y;
  }
  mx /= n;
  my /= n;

  let cxx = 0;
  let cyy = 0;
  let cxy = 0;
  for (const a of parsed.atoms) {
    const dx = a.x - mx;
    const dy = a.y - my;
    cxx += dx * dx;
    cyy += dy * dy;
    cxy += dx * dy;
  }

  const theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  const rotate = (atoms: ParsedAtom[], angle: number): ParsedAtom[] => {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return atoms.map((a) => {
      const dx = a.x - mx;
      const dy = a.y - my;
      return {
        ...a,
        x: mx + dx * cos - dy * sin,
        y: my + dx * sin + dy * cos,
      };
    });
  };

  let rotated = rotate(parsed.atoms, -theta);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const a of rotated) {
    if (a.x < minX) minX = a.x;
    if (a.x > maxX) maxX = a.x;
    if (a.y < minY) minY = a.y;
    if (a.y > maxY) maxY = a.y;
  }
  if (maxY - minY > maxX - minX) {
    rotated = rotate(parsed.atoms, -theta + Math.PI / 2);
  }

  let bondLenSum = 0;
  let bondLenCount = 0;
  for (const b of parsed.bonds) {
    const a1 = rotated[b.a1];
    const a2 = rotated[b.a2];
    if (!a1 || !a2) continue;
    const d = Math.hypot(a2.x - a1.x, a2.y - a1.y);
    if (Number.isFinite(d) && d > 1e-4) {
      bondLenSum += d;
      bondLenCount++;
    }
  }
  const avgBondLen = bondLenCount > 0 ? bondLenSum / bondLenCount : 1.5;

  return { parsed: { atoms: rotated, bonds: parsed.bonds }, avgBondLen };
}

export function findRingCentroidForBond(
  parsed: ParsedMol2D,
  bondIdx: number,
): { x: number; y: number } | null {
  const target = parsed.bonds[bondIdx];
  if (!target) return null;
  const adj: number[][] = Array.from({ length: parsed.atoms.length }, () => []);
  parsed.bonds.forEach((b, i) => {
    if (i === bondIdx) return;
    if (b.a1 < 0 || b.a2 < 0 || b.a1 >= parsed.atoms.length || b.a2 >= parsed.atoms.length) return;
    adj[b.a1].push(b.a2);
    adj[b.a2].push(b.a1);
  });

  const visited = new Set<number>([target.a1]);
  const queue: number[][] = [[target.a1]];
  while (queue.length > 0) {
    const path = queue.shift()!;
    if (path.length >= 8) continue;
    const last = path[path.length - 1];
    for (const nb of adj[last]) {
      if (nb === target.a2) {
        const cycle = [...path, nb];
        if (cycle.length < 3) continue;
        let sx = 0;
        let sy = 0;
        for (const idx of cycle) {
          sx += parsed.atoms[idx].x;
          sy += parsed.atoms[idx].y;
        }
        return { x: sx / cycle.length, y: sy / cycle.length };
      }
      if (!visited.has(nb)) {
        visited.add(nb);
        queue.push([...path, nb]);
      }
    }
  }
  return null;
}

export function canonicalizeMolblock(
  inputMolblockOrSmiles: string,
  trackAtomIdx?: number,
): { smiles: string; molblock: string; mappedAtomIdx?: number } | null {
  const rdkit = window.RDKitModule;
  if (!rdkit) return null;
  rdkit.prefer_coordgen?.(true);
  let mol: ReturnType<typeof rdkit.get_mol> = null;
  let clean: ReturnType<typeof rdkit.get_mol> = null;
  try {
    mol = rdkit.get_mol(inputMolblockOrSmiles);
    if (!mol || !mol.is_valid()) return null;
    const smiles = mol.get_smiles();
    if (!smiles) return null;
    // Re-parse canonical SMILES so CoordGen computes clean fresh 2D coordinates.
    clean = rdkit.get_mol(smiles);
    if (!clean || !clean.is_valid()) return null;
    let mappedAtomIdx: number | undefined;
    if (
      trackAtomIdx !== undefined
      && trackAtomIdx >= 0
      && trackAtomIdx < mol.get_num_atoms()
    ) {
      try {
        const rawMatch = clean.get_substruct_match(mol);
        if (rawMatch && rawMatch !== '{}' && rawMatch !== '') {
          const parsedMatch = JSON.parse(rawMatch) as { atoms?: number[] };
          const mapped = parsedMatch.atoms?.[trackAtomIdx];
          if (typeof mapped === 'number' && Number.isFinite(mapped) && mapped >= 0) {
            mappedAtomIdx = mapped;
          }
        }
      } catch {
        mappedAtomIdx = undefined;
      }
    }
    const molblock = clean.get_molblock();
    if (!molblock) return null;
    return mappedAtomIdx !== undefined
      ? { smiles, molblock, mappedAtomIdx }
      : { smiles, molblock };
  } catch {
    return null;
  } finally {
    mol?.delete();
    clean?.delete();
  }
}

export type AnalogShiftStatus =
  | 'jumped_to_front'
  | 'stayed_on_front'
  | 'improved_rank'
  | 'dropped_off_front'
  | 'unchanged';

export interface AnalogParetoImpact {
  parentRank: number | null;
  analogRank: number | null;
  status: AnalogShiftStatus;
  dominatesCount: number;
  dominatedByCount: number;
  inheritedKeys: string[];
}

export function evaluateAnalogAgainstSeries(
  analog: Molecule,
  parentIdx: number,
  molecules: readonly Molecule[],
  objectives: readonly ParetoObjective[],
  replaceParent = false,
): AnalogParetoImpact {
  const parent = molecules[parentIdx];
  const parentRank = parent?.paretoRank ?? null;
  const inheritedKeys = objectives
    .filter((o) => !(o.key in analog.props) && o.key in (analog.customProps ?? {}))
    .map((o) => o.key);

  const cloned: Molecule[] = molecules.map((m) => ({
    ...m,
    dominates: [],
    dominatedBy: [],
  }));
  const analogClone: Molecule = {
    ...analog,
    dominates: [],
    dominatedBy: [],
  };

  let targetIdx: number;
  if (replaceParent && parentIdx >= 0 && parentIdx < cloned.length) {
    cloned[parentIdx] = analogClone;
    targetIdx = parentIdx;
  } else {
    targetIdx = cloned.length;
    cloned.push(analogClone);
  }

  computeParetoAndDominance(cloned, [...objectives]);
  const evaluated = cloned[targetIdx];
  const analogRank = evaluated.paretoRank;

  let status: AnalogShiftStatus = 'unchanged';
  if (parentRank === 1 && analogRank === 1) status = 'stayed_on_front';
  else if (parentRank !== 1 && analogRank === 1) status = 'jumped_to_front';
  else if (parentRank === 1 && analogRank !== 1) status = 'dropped_off_front';
  else if (parentRank !== null && analogRank !== null && analogRank < parentRank) status = 'improved_rank';

  return {
    parentRank,
    analogRank,
    status,
    dominatesCount: evaluated.dominates.length,
    dominatedByCount: evaluated.dominatedBy.length,
    inheritedKeys,
  };
}

export interface AnalogSuggestion {
  smiles: string;
  molblock: string;
  editLabel: string;
  impact: AnalogParetoImpact;
  mpo: number | null;
  mpoDelta: number | null;
  qedDelta: number;
  logpDelta: number;
  mwDelta: number;
}

const STATUS_PRIORITY: Record<AnalogShiftStatus, number> = {
  jumped_to_front: 4,
  improved_rank: 3,
  stayed_on_front: 2,
  unchanged: 1,
  dropped_off_front: 0,
};

export function rankAnalogSuggestions(candidates: readonly AnalogSuggestion[]): AnalogSuggestion[] {
  return [...candidates].sort((a, b) => {
    const pDiff = STATUS_PRIORITY[b.impact.status] - STATUS_PRIORITY[a.impact.status];
    if (pDiff !== 0) return pDiff;
    const mpoDiff = (b.mpoDelta ?? 0) - (a.mpoDelta ?? 0);
    if (Math.abs(mpoDiff) > 1e-6) return mpoDiff;
    const qedDiff = b.qedDelta - a.qedDelta;
    if (Math.abs(qedDiff) > 1e-6) return qedDiff;
    return a.mwDelta - b.mwDelta;
  });
}

export interface SuggestAnalogsParams {
  molblock: string;
  parentIdx: number;
  molecules: readonly Molecule[];
  objectives: readonly ParetoObjective[];
  atomIdx?: number | null;
  maxResults?: number;
}

export async function suggestBetterAnalogs({
  molblock,
  parentIdx,
  molecules,
  objectives,
  atomIdx = null,
  maxResults = 5,
}: SuggestAnalogsParams): Promise<AnalogSuggestion[]> {
  const parent = molecules[parentIdx];
  const parsed = parseMolblock2D(molblock);
  if (!parent || !parsed || parsed.atoms.length === 0) return [];

  const degree = new Array<number>(parsed.atoms.length).fill(0);
  for (const b of parsed.bonds) {
    if (b.a1 >= 0 && b.a1 < degree.length) degree[b.a1]++;
    if (b.a2 >= 0 && b.a2 < degree.length) degree[b.a2]++;
  }

  const rawEdits: { molblock: string; editLabel: string }[] = [];
  if (atomIdx !== null && atomIdx >= 0 && atomIdx < parsed.atoms.length) {
    const atom = parsed.atoms[atomIdx];
    const tag = `${atom.symbol}#${atom.index + 1}`;
    for (const sym of ['C', 'N', 'O', 'F', 'Cl']) {
      if (sym === atom.symbol) continue;
      rawEdits.push({
        molblock: mutateAtomElementInMolblock(molblock, atomIdx, sym),
        editLabel: `${tag} → ${sym}`,
      });
    }
    const attachGroups: SubstituentId[] = ['F', 'Cl', 'Me', 'OMe', 'OH', 'NH2', 'CN', 'CF3'];
    for (const gid of attachGroups) {
      rawEdits.push({
        molblock: attachGroupToAtomInMolblock(molblock, atomIdx, gid),
        editLabel: `+${gid} @ ${tag}`,
      });
    }
    if (parsed.atoms.length > 2) {
      rawEdits.push({
        molblock: deleteAtomInMolblock(molblock, atomIdx),
        editLabel: `Del ${tag}`,
      });
    }
  } else {
    const atomOrder = parsed.atoms
      .map((a) => ({ a, deg: degree[a.index] ?? 0 }))
      .sort((x, y) => {
        const score = (item: { a: ParsedAtom; deg: number }) => {
          if (item.deg === 1) return 3;
          if (item.a.symbol === 'C' && item.deg === 2) return 2;
          if (item.a.symbol === 'C') return 1;
          return 0;
        };
        return score(y) - score(x);
      })
      .slice(0, 16);

    for (const { a, deg } of atomOrder) {
      const tag = `${a.symbol}#${a.index + 1}`;
      if (a.symbol === 'C' && deg <= 2) {
        rawEdits.push({
          molblock: mutateAtomElementInMolblock(molblock, a.index, 'N'),
          editLabel: `${tag} → N`,
        });
      }
      if (a.symbol === 'C' && deg <= 2) {
        rawEdits.push({
          molblock: attachGroupToAtomInMolblock(molblock, a.index, 'F'),
          editLabel: `+F @ ${tag}`,
        });
        rawEdits.push({
          molblock: attachGroupToAtomInMolblock(molblock, a.index, 'OH'),
          editLabel: `+OH @ ${tag}`,
        });
        rawEdits.push({
          molblock: attachGroupToAtomInMolblock(molblock, a.index, 'Me'),
          editLabel: `+Me @ ${tag}`,
        });
      }
      if (deg === 1 && parsed.atoms.length > 2) {
        rawEdits.push({
          molblock: deleteAtomInMolblock(molblock, a.index),
          editLabel: `Del ${tag}`,
        });
      }
      if (a.symbol === 'C' && deg === 2) {
        rawEdits.push({
          molblock: attachGroupToAtomInMolblock(molblock, a.index, 'OMe'),
          editLabel: `+OMe @ ${tag}`,
        });
      }
    }
  }

  const existingSmiles = new Set<string>(molecules.map((m) => m.smiles));
  const parentCanon = canonicalizeMolblock(molblock);
  if (parentCanon) existingSmiles.add(parentCanon.smiles);

  const unique: { smiles: string; molblock: string; editLabel: string }[] = [];
  for (const edit of rawEdits) {
    if (unique.length >= 24) break;
    const canon = canonicalizeMolblock(edit.molblock);
    if (!canon || existingSmiles.has(canon.smiles)) continue;
    existingSmiles.add(canon.smiles);
    unique.push({ smiles: canon.smiles, molblock: canon.molblock, editLabel: edit.editLabel });
  }
  if (unique.length === 0) return [];

  const batchInput = unique.map((u, i) => `${u.smiles} sug${i}`).join('\n');
  const parsedBatch = await parseAndAnalyze(batchInput, { allowExternalLookups: false });
  if (parsedBatch.molecules.length === 0) return [];

  const inheritedProps = { ...parent.customProps };
  delete inheritedProps.Vendors;
  delete inheritedProps.PubChemCID;
  delete inheritedProps.ZincCatalogs;
  delete inheritedProps.PricePerMg;
  delete inheritedProps.USD_per_g;

  const byIndex = new Map<number, Molecule>();
  for (const m of parsedBatch.molecules) {
    // parseMolecule normalizes underscores to spaces, so match both "sug0" and "sug 0".
    const idx = parseInt(m.name.replace(/^sug[\s_]+/, '').replace(/^sug/, ''), 10);
    if (Number.isFinite(idx)) {
      byIndex.set(idx, {
        ...m,
        customProps: { ...inheritedProps },
        cost: undefined,
        priceQuote: undefined,
        topVendors: undefined,
      });
    }
  }

  const evalMols: { u: typeof unique[number]; mol: Molecule }[] = [];
  unique.forEach((u, i) => {
    const mol = byIndex.get(i);
    if (mol) evalMols.push({ u, mol });
  });
  if (evalMols.length === 0) return [];

  const mpoResults = computeMpoScores([parent, ...evalMols.map((e) => e.mol)], 'oral', []);
  const parentMpo = mpoResults[0]?.score ?? null;

  const suggestions: AnalogSuggestion[] = evalMols.map(({ u, mol }, idx) => {
    const mpo = mpoResults[idx + 1]?.score ?? null;
    const impact = evaluateAnalogAgainstSeries(mol, parentIdx, molecules, objectives, false);
    return {
      smiles: u.smiles,
      molblock: u.molblock,
      editLabel: u.editLabel,
      impact,
      mpo,
      mpoDelta: mpo !== null && parentMpo !== null ? mpo - parentMpo : null,
      qedDelta: mol.props.QED - parent.props.QED,
      logpDelta: mol.props.LogP - parent.props.LogP,
      mwDelta: mol.props.MW - parent.props.MW,
    };
  });

  return rankAnalogSuggestions(suggestions).slice(0, maxResults);
}
