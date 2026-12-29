import type { IonState } from './ionization';

export interface MolProps {
  MW: number;
  LogP: number;
  LogD74?: number;
  pKaAcid?: number;
  pKaBase?: number;
  LogS?: number;
  HBD: number;
  HBA: number;
  TPSA: number;
  TPSA_SP?: number;
  RotBonds: number;
  FrCSP3: number;
  Rings: number;
  AromaticRings: number;
  HeavyAtoms: number;
  MR: number;
  NumAtoms: number;
  QED: number;
  SC: number; // synthetic complexity (1 easy – 10 hard); make-ability triage proxy
}

export interface FilterResult {
  pass: boolean;
  violations: number;
}

export interface ParetoObjective {
  key: string;
  direction: 'min' | 'max';
}

export interface FormulaColumn {
  name: string;
  expr: string;
}

// Default Pareto objectives are the established physicochemical descriptors.
// The synthetic-complexity estimate (SC) is deliberately NOT among them: it is
// an untrained heuristic, and leading with it gave an unvalidated quantity the
// same standing as measured descriptors. It remains one click away in the
// objective picker, labelled as an estimate.
export const DEFAULT_PARETO_OBJECTIVES: ParetoObjective[] = [
  { key: 'MW', direction: 'min' },
  { key: 'LogP', direction: 'min' },
  { key: 'TPSA', direction: 'min' },
];

export interface MolCost {
  zincId: string | null;          // representative ZINC id (for the catalog link)
  catalogs: number;               // number of priced catalog entries across vendors
  pricePerMg: number | null;      // cheapest USD/mg across catalogs (cost objective)
  cheapest: { price: number; quantity: number; unit: string; shipping?: string; catalog: string } | null;
  purchasable: boolean;           // present in a ZINC catalog at all
}

export interface MolVendorLink {
  name: string;
  url: string;
}

export interface MolPriceQuote {
  bestPriceUsd: number | null;
  bestPackQty: number | null;
  bestPackUnit: string | null;
  usdPerG: number | null;
  usdPerMg: number | null;
  supplier: string | null;
  source: string | null;
  buyUrl: string | null;
  quotesCount: number;
  virtual?: boolean;
  meetsTarget?: boolean;
}

export interface Molecule {
  name: string;
  smiles: string;
  svg: string;
  formula: string;
  ionState?: IonState;
  fingerprint: string;
  /** Packed fingerprint for fast bitwise Tanimoto (Uint32Array of 64 words for 2048 bits) */
  fpPacked: Uint32Array;
  props: MolProps;
  customProps: Record<string, number>;
  filters: Record<string, FilterResult>;
  lipinski?: FilterResult;
  scFactors?: string[]; // dominant drivers of the synthetic-complexity estimate (for the "why")
  cost?: MolCost;       // building-block availability & price (ZINC-22 catalogs)
  priceQuote?: MolPriceQuote;
  topVendors?: MolVendorLink[];
  /** Non-dominated front index: 1 = Pareto front, 2 = the front remaining once
   *  front 1 is removed, and so on. `null` when the molecule is unranked
   *  because it lacks a value for an active objective (see missingObjectives). */
  paretoRank: number | null;
  /** Active objectives this molecule has no usable value for. Such molecules are
   *  excluded from the dominance relation rather than imputed, so that a failed
   *  prediction is never read as a favourable measurement. */
  missingObjectives?: string[];
  dominates: number[];
  dominatedBy: number[];
}

export const PROPERTIES = [
  { key: 'SC', label: 'Synth. (est., untrained)', unit: '' },
  { key: 'MW', label: 'Molecular Weight', unit: 'Da', lipinski: { max: 500 } },
  { key: 'LogP', label: 'Calc. LogP', unit: '', lipinski: { max: 5 } },
  { key: 'LogD74', label: 'LogD7.4 (est.)', unit: '' },
  { key: 'LogS', label: 'ESOL LogS (Solubility)', unit: 'log mol/L' },
  { key: 'HBD', label: 'H-Bond Donors', unit: '', lipinski: { max: 5 } },
  { key: 'HBA', label: 'H-Bond Acceptors', unit: '', lipinski: { max: 10 } },
  { key: 'TPSA', label: 'Topological PSA', unit: 'Å²', lipinski: { max: 140 } },
  { key: 'RotBonds', label: 'Rotatable Bonds', unit: '', lipinski: { max: 10 } },
  { key: 'FrCSP3', label: 'Fraction Csp3', unit: '' },
  { key: 'HeavyAtoms', label: 'Heavy Atom Count', unit: '' },
  { key: 'MR', label: 'Molar Refractivity', unit: '' },
  { key: 'Rings', label: 'Ring Count', unit: '' },
  { key: 'AromaticRings', label: 'Aromatic Rings', unit: '' },
  { key: 'QED', label: 'QED (Drug-likeness)', unit: '' },
];

export const DRUG_FILTERS = {
  lipinski: {
    label: 'Lipinski Ro5',
    color: 'green',
    rules: [
      { key: 'MW', op: '<=', val: 500 },
      { key: 'LogP', op: '<=', val: 5 },
      { key: 'HBD', op: '<=', val: 5 },
      { key: 'HBA', op: '<=', val: 10 },
    ],
    maxViolations: 1,
  },
  veber: {
    label: 'Veber',
    color: 'yellow',
    rules: [
      { key: 'RotBonds', op: '<=', val: 10 },
      { key: 'TPSA', op: '<=', val: 140 },
    ],
    maxViolations: 0,
  },
  ghose: {
    label: 'Ghose',
    color: 'cyan',
    rules: [
      { key: 'LogP', op: '>=', val: -0.4 },
      { key: 'LogP', op: '<=', val: 5.6 },
      { key: 'MW', op: '>=', val: 160 },
      { key: 'MW', op: '<=', val: 480 },
      { key: 'MR', op: '>=', val: 40 },
      { key: 'MR', op: '<=', val: 130 },
      { key: 'NumAtoms', op: '>=', val: 20 },
      { key: 'NumAtoms', op: '<=', val: 70 },
    ],
    maxViolations: 0,
  },
  leadlike: {
    label: 'Lead-like',
    color: 'orange',
    rules: [
      { key: 'MW', op: '<=', val: 450 },
      { key: 'LogP', op: '<=', val: 4.5 },
      { key: 'RotBonds', op: '<=', val: 10 },
      { key: 'HBD', op: '<=', val: 5 },
      { key: 'HBA', op: '<=', val: 8 },
    ],
    maxViolations: 0,
  },
};

export const EXAMPLES = {
  druglike: `CC(=O)Oc1ccccc1C(=O)O aspirin
CC(C)Cc1ccc(cc1)C(C)C(=O)O ibuprofen
CC(=O)Nc1ccc(O)cc1 acetaminophen
CN1C=NC2=C1C(=O)N(C(=O)N2C)C caffeine
CN(C)C(=N)NC(=N)N metformin
COc1ccc2[nH]c(S(=O)Cc3ncc(C)c(OC)c3C)nc2c1 omeprazole
C[C@]12CC[C@H]3[C@@H](CCC4=CC(=O)CC[C@@]43C)[C@@H]1CC[C@@H]2O testosterone
C[C@H](CS)C(=O)N1CCC[C@H]1C(=O)O captopril`,

  lipinski: `CC(=O)Oc1ccccc1C(=O)O aspirin
CC(=O)Nc1ccc(O)cc1 acetaminophen
CC(C)Cc1ccc(cc1)C(C)C(=O)O ibuprofen
CC(=O)CC(c1ccccc1)c1c(O)c2ccccc2oc1=O warfarin
CC(C)c1c(C(=O)Nc2ccccc2)c(-c2ccccc2)c(-c2ccc(F)cc2)n1CC[C@@H](O)C[C@@H](O)CC(=O)O atorvastatin
CC(C)c1nc(CN(C)C(=O)N[C@H](C(=O)N[C@@H](Cc2ccccc2)C[C@H](O)[C@H](Cc2ccccc2)NC(=O)OCc2cncs2)C(C)C)cs1 ritonavir
CC(=O)O[C@H]1C(=O)[C@@]2(C)[C@H]([C@H](OC(=O)c3ccccc3)[C@]3(O)C[C@H](OC(=O)[C@H](O)[C@@H](NC(=O)c4ccccc4)c4ccccc4)C(C)=C1C3(C)C)[C@]1(OC(C)=O)CO[C@@H]1C[C@@H]2O paclitaxel
O=C(O)c1ccccc1O salicylic_acid`,

  diverse: `CN(C)C(=N)NC(=N)N metformin
OC[C@H]1OC(O)[C@H](O)[C@@H](O)[C@@H]1O glucose
CN1C=NC2=C1C(=O)N(C(=O)N2C)C caffeine
CC(=O)Oc1ccccc1C(=O)O aspirin
C[C@]12CC[C@H]3[C@@H](CCC4=CC(=O)CC[C@@]43C)[C@@H]1CC[C@@H]2O testosterone
CC(C)CCC[C@@H](C)[C@H]1CC[C@H]2[C@@H]3CC=C4C[C@@H](O)CC[C@]4(C)[C@H]3CC[C@]12C cholesterol
C[C@@H]1C[C@H]2[C@@H]3CCC4=CC(=O)C=C[C@]4(C)[C@@]3(F)[C@@H](O)C[C@]2(C)[C@@]1(O)C(=O)CO dexamethasone
CC1=C(/C=C/C(=C/C=C/C(=C/C=C/C=C(/C=C/C=C(/C=C/C2=C(CCCC2(C)C)C)\\C)\\C)/C)/C)C(CCC1)(C)C beta_carotene`,

  kinase: `CC1=C(C=C(C=C1)NC(=O)C2=CC=C(C=C2)CN3CCN(CC3)C)NC4=NC=CC(=N4)C5=CN=CC=C5 imatinib
Cc1cn(-c2cc(NC(=O)c3ccc(C)c(Nc4nccc(-c5cccnc5)n4)c3)cc(C(F)(F)F)c2)cn1 nilotinib
CCN(CC)CCNC(=O)c1c(C)[nH]c(/C=C2\\C(=O)Nc3ccc(F)cc32)c1C sunitinib
COCCOc1cc2ncnc(Nc3cccc(C#C)c3)c2cc1OCCOC erlotinib
Cc1nc(Nc2ncc(s2)C(=O)Nc2c(C)cccc2Cl)cc(n1)N1CCN(CCO)CC1 dasatinib
COc1cc2ncnc(Nc3ccc(F)c(Cl)c3)c2cc1OCCCN1CCOCC1 gefitinib
CNC(=O)c1cc(Oc2ccc(NC(=O)Nc3ccc(Cl)c(C(F)(F)F)c3)cc2)ccn1 sorafenib
CS(=O)(=O)CCNCc1ccc(-c2ccc3ncnc(Nc4ccc(OCc5cccc(F)c5)c(Cl)c4)c3c2)o1 lapatinib`,

  fda_approved: `CC(=O)Oc1ccccc1C(=O)O aspirin
CC(C)Cc1ccc(cc1)C(C)C(=O)O ibuprofen
CC(=O)Nc1ccc(O)cc1 acetaminophen
CN(C)C(=N)NC(=N)N metformin
COc1ccc2[nH]c(S(=O)Cc3ncc(C)c(OC)c3C)nc2c1 omeprazole
C[C@H](CS)C(=O)N1CCC[C@H]1C(=O)O captopril
CC(=O)CC(c1ccccc1)c1c(O)c2ccccc2oc1=O warfarin
CNCCC(Oc1ccc(C(F)(F)F)cc1)c1ccccc1 fluoxetine
CCN(CC)CCCC(C)Nc1ccnc2cc(Cl)ccc12 chloroquine
O=C(O)c1cn(C2CC2)c2cc(N3CCNCC3)c(F)cc2c1=O ciprofloxacin
CC1(C)S[C@@H]2[C@H](NC(=O)[C@H](N)c3ccc(O)cc3)C(=O)N2[C@H]1C(=O)O amoxicillin
CC1(C)S[C@@H]2[C@H](NC(=O)Cc3ccccc3)C(=O)N2[C@H]1C(=O)O penicillin_G
C[C@@H]1C[C@H]2[C@@H]3CCC4=CC(=O)C=C[C@]4(C)[C@@]3(F)[C@@H](O)C[C@]2(C)[C@@]1(O)C(=O)CO dexamethasone
CC(C)c1c(C(=O)Nc2ccccc2)c(-c2ccccc2)c(-c2ccc(F)cc2)n1CC[C@@H](O)C[C@@H](O)CC(=O)O atorvastatin
CN(Cc1cnc2nc(N)nc(N)c2n1)c1ccc(C(=O)N[C@@H](CCC(=O)O)C(=O)O)cc1 methotrexate
CCCCc1nc(Cl)c(CO)n1Cc1ccc(-c2ccccc2-c2nn[nH]n2)cc1 losartan
Nc1ccc(cc1)S(=O)(=O)N sulfanilamide
CCCc1nn(C)c2c(=O)[nH]c(-c3cc(S(=O)(=O)N4CCN(C)CC4)ccc3OCC)nc12 sildenafil`,

  antihypertensives: `C[C@H](CS)C(=O)N1CCC[C@H]1C(=O)O captopril
CCCCc1nc(Cl)c(CO)n1Cc1ccc(-c2ccccc2-c2nn[nH]n2)cc1 losartan
CCOC(=O)C1=C(COCCN)NC(C)=C(C(=O)OC)C1c1ccccc1Cl amlodipine
NCCCC[C@H](N[C@@H](CCc1ccccc1)C(=O)O)C(=O)N1CCC[C@H]1C(=O)O lisinopril
CCOC(=O)[C@H](CCc1ccccc1)N[C@@H](C)C(=O)N1CCC[C@H]1C(=O)O enalapril
CC(C)NCC(O)COc1ccc(CC(N)=O)cc1 atenolol
CC(C)NCC(O)COc1cccc2ccccc12 propranolol
COC(=O)C1=C(C)NC(C)=C(C(=O)OC)C1c1ccccc1[N+](=O)[O-] nifedipine
CCCCC(=O)N(Cc1ccc(-c2ccccc2-c2nn[nH]n2)cc1)[C@H](C(=O)O)C(C)C valsartan
NS(=O)(=O)c1cc2c(cc1Cl)NCNS2(=O)=O hydrochlorothiazide
COc1ccc(CCN(C)CCCC(C#N)(c2ccc(OC)c(OC)c2)C(C)C)cc1OC verapamil
COc1ccc([C@@H]2Sc3ccccc3N(CCN(C)C)C(=O)[C@@H]2OC(C)=O)cc1 diltiazem`,

  cns_drugs: `CNCCC(Oc1ccc(C(F)(F)F)cc1)c1ccccc1 fluoxetine
CN(C)CCCN1c2ccccc2Sc2ccc(Cl)cc21 chlorpromazine
CN1CCC(=C2c3ccccc3C=Cc3ccccc32)CC1 cyproheptadine
CC(=O)Nc1ccc(O)cc1 acetaminophen
CN1C=NC2=C1C(=O)N(C(=O)N2C)C caffeine
CCN(CC)C(=O)[C@@H]1C=C2c3cccc4[nH]cc(c34)C[C@H]2N(C)C1 LSD
COC(=O)[C@H]1[C@@H](OC(=O)c2ccccc2)C[C@@H]2CC[C@H]1N2C cocaine
O=C(CCCN1CCC(O)(c2ccc(Cl)cc2)CC1)c1ccc(F)cc1 haloperidol
CN[C@@H](C)Cc1ccccc1 methamphetamine
CC(N)Cc1ccc2c(c1)OCO2 amphetamine_MDA
Cc1cccc(CN2CCN(C(c3ccccc3)c3ccc(Cl)cc3)CC2)c1 meclizine
CCCCCCCCCC(=O)OC1(c2ccc(Cl)cc2)CCN(CCCC(=O)c2ccc(F)cc2)CC1 haloperidol_decanoate`,

  statins: `CC(C)c1c(C(=O)Nc2ccccc2)c(-c2ccccc2)c(-c2ccc(F)cc2)n1CC[C@@H](O)C[C@@H](O)CC(=O)O atorvastatin
O=C(O)C[C@H](O)C[C@H](O)/C=C/c1c(C2CC2)nc2ccccc2c1-c1ccc(F)cc1 pitavastatin
CC(C)c1nc(N(C)S(C)(=O)=O)nc(-c2ccc(F)cc2)c1/C=C/[C@@H](O)C[C@@H](O)CC(=O)O rosuvastatin
CC[C@H](C)C(=O)O[C@H]1C[C@@H](C)C=C2C=C[C@H](C)[C@H](CC[C@@H]3C[C@@H](O)CC(=O)O3)[C@H]21 lovastatin
CCC(C)(C)C(=O)O[C@H]1C[C@@H](C)C=C2C=C[C@H](C)[C@H](CC[C@@H]3C[C@@H](O)CC(=O)O3)[C@H]21 simvastatin
CC[C@H](C)C(=O)O[C@H]1C[C@H](O)C=C2C=C[C@H](C)[C@H](CC[C@@H](O)C[C@@H](O)CC(=O)O)[C@H]21 pravastatin
CC(C)n1c(/C=C/[C@H](O)C[C@H](O)CC(=O)O)c(-c2ccc(F)cc2)c2ccccc21 fluvastatin
COCc1c(C(C)C)nc(C(C)C)c(/C=C/[C@@H](O)C[C@@H](O)CC(=O)O)c1-c1ccc(F)cc1 cerivastatin`,
};
