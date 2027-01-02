import React, { useState, useMemo, lazy, Suspense } from 'react';
import { Download } from 'lucide-react';
import type { Molecule, ParetoObjective } from '../../utils/types';
import type { FDADrug } from '../../utils/fda_reference';
import {
  buildStatsSummaryCsv,
  computeSeriesHealth,
  describeSeries,
  formatStatValue,
  getMolNumericValue,
  mannWhitneyU,
  type StatsSummaryRow,
} from '../../utils/seriesStats';
import HistogramView from './HistogramView';

const BoxPlotView = lazy(() => import('./BoxPlotView'));
const CorrelationView = lazy(() => import('./CorrelationView'));

interface StatisticsViewProps {
  molecules: Molecule[];
  customPropNames?: string[];
  paretoObjectives?: ParetoObjective[];
  selectedMolIdx?: number | null;
  setSelectedMolIdx?: (idx: number | null) => void;
  fdaData?: FDADrug[] | null;
}

const SUMMARY_CORE_PROPS = ['MW', 'LogP', 'LogD74', 'LogS', 'TPSA', 'QED', 'HBD', 'HBA', 'RotBonds', 'FrCSP3'] as const;

const SUB_TABS = [
  { id: 'distributions', label: 'Distributions' },
  { id: 'boxplots', label: 'Pareto vs Rest' },
  { id: 'correlations', label: 'Correlations' },
] as const;

type SubTab = (typeof SUB_TABS)[number]['id'];

const ACTIVE_PILL_CLASS =
  'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]';

const StatisticsView = React.memo(function StatisticsView({
  molecules,
  customPropNames = [],
  paretoObjectives = [],
  selectedMolIdx = null,
  setSelectedMolIdx,
  fdaData = null,
}: StatisticsViewProps) {
  const [subTab, setSubTab] = useState<SubTab>('distributions');

  const health = useMemo(() => computeSeriesHealth(molecules), [molecules]);
  const medianQed = useMemo(() => {
    const qeds = molecules
      .map((m) => getMolNumericValue(m, 'QED'))
      .filter((v): v is number => v !== null);
    return describeSeries(qeds)?.median ?? null;
  }, [molecules]);

  const handleExportCsv = () => {
    const keys = Array.from(new Set([...SUMMARY_CORE_PROPS, ...customPropNames]));
    const rows: StatsSummaryRow[] = [];
    for (const key of keys) {
      const allVals: number[] = [];
      const frontVals: number[] = [];
      const restVals: number[] = [];
      for (const m of molecules) {
        const val = getMolNumericValue(m, key);
        if (val === null) continue;
        allVals.push(val);
        if (m.paretoRank === 1) frontVals.push(val);
        else restVals.push(val);
      }
      const stats = describeSeries(allVals);
      if (!stats) continue;
      const frontStats = describeSeries(frontVals);
      const restStats = describeSeries(restVals);
      const mwu = frontVals.length >= 2 && restVals.length >= 2 ? mannWhitneyU(frontVals, restVals) : null;
      rows.push({
        property: key,
        n: stats.n,
        mean: stats.mean,
        std: stats.std,
        min: stats.min,
        q1: stats.q1,
        median: stats.median,
        q3: stats.q3,
        max: stats.max,
        front1Median: frontStats?.median ?? null,
        restMedian: restStats?.median ?? null,
        cliffsDelta: mwu?.cliffsDelta ?? null,
        mwuPValue: mwu?.pValue ?? null,
      });
    }
    const csv = buildStatsSummaryCsv(rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'paretomol-stats.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  if (molecules.length === 0) {
    return (
      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-12 text-center">
        <p className="text-[var(--text2)] text-[13px]">Load molecules to inspect series statistics.</p>
      </div>
    );
  }

  const isSingleMol = molecules.length < 2;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5">
        <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg px-3.5 py-3 flex flex-col justify-between">
          <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.06em] text-[var(--text2)]">
            <span>Pareto Front</span>
            <span className="font-mono tabular-nums text-[var(--yellow)]">{health.paretoPct}%</span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
            <span className="text-[19px] font-mono font-semibold text-[var(--text-heading)]">
              {health.paretoCount}
            </span>
            <span className="text-[12px] font-mono text-[var(--text2)]">/ {health.total}</span>
          </div>
          <div className="mt-2 h-[3px] w-full rounded-full bg-[var(--border-5)] overflow-hidden">
            <div
              className="h-full rounded-full bg-[var(--yellow)] transition-all duration-300"
              style={{ width: `${Math.max(health.paretoPct, health.paretoCount > 0 ? 4 : 0)}%` }}
            />
          </div>
        </div>

        <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg px-3.5 py-3 flex flex-col justify-between">
          <div className="text-[10px] uppercase tracking-[0.06em] text-[var(--text2)]">Drug-likeness</div>
          <div className="mt-1.5 grid grid-cols-3 gap-1.5 text-[11px] font-mono tabular-nums">
            <div>
              <div className="text-[9px] text-[var(--text2)]">Ro5</div>
              <div className={health.filters.lipinski.pct >= 75 ? 'text-[var(--status-pass)] font-medium' : 'text-[var(--text-heading)]'}>
                {health.filters.lipinski.pct}%
              </div>
            </div>
            <div>
              <div className="text-[9px] text-[var(--text2)]">Veber</div>
              <div className={health.filters.veber.pct >= 75 ? 'text-[var(--status-pass)] font-medium' : 'text-[var(--text-heading)]'}>
                {health.filters.veber.pct}%
              </div>
            </div>
            <div>
              <div className="text-[9px] text-[var(--text2)]">Lead</div>
              <div className={health.filters.leadlike.pct >= 50 ? 'text-[var(--status-pass)] font-medium' : 'text-[var(--text-heading)]'}>
                {health.filters.leadlike.pct}%
              </div>
            </div>
          </div>
        </div>

        <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg px-3.5 py-3 flex flex-col justify-between">
          <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.06em] text-[var(--text2)]">
            <span>Diversity</span>
            <span className="font-mono text-text2/80 whitespace-nowrap">1 − Tanimoto</span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
            <span className="text-[19px] font-mono font-semibold text-[var(--text-heading)]">
              {isSingleMol ? '—' : health.diversity.toFixed(2)}
            </span>
            <span className="text-[11px] text-[var(--text2)] truncate">
              {isSingleMol ? 'Single compound' : health.diversityLabel}
            </span>
          </div>
        </div>

        <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg px-3.5 py-3 flex flex-col justify-between">
          <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.06em] text-[var(--text2)]">
            <span>Median QED</span>
            <span className="font-mono tabular-nums text-text2/80">
              {paretoObjectives.length} obj{paretoObjectives.length === 1 ? '' : 's'}
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
            <span
              className={`text-[19px] font-mono font-semibold ${
                medianQed !== null && medianQed >= 0.5 ? 'text-[var(--status-pass)]' : 'text-[var(--text-heading)]'
              }`}
            >
              {medianQed !== null ? formatStatValue(medianQed) : '—'}
            </span>
            <span className="text-[11px] text-[var(--text2)] truncate">
              {fdaData ? `FDA ref (${fdaData.length})` : 'Drug-likeness'}
            </span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-[var(--bg)] border border-[var(--border-10)] overflow-x-auto max-w-full">
          {SUB_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`h-7 px-3 rounded-md text-[12px] font-medium transition-all whitespace-nowrap ${
                subTab === t.id
                  ? ACTIVE_PILL_CLASS
                  : 'text-[var(--text2)] hover:text-[var(--text)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          className="h-7 px-2.5 rounded-md inline-flex items-center gap-1.5 text-[11px] font-medium border border-[var(--border-10)] bg-[var(--surface2)] text-[var(--text)] hover:border-[var(--border-20)] hover:text-[var(--text-heading)] transition-colors whitespace-nowrap shrink-0"
          title="Download descriptive statistics, Cliff's δ, and Mann–Whitney U p-values as CSV"
        >
          <Download size={12} />
          Export CSV
        </button>
      </div>

      <Suspense fallback={<div className="h-64 flex items-center justify-center text-[var(--text2)] text-[13px]">Loading…</div>}>
        {subTab === 'distributions' && (
          <HistogramView
            molecules={molecules}
            customPropNames={customPropNames}
            paretoObjectives={paretoObjectives}
            selectedMolIdx={selectedMolIdx}
            setSelectedMolIdx={setSelectedMolIdx}
            fdaData={fdaData}
          />
        )}
        {subTab === 'boxplots' && (
          <BoxPlotView
            molecules={molecules}
            customPropNames={customPropNames}
            paretoObjectives={paretoObjectives}
            selectedMolIdx={selectedMolIdx}
            setSelectedMolIdx={setSelectedMolIdx}
          />
        )}
        {subTab === 'correlations' && (
          <CorrelationView
            molecules={molecules}
            customPropNames={customPropNames}
            paretoObjectives={paretoObjectives}
            selectedMolIdx={selectedMolIdx}
            setSelectedMolIdx={setSelectedMolIdx}
          />
        )}
      </Suspense>
    </div>
  );
});

export default StatisticsView;
