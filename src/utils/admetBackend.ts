/**
 * ADMET prediction backends.
 *
 * `admet-ai` is the existing Chemprop D-MPNN Space (41 TDC endpoints) and
 * stays the default. `kermt` is opt-in and talks to a user-supplied Space
 * that serves a *fine-tuned* KERMT checkpoint.
 *
 * NVIDIA's released Contrastive KERMT weights (nvidia/NV-KERMT-70M-v2-1,
 * checkpoint kermt_contrastive_v2.1.pt) are a pretrained graph-transformer
 * backbone. The model card and the upstream `kermt-infer` skill both refuse
 * property prediction until task heads exist. This module never invents
 * endpoint numbers from embeddings.
 */

export type AdmetBackendId = 'admet-ai' | 'kermt';

export const ADMET_BACKEND_STORAGE_KEY = 'admet_backend';
export const KERMT_ENDPOINT_STORAGE_KEY = 'kermt_endpoint';

/** Live oral-profile Space. Used when `kermt_endpoint` is unset. Never the ADMET-AI URL. */
export const KERMT_DEFAULT_ENDPOINT = 'https://ilkhamfy-peppareto-api.hf.space';

/** Hugging Face repo for the current Contrastive KERMT backbone. */
export const KERMT_BACKBONE_REPO = 'nvidia/NV-KERMT-70M-v2-1';

export const KERMT_BACKBONE_MESSAGE =
  'NVIDIA Contrastive KERMT (nvidia/NV-KERMT-70M-v2-1) is a pretrained backbone. ' +
  'The released checkpoint returns embeddings, not ADMET endpoints, until it is fine-tuned ' +
  'on a labeled dataset. ParetoMol does not turn embeddings into property scores.';

/**
 * Oral Profile columns the `training/kermt-admet` pipeline fine-tunes.
 * Classification scores from that checkpoint are probabilities in [0, 1].
 * The mapper still accepts any other finite columns a checkpoint returns.
 */
export const KERMT_ORAL_PROFILE_TASKS = [
  'HIA_Hou',
  'BBB_Martins',
  'Pgp_Broccatelli',
  'Bioavailability_Ma',
] as const;

export const KERMT_NO_ENDPOINT_MESSAGE =
  'KERMT has no shared prediction endpoint. ' +
  KERMT_BACKBONE_MESSAGE +
  ' Point the KERMT backend at a Space you fine-tuned yourself.';

const RESERVED_KEYS = new Set([
  'name',
  'smiles',
  'embedding',
  'embeddings',
  'latent',
  'atom_from_atom',
  'bond_from_atom',
  'atom_from_bond',
  'bond_from_bond',
]);

export class KermtNoPropertyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KermtNoPropertyError';
  }
}

export function getAdmetBackend(): AdmetBackendId {
  try {
    return localStorage.getItem(ADMET_BACKEND_STORAGE_KEY) === 'kermt' ? 'kermt' : 'admet-ai';
  } catch {
    return 'admet-ai';
  }
}

export function setAdmetBackend(id: AdmetBackendId): void {
  try {
    localStorage.setItem(ADMET_BACKEND_STORAGE_KEY, id);
  } catch { /* storage unavailable */ }
}

/**
 * Fine-tuned KERMT Space. A stored override wins, including an empty string
 * (no request). Unset storage uses the live Space. Never the ADMET-AI URL.
 */
export function getKermtEndpoint(): string {
  try {
    const stored = localStorage.getItem(KERMT_ENDPOINT_STORAGE_KEY);
    if (stored === null) return KERMT_DEFAULT_ENDPOINT;
    return stored.replace(/\/$/, '');
  } catch {
    return KERMT_DEFAULT_ENDPOINT;
  }
}

export function setKermtEndpoint(url: string): void {
  try {
    localStorage.setItem(KERMT_ENDPOINT_STORAGE_KEY, url.trim().replace(/\/$/, ''));
  } catch { /* storage unavailable */ }
}

export function clearKermtEndpoint(): void {
  try {
    localStorage.removeItem(KERMT_ENDPOINT_STORAGE_KEY);
  } catch { /* storage unavailable */ }
}

/**
 * Body posted to either backend. Same shape as the existing ADMET-AI client
 * (`POST /predict` with `{ smiles, names }`) so a KERMT Space can be a sibling.
 */
export function buildAdmetPredictBody(
  smiles: string[],
  names?: string[],
): { smiles: string[]; names?: string[] } {
  return names ? { smiles, names } : { smiles };
}

export interface MappedAdmetRow {
  name: string;
  smiles: string;
  [key: string]: number | string;
}

/**
 * Keep finite scalar endpoint columns. Drop embedding vectors and any
 * non-numeric field. Throw when the payload has no property columns, including
 * the backbone-only case where the server returned embeddings.
 */
export function mapKermtPredictResponse(data: unknown): {
  results: MappedAdmetRow[];
  properties: string[];
} {
  if (!data || typeof data !== 'object') {
    throw new KermtNoPropertyError('KERMT response was not a JSON object.');
  }
  const body = data as Record<string, unknown>;
  if (body.task_heads === false) {
    throw new KermtNoPropertyError(KERMT_BACKBONE_MESSAGE);
  }
  if (typeof body.error === 'string' && body.error.length > 0 && !Array.isArray(body.results)) {
    throw new KermtNoPropertyError(body.error);
  }
  if (!Array.isArray(body.results)) {
    throw new KermtNoPropertyError('KERMT response is missing a results array.');
  }

  const properties: string[] = [];
  const seen = new Set<string>();
  const results: MappedAdmetRow[] = [];
  let sawEmbedding = false;

  for (const row of body.results) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as Record<string, unknown>;
    const smiles = typeof rec.smiles === 'string' ? rec.smiles : '';
    const name = typeof rec.name === 'string' ? rec.name : smiles;
    const out: MappedAdmetRow = { name, smiles };
    for (const [key, value] of Object.entries(rec)) {
      if (RESERVED_KEYS.has(key) || /embed/i.test(key)) {
        if (key !== 'name' && key !== 'smiles') sawEmbedding = true;
        continue;
      }
      if (Array.isArray(value)) {
        sawEmbedding = true;
        continue;
      }
      if (typeof value === 'number' && Number.isFinite(value)) {
        out[key] = value;
        if (!seen.has(key)) {
          seen.add(key);
          properties.push(key);
        }
      }
    }
    results.push(out);
  }

  if (properties.length === 0) {
    throw new KermtNoPropertyError(
      sawEmbedding
        ? KERMT_BACKBONE_MESSAGE
        : 'KERMT response contained no numeric endpoints.',
    );
  }
  return { results, properties };
}

/** Column order for the ADMET table. KERMT shows only keys the response actually returned. */
export function propertyKeysForDisplay(
  backend: AdmetBackendId,
  rows: Array<Record<string, number>>,
  category: string,
  admetKeys: readonly string[],
  meta: Record<string, { category: string } | undefined>,
): string[] {
  if (backend !== 'kermt') {
    if (category === 'all') return [...admetKeys];
    return admetKeys.filter(k => meta[k]?.category === category);
  }
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (seen.has(key)) continue;
      const entry = meta[key];
      if (category !== 'all') {
        if (!entry || entry.category !== category) continue;
      }
      seen.add(key);
      keys.push(key);
    }
  }
  return keys;
}
