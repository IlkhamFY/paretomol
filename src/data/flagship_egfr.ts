/**
 * Curated 18-molecule flagship EGFR / kinase demo dataset.
 * All SMILES are canonical isomeric SMILES verified against PubChem InChIKeys.
 * Includes pre-bundled potency (pChEMBL / IC50_nM) and ADMET demo profiles so
 * every workspace view (Pareto, ADMET, Scaffolds, Cliffs, MPO, BOILED-Egg,
 * Chem Space, Make-ability) lights up instantaneously with zero cold-start wait.
 * Note: bundled ADMET/SA values are illustrative pre-scored demo data — run
 * live ADMET-AI or Make-ability services for production predictions.
 */

export interface FlagshipEntry {
  name: string;
  smiles: string;
  customProps: Record<string, number>;
}

export const FLAGSHIP_EGFR_DATA: FlagshipEntry[] = [
  { name: 'erlotinib', smiles: 'C#Cc1cccc(Nc2ncnc3cc(OCCOC)c(OCCOC)cc23)c1', customProps: { pChEMBL: 8.7, IC50_nM: 2.0, hERG: 0.38, AMES: 0.14, DILI: 0.62, ClinTox: 0.08, HIA_Hou: 0.98, BBB_Martins: 0.42, Caco2_Wang: -4.95, Solubility_AqSolDB: -4.1, CYP3A4_Veith: 0.72, CYP1A2_Veith: 0.64, Pgp_Broccatelli: 0.41, Bioavailability_Ma: 0.76, 'NR-AhR': 0.34, SA_Score: 2.4 } },
  { name: 'gefitinib', smiles: 'COc1cc2ncnc(Nc3ccc(F)c(Cl)c3)c2cc1OCCCN1CCOCC1', customProps: { pChEMBL: 8.5, IC50_nM: 3.2, hERG: 0.56, AMES: 0.11, DILI: 0.58, ClinTox: 0.07, HIA_Hou: 0.97, BBB_Martins: 0.36, Caco2_Wang: -5.05, Solubility_AqSolDB: -4.4, CYP3A4_Veith: 0.79, CYP1A2_Veith: 0.41, Pgp_Broccatelli: 0.65, Bioavailability_Ma: 0.68, 'NR-AhR': 0.28, SA_Score: 2.5 } },
  { name: 'lapatinib', smiles: 'CS(=O)(=O)CCNCc1ccc(-c2ccc3ncnc(Nc4ccc(OCc5cccc(F)c5)c(Cl)c4)c3c2)o1', customProps: { pChEMBL: 8.2, IC50_nM: 6.3, hERG: 0.74, AMES: 0.19, DILI: 0.81, ClinTox: 0.14, HIA_Hou: 0.89, BBB_Martins: 0.12, Caco2_Wang: -5.65, Solubility_AqSolDB: -5.7, CYP3A4_Veith: 0.86, CYP1A2_Veith: 0.22, Pgp_Broccatelli: 0.88, Bioavailability_Ma: 0.39, 'NR-AhR': 0.41, SA_Score: 3.1 } },
  { name: 'afatinib', smiles: 'CN(C)C/C=C/C(=O)Nc1cc2c(Nc3ccc(F)c(Cl)c3)ncnc2cc1O[C@H]1CCOC1', customProps: { pChEMBL: 9.3, IC50_nM: 0.5, hERG: 0.62, AMES: 0.28, DILI: 0.69, ClinTox: 0.11, HIA_Hou: 0.95, BBB_Martins: 0.29, Caco2_Wang: -5.22, Solubility_AqSolDB: -4.6, CYP3A4_Veith: 0.68, CYP1A2_Veith: 0.35, Pgp_Broccatelli: 0.72, Bioavailability_Ma: 0.61, 'NR-AhR': 0.31, SA_Score: 3.3 } },
  { name: 'dacomitinib', smiles: 'COc1cc2ncnc(Nc3ccc(F)c(Cl)c3)c2cc1NC(=O)/C=C/CN1CCCCC1', customProps: { pChEMBL: 8.9, IC50_nM: 1.3, hERG: 0.68, AMES: 0.24, DILI: 0.64, ClinTox: 0.09, HIA_Hou: 0.96, BBB_Martins: 0.38, Caco2_Wang: -5.18, Solubility_AqSolDB: -4.8, CYP3A4_Veith: 0.76, CYP1A2_Veith: 0.33, Pgp_Broccatelli: 0.74, Bioavailability_Ma: 0.63, 'NR-AhR': 0.29, SA_Score: 2.9 } },
  { name: 'vandetanib', smiles: 'COc1cc2c(Nc3ccc(Br)cc3F)ncnc2cc1OCC1CCN(C)CC1', customProps: { pChEMBL: 7.4, IC50_nM: 40.0, hERG: 0.84, AMES: 0.16, DILI: 0.55, ClinTox: 0.13, HIA_Hou: 0.96, BBB_Martins: 0.44, Caco2_Wang: -5.12, Solubility_AqSolDB: -4.7, CYP3A4_Veith: 0.71, CYP1A2_Veith: 0.46, Pgp_Broccatelli: 0.69, Bioavailability_Ma: 0.65, 'NR-AhR': 0.37, SA_Score: 2.7 } },
  { name: 'icotinib', smiles: 'C#Cc1cccc(Nc2ncnc3cc4c(cc23)OCCOCCOCCO4)c1', customProps: { pChEMBL: 8.3, IC50_nM: 5.0, hERG: 0.31, AMES: 0.12, DILI: 0.44, ClinTox: 0.05, HIA_Hou: 0.98, BBB_Martins: 0.51, Caco2_Wang: -4.88, Solubility_AqSolDB: -3.9, CYP3A4_Veith: 0.63, CYP1A2_Veith: 0.59, Pgp_Broccatelli: 0.35, Bioavailability_Ma: 0.82, 'NR-AhR': 0.26, SA_Score: 2.8 } },
  { name: 'canertinib', smiles: 'C=CC(=O)Nc1cc2c(Nc3ccc(F)c(Cl)c3)ncnc2cc1OCCCN1CCOCC1', customProps: { pChEMBL: 8.8, IC50_nM: 1.6, hERG: 0.64, AMES: 0.33, DILI: 0.72, ClinTox: 0.12, HIA_Hou: 0.94, BBB_Martins: 0.27, Caco2_Wang: -5.29, Solubility_AqSolDB: -4.5, CYP3A4_Veith: 0.74, CYP1A2_Veith: 0.38, Pgp_Broccatelli: 0.67, Bioavailability_Ma: 0.58, 'NR-AhR': 0.33, SA_Score: 2.9 } },
  { name: 'neratinib', smiles: 'CCOc1cc2ncc(C#N)c(Nc3ccc(OCc4ccccn4)c(Cl)c3)c2cc1NC(=O)/C=C/CN(C)C', customProps: { pChEMBL: 8.0, IC50_nM: 10.0, hERG: 0.71, AMES: 0.29, DILI: 0.79, ClinTox: 0.15, HIA_Hou: 0.91, BBB_Martins: 0.18, Caco2_Wang: -5.58, Solubility_AqSolDB: -5.2, CYP3A4_Veith: 0.85, CYP1A2_Veith: 0.27, Pgp_Broccatelli: 0.82, Bioavailability_Ma: 0.44, 'NR-AhR': 0.43, SA_Score: 3.4 } },
  { name: 'osimertinib', smiles: 'C=CC(=O)Nc1cc(Nc2nccc(-c3cn(C)c4ccccc34)n2)c(OC)cc1N(C)CCN(C)C', customProps: { pChEMBL: 9.0, IC50_nM: 1.0, hERG: 0.54, AMES: 0.21, DILI: 0.48, ClinTox: 0.06, HIA_Hou: 0.97, BBB_Martins: 0.64, Caco2_Wang: -5.01, Solubility_AqSolDB: -4.3, CYP3A4_Veith: 0.69, CYP1A2_Veith: 0.52, Pgp_Broccatelli: 0.58, Bioavailability_Ma: 0.79, 'NR-AhR': 0.29, SA_Score: 3.0 } },
  { name: 'rociletinib', smiles: 'C=CC(=O)Nc1cccc(Nc2nc(Nc3ccc(N4CCN(C(C)=O)CC4)cc3OC)ncc2C(F)(F)F)c1', customProps: { pChEMBL: 7.7, IC50_nM: 20.0, hERG: 0.61, AMES: 0.26, DILI: 0.67, ClinTox: 0.11, HIA_Hou: 0.93, BBB_Martins: 0.24, Caco2_Wang: -5.41, Solubility_AqSolDB: -5.0, CYP3A4_Veith: 0.81, CYP1A2_Veith: 0.36, Pgp_Broccatelli: 0.79, Bioavailability_Ma: 0.52, 'NR-AhR': 0.39, SA_Score: 3.2 } },
  { name: 'olmutinib', smiles: 'C=CC(=O)Nc1cccc(Oc2nc(Nc3ccc(N4CCN(C)CC4)cc3)nc3ccsc23)c1', customProps: { pChEMBL: 8.1, IC50_nM: 7.9, hERG: 0.52, AMES: 0.23, DILI: 0.61, ClinTox: 0.09, HIA_Hou: 0.95, BBB_Martins: 0.31, Caco2_Wang: -5.24, Solubility_AqSolDB: -4.7, CYP3A4_Veith: 0.73, CYP1A2_Veith: 0.44, Pgp_Broccatelli: 0.62, Bioavailability_Ma: 0.62, 'NR-AhR': 0.35, SA_Score: 3.1 } },
  { name: 'lazertinib', smiles: 'C=CC(=O)Nc1cc(Nc2nccc(-n3cc(CN(C)C)c(-c4ccccc4)n3)n2)c(OC)cc1N1CCOCC1', customProps: { pChEMBL: 8.8, IC50_nM: 1.6, hERG: 0.43, AMES: 0.18, DILI: 0.45, ClinTox: 0.05, HIA_Hou: 0.97, BBB_Martins: 0.71, Caco2_Wang: -4.96, Solubility_AqSolDB: -4.4, CYP3A4_Veith: 0.66, CYP1A2_Veith: 0.42, Pgp_Broccatelli: 0.49, Bioavailability_Ma: 0.81, 'NR-AhR': 0.24, SA_Score: 3.3 } },
  { name: 'mobocertinib', smiles: 'C=CC(=O)Nc1cc(Nc2ncc(C(=O)OC(C)C)c(-c3cn(C)c4ccccc34)n2)c(OC)cc1N(C)CCN(C)C', customProps: { pChEMBL: 8.4, IC50_nM: 4.0, hERG: 0.69, AMES: 0.25, DILI: 0.59, ClinTox: 0.10, HIA_Hou: 0.94, BBB_Martins: 0.48, Caco2_Wang: -5.19, Solubility_AqSolDB: -4.9, CYP3A4_Veith: 0.78, CYP1A2_Veith: 0.39, Pgp_Broccatelli: 0.68, Bioavailability_Ma: 0.66, 'NR-AhR': 0.32, SA_Score: 3.4 } },
  { name: 'imatinib', smiles: 'Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1Nc1nccc(-c2cccnc2)n1', customProps: { pChEMBL: 6.1, IC50_nM: 794.0, hERG: 0.58, AMES: 0.17, DILI: 0.74, ClinTox: 0.09, HIA_Hou: 0.96, BBB_Martins: 0.15, Caco2_Wang: -5.33, Solubility_AqSolDB: -4.6, CYP3A4_Veith: 0.84, CYP1A2_Veith: 0.29, Pgp_Broccatelli: 0.77, Bioavailability_Ma: 0.71, 'NR-AhR': 0.31, SA_Score: 2.8 } },
  { name: 'dasatinib', smiles: 'Cc1nc(Nc2ncc(C(=O)Nc3c(C)cccc3Cl)s2)cc(N2CCN(CCO)CC2)n1', customProps: { pChEMBL: 7.1, IC50_nM: 79.4, hERG: 0.49, AMES: 0.22, DILI: 0.68, ClinTox: 0.11, HIA_Hou: 0.95, BBB_Martins: 0.26, Caco2_Wang: -5.15, Solubility_AqSolDB: -4.2, CYP3A4_Veith: 0.77, CYP1A2_Veith: 0.48, Pgp_Broccatelli: 0.56, Bioavailability_Ma: 0.64, 'NR-AhR': 0.27, SA_Score: 2.9 } },
  { name: 'nilotinib', smiles: 'Cc1cn(-c2cc(NC(=O)c3ccc(C)c(Nc4nccc(-c5cccnc5)n4)c3)cc(C(F)(F)F)c2)cn1', customProps: { pChEMBL: 5.9, IC50_nM: 1259.0, hERG: 0.82, AMES: 0.15, DILI: 0.83, ClinTox: 0.16, HIA_Hou: 0.88, BBB_Martins: 0.11, Caco2_Wang: -5.72, Solubility_AqSolDB: -6.1, CYP3A4_Veith: 0.88, CYP1A2_Veith: 0.34, Pgp_Broccatelli: 0.84, Bioavailability_Ma: 0.41, 'NR-AhR': 0.52, SA_Score: 3.1 } },
  { name: 'sorafenib', smiles: 'CNC(=O)c1cc(Oc2ccc(NC(=O)Nc3ccc(Cl)c(C(F)(F)F)c3)cc2)ccn1', customProps: { pChEMBL: 5.6, IC50_nM: 2512.0, hERG: 0.63, AMES: 0.13, DILI: 0.78, ClinTox: 0.12, HIA_Hou: 0.92, BBB_Martins: 0.22, Caco2_Wang: -5.45, Solubility_AqSolDB: -5.6, CYP3A4_Veith: 0.75, CYP1A2_Veith: 0.58, Pgp_Broccatelli: 0.51, Bioavailability_Ma: 0.55, 'NR-AhR': 0.61, SA_Score: 2.5 } },
];

export const FLAGSHIP_CUSTOM_PROPS = [
  'pChEMBL', 'IC50_nM', 'SA_Score',
  'hERG', 'AMES', 'DILI', 'ClinTox', 'NR-AhR',
  'HIA_Hou', 'BBB_Martins', 'Caco2_Wang', 'Solubility_AqSolDB',
  'CYP3A4_Veith', 'CYP1A2_Veith', 'Pgp_Broccatelli', 'Bioavailability_Ma',
];

export const FLAGSHIP_OBJECTIVES = [
  { key: 'pChEMBL', direction: 'max' as const },
  { key: 'hERG', direction: 'min' as const },
  { key: 'MW', direction: 'min' as const },
  { key: 'LogP', direction: 'min' as const },
];
