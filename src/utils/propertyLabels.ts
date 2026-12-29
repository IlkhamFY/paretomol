const PROPERTY_LABELS: Record<string, string> = {
  SC: 'Synth. est.',
  SA_Score: 'SA score',
  RAScore: 'RAScore',
  SCScore: 'SCScore',
  Vendors: 'Vendors',
  ZincCatalogs: 'ZINC catalogs',
  Price: 'Price ($/g)',
  MW: 'MW',
  LogP: 'LogP',
  LogS: 'LogS',
  TPSA: 'TPSA',
  HBD: 'HBD',
  HBA: 'HBA',
  RotBonds: 'RotB',
  FrCSP3: 'Fsp³',
  QED: 'QED',
};

export function labelFor(key: string): string {
  return PROPERTY_LABELS[key] ?? key;
}
