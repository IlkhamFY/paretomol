import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAdmetAIEndpoint } from '../admetAI';
import {
  ADMET_BACKEND_STORAGE_KEY,
  buildAdmetPredictBody,
  getAdmetBackend,
  getKermtEndpoint,
  KERMT_BACKBONE_MESSAGE,
  KERMT_DEFAULT_ENDPOINT,
  KERMT_ENDPOINT_STORAGE_KEY,
  KERMT_ORAL_PROFILE_TASKS,
  KermtNoPropertyError,
  mapKermtPredictResponse,
  propertyKeysForDisplay,
  setAdmetBackend,
  setKermtEndpoint,
} from '../admetBackend';
import { predictWithKermt } from '../kermt';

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
  it('defaults to ADMET-AI and keeps that endpoint independent of KERMT', () => {
    installStorage();
    expect(getAdmetBackend()).toBe('admet-ai');
    expect(getAdmetAIEndpoint()).toBe('https://ilkhamfy-admet-ai-api.hf.space');
    expect(getKermtEndpoint()).toBe(KERMT_DEFAULT_ENDPOINT);

    setAdmetBackend('kermt');
    setKermtEndpoint('https://example.test/kermt/');
    expect(getAdmetBackend()).toBe('kermt');
    expect(getKermtEndpoint()).toBe('https://example.test/kermt');
    expect(localStorage.getItem(ADMET_BACKEND_STORAGE_KEY)).toBe('kermt');
    expect(localStorage.getItem(KERMT_ENDPOINT_STORAGE_KEY)).toBe('https://example.test/kermt');
    expect(localStorage.getItem('admetai_endpoint')).toBeNull();
    expect(getAdmetAIEndpoint()).toBe('https://ilkhamfy-admet-ai-api.hf.space');
  });

  it('treats any stored value other than kermt as ADMET-AI', () => {
    const store = installStorage();
    store.set(ADMET_BACKEND_STORAGE_KEY, 'chemprop');
    expect(getAdmetBackend()).toBe('admet-ai');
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

describe('property column selection', () => {
  const admetKeys = ['hERG', 'Caco2_Wang'] as const;
  const meta = {
    hERG: { category: 'toxicity' },
    Caco2_Wang: { category: 'absorption' },
  };

  it('keeps the ADMET-AI column set on the default backend', () => {
    expect(propertyKeysForDisplay('admet-ai', [{ kinetic_logSaq: 1 }], 'all', admetKeys, meta))
      .toEqual(['hERG', 'Caco2_Wang']);
    expect(propertyKeysForDisplay('admet-ai', [], 'toxicity', admetKeys, meta))
      .toEqual(['hERG']);
  });

  it('shows only returned KERMT keys', () => {
    expect(propertyKeysForDisplay(
      'kermt',
      [{ kinetic_logSaq: -1 }, { kinetic_logSaq: -2, hERG: 0.4 }],
      'all',
      admetKeys,
      meta,
    )).toEqual(['kinetic_logSaq', 'hERG']);
    expect(propertyKeysForDisplay(
      'kermt',
      [{ kinetic_logSaq: -1, hERG: 0.4 }],
      'toxicity',
      admetKeys,
      meta,
    )).toEqual(['hERG']);
  });
});
