import { isStrictOfflineMode } from './privacy';

export interface Conformer {
  sdf: string;
  is3D: boolean;
}

const PUBCHEM_SDF = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/smiles/record/SDF';

const resolved = new Map<string, Conformer>();
const inflight = new Map<string, Promise<Conformer | null>>();

function canonicalize(smiles: string): string {
  const rdkit = typeof window === 'undefined' ? undefined : window.RDKitModule;
  if (!rdkit) return smiles;
  try {
    const mol = rdkit.get_mol(smiles);
    if (!mol || !mol.is_valid()) {
      mol?.delete();
      return smiles;
    }
    const canonical = mol.get_smiles();
    mol.delete();
    return canonical || smiles;
  } catch {
    return smiles;
  }
}

async function postSmiles(url: string, smiles: string): Promise<string | null> {
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `smiles=${encodeURIComponent(smiles)}`,
  });
  if (!resp.ok) return null;
  return resp.text();
}

async function download(smiles: string): Promise<Conformer | null> {
  const sdf3d = await postSmiles(`${PUBCHEM_SDF}?record_type=3d`, smiles);
  if (sdf3d) return { sdf: sdf3d, is3D: true };
  const sdf2d = await postSmiles(PUBCHEM_SDF, smiles);
  if (sdf2d) return { sdf: sdf2d, is3D: false };
  return null;
}

export function peekConformer(smiles: string): Conformer | undefined {
  return resolved.get(canonicalize(smiles));
}

// Concurrent callers share one request so the landing hero can prefetch every
// conformer up front without racing the visible viewer for the same SMILES.
export function fetchConformer(smiles: string): Promise<Conformer | null> {
  if (isStrictOfflineMode()) return Promise.resolve(null);
  const key = canonicalize(smiles);
  const hit = resolved.get(key);
  if (hit) return Promise.resolve(hit);
  const pending = inflight.get(key);
  if (pending) return pending;

  const request = download(key)
    .then((conformer) => {
      if (conformer) resolved.set(key, conformer);
      return conformer;
    })
    .catch(() => null)
    .finally(() => inflight.delete(key));
  inflight.set(key, request);
  return request;
}
