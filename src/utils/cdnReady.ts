import type { Mol3DNamespace, RDKitModule } from './rdkitTypes';

export const RDKIT_SCRIPT_ID = 'rdkit-cdn-script';
export const MOL3D_SCRIPT_ID = 'mol3d-cdn-script';

function waitForScriptGlobal<T>(
  readGlobal: () => T | undefined,
  scriptId: string,
  label: string,
  timeoutMs = 25000,
): Promise<T> {
  const existing = readGlobal();
  if (existing !== undefined) return Promise.resolve(existing);

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const scriptEl = typeof document !== 'undefined' ? document.getElementById(scriptId) : null;

    const cleanup = () => {
      if (scriptEl) {
        scriptEl.removeEventListener('load', onLoad);
        scriptEl.removeEventListener('error', onError);
      }
      clearInterval(pollId);
      clearTimeout(timeoutId);
    };

    const settleResolve = (value: T) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const settleReject = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onLoad = () => {
      const value = readGlobal();
      if (value !== undefined) {
        settleResolve(value);
        return;
      }
      settleReject(new Error(`${label} script loaded without exposing its global`));
    };

    const onError = () => {
      settleReject(new Error(`Failed to load ${label} from CDN`));
    };

    const pollId = setInterval(() => {
      const value = readGlobal();
      if (value !== undefined) settleResolve(value);
    }, 50);

    const timeoutId = setTimeout(() => {
      settleReject(new Error(`Timed out waiting for ${label} to load`));
    }, timeoutMs);

    if (scriptEl) {
      scriptEl.addEventListener('load', onLoad);
      scriptEl.addEventListener('error', onError);
    }
  });
}

export function waitForRDKitInit(): Promise<() => Promise<RDKitModule>> {
  return waitForScriptGlobal(
    () => {
      if (typeof window === 'undefined') return undefined;
      return typeof window.initRDKitModule === 'function' ? window.initRDKitModule : undefined;
    },
    RDKIT_SCRIPT_ID,
    'RDKit WASM',
  );
}

export function waitFor3Dmol(): Promise<Mol3DNamespace> {
  return waitForScriptGlobal(
    () => (typeof window === 'undefined' ? undefined : window.$3Dmol),
    MOL3D_SCRIPT_ID,
    '3Dmol.js',
  );
}
