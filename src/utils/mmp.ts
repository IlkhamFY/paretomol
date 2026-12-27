import { initRDKitCache } from './chem';
import { pruneMolblockKeepingAtoms } from './molblock';
import type { RDKitMol, RDKitModule } from './rdkitTypes';
import type { Molecule, ParetoObjective } from './types';

export interface FragmentDef {
  id: string;
  label: string;
  smarts: string;
}

export const COMMON_FRAGMENTS: readonly FragmentDef[] = [
  { id: 'quinazoline', label: 'Quinazoline', smarts: 'c1ccc2ncncc2c1' },
  { id: 'pyrimidine', label: 'Pyrimidine', smarts: 'c1cncnc1' },
  { id: 'pyridine', label: 'Pyridine', smarts: 'c1ccncc1' },
  { id: 'indole', label: 'Indole', smarts: 'c1ccc2[nH]ccc2c1' },
  { id: 'morpholine', label: 'Morpholine', smarts: 'C1COCCN1' },
  { id: 'piperazine', label: 'Piperazine', smarts: 'C1CNCCN1' },
  { id: 'piperidine', label: 'Piperidine', smarts: 'C1CCNCC1' },
  { id: 'acrylamide', label: 'Acrylamide', smarts: 'C=CC(=O)N' },
  { id: 'sulfone', label: 'Sulfone', smarts: 'S(=O)(=O)' },
  { id: 'cf3', label: 'CF₃', smarts: 'C(F)(F)F' },
  { id: 'halo-aryl', label: 'Halo-aryl', smarts: 'c[F,Cl,Br]' },
  { id: 'amide', label: 'Amide', smarts: 'C(=O)N' },
  { id: 'aniline', label: 'Aniline', smarts: 'cN' },
  { id: 'alkyne', label: 'Alkyne', smarts: 'C#C' },
];

export interface FragmentShift {
  key: string;
  label: string;
  direction: 'min' | 'max';
  medianIn: number | null;
  medianOut: number | null;
  delta: number | null;
  favorable: boolean | null;
  nIn: number;
  nOut: number;
}

export interface MolCut {
  coreSmiles: string;
  rSmiles: string;
  rHeavyAtoms: number;
}

export type MmpOutcome = 'dominating' | 'worsening' | 'tradeoff' | 'equal';

export interface MmpPair {
  fromIdx: number;
  toIdx: number;
  fromName: string;
  toName: string;
  coreSmiles: string;
  rFrom: string;
  rTo: string;
  deltas: Record<string, number>;
  outcome: MmpOutcome;
  improvedCount: number;
  worsenedCount: number;
}

export interface TransformationSummary {
  rFrom: string;
  rTo: string;
  count: number;
  dominatingCount: number;
  medianDeltas: Record<string, number>;
}

export interface MmpAnalysisResult {
  pairs: MmpPair[];
  transformations: TransformationSummary[];
  analyzedCount: number;
  capped: boolean;
}

const MAX_MMP_MOLECULES = 150;
const MAX_R_HEAVY = 15;
const MIN_CORE_HEAVY = 4;
const MAX_R_FRACTION = 0.45;
const EPS = 1e-6;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function readMetric(mol: Molecule, key: string): number | null {
  const builtIn = (mol.props as unknown as Record<string, unknown>)[key];
  if (typeof builtIn === 'number' && Number.isFinite(builtIn)) return builtIn;
  const custom = mol.customProps?.[key];
  if (typeof custom === 'number' && Number.isFinite(custom)) return custom;
  return null;
}

export function computeFragmentShifts(
  molecules: Molecule[],
  memberIndices: number[],
  objectives: ParetoObjective[],
): FragmentShift[] {
  const inSet = new Set(memberIndices);
  return objectives.map((obj) => {
    const inVals: number[] = [];
    const outVals: number[] = [];
    molecules.forEach((mol, idx) => {
      const val = readMetric(mol, obj.key);
      if (val === null) return;
      if (inSet.has(idx)) inVals.push(val);
      else outVals.push(val);
    });
    const medianIn = median(inVals);
    const medianOut = median(outVals);
    if (medianIn === null || medianOut === null) {
      return {
        key: obj.key,
        label: obj.key,
        direction: obj.direction,
        medianIn,
        medianOut,
        delta: null,
        favorable: null,
        nIn: inVals.length,
        nOut: outVals.length,
      };
    }
    const delta = medianIn - medianOut;
    const favorable = Math.abs(delta) <= EPS
      ? null
      : obj.direction === 'max' ? delta > 0 : delta < 0;
    return {
      key: obj.key,
      label: obj.key,
      direction: obj.direction,
      medianIn,
      medianOut,
      delta,
      favorable,
      nIn: inVals.length,
      nOut: outVals.length,
    };
  });
}

export function classifyTransformation(
  deltas: Record<string, number>,
  objectives: ParetoObjective[],
): { outcome: MmpOutcome; improvedCount: number; worsenedCount: number } {
  let improvedCount = 0;
  let worsenedCount = 0;
  for (const obj of objectives) {
    const d = deltas[obj.key];
    if (d === undefined || !Number.isFinite(d) || Math.abs(d) <= EPS) continue;
    const improved = obj.direction === 'max' ? d > 0 : d < 0;
    if (improved) improvedCount++;
    else worsenedCount++;
  }
  if (improvedCount > 0 && worsenedCount === 0) return { outcome: 'dominating', improvedCount, worsenedCount };
  if (worsenedCount > 0 && improvedCount === 0) return { outcome: 'worsening', improvedCount, worsenedCount };
  if (improvedCount === 0 && worsenedCount === 0) return { outcome: 'equal', improvedCount, worsenedCount };
  return { outcome: 'tradeoff', improvedCount, worsenedCount };
}

function pairDeltas(fromMol: Molecule, toMol: Molecule, objectives: ParetoObjective[]): Record<string, number> {
  const deltas: Record<string, number> = {};
  for (const obj of objectives) {
    const a = readMetric(fromMol, obj.key);
    const b = readMetric(toMol, obj.key);
    if (a !== null && b !== null) deltas[obj.key] = b - a;
  }
  return deltas;
}

export function buildMmpPairsFromCuts(
  molecules: Molecule[],
  cutsByMolIdx: MolCut[][],
  objectives: ParetoObjective[],
): MmpPair[] {
  const byCore = new Map<string, Array<{ molIdx: number; cut: MolCut }>>();
  cutsByMolIdx.forEach((cuts, molIdx) => {
    const seenForMol = new Set<string>();
    for (const cut of cuts) {
      const dedupeKey = `${cut.coreSmiles}|${cut.rSmiles}`;
      if (seenForMol.has(dedupeKey)) continue;
      seenForMol.add(dedupeKey);
      let list = byCore.get(cut.coreSmiles);
      if (!list) {
        list = [];
        byCore.set(cut.coreSmiles, list);
      }
      list.push({ molIdx, cut });
    }
  });

  const bestByUnordered = new Map<string, MmpPair>();

  for (const [coreSmiles, entries] of byCore) {
    if (entries.length < 2) continue;
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const a = entries[i];
        const b = entries[j];
        if (a.molIdx === b.molIdx || a.cut.rSmiles === b.cut.rSmiles) continue;

        const loIdx = Math.min(a.molIdx, b.molIdx);
        const hiIdx = Math.max(a.molIdx, b.molIdx);
        const pairKey = `${loIdx}:${hiIdx}`;
        const existing = bestByUnordered.get(pairKey);
        const rSize = Math.max(a.cut.rHeavyAtoms, b.cut.rHeavyAtoms);
        if (existing) {
          const prevCoreLen = existing.coreSmiles.length;
          if (coreSmiles.length <= prevCoreLen) continue;
        }
        if (!Number.isFinite(rSize)) continue;

        const deltasAB = pairDeltas(molecules[a.molIdx], molecules[b.molIdx], objectives);
        const clsAB = classifyTransformation(deltasAB, objectives);
        let fromEntry = a;
        let toEntry = b;
        let deltas = deltasAB;
        let cls = clsAB;

        if (clsAB.outcome === 'worsening' || (clsAB.outcome === 'tradeoff' && (molecules[a.molIdx].paretoRank ?? 99) < (molecules[b.molIdx].paretoRank ?? 99))) {
          fromEntry = b;
          toEntry = a;
          deltas = pairDeltas(molecules[b.molIdx], molecules[a.molIdx], objectives);
          cls = classifyTransformation(deltas, objectives);
        }

        bestByUnordered.set(pairKey, {
          fromIdx: fromEntry.molIdx,
          toIdx: toEntry.molIdx,
          fromName: molecules[fromEntry.molIdx].name,
          toName: molecules[toEntry.molIdx].name,
          coreSmiles,
          rFrom: fromEntry.cut.rSmiles,
          rTo: toEntry.cut.rSmiles,
          deltas,
          outcome: cls.outcome,
          improvedCount: cls.improvedCount,
          worsenedCount: cls.worsenedCount,
        });
      }
    }
  }

  const outcomeWeight: Record<MmpOutcome, number> = {
    dominating: 0,
    tradeoff: 1,
    equal: 2,
    worsening: 3,
  };

  return Array.from(bestByUnordered.values()).sort((a, b) => {
    const oDiff = outcomeWeight[a.outcome] - outcomeWeight[b.outcome];
    if (oDiff !== 0) return oDiff;
    const impDiff = b.improvedCount - a.improvedCount;
    if (impDiff !== 0) return impDiff;
    return b.coreSmiles.length - a.coreSmiles.length;
  });
}

export function summarizeTransformations(
  pairs: MmpPair[],
  objectives: ParetoObjective[],
): TransformationSummary[] {
  const groups = new Map<string, MmpPair[]>();
  for (const pair of pairs) {
    const key = `${pair.rFrom}>>${pair.rTo}`;
    let list = groups.get(key);
    if (!list) {
      list = [];
      groups.set(key, list);
    }
    list.push(pair);
  }

  const summaries: TransformationSummary[] = [];
  for (const list of groups.values()) {
    const medianDeltas: Record<string, number> = {};
    for (const obj of objectives) {
      const vals = list.map((p) => p.deltas[obj.key]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      const m = median(vals);
      if (m !== null) medianDeltas[obj.key] = m;
    }
    summaries.push({
      rFrom: list[0].rFrom,
      rTo: list[0].rTo,
      count: list.length,
      dominatingCount: list.filter((p) => p.outcome === 'dominating').length,
      medianDeltas,
    });
  }

  return summaries.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return b.dominatingCount - a.dominatingCount;
  });
}

function replaceAtomSymbolWithDummy(molblock: string, atomIndexInOriginal: number, alive: Set<number>): string {
  const lines = molblock.split(/\r?\n/);
  if (lines.length < 5) return '';
  const nAtoms = parseInt(lines[3].slice(0, 3).trim(), 10);
  if (!Number.isFinite(nAtoms) || atomIndexInOriginal < 0 || atomIndexInOriginal >= nAtoms) return '';

  const patched = [...lines];
  const atomLine = patched[4 + atomIndexInOriginal];
  if (atomLine.length >= 34) {
    patched[4 + atomIndexInOriginal] = atomLine.slice(0, 31) + '*  ' + atomLine.slice(34);
  }
  return pruneMolblockKeepingAtoms(patched.join('\n'), alive);
}

function canonicalSmilesFromMolblock(mb: string, RDKit: RDKitModule): string | null {
  if (!mb) return null;
  let mol: RDKitMol | null = null;
  try {
    mol = RDKit.get_mol(mb);
    if (!mol || !mol.is_valid()) return null;
    const smi = mol.get_smiles();
    return smi && smi.length > 0 ? smi : null;
  } catch {
    return null;
  } finally {
    mol?.delete();
  }
}

export function extractSingleCuts(molblock: string, RDKit: RDKitModule): MolCut[] {
  const lines = molblock.split(/\r?\n/);
  if (lines.length < 5) return [];
  const nAtoms = parseInt(lines[3].slice(0, 3).trim(), 10);
  const nBonds = parseInt(lines[3].slice(3, 6).trim(), 10);
  if (!Number.isFinite(nAtoms) || !Number.isFinite(nBonds) || nAtoms < MIN_CORE_HEAVY + 1) return [];

  const bondStart = 4 + nAtoms;
  const bonds: Array<{ a: number; b: number; order: number }> = [];
  const adj: number[][] = Array.from({ length: nAtoms }, () => []);

  for (let i = 0; i < nBonds; i++) {
    const bline = lines[bondStart + i];
    if (!bline) continue;
    const a = parseInt(bline.slice(0, 3).trim(), 10) - 1;
    const b = parseInt(bline.slice(3, 6).trim(), 10) - 1;
    const order = parseInt(bline.slice(6, 9).trim(), 10);
    if (a < 0 || b < 0 || a >= nAtoms || b >= nAtoms) continue;
    bonds.push({ a, b, order });
    adj[a].push(b);
    adj[b].push(a);
  }

  const cuts: MolCut[] = [];
  const seen = new Set<string>();

  for (const bond of bonds) {
    if (bond.order !== 1) continue;
    const compA = new Set<number>([bond.a]);
    const queue = [bond.a];
    let touchesB = false;
    while (queue.length > 0) {
      const curr = queue.pop() as number;
      for (const next of adj[curr]) {
        if (curr === bond.a && next === bond.b) continue;
        if (curr === bond.b && next === bond.a) continue;
        if (next === bond.b) {
          touchesB = true;
          break;
        }
        if (!compA.has(next)) {
          compA.add(next);
          queue.push(next);
        }
      }
      if (touchesB) break;
    }
    if (touchesB) continue;

    const compB = new Set<number>();
    for (let i = 0; i < nAtoms; i++) {
      if (!compA.has(i)) compB.add(i);
    }

    const aIsSmaller = compA.size <= compB.size;
    const rSet = aIsSmaller ? compA : compB;
    const coreSet = aIsSmaller ? compB : compA;
    const rAttach = aIsSmaller ? bond.a : bond.b;
    const coreAttach = aIsSmaller ? bond.b : bond.a;

    if (rSet.size < 1 || rSet.size > MAX_R_HEAVY) continue;
    if (coreSet.size < MIN_CORE_HEAVY) continue;
    if (rSet.size / nAtoms > MAX_R_FRACTION) continue;

    const coreAlive = new Set(coreSet);
    coreAlive.add(rAttach);
    const rAlive = new Set(rSet);
    rAlive.add(coreAttach);

    const coreMb = replaceAtomSymbolWithDummy(molblock, rAttach, coreAlive);
    const rMb = replaceAtomSymbolWithDummy(molblock, coreAttach, rAlive);

    const coreSmiles = canonicalSmilesFromMolblock(coreMb, RDKit);
    const rSmiles = canonicalSmilesFromMolblock(rMb, RDKit);
    if (!coreSmiles || !rSmiles) continue;

    const dedupeKey = `${coreSmiles}|${rSmiles}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    cuts.push({ coreSmiles, rSmiles, rHeavyAtoms: rSet.size });
  }

  return cuts;
}

export async function computeMmpAnalysis(
  molecules: Molecule[],
  objectives: ParetoObjective[],
): Promise<MmpAnalysisResult> {
  const RDKit = await initRDKitCache();
  const capped = molecules.length > MAX_MMP_MOLECULES;
  const subset = capped ? molecules.slice(0, MAX_MMP_MOLECULES) : molecules;
  const cutsByMolIdx: MolCut[][] = subset.map((mol) => {
    let m: RDKitMol | null = null;
    try {
      m = RDKit.get_mol(mol.smiles);
      if (!m || !m.is_valid()) return [];
      const mb = m.get_molblock();
      return extractSingleCuts(mb, RDKit);
    } catch {
      return [];
    } finally {
      m?.delete();
    }
  });

  const pairs = buildMmpPairsFromCuts(subset, cutsByMolIdx, objectives);
  const transformations = summarizeTransformations(pairs, objectives);
  return {
    pairs,
    transformations,
    analyzedCount: subset.length,
    capped,
  };
}

export async function detectCommonFragments(
  molecules: Molecule[],
): Promise<Array<{ def: FragmentDef; indices: number[] }>> {
  const RDKit = await initRDKitCache();
  const matched: Array<{ def: FragmentDef; indices: number[] }> = [];

  const compiled = COMMON_FRAGMENTS.map((def) => {
    let q: RDKitMol | null = null;
    try {
      q = RDKit.get_qmol(def.smarts);
      if (!q || !q.is_valid()) {
        q?.delete();
        q = null;
      }
    } catch {
      q = null;
    }
    return { def, q };
  });

  const byDef = compiled.map(({ def }) => ({ def, indices: [] as number[] }));

  molecules.forEach((mol, idx) => {
    let m: RDKitMol | null = null;
    try {
      m = RDKit.get_mol(mol.smiles);
      if (!m || !m.is_valid()) return;
      compiled.forEach(({ q }, dIdx) => {
        if (!q) return;
        try {
          const raw = m?.get_substruct_match(q);
          if (raw && raw !== '{}' && raw !== '') {
            byDef[dIdx].indices.push(idx);
          }
        } catch { /* ignore */ }
      });
    } catch {
      /* ignore invalid smiles */
    } finally {
      m?.delete();
    }
  });

  compiled.forEach(({ q }) => q?.delete());

  for (const item of byDef) {
    if (item.indices.length >= 2 && item.indices.length < molecules.length) {
      matched.push(item);
    }
  }
  return matched.sort((a, b) => b.indices.length - a.indices.length);
}
