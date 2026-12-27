/**
 * Pure ChEMBL activity aggregation helper.
 * Deduplicates repeated measurements per canonical SMILES using the median
 * rather than MAX to avoid selecting single-assay outliers.
 */

export interface ChEMBLActivityRecord {
  canonical_smiles?: string | null;
  molecule_chembl_id?: string | null;
  pchembl_value?: string | number | null;
  standard_value?: string | number | null;
  standard_units?: string | null;
}

export interface AggregatedChEMBLCompound {
  smiles: string;
  name: string;
  pchembl: number;
  ic50: number;
  count: number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) return (sorted[mid - 1] + sorted[mid]) / 2;
  return sorted[mid];
}

export function aggregateChEMBLActivities(
  activities: ChEMBLActivityRecord[]
): AggregatedChEMBLCompound[] {
  const grouped = new Map<
    string,
    { name: string; pchembls: number[]; ic50s: number[] }
  >();

  for (const act of activities) {
    const smiles = act.canonical_smiles?.trim();
    if (!smiles) continue;
    const pchembl = Number(act.pchembl_value);
    if (act.pchembl_value === null || act.pchembl_value === undefined || !Number.isFinite(pchembl) || pchembl <= 0) {
      continue;
    }

    let bucket = grouped.get(smiles);
    if (!bucket) {
      bucket = {
        name: act.molecule_chembl_id?.trim() || smiles.slice(0, 20),
        pchembls: [],
        ic50s: [],
      };
      grouped.set(smiles, bucket);
    }
    bucket.pchembls.push(pchembl);

    const isNanoMolar = (act.standard_units ?? '').trim().toLowerCase() === 'nm';
    const stdVal = Number(act.standard_value);
    if (isNanoMolar && Number.isFinite(stdVal) && stdVal > 0) {
      bucket.ic50s.push(stdVal);
    }
  }

  return Array.from(grouped.entries()).map(([smiles, b]) => ({
    smiles,
    name: b.name,
    pchembl: median(b.pchembls),
    ic50: b.ic50s.length > 0 ? median(b.ic50s) : 0,
    count: b.pchembls.length,
  }));
}
