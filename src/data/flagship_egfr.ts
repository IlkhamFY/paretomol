/**
 * Curated 18-molecule flagship EGFR / kinase demo dataset.
 * All SMILES are canonical isomeric SMILES verified against PubChem InChIKeys.
 * ADMET values are precomputed directly from the live ADMET-AI backend
 * (ilkhamfy-admet-ai-api.hf.space/predict), and SA_Score is computed with
 * RDKit Ertl sascorer, so every workspace view (Pareto, ADMET, Scaffolds,
 * Cliffs, MPO, BOILED-Egg, Chem Space, Make-ability) opens with real scores
 * and zero cold-start wait.
 */

export interface FlagshipEntry {
  name: string;
  smiles: string;
  customProps: Record<string, number>;
}

export const FLAGSHIP_EGFR_DATA: FlagshipEntry[] = [
  { name: 'erlotinib', smiles: 'C#Cc1cccc(Nc2ncnc3cc(OCCOC)c(OCCOC)cc23)c1', customProps: { pChEMBL: 8.7, IC50_nM: 2.0, hERG: 0.806, AMES: 0.519, DILI: 0.972, ClinTox: 0.304, HIA_Hou: 1.0, BBB_Martins: 0.428, Caco2_Wang: -4.742, Solubility_AqSolDB: -4.557, CYP3A4_Veith: 0.859, CYP1A2_Veith: 0.614, Pgp_Broccatelli: 0.672, Bioavailability_Ma: 0.905, 'NR-AhR': 0.892, SA_Score: 2.48 } },
  { name: 'gefitinib', smiles: 'COc1cc2ncnc(Nc3ccc(F)c(Cl)c3)c2cc1OCCCN1CCOCC1', customProps: { pChEMBL: 8.5, IC50_nM: 3.2, hERG: 0.964, AMES: 0.604, DILI: 0.89, ClinTox: 0.763, HIA_Hou: 1.0, BBB_Martins: 0.822, Caco2_Wang: -4.847, Solubility_AqSolDB: -4.508, CYP3A4_Veith: 0.801, CYP1A2_Veith: 0.547, Pgp_Broccatelli: 0.81, Bioavailability_Ma: 0.893, 'NR-AhR': 0.815, SA_Score: 2.34 } },
  { name: 'lapatinib', smiles: 'CS(=O)(=O)CCNCc1ccc(-c2ccc3ncnc(Nc4ccc(OCc5cccc(F)c5)c(Cl)c4)c3c2)o1', customProps: { pChEMBL: 8.2, IC50_nM: 6.3, hERG: 0.978, AMES: 0.807, DILI: 0.975, ClinTox: 0.612, HIA_Hou: 1.0, BBB_Martins: 0.57, Caco2_Wang: -5.072, Solubility_AqSolDB: -5.651, CYP3A4_Veith: 0.964, CYP1A2_Veith: 0.816, Pgp_Broccatelli: 0.949, Bioavailability_Ma: 0.834, 'NR-AhR': 0.938, SA_Score: 2.67 } },
  { name: 'afatinib', smiles: 'CN(C)C/C=C/C(=O)Nc1cc2c(Nc3ccc(F)c(Cl)c3)ncnc2cc1O[C@H]1CCOC1', customProps: { pChEMBL: 9.3, IC50_nM: 0.5, hERG: 0.868, AMES: 0.684, DILI: 0.945, ClinTox: 0.73, HIA_Hou: 0.978, BBB_Martins: 0.41, Caco2_Wang: -4.91, Solubility_AqSolDB: -4.792, CYP3A4_Veith: 0.377, CYP1A2_Veith: 0.158, Pgp_Broccatelli: 0.567, Bioavailability_Ma: 0.851, 'NR-AhR': 0.621, SA_Score: 3.28 } },
  { name: 'dacomitinib', smiles: 'COc1cc2ncnc(Nc3ccc(F)c(Cl)c3)c2cc1NC(=O)/C=C/CN1CCCCC1', customProps: { pChEMBL: 8.9, IC50_nM: 1.3, hERG: 0.932, AMES: 0.456, DILI: 0.906, ClinTox: 0.737, HIA_Hou: 0.995, BBB_Martins: 0.545, Caco2_Wang: -5.047, Solubility_AqSolDB: -4.842, CYP3A4_Veith: 0.567, CYP1A2_Veith: 0.334, Pgp_Broccatelli: 0.871, Bioavailability_Ma: 0.722, 'NR-AhR': 0.724, SA_Score: 2.54 } },
  { name: 'vandetanib', smiles: 'COc1cc2c(Nc3ccc(Br)cc3F)ncnc2cc1OCC1CCN(C)CC1', customProps: { pChEMBL: 7.4, IC50_nM: 40.0, hERG: 0.951, AMES: 0.394, DILI: 0.758, ClinTox: 0.748, HIA_Hou: 1.0, BBB_Martins: 0.874, Caco2_Wang: -4.809, Solubility_AqSolDB: -4.017, CYP3A4_Veith: 0.236, CYP1A2_Veith: 0.287, Pgp_Broccatelli: 0.669, Bioavailability_Ma: 0.93, 'NR-AhR': 0.484, SA_Score: 2.42 } },
  { name: 'icotinib', smiles: 'C#Cc1cccc(Nc2ncnc3cc4c(cc23)OCCOCCOCCO4)c1', customProps: { pChEMBL: 8.3, IC50_nM: 5.0, hERG: 0.74, AMES: 0.233, DILI: 0.985, ClinTox: 0.276, HIA_Hou: 1.0, BBB_Martins: 0.55, Caco2_Wang: -4.911, Solubility_AqSolDB: -4.523, CYP3A4_Veith: 0.696, CYP1A2_Veith: 0.763, Pgp_Broccatelli: 0.368, Bioavailability_Ma: 0.93, 'NR-AhR': 0.815, SA_Score: 3.07 } },
  { name: 'canertinib', smiles: 'C=CC(=O)Nc1cc2c(Nc3ccc(F)c(Cl)c3)ncnc2cc1OCCCN1CCOCC1', customProps: { pChEMBL: 8.8, IC50_nM: 1.6, hERG: 0.908, AMES: 0.495, DILI: 0.92, ClinTox: 0.759, HIA_Hou: 0.962, BBB_Martins: 0.405, Caco2_Wang: -5.026, Solubility_AqSolDB: -4.681, CYP3A4_Veith: 0.553, CYP1A2_Veith: 0.191, Pgp_Broccatelli: 0.834, Bioavailability_Ma: 0.658, 'NR-AhR': 0.646, SA_Score: 2.6 } },
  { name: 'neratinib', smiles: 'CCOc1cc2ncc(C#N)c(Nc3ccc(OCc4ccccn4)c(Cl)c3)c2cc1NC(=O)/C=C/CN(C)C', customProps: { pChEMBL: 8.0, IC50_nM: 10.0, hERG: 0.805, AMES: 0.335, DILI: 0.981, ClinTox: 0.495, HIA_Hou: 0.98, BBB_Martins: 0.157, Caco2_Wang: -4.998, Solubility_AqSolDB: -5.39, CYP3A4_Veith: 0.454, CYP1A2_Veith: 0.058, Pgp_Broccatelli: 0.872, Bioavailability_Ma: 0.843, 'NR-AhR': 0.411, SA_Score: 2.88 } },
  { name: 'osimertinib', smiles: 'C=CC(=O)Nc1cc(Nc2nccc(-c3cn(C)c4ccccc34)n2)c(OC)cc1N(C)CCN(C)C', customProps: { pChEMBL: 9.0, IC50_nM: 1.0, hERG: 0.932, AMES: 0.618, DILI: 0.914, ClinTox: 0.797, HIA_Hou: 0.977, BBB_Martins: 0.387, Caco2_Wang: -5.142, Solubility_AqSolDB: -4.854, CYP3A4_Veith: 0.558, CYP1A2_Veith: 0.372, Pgp_Broccatelli: 0.67, Bioavailability_Ma: 0.802, 'NR-AhR': 0.849, SA_Score: 2.92 } },
  { name: 'rociletinib', smiles: 'C=CC(=O)Nc1cccc(Nc2nc(Nc3ccc(N4CCN(C(C)=O)CC4)cc3OC)ncc2C(F)(F)F)c1', customProps: { pChEMBL: 7.7, IC50_nM: 20.0, hERG: 0.877, AMES: 0.293, DILI: 0.982, ClinTox: 0.482, HIA_Hou: 0.994, BBB_Martins: 0.173, Caco2_Wang: -5.214, Solubility_AqSolDB: -5.438, CYP3A4_Veith: 0.567, CYP1A2_Veith: 0.061, Pgp_Broccatelli: 0.925, Bioavailability_Ma: 0.793, 'NR-AhR': 0.582, SA_Score: 2.74 } },
  { name: 'olmutinib', smiles: 'C=CC(=O)Nc1cccc(Oc2nc(Nc3ccc(N4CCN(C)CC4)cc3)nc3ccsc23)c1', customProps: { pChEMBL: 8.1, IC50_nM: 7.9, hERG: 0.861, AMES: 0.531, DILI: 0.972, ClinTox: 0.552, HIA_Hou: 0.977, BBB_Martins: 0.276, Caco2_Wang: -4.937, Solubility_AqSolDB: -5.955, CYP3A4_Veith: 0.251, CYP1A2_Veith: 0.135, Pgp_Broccatelli: 0.917, Bioavailability_Ma: 0.683, 'NR-AhR': 0.666, SA_Score: 2.62 } },
  { name: 'lazertinib', smiles: 'C=CC(=O)Nc1cc(Nc2nccc(-n3cc(CN(C)C)c(-c4ccccc4)n3)n2)c(OC)cc1N1CCOCC1', customProps: { pChEMBL: 8.8, IC50_nM: 1.6, hERG: 0.894, AMES: 0.231, DILI: 0.981, ClinTox: 0.714, HIA_Hou: 0.979, BBB_Martins: 0.169, Caco2_Wang: -5.269, Solubility_AqSolDB: -4.603, CYP3A4_Veith: 0.31, CYP1A2_Veith: 0.019, Pgp_Broccatelli: 0.86, Bioavailability_Ma: 0.871, 'NR-AhR': 0.312, SA_Score: 2.94 } },
  { name: 'mobocertinib', smiles: 'C=CC(=O)Nc1cc(Nc2ncc(C(=O)OC(C)C)c(-c3cn(C)c4ccccc34)n2)c(OC)cc1N(C)CCN(C)C', customProps: { pChEMBL: 8.4, IC50_nM: 4.0, hERG: 0.934, AMES: 0.531, DILI: 0.946, ClinTox: 0.772, HIA_Hou: 0.977, BBB_Martins: 0.32, Caco2_Wang: -5.038, Solubility_AqSolDB: -5.428, CYP3A4_Veith: 0.459, CYP1A2_Veith: 0.154, Pgp_Broccatelli: 0.901, Bioavailability_Ma: 0.814, 'NR-AhR': 0.61, SA_Score: 3.15 } },
  { name: 'imatinib', smiles: 'Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1Nc1nccc(-c2cccnc2)n1', customProps: { pChEMBL: 6.1, IC50_nM: 794.0, hERG: 0.984, AMES: 0.183, DILI: 0.912, ClinTox: 0.869, HIA_Hou: 0.997, BBB_Martins: 0.512, Caco2_Wang: -5.448, Solubility_AqSolDB: -4.53, CYP3A4_Veith: 0.785, CYP1A2_Veith: 0.148, Pgp_Broccatelli: 0.844, Bioavailability_Ma: 0.831, 'NR-AhR': 0.687, SA_Score: 2.33 } },
  { name: 'dasatinib', smiles: 'Cc1nc(Nc2ncc(C(=O)Nc3c(C)cccc3Cl)s2)cc(N2CCN(CCO)CC2)n1', customProps: { pChEMBL: 7.1, IC50_nM: 79.4, hERG: 0.912, AMES: 0.569, DILI: 0.944, ClinTox: 0.692, HIA_Hou: 0.995, BBB_Martins: 0.637, Caco2_Wang: -5.3, Solubility_AqSolDB: -4.255, CYP3A4_Veith: 0.566, CYP1A2_Veith: 0.143, Pgp_Broccatelli: 0.717, Bioavailability_Ma: 0.863, 'NR-AhR': 0.514, SA_Score: 2.65 } },
  { name: 'nilotinib', smiles: 'Cc1cn(-c2cc(NC(=O)c3ccc(C)c(Nc4nccc(-c5cccnc5)n4)c3)cc(C(F)(F)F)c2)cn1', customProps: { pChEMBL: 5.9, IC50_nM: 1259.0, hERG: 0.962, AMES: 0.297, DILI: 0.996, ClinTox: 0.354, HIA_Hou: 1.0, BBB_Martins: 0.171, Caco2_Wang: -5.435, Solubility_AqSolDB: -4.99, CYP3A4_Veith: 0.996, CYP1A2_Veith: 0.884, Pgp_Broccatelli: 0.75, Bioavailability_Ma: 0.939, 'NR-AhR': 0.973, SA_Score: 2.71 } },
  { name: 'sorafenib', smiles: 'CNC(=O)c1cc(Oc2ccc(NC(=O)Nc3ccc(Cl)c(C(F)(F)F)c3)cc2)ccn1', customProps: { pChEMBL: 5.6, IC50_nM: 2512.0, hERG: 0.569, AMES: 0.157, DILI: 0.989, ClinTox: 0.13, HIA_Hou: 0.999, BBB_Martins: 0.302, Caco2_Wang: -5.009, Solubility_AqSolDB: -5.922, CYP3A4_Veith: 0.327, CYP1A2_Veith: 0.392, Pgp_Broccatelli: 0.805, Bioavailability_Ma: 0.922, 'NR-AhR': 0.518, SA_Score: 2.27 } },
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
