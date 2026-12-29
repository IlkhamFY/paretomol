import type { Molecule, ParetoObjective } from './types';
import { getMolNumericValue } from './seriesStats';

export type RobustnessTier = 'robust' | 'sensitive' | 'contender' | 'dominated';
export type NoiseSource = 'explicit' | 'assay' | 'admet' | 'exact';

export interface ObjectiveNoise {
  key: string;
  sigma: number;
  source: NoiseSource;
}

export interface MoleculeUncertainty {
  molIndex: number;
  nominalRank: number | null;
  pFront1: number;
  tier: RobustnessTier;
}

export interface UncertaintyAnalysis {
  byIndex: Map<number, MoleculeUncertainty>;
  robustCount: number;
  sensitiveCount: number;
  contenderCount: number;
  objectiveNoises: ObjectiveNoise[];
  draws: number;
  scale: number;
}

const EXACT_RDKIT_KEYS = new Set<string>([
  'MW', 'LogP', 'LogD74', 'pKaAcid', 'pKaBase', 'LogS', 'TPSA', 'TPSA_SP', 'HBD', 'HBA', 'RotBonds', 'FrCSP3',
  'QED', 'SA_Score', 'HeavyAtoms', 'Rings', 'AromaticRings', 'MR',
  'NumAtoms', 'SC', 'Vendors', 'ZincCatalogs', 'USD_per_g', 'PricePerMg',
]);

const ASSAY_KEYS = new Set<string>(['pChEMBL', 'pIC50', 'pKi', 'pEC50']);

const REGRESSION_MAE: Record<string, number> = {
  Caco2_Wang: 0.297,
  Solubility_AqSolDB: 0.686,
  Lipophilicity_AstraZeneca: 0.404,
  PPBR_AZ: 6.757,
  LD50_Zhu: 0.537,
  VDss_Lombardo: 0.25,
  Half_Life_Obach: 0.3,
  Clearance_Hepatocyte_AZ: 0.25,
  Clearance_Microsome_AZ: 0.25,
};

const CLASSIFICATION_KEYS = new Set<string>([
  'hERG', 'AMES', 'DILI', 'ClinTox', 'HIA_Hou', 'BBB_Martins',
  'Pgp_Broccatelli', 'Bioavailability_Ma', 'Carcinogens_Lagunin', 'Skin_Reaction',
]);

function isClassificationKey(key: string): boolean {
  return (
    CLASSIFICATION_KEYS.has(key) ||
    key.startsWith('CYP') ||
    key.startsWith('NR-') ||
    key.startsWith('SR-')
  );
}

export function getObjectiveSigma(
  mol: Molecule,
  key: string,
  scale = 1,
): ObjectiveNoise {
  if (scale <= 0) return { key, sigma: 0, source: 'exact' };

  const stdExplicit = mol.customProps?.[`${key}_std`] ?? mol.customProps?.[`${key}_se`];
  if (typeof stdExplicit === 'number' && Number.isFinite(stdExplicit) && stdExplicit > 0) {
    return { key, sigma: stdExplicit * scale, source: 'explicit' };
  }

  if (EXACT_RDKIT_KEYS.has(key)) {
    return { key, sigma: 0, source: 'exact' };
  }

  if (ASSAY_KEYS.has(key)) {
    return { key, sigma: 0.3 * scale, source: 'assay' };
  }

  const regMae = REGRESSION_MAE[key];
  if (regMae !== undefined) {
    return { key, sigma: 0.5 * regMae * scale, source: 'admet' };
  }

  if (isClassificationKey(key)) {
    const val = getMolNumericValue(mol, key);
    const p = val === null ? 0.5 : Math.min(1, Math.max(0, val));
    const spread = 0.08 * (0.45 + 1.1 * Math.sqrt(Math.max(0, p * (1 - p))));
    return { key, sigma: spread * scale, source: 'admet' };
  }

  return { key, sigma: 0, source: 'exact' };
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleNormal(rand: () => number): number {
  const u1 = Math.max(1e-12, rand());
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

export function computeProbabilisticFront(
  molecules: readonly Molecule[],
  objectives: readonly ParetoObjective[],
  options: { draws?: number; scale?: number; seed?: number } = {},
): UncertaintyAnalysis {
  const draws = options.draws ?? 200;
  const scale = options.scale ?? 1;
  const seed = options.seed ?? 20260401;
  const byIndex = new Map<number, MoleculeUncertainty>();

  if (molecules.length === 0 || objectives.length === 0) {
    return {
      byIndex,
      robustCount: 0,
      sensitiveCount: 0,
      contenderCount: 0,
      objectiveNoises: [],
      draws,
      scale,
    };
  }

  const mCount = objectives.length;
  const dirs = objectives.map((o) => (o.direction === 'min' ? 1 : -1));
  const validIndices: number[] = [];
  const nominalOriented: number[][] = [];
  const sigmas: number[][] = [];
  const objectiveNoises: ObjectiveNoise[] = objectives.map((o) => ({
    key: o.key,
    sigma: 0,
    source: 'exact',
  }));

  molecules.forEach((mol, molIndex) => {
    const vals: number[] = [];
    const molSigmas: number[] = [];
    for (let o = 0; o < mCount; o++) {
      const v = getMolNumericValue(mol, objectives[o].key);
      if (v === null) return;
      vals.push(v * dirs[o]);
      const noise = getObjectiveSigma(mol, objectives[o].key, scale);
      molSigmas.push(noise.sigma);
      if (noise.sigma > objectiveNoises[o].sigma) {
        objectiveNoises[o] = { key: oKeyAt(objectives, o), sigma: noise.sigma, source: noise.source };
      }
    }
    validIndices.push(molIndex);
    nominalOriented.push(vals);
    sigmas.push(molSigmas);
  });

  const anyNoise = sigmas.some((row) => row.some((s) => s > 0));
  if (!anyNoise || validIndices.length === 0) {
    let robustCount = 0;
    molecules.forEach((mol, idx) => {
      const isF1 = mol.paretoRank === 1;
      if (isF1) robustCount++;
      byIndex.set(idx, {
        molIndex: idx,
        nominalRank: mol.paretoRank,
        pFront1: isF1 ? 100 : 0,
        tier: isF1 ? 'robust' : 'dominated',
      });
    });
    return {
      byIndex,
      robustCount,
      sensitiveCount: 0,
      contenderCount: 0,
      objectiveNoises,
      draws: 0,
      scale,
    };
  }

  const nValid = validIndices.length;
  const hits = new Int32Array(nValid);
  const rand = mulberry32(seed);
  const perturbed: number[][] = Array.from({ length: nValid }, () => new Array<number>(mCount).fill(0));

  for (let d = 0; d < draws; d++) {
    for (let i = 0; i < nValid; i++) {
      const base = nominalOriented[i];
      const sig = sigmas[i];
      const dst = perturbed[i];
      for (let o = 0; o < mCount; o++) {
        dst[o] = sig[o] > 0 ? base[o] + sampleNormal(rand) * sig[o] : base[o];
      }
    }

    for (let i = 0; i < nValid; i++) {
      const pi = perturbed[i];
      let dominated = false;
      for (let j = 0; j < nValid; j++) {
        if (i === j) continue;
        const pj = perturbed[j];
        let allLe = true;
        let anyLt = false;
        for (let o = 0; o < mCount; o++) {
          if (pj[o] > pi[o]) {
            allLe = false;
            break;
          }
          if (pj[o] < pi[o]) anyLt = true;
        }
        if (allLe && anyLt) {
          dominated = true;
          break;
        }
      }
      if (!dominated) hits[i]++;
    }
  }

  let robustCount = 0;
  let sensitiveCount = 0;
  let contenderCount = 0;

  for (let i = 0; i < nValid; i++) {
    const molIndex = validIndices[i];
    const nominalRank = molecules[molIndex].paretoRank;
    const pFront1 = Math.round((hits[i] / draws) * 100);
    let tier: RobustnessTier = 'dominated';
    if (nominalRank === 1) {
      tier = pFront1 >= 75 ? 'robust' : 'sensitive';
      if (tier === 'robust') robustCount++;
      else sensitiveCount++;
    } else if (pFront1 >= 25) {
      tier = 'contender';
      contenderCount++;
    }
    byIndex.set(molIndex, { molIndex, nominalRank, pFront1, tier });
  }

  molecules.forEach((mol, idx) => {
    if (!byIndex.has(idx)) {
      byIndex.set(idx, {
        molIndex: idx,
        nominalRank: mol.paretoRank,
        pFront1: 0,
        tier: 'dominated',
      });
    }
  });

  return {
    byIndex,
    robustCount,
    sensitiveCount,
    contenderCount,
    objectiveNoises,
    draws,
    scale,
  };
}

function oKeyAt(objectives: readonly ParetoObjective[], index: number): string {
  return objectives[index].key;
}
