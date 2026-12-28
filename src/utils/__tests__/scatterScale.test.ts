import { describe, expect, it } from 'vitest';
import { computeScatterAxisScale, formatScatterTick, isIntegerAxis } from '../scatterScale';

describe('computeScatterAxisScale', () => {
  it('never produces negative bounds for non-negative physical properties', () => {
    const scale = computeScatterAxisScale([220, 450, 1200], 'MW');
    expect(scale.min).toBeGreaterThanOrEqual(0);
    expect(scale.min).toBe(0);
    expect(scale.max).toBeGreaterThan(1200);
  });

  it('clamps TPSA min at 0 even when FDA reference range is wide', () => {
    const scale = computeScatterAxisScale([0, 45, 380], 'TPSA');
    expect(scale.min).toBe(0);
    expect(scale.max).toBeGreaterThanOrEqual(380);
  });

  it('allows negative bounds for signed properties like LogP', () => {
    const scale = computeScatterAxisScale([-2.1, 1.5, 4.8], 'LogP');
    expect(scale.min).toBeLessThan(-2.1);
    expect(scale.max).toBeGreaterThan(4.8);
  });

  it('returns clean integer steps and precision 0 for HBD/HBA/RotBonds', () => {
    const hbd = computeScatterAxisScale([1, 2, 3], 'HBD');
    expect(hbd.min).toBe(0);
    expect(hbd.max).toBe(4);
    expect(hbd.stepSize).toBe(1);
    expect(hbd.precision).toBe(0);
    expect(isIntegerAxis('HBD')).toBe(true);

    const hba = computeScatterAxisScale([4, 7, 10], 'HBA');
    expect(hba.min).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(hba.min)).toBe(true);
    expect(Number.isInteger(hba.max)).toBe(true);
    expect(hba.stepSize).toBe(1);
  });

  it('handles empty or constant inputs cleanly', () => {
    expect(computeScatterAxisScale([], 'MW')).toEqual({ min: 0, max: 1 });
    const constant = computeScatterAxisScale([3, 3, 3], 'HBD');
    expect(constant.min).toBeLessThan(3);
    expect(constant.max).toBeGreaterThan(3);
  });

  it('formats ticks cleanly without floating point noise', () => {
    expect(formatScatterTick(122.001, 'TPSA')).toBe('122');
    expect(formatScatterTick(400, 'MW')).toBe('400');
    expect(formatScatterTick(2, 'HBD')).toBe('2');
    expect(formatScatterTick(2.5, 'LogP')).toBe('2.5');
    expect(formatScatterTick(0.125, 'QED')).toBe('0.13');
  });
});
