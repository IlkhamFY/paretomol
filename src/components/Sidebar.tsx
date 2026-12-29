import { memo, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { ChevronDown, Check, Copy, GitCompareArrows, Pencil, Star, X } from 'lucide-react';
import type { Molecule, ParetoObjective } from '../utils/types';
import { EXAMPLES, DEFAULT_PARETO_OBJECTIVES, DRUG_FILTERS } from '../utils/types';
import { initRDKitCache, parseAndAnalyze, parseAndAnalyzeChunked, parseSDFFile, fetchChEMBLBatch, computeParetoAndDominance, getMolSvg, getMolSvgHighlighted, detectStructuralAlerts, filterBySubstructure, mergeAssayData, enrichMoleculeNames, validateSmilesLines } from '../utils/chem';
import type { AlertHit, ParseFailure } from '../utils/chem';
import { auditMoleculesHygiene, cleanMoleculesToLines } from '../utils/inputHygiene';
import { aggregateChEMBLActivities } from '../utils/chembl';
import type { ChEMBLActivityRecord } from '../utils/chembl';
import { isStrictOfflineMode, setStrictOfflineMode } from '../utils/privacy';
import { labelFor } from '../utils/propertyLabels';
import { inferObjectives, inferObjectiveDirection } from '../utils/objectives';
import { loadFDAReference, getFDAPercentile, PROP_TO_FDA } from '../utils/fda_reference';
import type { FDADrug } from '../utils/fda_reference';
import { formatMoleculePrice } from '../utils/pricingDisplay';
import { esolClass } from '../utils/esol';
import Mol3DViewer from './Mol3DViewer';
import PropertyFilters from './PropertyFilters';

interface SidebarProps {
  molecules: Molecule[];
  setMolecules: (m: Molecule[]) => void;
  selectedMolIdx: number | null;
  setSelectedMolIdx: (idx: number | null) => void;
  hoveredMolIdx?: number | null;
  setHoveredMolIdx?: (idx: number | null) => void;
  focusInputNonce?: number;
  substructureFocusNonce?: number;
  droppedFile?: File | null;
  onDroppedFileConsumed?: () => void;
  pastedPayload?: { text: string; nonce: number } | null;
  onPastedPayloadConsumed?: () => void;
  compareIndices: number[];
  setCompareIndices: React.Dispatch<React.SetStateAction<number[]>>;
  initialPayloadFromUrl?: string | null;
  onUrlPayloadConsumed?: () => void;
  onToast?: (msg: string) => void;
  onInitialLoadComplete?: () => void;
  customPropNames: string[];
  setCustomPropNames: (names: string[]) => void;
  paretoObjectives: ParetoObjective[];
  setParetoObjectives: (objectives: ParetoObjective[]) => void;
  admetPropNames?: string[];
  substructureFilter?: string;
  onSubstructureFilterChange?: (smarts: string) => void;
  propertyFilters?: Record<string, { min: number; max: number }>;
  onPropertyFiltersChange?: (filters: Record<string, { min: number; max: number }>) => void;
  /** Optional ref forwarded to the substructure search input for keyboard focus */
  substructureInputRef?: React.RefObject<HTMLInputElement | null>;
  shortlist?: Set<number>;
  toggleShortlist?: (idx: number) => void;
  matchedIdxSet?: Set<number> | null;
  onCheckPrices?: () => Promise<void>;
  pricingLoading?: boolean;
  onEnrichBuyability?: (smiles: string) => void;
  onEditAnalog?: (idx: number) => void;
}

export default function Sidebar({
  molecules,
  setMolecules,
  selectedMolIdx,
  setSelectedMolIdx,
  hoveredMolIdx,
  setHoveredMolIdx,
  focusInputNonce = 0,
  substructureFocusNonce = 0,
  droppedFile = null,
  onDroppedFileConsumed,
  pastedPayload = null,
  onPastedPayloadConsumed,
  compareIndices,
  setCompareIndices,
  initialPayloadFromUrl,
  onUrlPayloadConsumed,
  onToast,
  onInitialLoadComplete,
  customPropNames,
  setCustomPropNames,
  paretoObjectives,
  setParetoObjectives,
  admetPropNames = [],
  substructureFilter = '',
  onSubstructureFilterChange,
  propertyFilters = {},
  onPropertyFiltersChange,
  substructureInputRef,
  shortlist,
  toggleShortlist,
  matchedIdxSet = null,
  onCheckPrices,
  pricingLoading = false,
  onEnrichBuyability,
  onEditAnalog,
}: SidebarProps) {
  const [checkingPrices, setCheckingPrices] = useState(false);
  const [hygieneDismissed, setHygieneDismissed] = useState(false);
  const [cleaningHygiene, setCleaningHygiene] = useState(false);
  const hygiene = useMemo(() => auditMoleculesHygiene(molecules), [molecules]);

  useEffect(() => {
    setHygieneDismissed(false);
  }, [molecules]);

  const handleCleanHygiene = useCallback(async () => {
    if (cleaningHygiene || molecules.length === 0) return;
    setCleaningHygiene(true);
    try {
      const RDKit = await initRDKitCache();
      const cleaned = cleanMoleculesToLines(molecules, RDKit);
      setInput(cleaned.lines);
      const { molecules: newMols, errors, failedLookups, customPropNames: newCustomProps, desaltedCount = 0 } =
        await parseAndAnalyze(cleaned.lines, { stripSalts: false, allowExternalLookups: false });
      setFailures([]);
      setFailuresOpen(false);
      setCustomPropNames(newCustomProps);
      setParetoObjectives([...DEFAULT_PARETO_OBJECTIVES, ...inferObjectives(newCustomProps)]);
      setMolecules(newMols);
      setCompareIndices([]);
      setSelectedMolIdx(null);
      setHygieneDismissed(true);

      const notes: string[] = [];
      if (cleaned.desalted + desaltedCount > 0) notes.push(`${cleaned.desalted + desaltedCount} desalted`);
      if (cleaned.neutralized > 0) notes.push(`${cleaned.neutralized} neutralized`);
      if (cleaned.deduplicated > 0) notes.push(`${cleaned.deduplicated} dup removed`);
      const summary = notes.length > 0 ? `Cleaned: ${notes.join(', ')}` : `Cleaned ${plural(newMols.length, 'molecule')}`;
      setStatus({ msg: errors > 0 || failedLookups > 0 ? `${summary} (${errors} errors)` : summary, type: 'success' });
      onToast?.(summary);
    } catch {
      onToast?.('Failed to sanitize molecules');
    } finally {
      setCleaningHygiene(false);
    }
  }, [cleaningHygiene, molecules, setMolecules, setCustomPropNames, setParetoObjectives, setCompareIndices, setSelectedMolIdx, onToast]);
  const handleCheckPricesClick = useCallback(async () => {
    if (!onCheckPrices || checkingPrices) return;
    setCheckingPrices(true);
    try {
      await onCheckPrices();
    } finally {
      setCheckingPrices(false);
    }
  }, [onCheckPrices, checkingPrices]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isRDKitReady, setIsRDKitReady] = useState(false);
  const [status, setStatus] = useState<{msg: string, type: 'success'|'error'|'info'}>({ msg: 'loading rdkit...', type: 'info' });
  const [progress, setProgress] = useState<{ done: number; total: number; phase?: 'resolve' | 'analyze' } | null>(null);
  const [chemblInput, setChemblInput] = useState('');
  const [chemblOpen, setChemblOpen] = useState(false);
  const [targetInput, setTargetInput] = useState('');
  const [targetOpen, setTargetOpen] = useState(false);
  // Which tool panel is open in the single-row tool strip (null = none); the cards lead.
  const [openTool, setOpenTool] = useState<'props' | 'substr' | 'range' | null>(null);
  useEffect(() => {
    if (substructureFocusNonce <= 0) return;
    setOpenTool('substr');
    const timer = setTimeout(() => substructureInputRef?.current?.focus(), 60);
    return () => clearTimeout(timer);
  }, [substructureFocusNonce, substructureInputRef]);
  // ChEMBL assay-format filter: avoid mixing biochemical binding/functional with
  // cellular readouts (BAO_LABEL). Defaults to binding (single-protein) assays.
  const [assayFormat, setAssayFormat] = useState<'B' | 'F' | 'all'>('B');
  const [inputCollapsed, setInputCollapsed] = useState(false);
  const [substructureInput, setSubstructureInput] = useState(substructureFilter);
  const [substructureMatchCount, setSubstructureMatchCount] = useState<number | null>(null);
  const [substructureError, setSubstructureError] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const prevMolCount = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const assayFileRef = useRef<HTMLInputElement>(null);
  const [assayStatus, setAssayStatus] = useState<string | null>(null);
  // Input that cannot be read is named line by line rather than counted, so a
  // bad record in a pasted set does not have to be found by bisection.
  const [liveErrors, setLiveErrors] = useState<ParseFailure[]>([]);
  const [failures, setFailures] = useState<ParseFailure[]>([]);
  const [failuresOpen, setFailuresOpen] = useState(false);
  const [stripSalts, setStripSalts] = useState(false);
  const [strictOffline, setStrictOffline] = useState(() => isStrictOfflineMode());
  const allowExternal = !strictOffline;
  const [resolvingNames, setResolvingNames] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const plural = (n: number, singular: string, p = `${singular}s`) => `${n} ${n === 1 ? singular : p}`;
  const hasUnnamedMols = useMemo(() => molecules.some(m => /^mol[\s_]\d+$/i.test(m.name)), [molecules]);

  const toggleStrictOffline = (checked: boolean) => {
    setStrictOffline(checked);
    setStrictOfflineMode(checked);
  };

  useEffect(() => {
    if (focusInputNonce === 0) return;
    setInputCollapsed(false);
    setTimeout(() => {
      textareaRef.current?.focus();
    }, 30);
  }, [focusInputNonce]);

  const handleResolveNames = async () => {
    if (resolvingNames || molecules.length === 0) return;
    setResolvingNames(true);
    setStatus({ msg: 'Resolving molecule names via PubChem...', type: 'info' });
    try {
      await enrichMoleculeNames(molecules, (enriched) => setMolecules(enriched));
      setStatus({ msg: 'Name resolution complete', type: 'success' });
    } catch {
      setStatus({ msg: 'Name resolution failed — PubChem unreachable', type: 'error' });
    } finally {
      setResolvingNames(false);
    }
  };

  // Auto-collapse input and clear status when molecules are first loaded
  useEffect(() => {
    if (molecules.length > 0 && prevMolCount.current === 0) {
      setInputCollapsed(true);
      setStatus({ msg: '', type: 'info' });
    }
    prevMolCount.current = molecules.length;
  }, [molecules.length]);

  const CHUNK_THRESHOLD = 30;

  // Live validation of the pasted text: a token RDKit refuses is reported while
  // it is still being typed, not after an analysis run that silently drops it.
  useEffect(() => {
    if (!isRDKitReady) return;
    const text = input;
    if (!text.trim() || text.includes('\t') || /,/.test(text.split('\n')[0] ?? '')) {
      setLiveErrors([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      validateSmilesLines(text)
        .then((f) => { if (!cancelled) setLiveErrors(f); })
        .catch(() => { if (!cancelled) setLiveErrors([]); });
    }, 400);
    return () => { cancelled = true; clearTimeout(t); };
  }, [input, isRDKitReady]);

  useEffect(() => {
    initRDKitCache()
      .then(() => {
        setIsRDKitReady(true);
        setStatus({ msg: 'RDKit ready. Paste SMILES and click Analyze.', type: 'success' });
        onInitialLoadComplete?.();
      })
      .catch((e) => {
        setStatus({ msg: 'failed to load rdkit: ' + e.message, type: 'error' });
        onInitialLoadComplete?.();
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isRDKitReady || !initialPayloadFromUrl?.trim() || !onUrlPayloadConsumed) return;
    setStatus({ msg: 'Loading from link...', type: 'info' });
    parseAndAnalyze(initialPayloadFromUrl, { stripSalts, allowExternalLookups: allowExternal })
      .then(({ molecules: newMols, errors, failedLookups, desaltedCount = 0 }) => {
        setMolecules(newMols);
        setCompareIndices([]);
        setSelectedMolIdx(null);
        onUrlPayloadConsumed();
        if (allowExternal) {
          enrichMoleculeNames(newMols, (enriched) => setMolecules(enriched));
        }
        if (newMols.length > 0) {
          const desaltNote = desaltedCount > 0 ? ` · ${desaltedCount} desalted` : '';
          setStatus({ msg: `Loaded ${plural(newMols.length, 'molecule')} from link${desaltNote}`, type: 'success' });
          onToast?.('Loaded from link');
        } else {
          setStatus({ msg: 'No valid molecules in link', type: 'error' });
        }
        if (errors > 0 || failedLookups > 0) {
          setStatus((s) => ({ ...s, msg: `${s.msg} (${plural(errors, 'error')}, ${plural(failedLookups, 'lookup failure')})` }));
        }
      })
      .catch((e: unknown) => {
        onUrlPayloadConsumed();
        setStatus({ msg: 'Failed to load from link: ' + (e instanceof Error ? e.message : String(e)), type: 'error' });
      });
  }, [isRDKitReady, initialPayloadFromUrl, onUrlPayloadConsumed, setMolecules, setCompareIndices, setSelectedMolIdx, onToast, stripSalts, allowExternal]);

  const MOL_LIMIT = 2000;

  const handleAnalyzeText = async (rawText: string, source: 'input' | 'clipboard' = 'input') => {
    const trimmed = rawText.trim();
    if (!trimmed || !isRDKitReady) return;
    const lineCount = trimmed.split('\n').filter((l) => l.trim()).length;
    if (lineCount > MOL_LIMIT) {
      const proceed = window.confirm(
        `You're about to analyze ${lineCount.toLocaleString()} molecules. Above ${MOL_LIMIT.toLocaleString()}, performance may degrade significantly (slow parsing, unreadable scatter plots, large memory use).\n\nConsider filtering your dataset first.\n\nContinue anyway?`
      );
      if (!proceed) return;
    }
    setIsLoading(true);
    setProgress(null);
    const useChunked = lineCount >= CHUNK_THRESHOLD;
    setStatus({ msg: useChunked ? `Starting… 0/${lineCount}` : 'Crunching descriptors...', type: 'info' });

    try {
      const result = useChunked
        ? await parseAndAnalyzeChunked(rawText, {
            chunkSize: 25,
            stripSalts,
            allowExternalLookups: allowExternal,
            onProgress: (done, total, phase) => {
              setProgress({ done, total, phase });
              const msg = phase === 'resolve' ? `Resolving names ${done}/${total}...` : `Analyzing ${done}/${total}...`;
              setStatus({ msg, type: 'info' });
            },
          })
        : await parseAndAnalyze(rawText, { stripSalts, allowExternalLookups: allowExternal });
      const { molecules: newMols, errors, failedLookups, customPropNames: newCustomProps, desaltedCount = 0 } = result;
      if (source === 'clipboard' && newMols.length === 0) {
        setStatus({ msg: 'No valid molecules in pasted text', type: 'error' });
        onToast?.('No valid molecules in pasted text');
        return;
      }
      setFailures(result.failures);
      setFailuresOpen(result.failures.length > 0);
      setCustomPropNames(newCustomProps);
      setParetoObjectives([...DEFAULT_PARETO_OBJECTIVES, ...inferObjectives(newCustomProps)]);
      setMolecules(newMols);
      setCompareIndices([]);
      setSelectedMolIdx(null);
      setProgress(null);

      // Background PubChem name enrichment only when user opts in.
      if (allowExternal) {
        enrichMoleculeNames(newMols, (enriched) => setMolecules(enriched));
      }

      let finalMsg = source === 'clipboard'
        ? `Analyzed ${plural(newMols.length, 'molecule')} from clipboard`
        : `${plural(newMols.length, 'molecule')} analyzed`;
      if (desaltedCount > 0) finalMsg += ` · ${desaltedCount} desalted`;
      if (newCustomProps.length > 0) finalMsg += ` · ${plural(newCustomProps.length, 'custom prop')}`;
      if (errors > 0 || failedLookups > 0) {
        finalMsg += ` (${plural(errors, 'error')}, ${plural(failedLookups, 'lookup failure')})`;
        setStatus({ msg: finalMsg, type: 'error' });
      } else {
        setStatus({ msg: finalMsg, type: 'success' });
      }
      if (source === 'clipboard') {
        onToast?.(`Analyzed ${plural(newMols.length, 'molecule')} from clipboard`);
      }
    } catch (e: unknown) {
      setProgress(null);
      setStatus({ msg: 'analysis error: ' + (e instanceof Error ? e.message : String(e)), type: 'error' });
    } finally {
      setIsLoading(false);
    }
  };

  const handleAnalyze = () => handleAnalyzeText(input, 'input');

  const handleExampleLoad = async (key: keyof typeof EXAMPLES) => {
    const text = EXAMPLES[key];
    setInput(text);
    if (!isRDKitReady) return;
    setIsLoading(true);
    setStatus({ msg: 'Analyzing example set…', type: 'info' });
    try {
      const result = await parseAndAnalyze(text, { stripSalts, allowExternalLookups: false });
      setCustomPropNames([]);
      setParetoObjectives(DEFAULT_PARETO_OBJECTIVES);
      setMolecules(result.molecules);
      setCompareIndices([]);
      setSelectedMolIdx(null);
      setStatus({ msg: `${plural(result.molecules.length, 'molecule')} loaded`, type: 'success' });
      onToast?.(`Loaded ${result.molecules.length} molecules`);
    } catch {
      setStatus({ msg: 'Failed to load example', type: 'error' });
    } finally {
      setIsLoading(false);
    }
  };

  const handleAssayMerge = async (file: File) => {
    if (!file.name.match(/\.(csv|tsv|txt)$/i)) {
      setAssayStatus('CSV or TSV file required');
      return;
    }
    const text = await file.text();
    const result = mergeAssayData(text, molecules, customPropNames);
    if (result.newPropNames.length === 0) {
      setAssayStatus('No numeric columns found in file');
      return;
    }
    if (result.matchCount === 0) {
      setAssayStatus('No molecules matched — check SMILES or Name column');
      return;
    }
    // Merge new prop names
    const merged = [...customPropNames];
    for (const n of result.newPropNames) {
      if (!merged.includes(n)) merged.push(n);
    }
    setCustomPropNames(merged);
    // Activate only the columns whose direction can be established by name.
    const newObjs = inferObjectives(
      result.newPropNames.filter(n => !paretoObjectives.find(o => o.key === n)),
    );
    if (newObjs.length > 0) setParetoObjectives([...paretoObjectives, ...newObjs]);
    // Update molecules + recompute Pareto
    computeParetoAndDominance(result.molecules, [...paretoObjectives, ...newObjs]);
    setMolecules([...result.molecules]);
    // Report what actually happened per record rather than a bare count: which
    // key each match was made on, what was aggregated, what disagreed, what was
    // censored, and what failed to match at all.
    const rep = result.report;
    const parts = [`Merged ${result.newPropNames.join(', ')} — ${rep.matched}/${molecules.length} matched`];
    const via = [
      rep.matchedBy.canonicalSmiles ? `${rep.matchedBy.canonicalSmiles} by structure` : '',
      rep.matchedBy.inchi ? `${rep.matchedBy.inchi} by InChI` : '',
      rep.matchedBy.name ? `${rep.matchedBy.name} by name` : '',
    ].filter(Boolean);
    if (via.length) parts.push(`(${via.join(', ')})`);
    if (rep.aggregated) parts.push(`${rep.aggregated} aggregated from replicates (median)`);
    if (rep.conflicts.length) parts.push(`${rep.conflicts.length} with disagreeing replicates`);
    if (rep.censored.length) parts.push(`${rep.censored.length} censored value(s) excluded`);
    if (rep.unmatchedRows.length) parts.push(`${rep.unmatchedRows.length} row(s) unmatched`);
    const mixedUnits = Object.entries(rep.unitsByColumn).filter(([, u]) => u.length > 1);
    if (mixedUnits.length) parts.push(`mixed units in ${mixedUnits.map(([c]) => c).join(', ')}`);
    setAssayStatus(parts.join(' · '));
    onToast?.(`Assay data merged: ${result.matchCount} matches`);
  };

  // Per-column coverage: how many molecules carry a usable value. A molecule
  // missing a value for an active objective is excluded from the dominance
  // comparison entirely, so a sparse column has to be visible *before* it is
  // switched on — otherwise the front shrinking looks like a bug.
  const coverage = useMemo(() => {
    const map = new Map<string, number>();
    for (const name of customPropNames) map.set(name, 0);
    for (const m of molecules) {
      for (const name of customPropNames) {
        const v = m.customProps[name];
        if (typeof v === 'number' && Number.isFinite(v)) map.set(name, (map.get(name) ?? 0) + 1);
      }
    }
    return map;
  }, [molecules, customPropNames]);

  /** Quiet "n/N" note, shown only when a column is incomplete. */
  const CoverageNote = ({ objKey }: { objKey: string }) => {
    const n = coverage.get(objKey) ?? 0;
    if (molecules.length === 0 || n === molecules.length) return null;
    return (
      <span
        className="text-[10px] text-[var(--text2)] tabular-nums"
        title={`${molecules.length - n} of ${molecules.length} molecules have no value for ${objKey}; while this objective is active they are left unranked rather than scored`}
      >
        {n}/{molecules.length}
      </span>
    );
  };

  const handleFileUpload = async (file: File) => {
    if (!isRDKitReady) {
      setStatus({ msg: 'Waiting for RDKit...', type: 'info' });
      return;
    }

    const isSDF = file.name.match(/\.(sdf|sd)$/i);
    const isCSV = file.name.match(/\.(csv|tsv|txt)$/i);

    if (!isSDF && !isCSV) {
      setStatus({ msg: 'Supported formats: .sdf, .sd, .csv, .tsv, .txt', type: 'error' });
      return;
    }

    setIsLoading(true);
    setStatus({ msg: isSDF ? 'Parsing SDF...' : 'Parsing CSV/TSV...', type: 'info' });

    try {
      const text = await file.text();

      if (isSDF) {
        const lines = await parseSDFFile(text);
        if (lines.length === 0) {
          setStatus({ msg: 'No valid molecules found in SDF', type: 'error' });
          return;
        }
        const sdfResult = await parseAndAnalyze(lines.join('\n'));
        const { molecules: newMols, errors, failedLookups } = sdfResult;
        setFailures(sdfResult.failures);
        setFailuresOpen(sdfResult.failures.length > 0);
        setCustomPropNames([]);
        setParetoObjectives(DEFAULT_PARETO_OBJECTIVES);
        setMolecules(newMols);
        setCompareIndices([]);
        setSelectedMolIdx(null);
        setInput(lines.join('\n'));
        let finalMsg = `Loaded ${newMols.length} molecules from ${file.name}`;
        if (errors > 0 || failedLookups > 0) finalMsg += ` (${errors} errors, ${failedLookups} lookup failures)`;
        setStatus({ msg: finalMsg, type: errors + failedLookups > 0 ? 'error' : 'success' });
        onToast?.(`Loaded ${newMols.length} from SDF`);
      } else {
        // CSV/TSV — paste the raw text into input and trigger analyze
        setInput(text);
        const result = await parseAndAnalyze(text);
        const { molecules: newMols, errors, failedLookups, customPropNames: newCustomProps } = result;
        setFailures(result.failures);
        setFailuresOpen(result.failures.length > 0);
        setCustomPropNames(newCustomProps);
        // See the note above: columns are offered, not silently optimised.
        setParetoObjectives([...DEFAULT_PARETO_OBJECTIVES, ...inferObjectives(newCustomProps)]);
        setMolecules(newMols);
        setCompareIndices([]);
        setSelectedMolIdx(null);
        let finalMsg = `Loaded ${newMols.length} molecules from ${file.name}`;
        if (newCustomProps.length > 0) finalMsg += ` + ${newCustomProps.length} custom properties`;
        if (errors > 0 || failedLookups > 0) finalMsg += ` (${errors} errors)`;
        setStatus({ msg: finalMsg, type: errors + failedLookups > 0 ? 'error' : 'success' });
        onToast?.(`Loaded ${newMols.length} from ${file.name}`);
      }
    } catch (e: unknown) {
      setStatus({ msg: 'File parse error: ' + (e instanceof Error ? e.message : String(e)), type: 'error' });
    } finally {
      setIsLoading(false);
    }
  };

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFileUpload(file);
    e.target.value = '';
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFileUpload(file);
  };

  const onDragOver = (e: React.DragEvent) => {
    const hasFiles = e.dataTransfer.types?.includes('Files') ?? false;
    if (hasFiles) e.preventDefault();
  };

  const onDragEnter = (e: React.DragEvent) => {
    const hasFiles = e.dataTransfer.types?.includes('Files') ?? false;
    if (hasFiles) { e.preventDefault(); setIsDragging(true); }
  };

  const onDragLeave = (e: React.DragEvent) => {
    // Only clear if leaving the element itself (not entering a child)
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsDragging(false);
    }
  };

  const handleFetchChEMBL = async () => {
    const ids = chemblInput.split(/[\s,;]+/).filter((s) => s.trim().toUpperCase().startsWith('CHEMBL'));
    if (ids.length === 0) {
      setStatus({ msg: 'Enter ChEMBL IDs (e.g. CHEMBL1, CHEMBL2)', type: 'error' });
      return;
    }
    if (!isRDKitReady) return;
    setIsLoading(true);
    setProgress({ done: 0, total: ids.length });
    setStatus({ msg: `Fetching ChEMBL ${0}/${ids.length}...`, type: 'info' });
    try {
      const lines = await fetchChEMBLBatch(ids, (done, total) => {
        setProgress({ done, total });
        setStatus({ msg: `Fetching ChEMBL ${done}/${total}...`, type: 'info' });
      });
      setProgress(null);
      if (lines.length === 0) {
        setStatus({ msg: 'No molecules found for these ChEMBL IDs', type: 'error' });
        return;
      }
      setInput(lines.join('\n'));
      const { molecules: newMols, errors, failedLookups } = await parseAndAnalyze(lines.join('\n'), { stripSalts, allowExternalLookups: false });
      setCustomPropNames([]);
      setParetoObjectives(DEFAULT_PARETO_OBJECTIVES);
      setMolecules(newMols);
      setCompareIndices([]);
      setSelectedMolIdx(null);
      setStatus({ msg: `Loaded ${newMols.length} from ChEMBL${errors + failedLookups > 0 ? ` (${plural(errors, 'error')}, ${failedLookups} not found)` : ''}`, type: errors + failedLookups > 0 ? 'error' : 'success' });
      setChemblOpen(false);
      setChemblInput('');
    } catch (e: unknown) {
      setProgress(null);
      setStatus({ msg: 'ChEMBL fetch error: ' + (e instanceof Error ? e.message : String(e)), type: 'error' });
    } finally {
      setIsLoading(false);
    }
  };


  const handleFetchTarget = async () => {
    if (!targetInput.trim() || !isRDKitReady) return;
    setIsLoading(true);
    setStatus({ msg: 'Fetching from ChEMBL API...', type: 'info' });

    try {
      const targetId = targetInput.trim().toUpperCase();
      const assayParam = assayFormat === 'all' ? '' : `&assay_type=${assayFormat}`;
      const baseUrl = `https://www.ebi.ac.uk/chembl/api/data/activity.json?target_chembl_id=${targetId}&pchembl_value__gte=5&standard_relation=%3D&potential_duplicate=0${assayParam}&limit=1000`;

      // Paginate up to 5 pages (cap 5,000 activities) so large targets aren't truncated at 500.
      const allActivities: (ChEMBLActivityRecord & { bao_label?: string; assay_type?: string })[] = [];
      let nextUrl: string | null = baseUrl;
      let page = 0;
      const MAX_PAGES = 5;
      while (nextUrl && page < MAX_PAGES) {
        page++;
        setStatus({ msg: `Fetching ${targetId} page ${page}/${MAX_PAGES} (${allActivities.length} records)...`, type: 'info' });
        const res: Response = await fetch(nextUrl);
        if (!res.ok) throw new Error(`ChEMBL API error: ${res.status}`);
        const data = (await res.json()) as {
          activities?: (ChEMBLActivityRecord & { bao_label?: string; assay_type?: string })[];
          page_meta?: { next?: string | null };
        };
        const batch = Array.isArray(data.activities) ? data.activities : [];
        allActivities.push(...batch);
        const relNext = data.page_meta?.next;
        nextUrl = typeof relNext === 'string' && relNext ? `https://www.ebi.ac.uk${relNext}` : null;
        if (batch.length === 0) break;
      }

      if (allActivities.length === 0) {
        setStatus({ msg: 'No active compounds found for this target / assay format', type: 'error' });
        setIsLoading(false);
        return;
      }

      // Summarize BAO_LABEL composition for transparency.
      const baoCounts = new Map<string, number>();
      for (const act of allActivities) {
        const label = act.bao_label || act.assay_type || 'unspecified';
        baoCounts.set(label, (baoCounts.get(label) ?? 0) + 1);
      }
      const baoSummary = Array.from(baoCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `${k}: ${v}`)
        .join(' · ');

      // Deduplicate by canonical SMILES and aggregate repeated measurements via median.
      const entries = aggregateChEMBLActivities(allActivities);
      setStatus({ msg: `Found ${entries.length} unique compounds, analyzing...`, type: 'info' });

      const lines = entries.map(e => `${e.smiles} ${e.name}`).join('\n');
      const result = await parseAndAnalyze(lines, { stripSalts, allowExternalLookups: false });

      const entryByName = new Map(entries.map(e => [e.name, e]));
      for (const mol of result.molecules) {
        const entry = entryByName.get(mol.name);
        if (!entry) continue;
        mol.customProps = mol.customProps || {};
        mol.customProps['pChEMBL'] = entry.pchembl;
        if (entry.ic50 > 0) mol.customProps['IC50_nM'] = entry.ic50;
      }

      const customProps = ['pChEMBL'];
      if (entries.some(e => e.ic50 > 0)) customProps.push('IC50_nM');

      setCustomPropNames([...result.customPropNames, ...customProps]);
      setParetoObjectives([
        ...DEFAULT_PARETO_OBJECTIVES,
        { key: 'pChEMBL', direction: 'max' as const },
      ]);
      setMolecules(result.molecules);
      setCompareIndices([]);
      setSelectedMolIdx(null);
      setInput(lines);
      const fmtLabel = assayFormat === 'B' ? 'binding' : assayFormat === 'F' ? 'functional' : 'all formats';
      setStatus({ msg: `Loaded ${result.molecules.length} compounds from ${targetId} (${allActivities.length} ${fmtLabel} activities, median aggregated) — assays: ${baoSummary}`, type: 'success' });
      onToast?.(`${result.molecules.length} compounds from ${targetId} (${fmtLabel})`);
    } catch (e: unknown) {
      setStatus({ msg: `ChEMBL error: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!droppedFile || !isRDKitReady) return;
    void handleFileUpload(droppedFile);
    onDroppedFileConsumed?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [droppedFile, isRDKitReady]);

  useEffect(() => {
    if (!pastedPayload?.text || !isRDKitReady) return;
    const text = pastedPayload.text;
    onPastedPayloadConsumed?.();
    setInput(text);
    void handleAnalyzeText(text, 'clipboard');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pastedPayload, isRDKitReady]);

  const activeRangeFilterCount = useMemo(() => {
    return paretoObjectives.filter(({ key }) => {
      const f = propertyFilters[key];
      if (!f) return false;
      const vals = molecules
        .map((m) => (key in m.props ? (m.props[key as keyof Molecule['props']] as number) : m.customProps?.[key]))
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      if (vals.length === 0) return false;
      const lo = Math.min(...vals);
      const hi = Math.max(...vals);
      const eps = (hi - lo) * 0.001;
      return f.min > lo + eps || f.max < hi - eps;
    }).length;
  }, [molecules, paretoObjectives, propertyFilters]);

  return (
    <aside className="border-r border-[var(--border-5)] p-4 flex flex-col h-full max-h-[calc(100vh-48px)] overflow-hidden">
      <div className="min-h-0 overflow-y-auto custom-scrollbar">
      {molecules.length > 0 && inputCollapsed ? (
        <button
          type="button"
          onClick={() => setInputCollapsed(false)}
          onDrop={onDrop}
          onDragOver={onDragOver}
          onDragEnter={onDragEnter}
          onDragLeave={onDragLeave}
          className={`w-full flex items-center justify-between px-2.5 h-8 rounded-lg border text-[11px] font-medium cursor-pointer select-none transition-colors ${
            isDragging
              ? 'border-dashed border-[var(--accent)] bg-accent/10 text-[var(--text-heading)]'
              : 'border-[var(--border-5)] bg-[var(--surface)] text-[var(--text2)] hover:border-[var(--border-20)] hover:text-[var(--text-heading)]'
          }`}
        >
          <span className="uppercase tracking-[0.06em]">
            {isDragging ? 'Drop file to import' : `${plural(molecules.length, 'molecule')} loaded`}
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] text-[var(--accent-fg)]">
            <span>Edit</span>
            <ChevronDown size={13} />
          </span>
        </button>
      ) : (
        <>
          {molecules.length > 0 ? (
            <button
              type="button"
              onClick={() => setInputCollapsed(true)}
              title="Collapse input"
              className="w-full flex items-center justify-between mb-2 text-[11px] uppercase tracking-[1.2px] text-text2/70 font-medium hover:text-[var(--text)] transition-colors"
            >
              <span>Input SMILES</span>
              <ChevronDown size={13} className="rotate-180 text-[var(--text2)]" />
            </button>
          ) : (
            <div className="mb-2 text-[11px] uppercase tracking-[1.2px] text-text2/70 font-medium">
              Input SMILES
            </div>
          )}
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onDrop={onDrop}
            onDragOver={onDragOver}
            onDragEnter={onDragEnter}
            onDragLeave={onDragLeave}
            className={`w-full h-[140px] bg-[var(--surface)] border rounded-lg text-[var(--text)] font-mono text-[12px] p-3 resize-y outline-none transition-colors focus:border-[var(--accent)] ${
              isDragging ? 'border-[var(--accent)] border-dashed bg-accent/10' : 'border-[var(--border-10)]'
            }`}
            placeholder={"SMILES name (one per line)\nCC(=O)Oc1ccccc1C(=O)O aspirin\nCC(C)Cc1ccc(cc1)C(C)C(=O)O ibuprofen\n\nor drop a CSV, SDF, or TSV file"}
          />
          {liveErrors.length > 0 && (
            <div className="mt-2 border border-[var(--border-5)] rounded-md bg-[var(--surface2)] px-2.5 py-2">
              <p className="text-[11px] text-[var(--text-heading)] font-medium">
                {liveErrors.length} line{liveErrors.length === 1 ? '' : 's'} RDKit cannot read
              </p>
              <ul className="mt-1 space-y-1 max-h-[108px] overflow-y-auto custom-scrollbar">
                {liveErrors.slice(0, 12).map(f => (
                  <li key={f.row} className="text-[11px] leading-snug">
                    <span className="font-mono text-[var(--text2)] tabular-nums">line {f.row}</span>{' '}
                    <span className="font-mono text-[var(--text)]">{f.text.length > 30 ? `${f.text.slice(0, 30)}…` : f.text}</span>
                    <span className="block text-[var(--text2)]">{f.reason}</span>
                  </li>
                ))}
              </ul>
              {liveErrors.length > 12 && (
                <p className="mt-1 text-[10px] text-[var(--text2)]">and {liveErrors.length - 12} more</p>
              )}
            </div>
          )}
          <div className="flex gap-1.5 mt-2.5">
            <button
              type="button"
              onClick={handleAnalyze}
              disabled={isLoading || !input.trim() || !isRDKitReady}
              className="flex-1 h-9 bg-[var(--accent)] text-white rounded-lg text-[12px] font-semibold inline-flex items-center justify-center gap-2 hover:bg-[var(--accent2)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {isLoading ? <span className="spinner-ring" /> : null}
              {isLoading ? 'Analyzing…' : (isRDKitReady ? 'Analyze' : 'Loading RDKit…')}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".sdf,.sd,.csv,.tsv,.txt"
              className="hidden"
              onChange={onFileChange}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={!isRDKitReady || isLoading}
              title="Upload .sdf, .csv, .tsv, or .txt file"
              className="h-9 px-3 bg-[var(--surface2)] border border-[var(--border-10)] rounded-lg text-[12px] font-medium text-[var(--text)] hover:border-[var(--accent)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
            >
              File
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const text = await navigator.clipboard.readText();
                  if (!text.trim()) { onToast?.('Clipboard is empty'); return; }
                  setInput(text);
                  const lines = text.trim().split('\n');
                  if (lines.length >= 2 && (text.includes('\t') || text.includes(','))) {
                    setTimeout(() => handleAnalyze(), 0);
                  }
                } catch {
                  onToast?.('Clipboard access denied — paste manually into the text box');
                }
              }}
              disabled={!isRDKitReady || isLoading}
              title="Paste TSV or CSV data from clipboard"
              className="h-9 px-3 bg-[var(--surface2)] border border-[var(--border-10)] rounded-lg text-[12px] font-medium text-[var(--text)] hover:border-[var(--accent)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
            >
              Paste
            </button>
          </div>
          {/* Opt-in salt stripping & Strict Offline Mode */}
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text2)]">
            <label className="flex items-center gap-1.5 cursor-pointer" title="Strip common inorganic counter-ions (Na+, Cl-, HCl, etc.) on parse">
              <input
                type="checkbox"
                checked={stripSalts}
                onChange={(e) => setStripSalts(e.target.checked)}
              />
              <span>Strip salts</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer" title="When enabled, blocks all external PubChem 3D and name requests so SMILES never leave your browser.">
              <input
                type="checkbox"
                checked={strictOffline}
                onChange={(e) => toggleStrictOffline(e.target.checked)}
              />
              <span>Strict offline</span>
            </label>
          </div>
          {hasUnnamedMols && (
            <button
              type="button"
              onClick={handleResolveNames}
              disabled={resolvingNames}
              className="mt-2 w-full px-2.5 py-1.5 bg-[var(--surface2)] border border-[var(--border-5)] rounded text-[11px] text-[var(--text2)] hover:text-[var(--text)] hover:border-[var(--accent)] transition-colors disabled:opacity-40"
              title="Sends unnamed molecule SMILES to PubChem to retrieve common names"
            >
              {resolvingNames ? 'Resolving names...' : 'Resolve names via PubChem'}
            </button>
          )}
          {/* Assay merge — only when molecules already loaded */}
          {molecules.length > 0 && (
            <div className="mt-2">
              <input
                ref={assayFileRef}
                type="file"
                accept=".csv,.tsv,.txt"
                className="hidden"
                onChange={async e => {
                  const f = e.target.files?.[0];
                  if (f) await handleAssayMerge(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => { setAssayStatus(null); assayFileRef.current?.click(); }}
                className="w-full text-left px-3 py-2 bg-[var(--surface)] border border-[var(--border-5)] rounded-md text-[12px] text-[var(--text2)] hover:border-[var(--accent)] hover:text-[var(--text)] transition-colors"
              >
                <span className="text-[var(--text)] font-medium">Merge assay data</span>
                <span className="block text-[10px] text-text2/70 mt-0.5">Add IC50, Ki, pIC50 columns to loaded molecules</span>
              </button>
              {assayStatus && (
                <div className={`mt-1 text-[11px] ${assayStatus.startsWith('No') || assayStatus.startsWith('CSV') ? 'text-[var(--red)]' : 'text-[var(--green)]'}`}>
                  {assayStatus}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {status.msg && (
        <div className={`mt-2 text-[11px] ${status.type === 'error' ? 'text-[var(--status-fail)]' : status.type === 'success' ? 'text-[var(--green)]' : 'text-[var(--text2)]'}`}>
          {status.msg}
        </div>
      )}
      {failures.length > 0 && (
        <div className="mt-1.5">
          <button
            onClick={() => setFailuresOpen(o => !o)}
            className="text-[11px] text-[var(--text2)] underline underline-offset-2 hover:text-[var(--text-heading)] transition-colors"
            aria-expanded={failuresOpen}
          >
            {failuresOpen ? 'Hide' : 'Show'} the {failures.length} record{failures.length === 1 ? '' : 's'} that could not be read
          </button>
          {failuresOpen && (
            <ul className="mt-1 space-y-1 max-h-[140px] overflow-y-auto custom-scrollbar border border-[var(--border-5)] rounded-md bg-[var(--surface2)] px-2.5 py-2">
              {failures.map(f => (
                <li key={f.row} className="text-[11px] leading-snug">
                  <span className="font-mono text-[var(--text2)] tabular-nums">row {f.row}</span>{' '}
                  <span className="font-mono text-[var(--text)]">{f.text.length > 30 ? `${f.text.slice(0, 30)}…` : f.text}</span>
                  <span className="block text-[var(--text2)]">{f.reason}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {progress && (
        <div className="mt-1.5 h-1 bg-[var(--bg)] rounded-full overflow-hidden">
          <div
            className="h-full bg-[var(--accent)] transition-all duration-300"
            style={{ width: `${(progress.done / progress.total) * 100}%` }}
          />
        </div>
      )}

      {/* Quick Load + ChEMBL: show when no molecules, hide behind toggle when loaded */}
      {molecules.length === 0 ? (
        <>
          <div className="mt-3">
            <div className="text-[11px] uppercase tracking-[1.2px] text-text2/70 mb-2 font-medium">
              Quick Load
            </div>
            {Object.entries({
              'Kinase inhibitors': 'kinase',
              'FDA approved drugs': 'fda_approved',
              'Statins': 'statins',
              'CNS drugs': 'cns_drugs',
              'Antihypertensives': 'antihypertensives',
            }).map(([name, key]) => (
              <button
                key={key}
                onClick={() => handleExampleLoad(key as keyof typeof EXAMPLES)}
                className="w-full text-left p-2 bg-[var(--surface)] border border-[var(--border-5)] rounded-md text-[var(--text2)] text-[12px] mb-1.5 transition-colors hover:border-[var(--accent)] hover:text-[var(--text)]"
              >
                <span className="text-[var(--text)] font-medium">{name}</span>
              </button>
            ))}
          </div>

          <div className="mt-3">
            <button
              type="button"
              onClick={() => setChemblOpen(!chemblOpen)}
              className="w-full text-left p-2 bg-[var(--surface)] border border-[var(--border-5)] rounded-md text-[var(--text2)] text-[12px] transition-colors hover:border-[var(--accent)] hover:text-[var(--text)]"
            >
              <span className="text-[var(--text)] font-medium">Fetch by ChEMBL IDs</span>
            </button>
            {chemblOpen && (
              <div className="mt-2 p-2 bg-[var(--bg)] border border-[var(--border-5)] rounded-md">
                <input
                  type="text"
                  value={chemblInput}
                  onChange={(e) => setChemblInput(e.target.value)}
                  placeholder="CHEMBL1, CHEMBL2, ..."
                  className="w-full bg-[var(--surface)] border border-[var(--border-5)] rounded px-2 py-1.5 text-[12px] text-[var(--text)] placeholder-[var(--text2)] outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  onClick={handleFetchChEMBL}
                  disabled={!isRDKitReady || isLoading}
                  className="mt-2 w-full py-1.5 bg-[var(--accent)] text-white text-[12px] font-medium rounded hover:bg-[var(--accent2)] disabled:opacity-40"
                >
                  Fetch and analyze
                </button>
              </div>
            )}
          </div>

          <div className="mt-2">
            <button
              type="button"
              onClick={() => setTargetOpen(!targetOpen)}
              className="w-full text-left p-2 bg-[var(--surface)] border border-[var(--border-5)] rounded-md text-[var(--text2)] text-[12px] transition-colors hover:border-[var(--accent)] hover:text-[var(--text)]"
            >
              <span className="text-[var(--text)] font-medium">Fetch by Target</span>
              <span className="ml-2 text-[10px] text-[var(--text2)]">pChEMBL ≥ 5</span>
            </button>
            {targetOpen && (
              <div className="mt-2 p-2 bg-[var(--bg)] border border-[var(--border-5)] rounded-md">
                <input
                  type="text"
                  value={targetInput}
                  onChange={(e) => setTargetInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleFetchTarget(); }}
                  placeholder="e.g. CHEMBL203 (EGFR)"
                  className="w-full bg-[var(--surface)] border border-[var(--border-5)] rounded px-2 py-1.5 text-[12px] text-[var(--text)] placeholder-[var(--text2)] outline-none focus:border-[var(--accent)]"
                />
                <p className="mt-1.5 text-[10px] text-[var(--text2)] leading-snug">
                  CHEMBL203 = EGFR · CHEMBL279 = VEGFR2 · CHEMBL301 = BRAF
                </p>
                <label className="mt-2 flex items-center gap-2 text-[11px] text-[var(--text2)]" title="Restrict to one assay format so heterogeneous BAO_LABEL readouts (binding vs functional vs cellular) are not pooled into one pChEMBL objective.">
                  <span>Assay format</span>
                  <select
                    value={assayFormat}
                    onChange={(e) => setAssayFormat(e.target.value as 'B' | 'F' | 'all')}
                    className="flex-1 bg-[var(--surface)] border border-[var(--border-5)] rounded px-2 py-1 text-[11px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  >
                    <option value="B">Binding (biochemical)</option>
                    <option value="F">Functional</option>
                    <option value="all">All formats (mixed)</option>
                  </select>
                </label>
                <button
                  type="button"
                  onClick={handleFetchTarget}
                  disabled={!isRDKitReady || isLoading || !targetInput.trim()}
                  className="mt-2 w-full py-1.5 bg-[var(--accent)] text-white text-[12px] font-medium rounded hover:bg-[var(--accent2)] disabled:opacity-40"
                >
                  Fetch compounds
                </button>
              </div>
            )}
          </div>
        </>
      ) : null}

      {/* Assay Data Merge — hidden in expanded input view instead */}

      {/* Tools — one quiet row of triggers with active indicators */}
      {molecules.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px]">
          {([
            ['props', 'Properties', paretoObjectives.length],
            ['substr', 'Substructure', substructureFilter.trim() ? 1 : 0],
            ['range', 'Ranges', activeRangeFilterCount],
          ] as const).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              onClick={() => setOpenTool(o => (o === id ? null : id))}
              className={`inline-flex items-center gap-1 transition-colors ${
                openTool === id
                  ? 'text-[var(--accent-fg)] font-medium'
                  : 'text-[var(--text2)] hover:text-[var(--text)]'
              }`}
            >
              <span>{label}</span>
              {count > 0 && (
                <span className="inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full text-[9px] font-mono bg-accent/15 text-[var(--accent-fg)]">
                  {count}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {/* Molecular Properties panel */}
      {molecules.length > 0 && openTool === 'props' && (
          <div className="mt-2 p-2 bg-[var(--bg)] border border-[var(--border-5)] rounded-md space-y-1">
            {/* Built-in properties — synthetic complexity (make-ability) leads */}
            {(['SC', 'MW', 'LogP', 'HBD', 'HBA', 'TPSA', 'RotBonds'] as const).map(key => {
              const obj = paretoObjectives.find(o => o.key === key);
              const isActive = !!obj;
              return (
                <div key={key} className="flex items-center gap-2 text-[11px]">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={() => {
                      if (isActive) {
                        setParetoObjectives(paretoObjectives.filter(o => o.key !== key));
                      } else {
                        setParetoObjectives([...paretoObjectives, { key, direction: 'min' }]);
                      }
                    }}
                    className=""
                  />
                  <span className="text-[var(--text)] flex-1 min-w-0 truncate" title={key === 'SC' ? 'Untrained synthetic-complexity estimate (1 easy to 10 hard) computed from structure. Lower = easier to make.' : key === 'RotBonds' ? 'Rotatable Bonds' : undefined}>
                    {key === 'SC' ? 'Synth. est.' : key === 'RotBonds' ? 'RotB' : key}
                  </span>
                  {isActive && (
                    <button
                      type="button"
                      onClick={() => setParetoObjectives(paretoObjectives.map(o => o.key === key ? { ...o, direction: o.direction === 'min' ? 'max' : 'min' } : o))}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                        obj.direction === 'min'
                          ? 'bg-accent/15 border-accent/40 text-[var(--accent-fg)]'
                          : 'bg-[var(--selection-bg)] border-selection/40 text-[var(--selection)]'
                      }`}
                    >
                      {obj.direction}
                    </button>
                  )}
                </div>
              );
            })}
            {/* QED — built-in drug-likeness score, maximize */}
            {(() => {
              const obj = paretoObjectives.find(o => o.key === 'QED');
              const isActive = !!obj;
              return (
                <div className="flex items-center gap-2 text-[11px]">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={() => {
                      if (isActive) setParetoObjectives(paretoObjectives.filter(o => o.key !== 'QED'));
                      else setParetoObjectives([...paretoObjectives, { key: 'QED', direction: 'max' }]);
                    }}
                    className=""
                  />
                  <span className="text-[var(--text)] flex-1 min-w-0 truncate" title="Quantitative Estimate of Drug-likeness (Bickerton 2012, 116 structural alert SMARTS)">QED</span>
                  {isActive && (
                    <button
                      onClick={() => setParetoObjectives(paretoObjectives.map(o => o.key === 'QED' ? { ...o, direction: o.direction === 'min' ? 'max' : 'min' } : o))}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                        obj.direction === 'min'
                          ? 'bg-accent/15 border-accent/40 text-[var(--accent-fg)]'
                          : 'bg-[var(--selection-bg)] border-selection/40 text-[var(--selection)]'
                      }`}
                    >
                      {obj.direction}
                    </button>
                  )}
                </div>
              );
            })()}
            {/* Custom properties (non-ADMET only) */}
            {customPropNames.filter(k => !admetPropNames.includes(k)).length > 0 && (
              <>
                <div className="border-t border-[var(--border-5)] pt-1 mt-1">
                  <span className="text-[10px] text-text2/60 uppercase tracking-wider">Custom</span>
                </div>
                {customPropNames.filter(k => !admetPropNames.includes(k)).map(key => {
                  const obj = paretoObjectives.find(o => o.key === key);
                  const isActive = !!obj;
                  return (
                    <div key={key} className="flex items-center gap-2 text-[11px]">
                      <input
                        type="checkbox"
                        checked={isActive}
                        onChange={() => {
                          if (isActive) {
                            setParetoObjectives(paretoObjectives.filter(o => o.key !== key));
                          } else {
                            setParetoObjectives([...paretoObjectives, { key, direction: inferObjectiveDirection(key) ?? 'min' }]);
                          }
                        }}
                        className=""
                      />
                      <span className="text-[var(--selection)] flex-1 min-w-0 truncate" title={key}>{labelFor(key)}</span>
                      <CoverageNote objKey={key} />
                      {isActive && (
                        <button
                          onClick={() => setParetoObjectives(paretoObjectives.map(o => o.key === key ? { ...o, direction: o.direction === 'min' ? 'max' : 'min' } : o))}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                            obj.direction === 'min'
                              ? 'bg-accent/15 border-accent/40 text-[var(--accent-fg)]'
                              : 'bg-[var(--selection-bg)] border-selection/40 text-[var(--selection)]'
                          }`}
                        >
                          {obj.direction}
                        </button>
                      )}
                    </div>
                  );
                })}
              </>
            )}
            {/* ADMET Predictions */}
            {admetPropNames.length > 0 && (() => {
              const ADMET_PRESETS: { label: string; keys: { key: string; dir: 'min' | 'max' }[] }[] = [
                { label: 'Drug Safety', keys: [{ key: 'hERG', dir: 'min' }, { key: 'AMES', dir: 'min' }, { key: 'DILI', dir: 'min' }, { key: 'ClinTox', dir: 'min' }] },
                { label: 'Oral Profile', keys: [{ key: 'HIA_Hou', dir: 'max' }, { key: 'BBB_Martins', dir: 'max' }, { key: 'Pgp_Broccatelli', dir: 'min' }, { key: 'Bioavailability_Ma', dir: 'max' }] },
                { label: 'Metabolism', keys: [{ key: 'CYP2C9_Veith', dir: 'min' }, { key: 'CYP2D6_Veith', dir: 'min' }, { key: 'CYP3A4_Veith', dir: 'min' }, { key: 'CYP1A2_Veith', dir: 'min' }] },
              ];
              return (
                <>
                  <div className="border-t border-[var(--border-5)] pt-1 mt-1">
                    <span className="text-[10px] text-status-warn/75 uppercase tracking-wider">ADMET Predictions</span>
                  </div>
                  <div className="flex flex-wrap gap-1 mt-1 mb-1">
                    {ADMET_PRESETS.map(preset => {
                      // When the user has imported an experimental column of the
                      // same name, the prediction is stored as "<key> (pred)".
                      // Resolve to whichever column is actually present so the
                      // preset does not silently shrink to fewer objectives.
                      const availableKeys = preset.keys
                        .map(k => {
                          const actual = admetPropNames.includes(k.key) ? k.key
                            : admetPropNames.includes(`${k.key} (pred)`) ? `${k.key} (pred)`
                            : null;
                          return actual === null ? null : { key: actual, dir: k.dir };
                        })
                        .filter((k): k is { key: string; dir: 'min' | 'max' } => k !== null);
                      if (availableKeys.length === 0) return null;
                      const allActive = availableKeys.every(k => paretoObjectives.some(o => o.key === k.key));
                      return (
                        <button
                          key={preset.label}
                          onClick={() => {
                            if (allActive) {
                              setParetoObjectives(paretoObjectives.filter(o => !availableKeys.some(k => k.key === o.key)));
                            } else {
                              const toAdd = availableKeys.filter(k => !paretoObjectives.some(o => o.key === k.key));
                              setParetoObjectives([...paretoObjectives, ...toAdd.map(k => ({ key: k.key, direction: k.dir }))]);
                            }
                          }}
                          className={`px-2 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                            allActive
                              ? 'bg-[var(--status-warn-bg)] border-status-warn/40 text-[var(--status-warn)]'
                              : 'bg-[var(--surface2)] border-[var(--border-10)] text-[var(--text2)] hover:border-status-warn/40'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  {admetPropNames.map(key => {
                    const obj = paretoObjectives.find(o => o.key === key);
                    const isActive = !!obj;
                    return (
                      <div key={key} className="flex items-center gap-2 text-[11px]">
                        <input
                          type="checkbox"
                          checked={isActive}
                          onChange={() => {
                            if (isActive) {
                              setParetoObjectives(paretoObjectives.filter(o => o.key !== key));
                            } else {
                              setParetoObjectives([...paretoObjectives, { key, direction: 'min' }]);
                            }
                          }}
                          className=""
                        />
                        <span className="text-[var(--status-warn)] flex-1 min-w-0 truncate" title={key}>{labelFor(key)}</span>
                        <CoverageNote objKey={key} />
                        {isActive && (
                          <button
                            onClick={() => setParetoObjectives(paretoObjectives.map(o => o.key === key ? { ...o, direction: o.direction === 'min' ? 'max' : 'min' } : o))}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                              obj.direction === 'min'
                                ? 'bg-accent/15 border-accent/40 text-[var(--accent-fg)]'
                                : 'bg-[var(--status-warn-bg)] border-status-warn/40 text-[var(--status-warn)]'
                            }`}
                          >
                            {obj.direction}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </>
              );
            })()}
          </div>
      )}

      {/* Substructure panel */}
      {molecules.length > 0 && openTool === 'substr' && (
        <div className="mt-2">
          <div className="flex gap-1.5">
            <div className="relative flex-1">
              <input
                ref={substructureInputRef}
                type="text"
                value={substructureInput}
                onChange={(e) => setSubstructureInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const smarts = substructureInput.trim();
                    if (!smarts) {
                      onSubstructureFilterChange?.('');
                      setSubstructureMatchCount(null);
                      setSubstructureError(false);
                      return;
                    }
                    const indices = filterBySubstructure(molecules, smarts);
                    if (indices.length === 0 && smarts) {
                      // Could be an invalid SMARTS or genuinely no matches
                      setSubstructureError(false);
                    } else {
                      setSubstructureError(false);
                    }
                    setSubstructureMatchCount(indices.length);
                    onSubstructureFilterChange?.(smarts);
                  }
                }}
                placeholder="SMARTS (e.g. c1ccccc1)"
                className={`w-full bg-[var(--surface)] border rounded px-2 py-1.5 text-[12px] font-mono text-[var(--text)] placeholder-text2/60 outline-none focus:border-[var(--accent)] transition-colors ${
                  substructureError ? 'border-[var(--red)]' : 'border-[var(--border-5)]'
                }`}
              />
            </div>
            {substructureFilter && (
              <button
                onClick={() => {
                  setSubstructureInput('');
                  setSubstructureMatchCount(null);
                  setSubstructureError(false);
                  onSubstructureFilterChange?.('');
                }}
                aria-label="Clear substructure filter"
                className="inline-flex items-center justify-center px-2 py-1.5 bg-[var(--surface2)] border border-[var(--border-5)] rounded text-[var(--text2)] hover:text-[var(--text)] hover:border-[var(--accent)] transition-colors"
                title="Clear filter"
              >
                <X size={12} />
              </button>
            )}
          </div>
          <div className="mt-1.5 text-[11px]">
            {substructureMatchCount !== null && substructureFilter ? (
              <span className={substructureMatchCount > 0 ? 'text-[var(--status-pass)]' : 'text-[var(--status-fail)]'}>
                {substructureMatchCount}/{molecules.length} molecules match
              </span>
            ) : (
              <span className="text-text2/60">Press Enter to filter</span>
            )}
          </div>
        </div>
      )}

      {/* Range Filters panel */}
      {molecules.length > 0 && onPropertyFiltersChange && openTool === 'range' && (
        <PropertyFilters
          headerless
          molecules={molecules}
          paretoObjectives={paretoObjectives}
          propertyFilters={propertyFilters}
          onFiltersChange={onPropertyFiltersChange}
        />
      )}

      </div>

      {molecules.length > 0 && hygiene.hasIssues && !hygieneDismissed && (
        <div
          role="status"
          className="mt-2 px-2.5 py-1.5 rounded-lg bg-[var(--status-warn-bg)] border border-status-warn/30 flex items-center justify-between gap-2 text-[11px] shrink-0"
        >
          <span className="text-[var(--status-warn)] min-w-0 truncate" title="Detected salts/mixtures, duplicate SMILES, or net-charged species">
            {[
              hygiene.saltCount > 0 ? `${hygiene.saltCount} salt${hygiene.saltCount === 1 ? '' : 's'}` : null,
              hygiene.duplicateCount > 0 ? `${hygiene.duplicateCount} dup${hygiene.duplicateCount === 1 ? '' : 's'}` : null,
              hygiene.chargedCount > 0 ? `${hygiene.chargedCount} charged` : null,
            ].filter(Boolean).join(' · ')}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={cleaningHygiene}
              onClick={() => { void handleCleanHygiene(); }}
              className="h-6 px-2 rounded bg-[var(--status-warn)] text-[#141312] font-semibold text-[10.5px] hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap"
            >
              {cleaningHygiene ? 'Fixing…' : 'Fix all'}
            </button>
            <button
              type="button"
              onClick={() => setHygieneDismissed(true)}
              aria-label="Dismiss hygiene banner"
              className="w-5 h-5 inline-flex items-center justify-center rounded text-status-warn/80 hover:text-[var(--status-warn)] transition-colors"
            >
              <X size={12} />
            </button>
          </div>
        </div>
      )}

      <MoleculeList
        molecules={molecules}
        selectedMolIdx={selectedMolIdx}
        setSelectedMolIdx={setSelectedMolIdx}
        hoveredMolIdx={hoveredMolIdx}
        setHoveredMolIdx={setHoveredMolIdx}
        compareIndices={compareIndices}
        setCompareIndices={setCompareIndices}
        onToast={onToast}
        shortlist={shortlist}
        toggleShortlist={toggleShortlist}
        matchedIdxSet={matchedIdxSet}
        onCheckPrices={onCheckPrices ? handleCheckPricesClick : undefined}
        checkingPrices={checkingPrices || pricingLoading}
        onEnrichBuyability={onEnrichBuyability}
        onEditAnalog={onEditAnalog}
      />
    </aside>
  );
}

// ─── Virtualized Molecule List ────────────────────────────────────────────────
const CARD_HEIGHT = 176; // estimated height per collapsed card (px)
const EXPANDED_EXTRA = 340; // extra height when selected card expands 3D + FDA bars
const BUFFER = 10;       // extra cards above/below viewport

function MoleculeList({ molecules, selectedMolIdx, setSelectedMolIdx, hoveredMolIdx, setHoveredMolIdx, compareIndices, setCompareIndices, onToast, shortlist, toggleShortlist, matchedIdxSet = null, onCheckPrices, checkingPrices, onEnrichBuyability, onEditAnalog }: {
  molecules: Molecule[];
  selectedMolIdx: number | null;
  setSelectedMolIdx: (idx: number | null) => void;
  hoveredMolIdx?: number | null;
  setHoveredMolIdx?: (idx: number | null) => void;
  compareIndices: number[];
  setCompareIndices: React.Dispatch<React.SetStateAction<number[]>>;
  onToast?: (msg: string) => void;
  shortlist?: Set<number>;
  toggleShortlist?: (idx: number) => void;
  matchedIdxSet?: Set<number> | null;
  onCheckPrices?: () => void;
  checkingPrices?: boolean;
  onEnrichBuyability?: (smiles: string) => void;
  onEditAnalog?: (idx: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const selectedMolIdxRef = useRef<number | null>(selectedMolIdx);
  const [visibleRange, setVisibleRange] = useState({ start: 0, end: 30 });

  useEffect(() => {
    selectedMolIdxRef.current = selectedMolIdx;
  }, [selectedMolIdx]);

  const handleSelectIdx = useCallback((idx: number) => {
    setSelectedMolIdx(selectedMolIdxRef.current === idx ? null : idx);
  }, [setSelectedMolIdx]);

  const handleHoverIdx = useCallback((idx: number | null) => {
    setHoveredMolIdx?.(idx);
  }, [setHoveredMolIdx]);

  const handleToggleCompareIdx = useCallback((idx: number) => {
    setCompareIndices((prev: number[]) => {
      if (prev.includes(idx)) return prev.filter((x: number) => x !== idx);
      if (prev.length >= 2) return [prev[1], idx];
      return [...prev, idx];
    });
  }, [setCompareIndices]);

  const handleToggleShortlistIdx = useCallback((idx: number) => {
    toggleShortlist?.(idx);
  }, [toggleShortlist]);

  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const scrollTop = el.scrollTop;
    const viewHeight = el.clientHeight;
    const start = Math.max(0, Math.floor(scrollTop / CARD_HEIGHT) - BUFFER);
    const end = Math.min(molecules.length, Math.ceil((scrollTop + viewHeight) / CARD_HEIGHT) + BUFFER);
    setVisibleRange({ start, end });
  }, [molecules.length]);

  // Recalculate on mount and when molecules change
  useEffect(() => {
    handleScroll();
  }, [handleScroll]);

  // Scroll selected molecule into view
  useEffect(() => {
    if (selectedMolIdx === null || !containerRef.current) return;
    const targetTop = selectedMolIdx * CARD_HEIGHT;
    const el = containerRef.current;
    if (targetTop < el.scrollTop || targetTop > el.scrollTop + el.clientHeight - CARD_HEIGHT) {
      el.scrollTo({ top: Math.max(0, targetTop - CARD_HEIGHT / 2), behavior: 'smooth' });
    }
  }, [selectedMolIdx]);

  if (molecules.length === 0) return null;

  const extra = selectedMolIdx !== null ? EXPANDED_EXTRA : 0;
  const totalHeight = molecules.length * CARD_HEIGHT + extra;
  const topPad = visibleRange.start * CARD_HEIGHT + (selectedMolIdx !== null && visibleRange.start > selectedMolIdx ? EXPANDED_EXTRA : 0);
  const bottomPad = Math.max(0, totalHeight - (visibleRange.end * CARD_HEIGHT + (selectedMolIdx !== null && visibleRange.end > selectedMolIdx ? EXPANDED_EXTRA : 0)));

  return (
    <div
      ref={containerRef}
      className="mt-3 flex-1 min-h-[180px] overflow-y-auto custom-scrollbar pb-4"
      onScroll={handleScroll}
    >
      <div style={{ paddingTop: topPad, paddingBottom: bottomPad }}>
        <div className="flex flex-col gap-2">
          {molecules.slice(visibleRange.start, visibleRange.end).map((m, offsetIdx) => {
            const i = visibleRange.start + offsetIdx;
            return (
              <MoleculeCard
                key={i}
                index={i}
                molecule={m}
                isSelected={selectedMolIdx === i}
                isHovered={hoveredMolIdx === i}
                isCompared={compareIndices.includes(i)}
                isShortlisted={shortlist?.has(i) ?? false}
                isFilteredOut={matchedIdxSet !== null && !matchedIdxSet.has(i)}
                onSelectIdx={handleSelectIdx}
                onHoverIdx={setHoveredMolIdx ? handleHoverIdx : undefined}
                onToggleCompareIdx={handleToggleCompareIdx}
                onToggleShortlistIdx={toggleShortlist ? handleToggleShortlistIdx : undefined}
                onToast={onToast}
                onCheckPrices={onCheckPrices}
                checkingPrices={checkingPrices}
                onEnrichBuyability={onEnrichBuyability}
                onEditAnalog={onEditAnalog}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ─── Individual Molecule Card ─────────────────────────────────────────────────
const MoleculeCard = memo(function MoleculeCard({ index, molecule: m, isSelected, isHovered = false, isCompared, isShortlisted, isFilteredOut = false, onSelectIdx, onHoverIdx, onToggleCompareIdx, onToggleShortlistIdx, onToast, onCheckPrices, checkingPrices = false, onEnrichBuyability, onEditAnalog }: {
  index: number;
  molecule: Molecule;
  isSelected: boolean;
  isHovered?: boolean;
  isCompared: boolean;
  isShortlisted: boolean;
  isFilteredOut?: boolean;
  onSelectIdx: (idx: number) => void;
  onHoverIdx?: (idx: number | null) => void;
  onToggleCompareIdx: (idx: number) => void;
  onToggleShortlistIdx?: (idx: number) => void;
  onToast?: (msg: string) => void;
  onCheckPrices?: () => void;
  checkingPrices?: boolean;
  onEnrichBuyability?: (smiles: string) => void;
  onEditAnalog?: (idx: number) => void;
}) {
  const [fdaDrugs, setFdaDrugs] = useState<FDADrug[] | null>(null);
  const [copiedSmiles, setCopiedSmiles] = useState(false);
  const [cardAlerts, setCardAlerts] = useState<AlertHit[] | null>(null);
  const [highlightAlerts, setHighlightAlerts] = useState(false);
  const priceDisplay = useMemo(() => formatMoleculePrice(m), [m]);

  useEffect(() => {
    if (!isSelected) return;
    let cancelled = false;
    void detectStructuralAlerts(m.smiles)
      .then((res) => { if (!cancelled) setCardAlerts(res); })
      .catch(() => { if (!cancelled) setCardAlerts(null); });
    return () => { cancelled = true; };
  }, [isSelected, m.smiles]);

  useEffect(() => {
    if (isSelected && !fdaDrugs) {
      loadFDAReference().then(setFdaDrugs).catch(() => {});
    }
  }, [isSelected, fdaDrugs]);

  useEffect(() => {
    if (isSelected && priceDisplay.status === 'unchecked' && !isStrictOfflineMode()) {
      onEnrichBuyability?.(m.smiles);
    }
  }, [isSelected, priceDisplay.status, m.smiles, onEnrichBuyability]);

  const molSvg = useMemo(() => {
    if (isSelected && highlightAlerts && cardAlerts && cardAlerts.length > 0) {
      const atoms = Array.from(new Set(cardAlerts.flatMap((a) => a.atoms)));
      const bonds = Array.from(new Set(cardAlerts.flatMap((a) => a.bonds)));
      if (atoms.length > 0) {
        return getMolSvgHighlighted(m.smiles, atoms, bonds, { color: [0.94, 0.35, 0.35, 0.9] });
      }
    }
    return getMolSvg(m.smiles);
  }, [isSelected, highlightAlerts, cardAlerts, m.smiles]);

  return (
    <div
      onClick={() => onSelectIdx(index)}
      onMouseEnter={() => onHoverIdx?.(index)}
      onMouseLeave={() => onHoverIdx?.(null)}
      onContextMenu={(e) => { e.preventDefault(); onToggleCompareIdx(index); }}
      title={isFilteredOut ? 'Filtered out by active filter' : undefined}
      className={`p-3 border rounded-xl transition-[background-color,border-color,box-shadow,opacity] duration-150 cursor-pointer ${
        isFilteredOut ? 'opacity-35 hover:opacity-75 ' : ''
      }${
        isCompared
          ? 'bg-[var(--selection-bg)] border-selection/55 ring-1 ring-selection/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
          : isSelected
            ? m.paretoRank === 1
              ? 'bg-[#20211E] border-status-pass/45 ring-1 ring-status-pass/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.09),0_0_20px_-6px_rgba(74,222,128,0.22),0_10px_24px_-8px_rgba(0,0,0,0.55)]'
              : 'bg-[#21201E] border-accent-fg/45 ring-1 ring-accent-fg/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.09),0_0_20px_-6px_rgba(157,184,165,0.20),0_10px_24px_-8px_rgba(0,0,0,0.55)]'
            : isHovered
              ? 'bg-surface2/50 border-[var(--border-10)]'
              : m.paretoRank === 1
                ? 'bg-[var(--surface)] border-[var(--border-5)] border-l-2 border-l-status-pass/70 hover:border-[var(--border-10)]'
                : 'bg-[var(--surface)] border-[var(--border-5)] hover:border-[var(--border-10)] hover:bg-surface2/40'
      }`}
    >
      <div className="flex gap-3">
        <div
          className="w-[96px] h-[72px] rounded-lg shrink-0 flex items-center justify-center [&>svg]:max-w-full [&>svg]:max-h-full"
          dangerouslySetInnerHTML={{ __html: molSvg }}
        />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-0.5">
            <div className="text-[13px] font-medium text-[var(--text-heading)] truncate flex-1" title={m.name}>{m.name.replace(/_/g, ' ')}</div>
            {onEditAnalog && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onEditAnalog(index); }}
                title="Design analog in place (local RDKit editor)"
                aria-label={`Design analog from ${m.name}`}
                className="shrink-0 w-6 h-6 inline-flex items-center justify-center rounded-md text-text2/50 hover:text-[var(--selection)] hover:bg-[var(--surface2)] transition-colors"
              >
                <Pencil size={11} />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onToggleCompareIdx(index); }}
              title={isCompared ? 'Remove from comparison' : 'Select to compare (up to 2)'}
              className={`shrink-0 w-6 h-6 inline-flex items-center justify-center rounded-md transition-colors ${
                isCompared
                  ? 'text-[var(--selection)] bg-[var(--selection-bg)]'
                  : 'text-text2/50 hover:text-[var(--text-heading)] hover:bg-[var(--surface2)]'
              }`}
            >
              <GitCompareArrows size={12} />
            </button>
            {onToggleShortlistIdx && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onToggleShortlistIdx(index); }}
                title={isShortlisted ? 'Remove from shortlist' : 'Add to shortlist'}
                className={`shrink-0 w-6 h-6 inline-flex items-center justify-center rounded-md transition-colors ${
                  isShortlisted
                    ? 'text-[var(--status-warn)]'
                    : 'text-text2/50 hover:text-[var(--status-warn)] hover:bg-[var(--surface2)]'
                }`}
              >
                <Star size={12} className={isShortlisted ? 'fill-current' : ''} />
              </button>
            )}
          </div>
          <div className="text-[11px] text-[var(--text2)] mt-1 space-y-0.5">
            <div className="flex justify-between">
              <span title="Untrained synthetic-complexity estimate (1 easy – 10 hard) computed in-browser from structure. Lower = easier to make.">Synth. est:</span>
              <span
                title={m.scFactors && m.scFactors.length ? `Driven by: ${m.scFactors.join(', ')}` : 'no notable complexity drivers'}
                className={`font-mono cursor-help ${
                  m.props.SC <= 3 ? 'text-[var(--status-pass)]' : m.props.SC <= 6 ? 'text-[var(--status-warn)]' : 'text-[var(--status-fail)]'
                }`}
              >{m.props.SC.toFixed(1)}</span>
            </div>
            <div className="flex justify-between">
              <span>MW:</span>
              <span className="font-mono text-[var(--text-heading)]">{m.props.MW.toFixed(1)}</span>
            </div>
            <div className="flex justify-between">
              <span>LogP:</span>
              <span className="font-mono text-[var(--text-heading)]">{m.props.LogP.toFixed(2)}</span>
            </div>
            <div className="flex justify-between">
              <span title="Quantitative Estimate of Drug-likeness (Bickerton 2012, 116 structural alert SMARTS)">QED:</span>
              <span className={`font-mono ${m.props.QED >= 0.6 ? 'text-[var(--status-pass)]' : 'text-[var(--text-heading)]'}`}>{m.props.QED.toFixed(3)}</span>
            </div>
            <div className="flex justify-between items-center gap-1">
              <span title={priceDisplay.detail}>Price:</span>
              {priceDisplay.status === 'unchecked' ? (
                onCheckPrices ? (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); onCheckPrices(); }}
                    disabled={checkingPrices}
                    title="Fetch MolPort USD quotes and PubChem vendor counts. Sends structures to MolPort."
                    className="font-mono text-[10px] text-[var(--accent2)] hover:text-[var(--text-heading)] transition-colors disabled:opacity-50"
                  >
                    {checkingPrices ? 'Checking…' : 'Check $'}
                  </button>
                ) : (
                  <span className="font-mono text-text2/60">—</span>
                )
              ) : priceDisplay.url ? (
                <a
                  href={priceDisplay.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  title={priceDisplay.detail}
                  className={`font-mono truncate max-w-[110px] hover:underline underline-offset-2 ${
                    priceDisplay.tone === 'pass'
                      ? 'text-[var(--status-pass)]'
                      : priceDisplay.tone === 'warn'
                        ? 'text-[var(--status-warn)]'
                        : 'text-[var(--text2)]'
                  }`}
                >
                  {priceDisplay.text}
                </a>
              ) : (
                <span
                  title={priceDisplay.detail}
                  className={`font-mono truncate max-w-[110px] ${
                    priceDisplay.tone === 'pass'
                      ? 'text-[var(--status-pass)]'
                      : priceDisplay.tone === 'warn'
                        ? 'text-[var(--status-warn)]'
                        : 'text-[var(--text2)]'
                  }`}
                >
                  {priceDisplay.text}
                </span>
              )}
            </div>
            {priceDisplay.status === 'unchecked' && onCheckPrices && (
              <div className="text-[10px] text-[var(--text2)]">Check $ sends structures to MolPort.</div>
            )}
          </div>
        </div>
      </div>

      <div className="mt-2.5 flex gap-1 flex-wrap items-center">
        {m.paretoRank === 1 && (
          <span className="px-1.5 py-[2px] rounded-md text-[9.5px] font-medium bg-[var(--status-pass-bg)] text-[var(--status-pass)] leading-tight whitespace-nowrap">
            Pareto
          </span>
        )}
        {isSelected && cardAlerts && cardAlerts.length > 0 && (
          <button
            type="button"
            aria-pressed={highlightAlerts}
            onClick={(e) => { e.stopPropagation(); setHighlightAlerts((v) => !v); }}
            title={`${cardAlerts.map((a) => `${a.ruleSet}: ${a.name}`).join('\n')}\nClick to highlight problem atoms`}
            className={`inline-flex items-center gap-1 px-1.5 py-[2px] rounded-md text-[9.5px] font-medium leading-tight border transition-colors whitespace-nowrap ${
              highlightAlerts
                ? 'bg-[var(--status-fail-bg)] text-[var(--status-fail)] border-status-fail/40'
                : 'bg-[var(--status-warn-bg)] text-[var(--status-warn)] border-transparent hover:border-status-warn/40'
            }`}
          >
            <span className="w-1 h-1 rounded-full shrink-0" style={{ backgroundColor: highlightAlerts ? 'var(--status-fail)' : 'var(--status-warn)' }} />
            {cardAlerts.length} alert{cardAlerts.length === 1 ? '' : 's'}
          </button>
        )}
        {Object.entries(m.filters).map(([fname, res]) => {
          const shortNames: Record<string, string> = { lipinski: 'Ro5', veber: 'Veber', ghose: 'Ghose', leadlike: 'Lead' };
          const short = shortNames[fname] ?? fname;
          const filterDef = DRUG_FILTERS[fname as keyof typeof DRUG_FILTERS];
          const tooltipLines: string[] = [];
          if (filterDef) {
            tooltipLines.push(`${filterDef.label}:`);
            for (const rule of filterDef.rules) {
              const val = m.props[rule.key as keyof Molecule['props']] as number;
              if (val === undefined) continue;
              const pass = rule.op === '<=' ? val <= rule.val : rule.op === '>=' ? val >= rule.val : true;
              const fmt = (v: number) => Number.isInteger(v) ? String(v) : v.toFixed(2);
              const diff = !pass
                ? rule.op === '<=' ? ` (+${(val - rule.val).toFixed(1)} over)` : ` (-${(rule.val - val).toFixed(1)} under)`
                : '';
              tooltipLines.push(`  ${pass ? 'ok' : 'x'} ${rule.key} ${rule.op} ${rule.val}: ${fmt(val)}${diff}`);
            }
            if (filterDef.maxViolations > 0) {
              tooltipLines.push(`(${filterDef.maxViolations} violation${filterDef.maxViolations > 1 ? 's' : ''} allowed)`);
            }
          } else {
            tooltipLines.push(res.pass ? 'Pass' : `${res.violations} violation(s)`);
          }
          return (
            <span
              key={fname}
              title={tooltipLines.join('\n')}
              className={`inline-flex items-center gap-1 px-1.5 py-[2px] rounded-md text-[9.5px] font-medium leading-tight cursor-help select-none whitespace-nowrap ${
                res.pass
                  ? 'bg-[var(--surface2)] text-[var(--text)]'
                  : 'bg-[var(--status-fail-bg)] text-[var(--status-fail)]'
              }`}
            >
              <span className={`w-1 h-1 rounded-full shrink-0 ${res.pass ? 'bg-[var(--status-pass)]' : 'bg-[var(--status-fail)]'}`} />
              {short}
            </span>
          );
        })}
        {([['PAINS_alert', 'PAINS'], ['BRENK_alert', 'Brenk'], ['NIH_alert', 'NIH']] as const).map(([key, label]) =>
          m.customProps?.[key] === 1 ? (
            <span key={key} title={`${label} structural alert`} className="px-1.5 py-[2px] rounded-md text-[9.5px] font-medium leading-tight bg-[var(--status-warn-bg)] text-[var(--status-warn)] whitespace-nowrap">
              {label}
            </span>
          ) : null
        )}
      </div>

      {isSelected && highlightAlerts && cardAlerts && cardAlerts.length > 0 && (
        <div
          className="mt-2 px-2 py-1.5 rounded-md bg-[var(--status-fail-bg)] border border-status-fail/30 text-[10px] text-[var(--status-fail)] space-y-0.5"
          onClick={(e) => e.stopPropagation()}
        >
          {Array.from(new Set(cardAlerts.map((a) => `${a.ruleSet}: ${a.name}`))).map((label) => (
            <div key={label} className="truncate" title={label}>{label}</div>
          ))}
        </div>
      )}

      {/* Expanded details when selected */}
      {isSelected && (
        <div className="mt-3 pt-3 border-t border-[var(--border-5)] space-y-2.5 animate-fade-in">
          <div onClick={e => e.stopPropagation()} onMouseDown={e => e.stopPropagation()}>
            <Mol3DViewer smiles={m.smiles} height={136} className="w-full" />
          </div>
          <div className="grid grid-cols-3 gap-x-3 gap-y-1 text-[11px]">
            {(['HBD', 'HBA', 'TPSA', 'RotBonds', 'FrCSP3', 'Rings'] as const).map(k => (
              <div key={k} className="flex justify-between">
                <span className="text-[var(--text2)]">{k === 'RotBonds' ? 'RotB' : k}</span>
                <span className="font-mono text-[var(--text)]">{typeof m.props[k] === 'number' ? (m.props[k] as number).toFixed(k === 'FrCSP3' ? 2 : 0) : m.props[k]}</span>
              </div>
            ))}
          </div>
          {typeof m.props.LogS === 'number' && Number.isFinite(m.props.LogS) && (() => {
            const cls = esolClass(m.props.LogS);
            const toneStyle = cls.tone === 'pass'
              ? { color: 'var(--status-pass)', backgroundColor: 'var(--status-pass-bg)' }
              : cls.tone === 'warn'
                ? { color: 'var(--status-warn)', backgroundColor: 'var(--status-warn-bg)' }
                : { color: 'var(--status-fail)', backgroundColor: 'var(--status-fail-bg)' };
            return (
              <div
                className="flex items-center justify-between gap-2 text-[11px]"
                title="Delaney (2004) aqueous solubility estimate (log mol/L)"
              >
                <span className="text-[var(--text2)]">ESOL LogS</span>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-[var(--text)]">{m.props.LogS.toFixed(2)}</span>
                  <span className="px-1.5 py-[1px] rounded text-[9.5px] font-medium leading-tight" style={toneStyle}>
                    {cls.label}
                  </span>
                </div>
              </div>
            );
          })()}
          {typeof m.props.LogD74 === 'number' && Number.isFinite(m.props.LogD74) && (() => {
            const state = m.ionState ?? 'neutral';
            const stateLabel = state === 'cation' ? 'Cation +' : state === 'anion' ? 'Anion -' : state === 'zwitterion' ? 'Zwitterion' : 'Neutral';
            const strongBase = typeof m.props.pKaBase === 'number' && m.props.pKaBase >= 8.5;
            const pillStyle = state === 'neutral'
              ? { color: 'var(--text2)', backgroundColor: 'var(--surface2)' }
              : (strongBase || state === 'zwitterion')
                ? { color: 'var(--status-warn)', backgroundColor: 'var(--status-warn-bg)' }
                : { color: 'var(--cyan)', backgroundColor: 'rgba(123, 168, 184, 0.14)' };
            const tipParts: string[] = [`pH 7.4 dominant state: ${stateLabel}`, `Est. LogD7.4: ${m.props.LogD74.toFixed(2)}`];
            if (typeof m.props.pKaBase === 'number') tipParts.push(`Est. pKa(base): ${m.props.pKaBase.toFixed(1)}`);
            if (typeof m.props.pKaAcid === 'number') tipParts.push(`Est. pKa(acid): ${m.props.pKaAcid.toFixed(1)}`);
            if (strongBase) tipParts.push('Strong base (pKa >= 8.5): monitor hERG & CNS risk');
            return (
              <div
                className="flex items-center justify-between gap-2 text-[11px]"
                title={tipParts.join(' · ')}
              >
                <span className="text-[var(--text2)]">pH 7.4</span>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-[var(--text)]">LogD {m.props.LogD74.toFixed(2)}</span>
                  <span className="px-1.5 py-[1px] rounded text-[9.5px] font-medium leading-tight" style={pillStyle}>
                    {stateLabel}
                  </span>
                </div>
              </div>
            );
          })()}
          {/* FDA Percentile ranks */}
          {fdaDrugs && fdaDrugs.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10px] text-[var(--text2)] font-medium">vs FDA oral drugs</div>
              <div className="grid grid-cols-3 gap-x-2 gap-y-1">
                {(['MW', 'LogP', 'HBD', 'HBA', 'TPSA', 'RotBonds'] as const).map(k => {
                  const fdaKey = PROP_TO_FDA[k];
                  if (!fdaKey || fdaKey === 'n' || fdaKey === 's') return null;
                  const pct = getFDAPercentile(fdaDrugs, fdaKey as 'mw'|'logp'|'hbd'|'hba'|'tpsa'|'rb', m.props[k] as number);
                  return (
                    <div key={k} className="flex items-center gap-1 text-[9.5px] min-w-0">
                      <div className="flex-1 min-w-[14px] h-[3.5px] bg-[var(--border-10)] rounded-full overflow-hidden">
                        <div className="h-full rounded-full bg-[var(--accent-fg)]" style={{ width: `${pct}%`, opacity: 0.85 }} />
                      </div>
                      <span className="text-[var(--text)] w-6 shrink-0 text-right font-mono">{pct}%</span>
                      <span className="text-text2/80 w-7 shrink-0">{k === 'RotBonds' ? 'RotB' : k}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <button
            type="button"
            className="mt-1 w-full text-left flex items-center justify-between gap-2 p-1.5 bg-[var(--bg)] rounded text-[10px] font-mono text-[var(--text2)] hover:text-[var(--text)] transition-colors"
            title="Click to copy SMILES"
            onClick={(e) => {
              e.stopPropagation();
              navigator.clipboard.writeText(m.smiles).then(() => {
                setCopiedSmiles(true);
                setTimeout(() => setCopiedSmiles(false), 1500);
                onToast?.('SMILES copied');
              });
            }}
          >
            <span className="break-all flex-1 min-w-0">{m.smiles}</span>
            {copiedSmiles
              ? <Check size={12} className="shrink-0 text-[var(--status-pass)]" />
              : <Copy size={11} className="shrink-0 opacity-60" />}
          </button>
          <div className="flex gap-2 mt-1">
            <a
              href={`https://pubchem.ncbi.nlm.nih.gov/#query=${encodeURIComponent(m.smiles)}&input_type=smiles`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={e => e.stopPropagation()}
              className="flex-1 text-center px-2 py-1 text-[10px] bg-[var(--surface2)] border border-[var(--border-5)] rounded text-[var(--text2)] hover:text-[var(--text)] hover:border-[var(--accent)] transition-colors"
            >
              PubChem
            </a>
            {priceDisplay.url && priceDisplay.linkLabel && priceDisplay.linkLabel !== 'PubChem' && (
              <a
                href={priceDisplay.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={e => e.stopPropagation()}
                title={priceDisplay.detail}
                className="flex-1 text-center px-2 py-1 text-[10px] bg-[var(--surface2)] border border-[var(--border-5)] rounded text-[var(--accent2)] hover:text-[var(--text-heading)] hover:border-[var(--accent)] transition-colors"
              >
                {priceDisplay.linkLabel}
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
});


