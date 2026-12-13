import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAdmetAIEndpoint } from '../admetAI';
import {
  ADMET_BACKEND_STORAGE_KEY,
  buildAdmetPredictBody,
  getAdmetBackend,
  getKermtEndpoint,
  KERMT_BACKBONE_MESSAGE,
  KERMT_ENDPOINT_STORAGE_KEY,
  KermtNoPropertyError,
  mapKermtPredictResponse,
  propertyKeysForDisplay,
  setAdmetBackend,
  setKermtEndpoint,
} from '../admetBackend';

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
    expect(getKermtEndpoint()).toBe('');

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
