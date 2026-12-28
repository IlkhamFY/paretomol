import { describe, expect, it } from 'vitest';
import { computeCanvasGridLayout } from '../chartImage';

describe('computeCanvasGridLayout', () => {
  it('returns zeros when no canvases are provided', () => {
    expect(computeCanvasGridLayout([])).toEqual({
      cols: 0,
      rows: 0,
      cellW: 0,
      cellH: 0,
      width: 0,
      height: 0,
    });
  });

  it('uses a single cell for 1 canvas', () => {
    expect(computeCanvasGridLayout([{ width: 640, height: 360 }])).toEqual({
      cols: 1,
      rows: 1,
      cellW: 640,
      cellH: 360,
      width: 640,
      height: 360,
    });
  });

  it('places 2 canvases side by side using max cell size', () => {
    expect(
      computeCanvasGridLayout([
        { width: 500, height: 300 },
        { width: 600, height: 320 },
      ]),
    ).toEqual({
      cols: 2,
      rows: 1,
      cellW: 600,
      cellH: 320,
      width: 1200,
      height: 320,
    });
  });

  it('wraps 3 canvases into a 2x2 grid', () => {
    expect(
      computeCanvasGridLayout([
        { width: 400, height: 300 },
        { width: 400, height: 300 },
        { width: 400, height: 300 },
      ]),
    ).toEqual({
      cols: 2,
      rows: 2,
      cellW: 400,
      cellH: 300,
      width: 800,
      height: 600,
    });
  });

  it('lays out 6 canvases in a 2x3 grid', () => {
    const sizes = Array.from({ length: 6 }, () => ({ width: 500, height: 350 }));
    expect(computeCanvasGridLayout(sizes)).toEqual({
      cols: 2,
      rows: 3,
      cellW: 500,
      cellH: 350,
      width: 1000,
      height: 1050,
    });
  });
});
