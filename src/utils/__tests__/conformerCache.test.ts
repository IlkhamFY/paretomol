import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchConformer, peekConformer } from '../conformerCache';
import { setStrictOfflineMode } from '../privacy';

const okText = (text: string) => ({ ok: true, text: () => Promise.resolve(text) });
const notOk = () => ({ ok: false, text: () => Promise.resolve('') });

afterEach(() => {
  setStrictOfflineMode(false);
  vi.unstubAllGlobals();
});

describe('conformerCache', () => {
  it('deduplicates concurrent requests for the same SMILES and caches the 3D result', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okText('SDF3D'));
    vi.stubGlobal('fetch', fetchMock);

    const [a, b] = await Promise.all([fetchConformer('CCO_dedupe'), fetchConformer('CCO_dedupe')]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ sdf: 'SDF3D', is3D: true });
    expect(b).toBe(a);
    expect(peekConformer('CCO_dedupe')).toEqual({ sdf: 'SDF3D', is3D: true });
  });

  it('falls back to a 2D record when no 3D conformer exists', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(notOk()).mockResolvedValueOnce(okText('SDF2D'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchConformer('CCN_fallback');

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ sdf: 'SDF2D', is3D: false });
  });

  it('returns null on network failure and allows a later retry', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(okText('SDF3D'));
    vi.stubGlobal('fetch', fetchMock);

    expect(await fetchConformer('CCC_retry')).toBeNull();
    expect(peekConformer('CCC_retry')).toBeUndefined();
    expect(await fetchConformer('CCC_retry')).toEqual({ sdf: 'SDF3D', is3D: true });
  });

  it('skips PubChem requests when strict offline mode is enabled', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
    setStrictOfflineMode(true);
    const fetchMock = vi.fn().mockResolvedValue(okText('SDF3D'));
    vi.stubGlobal('fetch', fetchMock);

    expect(await fetchConformer('CCCC_offline')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
