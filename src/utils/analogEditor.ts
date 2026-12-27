// Local V2000 molblock 2D graph editor & live Pareto-shift evaluator (100% browser-side).

import type { Molecule, ParetoObjective } from './types';
import { pruneMolblockKeepingAtoms } from './molblock';
import { computeParetoAndDominance } from './chem';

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

export type SubstituentId = 'F' | 'Cl' | 'Me' | 'OMe' | 'OH' | 'NH2' | 'CN' | 'CF3' | 'cPr';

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

export function canonicalizeMolblock(
  inputMolblockOrSmiles: string,
): { smiles: string; molblock: string } | null {
  const rdkit = window.RDKitModule;
  if (!rdkit) return null;
  try {
    const mol = rdkit.get_mol(inputMolblockOrSmiles);
    if (!mol || !mol.is_valid()) {
      mol?.delete();
      return null;
    }
    const smiles = mol.get_smiles();
    mol.delete();
    if (!smiles) return null;
    // Re-parse canonical SMILES so RDKit computes clean fresh 2D coordinates.
    const clean = rdkit.get_mol(smiles);
    if (!clean || !clean.is_valid()) {
      clean?.delete();
      return null;
    }
    const molblock = clean.get_molblock();
    clean.delete();
    return molblock ? { smiles, molblock } : null;
  } catch {
    return null;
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
