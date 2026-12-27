import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAdmetAIEndpoint, PRIMARY_ADMET_KEYS } from '../admetAI';
import {
  ADMET_BACKEND_STORAGE_KEY,
  ADMET_CACHE_BACKEND_KEY,
  buildAdmetPredictBody,
  cacheMatchesBackend,
  extractDrugBankPercentiles,
  formatPercentileSummary,
  getAdmetBackend,
  getKermtEndpoint,
  heatmapEndpointsForSources,
  HYBRID_ADMET_AI_FILL_COUNT,
  KERMT_BACKBONE_MESSAGE,
  KERMT_DEFAULT_ENDPOINT,
  KERMT_ENDPOINT_STORAGE_KEY,
  KERMT_ORAL_PROFILE_TASKS,
  KermtNoPropertyError,
  mapKermtPredictResponse,
  mergeHybridPredictions,
  propertyKeysForDisplay,
  restoreCachedPredictions,
  setAdmetBackend,
  setKermtEndpoint,
  shouldShowRadar,
  summarizeRisk,
  writePredictionCache,
} from '../admetBackend';
import { predictHybrid, predictWithKermt } from '../kermt';

function installStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  });
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ADMET backend selector', () => {
  it('defaults to ParetoADMET hybrid and keeps endpoints independent', () => {
    installStorage();
    expect(getAdmetBackend()).toBe('hybrid');
    expect(getAdmetAIEndpoint()).toBe('https://ilkhamfy-admet-ai-api.hf.space');
    expect(getKermtEndpoint()).toBe(KERMT_DEFAULT_ENDPOINT);
    expect(HYBRID_ADMET_AI_FILL_COUNT).toBe(38);

    setAdmetBackend('paretoadmet');
    setKermtEndpoint('https://example.test/kermt/');
    expect(getAdmetBackend()).toBe('paretoadmet');
    expect(getKermtEndpoint()).toBe('https://example.test/kermt');
    expect(localStorage.getItem(ADMET_BACKEND_STORAGE_KEY)).toBe('paretoadmet');
    expect(localStorage.getItem(KERMT_ENDPOINT_STORAGE_KEY)).toBe('https://example.test/kermt');
    expect(localStorage.getItem('admetai_endpoint')).toBeNull();
    expect(getAdmetAIEndpoint()).toBe('https://ilkhamfy-admet-ai-api.hf.space');
  });

  it('maps a stored kermt backend to ParetoADMET 4-oral and keeps an explicit ADMET-AI choice', () => {
    const store = installStorage();
    store.set(ADMET_BACKEND_STORAGE_KEY, 'kermt');
    expect(getAdmetBackend()).toBe('paretoadmet');
    store.set(ADMET_BACKEND_STORAGE_KEY, 'admet-ai');
    expect(getAdmetBackend()).toBe('admet-ai');
    store.set(ADMET_BACKEND_STORAGE_KEY, 'chemprop');
    expect(getAdmetBackend()).toBe('hybrid');
  });
});

describe('KERMT request and response mapping', () => {
  it('posts the same smiles body the ADMET-AI client uses', () => {
    expect(buildAdmetPredictBody(['CCO', 'c1ccccc1'], ['ethanol', 'benzene'])).toEqual({
      smiles: ['CCO', 'c1ccccc1'],
      names: ['ethanol', 'benzene'],
    });
  });

  it('keeps only finite scalar endpoints the checkpoint returned', () => {
    const mapped = mapKermtPredictResponse({
      results: [
        {
          name: 'ethanol',
          smiles: 'CCO',
          kinetic_logSaq: -1.25,
          LogD_pH_7_4: 0.4,
          note: 'ignore me',
          embeddings: [0.1, 0.2, 0.3],
          hERG: Number.NaN,
        },
      ],
      properties: ['kinetic_logSaq', 'LogD_pH_7_4'],
      version: 'user-finetune',
    });
    expect(mapped.properties).toEqual(['kinetic_logSaq', 'LogD_pH_7_4']);
    expect(mapped.results[0]).toEqual({
      name: 'ethanol',
      smiles: 'CCO',
      kinetic_logSaq: -1.25,
      LogD_pH_7_4: 0.4,
    });
    expect(mapped.results[0]).not.toHaveProperty('hERG');
    expect(mapped.results[0]).not.toHaveProperty('Caco2_Wang');
  });

  it('refuses an embedding-only backbone payload', () => {
    expect(() => mapKermtPredictResponse({
      task_heads: false,
      results: [{ smiles: 'CCO', embeddings: [1, 2, 3] }],
    })).toThrow(KermtNoPropertyError);

    expect(() => mapKermtPredictResponse({
      results: [{ smiles: 'CCO', atom_from_atom: [0.5, 0.5] }],
    })).toThrow(KERMT_BACKBONE_MESSAGE);
  });

  it('does not invent columns that a molecule did not receive', () => {
    const mapped = mapKermtPredictResponse({
      results: [
        { smiles: 'CCO', kinetic_logSaq: -1 },
        { smiles: 'CCN', LogD_pH_7_4: 0.2 },
      ],
    });
    expect(mapped.results[0]).not.toHaveProperty('LogD_pH_7_4');
    expect(mapped.results[1]).not.toHaveProperty('kinetic_logSaq');
    expect(mapped.properties).toEqual(['kinetic_logSaq', 'LogD_pH_7_4']);
  });
});

describe('KERMT oral-profile client', () => {
  it('keeps the four TDC probabilities a fine-tuned Space returns', async () => {
    installStorage();
    setKermtEndpoint('https://example.test/kermt/');
    const body = {
      task_heads: true,
      backbone: 'nvidia/NV-KERMT-70M-v2-1',
      version: 'kermt-oral-profile',
      properties: [...KERMT_ORAL_PROFILE_TASKS],
      results: [
        {
          name: 'ethanol',
          smiles: 'CCO',
          HIA_Hou: 0.91,
          BBB_Martins: 0.12,
          Pgp_Broccatelli: 0.04,
          Bioavailability_Ma: 0.77,
        },
        {
          name: 'benzene',
          smiles: 'c1ccccc1',
          HIA_Hou: 0.98,
          BBB_Martins: 0.81,
          Pgp_Broccatelli: 0.22,
          Bioavailability_Ma: 0.64,
        },
      ],
    };
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => ({
      ok: true,
      json: async () => body,
      text: async () => JSON.stringify(body),
      init,
    }));
    vi.stubGlobal('fetch', fetchMock);

    const rows = await predictWithKermt([
      { name: 'ethanol', smiles: 'CCO' },
      { name: 'benzene', smiles: 'c1ccccc1' },
    ]);

    expect(fetchMock).toHaveBeenCalledOnce();
    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(fetchMock.mock.calls[0][0]).toBe('https://example.test/kermt/predict');
    expect(JSON.parse(String(request.body))).toEqual({
      smiles: ['CCO', 'c1ccccc1'],
      names: ['ethanol', 'benzene'],
    });
    expect(rows).toEqual(body.results);
    for (const task of KERMT_ORAL_PROFILE_TASKS) {
      expect(typeof rows[0][task]).toBe('number');
    }
  });

  it('surfaces the Space error when no fine-tuned checkpoint is mounted', async () => {
    installStorage();
    setKermtEndpoint('https://example.test/kermt');
    const payload = {
      task_heads: false,
      error: 'No fine-tuned KERMT checkpoint is mounted. Train one with training/kermt-admet/train.py and mount model.pt.',
    };
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      status: 503,
      text: async () => JSON.stringify(payload),
      json: async () => payload,
    })));

    await expect(predictWithKermt([{ name: 'ethanol', smiles: 'CCO' }]))
      .rejects.toThrow(/No fine-tuned KERMT checkpoint is mounted/);
  });
});

describe('hybrid merge and source attribution', () => {
  const molecules = [{ name: 'ethanol', smiles: 'CCO' }];
  const pareto = [{
    name: 'ethanol',
    smiles: 'CCO',
    HIA_Hou: 0.91,
    BBB_Martins: 0.12,
    Pgp_Broccatelli: 0.04,
    Bioavailability_Ma: 0.77,
  }];
  const admet = [{
    name: 'ethanol',
    smiles: 'CCO',
    HIA_Hou: 0.55,
    BBB_Martins: 0.44,
    Pgp_Broccatelli: 0.33,
    Bioavailability_Ma: 0.22,
    hERG: 0.18,
    Caco2_Wang: -4.7,
    SA_Score: 2.1,
  }];

  it('lets ParetoADMET lead on the four oral endpoints and ADMET-AI fill the rest', () => {
    const merged = mergeHybridPredictions(molecules, pareto, admet);
    expect(merged.results[0].HIA_Hou).toBe(0.91);
    expect(merged.results[0].BBB_Martins).toBe(0.12);
    expect(merged.results[0].hERG).toBe(0.18);
    expect(merged.results[0].Caco2_Wang).toBe(-4.7);
    expect(merged.sources[0].HIA_Hou).toBe('paretoadmet');
    expect(merged.sources[0].hERG).toBe('admet-ai');
    expect(merged.sources[0].Caco2_Wang).toBe('admet-ai');
    expect(merged.warnings).toEqual([]);
  });

  it('keeps ADMET-AI oral values when ParetoADMET fails', () => {
    const merged = mergeHybridPredictions(molecules, null, admet, { pareto: 'timeout' });
    expect(merged.paretoOk).toBe(false);
    expect(merged.admetOk).toBe(true);
    expect(merged.results[0].HIA_Hou).toBe(0.55);
    expect(merged.sources[0].HIA_Hou).toBe('admet-ai');
    expect(merged.warnings[0]).toMatch(/ParetoADMET was unavailable/);
  });

  it('keeps ParetoADMET oral values when ADMET-AI fails', () => {
    const merged = mergeHybridPredictions(molecules, pareto, null, { admet: 'offline' });
    expect(merged.results[0].HIA_Hou).toBe(0.91);
    expect(merged.results[0]).not.toHaveProperty('hERG');
    expect(merged.sources[0].HIA_Hou).toBe('paretoadmet');
    expect(merged.warnings.some(w => /ADMET-AI was unavailable/.test(w))).toBe(true);
  });

  it('queries both Spaces and still returns a partial table if one fails', async () => {
    installStorage();
    setKermtEndpoint('https://example.test/pareto');
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('pareto')) {
        return {
          ok: true,
          json: async () => ({ results: pareto, task_heads: true }),
          text: async (): Promise<string> => '',
        };
      }
      return {
        ok: false,
        status: 503,
        text: async () => 'sleeping',
        json: async () => ({}),
      };
    }));

    const merged = await predictHybrid(molecules);
    expect(merged.paretoOk).toBe(true);
    expect(merged.admetOk).toBe(false);
    expect(merged.results[0].Bioavailability_Ma).toBe(0.77);
    expect(merged.sources[0].Bioavailability_Ma).toBe('paretoadmet');
  });

  it('does not misassign rows by index when a backend omits or reorders molecules', () => {
    const pair = [
      { name: 'ethanol', smiles: 'CCO' },
      { name: 'benzene', smiles: 'c1ccccc1' },
    ];
    const paretoOnlyBenzene = [{
      name: 'benzene',
      smiles: 'c1ccccc1',
      HIA_Hou: 0.99,
      BBB_Martins: 0.88,
      Pgp_Broccatelli: 0.11,
      Bioavailability_Ma: 0.66,
    }];
    const admetReversed = [
      { name: 'benzene', smiles: 'c1ccccc1', HIA_Hou: 0.5, hERG: 0.42 },
      { name: 'ethanol', smiles: 'CCO', HIA_Hou: 0.81, hERG: 0.05 },
    ];

    const merged = mergeHybridPredictions(pair, paretoOnlyBenzene, admetReversed);
    expect(merged.results[0].HIA_Hou).toBe(0.81);
    expect(merged.results[0].hERG).toBe(0.05);
    expect(merged.sources[0].HIA_Hou).toBe('admet-ai');
    expect(merged.results[0]).not.toHaveProperty('BBB_Martins');
    expect(merged.results[1].HIA_Hou).toBe(0.99);
    expect(merged.results[1].BBB_Martins).toBe(0.88);
    expect(merged.results[1].hERG).toBe(0.42);
    expect(merged.sources[1].HIA_Hou).toBe('paretoadmet');
    expect(merged.sources[1].hERG).toBe('admet-ai');
  });
});

describe('property column selection', () => {
  const admetKeys = ['hERG', 'Caco2_Wang', 'HIA_Hou'] as const;
  const meta = {
    hERG: { category: 'toxicity' },
    Caco2_Wang: { category: 'absorption' },
    HIA_Hou: { category: 'absorption' },
  };

  it('keeps the ADMET-AI column set on the ADMET-AI backend', () => {
    expect(propertyKeysForDisplay('admet-ai', [{ kinetic_logSaq: 1 }], 'all', admetKeys, meta))
      .toEqual(['hERG', 'Caco2_Wang', 'HIA_Hou']);
    expect(propertyKeysForDisplay('admet-ai', [], 'toxicity', admetKeys, meta))
      .toEqual(['hERG']);
  });

  it('leads hybrid columns with ParetoADMET oral keys', () => {
    expect(propertyKeysForDisplay(
      'hybrid',
      [{ HIA_Hou: 0.9, hERG: 0.2, Caco2_Wang: -4.7 }],
      'all',
      admetKeys,
      meta,
    )).toEqual(['HIA_Hou', 'hERG', 'Caco2_Wang']);
  });

  it('shows only returned ParetoADMET keys', () => {
    expect(propertyKeysForDisplay(
      'paretoadmet',
      [{ kinetic_logSaq: -1 }, { kinetic_logSaq: -2, hERG: 0.4 }],
      'all',
      admetKeys,
      meta,
    )).toEqual(['kinetic_logSaq', 'hERG']);
    expect(propertyKeysForDisplay(
      'paretoadmet',
      [{ kinetic_logSaq: -1, hERG: 0.4 }],
      'toxicity',
      admetKeys,
      meta,
    )).toEqual(['hERG']);
  });
});

describe('drawer honesty helpers', () => {
  it('hides the radar when fewer than three axes are present', () => {
    expect(shouldShowRadar({ HIA_Hou: 0.9, BBB_Martins: 0.2 })).toBe(false);
    expect(shouldShowRadar({ HIA_Hou: 0.9, BBB_Martins: 0.2, hERG: 0.1 })).toBe(true);
  });

  it('does not call a molecule low risk when toxicity endpoints were not evaluated', () => {
    const oralOnly = summarizeRisk({ HIA_Hou: 0.92, BBB_Martins: 0.1, Pgp_Broccatelli: 0.05, Bioavailability_Ma: 0.8 });
    expect(oralOnly.evaluatedToxicity).toBe(false);
    expect(oralOnly.level).toBe('unevaluated');

    const withTox = summarizeRisk({ hERG: 0.1, AMES: 0.1, DILI: 0.1, ClinTox: 0.1, HIA_Hou: 0.9 });
    expect(withTox.evaluatedToxicity).toBe(true);
    expect(withTox.level).toBe('low');
  });

  it('offers ADMET-AI heatmap endpoints only for ADMET-AI sourced columns', () => {
    expect(heatmapEndpointsForSources(
      { hERG: 0.2, HIA_Hou: 0.9 },
      { hERG: 'admet-ai', HIA_Hou: 'paretoadmet' },
      ['hERG', 'HIA_Hou', 'AMES'],
    )).toEqual(['hERG']);
  });
});

describe('cache backend isolation', () => {
  it('does not restore customProps written by a different backend', () => {
    installStorage();
    const molecules = [{
      smiles: 'CCO',
      customProps: { HIA_Hou: 0.55, hERG: 0.2 },
    }];
    writePredictionCache('admet-ai', { CCO: { HIA_Hou: 'admet-ai', hERG: 'admet-ai' } });
    expect(cacheMatchesBackend('hybrid')).toBe(false);
    expect(restoreCachedPredictions(molecules, 'hybrid')).toBeNull();

    const restored = restoreCachedPredictions(molecules, 'admet-ai');
    expect(restored?.predictions.get('CCO')).toEqual({ HIA_Hou: 0.55, hERG: 0.2 });
    expect(restored?.sources.get('CCO')?.hERG).toBe('admet-ai');
    expect(localStorage.getItem(ADMET_CACHE_BACKEND_KEY)).toBe('admet-ai');
  });

  it('restores hybrid sources so oral columns stay attributed to ParetoADMET', () => {
    installStorage();
    writePredictionCache('hybrid', {
      CCO: { HIA_Hou: 'paretoadmet', hERG: 'admet-ai' },
    });
    const restored = restoreCachedPredictions(
      [{ smiles: 'CCO', customProps: { HIA_Hou: 0.91, hERG: 0.2, pChEMBL: 7.1 } }],
      'hybrid',
    );
    expect(restored?.predictions.get('CCO')).toEqual({ HIA_Hou: 0.91, hERG: 0.2 });
    expect(restored?.sources.get('CCO')).toEqual({ HIA_Hou: 'paretoadmet', hERG: 'admet-ai' });
    expect(PRIMARY_ADMET_KEYS.includes('HIA_Hou')).toBe(true);
  });

  it('round-trips DrugBank percentiles in backend-isolated cache', () => {
    installStorage();
    writePredictionCache(
      'hybrid',
      { CCO: { HIA_Hou: 'paretoadmet', hERG: 'admet-ai' } },
      { CCO: { hERG: 76.1, DILI: 83.4 } },
    );
    const restored = restoreCachedPredictions(
      [{ smiles: 'CCO', customProps: { HIA_Hou: 0.91, hERG: 0.2 } }],
      'hybrid',
    );
    expect(restored?.percentiles?.get('CCO')).toEqual({ hERG: 76.1, DILI: 83.4 });
    expect(restoreCachedPredictions([{ smiles: 'CCO', customProps: { hERG: 0.2 } }], 'admet-ai')).toBeNull();
  });
});

describe('DrugBank percentiles', () => {
  it('extracts both _pct and _drugbank_approved_percentile suffixes and ignores invalid entries', () => {
    const pct = extractDrugBankPercentiles({
      hERG_pct: 76.14,
      DILI_drugbank_approved_percentile: 83.1,
      AMES_pct: 120,
      HIA_Hou_pct: -5,
      ClinTox_pct: Number.NaN,
      unknown_endpoint_pct: 55,
      name: 'erlotinib',
    });
    expect(pct).toEqual({
      hERG: 76.1,
      DILI: 83.1,
      AMES: 100,
      HIA_Hou: 0,
    });
  });

  it('formats directional percentile summaries clearly', () => {
    const highRisk = formatPercentileSummary(82, 'low');
    expect(highRisk.pill).toBe('P82');
    expect(highRisk.sentence).toMatch(/82%/);
    expect(highRisk.tone).toBe('fail');

    const lowAbsorption = formatPercentileSummary(20, 'high');
    expect(lowAbsorption.pill).toBe('P20');
    expect(lowAbsorption.sentence).toMatch(/80%/);
    expect(lowAbsorption.tone).toBe('fail');

    const strongAbsorption = formatPercentileSummary(84, 'high');
    expect(strongAbsorption.pill).toBe('P84');
    expect(strongAbsorption.tone).toBe('pass');

    const neutral = formatPercentileSummary(62, null);
    expect(neutral.pill).toBe('P62');
    expect(neutral.sentence).toBe('62nd percentile of approved drugs');
    expect(neutral.tone).toBe('neutral');
    expect(formatPercentileSummary(83, null).sentence).toBe('83rd percentile of approved drugs');
    expect(formatPercentileSummary(11, null).sentence).toBe('11th percentile of approved drugs');
    expect(formatPercentileSummary(21, null).sentence).toBe('21st percentile of approved drugs');
  });
});
