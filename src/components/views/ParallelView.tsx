import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Molecule } from '../../utils/types';
import { getMolSvg } from '../../utils/chem';
import { getMolNumericValue } from '../../utils/seriesStats';

type AxisPreset = 'lipinski' | 'admet';

const LIPINSKI_AXES = ['MW', 'LogP', 'HBD', 'HBA', 'TPSA', 'RotBonds'] as const;
const ADMET_CORE_AXES = ['LogS', 'LogD74', 'QED'] as const;
const ADMET_SAFETY_ORDER = ['pChEMBL', 'hERG', 'AMES', 'DILI', 'ClinTox'] as const;

const AXIS_LABELS: Record<string, string> = {
  MW: 'MW',
  LogP: 'LogP',
  HBD: 'HBD',
  HBA: 'HBA',
  TPSA: 'TPSA',
  RotBonds: 'RotB',
  FrCSP3: 'Fsp³',
  LogS: 'LogS',
  LogD74: 'LogD7.4',
  QED: 'QED',
};

const LIPINSKI_LIMITS: Record<string, number> = {
  MW: 500,
  LogP: 5,
  HBD: 5,
  HBA: 10,
  TPSA: 140,
  RotBonds: 10,
};

const ACTIVE_PILL_CLASS =
  'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]';

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1e-6;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (len * len)));
  const nx = x1 + t * dx;
  const ny = y1 + t * dy;
  return Math.hypot(px - nx, py - ny);
}

function labelForAxis(key: string): string {
  return AXIS_LABELS[key] ?? (key.length > 9 ? `${key.slice(0, 8)}…` : key);
}

function ParallelView({
  molecules,
  selectedMolIdx,
  setSelectedMolIdx,
}: {
  molecules: Molecule[];
  selectedMolIdx?: number | null;
  setSelectedMolIdx?: (idx: number | null) => void;
}) {
  const setSelectedMolIdxRef = useRef(setSelectedMolIdx);
  useEffect(() => {
    setSelectedMolIdxRef.current = setSelectedMolIdx;
  }, [setSelectedMolIdx]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [preset, setPreset] = useState<AxisPreset>('lipinski');
  const [brushState, setBrushState] = useState<{
    source: Molecule[];
    ranges: Record<string, [number, number]>;
  }>({ source: molecules, ranges: {} });
  const [resizeTick, setResizeTick] = useState(0);
  const brushes = useMemo(
    () => (brushState.source === molecules ? brushState.ranges : {}),
    [brushState, molecules],
  );
  const brushesRef = useRef<Record<string, [number, number]>>({});
  const apiRef = useRef<{ axisX: (i: number) => number; valToY: (key: string, val: number) => number; axes: string[] } | null>(null);

  useEffect(() => {
    brushesRef.current = brushes;
  }, [brushes]);

  const admetAxes = useMemo(() => {
    const present = new Set<string>();
    const hasNumeric = (key: string) => molecules.some((m) => getMolNumericValue(m, key) !== null);

    ADMET_CORE_AXES.forEach((k) => {
      if (hasNumeric(k)) present.add(k);
    });
    ADMET_SAFETY_ORDER.forEach((k) => {
      if (hasNumeric(k)) present.add(k);
    });

    molecules.forEach((m) => {
      Object.entries(m.customProps ?? {}).forEach(([k, v]) => {
        if (typeof v === 'number' && Number.isFinite(v)) present.add(k);
      });
    });

    const list = Array.from(present).slice(0, 7);
    return list.length >= 2 ? list : [];
  }, [molecules]);

  const activeAxes = useMemo<string[]>(() => {
    if (preset === 'admet' && admetAxes.length >= 2) return admetAxes;
    return [...LIPINSKI_AXES];
  }, [preset, admetAxes]);

  const activeBrushCount = Object.keys(brushes).length;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setResizeTick((t) => t + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    canvas.style.width = `${rect.width}px`;
    canvas.style.height = `${rect.height}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const drawParallelCoords = () => {
      const W = rect.width;
      const H = rect.height;
      const axes = activeAxes;
      const isNarrow = W < 420;
      const padLeft = isNarrow ? 22 : 40;
      const padRight = isNarrow ? 22 : 40;
      const padTop = 44;
      const padBottom = 40;
      const plotW = Math.max(1, W - padLeft - padRight);
      const plotH = Math.max(1, H - padTop - padBottom);
      const axisSpacing = plotW / Math.max(1, axes.length - 1);

      const ranges: Record<string, { min: number; max: number }> = {};
      axes.forEach((k) => {
        const vals = molecules
          .map((m) => getMolNumericValue(m, k))
          .filter((v): v is number => v !== null);
        if (vals.length === 0) {
          ranges[k] = { min: 0, max: 1 };
          return;
        }
        const mn = Math.min(...vals);
        const mx = Math.max(...vals);
        const pad = (mx - mn) * 0.05 || 1;
        ranges[k] = { min: mn - pad, max: mx + pad };
      });

      const axisX = (i: number) => padLeft + i * axisSpacing;
      const valToY = (key: string, val: number) => {
        const r = ranges[key];
        return padTop + plotH - ((val - r.min) / (r.max - r.min)) * plotH;
      };
      const yToVal = (key: string, y: number) => {
        const r = ranges[key];
        return r.min + ((padTop + plotH - y) / plotH) * (r.max - r.min);
      };

      const pcBrushes = brushesRef.current;
      const passesBrushes = (m: Molecule) => {
        for (const [key, br] of Object.entries(pcBrushes)) {
          const v = getMolNumericValue(m, key);
          if (v === null || v < br[0] || v > br[1]) return false;
        }
        return true;
      };

      const cs = getComputedStyle(document.documentElement);
      ctx.fillStyle = cs.getPropertyValue('--bg').trim() || '#141312';
      ctx.fillRect(0, 0, W, H);

      const labelColor = cs.getPropertyValue('--canvas-label').trim() || '#E8E6E3';
      const sublabelColor = cs.getPropertyValue('--canvas-sublabel').trim() || '#9C9893';

      axes.forEach((k, i) => {
        const x = axisX(i);
        ctx.strokeStyle = 'rgba(255,255,255,0.14)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, padTop);
        ctx.lineTo(x, padTop + plotH);
        ctx.stroke();

        ctx.font = `${isNarrow ? '10px' : '12px'} Geist, sans-serif`;
        ctx.fillStyle = labelColor;
        ctx.textAlign = 'center';
        ctx.fillText(labelForAxis(k), x, padTop - 16);

        ctx.font = `${isNarrow ? '9px' : '10px'} Geist Mono, monospace`;
        ctx.fillStyle = sublabelColor;
        ctx.fillText(ranges[k].max.toFixed(1), x, padTop - 4);
        ctx.fillText(ranges[k].min.toFixed(1), x, padTop + plotH + 15);

        if (LIPINSKI_LIMITS[k] !== undefined) {
          const ly = valToY(k, LIPINSKI_LIMITS[k]);
          if (ly >= padTop && ly <= padTop + plotH) {
            ctx.strokeStyle = 'rgba(229, 185, 111, 0.72)';
            ctx.lineWidth = 1.75;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(x - (isNarrow ? 10 : 14), ly);
            ctx.lineTo(x + (isNarrow ? 10 : 14), ly);
            ctx.stroke();
            ctx.setLineDash([]);
          }
        }

        if (pcBrushes[k]) {
          const by1 = valToY(k, pcBrushes[k][1]);
          const by2 = valToY(k, pcBrushes[k][0]);
          ctx.fillStyle = 'rgba(92,184,174,0.16)';
          ctx.fillRect(x - 10, by1, 20, by2 - by1);
          ctx.strokeStyle = '#5CB8AE';
          ctx.lineWidth = 2;
          ctx.strokeRect(x - 10, by1, 20, by2 - by1);
        }
      });

      const strokeMol = (m: Molecule) => {
        ctx.beginPath();
        let started = false;
        axes.forEach((k, ai) => {
          const val = getMolNumericValue(m, k);
          if (val === null) {
            started = false;
            return;
          }
          const x = axisX(ai);
          const y = valToY(k, val);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        });
        ctx.stroke();
      };

      const sorted = molecules.map((m, i) => ({ m, i, passes: passesBrushes(m) }));

      sorted.filter((s) => !s.passes).forEach(({ m }) => {
        ctx.strokeStyle = 'rgba(156, 152, 147, 0.10)';
        ctx.lineWidth = 1;
        strokeMol(m);
      });

      sorted.filter((s) => s.passes).forEach(({ m }) => {
        const isPareto = m.paretoRank === 1;
        ctx.strokeStyle = isPareto ? 'rgba(74, 222, 128, 0.68)' : 'rgba(156, 152, 147, 0.28)';
        ctx.lineWidth = isPareto ? 1.75 : 1.1;
        strokeMol(m);
      });

      if (selectedMolIdx != null && selectedMolIdx >= 0 && selectedMolIdx < molecules.length) {
        ctx.save();
        ctx.setLineDash([5, 3]);
        ctx.strokeStyle = '#5CB8AE';
        ctx.lineWidth = 3;
        strokeMol(molecules[selectedMolIdx]);
        ctx.setLineDash([]);
        ctx.restore();
      }

      apiRef.current = { axisX, valToY, axes };
      return { yToVal, axisX, axes };
    };

    const API = drawParallelCoords();
    if (!API) return;

    let isDragging = false;
    let dragAxisIdx = -1;
    let dragStartY = 0;

    canvas.onmousedown = (e) => {
      const cr = canvas.getBoundingClientRect();
      const mx = e.clientX - cr.left;
      const my = e.clientY - cr.top;

      for (let ai = 0; ai < API.axes.length; ai++) {
        if (Math.abs(mx - API.axisX(ai)) < 20) {
          isDragging = true;
          dragAxisIdx = ai;
          dragStartY = my;
          break;
        }
      }
    };

    canvas.onmouseup = (e) => {
      if (!isDragging) return;
      const cr = canvas.getBoundingClientRect();
      const my = e.clientY - cr.top;
      const key = API.axes[dragAxisIdx];

      const next = { ...brushesRef.current };
      if (Math.abs(my - dragStartY) < 5) {
        delete next[key];
      } else {
        const v1 = API.yToVal(key, dragStartY);
        const v2 = API.yToVal(key, my);
        next[key] = [Math.min(v1, v2), Math.max(v1, v2)];
      }
      isDragging = false;
      dragAxisIdx = -1;
      brushesRef.current = next;
      setBrushState({ source: molecules, ranges: next });
    };

    let tooltipEl: HTMLDivElement | null = null;
    const getTooltip = () => {
      if (!containerRef.current) return null;
      if (!tooltipEl) {
        tooltipEl = document.createElement('div');
        tooltipEl.className =
          'absolute z-10 pointer-events-none px-3 py-2 bg-[var(--bg)] border border-[var(--border-10)] rounded-lg shadow-xl text-left max-w-[200px]';
        tooltipEl.style.visibility = 'hidden';
        containerRef.current.appendChild(tooltipEl);
      }
      return tooltipEl;
    };

    const findNearestMol = (mx: number, my: number, maxDist: number): number => {
      const api = apiRef.current;
      if (!api || molecules.length === 0) return -1;
      let bestIdx = -1;
      let bestD = maxDist;
      for (let i = 0; i < molecules.length; i++) {
        const m = molecules[i];
        const pts: ([number, number] | null)[] = api.axes.map((k, ai) => {
          const val = getMolNumericValue(m, k);
          return val === null ? null : [api.axisX(ai), api.valToY(k, val)];
        });
        let d = 1e9;
        for (let s = 0; s < pts.length - 1; s++) {
          const p1 = pts[s];
          const p2 = pts[s + 1];
          if (!p1 || !p2) continue;
          d = Math.min(d, distToSegment(mx, my, p1[0], p1[1], p2[0], p2[1]));
        }
        if (d < bestD) {
          bestD = d;
          bestIdx = i;
        }
      }
      return bestIdx;
    };

    canvas.onmousemove = (e: MouseEvent) => {
      if (isDragging) return;
      canvas.style.cursor = 'crosshair';
      const cr = canvas.getBoundingClientRect();
      const mx = e.clientX - cr.left;
      const my = e.clientY - cr.top;
      const bestIdx = findNearestMol(mx, my, 25);
      const el = getTooltip();
      if (!el) return;

      if (bestIdx >= 0) {
        const mol = molecules[bestIdx];
        const wrap = document.createElement('div');
        wrap.className = 'text-[12px]';
        const title = document.createElement('div');
        title.className = 'font-semibold text-[var(--text-heading)] mb-1';
        title.textContent = mol.name.replace(/_/g, ' ');
        const meta = document.createElement('div');
        meta.className = 'text-[var(--text2)] font-mono text-[10px] mb-2';
        meta.textContent = `MW ${mol.props.MW.toFixed(0)} · LogP ${mol.props.LogP.toFixed(2)}`;
        const img = document.createElement('img');
        img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(getMolSvg(mol.smiles))));
        img.alt = '';
        img.style.cssText = 'width:96px;height:72px;object-fit:contain;background:var(--bg-deep);border-radius:4px';
        wrap.append(title, meta, img);
        el.replaceChildren(wrap);
        el.style.left = Math.min(mx + 12, Math.max(4, cr.width - 216)) + 'px';
        el.style.top = Math.min(my + 12, Math.max(4, cr.height - 130)) + 'px';
        el.style.visibility = 'visible';
      } else {
        el.style.visibility = 'hidden';
      }
    };

    canvas.onmouseleave = () => {
      isDragging = false;
      const el = getTooltip();
      if (el) el.style.visibility = 'hidden';
    };

    canvas.onclick = (e) => {
      const a = apiRef.current;
      if (!setSelectedMolIdxRef.current || !a) return;
      const cr = canvas.getBoundingClientRect();
      const mx = e.clientX - cr.left;
      const my = e.clientY - cr.top;
      for (let ai = 0; ai < a.axes.length; ai++) {
        if (Math.abs(mx - a.axisX(ai)) < 10) return;
      }
      const bestIdx = findNearestMol(mx, my, 20);
      setSelectedMolIdxRef.current(bestIdx >= 0 ? bestIdx : null);
    };

    return () => {
      canvas.onmousedown = null;
      canvas.onmouseup = null;
      canvas.onmousemove = null;
      canvas.onmouseleave = null;
      canvas.onclick = null;
      tooltipEl?.remove();
    };
  }, [molecules, selectedMolIdx, activeAxes, brushes, resizeTick]);

  const matchingCount = useMemo(() => {
    if (activeBrushCount === 0) return molecules.length;
    return molecules.filter((m) =>
      Object.entries(brushes).every(([key, br]) => {
        const v = getMolNumericValue(m, key);
        return v !== null && v >= br[0] && v <= br[1];
      }),
    ).length;
  }, [molecules, brushes, activeBrushCount]);

  return (
    <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-medium text-[var(--text-heading)]">Parallel Coordinates</h3>
          <p className="text-[12px] text-[var(--text2)] mt-0.5">
            Drag on any axis to brush-filter molecules · click an axis to clear
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {admetAxes.length >= 2 && (
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-[var(--bg)] border border-[var(--border-10)]">
              {([
                { id: 'lipinski' as AxisPreset, label: 'Lipinski' },
                { id: 'admet' as AxisPreset, label: 'ADMET / Custom' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPreset(opt.id)}
                  className={`h-7 px-2.5 rounded-md text-[11px] font-medium transition-all whitespace-nowrap ${
                    preset === opt.id
                      ? ACTIVE_PILL_CLASS
                      : 'text-[var(--text2)] hover:text-[var(--text)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {activeBrushCount > 0 && (
            <div className="flex items-center gap-2">
              <span className="h-7 px-2 rounded-md inline-flex items-center text-[11px] font-mono tabular-nums bg-[var(--selection-bg)] text-[var(--selection)] border border-selection/30">
                {activeBrushCount} brush{activeBrushCount === 1 ? '' : 'es'} · {matchingCount}/{molecules.length}
              </span>
              <button
                type="button"
                onClick={() => {
                  brushesRef.current = {};
                  setBrushState({ source: molecules, ranges: {} });
                }}
                className="h-7 px-2.5 rounded-md text-[11px] font-medium border border-[var(--border-10)] bg-[var(--surface2)] text-[var(--text)] hover:text-[var(--text-heading)] hover:border-[var(--border-20)] transition-colors whitespace-nowrap"
              >
                Clear brushes
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-[12px] text-[var(--text2)] mb-4">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-[var(--status-pass)]" /> Pareto-optimal
        </div>
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-text2/60" /> Dominated
        </div>
        {preset === 'lipinski' && (
          <div className="flex items-center gap-2">
            <span className="w-4 h-0 border-t-2 border-dashed border-[var(--status-warn)]" /> Lipinski limit
          </div>
        )}
      </div>

      <div ref={containerRef} className="w-full h-[500px] relative rounded-md overflow-hidden bg-[var(--bg)] border border-[var(--border-5)]">
        <canvas ref={canvasRef} className="block w-full h-full" />
      </div>
    </div>
  );
}

export default React.memo(ParallelView);
