import { describe, expect, it } from 'vitest';
import { compressPayload, decompressPayload, getInitialDemoFromUrl } from '../share';

describe('getInitialDemoFromUrl', () => {
  it('returns null when demo param is missing or unknown', () => {
    expect(getInitialDemoFromUrl('')).toBeNull();
    expect(getInitialDemoFromUrl('?tab=pareto')).toBeNull();
    expect(getInitialDemoFromUrl('?demo=unknown')).toBeNull();
  });

  it('resolves all supported demo presets and aliases case-insensitively', () => {
    expect(getInitialDemoFromUrl('?demo=egfr')).toBe('egfr');
    expect(getInitialDemoFromUrl('?demo=EGFR')).toBe('egfr');
    expect(getInitialDemoFromUrl('?demo=flagship')).toBe('egfr');
    expect(getInitialDemoFromUrl('?demo=kinase')).toBe('kinase');
    expect(getInitialDemoFromUrl('?demo=fda')).toBe('fda');
    expect(getInitialDemoFromUrl('?demo=fda_approved')).toBe('fda');
    expect(getInitialDemoFromUrl('?demo=statins')).toBe('statins');
    expect(getInitialDemoFromUrl('?demo=cns')).toBe('cns');
    expect(getInitialDemoFromUrl('?demo=cns_drugs')).toBe('cns');
    expect(getInitialDemoFromUrl('?demo=antihypertensives')).toBe('antihypertensives');
    expect(getInitialDemoFromUrl('?demo=cns&tab=egg')).toBe('cns');
  });
});

describe('payload compression', () => {
  it('round-trips SMILES payloads cleanly', () => {
    const raw = 'CCO ethanol\nCC(=O)Oc1ccccc1C(=O)O aspirin';
    const compressed = compressPayload(raw);
    expect(decompressPayload(compressed)).toBe(raw);
  });

  it('returns null for empty payloads', () => {
    expect(decompressPayload('')).toBeNull();
  });
});
