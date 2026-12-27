import { describe, expect, it } from 'vitest';
import {
  buildAdaptiveBins,
  buildStatsSummaryCsv,
  correlationPValue,
  describeSeries,
  linearRegression,
  mannWhitneyU,
  pearsonCorrelation,
  spearmanCorrelation,
} from '../seriesStats';

describe('describeSeries', () => {
  it('returns null for empty arrays', () => {
    expect(describeSeries([])).toBeNull();
  });

  it('computes quantiles, IQR, whiskers, and mean accurately', () => {
    const res = describeSeries([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(res).not.toBeNull();
    expect(res?.n).toBe(9);
    expect(res?.median).toBe(5);
    expect(res?.q1).toBe(3);
    expect(res?.q3).toBe(7);
    expect(res?.iqr).toBe(4);
    expect(res?.mean).toBe(5);
    expect(res?.wLow).toBe(1);
    expect(res?.wHigh).toBe(9);
  });
});

describe('buildAdaptiveBins', () => {
  it('creates exact discrete integer bins for small-span integers', () => {
    const entries = [0, 1, 1, 2, 3].map((value, i) => ({
      value,
      isPareto: i === 0 || i === 2,
      molIdx: i,
      name: `m${i}`,
    }));
    const data = buildAdaptiveBins(entries);
    expect(data.discrete).toBe(true);
    expect(data.bins.length).toBe(4);
    expect(data.bins.map((b) => b.count)).toEqual([1, 2, 1, 1]);
    expect(data.bins.map((b) => b.paretoCount)).toEqual([1, 1, 0, 0]);
    expect(data.kde).toEqual([]);
  });

  it('creates continuous Freedman-Diaconis bins and normalized KDE for continuous data', () => {
    const entries = Array.from({ length: 20 }, (_, i) => ({
      value: 200 + i * 15.5,
      isPareto: i < 5,
      molIdx: i,
      name: `mol_${i}`,
    }));
    const data = buildAdaptiveBins(entries);
    expect(data.discrete).toBe(false);
    expect(data.bins.length).toBeGreaterThanOrEqual(6);
    expect(data.bins.length).toBeLessThanOrEqual(16);
    expect(data.bins.reduce((s, b) => s + b.count, 0)).toBe(20);
    expect(data.bins.reduce((s, b) => s + b.paretoCount, 0)).toBe(5);
    expect(data.kde.length).toBe(36);
    expect(Math.max(...data.kde.map((p) => p.y))).toBeCloseTo(1, 5);
  });
});

describe('mannWhitneyU', () => {
  it('detects complete separation with exact Cliffs delta and significance', () => {
    const res = mannWhitneyU([1, 2, 3, 4, 5], [10, 11, 12, 13, 14]);
    expect(res.cliffsDelta).toBe(-1);
    expect(res.u).toBe(0);
    expect(res.pValue).toBeLessThan(0.02);
    expect(res.sig === '*' || res.sig === '**' || res.sig === '***').toBe(true);
  });

  it('returns neutral result for identical groups or groups smaller than 2', () => {
    const identical = mannWhitneyU([5, 5, 5, 5], [5, 5, 5, 5]);
    expect(identical.cliffsDelta).toBe(0);
    expect(identical.pValue).toBe(1);
    expect(identical.sig).toBe('ns');

    const tiny = mannWhitneyU([1], [2, 3, 4]);
    expect(tiny.pValue).toBe(1);
    expect(tiny.sig).toBe('ns');
  });
});

describe('correlations and regression', () => {
  it('distinguishes Spearman rank correlation from Pearson on monotonic nonlinear data', () => {
    const xs = [1, 2, 3, 4, 5, 6, 7, 8];
    const ys = xs.map((x) => x ** 3);
    expect(spearmanCorrelation(xs, ys)).toBeCloseTo(1, 6);
    expect(pearsonCorrelation(xs, ys)).toBeLessThan(0.95);
  });

  it('computes accurate two-sided Student-t correlation p-values', () => {
    expect(correlationPValue(1, 10)).toBe(0);
    expect(correlationPValue(0.8, 10)).toBeCloseTo(0.00546, 3);
    expect(correlationPValue(0.2, 2)).toBe(1);
  });

  it('fits exact OLS linear regression and builds escaped CSV summary', () => {
    const reg = linearRegression([1, 2, 3, 4], [3, 5, 7, 9]);
    expect(reg?.slope).toBeCloseTo(2, 6);
    expect(reg?.intercept).toBeCloseTo(1, 6);
    expect(reg?.r2).toBeCloseTo(1, 6);

    const csv = buildStatsSummaryCsv([
      {
        property: 'MW,Da',
        n: 4,
        mean: 300,
        std: 20,
        min: 270,
        q1: 285,
        median: 300,
        q3: 315,
        max: 330,
        front1Median: 290,
        restMedian: 310,
        cliffsDelta: -0.5,
        mwuPValue: 0.25,
      },
    ]);
    expect(csv).toContain('property,n,mean,std');
    expect(csv).toContain('"MW,Da",4,300.0000');
  });
});
