import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Box, Redo2, RotateCcw, Sparkles, Trash2, Undo2, X } from 'lucide-react';
import type { Molecule, ParetoObjective } from '../utils/types';
import {
  detectStructuralAlerts,
  getMolSvg,
  parseAndAnalyze,
  tanimotoPacked,
  type AlertHit,
} from '../utils/chem';
import { labelFor } from '../utils/propertyLabels';
import { getMolNumericValue } from '../utils/seriesStats';
import { computeMpoScores } from '../utils/mpoScore';
import { predictHybrid } from '../utils/kermt';
import { isStrictOfflineMode } from '../utils/privacy';
import { ADMET_AI_PROPERTY_META } from '../utils/admetAI';
import {
  MEDCHEM_SUBSTITUENT_LIST,
  SUBSTITUENT_LIST,
  SWAP_ELEMENTS,
  attachGroupToAtomInMolblock,
  canonicalizeMolblock,
  cycleBondOrderInMolblock,
  deleteAtomInMolblock,
  evaluateAnalogAgainstSeries,
  findRingCentroidForBond,
  formatHeteroatomLabel,
  mutateAtomElementInMolblock,
  orientMol2DHorizontally,
  parseMolblock2D,
  suggestBetterAnalogs,
  type AnalogSuggestion,
  type SubstituentId,
} from '../utils/analogEditor';

interface AnalogStudioModalProps {
  parentIdx: number;
  molecules: readonly Molecule[];
  objectives: readonly ParetoObjective[];
  onClose: () => void;
  onAddAnalog: (analog: Molecule) => void;
  onReplaceParent: (parentIdx: number, analog: Molecule) => void;
  onCheckInProtein?: (analog: Molecule, isNewAnalog: boolean) => void;
  initialHint?: { hint: string; preferredElement?: string } | null;
}

const ATOM_COLORS: Record<string, string> = {
  C: '#E8E6E3',
  N: '#809FFF',
  O: '#FF8A80',
  S: '#E0D64A',
  F: '#66E0E0',
  Cl: '#69DB7C',
  Br: '#E89B72',
  P: '#FFB366',
};

const LIVE_ADMET_KEYS: readonly { key: string; label: string; lowerBetter: boolean }[] = [
  { key: 'HIA_Hou', label: 'HIA', lowerBetter: false },
  { key: 'BBB_Martins', label: 'BBB', lowerBetter: false },
  { key: 'Pgp_Broccatelli', label: 'Pgp Inh', lowerBetter: true },
  { key: 'Bioavailability_Ma', label: 'Bioavail', lowerBetter: false },
  { key: 'hERG', label: 'hERG', lowerBetter: true },
  { key: 'DILI', label: 'DILI', lowerBetter: true },
  { key: 'AMES', label: 'Ames', lowerBetter: true },
];

const BUILTIN_AXIS_KEYS = ['MW', 'LogP', 'LogD74', 'LogS', 'TPSA', 'QED', 'HBD', 'HBA', 'RotBonds', 'FrCSP3', 'SC'] as const;

function atomColor(symbol: string): string {
  return ATOM_COLORS[symbol] ?? '#9C9893';
}

export default function AnalogStudioModal({
  parentIdx,
  molecules,
  objectives,
  onClose,
  onAddAnalog,
  onReplaceParent,
  onCheckInProtein,
  initialHint = null,
}: AnalogStudioModalProps) {
  const parent = molecules[parentIdx];
  const initialState = useMemo(() => canonicalizeMolblock(parent.smiles), [parent.smiles]);
  const [history, setHistory] = useState<{ smiles: string; molblock: string }[]>(() =>
    initialState ? [initialState] : [{ smiles: parent.smiles, molblock: '' }],
  );
  const [historyPos, setHistoryPos] = useState(0);
  const [selectedAtomIdx, setSelectedAtomIdx] = useState<number>(0);
  const [hoveredAtomIdx, setHoveredAtomIdx] = useState<number | null>(null);
  const [hoveredBondIdx, setHoveredBondIdx] = useState<number | null>(null);
  const [attachGroupTab, setAttachGroupTab] = useState<'core' | 'medchem'>('core');
  const [smilesInput, setSmilesInput] = useState(initialState?.smiles ?? parent.smiles);
  const [editError, setEditError] = useState<string | null>(null);
  const [analogName, setAnalogName] = useState(`${parent.name}_analog`);
  const [addedCount, setAddedCount] = useState(0);

  // Suggestions state
  const [suggestions, setSuggestions] = useState<AnalogSuggestion[]>([]);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestScope, setSuggestScope] = useState<'atom' | 'molecule' | null>(null);
  const [suggestSearched, setSuggestSearched] = useState(false);

  // Live ADMET scoring cache per canonical SMILES
  const [admetScoresBySmiles, setAdmetScoresBySmiles] = useState<Record<string, Record<string, number>>>({});
  const [scoringAdmet, setScoringAdmet] = useState(false);
  const [admetError, setAdmetError] = useState<string | null>(null);

  // Structural alerts for current analog (highlight ON by default so problem atoms stand out)
  const [alerts, setAlerts] = useState<AlertHit[] | null>(null);
  const [highlightAlerts, setHighlightAlerts] = useState(true);

  // Optional user-chosen mini-scatter axes
  const [customAxisX, setCustomAxisX] = useState<string | null>(null);
  const [customAxisY, setCustomAxisY] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [showAllProps, setShowAllProps] = useState(false);
  const [dismissedHintText, setDismissedHintText] = useState<string | null>(null);
  const showHintBanner = Boolean(initialHint && dismissedHintText !== initialHint.hint);

  useEffect(() => {
    setZoom(1);
  }, [parentIdx]);

  const current = history[historyPos] ?? { smiles: parent.smiles, molblock: '' };
  const hasChanges = (initialState?.smiles ?? parent.smiles) !== current.smiles;
  const liveAdmetForCurrent = admetScoresBySmiles[current.smiles] ?? null;

  const parsed2D = useMemo(() => parseMolblock2D(current.molblock), [current.molblock]);

  const pushEdit = useCallback((next: { smiles: string; molblock: string }) => {
    setHistory((prev) => [...prev.slice(0, historyPos + 1), next]);
    setHistoryPos((prev) => prev + 1);
    setSmilesInput(next.smiles);
    setEditError(null);
    setAdmetError(null);
  }, [historyPos]);

  const applyMolblockEdit = useCallback((editedMolblock: string, label: string, trackAtomIdx?: number) => {
    const canonical = canonicalizeMolblock(editedMolblock, trackAtomIdx);
    if (!canonical) {
      setEditError(`Invalid valence after ${label}`);
      return;
    }
    pushEdit(canonical);
    if (canonical.mappedAtomIdx !== undefined) {
      setSelectedAtomIdx(canonical.mappedAtomIdx);
    }
  }, [pushEdit]);

  const handleSwapElement = useCallback((symbol: string) => {
    if (!current.molblock || !parsed2D) return;
    const idx = Math.min(selectedAtomIdx, parsed2D.atoms.length - 1);
    const edited = mutateAtomElementInMolblock(current.molblock, idx, symbol);
    applyMolblockEdit(edited, `changing atom to ${symbol}`, idx);
  }, [current.molblock, parsed2D, selectedAtomIdx, applyMolblockEdit]);

  const handleAttachGroup = useCallback((groupId: SubstituentId) => {
    if (!current.molblock || !parsed2D) return;
    const idx = Math.min(selectedAtomIdx, parsed2D.atoms.length - 1);
    const edited = attachGroupToAtomInMolblock(current.molblock, idx, groupId);
    applyMolblockEdit(edited, `attaching +${groupId}`, idx);
  }, [current.molblock, parsed2D, selectedAtomIdx, applyMolblockEdit]);

  const handleCycleBond = useCallback((bondIdx: number) => {
    if (!current.molblock) return;
    const edited = cycleBondOrderInMolblock(current.molblock, bondIdx);
    applyMolblockEdit(edited, 'changing bond order');
  }, [current.molblock, applyMolblockEdit]);

  const handleDeleteAtom = useCallback(() => {
    if (!current.molblock || !parsed2D) return;
    if (parsed2D.atoms.length <= 2) {
      setEditError('Cannot delete below 2 atoms');
      return;
    }
    const idx = Math.min(selectedAtomIdx, parsed2D.atoms.length - 1);
    const edited = deleteAtomInMolblock(current.molblock, idx);
    const canonical = canonicalizeMolblock(edited);
    if (!canonical) {
      setEditError('Deleting this atom breaks valence');
      return;
    }
    pushEdit(canonical);
    setSelectedAtomIdx(Math.max(0, idx - 1));
  }, [current.molblock, parsed2D, selectedAtomIdx, pushEdit]);

  // Modal keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT';
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        return;
      }
      if (isInput) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          setHistoryPos((prev) => {
            if (prev >= history.length - 1) return prev;
            const next = prev + 1;
            setSmilesInput(history[next].smiles);
            return next;
          });
        } else {
          setHistoryPos((prev) => {
            if (prev <= 0) return prev;
            const next = prev - 1;
            setSmilesInput(history[next].smiles);
            return next;
          });
        }
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        handleDeleteAtom();
        return;
      }

      if (e.key === 'Tab' && parsed2D && parsed2D.atoms.length > 0) {
        e.preventDefault();
        setSelectedAtomIdx((prev) => (prev + (e.shiftKey ? parsed2D.atoms.length - 1 : 1)) % parsed2D.atoms.length);
        return;
      }

      const lower = e.key.toLowerCase();
      if (lower === 'c' || lower === 'n' || lower === 'o' || lower === 'f') {
        e.preventDefault();
        handleSwapElement(lower.toUpperCase());
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, history, parsed2D, handleDeleteAtom, handleSwapElement]);

  // Parse current analog descriptors locally
  const [analogMol, setAnalogMol] = useState<Molecule | null>(null);

  useEffect(() => {
    let cancelled = false;
    const name = (analogName.trim() || `${parent.name}_analog`).replace(/\s+/g, '_');
    if (!current.smiles) return;
    void parseAndAnalyze(`${current.smiles} ${name}`, { allowExternalLookups: false })
      .then((res) => {
        if (cancelled) return;
        const parsed = res.molecules[0];
        if (!parsed) {
          setAnalogMol(null);
          return;
        }
        const inheritedProps = { ...parent.customProps };
        delete inheritedProps.Vendors;
        delete inheritedProps.PubChemCID;
        delete inheritedProps.ZincCatalogs;
        delete inheritedProps.PricePerMg;
        delete inheritedProps.USD_per_g;
        const liveOverride = admetScoresBySmiles[current.smiles] ?? {};
        setAnalogMol({
          ...parsed,
          name,
          customProps: { ...inheritedProps, ...liveOverride },
          cost: undefined,
          priceQuote: undefined,
          topVendors: undefined,
        });
      })
      .catch(() => {
        if (!cancelled) setAnalogMol(null);
      });
    return () => {
      cancelled = true;
    };
  }, [current.smiles, analogName, parent.customProps, parent.name, admetScoresBySmiles]);

  // Client-side structural alerts check (PAINS / Brenk / NIH)
  useEffect(() => {
    let cancelled = false;
    if (!current.smiles) {
      setAlerts(null);
      return;
    }
    const timer = setTimeout(() => {
      void detectStructuralAlerts(current.smiles)
        .then((res) => { if (!cancelled) setAlerts(res); })
        .catch(() => { if (!cancelled) setAlerts(null); });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [current.smiles]);

  const alertAtomSet = useMemo(() => {
    if (!highlightAlerts || !alerts || alerts.length === 0) return new Set<number>();
    const s = new Set<number>();
    for (const a of alerts) for (const idx of a.atoms) s.add(idx);
    return s;
  }, [highlightAlerts, alerts]);

  const alertBondSet = useMemo(() => {
    if (!highlightAlerts || !alerts || alerts.length === 0) return new Set<number>();
    const s = new Set<number>();
    for (const a of alerts) for (const idx of a.bonds) s.add(idx);
    return s;
  }, [highlightAlerts, alerts]);

  const alertSummary = useMemo(() => {
    if (!alerts || alerts.length === 0) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const a of alerts) {
      const label = `${a.ruleSet}: ${a.name}`;
      if (!seen.has(label)) { seen.add(label); out.push(label); }
    }
    return out;
  }, [alerts]);

  const impact = useMemo(
    () =>
      analogMol
        ? evaluateAnalogAgainstSeries(analogMol, parentIdx, molecules, objectives, false)
        : null,
    [analogMol, parentIdx, molecules, objectives],
  );

  // Similarity & oral MPO deltas
  const medchemSignals = useMemo(() => {
    if (!analogMol) return null;
    const sim = parent.fpPacked.length > 0 && analogMol.fpPacked.length > 0
      ? tanimotoPacked(parent.fpPacked, analogMol.fpPacked)
      : null;
    const mpoRes = computeMpoScores([parent, analogMol], 'oral', []);
    const pMpo = mpoRes[0]?.score ?? null;
    const aMpo = mpoRes[1]?.score ?? null;
    const mpoDelta = pMpo !== null && aMpo !== null ? aMpo - pMpo : null;
    return { sim, aMpo, mpoDelta };
  }, [parent, analogMol]);

  const handleApplySmiles = () => {
    const trimmed = smilesInput.trim();
    if (!trimmed) return;
    const canonical = canonicalizeMolblock(trimmed);
    if (!canonical) {
      setEditError('Invalid SMILES string');
      return;
    }
    pushEdit(canonical);
    setSelectedAtomIdx(0);
  };

  const handleUndo = () => {
    if (historyPos <= 0) return;
    const nextPos = historyPos - 1;
    setHistoryPos(nextPos);
    setSmilesInput(history[nextPos].smiles);
    setEditError(null);
  };

  const handleRedo = () => {
    if (historyPos >= history.length - 1) return;
    const nextPos = historyPos + 1;
    setHistoryPos(nextPos);
    setSmilesInput(history[nextPos].smiles);
    setEditError(null);
  };

  const handleReset = () => {
    if (!initialState) return;
    pushEdit(initialState);
    setSelectedAtomIdx(0);
  };

  const handleSuggest = async (scope: 'atom' | 'molecule') => {
    if (!current.molblock || suggesting) return;
    setSuggesting(true);
    setSuggestScope(scope);
    setSuggestSearched(false);
    try {
      const idx = scope === 'atom' && parsed2D ? Math.min(selectedAtomIdx, parsed2D.atoms.length - 1) : null;
      const results = await suggestBetterAnalogs({
        molblock: current.molblock,
        parentIdx,
        molecules,
        objectives,
        atomIdx: idx,
        maxResults: 6,
      });
      setSuggestions(results);
      setSuggestSearched(true);
    } finally {
      setSuggesting(false);
    }
  };

  const handleScoreAdmet = async () => {
    if (!current.smiles || scoringAdmet || isStrictOfflineMode()) return;
    setScoringAdmet(true);
    setAdmetError(null);
    try {
      const name = (analogName.trim() || `${parent.name}_analog`).replace(/\s+/g, '_');
      const res = await predictHybrid([{ name, smiles: current.smiles }]);
      const row = res.results[0];
      if (!row) {
        setAdmetError('No ADMET scores returned');
        return;
      }
      const numeric: Record<string, number> = {};
      for (const [k, v] of Object.entries(row)) {
        if (k === 'name' || k === 'smiles') continue;
        if (typeof v === 'number' && Number.isFinite(v)) numeric[k] = v;
      }
      if (Object.keys(numeric).length === 0) {
        setAdmetError('ADMET service returned no numeric endpoints');
        return;
      }
      setAdmetScoresBySmiles((prev) => ({ ...prev, [current.smiles]: numeric }));
    } catch (e: unknown) {
      setAdmetError(e instanceof Error ? e.message : 'ADMET scoring failed');
    } finally {
      setScoringAdmet(false);
    }
  };

  const handleAdd = () => {
    if (!analogMol) return;
    onAddAnalog({ ...analogMol, name: analogName.trim() || `${parent.name}_analog` });
    onClose();
  };

  const handleAddAndContinue = () => {
    if (!analogMol) return;
    const cleanName = analogName.trim() || `${parent.name}_a${addedCount + 1}`;
    onAddAnalog({ ...analogMol, name: cleanName });
    const nextCount = addedCount + 1;
    setAddedCount(nextCount);
    setAnalogName(`${parent.name}_a${nextCount + 1}`);
  };

  const handleReplace = () => {
    if (!analogMol) return;
    onReplaceParent(parentIdx, { ...analogMol, name: analogName.trim() || `${parent.name}_analog` });
    onClose();
  };

  const handleCheckInProtein = () => {
    if (!onCheckInProtein) return;
    if (hasChanges && analogMol) {
      onCheckInProtein({ ...analogMol, name: analogName.trim() || `${parent.name}_analog` }, true);
      return;
    }
    onCheckInProtein(parent, false);
  };

  const renderSvgEditor = () => {
    if (!parsed2D || parsed2D.atoms.length === 0) {
      return (
        <div className="h-[276px] flex items-center justify-center text-[12px] text-[var(--text2)]">
          RDKit 2D editor loading…
        </div>
      );
    }
    const { parsed: oMol, avgBondLen } = orientMol2DHorizontally(parsed2D);
    const xs = oMol.atoms.map((a) => a.x);
    const ys = oMol.atoms.map((a) => a.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = maxX - minX || 2;
    const spanY = maxY - minY || 2;
    const W = 520;
    const H = 276;
    const pad = 24;
    const baseScale = Math.min((W - pad * 2) / spanX, (H - pad * 2) / spanY);
    const scale = baseScale * zoom;
    const cxMid = (minX + maxX) / 2;
    const cyMid = (minY + maxY) / 2;
    const toX = (x: number) => W / 2 + (x - cxMid) * scale;
    const toY = (y: number) => H / 2 - (y - cyMid) * scale;

    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    const bondPx = avgBondLen * scale;
    const fontSize = clamp(bondPx * 0.44, 9.5, 13.5);
    const bondStroke = clamp(bondPx * 0.068, 1.3, 2.0);
    const ringDoubleOffset = clamp(bondPx * 0.145, 2.2, 3.6);
    const acyclicDoubleHalf = clamp(bondPx * 0.075, 1.2, 1.85);
    const tripleOffset = clamp(bondPx * 0.135, 2.1, 3.2);
    const selRadius = clamp(bondPx * 0.42, 8.5, 13.5);
    const alertRadius = clamp(bondPx * 0.36, 7.5, 11.5);
    const hitRadius = clamp(bondPx * 0.38, 8, 12);
    const pillH = fontSize * 1.16;

    return (
      <div className="relative rounded-lg bg-[var(--bg-deep)] border border-[var(--border-5)] overflow-hidden">
        <div className="absolute top-2 right-2 z-10 inline-flex items-center gap-0.5 rounded-md bg-surface/80 backdrop-blur-sm border border-[var(--border-10)] p-0.5 opacity-80 hover:opacity-100 transition-opacity">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.75, Math.round((z - 0.25) * 100) / 100))}
            className="w-6 h-5 inline-flex items-center justify-center rounded text-[11px] font-mono text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors"
            aria-label="Zoom out structure"
            title="Zoom out"
          >
            −
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="h-5 px-1.5 inline-flex items-center justify-center rounded text-[9.5px] font-medium text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors"
            aria-label="Reset structure zoom"
            title="Fit to view"
          >
            Fit
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.4, Math.round((z + 0.25) * 100) / 100))}
            className="w-6 h-5 inline-flex items-center justify-center rounded text-[11px] font-mono text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors"
            aria-label="Zoom in structure"
            title="Zoom in"
          >
            +
          </button>
        </div>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-[276px] block select-none"
          onWheel={(e) => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            setZoom((z) => clamp(Math.round((z + (e.deltaY < 0 ? 0.15 : -0.15)) * 100) / 100, 0.75, 2.4));
          }}
        >
        {/* Clickable Bonds */}
        {oMol.bonds.map((bond, i) => {
          const a = oMol.atoms[bond.a1];
          const b = oMol.atoms[bond.a2];
          if (!a || !b) return null;
          const x1 = toX(a.x);
          const y1 = toY(a.y);
          const x2 = toX(b.x);
          const y2 = toY(b.y);
          const dx = x2 - x1;
          const dy = y2 - y1;
          const len = Math.hypot(dx, dy) || 1;
          let ux = -dy / len;
          let uy = dx / len;
          const ringCenter = bond.order === 2 ? findRingCentroidForBond(oMol, i) : null;
          if (ringCenter) {
            const rcx = toX(ringCenter.x);
            const rcy = toY(ringCenter.y);
            const midX = (x1 + x2) / 2;
            const midY = (y1 + y2) / 2;
            if ((rcx - midX) * ux + (rcy - midY) * uy < 0) {
              ux = -ux;
              uy = -uy;
            }
          }
          const isHov = hoveredBondIdx === i;
          const isAlertBond = alertBondSet.has(i);
          const strokeCol = isHov ? '#5CB8AE' : isAlertBond ? '#E07070' : 'rgba(232,230,227,0.78)';

          return (
            <g
              key={i}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredBondIdx(i)}
              onMouseLeave={() => setHoveredBondIdx(null)}
              onClick={() => handleCycleBond(i)}
            >
              <title>Click bond to cycle order (single → double → triple)</title>
              <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={11} strokeLinecap="round" />
              {isAlertBond && (
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="rgba(224,112,112,0.28)" strokeWidth={Math.max(5.5, bondStroke * 3.8)} strokeLinecap="round" />
              )}
              {bond.order === 2 && ringCenter ? (
                <g stroke={strokeCol} strokeWidth={bondStroke} strokeLinecap="round">
                  <line x1={x1} y1={y1} x2={x2} y2={y2} />
                  <line
                    x1={x1 + dx * 0.16 + ux * ringDoubleOffset}
                    y1={y1 + dy * 0.16 + uy * ringDoubleOffset}
                    x2={x1 + dx * 0.84 + ux * ringDoubleOffset}
                    y2={y1 + dy * 0.84 + uy * ringDoubleOffset}
                  />
                </g>
              ) : bond.order === 2 ? (
                <g stroke={strokeCol} strokeWidth={bondStroke} strokeLinecap="round">
                  <line x1={x1 + ux * acyclicDoubleHalf} y1={y1 + uy * acyclicDoubleHalf} x2={x2 + ux * acyclicDoubleHalf} y2={y2 + uy * acyclicDoubleHalf} />
                  <line x1={x1 - ux * acyclicDoubleHalf} y1={y1 - uy * acyclicDoubleHalf} x2={x2 - ux * acyclicDoubleHalf} y2={y2 - uy * acyclicDoubleHalf} />
                </g>
              ) : bond.order === 3 ? (
                <g stroke={strokeCol} strokeWidth={bondStroke * 0.88} strokeLinecap="round">
                  <line x1={x1} y1={y1} x2={x2} y2={y2} />
                  <line x1={x1 + ux * tripleOffset} y1={y1 + uy * tripleOffset} x2={x2 + ux * tripleOffset} y2={y2 + uy * tripleOffset} />
                  <line x1={x1 - ux * tripleOffset} y1={y1 - uy * tripleOffset} x2={x2 - ux * tripleOffset} y2={y2 - uy * tripleOffset} />
                </g>
              ) : (
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={strokeCol}
                  strokeWidth={bondStroke * 1.05}
                  strokeDasharray={bond.order === 4 ? '4 2.5' : undefined}
                  strokeLinecap="round"
                />
              )}
            </g>
          );
        })}

        {/* Clickable Atoms */}
        {oMol.atoms.map((atom) => {
          const ax = toX(atom.x);
          const ay = toY(atom.y);
          const isSel = selectedAtomIdx === atom.index;
          const isHov = hoveredAtomIdx === atom.index;
          const isAlertAtom = alertAtomSet.has(atom.index);
          const isCarbon = atom.symbol === 'C';
          const label = isCarbon ? 'C' : formatHeteroatomLabel(atom, oMol.bonds);
          const pillW = Math.max(fontSize * 1.05, label.length * fontSize * 0.6 + 3);
          return (
            <g
              key={atom.index}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredAtomIdx(atom.index)}
              onMouseLeave={() => setHoveredAtomIdx(null)}
              onClick={() => setSelectedAtomIdx(atom.index)}
            >
              {isAlertAtom && (
                <circle
                  cx={ax}
                  cy={ay}
                  r={alertRadius}
                  fill="rgba(224,112,112,0.18)"
                  stroke="rgba(224,112,112,0.68)"
                  strokeWidth={1.2}
                />
              )}
              {(isSel || isHov) && (
                <circle
                  cx={ax}
                  cy={ay}
                  r={selRadius}
                  fill={isSel ? 'rgba(92,184,174,0.18)' : 'rgba(255,255,255,0.08)'}
                  stroke={isSel ? '#5CB8AE' : 'rgba(255,255,255,0.35)'}
                  strokeWidth={isSel ? 1.8 : 1}
                />
              )}
              <circle cx={ax} cy={ay} r={hitRadius} fill="transparent" />
              {!isCarbon && (
                <>
                  <rect
                    x={ax - pillW / 2}
                    y={ay - pillH / 2}
                    width={pillW}
                    height={pillH}
                    rx={3.5}
                    fill="#0E0D0C"
                  />
                  <text
                    x={ax}
                    y={ay + fontSize * 0.35}
                    textAnchor="middle"
                    fontSize={fontSize}
                    fontWeight={600}
                    fontFamily="Geist, sans-serif"
                    fill={atomColor(atom.symbol)}
                  >
                    {label}
                  </text>
                </>
              )}
              {isCarbon && (isSel || isHov) && (
                <circle cx={ax} cy={ay} r={clamp(bondPx * 0.12, 2.5, 3.8)} fill={isSel ? '#5CB8AE' : '#E8E6E3'} />
              )}
            </g>
          );
        })}
        </svg>
      </div>
    );
  };

  const availableAxisKeys = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const k of [...BUILTIN_AXIS_KEYS, ...objectives.map((o) => o.key)]) {
      if (!seen.has(k)) {
        seen.add(k);
        out.push(k);
      }
    }
    return out;
  }, [objectives]);

  const defaultMiniAxes = useMemo(() => {
    const rdkitObjs = objectives.filter((o) => o.key in parent.props).map((o) => o.key);
    if (rdkitObjs.length >= 2) return [rdkitObjs[0], rdkitObjs[1]];
    if (rdkitObjs.length === 1) return [rdkitObjs[0], rdkitObjs[0] === 'MW' ? 'LogP' : 'MW'];
    return ['MW', 'LogP'];
  }, [objectives, parent.props]);

  const axisX = customAxisX ?? defaultMiniAxes[0];
  const axisY = customAxisY ?? defaultMiniAxes[1];

  const renderMiniScatter = () => {
    const xk = axisX;
    const yk = axisY;
    const pts = molecules
      .map((m, idx) => ({
        x: getMolNumericValue(m, xk),
        y: getMolNumericValue(m, yk),
        isF1: m.paretoRank === 1,
        isParent: idx === parentIdx,
      }))
      .filter((p): p is { x: number; y: number; isF1: boolean; isParent: boolean } => p.x !== null && p.y !== null);
    const px = getMolNumericValue(parent, xk);
    const py = getMolNumericValue(parent, yk);
    const ax = analogMol ? getMolNumericValue(analogMol, xk) : null;
    const ay = analogMol ? getMolNumericValue(analogMol, yk) : null;
    const allX = [...pts.map((p) => p.x), ...(ax !== null ? [ax] : [])];
    const allY = [...pts.map((p) => p.y), ...(ay !== null ? [ay] : [])];
    const minX = allX.length ? Math.min(...allX) : 0;
    const maxX = allX.length ? Math.max(...allX) : 1;
    const minY = allY.length ? Math.min(...allY) : 0;
    const maxY = allY.length ? Math.max(...allY) : 1;
    const W = 320;
    const H = 132;
    const pL = 46;
    const pR = 14;
    const pT = 14;
    const pB = 26;
    const spanX = maxX - minX || 1;
    const spanY = maxY - minY || 1;
    const padMinX = minX - spanX * 0.08;
    const padMaxX = maxX + spanX * 0.08;
    const padMinY = minY - spanY * 0.08;
    const padMaxY = maxY + spanY * 0.08;
    const toX = (v: number) => pL + ((v - padMinX) / (padMaxX - padMinX || 1)) * (W - pL - pR);
    const toY = (v: number) => pT + ((padMaxY - v) / (padMaxY - padMinY || 1)) * (H - pT - pB);
    const fmtTick = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2));

    return (
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[132px] block rounded-lg bg-[var(--bg-deep)] border border-[var(--border-5)]">
        <line x1={pL} y1={pT} x2={pL} y2={H - pB} stroke="rgba(255,255,255,0.08)" strokeWidth={1} />
        <line x1={pL} y1={H - pB} x2={W - pR} y2={H - pB} stroke="rgba(255,255,255,0.08)" strokeWidth={1} />
        {pts.map((pt, i) => (
          <circle
            key={i}
            cx={toX(pt.x)}
            cy={toY(pt.y)}
            r={pt.isParent ? 4.5 : pt.isF1 ? 3.5 : 2.6}
            fill={pt.isParent ? '#F7F6F4' : pt.isF1 ? '#E5B96F' : '#798F81'}
            fillOpacity={pt.isParent ? 0.95 : pt.isF1 ? 0.85 : 0.45}
          />
        ))}
        {px !== null && py !== null && ax !== null && ay !== null && hasChanges && (
          <line
            x1={toX(px)}
            y1={toY(py)}
            x2={toX(ax)}
            y2={toY(ay)}
            stroke="#5CB8AE"
            strokeWidth={1.6}
            strokeDasharray="3 2"
            className="transition-all duration-200"
          />
        )}
        {ax !== null && ay !== null && (
          <circle
            cx={toX(ax)}
            cy={toY(ay)}
            r={5.2}
            fill="#5CB8AE"
            stroke="#0E0D0C"
            strokeWidth={1.2}
            className="transition-all duration-200"
          />
        )}
        <text x={pL} y={H - 12} textAnchor="start" fontSize={8.5} fill="#9C9893" fontFamily="monospace">
          {fmtTick(minX)}
        </text>
        <text x={W - pR} y={H - 12} textAnchor="end" fontSize={8.5} fill="#9C9893" fontFamily="monospace">
          {fmtTick(maxX)}
        </text>
        <text x={pL - 4} y={pT + 6} textAnchor="end" fontSize={8.5} fill="#9C9893" fontFamily="monospace">
          {fmtTick(maxY)}
        </text>
        <text x={pL - 4} y={H - pB} textAnchor="end" fontSize={8.5} fill="#9C9893" fontFamily="monospace">
          {fmtTick(minY)}
        </text>
        <text x={(pL + W - pR) / 2} y={H - 3} textAnchor="middle" fontSize={9} fill="#9C9893">
          {labelFor(xk)}
        </text>
        <text x={9} y={(pT + H - pB) / 2} textAnchor="middle" fontSize={9} fill="#9C9893" transform={`rotate(-90 9 ${(pT + H - pB) / 2})`}>
          {labelFor(yk)}
        </text>
      </svg>
    );
  };

  const statusMeta = impact
    ? {
        jumped_to_front: { label: 'Jumps onto Front 1 ↑', tone: 'text-[var(--status-pass)] bg-[var(--status-pass-bg)] border-status-pass/30' },
        stayed_on_front: { label: `Stays on Front 1 · dominates ${impact.dominatesCount}`, tone: 'text-[var(--yellow)] bg-yellow/10 border-yellow/30' },
        improved_rank: { label: `Improves rank (F${impact.parentRank} → F${impact.analogRank})`, tone: 'text-[var(--status-pass)] bg-[var(--status-pass-bg)] border-status-pass/30' },
        dropped_off_front: { label: `Drops off Front 1 (F1 → F${impact.analogRank})`, tone: 'text-[var(--status-warn)] bg-[var(--status-warn-bg)] border-status-warn/30' },
        unchanged: { label: `Rank F${impact.analogRank ?? '-'} (unchanged)`, tone: 'text-[var(--text2)] bg-[var(--surface2)] border-[var(--border-10)]' },
      }[impact.status]
    : null;

  const deltaRows: { key: keyof Molecule['props']; label: string; dec: number; lowerBetter?: boolean; core?: boolean }[] = [
    { key: 'MW', label: 'MW', dec: 1, lowerBetter: true, core: true },
    { key: 'LogP', label: 'LogP', dec: 2, lowerBetter: true, core: true },
    { key: 'LogD74', label: 'LogD₇.₄', dec: 2, lowerBetter: true, core: true },
    { key: 'LogS', label: 'LogS', dec: 2, lowerBetter: false, core: true },
    { key: 'TPSA', label: 'TPSA', dec: 1, lowerBetter: true, core: true },
    { key: 'QED', label: 'QED', dec: 3, lowerBetter: false, core: true },
    { key: 'SC', label: 'Synth. est.', dec: 1, lowerBetter: true, core: true },
    { key: 'HBD', label: 'HBD', dec: 0, lowerBetter: true },
    { key: 'HBA', label: 'HBA', dec: 0, lowerBetter: true },
    { key: 'RotBonds', label: 'RotB', dec: 0, lowerBetter: true },
    { key: 'FrCSP3', label: 'Fsp³', dec: 2, lowerBetter: false },
  ];

  const visibleDeltaRows = deltaRows.filter((row) => {
    if (showAllProps || row.core) return true;
    const pRaw = parent.props[row.key];
    const aRaw = analogMol ? analogMol.props[row.key] : undefined;
    if (typeof pRaw !== 'number' || typeof aRaw !== 'number') return false;
    return Math.abs(aRaw - pRaw) >= 1e-4;
  });
  const hiddenRowCount = deltaRows.length - visibleDeltaRows.length;

  const liveAdmetRows = useMemo(() => {
    if (!liveAdmetForCurrent) return [];
    return LIVE_ADMET_KEYS.filter(({ key }) => typeof liveAdmetForCurrent[key] === 'number').map((row) => {
      const aVal = liveAdmetForCurrent[row.key];
      const pRaw = parent.customProps?.[row.key];
      const pVal = typeof pRaw === 'number' && Number.isFinite(pRaw) ? pRaw : null;
      const isCls = ADMET_AI_PROPERTY_META[row.key]?.type === 'classification';
      return { ...row, aVal, pVal, isCls };
    });
  }, [liveAdmetForCurrent, parent.customProps]);

  const selectedAtom = parsed2D?.atoms[Math.min(selectedAtomIdx, (parsed2D.atoms.length || 1) - 1)];
  const activeSubstituents = attachGroupTab === 'core' ? SUBSTITUENT_LIST : MEDCHEM_SUBSTITUENT_LIST;
  const offlineBlocked = isStrictOfflineMode();

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-[var(--overlay)] backdrop-blur-[2px] p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Analog Studio"
        className="w-full max-w-5xl max-h-[92vh] overflow-hidden bg-[var(--surface)] surface-popover rounded-xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Header */}
        <div className="shrink-0 px-5 py-3 border-b border-[var(--border-5)] flex items-center justify-between gap-3 bg-[var(--surface)]">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-[var(--text-heading)] flex items-center gap-2 min-w-0">
              <span className="shrink-0 whitespace-nowrap">Analog Studio</span>
              <span className="text-[12px] font-normal text-[var(--text2)] truncate">
                editing {parent.name.replace(/_/g, ' ')}
              </span>
            </h2>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleUndo}
              disabled={historyPos <= 0}
              className="w-7 h-7 inline-flex items-center justify-center rounded-md border border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] disabled:opacity-30 transition-colors"
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
            >
              <Undo2 size={13} />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={historyPos >= history.length - 1}
              className="w-7 h-7 inline-flex items-center justify-center rounded-md border border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] disabled:opacity-30 transition-colors"
              title="Redo (Ctrl+Shift+Z)"
              aria-label="Redo"
            >
              <Redo2 size={13} />
            </button>
            <button
              type="button"
              onClick={handleReset}
              disabled={!hasChanges}
              className="w-7 h-7 inline-flex items-center justify-center rounded-md border border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] disabled:opacity-30 transition-colors"
              title="Reset to parent"
              aria-label="Reset to parent"
            >
              <RotateCcw size={13} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 inline-flex items-center justify-center rounded-md text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] ml-1 transition-colors"
              aria-label="Close Analog Studio"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Grow vector hint banner from ParetoProtein */}
        {showHintBanner && initialHint && (
          <div className="shrink-0 px-4 sm:px-5 pt-3">
            <div className="flex items-center justify-between gap-2 bg-[var(--bg)] border border-status-pass/30 rounded-lg px-3 py-1.5 text-[11px] text-[var(--text)]">
              <span className="truncate min-w-0">
                <span className="text-[var(--status-pass)] font-medium">ParetoProtein grow vector:</span>{' '}
                {initialHint.hint}
                {initialHint.preferredElement ? ` (favor ${initialHint.preferredElement})` : ''}
              </span>
              <button
                type="button"
                onClick={() => setDismissedHintText(initialHint.hint)}
                aria-label="Dismiss grow vector hint"
                className="shrink-0 text-[var(--text2)] hover:text-[var(--text-heading)] transition-colors"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        )}

        {/* Scrollable 2-column body */}
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar grid grid-cols-1 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-5 p-4 sm:p-5 pb-6">
          {/* Left: Interactive 2D Editor + Local Suggestions */}
          <div className="space-y-2.5 min-w-0">
            <div className="flex items-center justify-between text-[11px] text-[var(--text2)] gap-2">
              <span className="truncate">
                Click atom or bond
                {selectedAtom ? (
                  <>
                    {' · '}
                    <strong className="font-mono text-[var(--selection)]">
                      {selectedAtom.symbol}#{selectedAtom.index + 1}
                    </strong>
                  </>
                ) : null}
              </span>
              <span className="hidden sm:inline text-[10px] shrink-0">Keys: C/N/O/F · Del · Tab · ⌘Z</span>
            </div>

            {renderSvgEditor()}

            {highlightAlerts && alertSummary.length > 0 && (
              <div className="flex items-center justify-between gap-2 text-[10.5px] text-status-fail/90 px-0.5">
                <span className="truncate" title={alertSummary.join('\n')}>
                  Alerts: {alertSummary.slice(0, 2).join(' · ')}
                  {alertSummary.length > 2 ? ` +${alertSummary.length - 2} more` : ''}
                </span>
                <span className="text-[10px] text-[var(--text2)] shrink-0">Click red atoms to edit</span>
              </div>
            )}

            {/* Unified Instrument Rail: Swap, Attach & SMILES */}
            <div className="bg-[var(--bg)] border border-[var(--border-5)] rounded-lg p-2.5 space-y-2">
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text2)] w-11 shrink-0">Swap</span>
                {SWAP_ELEMENTS.map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => handleSwapElement(sym)}
                    className="inline-flex items-center gap-1.5 h-[26px] px-2 rounded-md text-[11px] font-mono border border-[var(--border-10)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--text-heading)] transition-colors"
                  >
                    <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: atomColor(sym) }} />
                    {sym}
                  </button>
                ))}
                <span className="hidden sm:inline-block h-4 w-px bg-[var(--border-10)] mx-0.5" />
                <button
                  type="button"
                  onClick={handleDeleteAtom}
                  className="inline-flex items-center gap-1 h-[26px] px-2 rounded-md text-[11px] border border-[var(--border-10)] bg-[var(--surface)] text-[var(--status-fail)] hover:border-status-fail/50 transition-colors"
                  title="Delete selected atom (Del)"
                >
                  <Trash2 size={11} />
                  Del
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1 pt-1.5 border-t border-[var(--border-5)]">
                <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text2)] w-11 shrink-0">Attach</span>
                <div className="inline-flex items-center h-[26px] p-0.5 rounded-md border border-[var(--border-10)] bg-[var(--surface)] mr-0.5">
                  {(['core', 'medchem'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setAttachGroupTab(tab)}
                      className={`h-5 px-1.5 rounded text-[10px] font-medium transition-colors ${
                        attachGroupTab === tab
                          ? 'bg-[var(--surface2)] text-[var(--text-heading)]'
                          : 'text-[var(--text2)] hover:text-[var(--text)]'
                      }`}
                    >
                      {tab === 'core' ? 'Core' : 'MedChem'}
                    </button>
                  ))}
                </div>
                {activeSubstituents.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => handleAttachGroup(g.id)}
                    title={g.title}
                    className="h-[26px] px-1.5 rounded-md text-[10.5px] font-mono border border-[var(--border-10)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--selection)] hover:text-[var(--selection)] transition-colors whitespace-nowrap"
                  >
                    {g.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 pt-1.5 border-t border-[var(--border-5)]">
                <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text2)] w-11 shrink-0">SMILES</span>
                <input
                  type="text"
                  value={smilesInput}
                  onChange={(e) => setSmilesInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleApplySmiles();
                  }}
                  aria-label="Analog SMILES"
                  className="flex-1 min-w-0 h-7 px-2.5 rounded-md text-[10.5px] font-mono bg-[var(--surface)] border border-[var(--border-10)] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  onClick={handleApplySmiles}
                  className="h-7 px-2.5 rounded-md text-[10.5px] font-medium border border-[var(--border-10)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--accent)] transition-colors shrink-0"
                >
                  Apply
                </button>
              </div>
            </div>
            {editError && (
              <div className="text-[11px] text-[var(--status-warn)]">{editError}</div>
            )}

            {/* Local 1-step analog suggestions */}
            <div className="pt-2 border-t border-[var(--border-5)] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text)]">
                  <Sparkles size={12} className="text-[var(--accent-fg)]" />
                  Suggest better analogs
                  <span className="text-[10px] font-normal text-[var(--text2)]">local RDKit</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={suggesting || !current.molblock}
                    onClick={() => void handleSuggest('atom')}
                    className={`h-7 px-2.5 rounded-md text-[11px] font-medium border transition-colors disabled:opacity-40 ${
                      suggestScope === 'atom' && suggestions.length > 0
                        ? 'border-[var(--accent)] text-[var(--accent-fg)] bg-accent/10'
                        : 'border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text-heading)] hover:border-[var(--border-20)]'
                    }`}
                  >
                    On atom {selectedAtom ? `#${selectedAtom.index + 1}` : ''}
                  </button>
                  <button
                    type="button"
                    disabled={suggesting || !current.molblock}
                    onClick={() => void handleSuggest('molecule')}
                    className={`h-7 px-2.5 rounded-md text-[11px] font-medium border transition-colors disabled:opacity-40 ${
                      suggestScope === 'molecule' && suggestions.length > 0
                        ? 'border-[var(--accent)] text-[var(--accent-fg)] bg-accent/10'
                        : 'border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text-heading)] hover:border-[var(--border-20)]'
                    }`}
                  >
                    {suggesting ? 'Scanning…' : 'On molecule'}
                  </button>
                </div>
              </div>

              {suggestSearched && suggestions.length === 0 && (
                <div className="text-[11px] text-[var(--text2)] py-1">
                  No new valid single-step analogs found for this selection.
                </div>
              )}

              {suggestions.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {suggestions.map((s) => {
                    const isActive = s.smiles === current.smiles;
                    const badge =
                      s.impact.status === 'jumped_to_front'
                        ? { text: 'F1 ↑', cls: 'text-[var(--status-pass)]' }
                        : s.impact.status === 'improved_rank'
                          ? { text: `F${s.impact.analogRank}`, cls: 'text-[var(--status-pass)]' }
                          : s.impact.status === 'stayed_on_front'
                            ? { text: 'F1', cls: 'text-[var(--yellow)]' }
                            : { text: `F${s.impact.analogRank ?? '-'}`, cls: 'text-[var(--text2)]' };
                    return (
                      <button
                        key={s.smiles}
                        type="button"
                        onClick={() => pushEdit({ smiles: s.smiles, molblock: s.molblock })}
                        className={`p-2 rounded-lg border text-left transition-colors bg-[var(--bg)] ${
                          isActive
                            ? 'border-[var(--selection)]'
                            : 'border-[var(--border-5)] hover:border-[var(--border-20)]'
                        }`}
                      >
                        <div
                          className="h-[54px] flex items-center justify-center [&>svg]:max-h-[54px] [&>svg]:max-w-full"
                          dangerouslySetInnerHTML={{ __html: getMolSvg(s.smiles) }}
                        />
                        <div className="mt-1 flex items-center justify-between gap-1 text-[10px]">
                          <span className="font-mono font-medium text-[var(--text-heading)] truncate">{s.editLabel}</span>
                          <span className={`font-mono shrink-0 ${badge.cls}`}>{badge.text}</span>
                        </div>
                        <div className="font-mono text-[9.5px] text-[var(--text2)] flex items-center gap-1.5 mt-0.5">
                          {s.mpoDelta !== null && (
                            <span className={s.mpoDelta > 0.2 ? 'text-[var(--status-pass)]' : s.mpoDelta < -0.2 ? 'text-[var(--status-warn)]' : ''}>
                              MPO {s.mpoDelta >= 0 ? '+' : ''}{s.mpoDelta.toFixed(0)}
                            </span>
                          )}
                          <span>LogP {s.logpDelta >= 0 ? '+' : ''}{s.logpDelta.toFixed(1)}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right: Live Pareto Shift, ADMET & Property Deltas */}
          <div className="space-y-2.5 min-w-0">
            {statusMeta && (
              <div className={`px-3 py-2 rounded-lg border text-[12px] font-medium ${statusMeta.tone}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate">{statusMeta.label}</span>
                  {hasChanges && !offlineBlocked && (
                    <button
                      type="button"
                      disabled={scoringAdmet}
                      onClick={() => void handleScoreAdmet()}
                      title="Score this analog with live ParetoADMET"
                      className="shrink-0 h-6 px-2 rounded text-[10.5px] font-medium bg-bg/70 border border-[var(--border-20)] hover:bg-[var(--bg)] transition-colors disabled:opacity-50"
                    >
                      {scoringAdmet ? 'Scoring…' : liveAdmetForCurrent ? 'Scored ✓' : 'Score ADMET'}
                    </button>
                  )}
                </div>
                {impact && impact.inheritedKeys.length > 0 && !liveAdmetForCurrent && (
                  <div className="text-[10px] font-normal opacity-80 mt-0.5">
                    {hasChanges && !offlineBlocked
                      ? `${impact.inheritedKeys.join(', ')} inherited from parent; click Score ADMET for live values.`
                      : `${impact.inheritedKeys.join(', ')} inherited from parent${offlineBlocked ? ' (offline mode).' : '; edit an atom to score live ADMET.'}`}
                  </div>
                )}
                {admetError && (
                  <div className="text-[10px] font-normal text-[var(--status-fail)] mt-1">{admetError}</div>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[var(--text2)]">
                <div className="inline-flex items-center gap-1">
                  <select
                    aria-label="Mini scatter X axis"
                    value={axisX}
                    onChange={(e) => setCustomAxisX(e.target.value)}
                    className="h-6 px-1.5 rounded bg-[var(--bg)] border border-[var(--border-10)] text-[10px] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                  >
                    {availableAxisKeys.map((k) => <option key={k} value={k}>{labelFor(k)}</option>)}
                  </select>
                  <span>vs</span>
                  <select
                    aria-label="Mini scatter Y axis"
                    value={axisY}
                    onChange={(e) => setCustomAxisY(e.target.value)}
                    className="h-6 px-1.5 rounded bg-[var(--bg)] border border-[var(--border-10)] text-[10px] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                  >
                    {availableAxisKeys.map((k) => <option key={k} value={k}>{labelFor(k)}</option>)}
                  </select>
                </div>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-heading)]" /> Parent
                  <ArrowRight size={10} />
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--selection)]" /> Analog
                </span>
              </div>
              {renderMiniScatter()}
            </div>

            {/* Live MedChem Signal Badges */}
            {analogMol && (
              <div className="flex flex-wrap items-center gap-1 text-[9.5px] leading-tight">
                {medchemSignals?.sim !== null && medchemSignals?.sim !== undefined && (
                  <span className="px-1.5 py-[2px] rounded bg-[var(--surface2)] border border-[var(--border-10)] text-[var(--text)] font-mono whitespace-nowrap">
                    Sim {medchemSignals.sim.toFixed(2)}
                  </span>
                )}
                {medchemSignals?.aMpo !== null && medchemSignals?.aMpo !== undefined && (
                  <span className="px-1.5 py-[2px] rounded bg-[var(--surface2)] border border-[var(--border-10)] text-[var(--text)] font-mono whitespace-nowrap">
                    MPO {Math.round(medchemSignals.aMpo)}
                    {medchemSignals.mpoDelta !== null && Math.abs(medchemSignals.mpoDelta) >= 0.5 && (
                      <span className={medchemSignals.mpoDelta > 0 ? 'text-[var(--status-pass)] ml-1' : 'text-[var(--status-warn)] ml-1'}>
                        {medchemSignals.mpoDelta > 0 ? '+' : ''}{medchemSignals.mpoDelta.toFixed(0)}
                      </span>
                    )}
                  </span>
                )}
                <span className={`px-1.5 py-[2px] rounded whitespace-nowrap ${analogMol.filters.lipinski?.pass ? 'bg-[var(--status-pass-bg)] text-[var(--status-pass)]' : 'bg-[var(--status-fail-bg)] text-[var(--status-fail)]'}`}>
                  Ro5 {analogMol.filters.lipinski?.pass ? 'pass' : 'fail'}
                </span>
                <span className={`px-1.5 py-[2px] rounded whitespace-nowrap ${analogMol.filters.veber?.pass ? 'bg-[var(--status-pass-bg)] text-[var(--status-pass)]' : 'bg-[var(--status-fail-bg)] text-[var(--status-fail)]'}`}>
                  Veber {analogMol.filters.veber?.pass ? 'pass' : 'fail'}
                </span>
                {analogMol.ionState && (() => {
                  const st = analogMol.ionState;
                  const lbl = st === 'cation' ? 'Cation +' : st === 'anion' ? 'Anion -' : st === 'zwitterion' ? 'Zwitterion' : 'Neutral';
                  const strongBase = typeof analogMol.props.pKaBase === 'number' && analogMol.props.pKaBase >= 8.5;
                  const tone = st === 'neutral'
                    ? 'bg-[var(--surface2)] text-[var(--text2)]'
                    : (strongBase || st === 'zwitterion')
                      ? 'bg-[var(--status-warn-bg)] text-[var(--status-warn)]'
                      : 'bg-cyan/15 text-[var(--cyan)]';
                  const tip = `pH 7.4: ${lbl}${typeof analogMol.props.pKaBase === 'number' ? ` · pKa(base) ${analogMol.props.pKaBase.toFixed(1)}` : ''}${typeof analogMol.props.pKaAcid === 'number' ? ` · pKa(acid) ${analogMol.props.pKaAcid.toFixed(1)}` : ''}`;
                  return (
                    <span className={`px-1.5 py-[2px] rounded whitespace-nowrap ${tone}`} title={tip}>
                      {lbl}
                    </span>
                  );
                })()}
                {alerts !== null && (
                  alerts.length === 0 ? (
                    <span
                      className="px-1.5 py-[2px] rounded bg-[var(--status-pass-bg)] text-[var(--status-pass)] whitespace-nowrap"
                      title="No PAINS/Brenk/NIH alerts"
                    >
                      Alerts clean
                    </span>
                  ) : (
                    <button
                      type="button"
                      aria-pressed={highlightAlerts}
                      onClick={() => setHighlightAlerts((v) => !v)}
                      className={`inline-flex items-center gap-1 px-1.5 py-[2px] rounded border transition-colors whitespace-nowrap ${
                        highlightAlerts
                          ? 'bg-[var(--status-fail-bg)] text-[var(--status-fail)] border-status-fail/40'
                          : 'bg-[var(--status-warn-bg)] text-[var(--status-warn)] border-transparent hover:border-status-warn/40'
                      }`}
                      title={`${alertSummary.join('\n')}\nClick to toggle red highlight on structure`}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: highlightAlerts ? 'var(--status-fail)' : 'var(--status-warn)' }}
                      />
                      {alerts.length} alert{alerts.length === 1 ? '' : 's'}
                    </button>
                  )
                )}
              </div>
            )}

            {/* Delta Table */}
            <div className="bg-[var(--bg)] border border-[var(--border-5)] rounded-lg overflow-hidden">
              <table className="w-full text-[10.5px]">
                <thead>
                  <tr className="border-b border-[var(--border-10)] text-[9.5px] uppercase tracking-[0.05em] text-[var(--text2)]">
                    <th className="py-1 pl-3 text-left font-medium">Property</th>
                    <th className="py-1 px-2 text-right font-medium">Parent</th>
                    <th className="py-1 px-2 text-right font-medium">Analog</th>
                    <th className="py-1 pr-3 text-right font-medium">Δ</th>
                  </tr>
                </thead>
                <tbody className="font-mono">
                  {visibleDeltaRows.map((row) => {
                    const pRaw = parent.props[row.key];
                    const aRaw = analogMol ? analogMol.props[row.key] : undefined;
                    const pVal = typeof pRaw === 'number' && Number.isFinite(pRaw) ? pRaw : null;
                    const aVal = typeof aRaw === 'number' && Number.isFinite(aRaw) ? aRaw : null;
                    const rawDelta = pVal !== null && aVal !== null ? aVal - pVal : null;
                    const delta = rawDelta !== null && Math.abs(rawDelta) < 1e-6 ? 0 : rawDelta;
                    const isBetter =
                      delta !== null && Math.abs(delta) > 1e-4 && row.lowerBetter !== undefined
                        ? (row.lowerBetter ? delta < 0 : delta > 0)
                        : null;
                    return (
                      <tr key={row.key} className="border-b border-[var(--border-5)] last:border-b-0">
                        <td className="py-1.5 pl-3 font-sans text-[var(--text2)]">{row.label}</td>
                        <td className="py-1.5 px-2 text-right text-[var(--text2)]">{pVal !== null ? pVal.toFixed(row.dec) : '-'}</td>
                        <td className="py-1.5 px-2 text-right text-[var(--text-heading)]">
                          {aVal !== null ? aVal.toFixed(row.dec) : '-'}
                        </td>
                        <td
                          className={`py-1.5 pr-3 text-right ${
                            isBetter === true
                              ? 'text-[var(--status-pass)]'
                              : isBetter === false
                                ? 'text-[var(--status-warn)]'
                                : 'text-[var(--text2)]'
                          }`}
                        >
                          {delta !== null
                            ? (delta === 0 ? '0' : `${delta > 0 ? '+' : ''}${delta.toFixed(row.dec)}`)
                            : '-'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {(hiddenRowCount > 0 || showAllProps) && (
                <button
                  type="button"
                  onClick={() => setShowAllProps((v) => !v)}
                  className="w-full py-1.5 border-t border-[var(--border-5)] text-[10px] font-medium text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-surface/60 transition-colors"
                >
                  {showAllProps ? 'Compact view' : `Show all ${deltaRows.length} properties (+${hiddenRowCount})`}
                </button>
              )}
            </div>

            {/* Live ParetoADMET Delta table (when scored) */}
            {liveAdmetRows.length > 0 && (
              <div className="bg-[var(--bg)] border border-[var(--border-10)] rounded-lg overflow-hidden">
                <div className="px-3 py-1 border-b border-[var(--border-5)] text-[10px] uppercase tracking-[0.06em] text-[var(--accent-fg)] font-medium">
                  Live ParetoADMET Δ
                </div>
                <table className="w-full text-[11px]">
                  <tbody className="font-mono">
                    {liveAdmetRows.map((row) => {
                      const fmtV = (v: number) => (row.isCls ? `${Math.round(v * 100)}%` : v.toFixed(2));
                      const delta = row.pVal !== null ? row.aVal - row.pVal : null;
                      const isBetter =
                        delta !== null && Math.abs(delta) > 0.005
                          ? (row.lowerBetter ? delta < 0 : delta > 0)
                          : null;
                      return (
                        <tr key={row.key} className="border-b border-[var(--border-5)] last:border-b-0">
                          <td className="py-1 pl-3 font-sans text-[var(--text2)]">{row.label}</td>
                          <td className="py-1 px-2 text-right text-[var(--text2)]">{row.pVal !== null ? fmtV(row.pVal) : '-'}</td>
                          <td className="py-1 px-2 text-right text-[var(--text-heading)]">{fmtV(row.aVal)}</td>
                          <td className={`py-1 pr-3 text-right ${isBetter === true ? 'text-[var(--status-pass)]' : isBetter === false ? 'text-[var(--status-warn)]' : 'text-[var(--text2)]'}`}>
                            {delta !== null
                              ? `${delta > 0 ? '+' : ''}${row.isCls ? `${Math.round(delta * 100)}%` : delta.toFixed(2)}`
                              : '-'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 px-5 py-3 border-t border-[var(--border-5)] flex flex-wrap items-center justify-between gap-3 bg-[var(--surface)]">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <label htmlFor="analog-name-input" className="text-[11px] text-[var(--text2)] shrink-0">
              Name
            </label>
            <input
              id="analog-name-input"
              type="text"
              value={analogName}
              onChange={(e) => setAnalogName(e.target.value)}
              className="flex-1 max-w-[240px] h-8 px-2.5 rounded-md text-[12px] bg-[var(--bg)] border border-[var(--border-10)] text-[var(--text-heading)] focus:outline-none focus:border-[var(--accent)]"
            />
            {addedCount > 0 && (
              <span className="text-[11px] font-mono text-[var(--status-pass)] whitespace-nowrap">
                {addedCount} added
              </span>
            )}
            {!hasChanges && (
              <span className="hidden sm:inline text-[11px] text-[var(--text2)] whitespace-nowrap">
                Edit an atom to enable save
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2 w-full sm:w-auto">
            {onCheckInProtein && (
              <button
                type="button"
                onClick={handleCheckInProtein}
                disabled={hasChanges && !analogMol}
                title={hasChanges ? 'Add analog and overlay in ParetoProtein 3D pocket' : 'Open parent molecule in ParetoProtein 3D pocket'}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 sm:px-3 rounded-md text-[11.5px] sm:text-[12px] font-medium border border-[var(--border-10)] bg-[var(--surface2)] text-[var(--text-heading)] hover:border-accent-fg/50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              >
                <Box size={12} className="shrink-0" />
                <span className="sm:hidden">3D Pocket</span>
                <span className="hidden sm:inline">Check in ParetoProtein</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleReplace}
              disabled={!analogMol || !hasChanges}
              className="h-8 px-2.5 sm:px-3 rounded-md text-[11.5px] sm:text-[12px] font-medium border border-[var(--border-10)] text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              Replace parent
            </button>
            <button
              type="button"
              onClick={handleAddAndContinue}
              disabled={!analogMol || !hasChanges}
              className="h-8 px-2.5 sm:px-3 rounded-md text-[11.5px] sm:text-[12px] font-medium border border-[var(--border-10)] text-[var(--text-heading)] hover:border-[var(--selection)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              Add &amp; continue
            </button>
            <button
              type="button"
              onClick={handleAdd}
              disabled={!analogMol || !hasChanges}
              className="h-8 px-3 sm:px-3.5 rounded-md text-[11.5px] sm:text-[12px] font-medium bg-[var(--accent)] text-white hover:bg-[var(--accent2)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              Add to workspace
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
