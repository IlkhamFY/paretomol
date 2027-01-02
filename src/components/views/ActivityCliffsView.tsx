import React, { useMemo, useState, useRef, useEffect, useCallback } from 'react';
import { RotateCcw, Plus, Minus } from 'lucide-react';
import type { Molecule } from '../../utils/types';
import {
  computeSimilarityMatrix,
  computeActivityCliffs,
  getMolSvg,
  readMolProp,
  DEFAULT_CLIFF_KEYS,
  type SimilarityMetric,
} from '../../utils/chem';
import { computeSelfiesTEDMatrix } from '../../utils/selfies';

interface ActivityCliffsViewProps {
  molecules: Molecule[];
  onComparePair?: (i: number, j: number) => void;
}

const SPECULAR_ACTIVE =
  'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]';

interface NodePos {
  x: number;
  y: number;
  vx: number;
  vy: number;
  idx: number;
}

interface Edge {
  i: number;
  j: number;
  tanimoto: number;
}

const PROP_OPTIONS = ['MW', 'LogP', 'TPSA', 'HBD', 'HBA', 'RotBonds'];
const SINGLE_DESC_OPTIONS = ['MW', 'LogP', 'TPSA', 'HBD', 'HBA', 'RotBonds', 'QED'];

const ACTIVITY_NAME_RE = /^(pic50|pkd|pki|pec50|ic50|ec50|ki|kd|potency|activity|papp)/i;

function pickDefaultCliffProp(customProps: string[]): string {
  const pchembl = customProps.find((k) => k.toLowerCase() === 'pchembl');
  if (pchembl) return pchembl;
  const activity = customProps.find((k) => ACTIVITY_NAME_RE.test(k));
  return activity ?? '';
}

function formatPropValue(prop: string, val: number): string {
  if (['MW', 'TPSA', 'HBD', 'HBA', 'RotBonds'].includes(prop)) {
    return val.toFixed(0);
  }
  if (prop === 'LogP') return val.toFixed(1);
  return Number.isInteger(val) ? String(val) : val.toFixed(2);
}

function formatSignedDelta(prop: string, delta: number): string {
  const sign = delta > 0 ? '+' : '';
  if (['MW', 'TPSA', 'HBD', 'HBA', 'RotBonds'].includes(prop)) {
    return `${sign}${delta.toFixed(0)}`;
  }
  if (prop === 'LogP') return `${sign}${delta.toFixed(1)}`;
  return `${sign}${delta.toFixed(2)}`;
}

// ─── Network canvas component ────────────────────────────────────────────────

interface NetworkCanvasProps {
  molecules: Molecule[];
  edges: Edge[];
  nodeProp: string;
  cliffDegree: number[];
  topCliffSet: Set<number>;
  onSelectMol?: (idx: number) => void;
  selectedIdx: number | null;
}

function NetworkCanvas({
  molecules,
  edges,
  nodeProp,
  cliffDegree,
  topCliffSet,
  onSelectMol,
  selectedIdx,
}: NetworkCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const nodesRef = useRef<NodePos[]>([]);
  const animFrameRef = useRef<number>(0);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 720, h: 460 });
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const isPanningRef = useRef(false);
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0, ox: 0, oy: 0 });

  const resetView = useCallback(() => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ w: rect.width, h: rect.height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const n = molecules.length;
    if (n === 0) return;

    const W = size.w || 600;
    const H = size.h || 460;
    const cx = W / 2;
    const cy = H / 2;
    const r = Math.min(W, H) * 0.36;

    nodesRef.current = molecules.map((_, i) => ({
      x: cx + r * Math.cos((2 * Math.PI * i) / n),
      y: cy + r * Math.sin((2 * Math.PI * i) / n),
      vx: 0,
      vy: 0,
      idx: i,
    }));

    const nodes = nodesRef.current;

    for (let iter = 0; iter < 140; iter++) {
      const damping = 0.84;
      const repulseK = 6500;
      const springK = 0.045;
      const springLen = 96;

      for (let a = 0; a < n; a++) {
        for (let b = a + 1; b < n; b++) {
          const dx = nodes[a].x - nodes[b].x;
          const dy = nodes[a].y - nodes[b].y;
          const d2 = dx * dx + dy * dy + 1;
          const f = repulseK / d2;
          const d = Math.sqrt(d2);
          const nx = (dx / d) * f;
          const ny = (dy / d) * f;
          nodes[a].vx += nx;
          nodes[a].vy += ny;
          nodes[b].vx -= nx;
          nodes[b].vy -= ny;
        }
      }

      for (const e of edges) {
        const a = nodes[e.i];
        const b = nodes[e.j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const f = springK * (d - springLen);
        a.vx += (dx / d) * f;
        a.vy += (dy / d) * f;
        b.vx -= (dx / d) * f;
        b.vy -= (dy / d) * f;
      }

      for (const nd of nodes) {
        nd.vx += (cx - nd.x) * 0.008;
        nd.vy += (cy - nd.y) * 0.008;
      }

      for (const nd of nodes) {
        nd.vx *= damping;
        nd.vy *= damping;
        nd.x += nd.vx;
        nd.y += nd.vy;
        nd.x = Math.max(44, Math.min(W - 44, nd.x));
        nd.y = Math.max(32, Math.min(H - 32, nd.y));
      }
    }
  }, [molecules, edges, size.w, size.h]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const W = size.w;
    const H = size.h;
    if (W <= 0 || H <= 0) return;

    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const nodes = nodesRef.current;
    if (nodes.length === 0) return;

    const rootStyles = getComputedStyle(document.documentElement);
    const labelColor = rootStyles.getPropertyValue('--text').trim() || '#E8E6E3';
    const sublabelColor = rootStyles.getPropertyValue('--text2').trim() || '#9C9893';
    const bgFallback = rootStyles.getPropertyValue('--bg-deep').trim() || '#0E0D0C';

    const propVals = molecules.map((m) => readMolProp(m, nodeProp) ?? 0);
    const pMin = Math.min(...propVals);
    const pMax = Math.max(...propVals);
    const nodeRadius = (i: number) => {
      const t = (propVals[i] - pMin) / (pMax - pMin + 1e-9);
      return 6 + t * 11;
    };

    ctx.save();
    ctx.translate(offset.x, offset.y);
    ctx.scale(zoom, zoom);

    // Draw edges
    for (const e of edges) {
      const a = nodes[e.i];
      const b = nodes[e.j];
      if (!a || !b) continue;
      const connectedToFocus =
        selectedIdx === e.i || selectedIdx === e.j || hoveredIdx === e.i || hoveredIdx === e.j;
      const alpha = connectedToFocus ? Math.min(0.85, 0.35 + e.tanimoto * 0.5) : 0.14 + e.tanimoto * 0.28;
      ctx.lineWidth = connectedToFocus ? 1.5 / Math.sqrt(zoom) : 0.9 / Math.sqrt(zoom);
      ctx.strokeStyle = connectedToFocus
        ? `rgba(92, 184, 174, ${alpha})`
        : `rgba(157, 184, 165, ${alpha})`;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // Draw nodes
    for (const nd of nodes) {
      const mol = molecules[nd.idx];
      const isPareto = mol.paretoRank === 1;
      const isSelected = nd.idx === selectedIdx;
      const isHovered = nd.idx === hoveredIdx;
      const r = nodeRadius(nd.idx);

      if (isSelected || isHovered) {
        ctx.beginPath();
        ctx.arc(nd.x, nd.y, r + 4.5, 0, Math.PI * 2);
        ctx.fillStyle = isSelected ? 'rgba(92, 184, 174, 0.28)' : 'rgba(247, 246, 244, 0.14)';
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(nd.x, nd.y, r, 0, Math.PI * 2);
      ctx.fillStyle = isPareto ? '#4ADE80' : '#4D4A45';
      ctx.fill();
      ctx.strokeStyle = isSelected ? '#5CB8AE' : isHovered ? '#F7F6F4' : isPareto ? '#9DB8A5' : '#9C9893';
      ctx.lineWidth = (isSelected ? 2 : isHovered ? 1.6 : 1) / Math.sqrt(zoom);
      ctx.stroke();
    }

    // Draw labels for Pareto, top-cliff, selected, or hovered nodes with collision guard
    const placedBoxes: { x1: number; y1: number; x2: number; y2: number }[] = [];
    const fontSize = Math.max(9.5, Math.min(11, 10.5 / Math.pow(zoom, 0.35)));
    ctx.font = `500 ${fontSize}px Geist, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';

    const priorityOrder = [...nodes].sort((a, b) => {
      const score = (idx: number) => {
        if (idx === selectedIdx) return 4;
        if (idx === hoveredIdx) return 3;
        if (molecules[idx].paretoRank === 1) return 2;
        if (topCliffSet.has(idx)) return 1;
        return 0;
      };
      return score(b.idx) - score(a.idx);
    });

    for (const nd of priorityOrder) {
      const mol = molecules[nd.idx];
      const isSelected = nd.idx === selectedIdx;
      const isHovered = nd.idx === hoveredIdx;
      const isPareto = mol.paretoRank === 1;
      const shouldLabel = isSelected || isHovered || isPareto || topCliffSet.has(nd.idx);
      if (!shouldLabel) continue;

      const r = nodeRadius(nd.idx);
      const rawName = mol.name.replace(/_/g, ' ');
      const text = rawName.length > 18 ? `${rawName.slice(0, 17)}…` : rawName;
      const metrics = ctx.measureText(text);
      const tw = metrics.width + 6;
      const th = fontSize + 4;
      const lx = nd.x;
      const ly = nd.y - r - 5;
      const box = { x1: lx - tw / 2, y1: ly - th, x2: lx + tw / 2, y2: ly };

      const collides = placedBoxes.some(
        (b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2),
      );
      if (collides && !isSelected && !isHovered) continue;
      placedBoxes.push(box);

      ctx.fillStyle = bgFallback;
      ctx.globalAlpha = 0.78;
      ctx.fillRect(box.x1, box.y1 + 1, tw, th - 1);
      ctx.globalAlpha = 1;
      ctx.fillStyle = isSelected ? '#5CB8AE' : isHovered ? '#F7F6F4' : isPareto ? labelColor : sublabelColor;
      ctx.fillText(text, lx, ly);
    }

    ctx.restore();
  }, [molecules, edges, nodeProp, selectedIdx, hoveredIdx, topCliffSet, size.w, size.h, zoom, offset]);

  useEffect(() => {
    cancelAnimationFrame(animFrameRef.current);
    animFrameRef.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(animFrameRef.current);
  }, [draw]);

  const screenToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: 0, y: 0, sx: 0, sy: 0 };
      const rect = canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      return { x: (sx - offset.x) / zoom, y: (sy - offset.y) / zoom, sx, sy };
    },
    [offset.x, offset.y, zoom],
  );

  const findHit = useCallback(
    (wx: number, wy: number) => {
      let best: number | null = null;
      let bestDist = 18 / zoom;
      for (const nd of nodesRef.current) {
        const d = Math.hypot(nd.x - wx, nd.y - wy);
        if (d < bestDist) {
          bestDist = d;
          best = nd.idx;
        }
      }
      return best;
    },
    [zoom],
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (isPanningRef.current) {
        const dx = e.clientX - panStartRef.current.x;
        const dy = e.clientY - panStartRef.current.y;
        setOffset({ x: panStartRef.current.ox + dx, y: panStartRef.current.oy + dy });
        setHoveredIdx(null);
        setTooltipPos(null);
        return;
      }
      const { x, y, sx, sy } = screenToWorld(e.clientX, e.clientY);
      const hit = findHit(x, y);
      setHoveredIdx(hit);
      setTooltipPos(hit !== null ? { x: sx, y: sy } : null);
    },
    [screenToWorld, findHit],
  );

  const handleMouseDown = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      isPanningRef.current = true;
      setIsPanning(true);
      panStartRef.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
    },
    [offset.x, offset.y],
  );

  const handleMouseUp = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const moved = Math.hypot(e.clientX - panStartRef.current.x, e.clientY - panStartRef.current.y);
      isPanningRef.current = false;
      setIsPanning(false);
      if (moved < 4) {
        const { x, y } = screenToWorld(e.clientX, e.clientY);
        const hit = findHit(x, y);
        if (hit !== null) onSelectMol?.(hit);
      }
    },
    [screenToWorld, findHit, onSelectMol],
  );

  const handleWheel = useCallback((e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    setZoom((prev) => {
      const next = Math.min(Math.max(prev * factor, 0.55), 8);
      setOffset((o) => ({
        x: mx - (mx - o.x) * (next / prev),
        y: my - (my - o.y) * (next / prev),
      }));
      return next;
    });
  }, []);

  const hoveredMol = hoveredIdx !== null ? molecules[hoveredIdx] : null;
  const hoveredDegree = hoveredIdx !== null ? (cliffDegree[hoveredIdx] ?? 0) : 0;

  return (
    <div ref={containerRef} className="relative w-full h-[460px] select-none">
      <canvas
        ref={canvasRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => {
          isPanningRef.current = false;
          setIsPanning(false);
          setHoveredIdx(null);
          setTooltipPos(null);
        }}
        onMouseDown={handleMouseDown}
        onMouseUp={handleMouseUp}
        onWheel={handleWheel}
        className="block w-full h-full"
        style={{ cursor: isPanning ? 'grabbing' : hoveredIdx !== null ? 'pointer' : 'grab' }}
      />

      {/* Zoom controls */}
      <div className="absolute top-3 right-3 z-10 inline-flex items-center p-0.5 rounded-lg bg-surface/95 backdrop-blur-md surface-popover">
        {zoom !== 1 && (
          <button
            type="button"
            onClick={resetView}
            className="w-7 h-7 flex items-center justify-center rounded-md text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors"
            title="Reset zoom"
            aria-label="Reset zoom"
          >
            <RotateCcw size={12} />
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            const cx = size.w / 2;
            const cy = size.h / 2;
            setZoom((prev) => {
              const next = Math.max(prev / 1.25, 0.55);
              setOffset((o) => ({ x: cx - (cx - o.x) * (next / prev), y: cy - (cy - o.y) * (next / prev) }));
              return next;
            });
          }}
          className="w-7 h-7 flex items-center justify-center rounded-md text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors"
          title="Zoom out"
          aria-label="Zoom out"
        >
          <Minus size={13} />
        </button>
        <button
          type="button"
          onClick={() => {
            const cx = size.w / 2;
            const cy = size.h / 2;
            setZoom((prev) => {
              const next = Math.min(prev * 1.25, 8);
              setOffset((o) => ({ x: cx - (cx - o.x) * (next / prev), y: cy - (cy - o.y) * (next / prev) }));
              return next;
            });
          }}
          className="w-7 h-7 flex items-center justify-center rounded-md text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors"
          title="Zoom in"
          aria-label="Zoom in"
        >
          <Plus size={13} />
        </button>
      </div>

      {zoom !== 1 && (
        <div className="absolute bottom-3 left-3 px-2 py-0.5 bg-[var(--surface2)] border border-[var(--border-10)] rounded text-[10px] text-[var(--text2)] z-10 font-mono tabular-nums">
          {zoom.toFixed(1)}×
        </div>
      )}

      {/* Hover tooltip */}
      {hoveredMol && tooltipPos && (
        <div
          className="absolute pointer-events-none z-20 px-2.5 py-1.5 rounded-md bg-[var(--surface)] border border-[var(--border-10)] shadow-lg text-[11px] max-w-[220px]"
          style={{
            left: Math.max(8, Math.min(tooltipPos.x + 12, size.w - 220)),
            top: Math.max(8, tooltipPos.y - 54),
          }}
        >
          <div className="font-medium text-[var(--text-heading)] truncate">{hoveredMol.name.replace(/_/g, ' ')}</div>
          <div className="flex items-center gap-2 mt-0.5 text-[10px] text-[var(--text2)] font-mono tabular-nums">
            <span className={hoveredMol.paretoRank === 1 ? 'text-[var(--status-pass)]' : ''}>
              {hoveredMol.paretoRank === 1
                ? 'Pareto F1'
                : hoveredMol.paretoRank === null
                  ? 'Unranked'
                  : `Front ${hoveredMol.paretoRank}`}
            </span>
            <span>·</span>
            <span>{hoveredDegree} cliff{hoveredDegree === 1 ? '' : 's'}</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Main view ───────────────────────────────────────────────────────────────

const CLIFF_METRIC_LABELS: Record<SimilarityMetric, string> = {
  'tanimoto-r2': 'Tanimoto (r=2)',
  'tanimoto-r3': 'Tanimoto (r=3)',
  'tanimoto-r6': 'Tanimoto (r=6)',
  'selfies-ted': 'SELFIES-TED (IBM)',
};

function ActivityCliffsView({ molecules, onComparePair }: ActivityCliffsViewProps) {
  const [minTanimoto, setMinTanimoto] = useState(0.3);
  const [viewMode, setViewMode] = useState<'list' | 'network'>('list');
  const [nodeProp, setNodeProp] = useState('MW');
  // null = auto-default to pChEMBL / first activity column; '' = physicochemical profile
  const [cliffPropChoice, setCliffPropChoice] = useState<string | null>(null);
  const [networkSelectedIdx, setNetworkSelectedIdx] = useState<number | null>(null);
  const [simMetric, setSimMetric] = useState<SimilarityMetric>('tanimoto-r2');
  const [tedState, setTedState] = useState<{ key: string; matrix: number[][] | null; error: string | null } | null>(null);
  const tedKey = useMemo(() => molecules.map((m) => m.smiles).join('|'), [molecules]);

  useEffect(() => {
    if (simMetric !== 'selfies-ted' || molecules.length < 2) return;
    let cancelled = false;
    computeSelfiesTEDMatrix(molecules).then((result) => {
      if (cancelled) return;
      if ('error' in result) setTedState({ key: tedKey, matrix: null, error: result.error });
      else setTedState({ key: tedKey, matrix: result.matrix, error: null });
    });
    return () => {
      cancelled = true;
    };
  }, [molecules, simMetric, tedKey]);

  const tedLoading = simMetric === 'selfies-ted' && molecules.length >= 2 && tedState?.key !== tedKey;
  const tedMatrix = simMetric === 'selfies-ted' && tedState?.key === tedKey ? tedState.matrix : null;
  const tedError = simMetric === 'selfies-ted' && tedState?.key === tedKey ? tedState.error : null;

  const activeMatrix = useMemo(() => {
    if (molecules.length < 2) return null;
    if (simMetric === 'selfies-ted') return tedMatrix;
    return computeSimilarityMatrix(molecules, simMetric);
  }, [molecules, simMetric, tedMatrix]);

  const customProps = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const m of molecules) {
      for (const [k, v] of Object.entries(m.customProps ?? {})) {
        if (typeof v === 'number' && isFinite(v) && !seen.has(k)) {
          seen.add(k);
          out.push(k);
        }
      }
    }
    return out;
  }, [molecules]);

  const autoDefaultCliffProp = useMemo(() => pickDefaultCliffProp(customProps), [customProps]);

  const cliffProp = useMemo(() => {
    if (cliffPropChoice === null) return autoDefaultCliffProp;
    if (cliffPropChoice === '') return '';
    if (SINGLE_DESC_OPTIONS.includes(cliffPropChoice) || customProps.includes(cliffPropChoice)) {
      return cliffPropChoice;
    }
    return autoDefaultCliffProp;
  }, [cliffPropChoice, autoDefaultCliffProp, customProps]);

  const cliffs = useMemo(() => {
    if (!activeMatrix || molecules.length < 2) return [];
    const keys = cliffProp ? [cliffProp] : DEFAULT_CLIFF_KEYS;
    return computeActivityCliffs(molecules, activeMatrix, minTanimoto, 15, keys);
  }, [molecules, minTanimoto, activeMatrix, cliffProp]);

  const { cliffDegree, topCliffSet } = useMemo(() => {
    const deg = new Array<number>(molecules.length).fill(0);
    for (const c of cliffs) {
      deg[c.i] = (deg[c.i] ?? 0) + 1;
      deg[c.j] = (deg[c.j] ?? 0) + 1;
    }
    const ranked = deg
      .map((d, idx) => ({ idx, d }))
      .filter((x) => x.d > 0)
      .sort((a, b) => b.d - a.d)
      .slice(0, 6);
    return { cliffDegree: deg, topCliffSet: new Set(ranked.map((x) => x.idx)) };
  }, [cliffs, molecules.length]);

  const networkEdges = useMemo<Edge[]>(() => {
    if (viewMode !== 'network' || molecules.length < 2 || !activeMatrix) return [];
    const edges: Edge[] = [];
    const n = molecules.length;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const t = activeMatrix[i][j];
        if (t >= minTanimoto) edges.push({ i, j, tanimoto: t });
      }
    }
    return edges;
  }, [molecules, minTanimoto, viewMode, activeMatrix]);

  const selectedMol = networkSelectedIdx !== null ? molecules[networkSelectedIdx] : null;

  if (molecules.length < 2) {
    return (
      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-5">
        <h3 className="text-[14px] font-medium text-[var(--text-heading)]">Activity Cliffs</h3>
        <div className="mt-4 py-10 text-center rounded-md border border-[var(--border-5)] bg-[var(--bg)] text-[13px] text-[var(--text2)]">
          Load at least 2 molecules to detect activity cliffs.
        </div>
      </div>
    );
  }

  if (simMetric === 'selfies-ted' && tedLoading) {
    return (
      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-12 text-center text-[13px] text-[var(--text2)]">
        Computing SELFIES-TED embeddings…
      </div>
    );
  }

  if (simMetric === 'selfies-ted' && tedError) {
    return (
      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-12 text-center">
        <p className="text-[13px] text-[var(--status-fail)]">{tedError}</p>
        <p className="text-[12px] text-[var(--text2)] mt-2">
          Add your HuggingFace token in the Similarity Matrix view to authenticate.
        </p>
      </div>
    );
  }

  return (
    <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-5">
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-medium text-[var(--text-heading)]">Activity Cliffs</h3>
          <p
            className="text-[12px] text-[var(--text2)] mt-0.5 cursor-help"
            title={'Cliff score (SAS) = similarity × ‖Δproperty‖₂\nEach property is min-max normalized to [0,1] across the loaded set, then the Euclidean distance is scaled by the pairwise similarity.'}
          >
            Top pairs by cliff score = similarity × {cliffProp ? `normalized Δ${cliffProp}` : 'normalized property distance'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {/* List / Network segmented rail */}
          <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg)] border border-[var(--border-10)]">
            {(['list', 'network'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={viewMode === m}
                onClick={() => setViewMode(m)}
                className={`h-7 px-3 text-[11px] font-medium rounded-md transition-colors ${
                  viewMode === m
                    ? SPECULAR_ACTIVE
                    : 'text-[var(--text2)] hover:text-[var(--text)]'
                }`}
              >
                {m === 'list' ? 'List' : 'Network'}
              </button>
            ))}
          </div>

          {/* Similarity metric */}
          <select
            value={simMetric}
            onChange={(e) => setSimMetric(e.target.value as SimilarityMetric)}
            className="h-7 text-[11px] px-2 rounded-md border border-[var(--border-10)] bg-[var(--bg)] text-[var(--text)] cursor-pointer focus:outline-none focus:border-[var(--accent)]"
          >
            {(Object.keys(CLIFF_METRIC_LABELS) as SimilarityMetric[]).map((m) => (
              <option key={m} value={m}>{CLIFF_METRIC_LABELS[m]}</option>
            ))}
          </select>

          {/* Cliff property */}
          <div
            className="flex items-center gap-1.5 text-[11px] text-[var(--text2)]"
            title="Property used for the cliff distance. Choose a single activity or ADMET column for SAR activity cliffs."
          >
            <span>Cliff on</span>
            <select
              value={cliffProp}
              onChange={(e) => setCliffPropChoice(e.target.value)}
              className="h-7 text-[11px] px-2 rounded-md border border-[var(--border-10)] bg-[var(--bg)] text-[var(--text)] cursor-pointer focus:outline-none focus:border-[var(--accent)] max-w-[170px]"
            >
              <option value="">Physicochemical profile</option>
              {customProps.length > 0 && (
                <optgroup label="Activity / ADMET / custom">
                  {customProps.map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </optgroup>
              )}
              <optgroup label="Single descriptor">
                {SINGLE_DESC_OPTIONS.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </optgroup>
            </select>
          </div>

          {/* Min similarity slider */}
          <div className="flex items-center gap-2 text-[11px] text-[var(--text2)]">
            <span>Min sim</span>
            <input
              type="range"
              min="0.1"
              max="0.8"
              step="0.05"
              value={minTanimoto}
              onChange={(e) => setMinTanimoto(parseFloat(e.target.value))}
              className="w-20 accent-[var(--accent2)]"
            />
            <span className="font-mono tabular-nums text-[var(--text)] w-8 text-right">
              {(minTanimoto * 100).toFixed(0)}%
            </span>
          </div>

          {/* Node size prop (network only) */}
          {viewMode === 'network' && (
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text2)]">
              <span>Node size</span>
              <select
                value={nodeProp}
                onChange={(e) => setNodeProp(e.target.value)}
                className="h-7 bg-[var(--bg)] border border-[var(--border-10)] rounded-md px-2 text-[11px] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
              >
                {PROP_OPTIONS.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
                {customProps.length > 0 && (
                  <optgroup label="Activity / ADMET / custom">
                    {customProps.map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Network mode */}
      {viewMode === 'network' && (
        <div>
          <div className="flex flex-wrap items-center gap-4 mb-3 text-[11px] text-[var(--text2)]">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full inline-block bg-[var(--status-pass)]" />
              Pareto F1
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: '#4D4A45' }} />
              Dominated
            </span>
            <span className="text-text2/70">
              Size ∝ {nodeProp} · Edge opacity ∝ similarity · Scroll to zoom, drag to pan
            </span>
          </div>

          <div className="rounded-lg overflow-hidden border border-[var(--border-5)] bg-[var(--bg)]">
            <NetworkCanvas
              molecules={molecules}
              edges={networkEdges}
              nodeProp={nodeProp}
              cliffDegree={cliffDegree}
              topCliffSet={topCliffSet}
              onSelectMol={(idx) => setNetworkSelectedIdx((prev) => (prev === idx ? null : idx))}
              selectedIdx={networkSelectedIdx}
            />
          </div>

          {selectedMol && (
            <div className="mt-3 p-3 bg-[var(--bg)] border border-[var(--border-5)] rounded-lg flex flex-wrap items-center gap-4">
              <div
                className="h-[72px] w-[72px] flex items-center justify-center shrink-0 rounded bg-[var(--surface)] border border-[var(--border-5)] p-1 [&>svg]:max-h-full"
                dangerouslySetInnerHTML={{ __html: getMolSvg(selectedMol.smiles) }}
              />
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[var(--text-heading)] truncate">
                  {selectedMol.name.replace(/_/g, ' ')}
                </div>
                <div className="text-[11px] text-[var(--text2)] mt-0.5 font-mono tabular-nums">
                  MW {selectedMol.props.MW.toFixed(0)} · LogP {selectedMol.props.LogP.toFixed(1)} · TPSA {selectedMol.props.TPSA.toFixed(0)}
                </div>
                <div className="text-[11px] text-[var(--text2)] mt-0.5 tabular-nums">
                  {selectedMol.paretoRank === 1
                    ? <span className="text-[var(--status-pass)] font-medium">Pareto F1</span>
                    : selectedMol.paretoRank === null
                      ? <span title={`No value for ${selectedMol.missingObjectives?.join(', ')}`}>Unranked</span>
                      : <span>Front {selectedMol.paretoRank}</span>}
                  {' '}· {networkSelectedIdx !== null ? (cliffDegree[networkSelectedIdx] ?? 0) : 0} cliff edge
                  {networkSelectedIdx !== null && (cliffDegree[networkSelectedIdx] ?? 0) === 1 ? '' : 's'}
                </div>
              </div>
              {onComparePair && cliffs.some((c) => c.i === networkSelectedIdx || c.j === networkSelectedIdx) && (
                <button
                  type="button"
                  onClick={() => {
                    const cliff = cliffs.find((c) => c.i === networkSelectedIdx || c.j === networkSelectedIdx);
                    if (cliff) onComparePair(cliff.i, cliff.j);
                  }}
                  className="ml-auto h-7 px-3 text-[11px] font-medium bg-accent/25 border border-accent/40 text-[var(--accent-fg)] rounded-md hover:bg-accent/40 hover:text-[var(--text-heading)] transition-colors"
                >
                  Compare cliff pair
                </button>
              )}
            </div>
          )}

          <div className="mt-2.5 text-[11px] text-[var(--text2)] flex flex-wrap gap-4 tabular-nums">
            <span>{molecules.length} nodes</span>
            <span>{networkEdges.length} edges</span>
            <span>{molecules.filter((m) => m.paretoRank === 1).length} Pareto-optimal</span>
          </div>
        </div>
      )}

      {/* List mode */}
      {viewMode === 'list' &&
        (cliffs.length === 0 ? (
          <div className="py-10 text-center rounded-md border border-[var(--border-5)] bg-[var(--bg)] text-[12px] text-[var(--text2)]">
            No activity cliffs found at this similarity threshold. Lower the threshold or add more analogs.
          </div>
        ) : (
          <div className="space-y-3 max-h-[600px] overflow-y-auto custom-scrollbar pr-0.5">
            {cliffs.map((c, idx) => {
              const mA = molecules[c.i];
              const mB = molecules[c.j];
              const deltaKeys = Array.from(
                new Set([
                  ...(cliffProp ? [cliffProp] : []),
                  ...c.topDifferingProps,
                ]),
              ).slice(0, 4);

              return (
                <div
                  key={`${c.i}-${c.j}`}
                  className="p-3 bg-[var(--bg)] border border-[var(--border-5)] rounded-md"
                >
                  {/* Header row */}
                  <div className="flex items-center gap-2.5 mb-2.5 flex-wrap">
                    <span className="text-[11px] text-[var(--text2)] font-mono tabular-nums w-6">#{idx + 1}</span>
                    <div className="flex items-center gap-3 text-[12px] flex-wrap">
                      <span className="text-[var(--text2)]">
                        {simMetric === 'selfies-ted' ? 'Similarity' : 'Tanimoto'}{' '}
                        <span className="font-mono tabular-nums text-[var(--text-heading)]">
                          {(c.tanimoto * 100).toFixed(0)}%
                        </span>
                      </span>
                      <span className="text-[var(--text2)]">
                        Cliff{' '}
                        <span className="font-mono tabular-nums text-[var(--status-warn)]">
                          {c.cliffScore.toFixed(2)}
                        </span>
                      </span>
                    </div>

                    {/* Signed delta badges (right card minus left card) */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {deltaKeys.map((key) => {
                        const vA = readMolProp(mA, key);
                        const vB = readMolProp(mB, key);
                        if (vA === undefined || vB === undefined) return null;
                        const delta = vB - vA;
                        const isPrimary = cliffProp === key;
                        return (
                          <span
                            key={key}
                            title={`${mB.name} minus ${mA.name}: ${formatSignedDelta(key, delta)}`}
                            className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums border ${
                              isPrimary
                                ? 'bg-[var(--status-warn-bg)] border-status-warn/30 text-[var(--status-warn)]'
                                : 'bg-[var(--surface)] border-[var(--border-10)] text-[var(--text)]'
                            }`}
                          >
                            Δ{key} {formatSignedDelta(key, delta)}
                          </span>
                        );
                      })}
                    </div>

                    {onComparePair && (
                      <button
                        type="button"
                        onClick={() => onComparePair(c.i, c.j)}
                        className="ml-auto h-7 px-2.5 text-[11px] font-medium bg-accent/25 border border-accent/40 text-[var(--accent-fg)] rounded-md hover:bg-accent/40 hover:text-[var(--text-heading)] transition-colors"
                      >
                        Compare
                      </button>
                    )}
                  </div>

                  {/* Side-by-side structure cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {([mA, mB] as const).map((mol, sideIdx) => {
                      const cliffVal = cliffProp ? readMolProp(mol, cliffProp) : undefined;
                      return (
                        <div
                          key={`${mol.smiles}-${sideIdx}`}
                          className="rounded-md bg-[var(--surface)] border border-[var(--border-5)] p-2.5 text-center"
                        >
                          <div
                            className="flex justify-center h-[96px] items-center mb-1.5 [&>svg]:max-h-full"
                            dangerouslySetInnerHTML={{ __html: getMolSvg(mol.smiles) }}
                          />
                          <div className="text-[12px] font-medium text-[var(--text-heading)] truncate">
                            {mol.name.replace(/_/g, ' ')}
                          </div>
                          <div className="text-[10px] text-[var(--text2)] mt-0.5 font-mono tabular-nums">
                            MW {mol.props.MW.toFixed(0)} · LogP {mol.props.LogP.toFixed(1)} · TPSA {mol.props.TPSA.toFixed(0)}
                          </div>
                          {cliffProp && !['MW', 'LogP', 'TPSA'].includes(cliffProp) && (
                            <div className="text-[10px] mt-0.5 font-mono tabular-nums text-[var(--status-warn)]">
                              {cliffProp}: {cliffVal === undefined ? '-' : formatPropValue(cliffProp, cliffVal)}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
    </div>
  );
}

export default React.memo(ActivityCliffsView);
