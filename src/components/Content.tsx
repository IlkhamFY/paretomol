import { useState, useEffect, useDeferredValue, startTransition, lazy, Suspense } from 'react';
import type { Molecule, FormulaColumn, ParetoObjective } from '../utils/types';
import type { Constraints } from '../utils/decisionModel';
import { getInitialTabFromUrl } from '../utils/share';
import { exportViewAsSVG } from '../utils/export';
import { useTheme } from '../contexts/ThemeContext';
import { useFDAReference } from '../hooks/useFDAReference';
import { ChartSkeleton, TableSkeleton, CanvasSkeleton, CardSkeleton, DeferredOverlay } from './Skeleton';
import Shortlist from './Shortlist';
import PinnedCandidates from './PinnedCandidates';
import { VIEW_GROUPS, VIEWS, groupOfView, resolveViewId, viewsInGroup } from '../utils/views';
const LandingPage = lazy(() => import('./LandingPage'));

// Lazy: all views — chart.js + plugins stay out of main bundle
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
const ChemSpaceView = lazy(() => import('./views/ChemSpaceView'));
const ADMETAIView = lazy(() => import('./views/ADMETAIView'));
const StatisticsView = lazy(() => import('./views/StatisticsView'));
const MakeabilityView = lazy(() => import('./views/MakeabilityView'));

interface ContentProps {
  molecules: Molecule[];
  compareIndices: number[];
  selectedMolIdx: number | null;
  setSelectedMolIdx?: (idx: number | null) => void;
  exportContainerRef?: React.RefObject<HTMLDivElement | null>;
  setCompareIndices?: React.Dispatch<React.SetStateAction<number[]>>;
  isInitialLoading?: boolean;
  customPropNames?: string[];
  paretoObjectives?: ParetoObjective[];
  setParetoObjectives?: (o: ParetoObjective[]) => void;
  constraints?: Constraints;
  setConstraints?: (c: Constraints) => void;
  frontDepth?: number;
  setFrontDepth?: (d: number) => void;
  excludedBy?: Record<string, number>;
  excludedCount?: number;
  onADMETPredictions?: (predictions: Map<string, Record<string, number>>) => void;
  onComputeMakeability?: () => Promise<{ sa: number; ra: number; sc: number; total: number }>;
  onCheckBuyability?: () => Promise<{ resolved: number; buyable: number; total: number }>;
  onCheckAvailability?: () => Promise<{ inZinc: number; total: number }>;
  onExportScores?: () => void;
  onLoadExample?: (key: string) => void;
  onOpenSidebar?: () => void;
  onOpenParetoADMET?: () => void;
  onOpenPalette?: () => void;
  activeTab?: string;
  setActiveTab?: (tab: string) => void;
  showFDARef?: boolean;
  setShowFDARef?: (v: boolean | ((prev: boolean) => boolean)) => void;
  onToast?: (msg: string) => void;
  shortlist?: Set<number>;
  toggleShortlist?: (idx: number) => void;
  pinned?: Set<number>;
  togglePin?: (idx: number) => void;
  clearPins?: () => void;
  formulaColumns?: FormulaColumn[];
  setFormulaColumns?: (cols: FormulaColumn[]) => void;
}

export default function Content({
  molecules, compareIndices, selectedMolIdx, setSelectedMolIdx, exportContainerRef, setCompareIndices,
  isInitialLoading, customPropNames = [], paretoObjectives = [], setParetoObjectives,
  constraints = {}, setConstraints, frontDepth = 1, setFrontDepth, excludedBy = {}, excludedCount = 0,
  onADMETPredictions, onComputeMakeability, onCheckBuyability, onCheckAvailability, onExportScores,
  onLoadExample, onOpenSidebar, onOpenParetoADMET, onOpenPalette,
  activeTab: activeTabProp, setActiveTab: setActiveTabProp,
  showFDARef: showFDARefProp, setShowFDARef: setShowFDARefProp, onToast,
  shortlist, toggleShortlist, pinned, togglePin, clearPins, formulaColumns, setFormulaColumns,
}: ContentProps) {
  const [localActiveTab, setLocalActiveTabRaw] = useState(() => resolveViewId(getInitialTabFromUrl()) ?? 'pareto');
  const setLocalActiveTab = (tab: string) => startTransition(() => setLocalActiveTabRaw(tab));
  const activeTab = activeTabProp ?? localActiveTab;
  const setActiveTab = setActiveTabProp ?? setLocalActiveTab;
  const { themeVersion } = useTheme();
  const deferredMolecules = useDeferredValue(molecules);
  const [localShowFDARef, setLocalShowFDARef] = useState(false);
  const showFDARef = showFDARefProp ?? localShowFDARef;
  const setShowFDARef = setShowFDARefProp ?? setLocalShowFDARef;
  const fdaData = useFDAReference(showFDARef);
  const [shortlistOpen, setShortlistOpen] = useState(false);
  // The open group follows the active view, and pressing a group opens its
  // first view, so the two rows can never disagree about where you are.
  const [openGroup, setOpenGroup] = useState(() => groupOfView(activeTab));
  useEffect(() => { setOpenGroup(groupOfView(activeTab)); }, [activeTab]);

  // Expose activeTab changes to URL (for share link)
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
          <span className="spinner-ring" />
          <p className="text-[13px]">Loading molecules</p>
        </div>
      );
    }
    return (
      <Suspense fallback={<div className="flex items-center justify-center h-full"><span className="spinner-ring" /></div>}>
        <LandingPage
          onLoadExample={onLoadExample}
          onOpenSidebar={onOpenSidebar}
          onOpenParetoADMET={onOpenParetoADMET}
          onOpenPalette={onOpenPalette}
        />
      </Suspense>
    );
  }

  const groupViews = viewsInGroup(openGroup);

  return (
    <div className="px-4 sm:px-6 md:px-8 py-4 overflow-y-auto h-full custom-scrollbar">
      <Shortlist
        molecules={molecules}
        shortlist={shortlist ?? new Set()}
        toggleShortlist={toggleShortlist ?? (() => {})}
        setSelectedMolIdx={setSelectedMolIdx}
        onToast={onToast}
        isOpen={shortlistOpen}
        setIsOpen={setShortlistOpen}
        trailing={
          <div className="flex items-center gap-1 text-[13px] text-[var(--text2)]">
            {selectedMolIdx != null && molecules[selectedMolIdx] && (
              <>
                <span className="truncate max-w-[160px]">{molecules[selectedMolIdx].name.replace(/_/g, ' ')}</span>
                <button
                  onClick={() => setSelectedMolIdx?.(null)}
                  className="ctl-sm w-7 text-[var(--text-dim)] hover:text-[var(--text-heading)]"
                  aria-label="Deselect molecule"
                >✕</button>
              </>
            )}
            <label className="ctl-sm gap-2 cursor-pointer select-none px-2" title="Overlay FDA-approved oral drug reference data">
              <input
                type="checkbox"
                checked={showFDARef}
                onChange={() => setShowFDARef(v => !v)}
                className="w-4 h-4 accent-[var(--accent)]"
              />
              <span className="text-[13px]">FDA reference{fdaData && showFDARef ? ` (${fdaData.length})` : ''}</span>
            </label>
            <button
              onClick={() => {
                const container = exportContainerRef?.current;
                if (!container || !exportViewAsSVG(container, `paretomol-${activeTab}.svg`)) {
                  onToast?.('Nothing to export as SVG on this view');
                  return;
                }
                onToast?.('SVG exported');
              }}
              title="Download this view as an editable SVG"
              className="ctl-sm px-2 text-[13px] text-[var(--text2)] hover:text-[var(--text-heading)]"
            >
              SVG
            </button>
            <button
              onClick={() => {
                const container = exportContainerRef?.current;
                const canvases = Array.from(container?.querySelectorAll('canvas') ?? []).filter(
                  (c): c is HTMLCanvasElement => c instanceof HTMLCanvasElement && c.width > 0 && c.height > 0
                );
                if (canvases.length === 0) { onToast?.('No chart to export on this view'); return; }
                let out: HTMLCanvasElement;
                if (canvases.length === 1) {
                  out = canvases[0];
                } else {
                  const cols = 2;
                  const rows = Math.ceil(canvases.length / cols);
                  const w = Math.max(...canvases.map(c => c.width));
                  const h = Math.max(...canvases.map(c => c.height));
                  out = document.createElement('canvas');
                  out.width = cols * w; out.height = rows * h;
                  const ctx = out.getContext('2d')!;
                  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
                  ctx.fillRect(0, 0, out.width, out.height);
                  canvases.forEach((c, i) => ctx.drawImage(c, (i % cols) * w, Math.floor(i / cols) * h, w, h));
                }
                out.toBlob(blob => {
                  if (!blob) return;
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `paretomol-${activeTab}.png`;
                  a.click();
                  URL.revokeObjectURL(url);
                }, 'image/png');
              }}
              title="Download the chart on this view as PNG"
              className="ctl-sm px-2 text-[13px] text-[var(--text2)] hover:text-[var(--text-heading)]"
            >
              PNG
            </button>
          </div>
        }
      />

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

      {/* Two rows of navigation, so fifteen views never overflow one. */}
      <nav className="mb-6" aria-label="Analysis views">
        <div className="flex items-center gap-1 border-b border-[var(--ink)] overflow-x-auto no-scrollbar">
          {VIEW_GROUPS.map(g => {
            const isOpen = openGroup === g.id;
            const holdsActive = groupOfView(activeTab) === g.id;
            return (
              <button
                key={g.id}
                onClick={() => {
                  setOpenGroup(g.id);
                  if (!holdsActive) setActiveTab(viewsInGroup(g.id)[0].id);
                }}
                aria-current={holdsActive ? 'true' : undefined}
                className={`ctl px-3 text-[16px] -mb-px shrink-0 border-b-2 transition-colors ${
                  holdsActive
                    ? 'border-[var(--ink)] text-[var(--text-heading)] font-semibold'
                    : isOpen
                      ? 'border-[var(--border-20)] text-[var(--text)]'
                      : 'border-transparent text-[var(--text2)] hover:text-[var(--text-heading)]'
                }`}
              >
                {g.label}
              </button>
            );
          })}
          <span className="flex-1" />
          <span className="hidden md:inline text-[13px] text-[var(--text2)] pr-1">
            {VIEWS.length} views
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-1 pt-1">
          {groupViews.map(v => (
            <button
              key={v.id}
              onClick={() => setActiveTab(v.id)}
              aria-current={activeTab === v.id ? 'page' : undefined}
              title={v.hint}
              className={`ctl-sm px-3 text-[13px] transition-colors ${
                activeTab === v.id
                  ? 'bg-[var(--ink)] text-[var(--bg)]'
                  : 'text-[var(--text2)] hover:text-[var(--text-heading)]'
              }`}
            >
              {v.label}
            </button>
          ))}
        </div>
      </nav>

      {/* View Content, Suspense shows skeleton while lazy chunks load */}
      <div className="view-container relative" ref={exportContainerRef}>
        <DeferredOverlay isStale={deferredMolecules !== molecules} />
        <Suspense key={themeVersion} fallback={<SuspenseFallback tab={activeTab} />}>
          {activeTab === 'pareto' && (
            <ParetoView
              molecules={deferredMolecules}
              onSelectMolecule={setSelectedMolIdx ? (idx) => setSelectedMolIdx(idx) : undefined}
              selectedMolIdx={selectedMolIdx}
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
          {activeTab === 'admet-ai' && <ADMETAIView molecules={deferredMolecules} selectedMolIdx={selectedMolIdx} setSelectedMolIdx={setSelectedMolIdx} onPredictionsReady={onADMETPredictions} />}
          {activeTab === 'egg' && <EggView molecules={deferredMolecules} selectedMolIdx={selectedMolIdx} setSelectedMolIdx={setSelectedMolIdx} fdaData={fdaData ?? undefined} />}
          {activeTab === 'table' && <TableView molecules={deferredMolecules} selectedMolIdx={selectedMolIdx} setSelectedMolIdx={setSelectedMolIdx} customPropNames={customPropNames} formulaColumns={formulaColumns} setFormulaColumns={setFormulaColumns} />}
          {activeTab === 'makeability' && <MakeabilityView molecules={deferredMolecules} selectedMolIdx={selectedMolIdx} setSelectedMolIdx={setSelectedMolIdx} onComputeScores={onComputeMakeability} onCheckBuyability={onCheckBuyability} onCheckAvailability={onCheckAvailability} onExportScores={onExportScores} />}
          {activeTab === 'radar' && <RadarView molecules={deferredMolecules} selectedMolIdx={selectedMolIdx} setSelectedMolIdx={setSelectedMolIdx} shortlist={shortlist} />}
          {activeTab === 'scaffolds' && <ScaffoldView molecules={deferredMolecules} selectedMolIdx={selectedMolIdx} setSelectedMolIdx={setSelectedMolIdx} />}
          {activeTab === 'chemspace' && <ChemSpaceView molecules={deferredMolecules} selectedMolIdx={selectedMolIdx} setSelectedMolIdx={setSelectedMolIdx} />}
          {activeTab === 'scoring' && <ScoringView molecules={deferredMolecules} selectedMolIdx={selectedMolIdx} setSelectedMolIdx={setSelectedMolIdx} />}
          {activeTab === 'mpo' && <MPOView molecules={deferredMolecules} selectedMolIdx={selectedMolIdx} setSelectedMolIdx={setSelectedMolIdx} />}
          {activeTab === 'cliffs' && <ActivityCliffsView molecules={deferredMolecules} onComparePair={setCompareIndices ? (i, j) => { setCompareIndices([i, j]); setActiveTab('compare'); } : undefined} />}
          {activeTab === 'compare' && <CompareView molecules={deferredMolecules} compareIndices={compareIndices} setCompareIndices={setCompareIndices} />}
          {activeTab === 'parallel' && <ParallelView molecules={deferredMolecules} selectedMolIdx={selectedMolIdx} setSelectedMolIdx={setSelectedMolIdx} />}
          {activeTab === 'similarity' && <SimilarityMatrixView molecules={deferredMolecules} onComparePair={setCompareIndices ? (i, j) => { setCompareIndices([i, j]); setActiveTab('compare'); } : undefined} />}
          {activeTab === 'statistics' && <StatisticsView molecules={deferredMolecules} customPropNames={customPropNames} />}
        </Suspense>
      </div>
    </div>
  );
}

/** Tab-specific skeleton shown while lazy view chunk loads */
function SuspenseFallback({ tab }: { tab: string }) {
  switch (tab) {
    case 'table':
      return <TableSkeleton />;
    case 'similarity':
    case 'chemspace':
    case 'parallel':
      return <CanvasSkeleton />;
    case 'scaffolds':
    case 'compare':
    case 'cliffs':
    case 'statistics':
    case 'makeability':
      return <CardSkeleton />;
    default:
      return <ChartSkeleton />;
  }
}
