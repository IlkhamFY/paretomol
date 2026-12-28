import type { Molecule } from './types';
import { stripCommonSalts } from './chem';

export interface HygieneRDKitMol {
  is_valid: () => boolean;
  delete: () => void;
  get_smiles?: () => string;
  get_descriptors?: () => string;
}

export interface HygieneRDKit {
  get_mol: (input: string) => HygieneRDKitMol | null;
}

export interface HygieneReport {
  total: number;
  saltCount: number;
  duplicateCount: number;
  chargedCount: number;
  hasIssues: boolean;
}

export interface HygieneCleanResult {
  lines: string;
  desalted: number;
  neutralized: number;
  deduplicated: number;
  keptCount: number;
}

/** Compute net formal charge by summing bracket-atom charges in a SMILES string.
 *  Neutral zwitterionic groups like nitro [N+](=O)[O-] sum to 0. */
export function netFormalCharge(smiles: string): number {
  let charge = 0;
  const bracketRe = /\[([^\]]+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = bracketRe.exec(smiles)) !== null) {
    const inside = match[1];
    const chargeMatch = inside.match(/([+-]+)(\d*)$/);
    if (!chargeMatch) continue;
    const signs = chargeMatch[1];
    const digits = chargeMatch[2];
    const magnitude = digits ? parseInt(digits, 10) : signs.length;
    const sign = signs[0] === '-' ? -1 : 1;
    if (Number.isFinite(magnitude)) charge += sign * magnitude;
  }
  return charge;
}

/** Audit loaded molecules for salts/mixtures, duplicate SMILES, and net-charged species. */
export function auditMoleculesHygiene(
  molecules: readonly Pick<Molecule, 'smiles'>[],
): HygieneReport {
  const seen = new Set<string>();
  let saltCount = 0;
  let duplicateCount = 0;
  let chargedCount = 0;

  for (const m of molecules) {
    const smi = m.smiles.trim();
    if (!smi) continue;
    if (smi.includes('.')) saltCount++;
    if (seen.has(smi)) duplicateCount++;
    else seen.add(smi);
    if (netFormalCharge(smi) !== 0) chargedCount++;
  }

  return {
    total: molecules.length,
    saltCount,
    duplicateCount,
    chargedCount,
    hasIssues: saltCount > 0 || duplicateCount > 0 || chargedCount > 0,
  };
}

const NEUTRALIZE_RULES: readonly [RegExp, string][] = [
  [/\[NH3\+\]/g, 'N'],
  [/\[NH2\+\]/g, 'N'],
  [/\[NH\+\]/g, 'N'],
  [/\[nH\+\]/g, 'n'],
  [/\[O-\]/g, 'O'],
  [/\[S-\]/g, 'S'],
];

export function neutralizeCommonCharge(
  smiles: string,
  rdkit: HygieneRDKit,
): { smiles: string; neutralized: boolean } {
  if (netFormalCharge(smiles) === 0) return { smiles, neutralized: false };
  let candidate = smiles;
  for (const [pattern, replacement] of NEUTRALIZE_RULES) {
    candidate = candidate.replace(pattern, replacement);
  }
  if (candidate === smiles) return { smiles, neutralized: false };

  try {
    const mol = rdkit.get_mol(candidate);
    if (!mol || !mol.is_valid()) {
      mol?.delete();
      return { smiles, neutralized: false };
    }
    const canon = mol.get_smiles?.() ?? candidate;
    mol.delete();
    if (netFormalCharge(canon) !== 0) return { smiles, neutralized: false };
    return { smiles: canon, neutralized: true };
  } catch {
    return { smiles, neutralized: false };
  }
}

function heavyAtomScore(fragment: string, rdkit: HygieneRDKit): number {
  try {
    const mol = rdkit.get_mol(fragment);
    if (!mol || !mol.is_valid()) {
      mol?.delete();
      return fragment.length;
    }
    const rawDesc = mol.get_descriptors?.();
    mol.delete();
    if (rawDesc) {
      const desc = JSON.parse(rawDesc) as { NumHeavyAtoms?: number; HeavyAtomCount?: number };
      const count = desc.NumHeavyAtoms ?? desc.HeavyAtomCount;
      if (typeof count === 'number' && Number.isFinite(count)) return count * 1000 + fragment.length;
    }
    return fragment.length;
  } catch {
    return fragment.length;
  }
}

function keepLargestFragment(smiles: string, rdkit: HygieneRDKit): string {
  const parts = smiles.split('.').filter(Boolean);
  if (parts.length <= 1) return smiles;
  let best = parts[0];
  let bestScore = heavyAtomScore(best, rdkit);
  for (let i = 1; i < parts.length; i++) {
    const score = heavyAtomScore(parts[i], rdkit);
    if (score > bestScore) {
      best = parts[i];
      bestScore = score;
    }
  }
  return best;
}

function canonicalizeSmiles(smiles: string, rdkit: HygieneRDKit): string {
  try {
    const mol = rdkit.get_mol(smiles);
    if (!mol || !mol.is_valid()) {
      mol?.delete();
      return smiles;
    }
    const canon = mol.get_smiles?.() ?? smiles;
    mol.delete();
    return canon;
  } catch {
    return smiles;
  }
}

/** One-click client-side desalt, largest-fragment retention, charge neutralization, and dedup. */
export function cleanMoleculesToLines(
  molecules: readonly Molecule[],
  rdkit: HygieneRDKit,
): HygieneCleanResult {
  const seen = new Set<string>();
  const keptLines: string[] = [];
  let desalted = 0;
  let neutralized = 0;
  let deduplicated = 0;

  for (const m of molecules) {
    let smi = m.smiles.trim();
    if (!smi) continue;

    if (smi.includes('.')) {
      const stripped = stripCommonSalts(smi, rdkit as Parameters<typeof stripCommonSalts>[1]);
      smi = stripped.smiles;
      if (smi.includes('.')) {
        smi = keepLargestFragment(smi, rdkit);
      }
      if (smi !== m.smiles.trim()) desalted++;
    }

    if (netFormalCharge(smi) !== 0) {
      const neut = neutralizeCommonCharge(smi, rdkit);
      if (neut.neutralized) {
        smi = neut.smiles;
        neutralized++;
      }
    }

    const canon = canonicalizeSmiles(smi, rdkit);
    if (seen.has(canon)) {
      deduplicated++;
      continue;
    }
    seen.add(canon);
    const safeName = (m.name || `mol_${keptLines.length + 1}`).trim().replace(/\s+/g, '_');
    keptLines.push(`${canon} ${safeName}`);
  }

  return {
    lines: keptLines.join('\n'),
    desalted,
    neutralized,
    deduplicated,
    keptCount: keptLines.length,
  };
}
