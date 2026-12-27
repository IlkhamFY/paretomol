import { afterEach, describe, expect, it, vi } from 'vitest';
import { MOL3D_SCRIPT_ID, RDKIT_SCRIPT_ID, waitFor3Dmol, waitForRDKitInit } from '../cdnReady';
import { computeSandPTpsaDelta, warmQEDAlertQueries } from '../chem';
import type { RDKitMol, RDKitModule } from '../rdkitTypes';

interface MockScript {
  addEventListener: (event: string, listener: () => void) => void;
  removeEventListener: (event: string, listener: () => void) => void;
  dispatch: (event: string) => void;
}

function createMockScript(): MockScript {
  const listeners = new Map<string, Set<() => void>>();
  return {
    addEventListener: (event, listener) => {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
    },
    removeEventListener: (event, listener) => {
      listeners.get(event)?.delete(listener);
    },
    dispatch: (event) => {
      listeners.get(event)?.forEach((fn) => fn());
    },
  };
}

function installMockDom(scripts: Record<string, MockScript>) {
  const mockWindow: Record<string, unknown> = {};
  const mockDocument = {
    getElementById: (id: string) => scripts[id] ?? null,
  };
  vi.stubGlobal('window', mockWindow);
  vi.stubGlobal('document', mockDocument);
  return mockWindow;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('cdnReady', () => {
  it('resolves immediately when globals are already loaded', async () => {
    const rdkitInit = vi.fn();
    const mol3d = { createViewer: vi.fn() };
    const win = installMockDom({});
    win.initRDKitModule = rdkitInit;
    win.$3Dmol = mol3d;

    await expect(waitForRDKitInit()).resolves.toBe(rdkitInit);
    await expect(waitFor3Dmol()).resolves.toBe(mol3d);
  });

  it('waits for async script load event and returns the global', async () => {
    const rdkitScript = createMockScript();
    const mol3dScript = createMockScript();
    const win = installMockDom({
      [RDKIT_SCRIPT_ID]: rdkitScript,
      [MOL3D_SCRIPT_ID]: mol3dScript,
    });

    const rdkitInit = vi.fn();
    const mol3d = { createViewer: vi.fn() };
    const rdkitPromise = waitForRDKitInit();
    const mol3dPromise = waitFor3Dmol();

    win.initRDKitModule = rdkitInit;
    rdkitScript.dispatch('load');
    win.$3Dmol = mol3d;
    mol3dScript.dispatch('load');

    await expect(rdkitPromise).resolves.toBe(rdkitInit);
    await expect(mol3dPromise).resolves.toBe(mol3d);
  });

  it('rejects cleanly when a CDN script fails to load', async () => {
    const rdkitScript = createMockScript();
    const mol3dScript = createMockScript();
    installMockDom({
      [RDKIT_SCRIPT_ID]: rdkitScript,
      [MOL3D_SCRIPT_ID]: mol3dScript,
    });

    const rdkitPromise = waitForRDKitInit();
    const mol3dPromise = waitFor3Dmol();

    rdkitScript.dispatch('error');
    mol3dScript.dispatch('error');

    await expect(rdkitPromise).rejects.toThrow(/RDKit/);
    await expect(mol3dPromise).rejects.toThrow(/3Dmol/);
  });
});

describe('computeSandPTpsaDelta fast path', () => {
  it('skips SMARTS queries when smiles contains neither S nor P', () => {
    const getQmol = vi.fn();
    const getSubstructMatches = vi.fn();
    const rdkit = { get_qmol: getQmol } as unknown as RDKitModule;
    const mol = { get_substruct_matches: getSubstructMatches } as unknown as RDKitMol;

    expect(computeSandPTpsaDelta(mol, rdkit, 'CC(=O)Oc1ccccc1C(=O)O')).toBe(0);
    expect(getQmol).not.toHaveBeenCalled();
    expect(getSubstructMatches).not.toHaveBeenCalled();
  });
});

describe('warmQEDAlertQueries', () => {
  it('compiles QED alert queries incrementally without throwing', () => {
    vi.useFakeTimers();
    const deleteMock = vi.fn();
    const getQmol = vi.fn(() => ({ is_valid: () => true, delete: deleteMock }));
    const rdkit = { get_qmol: getQmol } as unknown as RDKitModule;

    warmQEDAlertQueries(rdkit);
    warmQEDAlertQueries(rdkit);
    vi.runAllTimers();

    expect(getQmol.mock.calls.length).toBeGreaterThan(0);
    expect(deleteMock).not.toHaveBeenCalled();
  });
});
