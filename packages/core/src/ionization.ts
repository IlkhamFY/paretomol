// Offline pH 7.4 ionization & LogD7.4 estimation using curated SMARTS pKa rules
// and the Henderson-Hasselbalch distribution shift.

export type IonState = 'neutral' | 'cation' | 'anion' | 'zwitterion';

export interface IonizationProfile {
  pKaAcid: number | null;
  pKaBase: number | null;
  ionState: IonState;
  logD74: number;
  basicAlert: boolean;
}

const PH_PHYS = 7.4;

const ACID_RULES: ReadonlyArray<readonly [string, number]> = [
  ['[SX4](=O)(=O)[OX2H1]', -1.0],
  ['[PX4](=O)[OX2H1]', 2.1],
  ['[CX3](=O)[OX2H1]', 4.2],
  ['[CX3](=O)[NX3H1][SX4](=O)(=O)', 4.5],
  ['[c,C]1[n,N][n,N][n,N][n,N;H1]1', 4.9],
  ['[CX3](=O)[NX3H1][OX2H1]', 8.8],
  ['[CX3](=O)[NX3H1][CX3](=O)', 9.6],
  ['[OX2H1][c]', 9.9],
  ['[SX4](=O)(=O)[NX3H2,NX3H1;!$(NC=O)]', 10.1],
  ['[SX2H1]', 10.3],
];

const BASE_RULES: ReadonlyArray<readonly [string, number]> = [
  ['[NX3]C(=[NX2])[NX3]', 12.5],
  ['[CX3;!$(C([NX3])([NX3])=[NX2])](=[NX2])[NX3]', 11.5],
  ['[NX3;H2,H1,H0;!$(NC=O);!$(NS(=O)=O);!$(N-a);!$(N=C);!$(N#C);!$(N[N,O,S]);!$(N1CCOCC1);!$(NCC[N,O,F])]', 9.8],
  ['[NX3;H2,H1,H0;!$(NC=O);!$(NS(=O)=O);!$(N-a);!$(N=C);!$(N#C);!$(N[N,O,S]);!$(N1CCOCC1)]CC[N,O,F]', 8.3],
  ['[NX3]1CCOCC1', 7.4],
  ['[nX2]1cc[nH]c1', 7.0],
  ['[nX2]1c[nH]cc1', 7.0],
  ['[nX2]1ccccc1', 5.2],
  ['[NX3;H2,H1,H0;!$(NC=O);!$(NS(=O)=O)][c]', 4.6],
  ['[nX2]1cnc2ccccc2c1', 3.5],
  ['[nX2]1cnccc1', 3.5],
];

const QUAT_SMARTS = '[NX4+]';

interface IonQueryMol {
  is_valid?: () => boolean;
  delete?: () => void;
}

interface CompiledRule<Q extends IonQueryMol> {
  q: Q;
  pKa: number;
}

interface CompiledIonTables<Q extends IonQueryMol> {
  acids: CompiledRule<Q>[];
  bases: CompiledRule<Q>[];
  quat: Q | null;
}

const tableCache = new WeakMap<object, CompiledIonTables<IonQueryMol>>();

function compileQuery<Q extends IonQueryMol>(
  RDKit: { get_qmol: (smarts: string) => Q | null },
  smarts: string,
): Q | null {
  try {
    const q = RDKit.get_qmol(smarts);
    if (q && typeof q.is_valid === 'function' && !q.is_valid()) {
      q.delete?.();
      return null;
    }
    return q;
  } catch {
    return null;
  }
}

function getTables<Q extends IonQueryMol>(
  RDKit: object & { get_qmol: (smarts: string) => Q | null },
): CompiledIonTables<Q> {
  const cached = tableCache.get(RDKit) as CompiledIonTables<Q> | undefined;
  if (cached) return cached;
  const acids: CompiledRule<Q>[] = [];
  for (const [smarts, pKa] of ACID_RULES) {
    const q = compileQuery(RDKit, smarts);
    if (q) acids.push({ q, pKa });
  }
  const bases: CompiledRule<Q>[] = [];
  for (const [smarts, pKa] of BASE_RULES) {
    const q = compileQuery(RDKit, smarts);
    if (q) bases.push({ q, pKa });
  }
  const tables: CompiledIonTables<Q> = {
    acids,
    bases,
    quat: compileQuery(RDKit, QUAT_SMARTS),
  };
  tableCache.set(RDKit, tables as unknown as CompiledIonTables<IonQueryMol>);
  return tables;
}

function hasMatch<Q extends IonQueryMol>(
  mol: { get_substruct_match: (q: Q) => string },
  q: Q,
): boolean {
  try {
    const hit = mol.get_substruct_match(q);
    return Boolean(hit && hit !== '{}' && hit !== '');
  } catch {
    return false;
  }
}

/** Pure Henderson-Hasselbalch shift to estimate LogD7.4 and dominant ion state. */
export function computeLogD74AndState(
  logP: number,
  pKaAcid: number | null,
  pKaBase: number | null,
  hasQuat = false,
): IonizationProfile {
  const acidIonized = pKaAcid !== null && pKaAcid < PH_PHYS;
  const baseIonized = hasQuat || (pKaBase !== null && pKaBase > PH_PHYS);
  const ionState: IonState = acidIonized && baseIonized
    ? 'zwitterion'
    : baseIonized
      ? 'cation'
      : acidIonized
        ? 'anion'
        : 'neutral';

  const acidTerm = pKaAcid !== null ? Math.pow(10, PH_PHYS - pKaAcid) : 0;
  const baseTerm = pKaBase !== null ? Math.pow(10, pKaBase - PH_PHYS) : 0;
  const rawPenalty = Math.log10(1 + acidTerm + baseTerm);
  const cap = ionState === 'zwitterion' ? 2.5 : 3.5;
  const penalty = hasQuat && pKaBase === null && pKaAcid === null
    ? 3.0
    : Math.min(cap, rawPenalty);
  const logD74 = Math.round((logP - penalty) * 100) / 100;
  const basicAlert = hasQuat || (pKaBase !== null && pKaBase >= 8.5);

  return { pKaAcid, pKaBase, ionState, logD74, basicAlert };
}

/** Estimate acidic/basic pKa, pH 7.4 ion state, and LogD7.4 using RDKit SMARTS rules. */
export function estimateIonization<Q extends IonQueryMol>(
  mol: { get_substruct_match: (q: Q) => string },
  RDKit: object & { get_qmol: (smarts: string) => Q | null },
  logP: number,
): IonizationProfile {
  const tables = getTables(RDKit);
  let pKaAcid: number | null = null;
  for (const rule of tables.acids) {
    if (hasMatch(mol, rule.q) && (pKaAcid === null || rule.pKa < pKaAcid)) {
      pKaAcid = rule.pKa;
    }
  }
  let pKaBase: number | null = null;
  for (const rule of tables.bases) {
    if (hasMatch(mol, rule.q) && (pKaBase === null || rule.pKa > pKaBase)) {
      pKaBase = rule.pKa;
    }
  }
  const hasQuat = tables.quat !== null && hasMatch(mol, tables.quat);
  return computeLogD74AndState(logP, pKaAcid, pKaBase, hasQuat);
}
