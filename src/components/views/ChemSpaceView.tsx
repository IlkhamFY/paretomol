import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { UMAP } from 'umap-js';
import type { Molecule } from '../../utils/types';
import { PROPERTIES } from '../../utils/types';
import { morganFpStrings } from '../../utils/chem';
import { computePCA, computeTSNE, createSeededRng } from '../../utils/chemSpace';

interface ChemSpaceViewProps {
  molecules: Molecule[];
  selectedMolIdx?: number | null;
  setSelectedMolIdx?: (idx: number | null) => void;
  customPropNames?: string[];
}

type ColorBy = string;
type ProjectionMethod = 'umap' | 'pca' | 'tsne';

const SPECULAR_ACTIVE =
  'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]';

const MISSING_POINT_COLOR = '#4D4A45';
const RAMP_LOW = '#7BA8B8';   // --cyan
const RAMP_MID = '#E5B96F';   // --yellow
const RAMP_HIGH = '#4ADE80';  // --green

const BUILTIN_EXTRA_OPTIONS: { value: string; label: string }[] = [
  { value: 'pKaBase', label: 'Basic pKa' },
];

const PROJECTION_OPTIONS: { value: ProjectionMethod; label: string }[] = [
  { value: 'umap', label: 'UMAP' },
  { value: 'pca', label: 'PCA' },
  { value: 'tsne', label: 't-SNE' },
];

const FP_OPTIONS: { value: number; label: string }[] = [
  { value: 2, label: 'ECFP4 (r=2)' },
  { value: 3, label: 'ECFP6 (r=3)' },
  { value: 6, label: 'ECFP12 (r=6)' },
];

function readNumericValue(mol: Molecule, key: string): number | null {
  const builtIn = (mol.props as unknown as Record<string, unknown>)[key];
  if (typeof builtIn === 'number' && Number.isFinite(builtIn)) return builtIn;
  const custom = mol.customProps?.[key];
  if (typeof custom === 'number' && Number.isFinite(custom)) return custom;
  return null;
}

/** Convert bit-string fingerprint to numeric array for projection */
function fpToVector(fp: string): number[] {
  const out = new Array(fp.length);
  for (let i = 0; i < fp.length; i++) {
    out[i] = fp.charCodeAt(i) === 49 ? 1 : 0;
  }
  return out;
}

/** Linear interpolation between two hex colours (RRGGBB) at t in [0, 1] */
function lerpColor(hex1: string, hex2: string, t: number): string {
  const clamped = Math.min(1, Math.max(0, t));
  const r1 = parseInt(hex1.slice(1, 3), 16);
  const g1 = parseInt(hex1.slice(3, 5), 16);
  const b1 = parseInt(hex1.slice(5, 7), 16);
  const r2 = parseInt(hex2.slice(1, 3), 16);
  const g2 = parseInt(hex2.slice(3, 5), 16);
  const b2 = parseInt(hex2.slice(5, 7), 16);
  const r = Math.round(r1 + (r2 - r1) * clamped);
  const g = Math.round(g1 + (g2 - g1) * clamped);
  const b = Math.round(b1 + (b2 - b1) * clamped);
  return `rgb(${r},${g},${b})`;
}

function rampColor(t: number): string {
  const clamped = Math.min(1, Math.max(0, t));
  if (clamped <= 0.5) return lerpColor(RAMP_LOW, RAMP_MID, clamped * 2);
  return lerpColor(RAMP_MID, RAMP_HIGH, (clamped - 0.5) * 2);
}

function formatTooltipNum(val: number): string {
  if (Math.abs(val) >= 100) return val.toFixed(1);
  if (Number.isInteger(val)) return String(val);
  return val.toFixed(2);
}

function ChemSpaceView({
  molecules,
  selectedMolIdx,
  setSelectedMolIdx,
  customPropNames = [],
}: ChemSpaceViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const molPositionsRef = useRef<{ x: number; y: number; idx: number }[]>([]);
  const tooltipRef = useRef<HTMLDivElement>(null);

  const [colorByChoice, setColorByChoice] = useState<ColorBy>('pareto');
  const [projection, setProjection] = useState<ProjectionMethod>('umap');
  const [fpRadius, setFpRadius] = useState(2);
  const [showLabels, setShowLabels] = useState(false);
  const [embedding, setEmbedding] = useState<number[][] | null>(null);
  const [isComputing, setIsComputing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const { builtInColorOptions, customColorOptions, optionLabelMap } = useMemo(() => {
    const seen = new Set<string>();
    const builtIn: { value: string; label: string }[] = [];
    for (const p of PROPERTIES) {
      if (!seen.has(p.key)) {
        seen.add(p.key);
        builtIn.push({ value: p.key, label: p.label });
      }
    }
    for (const extra of BUILTIN_EXTRA_OPTIONS) {
      if (!seen.has(extra.value)) {
        seen.add(extra.value);
        builtIn.push(extra);
      }
    }

    const custom: { value: string; label: string }[] = [];
    for (const name of customPropNames) {
      if (name === 'PubChemCID' || seen.has(name)) continue;
      seen.add(name);
      custom.push({ value: name, label: name });
    }

    const labels = new Map<string, string>([
      ['pareto', 'Pareto Rank'],
      ['lipinski', 'Lipinski Pass/Fail'],
    ]);
    builtIn.forEach((o) => labels.set(o.value, o.label));
    custom.forEach((o) => labels.set(o.value, o.label));

    return { builtInColorOptions: builtIn, customColorOptions: custom, optionLabelMap: labels };
  }, [customPropNames]);

  const colorBy = optionLabelMap.has(colorByChoice) ? colorByChoice : 'pareto';

  const numericStats = useMemo(() => {
    if (colorBy === 'pareto' || colorBy === 'lipinski') {
      return { min: 0, max: 1, missingCount: 0, hasValues: false };
    }
    let min = Infinity;
    let max = -Infinity;
    let missingCount = 0;
    for (const mol of molecules) {
      const val = readNumericValue(mol, colorBy);
      if (val === null) {
        missingCount += 1;
        continue;
      }
      if (val < min) min = val;
      if (val > max) max = val;
    }
    const hasValues = Number.isFinite(min) && Number.isFinite(max);
    return { min: hasValues ? min : 0, max: hasValues ? max : 1, missingCount, hasValues };
  }, [colorBy, molecules]);

  // ── Zoom / Pan state ────────────────────────────────────────────────────────
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const isPanning = useRef(false);
  const panStart = useRef({ x: 0, y: 0, ox: 0, oy: 0 });
  const basePositionsRef = useRef<{ x: number; y: number; idx: number }[]>([]);

  const resetView = useCallback(() => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  // ── Compute embedding whenever molecules or projection method change ────────
  useEffect(() => {
    if (molecules.length < 3) {
      setEmbedding(null);
      return;
    }

    setIsComputing(true);
    setError(null);
    setEmbedding(null);

    const timer = setTimeout(async () => {
      try {
        const fps = morganFpStrings(molecules, fpRadius).map(fpToVector);

        const first = fps[0];
        const allSame = fps.every((fp) => fp.every((v, i) => v === first[i]));
        if (allSame) {
          const fake: number[][] = molecules.map((_, i) => [
            Math.cos((2 * Math.PI * i) / molecules.length),
            Math.sin((2 * Math.PI * i) / molecules.length),
          ]);
          setEmbedding(fake);
          setIsComputing(false);
          return;
        }

        let result: number[][];

        if (projection === 'umap') {
          const nNeighbors = Math.min(15, molecules.length - 1);
          const umap = new UMAP({
            nComponents: 2,
            nNeighbors,
            minDist: 0.1,
            nEpochs: 200,
            random: createSeededRng(42),
          });
          result = umap.fit(fps);
        } else if (projection === 'pca') {
          result = computePCA(fps);
        } else {
          result = await computeTSNE(fps, 30, 300, 100);
        }

        setEmbedding(result);
        resetView();
      } catch (e: unknown) {
        const label = projection.toUpperCase();
        setError(`${label} failed: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setIsComputing(false);
      }
    }, 0);

    return () => clearTimeout(timer);
  }, [molecules, projection, fpRadius, resetView]);

  const getColor = useCallback(
    (mol: Molecule) => {
      if (colorBy === 'pareto') {
        if (mol.paretoRank === 1) return 'rgba(74, 222, 128, 0.92)';
        if (mol.paretoRank === null) return MISSING_POINT_COLOR;
        return 'rgba(156, 152, 147, 0.65)';
      }
      if (colorBy === 'lipinski') {
        return mol.filters.lipinski?.pass
          ? 'rgba(74, 222, 128, 0.92)'
          : 'rgba(224, 112, 112, 0.85)';
      }
      const val = readNumericValue(mol, colorBy);
      if (val === null || !numericStats.hasValues) return MISSING_POINT_COLOR;
      const t =
        numericStats.max === numericStats.min
          ? 0.5
          : (val - numericStats.min) / (numericStats.max - numericStats.min);
      return rampColor(t);
    },
    [colorBy, numericStats],
  );

  // ── Draw canvas ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!canvasRef.current || !containerRef.current || !embedding) return;

    const canvas = canvasRef.current;
    const rect = containerRef.current.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;

    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    canvas.style.width = rect.width + 'px';
    canvas.style.height = rect.height + 'px';

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    const W = rect.width;
    const H = rect.height;
    const pad = 40;

    const rootStyles = getComputedStyle(document.documentElement);
    const bg = rootStyles.getPropertyValue('--bg').trim() || '#141312';
    const bgDeep = rootStyles.getPropertyValue('--bg-deep').trim() || '#0E0D0C';
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle coordinate crosshair at center
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(W / 2, pad / 2);
    ctx.lineTo(W / 2, H - pad / 2);
    ctx.moveTo(pad / 2, H / 2);
    ctx.lineTo(W - pad / 2, H / 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    const xs = embedding.map((p) => p[0]);
    const ys = embedding.map((p) => p[1]);
    const xMin = Math.min(...xs);
    const xMax = Math.max(...xs);
    const yMin = Math.min(...ys);
    const yMax = Math.max(...ys);
    const xRange = xMax - xMin || 1;
    const yRange = yMax - yMin || 1;

    function toBaseX(v: number) {
      return pad + ((v - xMin) / xRange) * (W - 2 * pad);
    }
    function toBaseY(v: number) {
      return pad + ((yMax - v) / yRange) * (H - 2 * pad);
    }

    ctx.save();
    ctx.translate(offset.x, offset.y);
    ctx.scale(zoom, zoom);

    const basePositions: { x: number; y: number; idx: number }[] = [];

    embedding.forEach((pt, i) => {
      const px = toBaseX(pt[0]);
      const py = toBaseY(pt[1]);
      const mol = molecules[i];
      basePositions.push({ x: px, y: py, idx: i });

      const color = getColor(mol);
      const r = 7;

      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.15)';
      ctx.lineWidth = 0.8;
      ctx.stroke();

      if (selectedMolIdx === i) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(px, py, r + 5, 0, Math.PI * 2);
        ctx.strokeStyle = '#5CB8AE';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      if (hoveredIdx === i) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(px, py, r + 3, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }
    });

    // Optional non-overlapping labels on Pareto F1 and selected points
    if (showLabels) {
      const placedBoxes: { x1: number; y1: number; x2: number; y2: number }[] = [];
      const fontSize = Math.max(9.5, Math.min(11, 10.5 / Math.pow(zoom, 0.35)));
      ctx.font = `500 ${fontSize}px Geist, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';

      const ordered = [...basePositions].sort((a, b) => {
        const rank = (idx: number) =>
          idx === selectedMolIdx ? 3 : molecules[idx].paretoRank === 1 ? 2 : 1;
        return rank(b.idx) - rank(a.idx);
      });

      for (const pos of ordered) {
        const mol = molecules[pos.idx];
        const isSelected = pos.idx === selectedMolIdx;
        const isPareto = mol.paretoRank === 1;
        if (!isSelected && !isPareto) continue;

        const raw = mol.name.replace(/_/g, ' ');
        const text = raw.length > 16 ? `${raw.slice(0, 15)}…` : raw;
        const tw = ctx.measureText(text).width + 6;
        const th = fontSize + 4;
        const lx = pos.x;
        const ly = pos.y - 10;
        const box = { x1: lx - tw / 2, y1: ly - th, x2: lx + tw / 2, y2: ly };

        const collides = placedBoxes.some(
          (b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2),
        );
        if (collides && !isSelected) continue;
        placedBoxes.push(box);

        ctx.fillStyle = bgDeep;
        ctx.globalAlpha = 0.78;
        ctx.fillRect(box.x1, box.y1 + 1, tw, th - 1);
        ctx.globalAlpha = 1;
        ctx.fillStyle = isSelected ? '#5CB8AE' : '#E8E6E3';
        ctx.fillText(text, lx, ly);
      }
    }

    ctx.restore();

    basePositionsRef.current = basePositions;
    molPositionsRef.current = basePositions;
  }, [embedding, molecules, selectedMolIdx, hoveredIdx, getColor, zoom, offset, showLabels]);

  // ── Mouse handlers ──────────────────────────────────────────────────────────
  function screenToBase(clientX: number, clientY: number) {
    if (!containerRef.current) return { x: 0, y: 0 };
    const rect = containerRef.current.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return { x: (sx - offset.x) / zoom, y: (sy - offset.y) / zoom };
  }

  function getHitMol(e: React.MouseEvent<HTMLCanvasElement>) {
    const { x, y } = screenToBase(e.clientX, e.clientY);
    const hitR = 12 / zoom;
    return basePositionsRef.current.find((p) => Math.hypot(p.x - x, p.y - y) < hitR) ?? null;
  }

  function handleMouseMove(e: React.MouseEvent<HTMLCanvasElement>) {
    if (isPanning.current) {
      const dx = e.clientX - panStart.current.x;
      const dy = e.clientY - panStart.current.y;
      setOffset({ x: panStart.current.ox + dx, y: panStart.current.oy + dy });
      return;
    }

    const hit = getHitMol(e);
    setHoveredIdx(hit ? hit.idx : null);

    if (tooltipRef.current) {
      if (hit) {
        const rect = containerRef.current!.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const mol = molecules[hit.idx];
        const baseName = mol.name.replace(/_/g, ' ');
        let labelText = baseName;
        if (colorBy !== 'pareto' && colorBy !== 'lipinski') {
          const val = readNumericValue(mol, colorBy);
          const propLabel = optionLabelMap.get(colorBy) ?? colorBy;
          labelText =
            val === null
              ? `${baseName} · ${propLabel}: N/A`
              : `${baseName} · ${propLabel}: ${formatTooltipNum(val)}`;
        }
        tooltipRef.current.style.display = 'block';
        tooltipRef.current.style.left = `${Math.max(6, Math.min(x + 12, rect.width - 240))}px`;
        tooltipRef.current.style.top = `${Math.max(y - 36, 4)}px`;
        tooltipRef.current.textContent = labelText;
      } else {
        tooltipRef.current.style.display = 'none';
      }
    }
  }

  function handleMouseLeave() {
    isPanning.current = false;
    setHoveredIdx(null);
    if (tooltipRef.current) tooltipRef.current.style.display = 'none';
  }

  function handleMouseDown(e: React.MouseEvent<HTMLCanvasElement>) {
    isPanning.current = true;
    panStart.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
  }

  function handleMouseUp(e: React.MouseEvent<HTMLCanvasElement>) {
    const moved = Math.hypot(e.clientX - panStart.current.x, e.clientY - panStart.current.y);
    isPanning.current = false;
    if (moved < 4) {
      const hit = getHitMol(e);
      setSelectedMolIdx?.(hit ? hit.idx : null);
    }
  }

  function handleClick(_e: React.MouseEvent<HTMLCanvasElement>) {
    // Handled in mouseUp to distinguish drag from click
  }

  function handleWheel(e: React.WheelEvent<HTMLCanvasElement>) {
    e.preventDefault();
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const delta = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    setZoom((prev) => {
      const next = Math.min(Math.max(prev * delta, 0.5), 12);
      setOffset((prevOff) => ({
        x: mx - (mx - prevOff.x) * (next / prev),
        y: my - (my - prevOff.y) * (next / prev),
      }));
      return next;
    });
  }

  const unrankedCount = colorBy === 'pareto' ? molecules.filter((m) => m.paretoRank === null).length : 0;
  const legendItems =
    colorBy === 'pareto'
      ? [
          { color: 'var(--status-pass)', label: 'Pareto rank 1 (non-dominated)' },
          { color: 'rgba(156,152,147,0.65)', label: 'Dominated' },
          ...(unrankedCount > 0 ? [{ color: MISSING_POINT_COLOR, label: `Unranked (${unrankedCount})` }] : []),
        ]
      : colorBy === 'lipinski'
        ? [
            { color: 'var(--status-pass)', label: 'Lipinski pass' },
            { color: 'var(--status-fail)', label: 'Lipinski fail' },
          ]
        : null;

  const activeColorLabel = optionLabelMap.get(colorBy) ?? colorBy;
  const projectionLabel = projection === 'umap' ? 'UMAP' : projection === 'pca' ? 'PCA' : 't-SNE';
  const spinnerLabel = projection === 'pca' ? 'Computing PCA projection…' : `Computing ${projectionLabel} projection…`;

  if (molecules.length < 3) {
    return (
      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-12 text-center">
        <h3 className="text-[14px] font-medium text-[var(--text-heading)] mb-2">Need at least 3 molecules</h3>
        <p className="text-[var(--text2)] text-[13px] max-w-sm mx-auto">
          {projectionLabel} requires at least 3 molecules to compute a meaningful 2D projection. Add more molecules and the chemical space map will appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-5">
      {/* Header */}
      <div className="mb-4 flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h3 className="text-[14px] font-medium text-[var(--text-heading)]">Chemical Space Explorer</h3>
          <p className="text-[12px] text-[var(--text2)] mt-0.5">
            2D {projectionLabel} projection of Morgan fingerprints (radius {fpRadius}, 2048 bits). Closer points are more structurally similar.
            {projection === 'tsne' && molecules.length < 4 && (
              <span className="ml-2 text-[var(--status-warn)]">(t-SNE requires ≥ 4 molecules; showing PCA fallback)</span>
            )}
          </p>
        </div>

        {/* Controls toolbar — wraps cleanly at 390px */}
        <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
          {/* Projection segmented rail */}
          <div
            role="group"
            aria-label="Projection method"
            className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg)] border border-[var(--border-10)]"
          >
            {PROJECTION_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={projection === opt.value}
                onClick={() => setProjection(opt.value)}
                className={`h-7 px-2.5 text-[11px] font-medium rounded-md transition-colors ${
                  projection === opt.value
                    ? SPECULAR_ACTIVE
                    : 'text-[var(--text2)] hover:text-[var(--text)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Fingerprint selector */}
          <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--text2)] min-w-0">
            <label htmlFor="fp-radius" className="whitespace-nowrap">FP</label>
            <select
              id="fp-radius"
              value={fpRadius}
              onChange={(e) => setFpRadius(Number(e.target.value))}
              className="h-7 bg-[var(--bg)] border border-[var(--border-10)] text-[var(--text)] text-[11.5px] rounded-md px-2 focus:outline-none focus:border-[var(--accent)]"
            >
              {FP_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>

          {/* Color-by selector */}
          <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--text2)] min-w-0 max-w-full">
            <label htmlFor="color-by" className="whitespace-nowrap">Color by</label>
            <select
              id="color-by"
              value={colorBy}
              onChange={(e) => setColorByChoice(e.target.value)}
              className="h-7 bg-[var(--bg)] border border-[var(--border-10)] text-[var(--text)] text-[11.5px] rounded-md px-2 focus:outline-none focus:border-[var(--accent)] max-w-[180px] min-w-0"
            >
              <optgroup label="Ranking & Filters">
                <option value="pareto">Pareto Rank</option>
                <option value="lipinski">Lipinski Pass/Fail</option>
              </optgroup>
              <optgroup label="Physicochemical">
                {builtInColorOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </optgroup>
              {customColorOptions.length > 0 && (
                <optgroup label="Custom / Dataset">
                  {customColorOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          {/* Labels toggle */}
          <button
            type="button"
            aria-pressed={showLabels}
            onClick={() => setShowLabels((v) => !v)}
            className={`h-7 px-2.5 rounded-md text-[11px] font-medium border transition-colors ${
              showLabels
                ? 'bg-accent/20 border-accent/40 text-[var(--accent-fg)]'
                : 'bg-[var(--bg)] border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text)]'
            }`}
            title="Show non-overlapping names for Pareto F1 and selected molecules"
          >
            Labels
          </button>
        </div>
      </div>

      {/* Legend */}
      <div className="flex items-center gap-4 text-[12px] text-[var(--text2)] mb-4 flex-wrap">
        {legendItems ? (
          legendItems.map((item) => (
            <div key={item.label} className="flex items-center gap-2">
              <span
                className="w-3 h-3 rounded-full inline-block shrink-0"
                style={{ background: item.color, border: '1px solid var(--border-5)' }}
              />
              {item.label}
            </div>
          ))
        ) : (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[var(--text2)] font-mono tabular-nums text-[11px]">
              {numericStats.hasValues ? formatTooltipNum(numericStats.min) : 'Low'}
            </span>
            <span
              className="inline-block w-28 h-2 rounded"
              style={{ background: `linear-gradient(to right, ${RAMP_LOW}, ${RAMP_MID}, ${RAMP_HIGH})` }}
            />
            <span className="text-[var(--text2)] font-mono tabular-nums text-[11px]">
              {numericStats.hasValues ? formatTooltipNum(numericStats.max) : 'High'}
            </span>
            <span className="text-[var(--text)] ml-1">{activeColorLabel}</span>
            {numericStats.missingCount > 0 && (
              <span className="inline-flex items-center gap-1.5 ml-2 text-[11px] text-[var(--text2)] tabular-nums">
                <span
                  className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                  style={{ background: MISSING_POINT_COLOR, border: '1px solid var(--border-5)' }}
                />
                Missing ({numericStats.missingCount})
              </span>
            )}
          </div>
        )}
      </div>

      {/* Canvas area */}
      <div
        ref={containerRef}
        className="w-full h-[350px] relative rounded-md overflow-hidden bg-[var(--bg)] border border-[var(--border-5)]"
      >
        {/* Spinner */}
        {isComputing && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 z-10 bg-bg/80 backdrop-blur-sm">
            <div className="w-6 h-6 border-2 border-accent/30 border-t-[var(--accent)] rounded-full animate-spin" />
            <p className="text-[13px] text-[var(--text2)]">{spinnerLabel}</p>
            {projection !== 'pca' && (
              <p className="text-[11px] text-text2/60">This takes 2-5 seconds for large sets</p>
            )}
          </div>
        )}

        {/* Error */}
        {error && !isComputing && (
          <div className="absolute inset-0 flex items-center justify-center z-10">
            <p className="text-[13px] text-[var(--status-fail)]">{error}</p>
          </div>
        )}

        <canvas
          ref={canvasRef}
          className="block w-full h-full"
          style={{ cursor: isPanning.current ? 'grabbing' : hoveredIdx !== null ? 'pointer' : 'grab' }}
          onClick={handleClick}
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          onWheel={handleWheel}
        />

        {/* Zoom controls */}
        <div className="absolute top-3 right-3 z-10 inline-flex items-center p-0.5 rounded-lg bg-surface/95 backdrop-blur-md surface-popover">
          {zoom !== 1 && (
            <button
              type="button"
              onClick={resetView}
              className="w-7 h-7 flex items-center justify-center rounded-md text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors text-[12px]"
              title="Reset zoom"
              aria-label="Reset zoom"
            >
              ↺
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const rect = containerRef.current?.getBoundingClientRect();
              const cx = (rect?.width ?? 400) / 2;
              const cy = (rect?.height ?? 400) / 2;
              setZoom((prev) => {
                const next = Math.max(prev / 1.3, 0.5);
                setOffset((o) => ({ x: cx - (cx - o.x) * (next / prev), y: cy - (cy - o.y) * (next / prev) }));
                return next;
              });
            }}
            className="w-7 h-7 flex items-center justify-center rounded-md text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors text-[14px] font-medium"
            title="Zoom out"
            aria-label="Zoom out"
          >
            −
          </button>
          <button
            type="button"
            onClick={() => {
              const rect = containerRef.current?.getBoundingClientRect();
              const cx = (rect?.width ?? 400) / 2;
              const cy = (rect?.height ?? 400) / 2;
              setZoom((prev) => {
                const next = Math.min(prev * 1.3, 12);
                setOffset((o) => ({ x: cx - (cx - o.x) * (next / prev), y: cy - (cy - o.y) * (next / prev) }));
                return next;
              });
            }}
            className="w-7 h-7 flex items-center justify-center rounded-md text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors text-[14px] font-medium"
            title="Zoom in"
            aria-label="Zoom in"
          >
            +
          </button>
        </div>

        {/* Zoom level badge */}
        {zoom !== 1 && (
          <div className="absolute bottom-3 left-3 px-2 py-1 bg-[var(--surface2)] border border-[var(--border-10)] rounded text-[10px] text-[var(--text2)] z-10 font-mono tabular-nums">
            {zoom.toFixed(1)}×
          </div>
        )}

        {/* Tooltip */}
        <div
          ref={tooltipRef}
          className="absolute pointer-events-none hidden px-2.5 py-1 rounded-md text-[11px] font-medium text-[var(--text-heading)] bg-[var(--surface)] border border-[var(--border-10)] shadow-lg max-w-[240px] truncate z-20"
        />
      </div>

      {/* Footer explanation */}
      <div className="mt-4 text-[11px] text-[var(--text2)] leading-relaxed">
        <strong>How to read:</strong> Each point is one molecule. Distance reflects structural similarity via Morgan fingerprints; clusters indicate scaffold families.
        Click a point to select that molecule. Hover to see its name and active property value. <strong>Scroll to zoom</strong>, <strong>drag to pan</strong>.
      </div>
    </div>
  );
}

export default React.memo(ChemSpaceView);
