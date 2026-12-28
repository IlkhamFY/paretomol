import { useMemo, useCallback, useRef } from 'react';
import type { Molecule, ParetoObjective } from '../utils/types';
import { getMolValue } from '../utils/propertyFilters';
import { labelFor } from '../utils/propertyLabels';

interface PropertyFiltersProps {
  molecules: Molecule[];
  paretoObjectives: ParetoObjective[];
  propertyFilters: Record<string, { min: number; max: number }>;
  onFiltersChange: (filters: Record<string, { min: number; max: number }>) => void;
  /** When true, render only the filter content (the host provides the disclosure header) */
  headerless?: boolean;
}

interface PropertyRange {
  key: string;
  dataMin: number;
  dataMax: number;
  currentMin: number;
  currentMax: number;
  histogram: number[]; // 20 buckets
}

function buildHistogram(values: number[], dataMin: number, dataMax: number, bins = 20): number[] {
  const counts = new Array<number>(bins).fill(0);
  const range = dataMax - dataMin;
  if (range === 0) { counts[Math.floor(bins / 2)] = values.length; return counts; }
  for (const v of values) {
    const bin = Math.min(bins - 1, Math.floor(((v - dataMin) / range) * bins));
    counts[bin]++;
  }
  return counts;
}

// ─── Dual-thumb Range Slider ──────────────────────────────────────────────────
function DualRangeSlider({
  dataMin,
  dataMax,
  currentMin,
  currentMax,
  onChange,
}: {
  dataMin: number;
  dataMax: number;
  currentMin: number;
  currentMax: number;
  onChange: (min: number, max: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);

  const toPercent = (v: number) =>
    dataMax === dataMin ? 0 : ((v - dataMin) / (dataMax - dataMin)) * 100;

  const fromPercent = useCallback(
    (pct: number) => {
      const clamped = Math.max(0, Math.min(100, pct));
      return dataMin + (clamped / 100) * (dataMax - dataMin);
    },
    [dataMin, dataMax]
  );

  // Track pointer drag on thumb (mouse + touch)
  const startDrag = useCallback(
    (which: 'min' | 'max') => (e: React.PointerEvent) => {
      e.preventDefault();
      const track = trackRef.current;
      if (!track) return;

      const move = (ev: PointerEvent) => {
        const rect = track.getBoundingClientRect();
        const pct = ((ev.clientX - rect.left) / rect.width) * 100;
        const val = fromPercent(pct);
        if (which === 'min') {
          onChange(Math.min(val, currentMax), currentMax);
        } else {
          onChange(currentMin, Math.max(val, currentMin));
        }
      };

      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };

      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    },
    [fromPercent, currentMin, currentMax, onChange]
  );

  const nudge = (which: 'min' | 'max', delta: number) => {
    const step = (dataMax - dataMin) / 40 || 0.1;
    if (which === 'min') onChange(Math.max(dataMin, Math.min(currentMin + delta * step, currentMax)), currentMax);
    else onChange(currentMin, Math.min(dataMax, Math.max(currentMax + delta * step, currentMin)));
  };

  const leftPct = toPercent(currentMin);
  const rightPct = toPercent(currentMax);

  return (
    <div ref={trackRef} className="relative h-4 flex items-center select-none" style={{ cursor: 'default' }}>
      {/* Track background */}
      <div className="absolute inset-x-0 h-[3px] bg-[var(--border-10)] rounded-full" />
      {/* Active range */}
      <div
        className="absolute h-[3px] bg-[var(--accent)] rounded-full"
        style={{ left: `${leftPct}%`, right: `${100 - rightPct}%` }}
      />
      {/* Min thumb */}
      <div
        role="slider"
        tabIndex={0}
        aria-label="Minimum value"
        aria-valuemin={dataMin}
        aria-valuemax={currentMax}
        aria-valuenow={currentMin}
        className="absolute w-3.5 h-3.5 rounded-full bg-[var(--accent)] border-2 border-[var(--bg)] shadow-sm cursor-ew-resize z-10 -translate-x-1/2 hover:scale-110 transition-transform"
        style={{ left: `${leftPct}%` }}
        onPointerDown={startDrag('min')}
        onKeyDown={(e) => { if (e.key === 'ArrowRight') nudge('min', 1); else if (e.key === 'ArrowLeft') nudge('min', -1); }}
      />
      {/* Max thumb */}
      <div
        role="slider"
        tabIndex={0}
        aria-label="Maximum value"
        aria-valuemin={currentMin}
        aria-valuemax={dataMax}
        aria-valuenow={currentMax}
        className="absolute w-3.5 h-3.5 rounded-full bg-[var(--accent)] border-2 border-[var(--bg)] shadow-sm cursor-ew-resize z-10 -translate-x-1/2 hover:scale-110 transition-transform"
        style={{ left: `${rightPct}%` }}
        onPointerDown={startDrag('max')}
        onKeyDown={(e) => { if (e.key === 'ArrowRight') nudge('max', 1); else if (e.key === 'ArrowLeft') nudge('max', -1); }}
      />
    </div>
  );
}

// ─── Mini Histogram ───────────────────────────────────────────────────────────
function MiniHistogram({
  bins,
  currentMin,
  currentMax,
  dataMin,
  dataMax,
}: {
  bins: number[];
  currentMin: number;
  currentMax: number;
  dataMin: number;
  dataMax: number;
}) {
  const maxCount = Math.max(...bins, 1);
  const range = dataMax - dataMin;

  return (
    <div className="flex items-end gap-px h-8">
      {bins.map((count, i) => {
        const binMin = dataMin + (i / bins.length) * range;
        const binMax = dataMin + ((i + 1) / bins.length) * range;
        const inRange = binMax >= currentMin && binMin <= currentMax;
        const height = Math.max(2, (count / maxCount) * 100);
        return (
          <div
            key={i}
            className={`flex-1 rounded-sm transition-colors ${
              inRange ? 'bg-[var(--accent)]/70' : 'bg-[var(--border-10)]'
            }`}
            style={{ height: `${height}%` }}
          />
        );
      })}
    </div>
  );
}

// ─── Single Property Filter Row ───────────────────────────────────────────────
function PropertyFilterRow({
  prop,
  onChange,
}: {
  prop: PropertyRange;
  onChange: (key: string, min: number, max: number) => void;
}) {
  const fmt = (v: number) => {
    if (Math.abs(v) >= 1000) return v.toFixed(0);
    if (Number.isInteger(v)) return v.toFixed(0);
    return v.toFixed(2);
  };

  const handleChange = useCallback(
    (min: number, max: number) => onChange(prop.key, min, max),
    [prop.key, onChange]
  );

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[var(--text)] font-medium truncate" title={prop.key}>{labelFor(prop.key)}</span>
        <span className="text-[var(--text2)] font-mono text-[10px]">
          {fmt(prop.currentMin)} to {fmt(prop.currentMax)}
        </span>
      </div>
      <MiniHistogram
        bins={prop.histogram}
        currentMin={prop.currentMin}
        currentMax={prop.currentMax}
        dataMin={prop.dataMin}
        dataMax={prop.dataMax}
      />
      <DualRangeSlider
        dataMin={prop.dataMin}
        dataMax={prop.dataMax}
        currentMin={prop.currentMin}
        currentMax={prop.currentMax}
        onChange={handleChange}
      />
    </div>
  );
}

// ─── Main PropertyFilters Component ──────────────────────────────────────────
export default function PropertyFilters({
  molecules,
  paretoObjectives,
  propertyFilters,
  onFiltersChange,
  headerless = false,
}: PropertyFiltersProps) {

  // Build per-property ranges from molecules + current filter state
  const propertyRanges = useMemo<PropertyRange[]>(() => {
    return paretoObjectives.map(({ key }) => {
      const values: number[] = [];
      for (const mol of molecules) {
        const v = getMolValue(mol, key);
        if (v !== undefined && isFinite(v)) values.push(v);
      }
      if (values.length === 0) return null;

      const dataMin = Math.min(...values);
      const dataMax = Math.max(...values);
      const existing = propertyFilters[key];
      const currentMin = existing?.min ?? dataMin;
      const currentMax = existing?.max ?? dataMax;

      return {
        key,
        dataMin,
        dataMax,
        currentMin: Math.max(dataMin, currentMin),
        currentMax: Math.min(dataMax, currentMax),
        histogram: buildHistogram(values, dataMin, dataMax),
      };
    }).filter((r): r is PropertyRange => r !== null);
  }, [molecules, paretoObjectives, propertyFilters]);

  const handleChange = useCallback(
    (key: string, min: number, max: number) => {
      onFiltersChange({ ...propertyFilters, [key]: { min, max } });
    },
    [propertyFilters, onFiltersChange]
  );

  const handleReset = useCallback(() => {
    onFiltersChange({});
  }, [onFiltersChange]);

  // Count active filters (ones not at their data extremes)
  const activeCount = useMemo(() => {
    return propertyRanges.filter(({ key, dataMin, dataMax, currentMin, currentMax }) => {
      const eps = (dataMax - dataMin) * 0.001;
      return (
        propertyFilters[key] !== undefined &&
        (currentMin > dataMin + eps || currentMax < dataMax - eps)
      );
    }).length;
  }, [propertyRanges, propertyFilters]);

  if (propertyRanges.length === 0) return null;

  const content = (
    <div className="p-3 mt-2 bg-[var(--bg)] border border-[var(--border-5)] rounded-md space-y-4">
      {propertyRanges.map((prop) => (
        <PropertyFilterRow key={prop.key} prop={prop} onChange={handleChange} />
      ))}
      <div className="flex items-center justify-between pt-1 border-t border-[var(--border-5)]">
        <span className="text-[10px] text-[var(--text2)]/60">
          {activeCount > 0
            ? `${activeCount} filter${activeCount > 1 ? 's' : ''} active`
            : 'No filters active'}
        </span>
        {activeCount > 0 && (
          <button
            onClick={handleReset}
            className="text-[10px] text-[var(--text2)] hover:text-[var(--red)] transition-colors px-2 py-0.5 rounded border border-[var(--border-5)] hover:border-[var(--red)]/50"
          >
            Reset all
          </button>
        )}
      </div>
    </div>
  );

  if (headerless) return content;

  return (
    <details className="mt-2 group">
      <summary className="text-[11px] uppercase tracking-[1.2px] text-[var(--text2)]/70 font-medium cursor-pointer select-none hover:text-[var(--text)] transition-colors list-none flex items-center justify-between">
        <span className="flex items-center gap-1.5">
          Range Filters
          {activeCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-[var(--accent)]/20 text-[var(--accent-fg)] border border-[var(--accent)]/30 text-[10px] normal-case tracking-normal">
              {activeCount} active
            </span>
          )}
        </span>
      </summary>
      {content}
    </details>
  );
}
