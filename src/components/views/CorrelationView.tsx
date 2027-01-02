import React, { useMemo, useState } from 'react';
import type { Molecule, ParetoObjective } from '../../utils/types';
import { labelFor } from '../../utils/propertyLabels';
import {
  correlationPValue,
  formatPValue,
  formatStatValue,
  getMolNumericValue,
  linearRegression,
  pearsonCorrelation,
  spearmanCorrelation,
} from '../../utils/seriesStats';

interface CorrelationViewProps {
  molecules: Molecule[];
  customPropNames?: string[];
  paretoObjectives?: ParetoObjective[];
  selectedMolIdx?: number | null;
  setSelectedMolIdx?: (idx: number | null) => void;
}

const CORE_PROPS = [
  'MW',
  'LogP',
  'LogD74',
  'LogS',
  'TPSA',
  'QED',
  'HBD',
  'HBA',
  'RotBonds',
  'FrCSP3',
  'Rings',
  'HeavyAtoms',
  'MR',
] as const;

type CorrMetric = 'spearman' | 'pearson';
type ScopeMode = 'focus' | 'core' | 'all';

const ACTIVE_PILL_CLASS =
  'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]';

function correlationRgba(r: number, alpha = 1): string {
  const clamped = Math.max(-1, Math.min(1, r));
  const base = [36, 35, 32]; // --surface2 (#242320)
  const pos = [224, 112, 112]; // --red (#E07070)
  const neg = [123, 168, 184]; // --cyan (#7BA8B8)
  const target = clamped >= 0 ? pos : neg;
  const t = Math.abs(clamped);
  const ch = (i: number) => Math.round(base[i] + t * (target[i] - base[i]));
  return alpha >= 1
    ? `rgb(${ch(0)},${ch(1)},${ch(2)})`
    : `rgba(${ch(0)},${ch(1)},${ch(2)},${alpha})`;
}

interface PairStats {
  i: number;
  j: number;
  r: number;
  n: number;
  p: number;
  bothObj: boolean;
}

function CorrelationView({
  molecules,
  customPropNames = [],
  paretoObjectives = [],
  selectedMolIdx = null,
  setSelectedMolIdx,
}: CorrelationViewProps) {
  const [metric, setMetric] = useState<CorrMetric>('spearman');
  const [scope, setScope] = useState<ScopeMode>(customPropNames.length > 0 ? 'focus' : 'core');
  const [hoveredCell, setHoveredCell] = useState<{ i: number; j: number } | null>(null);
  const [selectedPair, setSelectedPair] = useState<{ xKey: string; yKey: string } | null>(null);
  const [hoveredMol, setHoveredMol] = useState<{ name: string; x: number; y: number } | null>(null);

  const objKeySet = useMemo(() => new Set(paretoObjectives.map((o) => o.key)), [paretoObjectives]);

  const propKeys = useMemo<string[]>(() => {
    const core = [...CORE_PROPS] as string[];
    const objKeys = paretoObjectives.map((o) => o.key);
    if (scope === 'core') return core;
    if (scope === 'focus') {
      return Array.from(new Set([...objKeys, ...core, ...customPropNames])).slice(0, 14);
    }
    return Array.from(new Set([...objKeys, ...core, ...customPropNames]));
  }, [scope, paretoObjectives, customPropNames]);

  const series = useMemo<Map<string, (number | null)[]>>(() => {
    const map = new Map<string, (number | null)[]>();
    for (const key of propKeys) {
      map.set(key, molecules.map((m) => getMolNumericValue(m, key)));
    }
    return map;
  }, [molecules, propKeys]);

  const matrix = useMemo<{ r: number[][]; n: number[][]; p: number[][] }>(() => {
    const size = propKeys.length;
    const rMat = Array.from({ length: size }, () => new Array<number>(size).fill(0));
    const nMat = Array.from({ length: size }, () => new Array<number>(size).fill(0));
    const pMat = Array.from({ length: size }, () => new Array<number>(size).fill(1));

    for (let i = 0; i < size; i++) {
      const xsRaw = series.get(propKeys[i]) ?? [];
      for (let j = i; j < size; j++) {
        const ysRaw = series.get(propKeys[j]) ?? [];
        const xs: number[] = [];
        const ys: number[] = [];
        for (let k = 0; k < xsRaw.length; k++) {
          const x = xsRaw[k];
          const y = ysRaw[k];
          if (x !== null && y !== null) {
            xs.push(x);
            ys.push(y);
          }
        }
        const nVal = xs.length;
        const rVal =
          i === j
            ? 1
            : metric === 'spearman'
              ? spearmanCorrelation(xs, ys)
              : pearsonCorrelation(xs, ys);
        const pVal = i === j ? 0 : correlationPValue(rVal, nVal);
        rMat[i][j] = rVal;
        rMat[j][i] = rVal;
        nMat[i][j] = nVal;
        nMat[j][i] = nVal;
        pMat[i][j] = pVal;
        pMat[j][i] = pVal;
      }
    }
    return { r: rMat, n: nMat, p: pMat };
  }, [propKeys, series, metric]);

  const pairs = useMemo<PairStats[]>(() => {
    const out: PairStats[] = [];
    for (let i = 0; i < propKeys.length; i++) {
      for (let j = i + 1; j < propKeys.length; j++) {
        out.push({
          i,
          j,
          r: matrix.r[i][j],
          n: matrix.n[i][j],
          p: matrix.p[i][j],
          bothObj: objKeySet.has(propKeys[i]) && objKeySet.has(propKeys[j]),
        });
      }
    }
    return out;
  }, [propKeys, matrix, objKeySet]);

  const topPos = useMemo(
    () => pairs.filter((p) => p.r > 0).sort((a, b) => b.r - a.r).slice(0, 5),
    [pairs],
  );
  const topNeg = useMemo(
    () => pairs.filter((p) => p.r < 0).sort((a, b) => a.r - b.r).slice(0, 5),
    [pairs],
  );

  const activePair = useMemo(() => {
    if (
      selectedPair &&
      propKeys.includes(selectedPair.xKey) &&
      propKeys.includes(selectedPair.yKey) &&
      selectedPair.xKey !== selectedPair.yKey
    ) {
      return selectedPair;
    }
    if (pairs.length === 0) return null;
    const objPair = pairs.filter((p) => p.bothObj).sort((a, b) => Math.abs(b.r) - Math.abs(a.r))[0];
    const best = objPair ?? [...pairs].sort((a, b) => Math.abs(b.r) - Math.abs(a.r))[0];
    return { xKey: propKeys[best.i], yKey: propKeys[best.j] };
  }, [selectedPair, propKeys, pairs]);

  const inspector = useMemo(() => {
    if (!activePair) return null;
    const xsRaw = series.get(activePair.xKey) ?? [];
    const ysRaw = series.get(activePair.yKey) ?? [];
    const pts: { x: number; y: number; molIdx: number; name: string; isPareto: boolean }[] = [];
    molecules.forEach((m, molIdx) => {
      const x = xsRaw[molIdx];
      const y = ysRaw[molIdx];
      if (x === null || y === null) return;
      pts.push({ x, y, molIdx, name: m.name, isPareto: m.paretoRank === 1 });
    });
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const rho = spearmanCorrelation(xs, ys);
    const pearsonR = pearsonCorrelation(xs, ys);
    const activeR = metric === 'spearman' ? rho : pearsonR;
    const pVal = correlationPValue(activeR, pts.length);
    const reg = linearRegression(xs, ys);
    const badge = activeR >= 0.65 ? 'Redundant' : activeR <= -0.45 ? 'Trade-off' : 'Independent';
    return { ...activePair, pts, rho, pearsonR, activeR, pVal, reg, badge };
  }, [activePair, series, molecules, metric]);

  if (molecules.length < 2) {
    return (
      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-12 text-center text-[13px] text-[var(--text2)]">
        Load at least 2 molecules to compute correlations.
      </div>
    );
  }

  const size = propKeys.length;
  const cell = size <= 10 ? 34 : size <= 14 ? 26 : 19;
  const padL = 74;
  const padT = 76;
  const svgW = padL + size * cell + 60;
  const svgH = padT + size * cell + 12;
  const metricSymbol = metric === 'spearman' ? 'ρ' : 'r';

  const activeIdxX = activePair ? propKeys.indexOf(activePair.xKey) : -1;
  const activeIdxY = activePair ? propKeys.indexOf(activePair.yKey) : -1;

  const hoverInfo = hoveredCell
    ? {
        xKey: propKeys[hoveredCell.j],
        yKey: propKeys[hoveredCell.i],
        r: matrix.r[hoveredCell.i][hoveredCell.j],
        n: matrix.n[hoveredCell.i][hoveredCell.j],
        p: matrix.p[hoveredCell.i][hoveredCell.j],
      }
    : null;

  return (
    <div className="space-y-4">
      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-medium text-[var(--text-heading)]">Property Correlations</h3>
          <p className="text-[11px] text-[var(--text2)] mt-0.5">
            Click any cell to inspect the pair scatter plot and OLS trendline
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-0.5 bg-[var(--bg)] border border-[var(--border-10)] rounded-md p-0.5 text-[11px]">
            {([
              { id: 'spearman', label: 'Spearman ρ' },
              { id: 'pearson', label: 'Pearson r' },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMetric(opt.id)}
                className={`h-7 px-2.5 rounded-md font-medium transition-all whitespace-nowrap ${
                  metric === opt.id ? ACTIVE_PILL_CLASS : 'text-[var(--text2)] hover:text-[var(--text)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {customPropNames.length > 0 && (
            <div className="inline-flex items-center gap-0.5 bg-[var(--bg)] border border-[var(--border-10)] rounded-md p-0.5 text-[11px]">
              {([
                { id: 'focus', label: 'Focus' },
                { id: 'core', label: 'Core' },
                { id: 'all', label: 'All' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setScope(opt.id)}
                  className={`h-7 px-2.5 rounded-md font-medium transition-all whitespace-nowrap ${
                    scope === opt.id ? ACTIVE_PILL_CLASS : 'text-[var(--text2)] hover:text-[var(--text)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] gap-4 items-start">
        <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-[11px] min-h-[18px]">
            <div className="flex items-center gap-3 text-[var(--text2)] tabular-nums">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm" style={{ background: correlationRgba(-1) }} />
                −1
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm border border-[var(--border-10)]" style={{ background: correlationRgba(0) }} />
                0
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm" style={{ background: correlationRgba(1) }} />
                +1
              </span>
            </div>
            {hoverInfo && (
              <span className="font-mono tabular-nums text-[var(--text-heading)]">
                {labelFor(hoverInfo.yKey)} × {labelFor(hoverInfo.xKey)}: {metricSymbol} = {hoverInfo.r >= 0 ? '+' : ''}
                {hoverInfo.r.toFixed(2)} · p={formatPValue(hoverInfo.p)} · n={hoverInfo.n}
              </span>
            )}
          </div>

          <div className="overflow-x-auto custom-scrollbar pb-1">
            <svg
              viewBox={`0 0 ${svgW} ${svgH}`}
              width={svgW}
              height={svgH}
              className="block min-w-[420px] sm:min-w-0 w-full h-auto select-none"
              onMouseLeave={() => setHoveredCell(null)}
            >
              {propKeys.map((key, j) => {
                const cx = padL + j * cell + cell / 2;
                const active = hoveredCell?.j === j;
                const lbl = labelFor(key);
                return (
                  <text
                    key={`col-${key}`}
                    x={cx}
                    y={padT - 8}
                    transform={`rotate(-42 ${cx} ${padT - 8})`}
                    textAnchor="start"
                    fontSize={9.5}
                    fill={active ? '#F7F6F4' : '#9C9893'}
                    fontWeight={active ? 600 : 400}
                  >
                    {lbl.length > 11 ? `${lbl.slice(0, 10)}…` : lbl}
                  </text>
                );
              })}

              {propKeys.map((rowKey, i) => {
                const ry = padT + i * cell + cell / 2;
                const rowActive = hoveredCell?.i === i;
                const lbl = labelFor(rowKey);
                return (
                  <g key={`row-${rowKey}`}>
                    <text
                      x={padL - 8}
                      y={ry + 3}
                      textAnchor="end"
                      fontSize={9.5}
                      fill={rowActive ? '#F7F6F4' : '#9C9893'}
                      fontWeight={rowActive ? 600 : 400}
                    >
                      {lbl.length > 11 ? `${lbl.slice(0, 10)}…` : lbl}
                    </text>
                    {propKeys.map((colKey, j) => {
                      const r = matrix.r[i][j];
                      const isDiag = i === j;
                      const isSelected =
                        (i === activeIdxX && j === activeIdxY) ||
                        (i === activeIdxY && j === activeIdxX);
                      const isHovered = hoveredCell?.i === i && hoveredCell?.j === j;
                      return (
                        <g
                          key={`${rowKey}-${colKey}`}
                          className={isDiag ? undefined : 'cursor-pointer'}
                          onMouseEnter={() => setHoveredCell({ i, j })}
                          onClick={() => {
                            if (!isDiag) setSelectedPair({ xKey: colKey, yKey: rowKey });
                          }}
                        >
                          <rect
                            x={padL + j * cell + 0.75}
                            y={padT + i * cell + 0.75}
                            width={cell - 1.5}
                            height={cell - 1.5}
                            rx={2}
                            fill={correlationRgba(r)}
                            stroke={isSelected ? '#5CB8AE' : isHovered ? '#F7F6F4' : 'none'}
                            strokeWidth={isSelected ? 1.8 : 1.1}
                          />
                          {cell >= 26 && (
                            <text
                              x={padL + j * cell + cell / 2}
                              y={padT + i * cell + cell / 2 + 3}
                              textAnchor="middle"
                              fontSize={cell >= 32 ? 8.5 : 7.5}
                              fontFamily="'Geist Mono', monospace"
                              fill={Math.abs(r) > 0.5 ? '#F7F6F4' : '#E8E6E3'}
                              opacity={isDiag ? 0.55 : 0.95}
                            >
                              {isDiag ? '1' : r.toFixed(1)}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        {inspector && (
          <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[var(--text-heading)] truncate">
                  {labelFor(inspector.xKey)} × {labelFor(inspector.yKey)}
                </div>
                <div className="text-[10px] text-[var(--text2)] tabular-nums mt-0.5">
                  Pair inspector · n={inspector.pts.length}
                </div>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${
                  inspector.badge === 'Redundant'
                    ? 'bg-red/20 text-[var(--red)]'
                    : inspector.badge === 'Trade-off'
                      ? 'bg-cyan/20 text-[var(--selection)]'
                      : 'bg-[var(--surface2)] text-[var(--text2)]'
                }`}
              >
                {inspector.badge}
              </span>
            </div>

            {(() => {
              const W = 288;
              const H = 196;
              const pL = 42;
              const pR = 12;
              const pT = 14;
              const pB = 26;
              const xs = inspector.pts.map((p) => p.x);
              const ys = inspector.pts.map((p) => p.y);
              const minX = xs.length ? Math.min(...xs) : 0;
              const maxX = xs.length ? Math.max(...xs) : 1;
              const minY = ys.length ? Math.min(...ys) : 0;
              const maxY = ys.length ? Math.max(...ys) : 1;
              const spanX = maxX - minX || 1;
              const spanY = maxY - minY || 1;
              const toX = (x: number) => pL + ((x - minX) / spanX) * (W - pL - pR);
              const toY = (y: number) => pT + ((maxY - y) / spanY) * (H - pT - pB);

              const reg = inspector.reg;
              const lineY1 = reg ? reg.slope * minX + reg.intercept : 0;
              const lineY2 = reg ? reg.slope * maxX + reg.intercept : 0;
              const clipId = `corr-ols-clip-${inspector.xKey}-${inspector.yKey}`.replace(/[^a-zA-Z0-9_-]/g, '_');

              return (
                <svg
                  viewBox={`0 0 ${W} ${H}`}
                  className="w-full h-auto block select-none"
                  onMouseLeave={() => setHoveredMol(null)}
                >
                  <defs>
                    <clipPath id={clipId}>
                      <rect x={pL} y={pT} width={W - pL - pR} height={H - pT - pB} />
                    </clipPath>
                  </defs>
                  <rect
                    x={pL}
                    y={pT}
                    width={W - pL - pR}
                    height={H - pT - pB}
                    fill="rgba(14,13,12,0.45)"
                    stroke="rgba(255,255,255,0.08)"
                  />
                  {[0.25, 0.5, 0.75].map((t) => (
                    <g key={t}>
                      <line
                        x1={pL}
                        y1={pT + t * (H - pT - pB)}
                        x2={W - pR}
                        y2={pT + t * (H - pT - pB)}
                        stroke="rgba(255,255,255,0.05)"
                      />
                      <line
                        x1={pL + t * (W - pL - pR)}
                        y1={pT}
                        x2={pL + t * (W - pL - pR)}
                        y2={H - pB}
                        stroke="rgba(255,255,255,0.05)"
                      />
                    </g>
                  ))}
                  {reg && (
                    <line
                      x1={toX(minX)}
                      y1={toY(lineY1)}
                      x2={toX(maxX)}
                      y2={toY(lineY2)}
                      clipPath={`url(#${clipId})`}
                      stroke={inspector.activeR >= 0 ? 'rgba(224,112,112,0.78)' : 'rgba(123,168,184,0.85)'}
                      strokeWidth={1.5}
                      strokeDasharray="4 3"
                    />
                  )}
                  {inspector.pts.map((pt) => {
                    const cx = toX(pt.x);
                    const cy = toY(pt.y);
                    const isSel = selectedMolIdx === pt.molIdx;
                    return (
                      <g
                        key={pt.molIdx}
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredMol({ name: pt.name, x: pt.x, y: pt.y })}
                        onClick={() => setSelectedMolIdx?.(isSel ? null : pt.molIdx)}
                      >
                        {isSel && (
                          <circle cx={cx} cy={cy} r={6.5} fill="none" stroke="#5CB8AE" strokeWidth={1.6} />
                        )}
                        <circle
                          cx={cx}
                          cy={cy}
                          r={pt.isPareto ? 4.2 : 3.4}
                          fill={pt.isPareto ? '#4ADE80' : '#798F81'}
                          fillOpacity={pt.isPareto ? 0.92 : 0.72}
                          stroke={pt.isPareto ? '#9DB8A5' : 'none'}
                          strokeWidth={pt.isPareto ? 0.9 : 0}
                        />
                      </g>
                    );
                  })}
                  <text x={pL + 2} y={H - 9} textAnchor="start" fontSize={8.5} fill="#9C9893" fontFamily="'Geist Mono', monospace">
                    {formatStatValue(minX)}
                  </text>
                  <text x={W - pR} y={H - 9} textAnchor="end" fontSize={8.5} fill="#9C9893" fontFamily="'Geist Mono', monospace">
                    {formatStatValue(maxX)}
                  </text>
                  <text x={pL - 5} y={pT + 7} textAnchor="end" fontSize={8.5} fill="#9C9893" fontFamily="'Geist Mono', monospace">
                    {formatStatValue(maxY)}
                  </text>
                  <text x={pL - 5} y={H - pB - 3} textAnchor="end" fontSize={8.5} fill="#9C9893" fontFamily="'Geist Mono', monospace">
                    {formatStatValue(minY)}
                  </text>
                </svg>
              );
            })()}

            <div className="h-[16px] text-[10px] font-mono tabular-nums text-[var(--text2)] truncate">
              {hoveredMol
                ? `${hoveredMol.name.replace(/_/g, ' ')}: (${formatStatValue(hoveredMol.x)}, ${formatStatValue(hoveredMol.y)})`
                : 'Green = Front 1 · Click dot to pin'}
            </div>

            <div className="grid grid-cols-4 gap-2 pt-2 border-t border-[var(--border-5)] text-[10px] font-mono tabular-nums">
              <div>
                <div className="text-text2/70 font-sans">Spearman</div>
                <div className="text-[var(--text-heading)]">{inspector.rho >= 0 ? '+' : ''}{inspector.rho.toFixed(2)}</div>
              </div>
              <div>
                <div className="text-text2/70 font-sans">Pearson</div>
                <div className="text-[var(--text-heading)]">{inspector.pearsonR >= 0 ? '+' : ''}{inspector.pearsonR.toFixed(2)}</div>
              </div>
              <div>
                <div className="text-text2/70 font-sans">p-value</div>
                <div className="text-[var(--text-heading)]">{formatPValue(inspector.pVal)}</div>
              </div>
              <div className="text-right">
                <div className="text-text2/70 font-sans">R²</div>
                <div className="text-[var(--text-heading)]">{inspector.reg ? inspector.reg.r2.toFixed(2) : '—'}</div>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-4">
          <h4 className="text-[12px] font-medium text-[var(--text-heading)] mb-2.5">
            Strongest Positive (Redundancy)
          </h4>
          {topPos.length === 0 ? (
            <p className="text-[12px] text-[var(--text2)]">No positive correlations found.</p>
          ) : (
            <div className="space-y-1.5">
              {topPos.map((p) => (
                <button
                  key={`${p.i}-${p.j}`}
                  type="button"
                  onClick={() => setSelectedPair({ xKey: propKeys[p.j], yKey: propKeys[p.i] })}
                  className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded hover:bg-[var(--surface2)] transition-colors text-left"
                >
                  <span className="text-[12px] text-[var(--text)] truncate">
                    {labelFor(propKeys[p.i])} × {labelFor(propKeys[p.j])}
                    {p.bothObj && (
                      <span className="ml-1.5 px-1 py-0.5 rounded text-[9px] bg-yellow/15 text-[var(--yellow)]">
                        Objective
                      </span>
                    )}
                  </span>
                  <span
                    className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded shrink-0"
                    style={{ background: correlationRgba(p.r, 0.25), color: p.r > 0.3 ? '#E07070' : 'var(--text2)' }}
                  >
                    +{p.r.toFixed(3)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-4">
          <h4 className="text-[12px] font-medium text-[var(--text-heading)] mb-2.5">
            Strongest Negative (Trade-offs)
          </h4>
          {topNeg.length === 0 ? (
            <p className="text-[12px] text-[var(--text2)]">No negative correlations found.</p>
          ) : (
            <div className="space-y-1.5">
              {topNeg.map((p) => (
                <button
                  key={`${p.i}-${p.j}`}
                  type="button"
                  onClick={() => setSelectedPair({ xKey: propKeys[p.j], yKey: propKeys[p.i] })}
                  className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded hover:bg-[var(--surface2)] transition-colors text-left"
                >
                  <span className="text-[12px] text-[var(--text)] truncate">
                    {labelFor(propKeys[p.i])} × {labelFor(propKeys[p.j])}
                    {p.bothObj && (
                      <span className="ml-1.5 px-1 py-0.5 rounded text-[9px] bg-yellow/15 text-[var(--yellow)]">
                        Objective
                      </span>
                    )}
                  </span>
                  <span
                    className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded shrink-0"
                    style={{ background: correlationRgba(p.r, 0.25), color: p.r < -0.3 ? '#5CB8AE' : 'var(--text2)' }}
                  >
                    {p.r.toFixed(3)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg px-4 py-3 text-[11px] text-[var(--text2)] flex flex-wrap gap-x-6 gap-y-1">
        <span><strong className="text-[var(--red)]">{metricSymbol} ≥ 0.65 (coral)</strong> redundant objectives</span>
        <span><strong className="text-[var(--selection)]">{metricSymbol} ≤ −0.45 (teal)</strong> genuine trade-off</span>
        <span><strong className="text-[var(--text)]">|{metricSymbol}| &lt; 0.3 (neutral)</strong> independent signals</span>
      </div>
    </div>
  );
}

export default React.memo(CorrelationView);
