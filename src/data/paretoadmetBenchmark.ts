export type AdmetGroup = 'Absorption' | 'Distribution' | 'Metabolism' | 'Excretion' | 'Toxicity';

export type BenchmarkMetric = 'MAE' | 'AUROC' | 'AUPRC' | 'Spearman';

export interface ParetoAdmetRow {
  group: AdmetGroup;
  endpoint: string;
  label: string;
  metric: BenchmarkMetric;
  paretoAdmet: string;
  admetAi: string;
  tdcRank: number;
}

/** Verified five-seed TDC test scores from paretoadmet/README.md and results/summary_all22.csv. */
export const PARETOADMET_BENCHMARK: ParetoAdmetRow[] = [
  { group: 'Absorption', endpoint: 'caco2_wang', label: 'Caco-2 Wang', metric: 'MAE', paretoAdmet: '0.297 ± 0.012', admetAi: '0.330 ± 0.024', tdcRank: 8 },
  { group: 'Absorption', endpoint: 'hia_hou', label: 'HIA Hou', metric: 'AUROC', paretoAdmet: '0.992 ± 0.003', admetAi: '0.981 ± 0.002', tdcRank: 2 },
  { group: 'Absorption', endpoint: 'pgp_broccatelli', label: 'Pgp Broccatelli', metric: 'AUROC', paretoAdmet: '0.943 ± 0.002', admetAi: '0.886 ± 0.016', tdcRank: 1 },
  { group: 'Absorption', endpoint: 'bioavailability_ma', label: 'Bioavailability Ma', metric: 'AUROC', paretoAdmet: '0.731 ± 0.007', admetAi: '0.667 ± 0.068', tdcRank: 6 },
  { group: 'Absorption', endpoint: 'lipophilicity_astrazeneca', label: 'Lipophilicity AstraZeneca', metric: 'MAE', paretoAdmet: '0.404 ± 0.002', admetAi: '0.467 ± 0.006', tdcRank: 1 },
  { group: 'Absorption', endpoint: 'solubility_aqsoldb', label: 'Solubility AqSolDB', metric: 'MAE', paretoAdmet: '0.686 ± 0.002', admetAi: '0.761 ± 0.025', tdcRank: 1 },
  { group: 'Distribution', endpoint: 'bbb_martins', label: 'BBB Martins', metric: 'AUROC', paretoAdmet: '0.932 ± 0.001', admetAi: '0.869 ± 0.027', tdcRank: 1 },
  { group: 'Distribution', endpoint: 'ppbr_az', label: 'PPBR AZ', metric: 'MAE', paretoAdmet: '6.757 ± 0.055', admetAi: '8.288 ± 0.173', tdcRank: 1 },
  { group: 'Distribution', endpoint: 'vdss_lombardo', label: 'VDss Lombardo', metric: 'Spearman', paretoAdmet: '0.701 ± 0.005', admetAi: '0.389 ± 0.075', tdcRank: 3 },
  { group: 'Metabolism', endpoint: 'cyp2c9_veith', label: 'CYP2C9 Veith', metric: 'AUPRC', paretoAdmet: '0.812 ± 0.002', admetAi: '0.777 ± 0.003', tdcRank: 5 },
  { group: 'Metabolism', endpoint: 'cyp2d6_veith', label: 'CYP2D6 Veith', metric: 'AUPRC', paretoAdmet: '0.727 ± 0.003', admetAi: '0.673 ± 0.007', tdcRank: 3 },
  { group: 'Metabolism', endpoint: 'cyp3a4_veith', label: 'CYP3A4 Veith', metric: 'AUPRC', paretoAdmet: '0.897 ± 0.001', admetAi: '0.876 ± 0.003', tdcRank: 4 },
  { group: 'Metabolism', endpoint: 'cyp2c9_substrate_carbonmangels', label: 'CYP2C9 substrate', metric: 'AUPRC', paretoAdmet: '0.434 ± 0.016', admetAi: '0.400 ± 0.008', tdcRank: 5 },
  { group: 'Metabolism', endpoint: 'cyp2d6_substrate_carbonmangels', label: 'CYP2D6 substrate', metric: 'AUPRC', paretoAdmet: '0.713 ± 0.005', admetAi: '0.686 ± 0.031', tdcRank: 4 },
  { group: 'Metabolism', endpoint: 'cyp3a4_substrate_carbonmangels', label: 'CYP3A4 substrate', metric: 'AUROC', paretoAdmet: '0.644 ± 0.004', admetAi: '0.619 ± 0.030', tdcRank: 7 },
  { group: 'Excretion', endpoint: 'half_life_obach', label: 'Half-life Obach', metric: 'Spearman', paretoAdmet: '0.557 ± 0.010', admetAi: '0.239 ± 0.019', tdcRank: 3 },
  { group: 'Excretion', endpoint: 'clearance_hepatocyte_az', label: 'Clearance hepatocyte AZ', metric: 'Spearman', paretoAdmet: '0.488 ± 0.008', admetAi: '0.430 ± 0.021', tdcRank: 3 },
  { group: 'Excretion', endpoint: 'clearance_microsome_az', label: 'Clearance microsome AZ', metric: 'Spearman', paretoAdmet: '0.640 ± 0.003', admetAi: '0.599 ± 0.025', tdcRank: 1 },
  { group: 'Toxicity', endpoint: 'ld50_zhu', label: 'LD50 Zhu', metric: 'MAE', paretoAdmet: '0.537 ± 0.003', admetAi: '0.625 ± 0.022', tdcRank: 1 },
  { group: 'Toxicity', endpoint: 'herg', label: 'hERG', metric: 'AUROC', paretoAdmet: '0.862 ± 0.008', admetAi: '0.840 ± 0.007', tdcRank: 5 },
  { group: 'Toxicity', endpoint: 'ames', label: 'Ames', metric: 'AUROC', paretoAdmet: '0.879 ± 0.002', admetAi: '0.850 ± 0.004', tdcRank: 1 },
  { group: 'Toxicity', endpoint: 'dili', label: 'DILI', metric: 'AUROC', paretoAdmet: '0.915 ± 0.002', admetAi: '0.887 ± 0.011', tdcRank: 6 },
];

export const ADMET_GROUPS: AdmetGroup[] = ['Absorption', 'Distribution', 'Metabolism', 'Excretion', 'Toxicity'];
