import React, { useMemo, useState } from 'react';
import type { Molecule, ParetoObjective } from '../../utils/types';
import type { FDADrug } from '../../utils/fda_reference';
import { PROP_TO_FDA } from '../../utils/fda_reference';
import { labelFor } from '../../utils/propertyLabels';
import {
  DRUG_THRESHOLDS,
  buildAdaptiveBins,
  describeSeries,
  formatStatValue,
  getMolNumericValue,
  percentileSorted,
  resolveDirection,
  type HistogramEntry,
} from '../../utils/seriesStats';

const CORE_PROPS = ['MW', 'LogP', 'LogD74', 'LogS', 'TPSA', 'QED', 'HBD', 'HBA', 'RotBonds', 'FrCSP3'] as const;

type ScopeMode = 'core' | 'custom' | 'all';

const ACTIVE_PILL_CLASS =
  'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]';

interface DistributionCardProps {
  propKey: string;
  entries: HistogramEntry[];
  showFront: boolean;
  showKde: boolean;
  paretoObjectives: ParetoObjective[];
  selectedMolIdx: number | null;
  setSelectedMolIdx?: (idx: number | null) => void;
  fdaBand: { q1: number; median: number; q3: number } | null;
}

const DistributionCard = React.memo(function DistributionCard({
  propKey,
  entries,
  showFront,
  showKde,
  paretoObjectives,
  selectedMolIdx,
  setSelectedMolIdx,
  fdaBand,
}: DistributionCardProps) {
  const [hoveredBinIdx, setHoveredBinIdx] = useState<number | null>(null);

  const values = useMemo(() => entries.map((e) => e.value), [entries]);
  const stats = useMemo(() => describeSeries(values), [values]);
  const frontValues = useMemo(() => entries.filter((e) => e.isPareto).map((e) => e.value), [entries]);
  const frontStats = useMemo(() => describeSeries(frontValues), [frontValues]);
  const hist = useMemo(() => buildAdaptiveBins(entries), [entries]);

  const selectedEntry =
    selectedMolIdx !== null ? entries.find((e) => e.molIdx === selectedMolIdx) ?? null : null;

  const threshold = DRUG_THRESHOLDS[propKey] ?? null;
  const passInfo = useMemo(() => {
    if (!threshold || values.length === 0) return null;
    const passCount = values.filter((v) =>
      threshold.op === '<=' ? v <= threshold.value : v >= threshold.value,
    ).length;
    return { pct: Math.round((passCount / values.length) * 100), label: threshold.label };
  }, [threshold, values]);

  if (!stats) return null;

  const isSingle = stats.n < 2;
  const isObjective = paretoObjectives.some((o) => o.key === propKey);

  if (isSingle) {
    const entry = entries[0];
    const singleVal = entry.value;
    const minAnchor = Math.min(
      singleVal,
      threshold?.value ?? singleVal,
      fdaBand?.q1 ?? singleVal,
    );
    const maxAnchor = Math.max(
      singleVal,
      threshold?.value ?? singleVal,
      fdaBand?.q3 ?? singleVal,
    );
    const rawSpan = maxAnchor - minAnchor;
    const pad = rawSpan > 0 ? rawSpan * 0.25 : Math.max(Math.abs(singleVal) * 0.2, 1);
    const lo = minAnchor - pad;
    const hi = maxAnchor + pad;
    const W = 260;
    const H = 56;
    const padL = 10;
    const padR = 10;
    const toX = (v: number) => padL + ((v - lo) / (hi - lo || 1)) * (W - padL - padR);
    const vx = toX(singleVal);
    const tx = threshold ? toX(threshold.value) : null;
    const isSel = selectedMolIdx === entry.molIdx;
    const dotColor = isSel ? '#5CB8AE' : entry.isPareto && showFront ? '#4ADE80' : '#9DB8A5';

    return (
      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-3.5 flex flex-col justify-between gap-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[13px] font-medium text-[var(--text-heading)] truncate">{labelFor(propKey)}</span>
            {isObjective && (
              <span className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-accent/20 text-[var(--accent-fg)] shrink-0">
                Obj
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0 text-[10px] font-mono tabular-nums">
            {passInfo && (
              <span className={passInfo.pct >= 75 ? 'text-[var(--status-pass)]' : 'text-[var(--status-warn)]'}>
                {passInfo.label}
              </span>
            )}
            <span className="text-[var(--text2)]">n=1</span>
          </div>
        </div>

        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[20px] font-mono font-semibold tabular-nums text-[var(--text-heading)]">
            {formatStatValue(singleVal)}
          </span>
          <span className="text-[10px] text-[var(--text2)] truncate">{entry.name.replace(/_/g, ' ')}</span>
        </div>

        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[56px] overflow-visible select-none">
          {fdaBand && (() => {
            const x1 = toX(fdaBand.q1);
            const x2 = toX(fdaBand.q3);
            const xm = toX(fdaBand.median);
            return (
              <g>
                <rect x={x1} y={10} width={Math.max(x2 - x1, 2)} height={6} rx={3} fill="rgba(156,152,147,0.28)" />
                <line x1={xm} y1={8} x2={xm} y2={18} stroke="rgba(232,230,227,0.6)" strokeWidth={1.2} />
              </g>
            );
          })()}
          <line x1={padL} y1={34} x2={W - padR} y2={34} stroke="rgba(255,255,255,0.12)" strokeWidth={1.5} strokeLinecap="round" />
          {tx !== null && (
            <line
              x1={tx}
              y1={22}
              x2={tx}
              y2={46}
              stroke="rgba(229,185,111,0.65)"
              strokeWidth={1.2}
              strokeDasharray="3 3"
            />
          )}
          <line x1={vx} y1={24} x2={vx} y2={44} stroke={dotColor} strokeWidth={1.5} opacity={0.75} />
          <circle
            cx={vx}
            cy={34}
            r={4.5}
            fill={dotColor}
            stroke="#141312"
            strokeWidth={1.2}
            className="cursor-pointer"
            onClick={() => setSelectedMolIdx?.(isSel ? null : entry.molIdx)}
          />
          <text x={padL} y={53} fontSize={8.5} fill="#9C9893" fontFamily="'Geist Mono', monospace">
            {formatStatValue(lo)}
          </text>
          <text x={W - padR} y={53} textAnchor="end" fontSize={8.5} fill="#9C9893" fontFamily="'Geist Mono', monospace">
            {formatStatValue(hi)}
          </text>
        </svg>
      </div>
    );
  }

  if (hist.bins.length === 0) return null;

  const W = 260;
  const H = 96;
  const padL = 6;
  const padR = 6;
  const padT = fdaBand ? 15 : 8;
  const padB = 4;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const domainMin = hist.discrete ? hist.min - 0.5 : hist.min;
  const domainMax = hist.discrete ? hist.max + 0.5 : hist.max;
  const span = domainMax - domainMin || 1;
  const toX = (v: number) => padL + ((v - domainMin) / span) * plotW;

  const binCount = hist.bins.length;
  const slotW = plotW / binCount;
  const barGap = Math.min(2, slotW * 0.14);
  const barW = Math.max(2, slotW - barGap);

  const kdePath =
    showKde && hist.kde.length > 1
      ? hist.kde
          .map((pt, idx) => {
            const x = toX(pt.x);
            const y = padT + plotH - pt.y * plotH * 0.92;
            return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ')
      : null;

  const threshX =
    threshold && threshold.value >= domainMin && threshold.value <= domainMax
      ? toX(threshold.value)
      : null;
  const selX = selectedEntry ? toX(selectedEntry.value) : null;

  const hoveredBin = hoveredBinIdx !== null ? hist.bins[hoveredBinIdx] ?? null : null;
  const frontDelta = frontStats ? frontStats.median - stats.median : null;
  const direction = resolveDirection(propKey, paretoObjectives);
  const deltaFavorable =
    frontDelta !== null && Math.abs(frontDelta) > 1e-6
      ? direction === 'min'
        ? frontDelta < 0
        : frontDelta > 0
      : null;

  return (
    <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-3.5 flex flex-col">
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[13px] font-medium text-[var(--text-heading)] truncate">{labelFor(propKey)}</span>
          {isObjective && (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-accent/20 text-[var(--accent-fg)] shrink-0">
              Obj
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0 text-[10px] font-mono tabular-nums">
          {passInfo && (
            <span
              className={passInfo.pct >= 75 ? 'text-[var(--status-pass)]' : 'text-[var(--status-warn)]'}
              title={`Compounds meeting ${passInfo.label}`}
            >
              {passInfo.pct}% {passInfo.label}
            </span>
          )}
          <span className="text-[var(--text2)]">n={stats.n}</span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-[96px] overflow-visible select-none"
        onMouseLeave={() => setHoveredBinIdx(null)}
      >
        {fdaBand && (() => {
          const x1 = Math.max(padL, Math.min(padL + plotW, toX(fdaBand.q1)));
          const x2 = Math.max(padL, Math.min(padL + plotW, toX(fdaBand.q3)));
          const xm = Math.max(padL, Math.min(padL + plotW, toX(fdaBand.median)));
          if (x2 <= x1 + 1) return null;
          return (
            <g>
              <rect x={x1} y={3} width={x2 - x1} height={5} rx={2} fill="rgba(156,152,147,0.28)" />
              <line x1={xm} y1={1.5} x2={xm} y2={9.5} stroke="rgba(232,230,227,0.6)" strokeWidth={1.2} />
            </g>
          );
        })()}

        <line
          x1={padL}
          y1={padT + plotH}
          x2={padL + plotW}
          y2={padT + plotH}
          stroke="rgba(255,255,255,0.10)"
          strokeWidth={1}
        />

        {hist.bins.map((bin, i) => {
          const x = padL + i * slotW + barGap / 2;
          const totalH = (bin.count / hist.maxCount) * plotH;
          const frontH = showFront ? (bin.paretoCount / hist.maxCount) * plotH : 0;
          const isHovered = hoveredBinIdx === i;
          return (
            <g
              key={i}
              className={bin.count > 0 ? 'cursor-pointer' : undefined}
              onMouseEnter={() => setHoveredBinIdx(i)}
              onClick={() => {
                if (bin.molIndices.length === 0) return;
                const alreadySelected = selectedMolIdx !== null && bin.molIndices.includes(selectedMolIdx);
                setSelectedMolIdx?.(alreadySelected ? null : bin.molIndices[0]);
              }}
            >
              <rect x={x} y={padT} width={barW} height={plotH} fill="transparent" />
              {bin.count > 0 && (
                <rect
                  x={x}
                  y={padT + plotH - totalH}
                  width={barW}
                  height={Math.max(totalH, 2)}
                  rx={1.5}
                  fill={isHovered ? 'rgba(157, 184, 165, 0.72)' : 'rgba(121, 143, 129, 0.36)'}
                />
              )}
              {showFront && bin.paretoCount > 0 && (
                <rect
                  x={x}
                  y={padT + plotH - frontH}
                  width={barW}
                  height={Math.max(frontH, 2)}
                  rx={1.5}
                  fill={isHovered ? '#4ADE80' : 'rgba(74, 222, 128, 0.78)'}
                />
              )}
            </g>
          );
        })}

        {kdePath && (
          <path
            d={kdePath}
            fill="none"
            stroke="#9DB8A5"
            strokeWidth={1.5}
            strokeLinejoin="round"
            pointerEvents="none"
            opacity={0.9}
          />
        )}

        {threshX !== null && (
          <line
            x1={threshX}
            y1={padT}
            x2={threshX}
            y2={padT + plotH}
            stroke="rgba(229,185,111,0.65)"
            strokeWidth={1}
            strokeDasharray="3 3"
            pointerEvents="none"
          />
        )}

        {selX !== null && (
          <g pointerEvents="none">
            <line
              x1={selX}
              y1={padT}
              x2={selX}
              y2={padT + plotH}
              stroke="#5CB8AE"
              strokeWidth={1.5}
              strokeDasharray="2 2"
            />
            <polygon
              points={`${selX},${padT - 1} ${selX - 3.5},${padT - 6} ${selX + 3.5},${padT - 6}`}
              fill="#5CB8AE"
            />
          </g>
        )}
      </svg>

      <div className="h-[16px] flex items-center justify-between text-[10px] font-mono tabular-nums text-text2/80 mb-2.5">
        {hoveredBin ? (
          <span className="truncate text-[var(--text)]">
            {hist.discrete
              ? `${hoveredBin.x0}`
              : `${formatStatValue(hoveredBin.x0)}–${formatStatValue(hoveredBin.x1)}`}
            : {hoveredBin.count} mol{hoveredBin.count === 1 ? '' : 's'}
            {showFront && hoveredBin.paretoCount > 0 ? ` (${hoveredBin.paretoCount} F1)` : ''}
            {hoveredBin.names.length > 0
              ? ` · ${hoveredBin.names.slice(0, 2).map((n) => n.replace(/_/g, ' ')).join(', ')}${hoveredBin.names.length > 2 ? '…' : ''}`
              : ''}
          </span>
        ) : (
          <>
            <span>{formatStatValue(hist.min)}</span>
            {selectedEntry && (
              <span className="text-[var(--selection)] truncate mx-2">
                {selectedEntry.name.replace(/_/g, ' ')}: {formatStatValue(selectedEntry.value)}
              </span>
            )}
            <span>{formatStatValue(hist.max)}</span>
          </>
        )}
      </div>

      <div className="grid grid-cols-[0.8fr_0.75fr_1.55fr_0.85fr] gap-2 pt-2 border-t border-[var(--border-5)] text-[10px] font-mono tabular-nums">
        <div>
          <div className="text-text2/70 font-sans">Med</div>
          <div className="text-[var(--text-heading)] font-medium">{formatStatValue(stats.median)}</div>
        </div>
        <div>
          <div className="text-text2/70 font-sans">IQR</div>
          <div className="text-[var(--text)]">{formatStatValue(stats.iqr)}</div>
        </div>
        <div className="min-w-0">
          <div className="text-text2/70 font-sans">Mean ± SD</div>
          <div
            className="text-[var(--text)] truncate"
            title={`${formatStatValue(stats.mean)} ± ${formatStatValue(stats.std)}`}
          >
            {formatStatValue(stats.mean)} ± {formatStatValue(stats.std)}
          </div>
        </div>
        <div className="text-right">
          <div className="text-text2/70 font-sans">F1 Δ</div>
          <div
            className={
              deltaFavorable === true
                ? 'text-[var(--status-pass)]'
                : deltaFavorable === false
                  ? 'text-[var(--status-warn)]'
                  : 'text-[var(--text2)]'
            }
          >
            {frontDelta !== null
              ? `${frontDelta >= 0 ? '+' : ''}${formatStatValue(frontDelta)}`
              : '—'}
          </div>
        </div>
      </div>
    </div>
  );
});

interface HistogramViewProps {
  molecules: Molecule[];
  customPropNames?: string[];
  paretoObjectives?: ParetoObjective[];
  selectedMolIdx?: number | null;
  setSelectedMolIdx?: (idx: number | null) => void;
  fdaData?: FDADrug[] | null;
}

const HistogramView = React.memo(function HistogramView({
  molecules,
  customPropNames = [],
  paretoObjectives = [],
  selectedMolIdx = null,
  setSelectedMolIdx,
  fdaData = null,
}: HistogramViewProps) {
  const [scope, setScope] = useState<ScopeMode>('core');
  const [showFront, setShowFront] = useState(true);
  const [showKde, setShowKde] = useState(true);

  const visibleKeys = useMemo(() => {
    const core = [...CORE_PROPS] as string[];
    const objKeys = paretoObjectives.map((o) => o.key);
    if (scope === 'core') return core;
    if (scope === 'custom') return Array.from(new Set([...objKeys, ...customPropNames]));
    return Array.from(new Set([...core, ...objKeys, ...customPropNames]));
  }, [scope, customPropNames, paretoObjectives]);

  const fdaBands = useMemo(() => {
    const out = new Map<string, { q1: number; median: number; q3: number }>();
    if (!fdaData || fdaData.length === 0) return out;
    for (const key of CORE_PROPS) {
      const fdaKey = PROP_TO_FDA[key];
      if (!fdaKey) continue;
      const vals = fdaData
        .map((d) => d[fdaKey])
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
        .sort((a, b) => a - b);
      if (vals.length === 0) continue;
      out.set(key, {
        q1: percentileSorted(vals, 25),
        median: percentileSorted(vals, 50),
        q3: percentileSorted(vals, 75),
      });
    }
    return out;
  }, [fdaData]);

  const propData = useMemo(() => {
    return visibleKeys
      .map((key) => {
        const entries: HistogramEntry[] = [];
        molecules.forEach((m, molIdx) => {
          const val = getMolNumericValue(m, key);
          if (val === null) return;
          entries.push({ value: val, isPareto: m.paretoRank === 1, molIdx, name: m.name });
        });
        return { key, entries };
      })
      .filter((d) => d.entries.length > 0);
  }, [molecules, visibleKeys]);

  const hasCustom = customPropNames.length > 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text2)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-accent2/45" />
            All
          </span>
          {showFront && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-status-pass/80" />
              Front 1
            </span>
          )}
          {showKde && molecules.length >= 2 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-[2px] rounded bg-accent-fg" />
              KDE
            </span>
          )}
          {fdaData && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-1.5 rounded-sm bg-text2/40" />
              FDA IQR
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasCustom && (
            <div className="inline-flex items-center gap-0.5 bg-[var(--bg)] border border-[var(--border-10)] rounded-md p-0.5 text-[11px]">
              {([
                { id: 'core', label: `Core (${CORE_PROPS.length})` },
                { id: 'custom', label: 'Obj & Custom' },
                { id: 'all', label: 'All' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setScope(opt.id)}
                  className={`h-7 px-2.5 rounded-md font-medium transition-all whitespace-nowrap tabular-nums ${
                    scope === opt.id
                      ? ACTIVE_PILL_CLASS
                      : 'text-[var(--text2)] hover:text-[var(--text)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowFront((v) => !v)}
            className={`h-7 px-2.5 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap ${
              showFront
                ? 'border-status-pass/40 bg-status-pass/10 text-[var(--status-pass)]'
                : 'border-[var(--border-10)] bg-[var(--bg)] text-[var(--text2)] hover:text-[var(--text)]'
            }`}
          >
            Front 1
          </button>
          <button
            type="button"
            onClick={() => setShowKde((v) => !v)}
            className={`h-7 px-2.5 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap ${
              showKde
                ? 'border-accent/60 bg-accent/15 text-[var(--accent-fg)]'
                : 'border-[var(--border-10)] bg-[var(--bg)] text-[var(--text2)] hover:text-[var(--text)]'
            }`}
          >
            KDE
          </button>
        </div>
      </div>

      {propData.length === 0 ? (
        <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-8 text-center text-[12px] text-[var(--text2)]">
          No numeric properties available in this scope.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {propData.map((d) => (
            <DistributionCard
              key={d.key}
              propKey={d.key}
              entries={d.entries}
              showFront={showFront}
              showKde={showKde}
              paretoObjectives={paretoObjectives}
              selectedMolIdx={selectedMolIdx}
              setSelectedMolIdx={setSelectedMolIdx}
              fdaBand={fdaBands.get(d.key) ?? null}
            />
          ))}
        </div>
      )}
    </div>
  );
});

export default HistogramView;
