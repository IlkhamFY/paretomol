import React, { useMemo, useState } from 'react';
import type { Molecule, ParetoObjective } from '../../utils/types';
import { labelFor } from '../../utils/propertyLabels';
import {
  describeSeries,
  formatPValue,
  formatStatValue,
  getMolNumericValue,
  mannWhitneyU,
  resolveDirection,
  type DescriptiveStats,
  type MannWhitneyResult,
} from '../../utils/seriesStats';

interface BoxPlotViewProps {
  molecules: Molecule[];
  customPropNames?: string[];
  paretoObjectives?: ParetoObjective[];
  selectedMolIdx?: number | null;
  setSelectedMolIdx?: (idx: number | null) => void;
}

interface StripPoint {
  value: number;
  molIdx: number;
  name: string;
  isPareto: boolean;
}

interface RowData {
  key: string;
  baseStats: DescriptiveStats | null;
  frontStats: DescriptiveStats | null;
  basePoints: StripPoint[];
  frontPoints: StripPoint[];
  globalMin: number;
  globalMax: number;
  delta: number | null;
  favorable: boolean | null;
  mwu: MannWhitneyResult | null;
  isObjective: boolean;
}

const CORE_PROPS = ['MW', 'LogP', 'LogD74', 'LogS', 'TPSA', 'QED', 'HBD', 'HBA', 'RotBonds', 'FrCSP3'] as const;

type CompareMode = 'front_vs_rest' | 'front_vs_all' | 'all_only';
type SortMode = 'default' | 'delta' | 'pvalue';

const ACTIVE_PILL_CLASS =
  'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]';

function jitterOffset(molIdx: number, spread: number): number {
  const hash = ((molIdx * 37) % 11) - 5;
  return (hash / 5) * spread;
}

function SvgBoxLane({
  stats,
  points,
  yCenter,
  laneH,
  toX,
  color,
  selectedMolIdx,
  onHoverPoint,
  onSelectMol,
}: {
  stats: DescriptiveStats;
  points: StripPoint[];
  yCenter: number;
  laneH: number;
  toX: (v: number) => number;
  color: string;
  selectedMolIdx: number | null;
  onHoverPoint: (pt: { name: string; value: number; isPareto: boolean; key?: string } | null) => void;
  onSelectMol?: (idx: number | null) => void;
}) {
  const q1x = toX(stats.q1);
  const q3x = toX(stats.q3);
  const medX = toX(stats.median);
  const meanX = toX(stats.mean);
  const lowX = toX(stats.wLow);
  const highX = toX(stats.wHigh);
  const half = laneH / 2;

  return (
    <g>
      <line x1={lowX} y1={yCenter} x2={highX} y2={yCenter} stroke={color} strokeWidth={1.1} opacity={0.55} />
      <line x1={lowX} y1={yCenter - half * 0.55} x2={lowX} y2={yCenter + half * 0.55} stroke={color} strokeWidth={1.2} opacity={0.75} />
      <line x1={highX} y1={yCenter - half * 0.55} x2={highX} y2={yCenter + half * 0.55} stroke={color} strokeWidth={1.2} opacity={0.75} />
      <rect
        x={q1x}
        y={yCenter - half + 1}
        width={Math.max(q3x - q1x, 1.5)}
        height={Math.max(laneH - 2, 2)}
        rx={2}
        fill={color}
        fillOpacity={0.22}
        stroke={color}
        strokeWidth={1.2}
      />
      <line x1={medX} y1={yCenter - half} x2={medX} y2={yCenter + half} stroke={color} strokeWidth={2.2} />
      <polygon
        points={`${meanX},${yCenter - 3} ${meanX + 3},${yCenter} ${meanX},${yCenter + 3} ${meanX - 3},${yCenter}`}
        fill={color}
        opacity={0.95}
      />
      {points.map((pt) => {
        const cx = toX(pt.value);
        const cy = yCenter + jitterOffset(pt.molIdx, half * 0.65);
        const isSel = selectedMolIdx === pt.molIdx;
        return (
          <g
            key={pt.molIdx}
            className="cursor-pointer"
            onMouseEnter={() => onHoverPoint({ name: pt.name, value: pt.value, isPareto: pt.isPareto })}
            onClick={() => onSelectMol?.(isSel ? null : pt.molIdx)}
          >
            <circle cx={cx} cy={cy} r={7} fill="transparent" />
            {isSel && <circle cx={cx} cy={cy} r={5.4} fill="none" stroke="#5CB8AE" strokeWidth={1.5} />}
            <circle
              cx={cx}
              cy={cy}
              r={isSel ? 3.2 : 2.3}
              fill={isSel ? '#5CB8AE' : color}
              fillOpacity={isSel ? 1 : 0.72}
            />
          </g>
        );
      })}
    </g>
  );
}

function BoxPlotView({
  molecules,
  customPropNames = [],
  paretoObjectives = [],
  selectedMolIdx = null,
  setSelectedMolIdx,
}: BoxPlotViewProps) {
  const [mode, setMode] = useState<CompareMode>('front_vs_rest');
  const [sortBy, setSortBy] = useState<SortMode>('default');
  const [hovered, setHovered] = useState<{ prop: string; name: string; value: number; isPareto: boolean } | null>(null);

  const allKeys = useMemo(
    () => Array.from(new Set([...CORE_PROPS, ...customPropNames])),
    [customPropNames],
  );

  const rows = useMemo<RowData[]>(() => {
    const computed = allKeys
      .map<RowData | null>((key) => {
        const allPts: StripPoint[] = [];
        const frontPts: StripPoint[] = [];
        const restPts: StripPoint[] = [];
        molecules.forEach((m, molIdx) => {
          const val = getMolNumericValue(m, key);
          if (val === null) return;
          const isPareto = m.paretoRank === 1;
          const pt = { value: val, molIdx, name: m.name, isPareto };
          allPts.push(pt);
          if (isPareto) frontPts.push(pt);
          else restPts.push(pt);
        });
        if (allPts.length === 0) return null;

        const basePts = mode === 'front_vs_rest' ? restPts : allPts;
        const baseStats = describeSeries(basePts.map((p) => p.value));
        const frontStats = describeSeries(frontPts.map((p) => p.value));
        const allVals = allPts.map((p) => p.value);
        const globalMin = Math.min(...allVals);
        const globalMax = Math.max(...allVals);

        const delta = baseStats && frontStats ? frontStats.median - baseStats.median : null;
        const dir = resolveDirection(key, paretoObjectives);
        const favorable =
          delta !== null && Math.abs(delta) > 1e-6
            ? dir === 'min'
              ? delta < 0
              : delta > 0
            : null;

        const mwu =
          frontPts.length >= 2 && restPts.length >= 2
            ? mannWhitneyU(frontPts.map((p) => p.value), restPts.map((p) => p.value))
            : null;

        return {
          key,
          baseStats,
          frontStats,
          basePoints: basePts,
          frontPoints: frontPts,
          globalMin,
          globalMax,
          delta,
          favorable,
          mwu,
          isObjective: paretoObjectives.some((o) => o.key === key),
        };
      })
      .filter((r): r is RowData => r !== null);

    if (sortBy === 'delta') {
      return [...computed].sort((a, b) => Math.abs(b.mwu?.cliffsDelta ?? 0) - Math.abs(a.mwu?.cliffsDelta ?? 0));
    }
    if (sortBy === 'pvalue') {
      return [...computed].sort((a, b) => (a.mwu?.pValue ?? 2) - (b.mwu?.pValue ?? 2));
    }
    return computed;
  }, [allKeys, molecules, mode, paretoObjectives, sortBy]);

  const frontCount = useMemo(() => molecules.filter((m) => m.paretoRank === 1).length, [molecules]);
  const restCount = molecules.length - frontCount;

  if (molecules.length < 2) {
    return (
      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-12 text-center">
        <p className="text-[var(--text2)] text-[13px]">
          Load at least 2 molecules to compare distributions and Pareto Front 1 separation.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-medium text-[var(--text-heading)]">Pareto Front 1 Separation</h3>
          <p className="text-[11px] text-[var(--text2)] mt-0.5">
            Box = Q1–Q3 · Line = median · Diamond = mean · Effect size = Cliff&apos;s δ · Test = Mann–Whitney U
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-0.5 bg-[var(--bg)] rounded-md border border-[var(--border-10)] p-0.5 text-[11px]">
            {([
              { id: 'front_vs_rest', label: 'F1 vs Rest' },
              { id: 'front_vs_all', label: 'F1 vs All' },
              { id: 'all_only', label: 'All only' },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`h-7 px-2.5 rounded-md font-medium transition-all whitespace-nowrap ${
                  mode === opt.id ? ACTIVE_PILL_CLASS : 'text-[var(--text2)] hover:text-[var(--text)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="inline-flex items-center gap-0.5 bg-[var(--bg)] rounded-md border border-[var(--border-10)] p-0.5 text-[11px]">
            {([
              { id: 'default', label: 'Default' },
              { id: 'delta', label: 'Sort |δ|' },
              { id: 'pvalue', label: 'Sort p' },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSortBy(opt.id)}
                className={`h-7 px-2.5 rounded-md font-medium transition-all whitespace-nowrap ${
                  sortBy === opt.id ? ACTIVE_PILL_CLASS : 'text-[var(--text2)] hover:text-[var(--text)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-[var(--text2)] min-h-[20px]">
        <div className="flex flex-wrap items-center gap-4 tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-2 rounded-sm bg-accent2/75" />
            {mode === 'front_vs_rest' ? `Rest (${restCount})` : `All (${molecules.length})`}
          </span>
          {mode !== 'all_only' && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-2 rounded-sm bg-status-pass/85" />
              Front 1 ({frontCount})
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full border border-selection" />
            Selected
          </span>
        </div>
        {hovered && (
          <div className="font-mono tabular-nums text-[11px] text-[var(--text-heading)]">
            {hovered.name.replace(/_/g, ' ')} · {labelFor(hovered.prop)} = {formatStatValue(hovered.value)}
            {hovered.isPareto ? ' · Front 1' : ''}
          </div>
        )}
      </div>

      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg overflow-hidden">
        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full min-w-[540px]">
            <thead>
              <tr className="border-b border-[var(--border-10)] bg-surface2/40 text-[10px] uppercase tracking-[0.05em] text-[var(--text2)]">
                <th className="py-2 pl-3 pr-1.5 text-left font-medium w-[92px]">Property</th>
                <th className="py-2 px-1.5 text-left font-medium min-w-[180px]">Distribution (min → max)</th>
                <th className="py-2 px-1.5 text-right font-medium w-[54px]">{mode === 'front_vs_rest' ? 'Rest' : 'All'}</th>
                {mode !== 'all_only' && (
                  <>
                    <th className="py-2 px-1.5 text-right font-medium w-[54px]">F1</th>
                    <th className="py-2 px-1.5 text-right font-medium w-[54px]">Δ</th>
                    <th className="py-2 px-1.5 text-right font-medium w-[48px] normal-case" title="Cliff's delta effect size">δ</th>
                    <th className="py-2 pl-1.5 pr-3 text-right font-medium w-[80px] normal-case" title="Mann–Whitney U two-sided p-value">p (MWU)</th>
                  </>
                )}
                {mode === 'all_only' && (
                  <>
                    <th className="py-2 px-2 text-right font-medium w-[66px]">IQR</th>
                    <th className="py-2 pl-2 pr-4 text-right font-medium w-[86px]">Range</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const span = row.globalMax - row.globalMin || 1;
                const W = 280;
                const H = mode === 'all_only' ? 28 : 44;
                const padX = 8;
                const toX = (v: number) => padX + ((v - row.globalMin) / span) * (W - padX * 2);

                return (
                  <tr
                    key={row.key}
                    className="border-b border-[var(--border-5)] last:border-b-0 hover:bg-surface2/25 transition-colors"
                    onMouseLeave={() => setHovered(null)}
                  >
                    <td className="py-2 pl-3 pr-1.5 text-[12px] font-medium text-[var(--text-heading)] whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate max-w-[78px]" title={labelFor(row.key)}>
                          {labelFor(row.key)}
                        </span>
                        {row.isObjective && (
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-[var(--status-pass)] shrink-0"
                            title="Active Pareto objective"
                          />
                        )}
                      </div>
                    </td>
                    <td className="py-1.5 px-1.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono tabular-nums text-[9px] text-[var(--text2)] w-9 text-right shrink-0">
                          {formatStatValue(row.globalMin)}
                        </span>
                        <svg viewBox={`0 0 ${W} ${H}`} className="w-full block overflow-visible" style={{ height: H }}>
                          {row.baseStats && (
                            <SvgBoxLane
                              stats={row.baseStats}
                              points={row.basePoints}
                              yCenter={mode === 'all_only' ? H / 2 : 12}
                              laneH={mode === 'all_only' ? 16 : 15}
                              toX={toX}
                              color="#798F81"
                              selectedMolIdx={selectedMolIdx}
                              onHoverPoint={(pt) => setHovered(pt ? { ...pt, prop: row.key } : null)}
                              onSelectMol={(idx) => setSelectedMolIdx?.(idx)}
                            />
                          )}
                          {mode !== 'all_only' && row.frontStats && (
                            <SvgBoxLane
                              stats={row.frontStats}
                              points={row.frontPoints}
                              yCenter={32}
                              laneH={15}
                              toX={toX}
                              color="#4ADE80"
                              selectedMolIdx={selectedMolIdx}
                              onHoverPoint={(pt) => setHovered(pt ? { ...pt, prop: row.key } : null)}
                              onSelectMol={(idx) => setSelectedMolIdx?.(idx)}
                            />
                          )}
                        </svg>
                        <span className="font-mono tabular-nums text-[9px] text-[var(--text2)] w-9 shrink-0">
                          {formatStatValue(row.globalMax)}
                        </span>
                      </div>
                    </td>
                    <td className="py-2 px-1.5 text-right font-mono tabular-nums text-[11px] text-[var(--text2)]">
                      {row.baseStats ? formatStatValue(row.baseStats.median) : '—'}
                    </td>
                    {mode !== 'all_only' && (
                      <>
                        <td className="py-2 px-1.5 text-right font-mono tabular-nums text-[11px] text-[var(--status-pass)]">
                          {row.frontStats ? formatStatValue(row.frontStats.median) : '—'}
                        </td>
                        <td
                          className={`py-2 px-1.5 text-right font-mono tabular-nums text-[11px] ${
                            row.favorable === true
                              ? 'text-[var(--status-pass)]'
                              : row.favorable === false
                                ? 'text-[var(--status-warn)]'
                                : 'text-[var(--text2)]'
                          }`}
                        >
                          {row.delta !== null
                            ? `${row.delta >= 0 ? '+' : ''}${formatStatValue(row.delta)}`
                            : '—'}
                        </td>
                        <td className="py-2 px-1.5 text-right font-mono tabular-nums text-[11px] text-[var(--text)]">
                          {row.mwu ? `${row.mwu.cliffsDelta >= 0 ? '+' : ''}${row.mwu.cliffsDelta.toFixed(2)}` : '—'}
                        </td>
                        <td className="py-2 pl-1.5 pr-3 text-right font-mono tabular-nums text-[11px] whitespace-nowrap">
                          {row.mwu ? (
                            <span className="inline-flex items-center gap-1 justify-end">
                              <span className={row.mwu.sig !== 'ns' ? 'text-[var(--text-heading)]' : 'text-[var(--text2)]'}>
                                {formatPValue(row.mwu.pValue)}
                              </span>
                              <span
                                className={`text-[10px] px-1 rounded ${
                                  row.mwu.sig !== 'ns'
                                    ? 'bg-yellow/15 text-[var(--yellow)]'
                                    : 'text-text2/60'
                                }`}
                              >
                                {row.mwu.sig}
                              </span>
                            </span>
                          ) : (
                            <span className="text-text2/60">—</span>
                          )}
                        </td>
                      </>
                    )}
                    {mode === 'all_only' && (
                      <>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-[11px] text-[var(--text2)]">
                          {row.baseStats ? formatStatValue(row.baseStats.iqr) : '—'}
                        </td>
                        <td className="py-2 pl-2 pr-4 text-right font-mono tabular-nums text-[11px] text-[var(--text2)] whitespace-nowrap">
                          {formatStatValue(row.globalMin)}–{formatStatValue(row.globalMax)}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export default React.memo(BoxPlotView);
