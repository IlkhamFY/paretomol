import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { Scatter } from 'react-chartjs-2';
import annotationPlugin, { type AnnotationOptions } from 'chartjs-plugin-annotation';
import zoomPlugin from 'chartjs-plugin-zoom';
import {
  Chart as ChartJS,
  LinearScale,
  PointElement,
  LineElement,
  LineController,
  Tooltip,
  Legend,
  ScatterController,
  Title,
  type ActiveElement,
  type ChartData,
  type ChartEvent,
  type Plugin,
} from 'chart.js';
import type { Molecule, ParetoObjective } from '../../utils/types';
import { DRUG_FILTERS } from '../../utils/types';
import { readFront } from '../../utils/paretoNarrative';
import { nearestBetterAnalog } from '../../utils/designHint';
import type { FDADrug } from '../../utils/fda_reference';
import { PROP_TO_FDA } from '../../utils/fda_reference';
import { getMolSvg } from '../../utils/chem';
import type { Constraints } from '../../utils/decisionModel';
import { computeProbabilisticFront, type UncertaintyAnalysis } from '../../utils/paretoUncertainty';
import { computeScatterAxisScale, formatScatterTick, isIntegerAxis } from '../../utils/scatterScale';
import ParetoDecisionPanel from '../ParetoDecisionPanel';

ChartJS.register(
  LinearScale,
  PointElement,
  LineElement,
  LineController,
  Tooltip,
  Legend,
  ScatterController,
  Title,
  annotationPlugin,
  zoomPlugin
);

const LIPINSKI_THRESHOLDS: Record<string, { value: number; label: string }> = {
  MW: { value: 500, label: 'MW ≤ 500' },
  LogP: { value: 5, label: 'LogP ≤ 5' },
  HBD: { value: 5, label: 'HBD ≤ 5' },
  HBA: { value: 10, label: 'HBA ≤ 10' },
  TPSA: { value: 140, label: 'TPSA ≤ 140' },
  RotBonds: { value: 10, label: 'RotB ≤ 10' },
};

interface ScatterAxes {
  x: string;
  y: string;
}

const DEFAULT_AXES: ScatterAxes[] = [
  { x: 'MW', y: 'LogP' },
  { x: 'MW', y: 'TPSA' },
  { x: 'LogP', y: 'TPSA' },
  { x: 'HBD', y: 'HBA' },
  { x: 'MW', y: 'RotBonds' },
  { x: 'LogP', y: 'FrCSP3' },
];

// Plottable axes, labelled like the rest of the app. The make-ability / cost
// metrics (synth.-complexity estimate, Ertl SA score, vendor count) are grouped
// first so they read as first-class objectives, not raw keys buried in a list.
const PHYS_KEYS = ['MW', 'LogP', 'LogD74', 'LogS', 'TPSA', 'HBD', 'HBA', 'RotBonds', 'FrCSP3', 'QED'];
const AXIS_LABELS: Record<string, string> = {
  SC: 'Synth. (est., untrained)', SA_Score: 'SA score', RAScore: 'RAScore', SCScore: 'SCScore', Vendors: 'Vendors', ZincCatalogs: 'ZINC catalogs', Price: 'Price ($/g)',
  MW: 'MW', LogP: 'LogP', LogD74: 'LogD₇.₄', LogS: 'LogS', TPSA: 'TPSA', HBD: 'HBD', HBA: 'HBA', RotBonds: 'RotB', FrCSP3: 'Fsp³', QED: 'QED',
};
const labelFor = (k: string) => AXIS_LABELS[k] ?? k;

const FILTER_COLORS: Record<string, string> = {
  lipinski: '#4ADE80',
  veber: '#4ADE80',
  ghose: '#4ADE80',
  leadlike: '#4ADE80',
};

function ParetoView({
  molecules, onSelectMolecule, selectedMolIdx, hoveredMolIdx, onHoverMolecule, fdaData, customPropNames = [], paretoObjectives = [],
  setParetoObjectives, constraints = {}, setConstraints, frontDepth = 1, setFrontDepth,
  excludedBy = {}, excludedCount = 0, pinned, onTogglePin,
}: {
  molecules: Molecule[];
  onSelectMolecule?: (idx: number) => void;
  selectedMolIdx?: number | null;
  hoveredMolIdx?: number | null;
  onHoverMolecule?: (idx: number | null) => void;
  fdaData?: FDADrug[];
  customPropNames?: string[];
  paretoObjectives?: ParetoObjective[];
  setParetoObjectives?: (o: ParetoObjective[]) => void;
  constraints?: Constraints;
  setConstraints?: (c: Constraints) => void;
  frontDepth?: number;
  setFrontDepth?: (d: number) => void;
  excludedBy?: Record<string, number>;
  excludedCount?: number;
  pinned?: Set<number>;
  onTogglePin?: (idx: number) => void;
}) {
  // Deterministic "reading" of the front: size, objectives, sharpest trade-off.
  const reading = useMemo(() => readFront(molecules, paretoObjectives), [molecules, paretoObjectives]);
  // Analysis -> design: nearest structural analog that dominates the selected molecule.
  const designHint = useMemo(
    () => (selectedMolIdx != null ? nearestBetterAnalog(molecules, selectedMolIdx, paretoObjectives) : null),
    [molecules, selectedMolIdx, paretoObjectives],
  );
  const [axes, setAxes] = useState<ScatterAxes[]>(DEFAULT_AXES);
  const [activeFilter, setActiveFilter] = useState<string | null>('lipinski');
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);
  const [uncertaintyEnabled, setUncertaintyEnabled] = useState(false);
  const [uncertaintyScale, setUncertaintyScale] = useState(1);

  const uncertainty = useMemo<UncertaintyAnalysis | null>(
    () => (uncertaintyEnabled ? computeProbabilisticFront(molecules, paretoObjectives, { scale: uncertaintyScale }) : null),
    [uncertaintyEnabled, molecules, paretoObjectives, uncertaintyScale],
  );

  // Grouped, human-labelled axis options — make-ability & cost surfaced first,
  // then physicochemical, then any ADMET / imported columns that are present.
  const axisGroups = useMemo(() => {
    const has = (k: string) => customPropNames.includes(k);
    const makeCost = ['SC', ...(has('SA_Score') ? ['SA_Score'] : []), ...(has('RAScore') ? ['RAScore'] : []), ...(has('SCScore') ? ['SCScore'] : []), ...(has('Price') ? ['Price'] : []), ...(has('Vendors') ? ['Vendors'] : []), ...(has('ZincCatalogs') ? ['ZincCatalogs'] : [])];
    const other = customPropNames.filter(k => k !== 'SA_Score' && k !== 'RAScore' && k !== 'SCScore' && k !== 'Vendors' && k !== 'ZincCatalogs' && k !== 'Price');
    return [
      { label: 'Make-ability & cost', keys: makeCost },
      { label: 'Physicochemical', keys: PHYS_KEYS },
      ...(other.length ? [{ label: 'ADMET & data', keys: other }] : []),
    ];
  }, [customPropNames]);
  const renderAxisOptions = () => axisGroups.map(g => (
    <optgroup key={g.label} label={g.label}>
      {g.keys.map(k => <option key={k} value={k}>{labelFor(k)}</option>)}
    </optgroup>
  ));

  const handleAxisChange = (idx: number, xy: 'x' | 'y', val: string) => {
    setAxes(prev => {
      const next = [...prev];
      next[idx] = { ...next[idx], [xy]: val };
      return next;
    });
  };

  const activeColor = activeFilter ? FILTER_COLORS[activeFilter] ?? 'var(--status-pass)' : 'var(--status-pass)';
  const activeLabel = activeFilter
    ? (DRUG_FILTERS[activeFilter as keyof typeof DRUG_FILTERS] as { label: string }).label
    : 'Filter';
  const allPass = activeFilter
    ? molecules.every(m => m.filters[activeFilter]?.pass ?? false)
    : false;

  return (
    <div className="space-y-3">
      {setParetoObjectives && setConstraints && setFrontDepth && (
        <ParetoDecisionPanel
          molecules={molecules}
          customPropNames={customPropNames}
          objectives={paretoObjectives}
          setObjectives={setParetoObjectives}
          constraints={constraints}
          uncertainty={uncertainty}
          uncertaintyEnabled={uncertaintyEnabled}
          onToggleUncertainty={() => setUncertaintyEnabled((v) => !v)}
          uncertaintyScale={uncertaintyScale}
          onChangeUncertaintyScale={setUncertaintyScale}
          setConstraints={setConstraints}
          frontDepth={frontDepth}
          setFrontDepth={setFrontDepth}
          excludedBy={excludedBy}
          excludedCount={excludedCount}
          selectedMolIdx={selectedMolIdx}
          onSelectMolecule={onSelectMolecule}
          onHoverMolecule={onHoverMolecule}
          pinned={pinned}
          onTogglePin={onTogglePin}
          tradeoff={reading?.tradeoff ?? null}
        />
      )}

      {/* Merged compact Overlay + Legend row */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[11px] text-[var(--text2)]">
        <div className="flex items-center gap-2 min-w-0">
          <span>Overlay</span>
          <div className="inline-flex items-center flex-wrap p-0.5 bg-[var(--surface)] border border-[var(--border-5)] rounded-md">
            <button
              type="button"
              onClick={() => setActiveFilter(null)}
              className={`h-6 px-2 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                activeFilter === null
                  ? 'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]'
                  : 'text-[var(--text2)] hover:text-[var(--text)]'
              }`}
            >
              None
            </button>
            {Object.entries(DRUG_FILTERS).map(([fname, fdef]) => {
              const isActive = activeFilter === fname;
              return (
                <button
                  key={fname}
                  type="button"
                  onClick={() => setActiveFilter(isActive ? null : fname)}
                  title={(fdef as { desc?: string }).desc}
                  className={`inline-flex items-center gap-1.5 h-6 px-2 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]'
                      : 'text-[var(--text2)] hover:text-[var(--text)]'
                  }`}
                >
                  {isActive && <span className="w-1.5 h-1.5 rounded-full bg-[var(--status-pass)]" />}
                  {fdef.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {activeFilter && (
            <>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: activeColor }} />
                Pass
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-0 h-0 border-l-[4.5px] border-r-[4.5px] border-b-[8px] border-l-transparent border-r-transparent border-b-[var(--status-fail)]" />
                Fail
              </span>
            </>
          )}
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="w-2.5 h-2.5 rounded-full border-2 border-[var(--yellow)] bg-transparent" />
            Front 1
          </span>
          {frontDepth > 1 && (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-2.5 h-2.5 rounded-full border border-dashed border-yellow/70 bg-transparent" />
              Fronts 2+
            </span>
          )}
          {fdaData && (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums">
              <span className="w-2 h-2 rounded-full bg-[var(--text2)]" />
              FDA ({fdaData.length})
            </span>
          )}
          {activeFilter && allPass && (
            <span className="px-1.5 py-0.5 rounded bg-[var(--status-pass-bg)] text-[var(--status-pass)] text-[10px] font-medium whitespace-nowrap">
              All pass {activeLabel}
            </span>
          )}
        </div>
      </div>

      {/* Analysis -> design: nearest better analog for a dominated selection */}
      {selectedMolIdx != null && molecules[selectedMolIdx] && designHint && molecules[designHint.index] && (
        <div className="px-3 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border-5)] text-[12px] text-[var(--text2)] leading-snug">
          Nearest dominating analog to <span className="text-[var(--text-heading)] font-medium">{molecules[selectedMolIdx].name.replace(/_/g, ' ')}</span>:{' '}
          <button
            type="button"
            onClick={() => onSelectMolecule?.(designHint.index)}
            className="text-[var(--accent-fg)] hover:underline font-medium"
          >
            {molecules[designHint.index].name.replace(/_/g, ' ')}
          </button>{' '}
          <span className="font-mono text-[11px] text-text2/80">(Tanimoto {designHint.tanimoto.toFixed(2)})</span>
          {designHint.betterOn.length > 0 && (
            <span>, better on <span className="text-[var(--text)]">{designHint.betterOn.map(labelFor).join(', ')}</span></span>
          )}
          <span>.</span>
        </div>
      )}

      {/* Grid */}
      <div className={`grid gap-4 ${expandedIdx !== null ? 'grid-cols-1' : 'grid-cols-1 xl:grid-cols-2'}`}>
        {axes.map((axis, i) => {
          if (expandedIdx !== null && expandedIdx !== i) return null;
          return (
          <div key={`${axis.x}-${axis.y}-${i}`} className={`bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-4 flex flex-col min-w-0 ${expandedIdx === i ? 'h-[560px]' : 'h-[380px]'}`}>
            <div className="flex flex-wrap justify-between items-center gap-x-3 gap-y-2 mb-3 min-w-0">
              <div className="text-[13px] font-medium text-[var(--text-heading)] whitespace-nowrap" title={`${labelFor(axis.x)} vs ${labelFor(axis.y)}`}>{labelFor(axis.x)} vs {labelFor(axis.y)}</div>
              <div className="flex flex-wrap gap-1.5 items-center text-[11px] shrink-0">
                <label className="flex items-center gap-1 text-[var(--text2)]">
                  X:
                  <select
                    value={axis.x as string}
                    onChange={e => handleAxisChange(i, 'x', e.target.value)}
                    className="h-7 bg-[var(--bg)] border border-[var(--border-10)] rounded-md px-1.5 outline-none text-[11px] text-[var(--text)] max-w-[116px] truncate focus:border-[var(--accent)]"
                  >
                    {renderAxisOptions()}
                  </select>
                </label>
                <label className="flex items-center gap-1 text-[var(--text2)]">
                  Y:
                  <select
                    value={axis.y as string}
                    onChange={e => handleAxisChange(i, 'y', e.target.value)}
                    className="h-7 bg-[var(--bg)] border border-[var(--border-10)] rounded-md px-1.5 outline-none text-[11px] text-[var(--text)] max-w-[116px] truncate focus:border-[var(--accent)]"
                  >
                    {renderAxisOptions()}
                  </select>
                </label>
                <button
                  onClick={() => setExpandedIdx(expandedIdx === i ? null : i)}
                  className="w-7 h-7 inline-flex items-center justify-center text-[var(--text2)] hover:text-[var(--text-heading)] rounded-md hover:bg-[var(--border-5)] transition-colors"
                  title={expandedIdx === i ? 'Collapse' : 'Expand'}
                >
                  {expandedIdx === i ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                </button>
              </div>
            </div>
            <div className="flex-1 relative min-w-0 min-h-0">
               <ScatterChart key={`scatter-${axis.x}-${axis.y}-${i}-${expandedIdx}`} molecules={molecules} xKey={axis.x as string} yKey={axis.y as string} activeFilter={activeFilter} onSelectMolecule={onSelectMolecule} selectedMolIdx={selectedMolIdx} hoveredMolIdx={hoveredMolIdx} fdaData={fdaData} frontDepth={frontDepth} pinned={pinned} uncertainty={uncertainty} />
            </div>
          </div>
          );
        })}
      </div>
    </div>
  );
}

export default React.memo(ParetoView);

interface PointData {
  x: number;
  y: number;
  label: string;
  molIndex: number;
  paretoRank: number | null;
}

function buildAnnotations(xKey: string, yKey: string): Record<string, AnnotationOptions> {
  const annotations: Record<string, AnnotationOptions> = {};
  const xThresh = LIPINSKI_THRESHOLDS[xKey];
  const yThresh = LIPINSKI_THRESHOLDS[yKey];
  const labelBg = 'rgba(20, 19, 18, 0.85)';
  const labelColor = 'rgba(229, 185, 111, 0.65)';
  if (xThresh) {
    annotations['xThreshold'] = {
      type: 'line' as const,
      scaleID: 'x',
      value: xThresh.value,
      borderColor: 'rgba(229, 185, 111, 0.35)',
      borderWidth: 1,
      borderDash: [6, 4],
      label: {
        display: true,
        content: xThresh.label,
        position: 'end',
        color: labelColor,
        font: { size: 9 },
        backgroundColor: labelBg,
        padding: 3,
      },
    };
  }
  if (yThresh) {
    annotations['yThreshold'] = {
      type: 'line' as const,
      scaleID: 'y',
      value: yThresh.value,
      borderColor: 'rgba(229, 185, 111, 0.35)',
      borderWidth: 1,
      borderDash: [6, 4],
      label: {
        display: true,
        content: yThresh.label,
        position: 'end',
        color: labelColor,
        font: { size: 9 },
        backgroundColor: labelBg,
        padding: 3,
      },
    };
  }
  return annotations;
}

/** Get value for a property key from either built-in props or customProps. */
function getMolPropValue(m: Molecule, key: string): number {
  if (key in m.props) return m.props[key as keyof Molecule['props']] ?? 0;
  return m.customProps?.[key] ?? 0;
}

function ScatterChart({ molecules, xKey, yKey, activeFilter, onSelectMolecule, selectedMolIdx, hoveredMolIdx = null, fdaData, frontDepth = 1, pinned, uncertainty = null }: { molecules: Molecule[]; xKey: string; yKey: string; activeFilter: string | null; onSelectMolecule?: (idx: number) => void; selectedMolIdx?: number | null; hoveredMolIdx?: number | null; fdaData?: FDADrug[]; frontDepth?: number; pinned?: Set<number>; uncertainty?: UncertaintyAnalysis | null }) {
  const chartRef = useRef<ChartJS<'scatter', PointData[]> | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement>(null);
  const selectedMolIdxRef = useRef(selectedMolIdx);
  const hoveredMolIdxRef = useRef(hoveredMolIdx);
  const frontDepthRef = useRef(frontDepth);
  const pinnedRef = useRef(pinned);
  const uncertaintyRef = useRef(uncertainty);
  const [isZoomed, setIsZoomed] = useState(false);

  // Keep Chart.js canvas strictly matched to card content box so plots never overflow
  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      chartRef.current?.resize();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const xScaleCfg = useMemo(() => {
    const vals = molecules.map((m) => getMolPropValue(m, xKey));
    const fdaXKey = PROP_TO_FDA[xKey];
    if (fdaData && fdaXKey) {
      fdaData.forEach((d) => { const v = d[fdaXKey as keyof FDADrug]; if (typeof v === 'number') vals.push(v); });
    }
    return computeScatterAxisScale(vals, xKey);
  }, [molecules, xKey, fdaData]);

  const yScaleCfg = useMemo(() => {
    const vals = molecules.map((m) => getMolPropValue(m, yKey));
    const fdaYKey = PROP_TO_FDA[yKey];
    if (fdaData && fdaYKey) {
      fdaData.forEach((d) => { const v = d[fdaYKey as keyof FDADrug]; if (typeof v === 'number') vals.push(v); });
    }
    return computeScatterAxisScale(vals, yKey);
  }, [molecules, yKey, fdaData]);

  const overlapCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!isIntegerAxis(xKey) || !isIntegerAxis(yKey)) return counts;
    for (const m of molecules) {
      const k = `${Math.round(getMolPropValue(m, xKey))},${Math.round(getMolPropValue(m, yKey))}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return counts;
  }, [molecules, xKey, yKey]);
  const overlapCountsRef = useRef(overlapCounts);
  const data = useMemo(() => {
    const passData: PointData[] = [];
    const failData: PointData[] = [];

    molecules.forEach((m, idx) => {
      const pt: PointData = {
        x: getMolPropValue(m, xKey),
        y: getMolPropValue(m, yKey),
        label: m.name,
        molIndex: idx,
        paretoRank: m.paretoRank,
      };
      if (activeFilter) {
        const pass = m.filters[activeFilter]?.pass ?? false;
        if (pass) passData.push(pt);
        else failData.push(pt);
      } else {
        passData.push(pt);
      }
    });

    // FDA reference dots
    const fdaXKey = PROP_TO_FDA[xKey as string];
    const fdaYKey = PROP_TO_FDA[yKey as string];
    const fdaPoints: PointData[] = [];
    if (fdaData && fdaXKey && fdaYKey) {
      fdaData.forEach((drug, i) => {
        const xVal = drug[fdaXKey as keyof FDADrug] as number | undefined;
        const yVal = drug[fdaYKey as keyof FDADrug] as number | undefined;
        if (xVal != null && yVal != null) {
          fdaPoints.push({ x: xVal, y: yVal, label: drug.n, molIndex: -(i + 1), paretoRank: null });
        }
      });
    }

    return {
      datasets: [
        // FDA reference layer (drawn first = behind user molecules)
        ...(fdaPoints.length > 0
          ? [{
              label: 'FDA Reference',
              data: fdaPoints,
              backgroundColor: 'rgba(156, 152, 147, 0.25)',
              borderColor: 'rgba(156, 152, 147, 0.35)',
              borderWidth: 0.5,
              pointRadius: 4,
              pointHoverRadius: 5,
              pointStyle: 'circle' as const,
              order: 2,
            }]
          : []),
        {
          label: 'Pass',
          data: passData,
          backgroundColor: activeFilter ? 'rgba(74, 222, 128, 0.72)' : 'rgba(121, 143, 129, 0.72)',
          borderColor: 'transparent',
          pointRadius: 8,
          pointHoverRadius: 10,
          pointStyle: 'circle' as const,
          order: 1,
        },
        ...(failData.length > 0
          ? [
              {
                label: 'Fail',
                data: failData,
                backgroundColor: 'rgba(224, 112, 112, 0.75)',
                borderColor: 'transparent',
                pointRadius: 8,
                pointHoverRadius: 10,
                pointStyle: 'triangle' as const,
                order: 1,
              },
            ]
          : []),
      ],
    };
  }, [molecules, xKey, yKey, activeFilter, fdaData]);

  const tooltipRef = useRef<HTMLDivElement>(null);

  // Force chart redraw when selection, front depth or pins change
  useEffect(() => {
    selectedMolIdxRef.current = selectedMolIdx;
    hoveredMolIdxRef.current = hoveredMolIdx;
    frontDepthRef.current = frontDepth;
    pinnedRef.current = pinned;
    uncertaintyRef.current = uncertainty;
    overlapCountsRef.current = overlapCounts;
    if (chartRef.current) {
      chartRef.current.update('none');
    }
  }, [selectedMolIdx, hoveredMolIdx, frontDepth, pinned, uncertainty, overlapCounts]);

  // Custom plugin: gold ring for fronts within depth + teal pulse for selected.
  // Uses refs so the plugin instance is stable but always reads latest state.
  const customPlugin = useMemo<Plugin<'scatter'>>(() => ({
    id: 'paretoRing',
    afterDatasetsDraw(chart) {
      const ctx = chart.ctx;
      const selIdx = selectedMolIdxRef.current;
      const hovIdx = hoveredMolIdxRef.current;
      const depth = frontDepthRef.current;
      const pins = pinnedRef.current;
      const unc = uncertaintyRef.current;
      const overlaps = overlapCountsRef.current;
      const drawnCounts = new Set<string>();
      const { left, top, width, height } = chart.chartArea;
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top, width, height);
      ctx.clip();

      for (let dsIdx = 0; dsIdx < chart.data.datasets.length; dsIdx++) {
        const meta = chart.getDatasetMeta(dsIdx);
        if (!meta.visible) continue;
        const dataset = chart.data.datasets[dsIdx];
        meta.data.forEach((element, idx) => {
          const raw = dataset.data[idx] as PointData | undefined;
          if (!raw) return;

          const ex = element.x;
          const ey = element.y;
          const rank = raw.paretoRank;
          const u = raw.molIndex >= 0 ? unc?.byIndex.get(raw.molIndex) : undefined;

          if (u && u.tier === 'contender') {
            ctx.beginPath();
            ctx.arc(ex, ey, 12, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(92, 184, 174, 0.80)';
            ctx.lineWidth = 1.6;
            ctx.setLineDash([3, 3]);
            ctx.stroke();
            ctx.setLineDash([]);
          } else if (rank != null && rank <= depth) {
            ctx.beginPath();
            ctx.arc(ex, ey, 12, 0, Math.PI * 2);
            const isSensitive = u?.tier === 'sensitive';
            ctx.strokeStyle = rank === 1
              ? (isSensitive ? 'rgba(229, 185, 111, 0.85)' : '#E5B96F')
              : 'rgba(229, 185, 111, 0.55)';
            ctx.lineWidth = rank === 1 ? (isSensitive ? 1.8 : 2.5) : 1.5;
            ctx.setLineDash(rank === 1 ? (isSensitive ? [4, 3] : []) : rank === 2 ? [4, 3] : [2, 3]);
            ctx.stroke();
            ctx.setLineDash([]);
          }

          if (pins && raw.molIndex >= 0 && pins.has(raw.molIndex)) {
            ctx.beginPath();
            ctx.arc(ex, ey, 16, 0, Math.PI * 2);
            ctx.strokeStyle = '#5F7367';
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }

          if (selIdx != null && raw.molIndex === selIdx) {
            ctx.beginPath();
            ctx.arc(ex, ey, 15, 0, Math.PI * 2);
            ctx.strokeStyle = '#5CB8AE';
            ctx.lineWidth = 2;
            ctx.setLineDash([4, 3]);
            ctx.stroke();
            ctx.setLineDash([]);
          } else if (hovIdx != null && raw.molIndex === hovIdx) {
            ctx.beginPath();
            ctx.arc(ex, ey, 14, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(247, 246, 244, 0.7)';
            ctx.lineWidth = 1.6;
            ctx.stroke();
          }

          if (raw.molIndex >= 0 && overlaps.size > 0) {
            const key = `${Math.round(raw.x)},${Math.round(raw.y)}`;
            const count = overlaps.get(key) ?? 0;
            if (count >= 2 && !drawnCounts.has(key)) {
              drawnCounts.add(key);
              ctx.font = '600 9px monospace';
              ctx.fillStyle = '#E8E6E3';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(String(count), ex, ey);
            }
          }
        });
      }

      ctx.restore();
    },
  }), []);

  return (
    <div className="relative w-full h-full min-w-0">
      <div
        ref={tooltipRef}
        id="pareto-tooltip"
        className="absolute z-20 pointer-events-none hidden md:block px-3 py-2 bg-[var(--bg)] border border-[var(--border-10)] rounded-lg shadow-xl text-left min-w-[180px] max-w-[230px]"
        style={{ opacity: 0, visibility: 'hidden' }}
      />
      {isZoomed && (
        <button
          onClick={() => { chartRef.current?.resetZoom(); setIsZoomed(false); }}
          className="absolute top-2 right-2 z-20 px-2 py-1 text-[10px] font-medium bg-[var(--surface2)] border border-[var(--border-10)] rounded text-[var(--text2)] hover:text-[var(--text)] hover:border-[var(--accent)] transition-colors"
        >
          Reset zoom
        </button>
      )}
      <div ref={canvasWrapRef} className="relative w-full h-full min-w-0 overflow-hidden">
      <Scatter
        ref={chartRef}
        key={`${xKey}-${yKey}`}
        data={data as ChartData<'scatter', PointData[]>}
        plugins={[customPlugin]}
        options={{
          onClick: (_event: ChartEvent, elements: ActiveElement[]) => {
            if (elements.length > 0 && onSelectMolecule) {
              const el = elements[0];
              const raw = data.datasets[el.datasetIndex]?.data[el.index] as PointData | undefined;
              if (raw && raw.molIndex >= 0) onSelectMolecule(raw.molIndex);
            }
          },
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          resizeDelay: 0,
          onHover: (_event: ChartEvent, elements: ActiveElement[], chart: ChartJS) => {
            chart.canvas.style.cursor = elements.length > 0 ? 'pointer' : 'default';
          },
          plugins: {
            legend: { display: false },
            annotation: {
              annotations: buildAnnotations(xKey as string, yKey as string),
            },
            tooltip: {
              enabled: false,
              external(context: unknown) {
                const ctx = context as { tooltip: { opacity: number; caretX?: number; caretY?: number; dataPoints?: Array<{ raw?: { label?: string; molIndex?: number } }> }; chart: { canvas: HTMLCanvasElement } };
                const el = tooltipRef.current;
                if (!el) return;
                if (ctx.tooltip.opacity === 0) {
                  el.style.opacity = '0';
                  el.style.visibility = 'hidden';
                  return;
                }
                const dp = ctx.tooltip.dataPoints?.[0];
                const raw = dp?.raw as { label?: string; molIndex?: number } | undefined;
                const molIndex = raw?.molIndex ?? -1;
                const m = molIndex >= 0 && molIndex < molecules.length ? molecules[molIndex] : null;
                const { offsetLeft: posX, offsetTop: posY, clientWidth: canvasW, clientHeight: canvasH } = ctx.chart.canvas;
                const caretX = ctx.tooltip.caretX ?? 0;
                const caretY = ctx.tooltip.caretY ?? 0;
                if (m) {
                  const wrap = document.createElement('div');
                  wrap.className = 'text-[12px]';
                  const title = document.createElement('div');
                  title.className = 'font-semibold text-[var(--text-heading)] mb-1 truncate';
                  title.textContent = (m.name || '').replace(/_/g, ' ');
                  const meta = document.createElement('div');
                  meta.className = 'text-[var(--text2)] text-[11px] font-mono mb-1.5 whitespace-nowrap';
                  const fmtVal = (key: string, v: number) => (isIntegerAxis(key) ? String(Math.round(v)) : v.toFixed(2));
                  meta.textContent = `${labelFor(xKey)}: ${fmtVal(xKey, getMolPropValue(m, xKey))} · ${labelFor(yKey)}: ${fmtVal(yKey, getMolPropValue(m, yKey))}`;
                  wrap.appendChild(title);
                  wrap.appendChild(meta);
                  const u = uncertaintyRef.current?.byIndex.get(molIndex);
                  if (u) {
                    const uncEl = document.createElement('div');
                    const uncColor = u.tier === 'robust' ? 'text-[var(--status-pass)]' : u.tier === 'sensitive' ? 'text-[var(--status-warn)]' : u.tier === 'contender' ? 'text-[var(--selection)]' : 'text-[var(--text2)]';
                    uncEl.className = `text-[10px] mb-1.5 font-mono ${uncColor}`;
                    uncEl.textContent = `P(Front 1): ${u.pFront1}% · ${u.tier}`;
                    wrap.appendChild(uncEl);
                  }
                  const img = document.createElement('img');
                  img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(getMolSvg(m.smiles))));
                  img.alt = '';
                  img.className = 'w-24 h-[72px] object-contain bg-[var(--bg-deep)] rounded';
                  wrap.appendChild(img);
                  el.replaceChildren(wrap);
                } else if (raw && (raw.molIndex as number) < 0) {
                  const wrap = document.createElement('div');
                  wrap.className = 'text-[12px]';
                  const title = document.createElement('div');
                  title.className = 'font-semibold text-[var(--text2)] mb-0.5';
                  title.textContent = raw.label || '';
                  const sub = document.createElement('div');
                  sub.className = 'text-text2/70 text-[10px]';
                  sub.textContent = 'FDA reference';
                  wrap.append(title, sub);
                  el.replaceChildren(wrap);
                } else {
                  const wrap = document.createElement('div');
                  wrap.className = 'text-[12px] text-[var(--text)]';
                  wrap.textContent = raw?.label || '';
                  el.replaceChildren(wrap);
                }
                const tipW = el.offsetWidth || 190;
                const tipH = el.offsetHeight || 110;
                const rawLeft = caretX + tipW + 16 > canvasW ? caretX - tipW - 12 : caretX + 12;
                const rawTop = caretY + tipH + 12 > canvasH ? caretY - tipH - 8 : caretY - 10;
                const left = Math.max(6, Math.min(Math.max(6, canvasW - tipW - 6), rawLeft));
                const top = Math.max(6, Math.min(Math.max(6, canvasH - tipH - 6), rawTop));
                el.style.left = `${posX + left}px`;
                el.style.top = `${posY + top}px`;
                el.style.visibility = 'visible';
                el.style.opacity = '1';
              },
            },
            zoom: {
              pan: {
                enabled: true,
                mode: 'xy' as const,
                onPan: () => setIsZoomed(true),
              },
              zoom: {
                wheel: { enabled: true },
                pinch: { enabled: true },
                mode: 'xy' as const,
                onZoom: () => setIsZoomed(true),
              },
            },
          },
          layout: {
            padding: { left: 5, right: 15, top: 15, bottom: 5 },
          },
          scales: {
            x: {
              title: { display: true, text: labelFor(xKey), color: getComputedStyle(document.documentElement).getPropertyValue('--canvas-sublabel').trim() },
              grid: { color: getComputedStyle(document.documentElement).getPropertyValue('--border-10').trim() },
              ticks: {
                color: getComputedStyle(document.documentElement).getPropertyValue('--canvas-sublabel').trim(),
                maxTicksLimit: 7,
                ...(xScaleCfg.stepSize !== undefined ? { stepSize: xScaleCfg.stepSize } : {}),
                ...(xScaleCfg.precision !== undefined ? { precision: xScaleCfg.precision } : {}),
                callback: (val: string | number) => formatScatterTick(Number(val), xKey),
              },
              min: xScaleCfg.min,
              max: xScaleCfg.max,
            },
            y: {
              title: { display: true, text: labelFor(yKey), color: getComputedStyle(document.documentElement).getPropertyValue('--canvas-sublabel').trim() },
              grid: { color: getComputedStyle(document.documentElement).getPropertyValue('--border-10').trim() },
              ticks: {
                color: getComputedStyle(document.documentElement).getPropertyValue('--canvas-sublabel').trim(),
                maxTicksLimit: 7,
                ...(yScaleCfg.stepSize !== undefined ? { stepSize: yScaleCfg.stepSize } : {}),
                ...(yScaleCfg.precision !== undefined ? { precision: yScaleCfg.precision } : {}),
                callback: (val: string | number) => formatScatterTick(Number(val), yKey),
              },
              min: yScaleCfg.min,
              max: yScaleCfg.max,
            },
          }
        }}
      />
      </div>
    </div>
  );
}

