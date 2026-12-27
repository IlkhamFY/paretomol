/**
 * Deterministic client-side dimensionality reduction helpers (PCA & t-SNE).
 */

export function createSeededRng(seed = 42): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function powerIteration(
  mat: Float64Array[],
  size: number,
  rng: () => number,
  deflate?: Float64Array
): { vec: Float64Array; val: number } {
  let v = new Float64Array(size);
  for (let i = 0; i < size; i++) v[i] = rng() - 0.5;

  for (let iter = 0; iter < 200; iter++) {
    const next = new Float64Array(size);
    for (let i = 0; i < size; i++) {
      let s = 0;
      for (let j = 0; j < size; j++) s += mat[i][j] * v[j];
      next[i] = s;
    }
    if (deflate) {
      let proj = 0;
      for (let i = 0; i < size; i++) proj += next[i] * deflate[i];
      for (let i = 0; i < size; i++) next[i] -= proj * deflate[i];
    }
    let norm = 0;
    for (let i = 0; i < size; i++) norm += next[i] * next[i];
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < size; i++) next[i] /= norm;
    v = next;
  }

  let val = 0;
  for (let i = 0; i < size; i++) {
    let rowDot = 0;
    for (let j = 0; j < size; j++) rowDot += mat[i][j] * v[j];
    val += v[i] * rowDot;
  }
  return { vec: v, val: Math.max(val, 0) };
}

/** Dual PCA projecting data onto the top 2 variance-scaled principal components. */
export function computePCA(data: number[][], seed = 42): number[][] {
  const n = data.length;
  if (n === 0) return [];
  if (n === 1) return [[0, 0]];
  const d = data[0].length;
  const rng = createSeededRng(seed);

  const mean = new Float64Array(d);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < d; j++) mean[j] += data[i][j];
  }
  for (let j = 0; j < d; j++) mean[j] /= n;

  const centered = data.map((row) => row.map((v, j) => v - mean[j]));
  const gram: Float64Array[] = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      let dot = 0;
      for (let k = 0; k < d; k++) dot += centered[i][k] * centered[j][k];
      gram[i][j] = dot;
      gram[j][i] = dot;
    }
  }

  const { vec: e1, val: val1 } = powerIteration(gram, n, rng);
  const { vec: e2, val: val2 } = powerIteration(gram, n, rng, e1);
  // Dual PCA scores must be scaled by sqrt(eigenvalue) to preserve true aspect ratio.
  const s1 = Math.sqrt(val1);
  const s2 = Math.sqrt(val2);

  return Array.from({ length: n }, (_, i) => [e1[i] * s1, e2[i] * s2]);
}

/** Exact client-side t-SNE with deterministic seed. Falls back to PCA for n < 4. */
export async function computeTSNE(
  data: number[][],
  perplexity = 30,
  nIter = 300,
  lr = 100,
  seed = 42
): Promise<number[][]> {
  const n = data.length;
  if (n < 4) return computePCA(data, seed);

  const dim = 2;
  const perp = Math.max(1, Math.min(perplexity, Math.floor((n - 1) / 3)));
  const rng = createSeededRng(seed);

  const dist2 = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      let d = 0;
      for (let k = 0; k < data[i].length; k++) {
        const diff = data[i][k] - data[j][k];
        d += diff * diff;
      }
      dist2[i * n + j] = d;
      dist2[j * n + i] = d;
    }
  }

  const P = new Float64Array(n * n);
  const logPerp = Math.log(perp);

  for (let i = 0; i < n; i++) {
    let lo = 1e-20;
    let hi = 1e4;
    let mid = 1.0;
    for (let iter = 0; iter < 50; iter++) {
      mid = (lo + hi) / 2;
      let sumP = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        sumP += Math.exp(-dist2[i * n + j] * mid);
      }
      sumP = Math.max(sumP, 1e-100);
      let H = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const pj = Math.exp(-dist2[i * n + j] * mid) / sumP;
        if (pj > 1e-7) H -= pj * Math.log(pj);
      }
      if (H > logPerp) lo = mid;
      else hi = mid;
    }
    let sumP = 0;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const pj = Math.exp(-dist2[i * n + j] * mid);
      P[i * n + j] = pj;
      sumP += pj;
    }
    const denom = Math.max(sumP, 1e-100);
    for (let j = 0; j < n; j++) P[i * n + j] /= denom;
  }

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const sym = (P[i * n + j] + P[j * n + i]) / (2 * n);
      P[i * n + j] = sym;
      P[j * n + i] = sym;
    }
  }

  const Y = new Float64Array(n * dim);
  for (let i = 0; i < Y.length; i++) Y[i] = (rng() - 0.5) * 0.01;

  const gains = new Float64Array(n * dim).fill(1);
  const yMean = new Float64Array(dim);
  const prevDY = new Float64Array(n * dim);
  const earlyExagEnd = 100;

  for (let iter = 0; iter < nIter; iter++) {
    const exag = iter < earlyExagEnd ? 4.0 : 1.0;
    const mom = iter < 250 ? 0.5 : 0.8;

    const qNum = new Float64Array(n * n);
    let qSum = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let d2 = 0;
        for (let d = 0; d < dim; d++) {
          const diff = Y[i * dim + d] - Y[j * dim + d];
          d2 += diff * diff;
        }
        const q = 1 / (1 + d2);
        qNum[i * n + j] = q;
        qNum[j * n + i] = q;
        qSum += 2 * q;
      }
    }
    qSum = Math.max(qSum, 1e-100);

    const dY = new Float64Array(n * dim);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const mult = 4 * (exag * P[i * n + j] - qNum[i * n + j] / qSum) * qNum[i * n + j];
        for (let d = 0; d < dim; d++) {
          dY[i * dim + d] += mult * (Y[i * dim + d] - Y[j * dim + d]);
        }
      }
    }

    yMean.fill(0);
    for (let i = 0; i < n * dim; i++) {
      gains[i] = Math.sign(dY[i]) !== Math.sign(prevDY[i]) ? gains[i] + 0.2 : Math.max(0.01, gains[i] * 0.8);
      prevDY[i] = mom * prevDY[i] - lr * gains[i] * dY[i];
      Y[i] += prevDY[i];
      yMean[i % dim] += Y[i];
    }
    for (let d = 0; d < dim; d++) yMean[d] /= n;
    for (let i = 0; i < n * dim; i++) Y[i] -= yMean[i % dim];

    if (iter % 25 === 0) await new Promise((r) => setTimeout(r, 0));
  }

  return Array.from({ length: n }, (_, i) => [Y[i * dim], Y[i * dim + 1]]);
}
