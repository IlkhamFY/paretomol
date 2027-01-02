import { useState, useEffect, useRef, useCallback, useMemo, lazy, Suspense } from 'react';
import Header from './components/Header';
import Sidebar from './components/Sidebar';
import Content from './components/Content';
import type { PaletteCommand } from './components/CommandPalette';
import { MAX_PINS } from './components/PinnedCandidates';
import type { Molecule, ParetoObjective, FormulaColumn } from './utils/types';
import { DEFAULT_PARETO_OBJECTIVES, EXAMPLES } from './utils/types';

const DocsPage = lazy(() => import('./components/DocsPage'));
const ParetoADMETPage = lazy(() => import('./components/ParetoADMETPage'));
const CopilotPanel = lazy(() => import('./components/CopilotPanel'));
const KeyboardShortcuts = lazy(() => import('./components/KeyboardShortcuts'));
const CommandPalette = lazy(() => import('./components/CommandPalette'));
const AnalogStudioModal = lazy(() => import('./components/AnalogStudioModal'));
import { parseFormula } from './utils/formula';
import { autoSave, loadAutoSession, formatSessionTime, CURRENT_SCHEMA_VERSION } from './utils/session';
import type { SerializedMolecule } from './utils/session';
import { packFingerprint, parseAndAnalyze, filterBySubstructure, computeParetoAndDominance } from './utils/chem';
import { fetchRAScore, getRascoreUrl } from './utils/rascore';
import { fetchBuyability, fetchBuyabilityBatch } from './utils/cost';
import { fetchZincPrices } from './utils/zinc';
import { fetchLiveUsdPrices, hasUserPriceConfig, livePriceFailureMessage, priceFailureMessage, type LivePriceLookup } from './utils/prices';
import { isStrictOfflineMode } from './utils/privacy';
import { applyDecisionModel } from './utils/decisionModel';
import type { Constraints } from './utils/decisionModel';
import { VIEW_IDS, resolveViewId } from './utils/views';
import { BIBTEX } from './utils/citation';

import { getInitialDemoFromUrl, getInitialPayloadFromUrl, getInitialTabFromUrl, getShareableUrl } from './utils/share';
import type { DemoPresetId } from './utils/share';
import { downloadCSV, downloadScoredCSV, downloadJSON, downloadSDF, downloadSDFPareto, downloadManifest, downloadSummaryReport } from './utils/export';
import { clearSvgCache } from './utils/chem';
import { applyPropertyFilters } from './utils/propertyFilters';

function writeParetoAdmetFlag(open: boolean) {
  const params = new URLSearchParams(window.location.search);
  params.delete('paretoadmet');
  params.delete('docs');
  const rest = params.toString();
  if (open) {
    window.history.replaceState(null, '', window.location.pathname + '?' + (rest ? `paretoadmet&${rest}` : 'paretoadmet'));
  } else {
    window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : ''));
  }
}

export default function App() {
  const [molecules, setMolecules] = useState<Molecule[]>([]);
  const [selectedMolIdx, setSelectedMolIdx] = useState<number | null>(null);
  const [hoveredMolIdx, setHoveredMolIdx] = useState<number | null>(null);
  const [focusInputNonce, setFocusInputNonce] = useState(0);
  const [substructureFocusNonce, setSubstructureFocusNonce] = useState(0);
  const [restoringSession, setRestoringSession] = useState(false);
  const [droppedFile, setDroppedFile] = useState<File | null>(null);
  const [pastedPayload, setPastedPayload] = useState<{ text: string; nonce: number } | null>(null);
  const [windowDragging, setWindowDragging] = useState(false);
  const dragDepthRef = useRef(0);
  const [compareIndices, setCompareIndices] = useState<number[]>([]);
  const [isCopilotOpen, setIsCopilotOpen] = useState(false);
  const [initialPayloadFromUrl, setInitialPayloadFromUrl] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [rdkitReady, setRdkitReady] = useState(false);
  const demoConsumedRef = useRef(false);
  const [isInitialLoading, setIsInitialLoading] = useState(() => Boolean(getInitialPayloadFromUrl() || getInitialDemoFromUrl()));
  const [customPropNames, setCustomPropNames] = useState<string[]>([]);
  const [paretoObjectives, setParetoObjectives] = useState<ParetoObjective[]>(DEFAULT_PARETO_OBJECTIVES);
  const [admetPropNames, setAdmetPropNames] = useState<string[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [docsOpen, setDocsOpen] = useState(() => new URLSearchParams(window.location.search).has('docs'));
  const [paretoAdmetOpen, setParetoAdmetOpen] = useState(() => new URLSearchParams(window.location.search).has('paretoadmet'));
  const [analogTargetIdx, setAnalogTargetIdx] = useState<number | null>(null);
  const [analogGrowHint, setAnalogGrowHint] = useState<{ hint: string; preferredElement?: string } | null>(null);
  const [proteinOverlayRequest, setProteinOverlayRequest] = useState<{ smiles: string; nonce: number } | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(380);
  const isDraggingRef = useRef(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [substructureFilter, setSubstructureFilter] = useState('');
  const [propertyFilters, setPropertyFilters] = useState<Record<string, { min: number; max: number }>>({});
  const [shortlist, setShortlist] = useState<Set<number>>(new Set());
  const toggleShortlist = useCallback((idx: number) => {
    setShortlist(prev => { const next = new Set(prev); if (next.has(idx)) next.delete(idx); else next.add(idx); return next; });
  }, []);
  const [constraints, setConstraints] = useState<Constraints>({});
  const [frontDepth, setFrontDepth] = useState<number>(1);
  const [pinned, setPinned] = useState<Set<number>>(new Set());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const togglePin = useCallback((idx: number) => {
    setPinned(prev => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else if (next.size < MAX_PINS) next.add(idx);
      return next;
    });
  }, []);
  const clearPins = useCallback(() => setPinned(new Set()), []);
  const [formulaColumns, setFormulaColumns] = useState<FormulaColumn[]>(() => {
    try {
      const saved = localStorage.getItem('paretomol_formulas') ?? localStorage.getItem('molparetolab_formulas');
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });
  const [sessionToast, setSessionToast] = useState<{ molCount: number; time: string } | null>(null);
  const sessionRestoreRef = useRef(false);

  // Persist formula columns
  useEffect(() => {
    try { localStorage.setItem('paretomol_formulas', JSON.stringify(formulaColumns)); } catch { /* storage unavailable */ }
  }, [formulaColumns]);

  // Lifted tab state so keyboard shortcuts can control it
  const [activeTab, setActiveTabRaw] = useState(() => {
    const resolved = resolveViewId(getInitialTabFromUrl());
    return resolved ?? 'pareto';
  });
  const setActiveTab = useCallback((tab: string) => setActiveTabRaw(tab), []);
  const [showFDARef, setShowFDARef] = useState(false);
  const substructureInputRef = useRef<HTMLInputElement>(null);

  // Pre-parse formula columns once (not per-molecule)
  const parsedFormulas = useMemo(() =>
    formulaColumns.map(fc => {
      try {
        return { ...fc, fn: parseFormula(fc.expr) };
      } catch {
        return { ...fc, fn: null };
      }
    }),
  [formulaColumns]);

  // Apply formula columns to molecules
  const moleculesWithFormulas = useMemo(() => {
    if (parsedFormulas.length === 0) return molecules;
    return molecules.map(m => {
      const vars: Record<string, number> = { ...m.props, ...m.customProps };
      const newCustom = { ...m.customProps };
      for (const fc of parsedFormulas) {
        try {
          newCustom[fc.name] = fc.fn ? fc.fn(vars) : NaN;
        } catch {
          newCustom[fc.name] = NaN;
        }
      }
      return { ...m, customProps: newCustom };
    });
  }, [molecules, parsedFormulas]);

  // All custom prop names (including formula columns)
  const allCustomPropNames = useMemo(() => {
    const names = [...customPropNames];
    for (const fc of formulaColumns) {
      if (!names.includes(fc.name)) names.push(fc.name);
    }
    return names;
  }, [customPropNames, formulaColumns]);

  // Session auto-save (debounced 2s)
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (molecules.length === 0) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      const serialized: SerializedMolecule[] = molecules.map(m => ({
        name: m.name,
        smiles: m.smiles,
        formula: m.formula,
        fingerprint: m.fingerprint,
        props: { ...m.props },
        customProps: { ...m.customProps },
        filters: m.filters,
        lipinski: m.lipinski,
        paretoRank: m.paretoRank,
        dominates: m.dominates,
        dominatedBy: m.dominatedBy,
      }));
      autoSave({
        timestamp: Date.now(),
        molecules: serialized,
        objectives: paretoObjectives,
        formulaColumns,
        customPropNames,
        activeTab,
        shortlist: Array.from(shortlist),
      });
    }, 2000);
    return () => { if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current); };
  }, [molecules, paretoObjectives, formulaColumns, customPropNames, activeTab, shortlist]);

  // Session restore on load
  useEffect(() => {
    if (sessionRestoreRef.current) return;
    sessionRestoreRef.current = true;
    loadAutoSession().then(session => {
      if (session && session.molecules.length > 0) {
        setSessionToast({ molCount: session.molecules.length, time: formatSessionTime(session.timestamp) });
      }
    });
  }, []);

  const restoreSession = useCallback(async () => {
    if (restoringSession) return;
    setRestoringSession(true);
    try {
      const session = await loadAutoSession();
      if (!session) return;

      let restored: Molecule[];
      if ((session.schemaVersion ?? 0) < CURRENT_SCHEMA_VERSION) {
        const text = session.molecules.map(sm => `${sm.smiles} ${sm.name}`).join('\n');
        const { molecules: fresh } = await parseAndAnalyze(text);
        const previous = new Map(session.molecules.map(sm => [sm.smiles, sm]));
        restored = fresh.map(m => ({
          ...m,
          customProps: { ...(previous.get(m.smiles)?.customProps ?? {}) },
        }));
      } else {
        restored = session.molecules.map(sm => ({
          ...sm,
          svg: '',
          props: sm.props as unknown as import('./utils/types').MolProps,
          fpPacked: packFingerprint(sm.fingerprint),
        }));
      }

      computeParetoAndDominance(restored, session.objectives ?? DEFAULT_PARETO_OBJECTIVES);
      setMolecules(restored);
      if (session.objectives) setParetoObjectives(session.objectives);
      if (session.formulaColumns) setFormulaColumns(session.formulaColumns);
      if (session.customPropNames) setCustomPropNames(session.customPropNames);
      if (session.activeTab) setActiveTab(session.activeTab);
      if (session.shortlist) setShortlist(new Set(session.shortlist));
      setSessionToast(null);
      setToast(`Restored ${restored.length} molecules`);
    } finally {
      setRestoringSession(false);
    }
  }, [restoringSession, setActiveTab]);

  const dismissSession = useCallback(() => {
    setSessionToast(null);
  }, []);

  useEffect(() => {
    const payload = getInitialPayloadFromUrl();
    if (payload) setInitialPayloadFromUrl(payload);
  }, []);

  // Global Ctrl/Cmd+V paste-anywhere auto-analysis
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
      }
      if (paletteOpen || analogTargetIdx !== null || isCopilotOpen || docsOpen || paretoAdmetOpen || shortcutsOpen) return;
      const text = e.clipboardData?.getData('text/plain')?.trim() ?? '';
      if (!text) return;
      e.preventDefault();
      setPastedPayload((prev) => ({ text, nonce: (prev?.nonce ?? 0) + 1 }));
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [paletteOpen, analogTargetIdx, isCopilotOpen, docsOpen, paretoAdmetOpen, shortcutsOpen]);

  const handleLoadFlagship = useCallback(async () => {
    try {
      const { FLAGSHIP_EGFR_DATA, FLAGSHIP_CUSTOM_PROPS, FLAGSHIP_OBJECTIVES } = await import('./data/flagship_egfr');
      const lines = FLAGSHIP_EGFR_DATA.map((e) => `${e.smiles} ${e.name}`).join('\n');
      const { molecules: newMols } = await parseAndAnalyze(lines, { allowExternalLookups: false });
      if (newMols.length === 0) return;
      const byName = new Map(FLAGSHIP_EGFR_DATA.map((e) => [e.name, e.customProps]));
      for (const mol of newMols) {
        const extra = byName.get(mol.name);
        if (extra) mol.customProps = { ...mol.customProps, ...extra };
      }
      setCustomPropNames(FLAGSHIP_CUSTOM_PROPS);
      setAdmetPropNames(FLAGSHIP_CUSTOM_PROPS.filter((k) => k !== 'pChEMBL' && k !== 'IC50_nM' && k !== 'SA_Score'));
      setParetoObjectives(FLAGSHIP_OBJECTIVES);
      setPropertyFilters({});
      setConstraints({});
      setSubstructureFilter('');
      setMolecules(newMols);
      setSelectedMolIdx(0);
      setCompareIndices([]);
      setToast('Loaded 18 EGFR inhibitors with pre-scored ADMET (demo)');
    } catch {
      setToast('Failed to load flagship EGFR dataset');
    }
  }, []);

  const handleFocusInput = useCallback(() => {
    setSidebarOpen(true);
    setFocusInputNonce((n) => n + 1);
  }, []);

  // Whole-window drag-and-drop overlay for SDF / CSV / TSV / TXT
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      dragDepthRef.current++;
      setWindowDragging(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setWindowDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!e.dataTransfer?.files?.length) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setWindowDragging(false);
      const file = e.dataTransfer.files[0];
      if (file) setDroppedFile(file);
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  const handleLoadExample = useCallback(async (key: string) => {
    const smiles = (EXAMPLES as Record<string, string>)[key];
    if (!smiles) return;
    try {
      const { molecules: newMols } = await parseAndAnalyze(smiles, { allowExternalLookups: false });
      if (newMols.length > 0) {
        setCustomPropNames([]);
        setAdmetPropNames([]);
        setParetoObjectives(DEFAULT_PARETO_OBJECTIVES);
        setPropertyFilters({});
        setConstraints({});
        setSubstructureFilter('');
        setMolecules(newMols);
        setSelectedMolIdx(null);
        setCompareIndices([]);
        setToast(`Loaded ${newMols.length} molecules`);
      }
    } catch {
      setToast('Failed to load example');
    }
  }, []);

  // Load short demo deep link (?demo=egfr|cns|statins|fda|kinase|antihypertensives)
  useEffect(() => {
    if (!rdkitReady || demoConsumedRef.current) return;
    demoConsumedRef.current = true;
    const demo: DemoPresetId | null = getInitialDemoFromUrl();
    if (!demo || getInitialPayloadFromUrl()) {
      setIsInitialLoading(false);
      return;
    }
    if (demo === 'egfr') {
      void handleLoadFlagship().finally(() => setIsInitialLoading(false));
      return;
    }
    const exampleKey = demo === 'fda' ? 'fda_approved' : demo === 'cns' ? 'cns_drugs' : demo;
    void handleLoadExample(exampleKey).finally(() => setIsInitialLoading(false));
  }, [rdkitReady, handleLoadFlagship, handleLoadExample]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  // Keyboard shortcuts: navigation, tab switching, actions
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Cmd/Ctrl+K reaches the palette from anywhere, including a text field.
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(v => !v);
        return;
      }

      // Don't intercept when typing in input/textarea/select or when any overlay/modal is open
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (paletteOpen || analogTargetIdx !== null || isCopilotOpen || docsOpen || paretoAdmetOpen) return;

      // Never hijack browser modifier combos (Ctrl+C, Ctrl+R, Ctrl+F, Alt+Arrow, etc.)
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      // ? — toggle keyboard shortcuts help
      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen(v => !v);
        return;
      }

      // If shortcuts modal is open, let it handle Escape
      if (shortcutsOpen) return;

      // Escape — close sidebar drawer; then clear substructure filter; then deselect
      if (e.key === 'Escape') {
        if (sidebarOpen) { setSidebarOpen(false); return; }
        if (substructureFilter) { setSubstructureFilter(''); return; }
        setSelectedMolIdx(null);
        return;
      }

      // / — open the command palette
      if (e.key === '/') {
        e.preventDefault();
        setPaletteOpen(true);
        return;
      }

      // c — open the copilot
      if (e.key === 'c') {
        e.preventDefault();
        setIsCopilotOpen(true);
        return;
      }

      // s — focus substructure search input (opens sidebar & Substructure tool panel first)
      if (e.key === 's') {
        e.preventDefault();
        if (!sidebarOpen) setSidebarOpen(true);
        setSubstructureFocusNonce((n) => n + 1);
        return;
      }

      // f — toggle FDA reference overlay
      if (e.key === 'f') {
        e.preventDefault();
        setShowFDARef(v => !v);
        return;
      }

      // r — reset / clear all
      if (e.key === 'r') {
        e.preventDefault();
        if (molecules.length > 0 && window.confirm('Reset all molecules and analysis? This cannot be undone.')) {
          setMolecules([]);
          setSelectedMolIdx(null);
          setCompareIndices([]);
          setSubstructureFilter('');
          setPropertyFilters({});
          setConstraints({});
          setPinned(new Set());
          setActiveTab('pareto');
          clearSvgCache();
          window.history.replaceState(null, '', window.location.pathname);
        }
        return;
      }

      // Tab switching: [ and ] for prev/next tab
      if (e.key === '[' || e.key === ']') {
        e.preventDefault();
        if (molecules.length === 0) return;
        const currentIdx = VIEW_IDS.indexOf(activeTab);
        if (currentIdx === -1) return;
        const newIdx = e.key === ']'
          ? Math.min(currentIdx + 1, VIEW_IDS.length - 1)
          : Math.max(currentIdx - 1, 0);
        setActiveTab(VIEW_IDS[newIdx]);
        return;
      }

      // 1-9 jumps to view 1-9; 0 jumps to the last view
      if (/^[0-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (molecules.length === 0) return;
        const num = parseInt(e.key);
        const idx = num === 0 ? VIEW_IDS.length - 1 : num - 1;
        if (idx >= 0 && idx < VIEW_IDS.length) {
          setActiveTab(VIEW_IDS[idx]);
        }
        return;
      }

      // Arrow keys — molecule navigation (only when molecules loaded)
      if (molecules.length === 0) return;

      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        e.preventDefault();
        setSelectedMolIdx(prev => prev === null ? 0 : Math.min(prev + 1, molecules.length - 1));
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault();
        setSelectedMolIdx(prev => prev === null ? 0 : Math.max(prev - 1, 0));
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [molecules.length, shortcutsOpen, isCopilotOpen, analogTargetIdx, sidebarOpen, activeTab, setActiveTab, substructureFilter, paretoAdmetOpen, docsOpen, paletteOpen]);

  const handleADMETPredictions = (predictions: Map<string, Record<string, number>>) => {
    const admetKeys = new Set<string>();
    // Keys already present in MolProps (computed client-side) should not be overridden
    // by ADMET API results — e.g. the server also returns 'QED' but we compute it locally.
    const BUILTIN_PROP_KEYS = new Set(['MW','LogP','HBD','HBA','TPSA','RotBonds','FrCSP3','Rings','AromaticRings','HeavyAtoms','MR','NumAtoms','QED']);
    // Columns the user imported are experimental measurements. A prediction of
    // the same name must not overwrite them: that silently replaces a
    // measurement with an estimate and leaves the two indistinguishable
    // downstream, in the exports and in the Pareto analysis alike. Such
    // predictions are given a distinct "(pred)" column so both are kept and
    // can be told apart.
    const userSupplied = new Set(customPropNames.filter(k => !admetPropNames.includes(k)));
    const updated = molecules.map(m => {
      const pred = predictions.get(m.smiles) || predictions.get(m.name);
      if (!pred) return m;
      const newCustom = { ...m.customProps };
      // Drop columns from a previous backend so a switch cannot leave stale scores.
      for (const prev of admetPropNames) {
        if (userSupplied.has(prev)) continue;
        if (!(prev in pred)) delete newCustom[prev];
      }
      for (const [k, v] of Object.entries(pred)) {
        if (BUILTIN_PROP_KEYS.has(k)) continue; // don't shadow built-in computed properties
        const key = userSupplied.has(k) ? `${k} (pred)` : k;
        newCustom[key] = v;
        admetKeys.add(key);
      }
      return { ...m, customProps: newCustom };
    });
    const admetArr = Array.from(admetKeys);
    setAdmetPropNames(admetArr);
    // Merge ADMET keys into customPropNames (avoid duplicates)
    setCustomPropNames(prev => {
      const kept = prev.filter(k => !admetPropNames.includes(k) || admetArr.includes(k) || userSupplied.has(k));
      for (const k of admetArr) {
        if (!kept.includes(k)) kept.push(k);
      }
      return kept;
    });
    setMolecules(updated);
  };

  const handleMergeCustomProps = useCallback((
    updates: Map<string, Record<string, number>>,
    objectiveSpecs?: Array<{ key: string; direction: 'min' | 'max' }>,
  ) => {
    if (updates.size === 0) return;
    const addedKeys = new Set<string>();
    setMolecules((prev) => prev.map((m) => {
      const patch = updates.get(m.smiles);
      if (!patch) return m;
      const nextCustom = { ...m.customProps };
      for (const [k, v] of Object.entries(patch)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          nextCustom[k] = v;
          addedKeys.add(k);
        }
      }
      return { ...m, customProps: nextCustom };
    }));
    if (addedKeys.size > 0) {
      setCustomPropNames((prev) => {
        const next = [...prev];
        for (const k of addedKeys) {
          if (!next.includes(k)) next.push(k);
        }
        return next.length === prev.length ? prev : next;
      });
    }
    if (objectiveSpecs && objectiveSpecs.length > 0) {
      setParetoObjectives((prev) => {
        const next = [...prev];
        for (const spec of objectiveSpecs) {
          if (!addedKeys.has(spec.key)) continue;
          if (!next.some((o) => o.key === spec.key)) next.push(spec);
        }
        return next.length === prev.length ? prev : next;
      });
    }
  }, []);

  // Compute make-ability scores (Ertl SA, RAScore, SCScore) for every molecule via the
  // micro-service. Lifted to App so it can be triggered from either the sidebar or the
  // Make-ability tab; merges results into customProps, prop names, and Pareto objectives.
  const handleComputeMakeability = useCallback(async () => {
    if (molecules.length === 0) return { sa: 0, ra: 0, sc: 0, total: 0 };
    const map = await fetchRAScore(molecules.map(m => m.smiles), getRascoreUrl());
    let sa = 0, ra = 0, sc = 0;
    for (const v of map.values()) {
      if (v.sa !== undefined) sa++;
      if (v.ra !== undefined) ra++;
      if (v.sc !== undefined) sc++;
    }
    setMolecules(prev => prev.map(m => {
      const v = map.get(m.smiles);
      if (!v) return m;
      const cp = { ...m.customProps };
      if (v.sa !== undefined) cp.SA_Score = v.sa;
      if (v.ra !== undefined) cp.RAScore = v.ra;
      if (v.sc !== undefined) cp.SCScore = v.sc;
      return { ...m, customProps: cp };
    }));
    setCustomPropNames(prev => {
      const n = [...prev];
      if (sa > 0 && !n.includes('SA_Score')) n.push('SA_Score');
      if (ra > 0 && !n.includes('RAScore')) n.push('RAScore');
      if (sc > 0 && !n.includes('SCScore')) n.push('SCScore');
      return n.length === prev.length ? prev : n;
    });
    setParetoObjectives(prev => {
      const n = [...prev];
      if (sa > 0 && !n.some(o => o.key === 'SA_Score')) n.push({ key: 'SA_Score', direction: 'min' as const });
      if (ra > 0 && !n.some(o => o.key === 'RAScore')) n.push({ key: 'RAScore', direction: 'max' as const });
      if (sc > 0 && !n.some(o => o.key === 'SCScore')) n.push({ key: 'SCScore', direction: 'min' as const });
      return n.length === prev.length ? prev : n;
    });
    const total = molecules.length;
    setToast(sa + ra + sc === 0
      ? 'Make-ability: no scores returned. Check the endpoint.'
      : `Make-ability: ${sa} SA, ${ra} RAScore, ${sc} SCScore (of ${total})`);
    return { sa, ra, sc, total };
  }, [molecules]);

  // Commercial availability (PubChem vendor counts) → adds 'Vendors' as a Pareto objective.
  const [pricingLoading, setPricingLoading] = useState(false);
  const pricingRunIdRef = useRef(0);
  const autoEnrichedSmilesRef = useRef(new Set<string>());

  const handleCheckBuyability = useCallback(async () => {
    if (molecules.length === 0) return { resolved: 0, buyable: 0, total: 0 };
    const map = await fetchBuyabilityBatch(molecules.map(m => m.smiles));
    let resolved = 0, buyable = 0;
    for (const b of map.values()) { resolved++; if (b.vendors > 0) buyable++; }
    setMolecules(prev => prev.map(m => {
      const b = map.get(m.smiles);
      return b
        ? { ...m, topVendors: b.topVendors, customProps: { ...m.customProps, Vendors: b.vendors, PubChemCID: b.cid } }
        : m;
    }));
    if (resolved > 0) {
      setCustomPropNames(prev => prev.includes('Vendors') ? prev : [...prev, 'Vendors']);
      setParetoObjectives(prev => prev.some(o => o.key === 'Vendors') ? prev : [...prev, { key: 'Vendors', direction: 'max' as const }]);
    }
    setToast(resolved === 0
      ? 'Buyability: PubChem did not respond (likely throttled). Try again.'
      : `Buyability: ${buyable}/${resolved} purchasable`);
    return { resolved, buyable, total: molecules.length };
  }, [molecules]);

  const applyLiveQuotes = useCallback((lookup: LivePriceLookup) => {
    const map = lookup.quotes;
    const priced = map.size;
    if (priced > 0) {
      setMolecules(prev => prev.map(m => {
        const quote = map.get(m.smiles);
        if (!quote) return m;
        const cp = quote.usdPerG !== null ? { ...m.customProps, USD_per_g: quote.usdPerG } : m.customProps;
        return { ...m, priceQuote: quote, customProps: cp };
      }));
      const hasPerG = Array.from(map.values()).some(q => q.usdPerG !== null);
      if (hasPerG) {
        setCustomPropNames(prev => prev.includes('USD_per_g') ? prev : [...prev, 'USD_per_g']);
      }
    }
    return priced;
  }, []);

  const livePriceToast = useCallback((lookup: LivePriceLookup, total: number) => {
    if (lookup.failure) return priceFailureMessage(lookup.failure);
    const priced = lookup.quotes.size;
    if (priced === 0) return 'Live prices: no MolPort quotes found';
    const capNote = lookup.capped ? ' First 40 molecules queried.' : '';
    return `Live prices: ${priced}/${total} quoted.${capNote}`;
  }, []);

  const handleFetchLivePrices = useCallback(async (overrideMolecules?: Molecule[]) => {
    const targetMols = overrideMolecules ?? molecules;
    if (targetMols.length === 0) return { priced: 0, total: 0 };
    if (isStrictOfflineMode()) {
      setToast('Strict offline mode blocks MolPort price lookups.');
      return { priced: 0, total: targetMols.length };
    }
    try {
      const lookup = await fetchLiveUsdPrices(targetMols.map(m => m.smiles));
      const priced = applyLiveQuotes(lookup);
      setToast(livePriceToast(lookup, targetMols.length));
      return { priced, total: targetMols.length };
    } catch (error) {
      const message = livePriceFailureMessage(error) ?? (error instanceof Error ? error.message : 'MolPort prices are unavailable right now.');
      setToast(message);
      throw error;
    }
  }, [molecules, applyLiveQuotes, livePriceToast]);

  // ZINC-22 catalog availability (nominal placeholder prices are stripped in fetchZincPrices).
  const handleCheckAvailability = useCallback(async () => {
    if (molecules.length === 0) return { inZinc: 0, total: 0 };
    const map = await fetchZincPrices(molecules.map(m => m.smiles));
    let inZinc = 0;
    let hasPrice = false;
    for (const z of map.values()) {
      if (z.purchasable) inZinc++;
      if (z.pricePerMg != null && z.pricePerMg > 0) hasPrice = true;
    }
    setMolecules(prev => prev.map(m => {
      const z = map.get(m.smiles);
      if (!z) return m;
      const cp = { ...m.customProps };
      if (z.catalogs > 0) cp.ZincCatalogs = z.catalogs;
      if (z.pricePerMg != null && z.pricePerMg > 0) cp.PricePerMg = z.pricePerMg;
      return { ...m, cost: z, customProps: cp };
    }));
    if (inZinc > 0) {
      setCustomPropNames(prev => {
        const next = prev.includes('ZincCatalogs') ? prev : [...prev, 'ZincCatalogs'];
        return hasPrice && !next.includes('PricePerMg') ? [...next, 'PricePerMg'] : next;
      });
    }
    setToast(`ZINC: ${inZinc}/${molecules.length} found in vendor catalogs`);
    return { inZinc, total: molecules.length };
  }, [molecules]);

  const handleFetchPrices = useCallback(async () => {
    if (molecules.length === 0) return;
    if (isStrictOfflineMode()) {
      setToast('Strict offline mode blocks MolPort price lookups.');
      return;
    }
    setToast('Fetching live USD quotes & vendor counts…');
    await Promise.allSettled([handleCheckBuyability(), handleFetchLivePrices()]);
  }, [molecules.length, handleCheckBuyability, handleFetchLivePrices]);

  const molSmilesKey = useMemo(() => molecules.map(m => m.smiles).join('\n'), [molecules]);
  const moleculesRef = useRef(molecules);
  useEffect(() => {
    moleculesRef.current = molecules;
  }, [molecules]);

  useEffect(() => {
    const current = moleculesRef.current;
    if (current.length === 0 || isStrictOfflineMode()) {
      setPricingLoading(false);
      return;
    }
    // Cap automatic PubChem batch enrichment at 40 molecules to stay polite on huge uploads.
    const missingVendors = current
      .slice(0, 40)
      .filter(m => typeof m.customProps.Vendors !== 'number' && !autoEnrichedSmilesRef.current.has(m.smiles))
      .map(m => m.smiles);
    // Built-in MolPort lookups wait for an explicit prices action. A visitor's
    // own proxy URL or MolPort key keeps the previous automatic quote fetch.
    const missingQuotes = hasUserPriceConfig()
      ? current.slice(0, 40).filter(m => !m.priceQuote).map(m => m.smiles)
      : [];

    if (missingVendors.length === 0 && missingQuotes.length === 0) return;

    const runId = ++pricingRunIdRef.current;
    for (const s of missingVendors) autoEnrichedSmilesRef.current.add(s);
    setPricingLoading(true);

    const tasks: Promise<void>[] = [];
    if (missingVendors.length > 0) {
      tasks.push(
        fetchBuyabilityBatch(missingVendors, undefined, 3)
          .then((map) => {
            if (runId !== pricingRunIdRef.current) return;
            for (const s of missingVendors) {
              if (!map.has(s)) autoEnrichedSmilesRef.current.delete(s);
            }
            if (map.size === 0) return;
            setMolecules((prev) => prev.map((m) => {
              const b = map.get(m.smiles);
              return b
                ? { ...m, topVendors: b.topVendors, customProps: { ...m.customProps, Vendors: b.vendors, PubChemCID: b.cid } }
                : m;
            }));
          })
          .catch(() => {
            for (const s of missingVendors) autoEnrichedSmilesRef.current.delete(s);
          }),
      );
    }
    if (missingQuotes.length > 0) {
      tasks.push(
        fetchLiveUsdPrices(missingQuotes)
          .then((lookup) => {
            if (runId !== pricingRunIdRef.current || lookup.quotes.size === 0) return;
            applyLiveQuotes(lookup);
          })
          .catch(() => {
            /* Keep silent on background failure; manual button surfaces errors */
          }),
      );
    }

    void Promise.allSettled(tasks).finally(() => {
      if (runId === pricingRunIdRef.current) setPricingLoading(false);
    });
  }, [molSmilesKey, applyLiveQuotes]);

  const singleBuyabilityPendingRef = useRef(new Set<string>());
  const handleEnrichSingleBuyability = useCallback((smiles: string) => {
    if (isStrictOfflineMode() || singleBuyabilityPendingRef.current.has(smiles)) return;
    singleBuyabilityPendingRef.current.add(smiles);
    fetchBuyability(smiles)
      .then((b) => {
        if (!b) return;
        setMolecules((prev) => prev.map((m) => (
          m.smiles === smiles
            ? { ...m, topVendors: b.topVendors, customProps: { ...m.customProps, Vendors: b.vendors, PubChemCID: b.cid } }
            : m
        )));
      })
      .finally(() => {
        singleBuyabilityPendingRef.current.delete(smiles);
      });
  }, []);

  const handleShareURL = useCallback(() => {
    if (molecules.length === 0) return;
    const currentTab = new URLSearchParams(window.location.search).get('tab') ?? undefined;
    const url = getShareableUrl(molecules, currentTab);
    navigator.clipboard.writeText(url).then(
      () => setToast('Link copied to clipboard'),
      () => {
        window.prompt('Copy this shareable link:', url);
      }
    );
  }, [molecules]);

  const handleExportCSV = useCallback(() => {
    if (molecules.length === 0) return;
    downloadCSV(molecules);
    setToast('CSV exported');
  }, [molecules]);

  // Researcher round-trip: their molecules back as a clean CSV with the make-ability
  // scores (and any imported/formula columns) appended — same numbers the app shows.
  const handleExportScores = () => {
    if (molecules.length === 0) return;
    downloadScoredCSV(moleculesWithFormulas, allCustomPropNames);
    setToast('Scored CSV exported');
  };

  const exportContainerRef = useRef<HTMLDivElement>(null);

  const handleExportFigure = useCallback(() => {
    if (molecules.length === 0) return;
    const el = exportContainerRef.current;
    const canvases = Array.from(el?.querySelectorAll('canvas') ?? []).filter(
      (c): c is HTMLCanvasElement => c instanceof HTMLCanvasElement && c.width > 0 && c.height > 0
    );
    if (canvases.length === 0) {
      setToast('No canvas to export (switch to Pareto, Egg, Radar, or Parallel tab)');
      return;
    }
    if (canvases.length === 1) {
      const url = canvases[0].toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url; a.download = 'paretomol_figure.png'; a.click();
      setToast('Figure exported');
      return;
    }
    // Multiple canvases (e.g. Pareto with 6 charts) — stitch into grid
    const cols = 2;
    const rows = Math.ceil(canvases.length / cols);
    const w = Math.max(...canvases.map(c => c.width));
    const h = Math.max(...canvases.map(c => c.height));
    const out = document.createElement('canvas');
    out.width = cols * w;
    out.height = rows * h;
    const ctx = out.getContext('2d')!;
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    ctx.fillRect(0, 0, out.width, out.height);
    canvases.forEach((c, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      ctx.drawImage(c, col * w, row * h, w, h);
    });
    const a = document.createElement('a');
    a.href = out.toDataURL('image/png');
    a.download = 'paretomol_figure.png';
    a.click();
    setToast(`Figure exported (${canvases.length} charts)`);
  }, [molecules]);

  // Hard cutoffs are admissibility, not an objective: a molecule that misses one
  // leaves the dominance relation altogether rather than being ranked against it.
  const decision = useMemo(
    () => applyDecisionModel(moleculesWithFormulas, paretoObjectives, constraints),
    [moleculesWithFormulas, paretoObjectives, constraints],
  );
  const rankedMolecules = decision.molecules;

  // Apply substructure + property range filters while retaining index map back to rankedMolecules
  const { filteredMolecules, filteredToRankedIdx, rankedToFilteredIdx } = useMemo(() => {
    let entries = rankedMolecules.map((mol, rankedIdx) => ({ mol, rankedIdx }));
    if (substructureFilter.trim() && entries.length > 0) {
      const molSet = new Set(filterBySubstructure(molecules, substructureFilter));
      entries = entries.filter(({ rankedIdx }) => molSet.has(rankedIdx));
    }
    const allowedSet = new Set(applyPropertyFilters(entries.map((e) => e.mol), propertyFilters));
    const finalEntries = entries.filter(({ mol }) => allowedSet.has(mol));
    const toRanked = finalEntries.map((e) => e.rankedIdx);
    const toFiltered = new Map<number, number>();
    toRanked.forEach((ri, fi) => toFiltered.set(ri, fi));
    const isFiltered = finalEntries.length !== rankedMolecules.length;
    const remapped = isFiltered
      ? finalEntries.map(({ mol }) => ({
          ...mol,
          dominatedBy: mol.dominatedBy
            ?.map((ri) => toFiltered.get(ri))
            .filter((fi): fi is number => fi !== undefined),
        }))
      : finalEntries.map((e) => e.mol);
    return {
      filteredMolecules: remapped,
      filteredToRankedIdx: toRanked,
      rankedToFilteredIdx: toFiltered,
    };
  }, [molecules, rankedMolecules, substructureFilter, propertyFilters]);

  const selectedFilteredIdx = selectedMolIdx != null ? (rankedToFilteredIdx.get(selectedMolIdx) ?? null) : null;
  const hoveredFilteredIdx = hoveredMolIdx != null ? (rankedToFilteredIdx.get(hoveredMolIdx) ?? null) : null;
  const pinnedFiltered = useMemo(() => {
    const out = new Set<number>();
    pinned.forEach((ri) => {
      const fi = rankedToFilteredIdx.get(ri);
      if (fi !== undefined) out.add(fi);
    });
    return out;
  }, [pinned, rankedToFilteredIdx]);
  const shortlistFiltered = useMemo(() => {
    const out = new Set<number>();
    shortlist.forEach((ri) => {
      const fi = rankedToFilteredIdx.get(ri);
      if (fi !== undefined) out.add(fi);
    });
    return out;
  }, [shortlist, rankedToFilteredIdx]);
  const compareFiltered = useMemo(
    () => compareIndices.map((ri) => rankedToFilteredIdx.get(ri)).filter((fi): fi is number => fi !== undefined),
    [compareIndices, rankedToFilteredIdx],
  );
  const handleSelectFromFiltered = useCallback((fi: number | null) => {
    if (fi === null) { setSelectedMolIdx(null); return; }
    const ri = filteredToRankedIdx[fi];
    setSelectedMolIdx(ri ?? null);
  }, [filteredToRankedIdx]);
  const handleHoverFromFiltered = useCallback((fi: number | null) => {
    if (fi === null) { setHoveredMolIdx(null); return; }
    const ri = filteredToRankedIdx[fi];
    setHoveredMolIdx(ri ?? null);
  }, [filteredToRankedIdx]);
  const handleTogglePinFromFiltered = useCallback((fi: number) => {
    const ri = filteredToRankedIdx[fi];
    if (ri !== undefined) togglePin(ri);
  }, [filteredToRankedIdx, togglePin]);
  const handleToggleShortlistFromFiltered = useCallback((fi: number) => {
    const ri = filteredToRankedIdx[fi];
    if (ri !== undefined) toggleShortlist(ri);
  }, [filteredToRankedIdx, toggleShortlist]);
  const handleSetCompareFromFiltered = useCallback<React.Dispatch<React.SetStateAction<number[]>>>((action) => {
    setCompareIndices((prev) => {
      const prevFiltered = prev.map((ri) => rankedToFilteredIdx.get(ri)).filter((fi): fi is number => fi !== undefined);
      const nextFiltered = typeof action === 'function' ? action(prevFiltered) : action;
      return nextFiltered.map((fi) => filteredToRankedIdx[fi]).filter((ri): ri is number => ri !== undefined);
    });
  }, [filteredToRankedIdx, rankedToFilteredIdx]);

  const handleCite = () => {
    navigator.clipboard.writeText(BIBTEX).then(
      () => setToast('BibTeX citation copied'),
      () => {
        window.prompt('Copy BibTeX citation:', BIBTEX);
      }
    );
  };

  const handleExportXlsx = useCallback(async () => {
    if (rankedMolecules.length === 0) return;
    setToast('Building Excel workbook with 2D structures…');
    try {
      const { exportMoleculesXlsx } = await import('./utils/xlsxExport');
      const imgCount = await exportMoleculesXlsx(rankedMolecules, paretoObjectives, allCustomPropNames);
      setToast(`Excel exported (${rankedMolecules.length} rows, ${imgCount} structures)`);
    } catch {
      setToast('Excel export failed');
    }
  }, [rankedMolecules, paretoObjectives, allCustomPropNames]);

  const handleExportSlide = useCallback(async () => {
    if (rankedMolecules.length === 0) return;
    setToast('Rendering one-slide Pareto deck…');
    try {
      const { exportParetoSlidePng } = await import('./utils/slideExport');
      const fmt = await exportParetoSlidePng({ molecules: rankedMolecules, objectives: paretoObjectives });
      setToast(`One-slide Pareto deck exported (.${fmt})`);
    } catch {
      setToast('Slide export failed');
    }
  }, [rankedMolecules, paretoObjectives]);

  const handleAddAnalog = useCallback((analog: Molecule) => {
    setMolecules((prev) => {
      const next = [...prev, analog];
      setSelectedMolIdx(next.length - 1);
      return next;
    });
    setToast(`Added analog ${analog.name}`);
  }, []);

  const handleReplaceWithAnalog = useCallback((parentIdx: number, analog: Molecule) => {
    setMolecules((prev) => prev.map((m, i) => (i === parentIdx ? analog : m)));
    setSelectedMolIdx(parentIdx);
    setToast(`Replaced with ${analog.name}`);
  }, []);

  const handleCheckInProtein = useCallback((mol: Molecule, isNewAnalog: boolean) => {
    const exactIdx = molecules.findIndex((m) => m.smiles === mol.smiles && m.name === mol.name);
    if (isNewAnalog) {
      if (exactIdx >= 0) {
        setSelectedMolIdx(exactIdx);
      } else {
        setMolecules((prev) => [...prev, mol]);
        setSelectedMolIdx(molecules.length);
      }
    } else {
      const targetIdx = exactIdx >= 0 ? exactIdx : molecules.findIndex((m) => m.smiles === mol.smiles);
      if (targetIdx >= 0) setSelectedMolIdx(targetIdx);
    }
    setAnalogTargetIdx(null);
    setAnalogGrowHint(null);
    setActiveTab('paretoprotein');
    setProteinOverlayRequest({ smiles: mol.smiles, nonce: Date.now() });
    setToast(`Opening ${mol.name} in ParetoProtein…`);
  }, [molecules, setActiveTab]);

  const handleOpenAnalogFromProtein = useCallback((molIdx: number, growHint?: { hint: string; preferredElement?: string }) => {
    setAnalogTargetIdx(molIdx);
    setAnalogGrowHint(growHint ?? null);
  }, []);

  const handleConsumeProteinOverlay = useCallback(() => {
    setProteinOverlayRequest(null);
  }, []);

  const paletteCommands = useMemo<PaletteCommand[]>(() => {
    const hasMols = molecules.length > 0;
    const cmds: PaletteCommand[] = [];
    if (hasMols) {
      cmds.push(
        { id: 'share', label: 'Copy shareable link', hint: 'URL', run: handleShareURL },
        { id: 'analog', label: 'Design analog (selected molecule)', hint: 'Edit', run: () => { setAnalogGrowHint(null); setAnalogTargetIdx(selectedMolIdx ?? 0); } },
        { id: 'xlsx', label: 'Excel with structures (.xlsx)', hint: 'Export', run: () => { void handleExportXlsx(); } },
        { id: 'slide', label: 'One-slide Pareto deck (.png)', hint: 'Export', run: () => { void handleExportSlide(); } },
        { id: 'csv', label: 'Table as CSV', hint: 'Export', run: handleExportCSV },
        { id: 'sdf', label: 'All molecules as SDF', hint: 'Export', run: () => { downloadSDF(molecules); setToast('SDF exported (all)'); } },
        { id: 'sdf-pareto', label: 'Pareto front as SDF', hint: 'Export', run: () => { const pareto = rankedMolecules.filter(m => m.paretoRank === 1); if (pareto.length > 0) { downloadSDFPareto(rankedMolecules); setToast(`SDF exported (${pareto.length} Pareto-optimal)`); } else { setToast('No Pareto-optimal molecules'); } } },
        { id: 'figure', label: 'Figures as PNG', hint: 'Export', run: handleExportFigure },
        { id: 'manifest', label: 'Reproducibility manifest', hint: 'Export', run: () => { downloadManifest(molecules, paretoObjectives, propertyFilters, substructureFilter, formulaColumns); setToast('Reproducibility manifest exported'); } },
        { id: 'fda', label: 'Toggle FDA reference overlay', hint: 'f', run: () => setShowFDARef(v => !v) },
        { id: 'copilot', label: 'Open AI Copilot', hint: 'c', run: () => setIsCopilotOpen(true) },
      );
      if (pinned.size > 0) {
        cmds.push({ id: 'pins', label: 'Clear pinned candidates', hint: `${pinned.size} pinned`, run: clearPins });
      }
    }
    cmds.push(
      { id: 'cite', label: 'Copy BibTeX citation', hint: 'Cite', run: handleCite },
      { id: 'docs', label: 'Open documentation', run: () => { setParetoAdmetOpen(false); writeParetoAdmetFlag(false); setDocsOpen(true); } },
      { id: 'paretoadmet', label: 'Open ParetoADMET benchmark', run: () => { setDocsOpen(false); setParetoAdmetOpen(true); writeParetoAdmetFlag(true); } },
      { id: 'shortcuts', label: 'Keyboard shortcuts', hint: '?', run: () => setShortcutsOpen(true) },
    );
    return cmds;
  }, [handleShareURL, handleExportCSV, handleExportFigure, handleExportXlsx, handleExportSlide, molecules, rankedMolecules, selectedMolIdx, paretoObjectives, propertyFilters, substructureFilter, formulaColumns, pinned.size, clearPins]);

  return (
    <div className="h-screen max-w-[100vw] overflow-hidden bg-[var(--bg-deep)] flex flex-col font-sans text-[var(--text)]">
      {windowDragging && (
        <div className="fixed inset-0 z-[90] bg-[var(--overlay)] backdrop-blur-md flex items-center justify-center pointer-events-none animate-fade-in">
          <div className="px-8 py-6 rounded-2xl bg-surface/95 border-2 border-dashed border-[var(--accent)] shadow-2xl text-center">
            <div className="text-[16px] font-semibold text-[var(--text-heading)]">Drop file to analyze</div>
            <div className="text-[12px] text-[var(--text2)] mt-1">Supports SDF, CSV, TSV, and plain SMILES (.txt)</div>
          </div>
        </div>
      )}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[110] max-w-[calc(100vw-2rem)] text-center px-4 py-2 bg-[var(--surface)] border border-accent/50 rounded-full text-[12px] font-medium text-[var(--text-heading)] shadow-xl animate-fade-in"
        >
          {toast}
        </div>
      )}
      {sessionToast && molecules.length === 0 && !isInitialLoading && (
        <div className="fixed bottom-4 inset-x-4 sm:inset-x-auto sm:top-[60px] sm:bottom-auto sm:right-5 z-[55] max-w-[calc(100vw-2rem)] px-3.5 py-2 bg-[var(--surface)] rounded-xl text-[12px] text-[var(--text)] surface-popover animate-fade-in flex flex-wrap items-center justify-between gap-2.5">
          <span className="truncate">Resume previous session? ({sessionToast.molCount} mol, {sessionToast.time})</span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={restoringSession}
              onClick={restoreSession}
              className="h-7 px-3 bg-[var(--accent)] text-white rounded-md text-[12px] font-medium hover:opacity-90 disabled:opacity-50 transition-opacity"
            >
              {restoringSession ? 'Restoring…' : 'Restore'}
            </button>
            <button
              type="button"
              onClick={dismissSession}
              className="h-7 px-2 text-[var(--text2)] hover:text-[var(--text-heading)] text-[12px] transition-colors"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
      {paletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            isOpen={paletteOpen}
            onClose={() => setPaletteOpen(false)}
            commands={paletteCommands}
            onSelectView={setActiveTab}
            molecules={rankedMolecules}
            onSelectMolecule={idx => { setSelectedMolIdx(idx); if (window.innerWidth < 768) setSidebarOpen(false); }}
            onLoadExample={handleLoadExample}
            hasMolecules={molecules.length > 0}
          />
        </Suspense>
      )}
      <Header
        moleculeCount={filteredMolecules.length}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onReset={() => { setMolecules([]); setSelectedMolIdx(null); setCompareIndices([]); setSubstructureFilter(''); setPropertyFilters({}); setConstraints({}); setPinned(new Set()); setActiveTab('pareto'); clearSvgCache(); window.history.replaceState(null, '', window.location.pathname); }}
        onShareURL={handleShareURL}
        onExportCSV={handleExportCSV}
        onExportXLSX={() => { void handleExportXlsx(); }}
        onExportSlide={() => { void handleExportSlide(); }}
        onExportJSON={() => { if (molecules.length > 0) { downloadJSON(molecules); setToast('JSON exported'); } }}
        onExportSDF={() => { if (molecules.length > 0) { downloadSDF(molecules); setToast('SDF exported (all)'); } }}
        onExportSDFPareto={() => { const pareto = rankedMolecules.filter(m => m.paretoRank === 1); if (pareto.length > 0) { downloadSDFPareto(rankedMolecules); setToast(`SDF exported (${pareto.length} Pareto-optimal)`); } else { setToast('No Pareto-optimal molecules'); } }}
        onExportFigure={handleExportFigure}
        onExportSummaryReport={() => { if (rankedMolecules.length > 0) { downloadSummaryReport(rankedMolecules, paretoObjectives, admetPropNames); setToast('Summary report (MD) exported'); } }}
        onExportManifest={() => { if (molecules.length > 0) { downloadManifest(molecules, paretoObjectives, propertyFilters, substructureFilter, formulaColumns); setToast('Reproducibility manifest exported'); } }}
        onCite={handleCite}
        onDocs={() => { setParetoAdmetOpen(false); writeParetoAdmetFlag(false); setDocsOpen(true); }}
        onParetoADMET={() => { setDocsOpen(false); setParetoAdmetOpen(true); writeParetoAdmetFlag(true); }}
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenCopilot={() => setIsCopilotOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen(v => !v)}
      />

      <main className="flex-1 flex min-h-0 relative">
        {/* Mobile sidebar backdrop */}
        {sidebarOpen && (
          <div
            className="fixed inset-x-0 top-12 bottom-0 bg-[var(--overlay)] z-30 md:hidden"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        {/* Sidebar — slide-over below header on mobile, static + resizable on desktop */}
        <div
          className={`fixed top-12 bottom-0 left-0 z-40 w-[340px] max-w-[85vw] bg-[var(--bg-deep)] transform transition-transform duration-300 ease-in-out md:relative md:inset-auto md:z-auto md:max-w-none md:translate-x-0 md:transition-none md:shrink-0 ${
            sidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
          }`}
          style={{ ['--sidebar-w' as string]: `${sidebarWidth}px` } as React.CSSProperties}
        >
          <Sidebar
            molecules={rankedMolecules}
            setMolecules={setMolecules}
            selectedMolIdx={selectedMolIdx}
            setSelectedMolIdx={(idx) => { setSelectedMolIdx(idx); if (idx !== null && window.innerWidth < 768) setSidebarOpen(false); }}
            hoveredMolIdx={hoveredMolIdx}
            setHoveredMolIdx={setHoveredMolIdx}
            focusInputNonce={focusInputNonce}
            substructureFocusNonce={substructureFocusNonce}
            droppedFile={droppedFile}
            onDroppedFileConsumed={() => setDroppedFile(null)}
            pastedPayload={pastedPayload}
            onPastedPayloadConsumed={() => setPastedPayload(null)}
            compareIndices={compareIndices}
            setCompareIndices={setCompareIndices}
            initialPayloadFromUrl={initialPayloadFromUrl}
            onUrlPayloadConsumed={() => setInitialPayloadFromUrl(null)}
            onToast={setToast}
            onInitialLoadComplete={() => {
              setRdkitReady(true);
              if (!getInitialDemoFromUrl() || getInitialPayloadFromUrl()) {
                setIsInitialLoading(false);
              }
            }}
            customPropNames={allCustomPropNames}
            setCustomPropNames={setCustomPropNames}
            paretoObjectives={paretoObjectives}
            setParetoObjectives={setParetoObjectives}
            admetPropNames={admetPropNames}
            substructureFilter={substructureFilter}
            onSubstructureFilterChange={(smarts) => {
              setSubstructureFilter(smarts);
              setSelectedMolIdx(null);
              setCompareIndices([]);
            }}
            propertyFilters={propertyFilters}
            onPropertyFiltersChange={setPropertyFilters}
            substructureInputRef={substructureInputRef}
            shortlist={shortlist}
            toggleShortlist={toggleShortlist}
            matchedIdxSet={filteredMolecules.length < rankedMolecules.length ? new Set(filteredToRankedIdx) : null}
            onCheckPrices={handleFetchPrices}
            pricingLoading={pricingLoading}
            onEnrichBuyability={handleEnrichSingleBuyability}
            onEditAnalog={(idx) => { setAnalogGrowHint(null); setAnalogTargetIdx(idx); }}
          />
          {/* Drag handle — desktop only */}
          <div
            className="hidden md:flex items-center justify-center absolute top-0 -right-1 w-2 h-full cursor-col-resize group z-10"
            onMouseDown={(e) => {
              e.preventDefault();
              isDraggingRef.current = true;
              const prevCursor = document.body.style.cursor;
              document.body.style.cursor = 'col-resize';
              const lineEl = e.currentTarget.firstElementChild as HTMLElement | null;
              if (lineEl) lineEl.style.opacity = '1';
              const startX = e.clientX;
              const startW = sidebarWidth;
              const onMove = (ev: MouseEvent) => {
                if (!isDraggingRef.current) return;
                const next = Math.min(600, Math.max(240, startW + ev.clientX - startX));
                setSidebarWidth(next);
              };
              const onUp = () => {
                isDraggingRef.current = false;
                document.body.style.cursor = prevCursor;
                if (lineEl) lineEl.style.opacity = '';
                window.removeEventListener('mousemove', onMove);
                window.removeEventListener('mouseup', onUp);
              };
              window.addEventListener('mousemove', onMove);
              window.addEventListener('mouseup', onUp);
            }}
          >
            <div className="w-px h-full bg-[var(--accent2)] opacity-0 group-hover:opacity-70 transition-opacity" />
          </div>
        </div>

        <div className="flex-1 bg-[var(--bg)] min-w-0 min-h-0">
          <Content
            molecules={filteredMolecules}
            compareIndices={compareFiltered}
            selectedMolIdx={selectedFilteredIdx}
            setSelectedMolIdx={handleSelectFromFiltered}
            hoveredMolIdx={hoveredFilteredIdx}
            setHoveredMolIdx={handleHoverFromFiltered}
            exportContainerRef={exportContainerRef}
            setCompareIndices={handleSetCompareFromFiltered}
            isInitialLoading={isInitialLoading}
            customPropNames={allCustomPropNames}
            paretoObjectives={paretoObjectives}
            onADMETPredictions={handleADMETPredictions}
            onMergeCustomProps={handleMergeCustomProps}
            onComputeMakeability={handleComputeMakeability}
            onCheckBuyability={handleCheckBuyability}
            onCheckAvailability={handleCheckAvailability}
            onFetchLivePrices={handleFetchLivePrices}
            onExportScores={handleExportScores}
            onLoadExample={handleLoadExample}
            onLoadFlagship={handleLoadFlagship}
            onFocusInput={handleFocusInput}
            onOpenParetoADMET={() => { setDocsOpen(false); setParetoAdmetOpen(true); writeParetoAdmetFlag(true); }}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            showFDARef={showFDARef}
            setShowFDARef={setShowFDARef}
            onToast={setToast}
            shortlist={shortlistFiltered}
            toggleShortlist={handleToggleShortlistFromFiltered}
            formulaColumns={formulaColumns}
            setFormulaColumns={setFormulaColumns}
            setParetoObjectives={setParetoObjectives}
            constraints={constraints}
            setConstraints={setConstraints}
            frontDepth={frontDepth}
            setFrontDepth={setFrontDepth}
            excludedBy={decision.excludedBy}
            excludedCount={decision.excluded.length}
            pinned={pinnedFiltered}
            togglePin={handleTogglePinFromFiltered}
            clearPins={clearPins}
            substructureFilter={substructureFilter}
            setSubstructureFilter={(smarts) => {
              setSubstructureFilter(smarts);
              setSelectedMolIdx(null);
              setCompareIndices([]);
            }}
            proteinOverlayRequest={proteinOverlayRequest}
            onConsumeProteinOverlay={handleConsumeProteinOverlay}
            onOpenAnalog={handleOpenAnalogFromProtein}
          />
        </div>
      </main>

      {shortcutsOpen && (
        <Suspense fallback={null}>
          <KeyboardShortcuts isOpen={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
        </Suspense>
      )}
      {docsOpen && (
        <Suspense fallback={null}>
          <DocsPage onClose={() => { setDocsOpen(false); const p = new URLSearchParams(window.location.search); if (p.has('docs')) { p.delete('docs'); const q = p.toString(); window.history.replaceState(null, '', window.location.pathname + (q ? `?${q}` : '')); } }} />
        </Suspense>
      )}
      {paretoAdmetOpen && (
        <Suspense fallback={null}>
          <ParetoADMETPage onClose={() => { setParetoAdmetOpen(false); writeParetoAdmetFlag(false); }} />
        </Suspense>
      )}

      {isCopilotOpen && (
        <Suspense fallback={null}>
          <CopilotPanel
            isOpen={isCopilotOpen}
            onClose={() => setIsCopilotOpen(false)}
            molecules={rankedMolecules}
            selectedMolIdx={selectedMolIdx}
            paretoObjectives={paretoObjectives}
          />
        </Suspense>
      )}
      {analogTargetIdx !== null && rankedMolecules[analogTargetIdx] && (
        <Suspense fallback={null}>
          <AnalogStudioModal
            parentIdx={analogTargetIdx}
            molecules={rankedMolecules}
            objectives={paretoObjectives}
            initialHint={analogGrowHint}
            onClose={() => { setAnalogTargetIdx(null); setAnalogGrowHint(null); }}
            onAddAnalog={handleAddAnalog}
            onReplaceParent={handleReplaceWithAnalog}
            onCheckInProtein={handleCheckInProtein}
          />
        </Suspense>
      )}
    </div>
  );
}

