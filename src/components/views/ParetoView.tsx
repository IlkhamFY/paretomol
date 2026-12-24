import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { Scatter } from 'react-chartjs-2';
import annotationPlugin from 'chartjs-plugin-annotation';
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
  Title
} from 'chart.js';
import type { Molecule, ParetoObjective } from '../../utils/types';
import { DRUG_FILTERS } from '../../utils/types';
import type { Constraints } from '../../utils/decisionModel';
import { readFront } from '../../utils/paretoNarrative';
import { nearestBetterAnalog } from '../../utils/designHint';
import type { FDADrug } from '../../utils/fda_reference';
import { PROP_TO_FDA } from '../../utils/fda_reference';
import { getMolSvg } from '../../utils/chem';
import { useTheme } from '../../contexts/ThemeContext';
import ParetoDecisionPanel, { labelFor } from '../ParetoDecisionPanel';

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

const PHYS_KEYS = ['MW', 'LogP', 'TPSA', 'HBD', 'HBA', 'RotBonds', 'FrCSP3', 'QED'];

/** Reads a CSS token at draw time so the canvas follows the theme. */
function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

interface ParetoViewProps {
  molecules: Molecule[];
  onSelectMolecule?: (idx: number) => void;
  selectedMolIdx?: number | null;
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
}

function ParetoView({
  molecules, onSelectMolecule, selectedMolIdx, fdaData, customPropNames = [], paretoObjectives = [],
  setParetoObjectives, constraints = {}, setConstraints, frontDepth = 1, setFrontDepth,
  excludedBy = {}, excludedCount = 0, pinned, onTogglePin,
}: ParetoViewProps) {
  // Deterministic "reading" of the front: size, objectives, sharpest trade-off.
  const reading = useMemo(() => readFront(molecules, paretoObjectives), [molecules, paretoObjectives]);
  // Analysis to design: nearest structural analog that dominates the selection.
  const designHint = useMemo(
    () => (selectedMolIdx != null ? nearestBetterAnalog(molecules, selectedMolIdx, paretoObjectives) : null),
    [molecules, selectedMolIdx, paretoObjectives],
  );
  const [axes, setAxes] = useState<ScatterAxes[]>(DEFAULT_AXES);
  const [showAll, setShowAll] = useState(false);
  const [activeFilter, setActiveFilter] = useState<string | null>('lipinski');
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);
  const visibleAxes = showAll ? axes : axes.slice(0, 2);

  const axisGroups = useMemo(() => {
    const has = (k: string) => customPropNames.includes(k);
    const makeCost = ['SC', ...(has('SA_Score') ? ['SA_Score'] : []), ...(has('RAScore') ? ['RAScore'] : []), ...(has('SCScore') ? ['SCScore'] : []), ...(has('Price') ? ['Price'] : []), ...(has('Vendors') ? ['Vendors'] : []), ...(has('ZincCatalogs') ? ['ZincCatalogs'] : [])];
    const other = customPropNames.filter(k => k !== 'SA_Score' && k !== 'RAScore' && k !== 'SCScore' && k !== 'Vendors' && k !== 'ZincCatalogs' && k !== 'Price');
    return [
      { label: 'Make-ability and cost', keys: makeCost },
      { label: 'Physicochemical', keys: PHYS_KEYS },
      ...(other.length ? [{ label: 'ADMET and imported data', keys: other }] : []),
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

  const activeLabel = activeFilter
    ? (DRUG_FILTERS[activeFilter as keyof typeof DRUG_FILTERS] as { label: string }).label
    : 'Filter';
  const allPass = activeFilter
    ? molecules.every(m => m.filters[activeFilter]?.pass ?? false)
    : false;

  return (
    <div className="space-y-5">
      {setParetoObjectives && setConstraints && setFrontDepth && (
        <ParetoDecisionPanel
          molecules={molecules}
          customPropNames={customPropNames}
          objectives={paretoObjectives}
          setObjectives={setParetoObjectives}
          constraints={constraints}
          setConstraints={setConstraints}
          frontDepth={frontDepth}
          setFrontDepth={setFrontDepth}
          excludedBy={excludedBy}
          excludedCount={excludedCount}
          selectedMolIdx={selectedMolIdx}
          onSelectMolecule={onSelectMolecule}
          pinned={pinned}
          onTogglePin={onTogglePin}
        />
      )}

      {/* Reading: a deterministic narration of the front. */}
      {reading && (
        <p className="text-[13px] text-[var(--text)] leading-relaxed max-w-[90ch]">
          <span className="font-semibold text-[var(--text-heading)]">{reading.paretoCount}</span> of {reading.total} compounds
          are Pareto-optimal across {reading.objectiveKeys.length} objective{reading.objectiveKeys.length === 1 ? '' : 's'}
          {' ('}{reading.objectiveKeys.map(labelFor).join(', ')}{').'}
          {reading.tradeoff && <> Sharpest trade-off: <span className="font-semibold text-[var(--text-heading)]">{labelFor(reading.tradeoff.a)}</span> against <span className="font-semibold text-[var(--text-heading)]">{labelFor(reading.tradeoff.b)}</span> <span className="font-mono text-[var(--text2)]">(r&nbsp;=&nbsp;{reading.tradeoff.r.toFixed(2)})</span>.</>}
        </p>
      )}

      {/* Nearest better analog for a dominated selection. */}
      {selectedMolIdx != null && molecules[selectedMolIdx] && designHint && molecules[designHint.index] && (
        <p className="text-[13px] text-[var(--text)] leading-relaxed max-w-[90ch]">
          To improve <span className="font-semibold text-[var(--text-heading)]">{molecules[selectedMolIdx].name.replace(/_/g, ' ')}</span>, its nearest better analog is{' '}
          <button
            onClick={() => onSelectMolecule?.(designHint.index)}
            className="text-[var(--accent-text)] hover:underline font-semibold"
          >
            {molecules[designHint.index].name.replace(/_/g, ' ')}
          </button>{' '}
          <span className="font-mono text-[var(--text2)]">(Tanimoto {designHint.tanimoto.toFixed(2)})</span>, which dominates the selection{designHint.betterOn.length > 0 && <>, better on <span className="font-semibold text-[var(--text-heading)]">{designHint.betterOn.map(labelFor).join(', ')}</span></>}.
        </p>
      )}

      {/* Overlay picker and legend, on one quiet rule. */}
      <div className="border-t border-[var(--border-10)] pt-2 flex flex-wrap items-center gap-x-5 gap-y-1">
        <div className="flex items-center gap-1">
          <span className="text-[13px] text-[var(--text2)] mr-1">Overlay</span>
          <button
            onClick={() => setActiveFilter(null)}
            aria-pressed={activeFilter === null}
            className={`ctl-sm px-2 text-[13px] ${activeFilter === null ? 'bg-[var(--ink)] text-[var(--bg)]' : 'text-[var(--text2)] hover:text-[var(--text-heading)]'}`}
          >
            None
          </button>
          {Object.entries(DRUG_FILTERS).map(([fname, fdef]) => (
            <button
              key={fname}
              onClick={() => setActiveFilter(activeFilter === fname ? null : fname)}
              aria-pressed={activeFilter === fname}
              title={(fdef as { desc?: string }).desc}
              className={`ctl-sm px-2 text-[13px] ${activeFilter === fname ? 'bg-[var(--ink)] text-[var(--bg)]' : 'text-[var(--text2)] hover:text-[var(--text-heading)]'}`}
            >
              {fdef.label}
            </button>
          ))}
        </div>

        {/* Shape carries the meaning; colour only repeats it. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-[var(--text2)]">
          {activeFilter && (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[var(--blue-mark)]" aria-hidden="true" /> {activeLabel} pass
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-0 h-0 border-l-[5px] border-r-[5px] border-b-[9px] border-l-transparent border-r-transparent border-b-[var(--red-mark)]" aria-hidden="true" /> {activeLabel} fail
              </span>
            </>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded-full border-2 border-[var(--ink)]" aria-hidden="true" /> front 1
          </span>
          {frontDepth > 1 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded-full border-2 border-dashed border-[var(--border-20)]" aria-hidden="true" /> front 2 and deeper, numbered
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 border-2 border-[var(--accent)]" aria-hidden="true" /> selected
          </span>
          {fdaData && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[var(--border-20)]" aria-hidden="true" /> FDA reference ({fdaData.length})
            </span>
          )}
          {activeFilter && allPass && <span>All molecules pass {activeLabel}</span>}
        </div>
      </div>

      {/* Plot grid: framed by a single rule, not by a card. */}
      <div className={`grid gap-6 ${expandedIdx !== null ? 'grid-cols-1' : 'grid-cols-1 xl:grid-cols-2'}`}>
        {visibleAxes.map((axis, i) => {
          if (expandedIdx !== null && expandedIdx !== i) return null;
          return (
            <div key={`${axis.x}-${axis.y}-${i}`} className={`flex flex-col min-w-0 border-t border-[var(--ink)] pt-2 ${expandedIdx === i ? 'h-[580px]' : 'h-[400px]'}`}>
              <div className="flex justify-between items-center gap-2 mb-3 min-w-0">
                <h3 className="text-[16px] font-semibold min-w-0 truncate shrink text-[var(--text-heading)]">
                  {labelFor(axis.x)} against {labelFor(axis.y)}
                </h3>
                <div className="flex gap-2 items-center text-[13px] shrink-0">
                  <label className="flex items-center gap-1 text-[var(--text2)]">
                    X
                    <select
                      value={axis.x}
                      onChange={e => handleAxisChange(i, 'x', e.target.value)}
                      className="ctl-sm bg-transparent border border-[var(--border-10)] px-1.5 text-[var(--text)] max-w-[130px] truncate"
                    >
                      {renderAxisOptions()}
                    </select>
                  </label>
                  <label className="flex items-center gap-1 text-[var(--text2)]">
                    Y
                    <select
                      value={axis.y}
                      onChange={e => handleAxisChange(i, 'y', e.target.value)}
                      className="ctl-sm bg-transparent border border-[var(--border-10)] px-1.5 text-[var(--text)] max-w-[130px] truncate"
                    >
                      {renderAxisOptions()}
                    </select>
                  </label>
                  <button
                    onClick={() => setExpandedIdx(expandedIdx === i ? null : i)}
                    className="ctl-sm w-8 text-[var(--text2)] hover:text-[var(--text-heading)]"
                    title={expandedIdx === i ? 'Collapse' : 'Expand'}
                  >
                    {expandedIdx === i ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                  </button>
                </div>
              </div>
              <div className="flex-1 relative min-w-0 min-h-0">
                <ScatterChart
                  key={`scatter-${axis.x}-${axis.y}-${i}-${expandedIdx}`}
                  molecules={molecules}
                  xKey={axis.x}
                  yKey={axis.y}
                  activeFilter={activeFilter}
                  onSelectMolecule={onSelectMolecule}
                  selectedMolIdx={selectedMolIdx}
                  fdaData={fdaData}
                  frontDepth={frontDepth}
                  pinned={pinned}
                />
              </div>
            </div>
          );
        })}
      </div>

      <button
        onClick={() => setShowAll(!showAll)}
        className="ctl px-2 text-[13px] text-[var(--text2)] underline underline-offset-4 hover:text-[var(--text-heading)]"
      >
        {showAll ? 'Show fewer plots' : 'Show all 6 plots'}
      </button>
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

function buildAnnotations(xKey: string, yKey: string): Record<string, unknown> {
  const annotations: Record<string, unknown> = {};
  const rule = token('--border-20');
  const labelColor = token('--text2');
  const labelBg = token('--bg');
  for (const [axis, key] of [['x', xKey], ['y', yKey]] as const) {
    const thresh = LIPINSKI_THRESHOLDS[key];
    if (!thresh) continue;
    annotations[`${axis}Threshold`] = {
      type: 'line',
      scaleID: axis,
      value: thresh.value,
      borderColor: rule,
      borderWidth: 1,
      borderDash: [4, 4],
      label: {
        display: true,
        content: thresh.label,
        position: 'end',
        color: labelColor,
        font: { size: 10, family: "'JetBrains Mono', monospace" },
        backgroundColor: labelBg,
        padding: 3,
      },
    };
  }
  return annotations;
}

/** Get value for a property key from either built-in props or customProps. */
function getMolPropValue(m: Molecule, key: string): number {
  if (key in m.props) return m.props[key as keyof Molecule['props']];
  return m.customProps?.[key] ?? 0;
}

function ScatterChart({ molecules, xKey, yKey, activeFilter, onSelectMolecule, selectedMolIdx, fdaData, frontDepth, pinned }: {
  molecules: Molecule[]; xKey: string; yKey: string; activeFilter: string | null;
  onSelectMolecule?: (idx: number) => void; selectedMolIdx?: number | null; fdaData?: FDADrug[];
  frontDepth: number; pinned?: Set<number>;
}) {
  useTheme(); // subscribe so CSS variables and annotations re-read on theme toggle
  const chartRef = useRef<any>(null);
  const selectedMolIdxRef = useRef(selectedMolIdx);
  const frontDepthRef = useRef(frontDepth);
  const pinnedRef = useRef(pinned);
  const [isZoomed, setIsZoomed] = useState(false);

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
        if (m.filters[activeFilter]?.pass ?? false) passData.push(pt);
        else failData.push(pt);
      } else {
        passData.push(pt);
      }
    });

    const fdaXKey = PROP_TO_FDA[xKey];
    const fdaYKey = PROP_TO_FDA[yKey];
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
        ...(fdaPoints.length > 0
          ? [{
              label: 'FDA reference',
              data: fdaPoints,
              backgroundColor: 'rgba(130,130,130,0.22)',
              borderColor: 'rgba(130,130,130,0.35)',
              borderWidth: 0.5,
              pointRadius: 3.5,
              pointHoverRadius: 5,
              pointStyle: 'circle' as const,
              order: 2,
            }]
          : []),
        {
          label: 'Pass',
          data: passData,
          backgroundColor: activeFilter ? 'rgba(0,114,178,0.78)' : 'rgba(0,114,178,0.65)',
          borderColor: 'transparent',
          pointRadius: 7,
          pointHoverRadius: 9,
          pointStyle: 'circle' as const,
          order: 1,
        },
        ...(failData.length > 0
          ? [{
              label: 'Fail',
              data: failData,
              backgroundColor: 'rgba(213,94,0,0.82)',
              borderColor: 'transparent',
              pointRadius: 8,
              pointHoverRadius: 10,
              pointStyle: 'triangle' as const,
              order: 1,
            }]
          : []),
      ],
    };
  }, [molecules, xKey, yKey, activeFilter, fdaData]);

  const tooltipRef = useRef<HTMLDivElement>(null);

  // The ring plugin reads these at draw time, so they are refreshed just before
  // the redraw rather than during render.
  useEffect(() => {
    selectedMolIdxRef.current = selectedMolIdx;
    frontDepthRef.current = frontDepth;
    pinnedRef.current = pinned;
    chartRef.current?.update('none');
  }, [selectedMolIdx, frontDepth, pinned]);

  // Front membership is drawn as a ring whose dash pattern and numeral give the
  // front index, so the layering survives greyscale printing and colour blindness.
  const customPlugin = useMemo(() => ({
    id: 'paretoRing',
    afterDatasetsDraw(chart: any) {
      const ctx = chart.ctx as CanvasRenderingContext2D;
      const selIdx = selectedMolIdxRef.current;
      const depth = frontDepthRef.current;
      const pins = pinnedRef.current;
      const ink = token('--ink');
      const muted = token('--border-20');
      const accent = token('--accent');
      const { left, top, width, height } = chart.chartArea;
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top, width, height);
      ctx.clip();

      for (let dsIdx = 0; dsIdx < chart.data.datasets.length; dsIdx++) {
        const meta = chart.getDatasetMeta(dsIdx);
        if (!meta.visible) continue;
        const dataset = chart.data.datasets[dsIdx];
        meta.data.forEach((element: any, idx: number) => {
          const raw = dataset.data[idx] as PointData | undefined;
          if (!raw) return;
          const ex = element.x as number;
          const ey = element.y as number;
          const rank = raw.paretoRank;

          if (rank != null && rank <= depth) {
            ctx.beginPath();
            ctx.arc(ex, ey, 11, 0, Math.PI * 2);
            ctx.strokeStyle = rank === 1 ? ink : muted;
            ctx.lineWidth = rank === 1 ? 2 : 1.5;
            ctx.setLineDash(rank === 1 ? [] : rank === 2 ? [4, 3] : [1.5, 3]);
            ctx.stroke();
            ctx.setLineDash([]);
            if (depth > 1) {
              ctx.fillStyle = rank === 1 ? ink : muted;
              ctx.font = "600 9px 'JetBrains Mono', monospace";
              ctx.textAlign = 'left';
              ctx.textBaseline = 'middle';
              ctx.fillText(String(rank), ex + 13, ey - 9);
            }
          }

          if (pins && raw.molIndex >= 0 && pins.has(raw.molIndex)) {
            ctx.beginPath();
            ctx.rect(ex - 13, ey - 13, 26, 26);
            ctx.strokeStyle = ink;
            ctx.lineWidth = 1;
            ctx.stroke();
          }

          if (selIdx != null && raw.molIndex === selIdx) {
            ctx.beginPath();
            ctx.rect(ex - 9, ey - 9, 18, 18);
            ctx.strokeStyle = accent;
            ctx.lineWidth = 2;
            ctx.stroke();
          }
        });
      }

      ctx.restore();
    },
  }), []);

  return (
    <div className="relative w-full h-full">
      <div
        ref={tooltipRef}
        id="pareto-tooltip"
        className="absolute z-10 pointer-events-none hidden md:block px-3 py-2 bg-[var(--bg)] border border-[var(--ink)] text-left max-w-[220px]"
        style={{ opacity: 0 }}
      />
      {isZoomed && (
        <button
          onClick={() => { chartRef.current?.resetZoom(); setIsZoomed(false); }}
          className="absolute top-1 right-1 z-20 ctl-sm px-2 text-[10px] bg-[var(--bg)] border border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text-heading)] hover:border-[var(--ink)]"
        >
          Reset zoom
        </button>
      )}
      <Scatter
        ref={chartRef}
        key={`${xKey}-${yKey}`}
        data={data as any}
        plugins={[customPlugin]}
        options={{
          onClick: (_event: any, elements: any[]) => {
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
          onHover: (_event: any, elements: any[], chart: any) => {
            chart.canvas.style.cursor = elements.length > 0 ? 'pointer' : 'default';
          },
          plugins: {
            legend: { display: false },
            annotation: { annotations: buildAnnotations(xKey, yKey) as any },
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
                const { offsetLeft: posX, offsetTop: posY } = ctx.chart.canvas;
                const caretX = ctx.tooltip.caretX ?? 0;
                const caretY = ctx.tooltip.caretY ?? 0;
                if (m) {
                  const svgDataUrl = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(getMolSvg(m.smiles))));
                  el.innerHTML = `
                    <div class="text-[13px]">
                      <div class="font-semibold text-[var(--text-heading)] mb-1">${(m.name || '').replace(/</g, '&lt;')}</div>
                      <div class="font-mono text-[var(--text2)] mb-2">${xKey} ${getMolPropValue(m, xKey).toFixed(2)} · ${yKey} ${getMolPropValue(m, yKey).toFixed(2)}</div>
                      <img src="${svgDataUrl}" alt="" class="w-24 h-[72px] object-contain" />
                    </div>
                  `;
                } else if (raw && (raw.molIndex as number) < 0) {
                  el.innerHTML = `
                    <div class="text-[13px]">
                      <div class="font-semibold text-[var(--text-heading)] mb-0.5">${(raw.label || '').replace(/</g, '&lt;')}</div>
                      <div class="text-[var(--text2)] text-[10px]">FDA reference</div>
                    </div>
                  `;
                } else {
                  el.innerHTML = `<div class="text-[13px] text-[var(--text)]">${(raw?.label || '').replace(/</g, '&lt;')}</div>`;
                }
                el.style.left = posX + caretX + 10 + 'px';
                el.style.top = posY + caretY - 10 + 'px';
                el.style.visibility = 'visible';
                el.style.opacity = '1';
              },
            },
            zoom: {
              pan: { enabled: true, mode: 'xy' as const, onPan: () => setIsZoomed(true) },
              zoom: {
                wheel: { enabled: true },
                pinch: { enabled: true },
                mode: 'xy' as const,
                onZoom: () => setIsZoomed(true),
              },
            },
          },
          layout: { padding: { left: 5, right: 18, top: 18, bottom: 5 } },
          scales: {
            x: {
              title: { display: true, text: labelFor(xKey), color: token('--canvas-sublabel'), font: { size: 11 } },
              grid: { color: token('--border-5') },
              border: { color: token('--border-20') },
              ticks: { color: token('--canvas-sublabel'), font: { family: "'JetBrains Mono', monospace", size: 10 } },
              ...axisBounds(molecules, xKey, fdaData),
            },
            y: {
              title: { display: true, text: labelFor(yKey), color: token('--canvas-sublabel'), font: { size: 11 } },
              grid: { color: token('--border-5') },
              border: { color: token('--border-20') },
              ticks: { color: token('--canvas-sublabel'), font: { family: "'JetBrains Mono', monospace", size: 10 } },
              ...axisBounds(molecules, yKey, fdaData),
            },
          },
        }}
      />
    </div>
  );
}

function axisBounds(molecules: Molecule[], key: string, fdaData?: FDADrug[]) {
  const vals = molecules.map(m => getMolPropValue(m, key));
  const fdaKey = PROP_TO_FDA[key];
  if (fdaData && fdaKey) {
    fdaData.forEach(d => { const v = d[fdaKey as keyof FDADrug]; if (typeof v === 'number') vals.push(v); });
  }
  if (vals.length === 0) return {};
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const pad = (max - min) * 0.15 || 1;
  return { min: min - pad, max: max + pad };
}
