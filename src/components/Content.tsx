import { useState, useEffect, useRef, useDeferredValue, startTransition, lazy, Suspense } from 'react';
import { Check, Copy, X } from 'lucide-react';
import type { Molecule, FormulaColumn, ParetoObjective } from '../utils/types';
import { getInitialTabFromUrl } from '../utils/share';
import { exportViewAsSVG } from '../utils/export';
import { composeViewCanvases, copyCanvasAsPng } from '../utils/chartImage';
import { useFDAReference } from '../hooks/useFDAReference';
import { VIEW_GROUPS, groupOfView, viewsInGroup, resolveViewId } from '../utils/views';
import { ChartSkeleton, TableSkeleton, CanvasSkeleton, CardSkeleton, DeferredOverlay } from './Skeleton';
import { ShortlistTrigger, ShortlistPanel } from './Shortlist';
import PinnedCandidates from './PinnedCandidates';
import type { Constraints } from '../utils/decisionModel';

const CHART_TABS = new Set(['pareto', 'egg', 'radar', 'parallel', 'chemspace', 'statistics', 'mpo', 'scaffolds']);
const FDA_REF_TABS = new Set(['pareto', 'egg', 'statistics']);

import LandingPage from './LandingPage';
const ParetoView = lazy(() => import('./views/ParetoView'));
const ScoringView = lazy(() => import('./views/ScoringView'));
const ParallelView = lazy(() => import('./views/ParallelView'));
const CompareView = lazy(() => import('./views/CompareView'));
const RadarView = lazy(() => import('./views/RadarView'));
const TableView = lazy(() => import('./views/TableView'));
const EggView = lazy(() => import('./views/EggView'));
const SimilarityMatrixView = lazy(() => import('./views/SimilarityMatrixView'));
const ActivityCliffsView = lazy(() => import('./views/ActivityCliffsView'));
const MPOView = lazy(() => import('./views/MPOView'));
const ScaffoldView = lazy(() => import('./views/ScaffoldView'));
const TargetView = lazy(() => import('./views/TargetView'));
const ChemSpaceView = lazy(() => import('./views/ChemSpaceView'));
const ADMETAIView = lazy(() => import('./views/ADMETAIView'));
const StatisticsView = lazy(() => import('./views/StatisticsView'));
const MakeabilityView = lazy(() => import('./views/MakeabilityView'));

export default function Content({
  molecules, compareIndices, selectedMolIdx, setSelectedMolIdx, hoveredMolIdx, setHoveredMolIdx,
  exportContainerRef, setCompareIndices, isInitialLoading, customPropNames = [], paretoObjectives = [],
  onADMETPredictions, onMergeCustomProps, onComputeMakeability, onCheckBuyability, onCheckAvailability, onFetchLivePrices, onExportScores,
  onLoadExample, onLoadFlagship, onFocusInput, onOpenParetoADMET,
  activeTab: activeTabProp, setActiveTab: setActiveTabProp, showFDARef: showFDARefProp, setShowFDARef: setShowFDARefProp,
  onToast, shortlist, toggleShortlist, formulaColumns, setFormulaColumns,
  setParetoObjectives, constraints = {}, setConstraints, frontDepth = 1, setFrontDepth,
  excludedBy = {}, excludedCount = 0, pinned, togglePin, clearPins,
  substructureFilter = '', setSubstructureFilter,
  proteinOverlayRequest = null, onConsumeProteinOverlay,
  onOpenAnalog,
}: {
  molecules: Molecule[];
  compareIndices: number[];
  selectedMolIdx: number | null;
  setSelectedMolIdx?: (idx: number | null) => void;
  hoveredMolIdx?: number | null;
  setHoveredMolIdx?: (idx: number | null) => void;
  exportContainerRef?: React.RefObject<HTMLDivElement | null>;
  setCompareIndices?: React.Dispatch<React.SetStateAction<number[]>>;
  isInitialLoading?: boolean;
  customPropNames?: string[];
  paretoObjectives?: ParetoObjective[];
  onADMETPredictions?: (predictions: Map<string, Record<string, number>>) => void;
  onMergeCustomProps?: (
    updates: Map<string, Record<string, number>>,
    objectiveSpecs?: Array<{ key: string; direction: 'min' | 'max' }>,
  ) => void;
  onComputeMakeability?: () => Promise<{ sa: number; ra: number; sc: number; total: number }>;
  onCheckBuyability?: () => Promise<{ resolved: number; buyable: number; total: number }>;
  onCheckAvailability?: () => Promise<{ inZinc: number; total: number }>;
  onFetchLivePrices?: () => Promise<{ priced: number; total: number }>;
  onExportScores?: () => void;
  onLoadExample?: (key: string) => void;
  onLoadFlagship?: () => void;
  onFocusInput?: () => void;
  onOpenParetoADMET?: () => void;
  activeTab?: string;
  setActiveTab?: (tab: string) => void;
  showFDARef?: boolean;
  setShowFDARef?: (v: boolean | ((prev: boolean) => boolean)) => void;
  onToast?: (msg: string) => void;
  shortlist?: Set<number>;
  toggleShortlist?: (idx: number) => void;
  formulaColumns?: FormulaColumn[];
  setFormulaColumns?: (cols: FormulaColumn[]) => void;
  setParetoObjectives?: (o: ParetoObjective[]) => void;
  constraints?: Constraints;
  setConstraints?: (c: Constraints) => void;
  frontDepth?: number;
  setFrontDepth?: (d: number) => void;
  excludedBy?: Record<string, number>;
  excludedCount?: number;
  pinned?: Set<number>;
  togglePin?: (idx: number) => void;
  clearPins?: () => void;
  substructureFilter?: string;
  setSubstructureFilter?: (s: string) => void;
  proteinOverlayRequest?: { smiles: string; nonce: number } | null;
  onConsumeProteinOverlay?: () => void;
  onOpenAnalog?: (molIdx: number, growHint?: { hint: string; preferredElement?: string }) => void;
}) {
  const initialTab = resolveViewId(getInitialTabFromUrl()) ?? 'pareto';
  const [localActiveTab, setLocalActiveTabRaw] = useState(initialTab);
  const setLocalActiveTab = (tab: string) => startTransition(() => setLocalActiveTabRaw(tab));
  const activeTab = activeTabProp ?? localActiveTab;
  const setActiveTab = setActiveTabProp ?? setLocalActiveTab;
  const deferredMolecules = useDeferredValue(molecules);
  const [localShowFDARef, setLocalShowFDARef] = useState(false);
  const showFDARef = showFDARefProp ?? localShowFDARef;
  const setShowFDARef = setShowFDARefProp ?? setLocalShowFDARef;
  const fdaData = useFDAReference(showFDARef);
  const [shortlistOpen, setShortlistOpen] = useState(false);
  const [copiedChart, setCopiedChart] = useState(false);

  // Remember last visited view per group so switching groups feels natural.
  const lastViewByGroupRef = useRef<Record<string, string>>({});
  useEffect(() => {
    lastViewByGroupRef.current[groupOfView(activeTab)] = activeTab;
  }, [activeTab]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const keepParetoAdmet = params.has('paretoadmet');
    params.delete('paretoadmet');
    if (activeTab !== 'pareto') params.set('tab', activeTab);
    else params.delete('tab');
    const rest = params.toString();
    const query = keepParetoAdmet ? (rest ? `paretoadmet&${rest}` : 'paretoadmet') : rest;
    window.history.replaceState(null, '', window.location.pathname + (query ? '?' + query : ''));
  }, [activeTab]);

  if (molecules.length === 0) {
    if (isInitialLoading) {
      return (
        <div className="flex flex-col items-center justify-center h-full text-[var(--text2)] text-center gap-3">
          <div className="w-5 h-5 border-2 border-accent/30 border-t-[var(--accent)] rounded-full animate-spin" />
          <p className="text-[13px]">Loading molecules…</p>
        </div>
      );
    }
    return (
      <div className="h-full overflow-y-auto custom-scrollbar">
        <LandingPage
          onLoadExample={onLoadExample}
          onLoadFlagship={onLoadFlagship}
          onFocusInput={onFocusInput}
          onOpenParetoADMET={onOpenParetoADMET}
        />
      </div>
    );
  }

  const activeGroup = groupOfView(activeTab);
  const subViews = viewsInGroup(activeGroup);
  const showFdaToggle = FDA_REF_TABS.has(activeTab);
  const showChartExports = CHART_TABS.has(activeTab);
  const shortlistCount = shortlist?.size ?? 0;

  return (
    <div className="p-4 md:px-6 md:py-4 overflow-y-auto h-full custom-scrollbar">
      {pinned && togglePin && clearPins && (
        <PinnedCandidates
          molecules={molecules}
          pinned={pinned}
          togglePin={togglePin}
          clearPins={clearPins}
          objectives={paretoObjectives}
          onSelectMolecule={setSelectedMolIdx ? (idx) => setSelectedMolIdx(idx) : undefined}
        />
      )}

      {/* Mobile-only 5-group switcher (desktop tabs live centered in Header) */}
      <nav aria-label="Mobile workspace sections" className="md:hidden mb-3 flex items-center gap-0.5 overflow-x-auto pb-1 border-b border-[var(--border-5)]">
        {VIEW_GROUPS.map((grp) => {
          const isActive = grp.id === activeGroup;
          return (
            <button
              key={grp.id}
              type="button"
              onClick={() => setActiveTab(lastViewByGroupRef.current[grp.id] ?? grp.defaultView)}
              className={`h-8 px-1.5 rounded-lg text-[11.5px] font-medium whitespace-nowrap transition-colors shrink-0 ${
                isActive
                  ? 'bg-[var(--surface2)] text-[var(--text-heading)]'
                  : 'text-[var(--text2)] hover:text-[var(--text)]'
              }`}
            >
              {grp.label}
            </button>
          );
        })}
      </nav>

      {/* Single unified contextual bar: sub-view segmented rail + contextual actions */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 min-h-[36px]">
        <div className="flex items-center gap-2 min-w-0">
          {subViews.length > 1 ? (
            <div className="inline-flex flex-wrap items-center h-auto min-h-[32px] p-0.5 rounded-lg bg-[var(--surface)] border border-[var(--border-10)]">
              {subViews.map((v) => {
                const isActive = activeTab === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setActiveTab(v.id)}
                    title={v.hint}
                    className={`h-7 px-3 rounded-md text-[12px] font-medium transition-all duration-150 whitespace-nowrap active:scale-[0.98] ${
                      isActive
                        ? 'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]'
                        : 'text-[var(--text2)] hover:text-[var(--text)]'
                    }`}
                  >
                    {v.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <span className="text-[13px] font-medium text-[var(--text-heading)] tracking-[-0.01em]">
              {subViews[0]?.label ?? VIEW_GROUPS.find((g) => g.id === activeGroup)?.label}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text2)]">
          <ShortlistTrigger
            count={shortlistCount}
            isOpen={shortlistOpen}
            onToggle={() => setShortlistOpen((v) => !v)}
          />
          {selectedMolIdx != null && molecules[selectedMolIdx] && (
            <span className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[var(--surface2)] border border-[var(--border-10)] text-[var(--text-heading)] text-[11.5px] font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent2)] shrink-0" />
              <span className="truncate max-w-[120px]" title={molecules[selectedMolIdx].name.replace(/_/g, ' ')}>{molecules[selectedMolIdx].name.replace(/_/g, ' ')}</span>
              <button
                type="button"
                onClick={() => setSelectedMolIdx?.(null)}
                className="text-[var(--text2)] hover:text-[var(--text-heading)] transition-colors"
                title="Deselect molecule"
                aria-label="Deselect molecule"
              >
                <X size={11} />
              </button>
            </span>
          )}
          {showFdaToggle && (
            <label
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-[var(--border-10)] bg-[var(--surface)] cursor-pointer select-none hover:border-[var(--border-20)] transition-colors"
              title="Overlay approved oral drug reference data"
            >
              <span className="text-[11.5px] text-[var(--text2)] whitespace-nowrap">FDA ref</span>
              <button
                type="button"
                role="switch"
                aria-label="Overlay FDA reference drugs"
                aria-checked={showFDARef}
                onClick={() => setShowFDARef((v) => !v)}
                className={`relative w-7 h-4 rounded-full transition-colors ${showFDARef ? 'bg-[var(--accent)]' : 'bg-[var(--border-20)]'}`}
              >
                <span className={`absolute top-0.5 left-0.5 w-3 h-3 rounded-full bg-white shadow-sm transition-transform duration-150 ${showFDARef ? 'translate-x-3' : 'translate-x-0'}`} />
              </button>
              {fdaData && showFDARef && (
                <span className="text-[10px] font-mono text-[var(--text2)]">({fdaData.length})</span>
              )}
            </label>
          )}
          {showChartExports && (
            <div className="inline-flex items-center h-8 p-0.5 rounded-lg border border-[var(--border-10)] bg-[var(--surface)]">
              <button
                type="button"
                onClick={async () => {
                  const container = exportContainerRef?.current;
                  const out = container ? composeViewCanvases(container, { watermark: 'paretomol.com' }) : null;
                  if (!out) { onToast?.('No chart to copy on this tab'); return; }
                  const ok = await copyCanvasAsPng(out);
                  if (!ok) {
                    onToast?.('Clipboard image copy blocked. Use PNG download');
                    return;
                  }
                  setCopiedChart(true);
                  setTimeout(() => setCopiedChart(false), 1500);
                  onToast?.('Chart PNG copied to clipboard');
                }}
                title="Copy chart PNG to clipboard"
                className="inline-flex items-center gap-1 h-7 px-2.5 text-[11.5px] font-medium text-[var(--text2)] rounded-md hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors whitespace-nowrap"
              >
                {copiedChart ? <Check size={12} className="text-[var(--green)]" /> : <Copy size={12} />}
                <span>{copiedChart ? 'Copied' : 'Copy'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const container = exportContainerRef?.current;
                  if (!container || !exportViewAsSVG(container, `paretomol-${activeTab}.svg`)) {
                    onToast?.('Nothing to export as SVG on this tab');
                    return;
                  }
                  onToast?.('SVG exported');
                }}
                title="Download view as editable SVG"
                className="inline-flex items-center h-7 px-2.5 text-[11.5px] font-medium text-[var(--text2)] rounded-md hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors whitespace-nowrap"
              >
                SVG
              </button>
              <button
                type="button"
                onClick={() => {
                  const container = exportContainerRef?.current;
                  const out = container ? composeViewCanvases(container, { watermark: 'paretomol.com' }) : null;
                  if (!out) { onToast?.('No chart to export on this tab'); return; }
                  out.toBlob((blob) => {
                    if (!blob) return;
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `paretomol-${activeTab}.png`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }, 'image/png');
                }}
                title="Download chart as PNG"
                className="inline-flex items-center h-7 px-2.5 text-[11.5px] font-medium text-[var(--text2)] rounded-md hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors whitespace-nowrap"
              >
                PNG
              </button>
            </div>
          )}
        </div>
      </div>

      {shortlistOpen && shortlistCount > 0 && (
        <ShortlistPanel
          molecules={molecules}
          shortlist={shortlist ?? new Set()}
          toggleShortlist={toggleShortlist ?? (() => {})}
          setSelectedMolIdx={setSelectedMolIdx}
          onToast={onToast}
        />
      )}

      {/* Active view */}
      <div className="view-container relative animate-fade-in" key={activeTab} ref={exportContainerRef}>
        <DeferredOverlay isStale={deferredMolecules !== molecules} />
        <Suspense fallback={<SuspenseFallback tab={activeTab} />}>
          {activeTab === 'pareto' && (
            <ParetoView
              molecules={deferredMolecules}
              onSelectMolecule={setSelectedMolIdx ? (idx) => setSelectedMolIdx(idx) : undefined}
              selectedMolIdx={selectedMolIdx}
              hoveredMolIdx={hoveredMolIdx}
              onHoverMolecule={setHoveredMolIdx}
              fdaData={fdaData ?? undefined}
              customPropNames={customPropNames}
              paretoObjectives={paretoObjectives}
              setParetoObjectives={setParetoObjectives}
              constraints={constraints}
              setConstraints={setConstraints}
              frontDepth={frontDepth}
              setFrontDepth={setFrontDepth}
              excludedBy={excludedBy}
              excludedCount={excludedCount}
              pinned={pinned}
              onTogglePin={togglePin}
            />
          )}
          {activeTab === 'admet-ai' && (
            <ADMETAIView
              molecules={deferredMolecules}
              selectedMolIdx={selectedMolIdx}
              setSelectedMolIdx={setSelectedMolIdx}
              onPredictionsReady={onADMETPredictions}
            />
          )}
          {activeTab === 'egg' && (
            <EggView
              molecules={deferredMolecules}
              selectedMolIdx={selectedMolIdx}
              setSelectedMolIdx={setSelectedMolIdx}
              hoveredMolIdx={hoveredMolIdx}
              fdaData={fdaData ?? undefined}
            />
          )}
          {activeTab === 'table' && (
            <TableView
              molecules={deferredMolecules}
              selectedMolIdx={selectedMolIdx}
              setSelectedMolIdx={setSelectedMolIdx}
              hoveredMolIdx={hoveredMolIdx}
              onHoverMolecule={setHoveredMolIdx}
              customPropNames={customPropNames}
              formulaColumns={formulaColumns}
              setFormulaColumns={setFormulaColumns}
              paretoObjectives={paretoObjectives}
            />
          )}
          {activeTab === 'makeability' && (
            <MakeabilityView
              molecules={deferredMolecules}
              selectedMolIdx={selectedMolIdx}
              setSelectedMolIdx={setSelectedMolIdx}
              onComputeScores={onComputeMakeability}
              onCheckBuyability={onCheckBuyability}
              onCheckAvailability={onCheckAvailability}
              onFetchLivePrices={onFetchLivePrices}
              onExportScores={onExportScores}
            />
          )}
          {activeTab === 'radar' && <RadarView molecules={deferredMolecules} selectedMolIdx={selectedMolIdx} setSelectedMolIdx={setSelectedMolIdx} shortlist={shortlist} />}
          {activeTab === 'scaffolds' && (
            <ScaffoldView
              molecules={deferredMolecules}
              selectedMolIdx={selectedMolIdx}
              setSelectedMolIdx={setSelectedMolIdx}
              paretoObjectives={paretoObjectives}
              substructureFilter={substructureFilter}
              onSetSubstructureFilter={setSubstructureFilter}
              onComparePair={setCompareIndices ? (i, j) => { setCompareIndices([i, j]); setActiveTab('compare'); } : undefined}
            />
          )}
          {activeTab === 'paretoprotein' && (
            <TargetView
              molecules={deferredMolecules}
              selectedMolIdx={selectedMolIdx}
              setSelectedMolIdx={setSelectedMolIdx}
              onMergeCustomProps={onMergeCustomProps}
              onToast={onToast}
              overlayRequest={proteinOverlayRequest}
              onConsumeOverlayRequest={onConsumeProteinOverlay}
              onOpenAnalog={onOpenAnalog}
            />
          )}
          {activeTab === 'chemspace' && (
            <ChemSpaceView
              molecules={deferredMolecules}
              selectedMolIdx={selectedMolIdx}
              setSelectedMolIdx={setSelectedMolIdx}
              customPropNames={customPropNames}
            />
          )}
          {activeTab === 'scoring' && <ScoringView molecules={deferredMolecules} selectedMolIdx={selectedMolIdx} setSelectedMolIdx={setSelectedMolIdx} />}
          {activeTab === 'mpo' && <MPOView molecules={deferredMolecules} selectedMolIdx={selectedMolIdx} setSelectedMolIdx={setSelectedMolIdx} />}
          {activeTab === 'cliffs' && <ActivityCliffsView molecules={deferredMolecules} onComparePair={setCompareIndices ? (i, j) => { setCompareIndices([i, j]); setActiveTab('compare'); } : undefined} />}
          {activeTab === 'compare' && <CompareView molecules={deferredMolecules} compareIndices={compareIndices} setCompareIndices={setCompareIndices} />}
          {activeTab === 'parallel' && <ParallelView molecules={deferredMolecules} selectedMolIdx={selectedMolIdx} setSelectedMolIdx={setSelectedMolIdx} />}
          {activeTab === 'similarity' && <SimilarityMatrixView molecules={deferredMolecules} onComparePair={setCompareIndices ? (i, j) => { setCompareIndices([i, j]); setActiveTab('compare'); } : undefined} />}
          {activeTab === 'statistics' && (
            <StatisticsView
              molecules={deferredMolecules}
              customPropNames={customPropNames}
              paretoObjectives={paretoObjectives}
              selectedMolIdx={selectedMolIdx}
              setSelectedMolIdx={setSelectedMolIdx}
              fdaData={fdaData}
            />
          )}
        </Suspense>
      </div>
    </div>
  );
}

function SuspenseFallback({ tab }: { tab: string }) {
  switch (tab) {
    case 'table':
      return <TableSkeleton />;
    case 'similarity':
    case 'chemspace':
    case 'parallel':
      return <CanvasSkeleton />;
    case 'scaffolds':
    case 'paretoprotein':
    case 'compare':
    case 'cliffs':
    case 'statistics':
    case 'makeability':
      return <CardSkeleton />;
    default:
      return <ChartSkeleton />;
  }
}
