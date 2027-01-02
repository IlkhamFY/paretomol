import React, { useState } from 'react';
import { Radar } from 'react-chartjs-2';
import type { Molecule } from '../../utils/types';
import { PROPERTIES } from '../../utils/types';
import {
  Chart as ChartJS,
  RadialLinearScale,
  PointElement,
  LineElement,
  Filler,
  Tooltip as ChartTooltip,
  Legend,
} from 'chart.js';

ChartJS.register(RadialLinearScale, PointElement, LineElement, Filler, ChartTooltip, Legend);

const SERIES_COLORS = ['#4ADE80', '#5CB8AE', '#E5B96F', '#7BA8B8', '#C489A4', '#9DB8A5', '#E07070'];
const ACTIVE_COLOR = '#5CB8AE';

const AXES = [
  { key: 'MW', label: 'MW' },
  { key: 'LogP', label: 'LogP' },
  { key: 'HBD', label: 'HBD' },
  { key: 'HBA', label: 'HBA' },
  { key: 'TPSA', label: 'TPSA' },
  { key: 'RotBonds', label: 'RotB' },
  { key: 'FrCSP3', label: 'Fsp³' },
] as const;

type AxisKey = (typeof AXES)[number]['key'];

const ACTIVE_PILL_CLASS =
  'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]';

function DownloadIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 2v8M5 7l3 3 3-3" />
      <path d="M2 12h12" />
    </svg>
  );
}

type FilterMode = 'all' | 'pareto' | 'starred';

function RadarView({
  molecules,
  selectedMolIdx,
  setSelectedMolIdx,
  shortlist,
}: {
  molecules: Molecule[];
  selectedMolIdx: number | null;
  setSelectedMolIdx?: (idx: number | null) => void;
  shortlist?: Set<number>;
}) {
  const [filterMode, setFilterMode] = useState<FilterMode>(() =>
    molecules.length > 8 && molecules.some((m) => m.paretoRank === 1) ? 'pareto' : 'all',
  );

  const visibleMolecules =
    filterMode === 'pareto'
      ? molecules.filter((m) => m.paretoRank === 1)
      : filterMode === 'starred'
        ? molecules.filter((_, i) => shortlist?.has(i))
        : molecules;

  const visibleWithIdx = visibleMolecules.map((m) => ({ m, origIdx: molecules.indexOf(m) }));
  const labels = AXES.map((a) => a.label);

  const maxVals: Record<AxisKey, number> = {
    MW: 500,
    LogP: 5,
    HBD: 5,
    HBA: 10,
    TPSA: 140,
    RotBonds: 10,
    FrCSP3: 1,
  };

  AXES.forEach(({ key }) => {
    if (key === 'FrCSP3') {
      maxVals[key] = 1;
      return;
    }
    const propDef = PROPERTIES.find((p) => p.key === key);
    if (propDef?.lipinski) {
      maxVals[key] = propDef.lipinski.max;
    }
  });

  const hasSelection = selectedMolIdx !== null && visibleWithIdx.some(({ origIdx }) => origIdx === selectedMolIdx);

  const datasets = visibleWithIdx.map(({ m, origIdx }) => {
    const isSelected = selectedMolIdx === origIdx;
    const color = SERIES_COLORS[origIdx % SERIES_COLORS.length];

    return {
      label: m.name.replace(/_/g, ' '),
      data: AXES.map(({ key }) => Math.max(0, Math.min(m.props[key] / maxVals[key], 1.5))),
      borderColor: isSelected ? color : hasSelection ? color + '40' : color + 'C8',
      backgroundColor: isSelected ? color + '33' : hasSelection ? color + '0A' : color + '1E',
      borderWidth: isSelected ? 2.8 : 1.5,
      pointRadius: isSelected ? 4.5 : hasSelection ? 0 : 2.5,
      pointBackgroundColor: color,
    };
  });

  function downloadMoleculeRadar(_origIdx: number, molName: string, datasetIndex: number) {
    const offscreen = document.createElement('canvas');
    offscreen.width = 600;
    offscreen.height = 600;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return;

    const cs = getComputedStyle(document.documentElement);
    const bg = cs.getPropertyValue('--bg').trim() || '#141312';
    const textColor = cs.getPropertyValue('--text').trim() || '#E8E6E3';
    const text2Color = cs.getPropertyValue('--text2').trim() || '#9C9893';
    const gridColor = cs.getPropertyValue('--border-10').trim() || 'rgba(255,255,255,0.10)';
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, offscreen.width, offscreen.height);

    const color = ACTIVE_COLOR;
    const singleData = datasets[datasetIndex]?.data ?? [];

    const bgFillPlugin = {
      id: 'bgFill',
      beforeDraw(chart: ChartJS) {
        const c = chart.ctx;
        c.save();
        c.fillStyle = bg;
        c.fillRect(0, 0, chart.width, chart.height);
        c.restore();
      },
    };

    const tempChart = new ChartJS(offscreen, {
      type: 'radar',
      plugins: [bgFillPlugin],
      data: {
        labels,
        datasets: [
          {
            label: molName,
            data: singleData,
            borderColor: color,
            backgroundColor: color + '50',
            borderWidth: 2,
            pointRadius: 4,
            pointBackgroundColor: color,
          },
        ],
      },
      options: {
        responsive: false,
        animation: false,
        plugins: {
          legend: {
            display: true,
            labels: { color: textColor, font: { size: 14, family: 'Geist, sans-serif' } },
          },
          tooltip: { enabled: false },
        },
        scales: {
          r: {
            grid: { color: gridColor },
            angleLines: { color: gridColor },
            pointLabels: { color: text2Color, font: { size: 14, family: 'Geist, sans-serif' } },
            ticks: {
              color: text2Color,
              backdropColor: 'transparent',
              stepSize: 0.25,
              maxTicksLimit: 5,
            },
            suggestedMin: 0,
            suggestedMax: 1.0,
          },
        },
      },
    });

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const url = offscreen.toDataURL('image/png');
        tempChart.destroy();
        const safeName = molName.replace(/[^a-zA-Z0-9_-]/g, '_');
        const a = document.createElement('a');
        a.href = url;
        a.download = `${safeName}_radar.png`;
        a.click();
      });
    });
  }

  return (
    <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="text-[14px] font-medium text-[var(--text-heading)]">Property Radar</h3>
          <p className="text-[12px] text-[var(--text2)] mt-0.5">
            MW, LogP, HBD, HBA, TPSA, and RotB scaled to Lipinski/Veber limits (1.0 = limit); Fsp³ scaled to [0, 1].
          </p>
        </div>
        <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-[var(--bg)] border border-[var(--border-10)] shrink-0">
          {([
            { id: 'all' as FilterMode, label: 'All' },
            { id: 'pareto' as FilterMode, label: 'Pareto' },
            { id: 'starred' as FilterMode, label: 'Starred' },
          ] as const).map(({ id, label }) => {
            const isActive = filterMode === id;
            const count =
              id === 'pareto'
                ? molecules.filter((m) => m.paretoRank === 1).length
                : id === 'starred'
                  ? shortlist?.size ?? 0
                  : molecules.length;
            const disabled = count === 0 && id !== 'all';
            return (
              <button
                key={id}
                type="button"
                onClick={() => !disabled && setFilterMode(id)}
                disabled={disabled}
                className={`h-7 px-2.5 rounded-md text-[11px] font-medium transition-all whitespace-nowrap tabular-nums ${
                  isActive
                    ? ACTIVE_PILL_CLASS
                    : disabled
                      ? 'text-text2/40 cursor-not-allowed'
                      : 'text-[var(--text2)] hover:text-[var(--text)]'
                }`}
              >
                {label}
                {count > 0 && id !== 'all' ? ` (${count})` : ''}
              </button>
            );
          })}
        </div>
      </div>

      {visibleWithIdx.length === 0 ? (
        <div className="h-[240px] flex items-center justify-center text-[12px] text-[var(--text2)]">
          No molecules match the selected filter.
        </div>
      ) : (
        <div className="w-full h-[420px]">
          <Radar
            data={{ labels, datasets }}
            options={{
              responsive: true,
              maintainAspectRatio: false,
              animation: { duration: 300 },
              plugins: {
                legend: { display: false },
                tooltip: {
                  callbacks: {
                    label: (ctx) => {
                      const mol = visibleWithIdx[ctx.datasetIndex]?.m;
                      const axis = AXES[ctx.dataIndex];
                      if (!mol || !axis) return '';
                      const val = mol.props[axis.key];
                      const formatted = typeof val === 'number' ? val.toFixed(axis.key === 'FrCSP3' ? 2 : 1) : String(val);
                      return `${mol.name.replace(/_/g, ' ')}: ${axis.label} = ${formatted}`;
                    },
                  },
                },
              },
              scales: {
                r: {
                  grid: { color: 'rgba(255,255,255,0.10)' },
                  angleLines: { color: 'rgba(255,255,255,0.10)' },
                  pointLabels: { color: '#E8E6E3', font: { size: 13, family: 'Geist, sans-serif' } },
                  ticks: {
                    z: 10,
                    color: 'rgba(232,230,227,0.72)',
                    backdropColor: 'transparent',
                    stepSize: 0.25,
                    maxTicksLimit: 5,
                    display: true,
                    font: { family: 'Geist Mono, monospace', size: 10 },
                  },
                  suggestedMin: 0,
                  suggestedMax: 1.0,
                },
              },
            }}
          />
        </div>
      )}

      <div className="mt-3 max-h-[140px] overflow-y-auto custom-scrollbar flex flex-wrap gap-x-4 gap-y-1.5">
        {visibleWithIdx.map(({ m, origIdx }, datasetIndex) => {
          const isSelected = selectedMolIdx === origIdx;
          return (
            <div
              key={origIdx}
              className={`flex items-center gap-1.5 group cursor-pointer rounded-md px-1.5 py-0.5 -mx-1 transition-colors ${
                isSelected ? 'bg-accent/15' : 'hover:bg-[var(--surface2)]'
              }`}
              onClick={() => setSelectedMolIdx?.(isSelected ? null : origIdx)}
            >
              <span
                className="w-2.5 h-2.5 rounded-sm flex-shrink-0"
                style={{ backgroundColor: SERIES_COLORS[origIdx % SERIES_COLORS.length] }}
              />
              <span className={`text-[11px] ${isSelected ? 'text-[var(--text-heading)] font-medium' : 'text-[var(--text2)]'}`}>
                {m.name.replace(/_/g, ' ')}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  downloadMoleculeRadar(origIdx, m.name, datasetIndex);
                }}
                title={`Download ${m.name} radar as PNG`}
                aria-label={`Download ${m.name} radar chart`}
                className="ml-0.5 sm:opacity-0 sm:group-hover:opacity-100 flex items-center justify-center w-5 h-5 rounded text-[var(--text2)] hover:text-[var(--accent-fg)] transition-all focus:opacity-100"
              >
                <DownloadIcon size={10} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default React.memo(RadarView);
