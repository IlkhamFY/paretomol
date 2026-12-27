import {
  buildAdmetPredictBody,
  getKermtEndpoint,
  KERMT_NO_ENDPOINT_MESSAGE,
  KermtNoPropertyError,
  mapKermtPredictResponse,
  mergeHybridPredictions,
  type HybridMergeResult,
  type MappedAdmetRow,
} from './admetBackend';
import { checkAdmetAIHealth, predictWithAdmetAI, type AdmetAIResult } from './admetAI';

/**
 * ParetoADMET client. Defaults to the live oral-profile Space. A stored
 * override replaces it. The public NVIDIA checkpoint is not queried.
 */

export async function checkKermtHealth(): Promise<boolean> {
  const base = getKermtEndpoint();
  if (!base) return false;
  try {
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return false;
    const data = await res.json() as { status?: string; task_heads?: boolean };
    if (data.task_heads === false) return false;
    return data.status === 'ok';
  } catch {
    return false;
  }
}

export async function checkHybridHealth(): Promise<{ pareto: boolean; admet: boolean }> {
  const [pareto, admet] = await Promise.all([checkKermtHealth(), checkAdmetAIHealth()]);
  return { pareto, admet };
}

export async function predictWithKermt(
  molecules: { name: string; smiles: string }[],
  onProgress?: (done: number, total: number) => void,
): Promise<MappedAdmetRow[]> {
  const base = getKermtEndpoint();
  if (!base) throw new KermtNoPropertyError(KERMT_NO_ENDPOINT_MESSAGE);

  // cpu-basic is 2 vCPU. A batch of 50 can outlive the 120s timeout below
  // before the Space returns. Eight molecules per request stays inside that
  // window for a drug-like graph on two cores; it is not a measured latency.
  const BATCH_SIZE = 8;
  const all: MappedAdmetRow[] = [];
  const endpoint = `${base}/predict`;

  for (let i = 0; i < molecules.length; i += BATCH_SIZE) {
    const batch = molecules.slice(i, i + BATCH_SIZE);
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildAdmetPredictBody(
        batch.map(m => m.smiles),
        batch.map(m => m.name),
      )),
      signal: AbortSignal.timeout(120000),
    });

    if (!res.ok) {
      const err = await res.text().catch(() => res.statusText);
      let message = `ParetoADMET API error ${res.status}: ${err.slice(0, 300)}`;
      try {
        const body = JSON.parse(err) as { error?: unknown };
        if (body && typeof body.error === 'string' && body.error.length > 0) {
          message = body.error;
        }
      } catch { /* response was not JSON */ }
      throw new KermtNoPropertyError(message);
    }

    const mapped = mapKermtPredictResponse(await res.json());
    mapped.results.forEach((row, j) => {
      if (!row.name) row.name = batch[j]?.name ?? row.smiles;
      if (!row.smiles) row.smiles = batch[j]?.smiles ?? '';
    });
    all.push(...mapped.results);
    onProgress?.(Math.min(i + BATCH_SIZE, molecules.length), molecules.length);

    if (i + BATCH_SIZE < molecules.length) {
      await new Promise(r => setTimeout(r, 200));
    }
  }

  return all;
}

function errorMessage(reason: unknown): string {
  if (reason instanceof Error && reason.message) return reason.message;
  return String(reason);
}

/** Query ParetoADMET and ADMET-AI together. One failed backend still yields a partial table. */
export async function predictHybrid(
  molecules: { name: string; smiles: string }[],
  onProgress?: (done: number, total: number) => void,
): Promise<HybridMergeResult> {
  const [paretoSettled, admetSettled] = await Promise.allSettled([
    predictWithKermt(molecules, onProgress),
    predictWithAdmetAI(molecules, onProgress),
  ]);

  const paretoRows = paretoSettled.status === 'fulfilled' ? paretoSettled.value : null;
  const admetRows: MappedAdmetRow[] | null = admetSettled.status === 'fulfilled'
    ? (admetSettled.value as AdmetAIResult[])
    : null;

  return mergeHybridPredictions(molecules, paretoRows, admetRows, {
    pareto: paretoSettled.status === 'rejected' ? errorMessage(paretoSettled.reason) : null,
    admet: admetSettled.status === 'rejected' ? errorMessage(admetSettled.reason) : null,
  });
}
