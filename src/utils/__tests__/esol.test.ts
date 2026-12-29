import { describe, expect, it } from 'vitest';
import { computeEsolLogS, esolClass } from '../esol';
import { inferObjectiveDirection } from '../objectives';
import { parseAndAnalyze } from '../chem';
import type { RDKitModule } from '../rdkitTypes';

async function loadTestRDKit(): Promise<RDKitModule> {
  const mod = (await import('@rdkit/rdkit')) as unknown as { default: () => Promise<RDKitModule> };
  const RDKit = await mod.default();
  (globalThis as { RDKitModule?: RDKitModule }).RDKitModule = RDKit;
  return RDKit;
}

describe('ESOL LogS (Delaney 2004)', () => {
  it('computes the Delaney equation and guards zero heavy atoms', () => {
    expect(computeEsolLogS({ logP: 1.3101, mw: 180.15899, rotBonds: 2, aromaticAtoms: 6, heavyAtoms: 13 })).toBe(-1.99);
    expect(computeEsolLogS({ logP: 0, mw: 46.069, rotBonds: 0, aromaticAtoms: 0, heavyAtoms: 3 })).toBe(-0.13);
    expect(computeEsolLogS({ logP: 0, mw: 0, rotBonds: 0, aromaticAtoms: 0, heavyAtoms: 0 })).toBe(0.16);
  });

  it('classifies solubility across all tiers', () => {
    expect(esolClass(0.2)).toEqual({ label: 'Highly soluble', short: 'High', tone: 'pass' });
    expect(esolClass(-1.99)).toEqual({ label: 'Very soluble', short: 'Very sol.', tone: 'pass' });
    expect(esolClass(-3.09)).toEqual({ label: 'Soluble', short: 'Soluble', tone: 'pass' });
    expect(esolClass(-4.17)).toEqual({ label: 'Moderately soluble', short: 'Moderate', tone: 'warn' });
    expect(esolClass(-7.5)).toEqual({ label: 'Poorly soluble', short: 'Poor', tone: 'fail' });
    expect(esolClass(-11.2)).toEqual({ label: 'Insoluble', short: 'Insoluble', tone: 'fail' });
  });

  it('infers LogS and ESOL as max objectives', () => {
    expect(inferObjectiveDirection('LogS')).toBe('max');
    expect(inferObjectiveDirection('ESOL')).toBe('max');
  });

  it('computes finite LogS through RDKit WASM including aliphatic molecules', async () => {
    await loadTestRDKit();
    const input = [
      'CCO ethanol',
      'CN1C=NC2=C1C(=O)N(C(=O)N2C)C caffeine',
      'CC(=O)Oc1ccccc1C(=O)O aspirin',
      'CC(C)Cc1ccc(cc1)C(C)C(=O)O ibuprofen',
      'C#Cc1cccc(Nc2ncnc3cc(OCCOC)c(OCCOC)cc23)c1 erlotinib',
    ].join('\n');
    const res = await parseAndAnalyze(input, { allowExternalLookups: false });
    const byName = new Map(res.molecules.map((m) => [m.name, m.props.LogS]));

    expect(Number.isFinite(byName.get('ethanol'))).toBe(true);
    expect(byName.get('ethanol')).toBeCloseTo(-0.12, 1);
    expect(byName.get('caffeine')).toBeCloseTo(-0.87, 2);
    expect(byName.get('aspirin')).toBeCloseTo(-1.99, 2);
    expect(byName.get('ibuprofen')).toBeCloseTo(-3.09, 2);
    expect(byName.get('erlotinib')).toBeCloseTo(-4.17, 2);
  }, 15_000);
});
