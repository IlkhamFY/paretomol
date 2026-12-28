export interface CanvasSize {
  width: number;
  height: number;
}

export interface CanvasGridLayout {
  cols: number;
  rows: number;
  cellW: number;
  cellH: number;
  width: number;
  height: number;
}

export function computeCanvasGridLayout(
  sizes: CanvasSize[],
  maxCols = 2,
): CanvasGridLayout {
  if (sizes.length === 0) {
    return { cols: 0, rows: 0, cellW: 0, cellH: 0, width: 0, height: 0 };
  }
  const cols = Math.min(Math.max(1, maxCols), sizes.length);
  const rows = Math.ceil(sizes.length / cols);
  const cellW = Math.max(...sizes.map((s) => s.width));
  const cellH = Math.max(...sizes.map((s) => s.height));
  return {
    cols,
    rows,
    cellW,
    cellH,
    width: cols * cellW,
    height: rows * cellH,
  };
}

export interface ComposeViewOptions {
  background?: string;
  watermark?: string;
  padding?: number;
}

export function composeViewCanvases(
  container: HTMLElement,
  options: ComposeViewOptions = {},
): HTMLCanvasElement | null {
  const canvases = Array.from(container.querySelectorAll('canvas')).filter(
    (c): c is HTMLCanvasElement => c instanceof HTMLCanvasElement && c.width > 0 && c.height > 0,
  );
  if (canvases.length === 0) return null;

  const layout = computeCanvasGridLayout(canvases.map((c) => ({ width: c.width, height: c.height })));
  const padding = options.padding ?? 16;
  const watermarkH = options.watermark ? 24 : 0;

  const out = document.createElement('canvas');
  out.width = layout.width + padding * 2;
  out.height = layout.height + padding * 2 + watermarkH;

  const ctx = out.getContext('2d');
  if (!ctx) return null;

  const bg = options.background
    ?? (getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#141312');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, out.width, out.height);

  canvases.forEach((canvas, idx) => {
    const col = idx % layout.cols;
    const row = Math.floor(idx / layout.cols);
    const x = padding + col * layout.cellW;
    const y = padding + row * layout.cellH;
    ctx.drawImage(canvas, x, y, layout.cellW, layout.cellH);
  });

  if (options.watermark) {
    ctx.fillStyle = 'rgba(232, 230, 227, 0.42)';
    ctx.font = '500 12px "Geist Mono", ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(options.watermark, out.width - padding, out.height - watermarkH / 2 - 2);
  }

  return out;
}

export async function copyCanvasAsPng(canvas: HTMLCanvasElement): Promise<boolean> {
  if (
    typeof navigator === 'undefined'
    || !navigator.clipboard?.write
    || typeof ClipboardItem === 'undefined'
  ) {
    return false;
  }

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((b) => resolve(b), 'image/png');
  });
  if (!blob) return false;

  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}
