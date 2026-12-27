import type { Molecule } from './types';

export function getMolValue(mol: Molecule, key: string): number | undefined {
  const raw = mol.props[key as keyof typeof mol.props] ?? mol.customProps[key];
  return typeof raw === 'number' ? raw : undefined;
}

export function applyPropertyFilters(
  molecules: Molecule[],
  propertyFilters: Record<string, { min: number; max: number }>,
): Molecule[] {
  const keys = Object.keys(propertyFilters);
  if (keys.length === 0) return molecules;

  return molecules.filter((mol) => {
    for (const key of keys) {
      const v = getMolValue(mol, key);
      if (v === undefined) continue;
      const { min, max } = propertyFilters[key];
      if (v < min || v > max) return false;
    }
    return true;
  });
}
