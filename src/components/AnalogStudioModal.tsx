import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Redo2, RotateCcw, Trash2, Undo2, X } from 'lucide-react';
import type { Molecule, ParetoObjective } from '../utils/types';
import { parseAndAnalyze } from '../utils/chem';
import { labelFor } from '../utils/propertyLabels';
import { getMolNumericValue } from '../utils/seriesStats';
import {
  SUBSTITUENT_LIST,
  SWAP_ELEMENTS,
  attachGroupToAtomInMolblock,
  canonicalizeMolblock,
  deleteAtomInMolblock,
  evaluateAnalogAgainstSeries,
  mutateAtomElementInMolblock,
  parseMolblock2D,
  type SubstituentId,
} from '../utils/analogEditor';

interface AnalogStudioModalProps {
  parentIdx: number;
  molecules: readonly Molecule[];
  objectives: readonly ParetoObjective[];
  onClose: () => void;
  onAddAnalog: (analog: Molecule) => void;
  onReplaceParent: (parentIdx: number, analog: Molecule) => void;
}

const ATOM_COLORS: Record<string, string> = {
  C: '#E8E6E3',
  N: '#809FFF',
  O: '#FF8A80',
  S: '#E0D64A',
  F: '#66E0E0',
  Cl: '#69DB7C',
  Br: '#F59E0B',
  P: '#FFB366',
};

function atomColor(symbol: string): string {
  return ATOM_COLORS[symbol] ?? '#B0B0B0';
}

export default function AnalogStudioModal({
  parentIdx,
  molecules,
  objectives,
  onClose,
  onAddAnalog,
  onReplaceParent,
}: AnalogStudioModalProps) {
  const parent = molecules[parentIdx];
  const initialState = useMemo(() => canonicalizeMolblock(parent.smiles), [parent.smiles]);
  const [history, setHistory] = useState<{ smiles: string; molblock: string }[]>(() =>
    initialState ? [initialState] : [{ smiles: parent.smiles, molblock: '' }],
  );
  const [historyPos, setHistoryPos] = useState(0);
  const [selectedAtomIdx, setSelectedAtomIdx] = useState<number>(0);
  const [hoveredAtomIdx, setHoveredAtomIdx] = useState<number | null>(null);
  const [smilesInput, setSmilesInput] = useState(initialState?.smiles ?? parent.smiles);
  const [editError, setEditError] = useState<string | null>(null);
  const [analogName, setAnalogName] = useState(`${parent.name}_analog`);

  const current = history[historyPos] ?? { smiles: parent.smiles, molblock: '' };
  const hasChanges = (initialState?.smiles ?? parent.smiles) !== current.smiles;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !isInput) {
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
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, history]);

  const parsed2D = useMemo(() => parseMolblock2D(current.molblock), [current.molblock]);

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
        setAnalogMol({
          ...parsed,
          name,
          customProps: inheritedProps,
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
  }, [current.smiles, analogName, parent.customProps, parent.name]);

  const impact = useMemo(
    () =>
      analogMol
        ? evaluateAnalogAgainstSeries(analogMol, parentIdx, molecules, objectives, false)
        : null,
    [analogMol, parentIdx, molecules, objectives],
  );

  const pushEdit = (next: { smiles: string; molblock: string }) => {
    setHistory((prev) => [...prev.slice(0, historyPos + 1), next]);
    setHistoryPos((prev) => prev + 1);
    setSmilesInput(next.smiles);
    setEditError(null);
  };

  const applyMolblockEdit = (editedMolblock: string, label: string) => {
    const canonical = canonicalizeMolblock(editedMolblock);
    if (!canonical) {
      setEditError(`Invalid valence after ${label}`);
      return;
    }
    pushEdit(canonical);
  };

  const handleSwapElement = (symbol: string) => {
    if (!current.molblock || !parsed2D) return;
    const idx = Math.min(selectedAtomIdx, parsed2D.atoms.length - 1);
    const edited = mutateAtomElementInMolblock(current.molblock, idx, symbol);
    applyMolblockEdit(edited, `changing atom to ${symbol}`);
  };

  const handleAttachGroup = (groupId: SubstituentId) => {
    if (!current.molblock || !parsed2D) return;
    const idx = Math.min(selectedAtomIdx, parsed2D.atoms.length - 1);
    const edited = attachGroupToAtomInMolblock(current.molblock, idx, groupId);
    applyMolblockEdit(edited, `attaching +${groupId}`);
  };

  const handleDeleteAtom = () => {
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
  };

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

  const handleAdd = () => {
    if (!analogMol) return;
    onAddAnalog({ ...analogMol, name: analogName.trim() || `${parent.name}_analog` });
    onClose();
  };

  const handleReplace = () => {
    if (!analogMol) return;
    onReplaceParent(parentIdx, { ...analogMol, name: analogName.trim() || `${parent.name}_analog` });
    onClose();
  };

  const renderSvgEditor = () => {
    if (!parsed2D || parsed2D.atoms.length === 0) {
      return (
        <div className="h-[260px] flex items-center justify-center text-[12px] text-[var(--text2)]">
          RDKit 2D editor loading…
        </div>
      );
    }
    const xs = parsed2D.atoms.map((a) => a.x);
    const ys = parsed2D.atoms.map((a) => a.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = maxX - minX || 2;
    const spanY = maxY - minY || 2;
    const W = 460;
    const H = 260;
    const pad = 42;
    const scale = Math.min((W - pad * 2) / spanX, (H - pad * 2) / spanY);
    const cxMid = (minX + maxX) / 2;
    const cyMid = (minY + maxY) / 2;
    const toX = (x: number) => W / 2 + (x - cxMid) * scale;
    const toY = (y: number) => H / 2 - (y - cyMid) * scale;

    return (
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[260px] block select-none rounded-lg bg-[var(--bg-deep)] border border-[var(--border-5)]">
        {/* Bonds */}
        {parsed2D.bonds.map((bond, i) => {
          const a = parsed2D.atoms[bond.a1];
          const b = parsed2D.atoms[bond.a2];
          if (!a || !b) return null;
          const x1 = toX(a.x);
          const y1 = toY(a.y);
          const x2 = toX(b.x);
          const y2 = toY(b.y);
          const dx = x2 - x1;
          const dy = y2 - y1;
          const len = Math.hypot(dx, dy) || 1;
          const nx = (-dy / len) * 2.8;
          const ny = (dx / len) * 2.8;

          if (bond.order === 2) {
            return (
              <g key={i} stroke="rgba(232,230,227,0.72)" strokeWidth={1.7} strokeLinecap="round">
                <line x1={x1 + nx * 0.7} y1={y1 + ny * 0.7} x2={x2 + nx * 0.7} y2={y2 + ny * 0.7} />
                <line x1={x1 - nx * 0.7} y1={y1 - ny * 0.7} x2={x2 - nx * 0.7} y2={y2 - ny * 0.7} />
              </g>
            );
          }
          if (bond.order === 3) {
            return (
              <g key={i} stroke="rgba(232,230,227,0.72)" strokeWidth={1.5} strokeLinecap="round">
                <line x1={x1} y1={y1} x2={x2} y2={y2} />
                <line x1={x1 + nx * 1.25} y1={y1 + ny * 1.25} x2={x2 + nx * 1.25} y2={y2 + ny * 1.25} />
                <line x1={x1 - nx * 1.25} y1={y1 - ny * 1.25} x2={x2 - nx * 1.25} y2={y2 - ny * 1.25} />
              </g>
            );
          }
          return (
            <line
              key={i}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="rgba(232,230,227,0.72)"
              strokeWidth={bond.order === 4 ? 1.8 : 1.9}
              strokeDasharray={bond.order === 4 ? '4 2.5' : undefined}
              strokeLinecap="round"
            />
          );
        })}

        {/* Clickable Atoms */}
        {parsed2D.atoms.map((atom) => {
          const ax = toX(atom.x);
          const ay = toY(atom.y);
          const isSel = selectedAtomIdx === atom.index;
          const isHov = hoveredAtomIdx === atom.index;
          const isCarbon = atom.symbol === 'C';
          return (
            <g
              key={atom.index}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredAtomIdx(atom.index)}
              onMouseLeave={() => setHoveredAtomIdx(null)}
              onClick={() => setSelectedAtomIdx(atom.index)}
            >
              {(isSel || isHov) && (
                <circle
                  cx={ax}
                  cy={ay}
                  r={12.5}
                  fill={isSel ? 'rgba(45,212,191,0.18)' : 'rgba(255,255,255,0.08)'}
                  stroke={isSel ? '#2DD4BF' : 'rgba(255,255,255,0.35)'}
                  strokeWidth={isSel ? 1.8 : 1}
                />
              )}
              <circle cx={ax} cy={ay} r={10} fill="transparent" />
              {!isCarbon && (
                <>
                  <circle cx={ax} cy={ay} r={8} fill="#0E0D0C" />
                  <text
                    x={ax}
                    y={ay + 4}
                    textAnchor="middle"
                    fontSize={12}
                    fontWeight={600}
                    fontFamily="Geist, sans-serif"
                    fill={atomColor(atom.symbol)}
                  >
                    {atom.symbol}
                  </text>
                </>
              )}
              {isCarbon && (isSel || isHov) && (
                <circle cx={ax} cy={ay} r={3.5} fill={isSel ? '#2DD4BF' : '#E8E6E3'} />
              )}
            </g>
          );
        })}
      </svg>
    );
  };

  // Pick 2 best varying axes for mini live Pareto scatter (prefer active RDKit objectives so changes move the dot!)
  const miniAxes = useMemo(() => {
    const rdkitObjs = objectives.filter((o) => o.key in parent.props).map((o) => o.key);
    if (rdkitObjs.length >= 2) return [rdkitObjs[0], rdkitObjs[1]];
    if (rdkitObjs.length === 1) return [rdkitObjs[0], rdkitObjs[0] === 'MW' ? 'LogP' : 'MW'];
    return ['MW', 'LogP'];
  }, [objectives, parent.props]);

  const renderMiniScatter = () => {
    const [xk, yk] = miniAxes;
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
    const H = 136;
    const pL = 46;
    const pR = 14;
    const pT = 14;
    const pB = 28;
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
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[142px] block rounded-lg bg-[var(--bg-deep)] border border-[var(--border-5)]">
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
            stroke="#2DD4BF"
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
            fill="#2DD4BF"
            stroke="#0E0D0C"
            strokeWidth={1.2}
            className="transition-all duration-200"
          />
        )}
        <text x={pL} y={H - 13} textAnchor="start" fontSize={8.5} fill="#9C9893" fontFamily="monospace">
          {fmtTick(minX)}
        </text>
        <text x={W - pR} y={H - 13} textAnchor="end" fontSize={8.5} fill="#9C9893" fontFamily="monospace">
          {fmtTick(maxX)}
        </text>
        <text x={pL - 4} y={pT + 6} textAnchor="end" fontSize={8.5} fill="#9C9893" fontFamily="monospace">
          {fmtTick(maxY)}
        </text>
        <text x={pL - 4} y={H - pB} textAnchor="end" fontSize={8.5} fill="#9C9893" fontFamily="monospace">
          {fmtTick(minY)}
        </text>
        <text x={(pL + W - pR) / 2} y={H - 3} textAnchor="middle" fontSize={9.5} fill="#9C9893">
          {labelFor(xk)}
        </text>
        <text x={9} y={(pT + H - pB) / 2} textAnchor="middle" fontSize={9.5} fill="#9C9893" transform={`rotate(-90 9 ${(pT + H - pB) / 2})`}>
          {labelFor(yk)}
        </text>
      </svg>
    );
  };

  const statusMeta = impact
    ? {
        jumped_to_front: { label: 'Jumps onto Front 1 ↑', tone: 'text-[var(--status-pass)] bg-[var(--status-pass-bg)] border-[var(--status-pass)]/35' },
        stayed_on_front: { label: `Stays on Front 1 · dominates ${impact.dominatesCount}`, tone: 'text-[var(--yellow)] bg-[var(--yellow)]/12 border-[var(--yellow)]/35' },
        improved_rank: { label: `Improves rank (F${impact.parentRank} → F${impact.analogRank})`, tone: 'text-[var(--status-pass)] bg-[var(--status-pass-bg)] border-[var(--status-pass)]/35' },
        dropped_off_front: { label: `Drops off Front 1 (F1 → F${impact.analogRank})`, tone: 'text-[var(--status-warn)] bg-[var(--status-warn-bg)] border-[var(--status-warn)]/35' },
        unchanged: { label: `Rank F${impact.analogRank ?? '-'} (unchanged)`, tone: 'text-[var(--text2)] bg-[var(--surface2)] border-[var(--border-10)]' },
      }[impact.status]
    : null;

  const deltaRows: { key: keyof Molecule['props']; label: string; dec: number; lowerBetter?: boolean }[] = [
    { key: 'MW', label: 'MW', dec: 1, lowerBetter: true },
    { key: 'LogP', label: 'LogP', dec: 2, lowerBetter: true },
    { key: 'TPSA', label: 'TPSA', dec: 1, lowerBetter: true },
    { key: 'QED', label: 'QED', dec: 3, lowerBetter: false },
    { key: 'HBD', label: 'HBD', dec: 0, lowerBetter: true },
    { key: 'HBA', label: 'HBA', dec: 0, lowerBetter: true },
    { key: 'RotBonds', label: 'RotB', dec: 0, lowerBetter: true },
    { key: 'FrCSP3', label: 'Fsp³', dec: 2, lowerBetter: false },
  ];

  const selectedAtom = parsed2D?.atoms[Math.min(selectedAtomIdx, (parsed2D.atoms.length || 1) - 1)];

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-[var(--overlay)] backdrop-blur-[2px] p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Analog Studio"
        className="w-full max-w-5xl max-h-[90vh] overflow-hidden bg-[var(--surface)] surface-popover rounded-xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Header */}
        <div className="shrink-0 px-5 py-3 border-b border-[var(--border-5)] flex items-center justify-between gap-3 bg-[var(--surface)]">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-[var(--text-heading)] flex items-center gap-2">
              Analog Studio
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

        {/* Scrollable 2-column body */}
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar grid grid-cols-1 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-5 p-5">
          {/* Left: Interactive 2D Editor */}
          <div className="space-y-3 min-w-0">
            <div className="flex items-center justify-between text-[11px] text-[var(--text2)]">
              <span>
                Click any atom to edit
                {selectedAtom ? (
                  <>
                    {' · selected '}
                    <strong className="font-mono text-[var(--selection)]">
                      {selectedAtom.symbol}#{selectedAtom.index + 1}
                    </strong>
                  </>
                ) : null}
              </span>
              <span className="text-[10px]">100% local RDKit WASM</span>
            </div>

            {renderSvgEditor()}

            {/* Swap element row */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text2)] w-12 shrink-0">Swap</span>
              {SWAP_ELEMENTS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => handleSwapElement(sym)}
                  className="h-7 px-2.5 rounded-md text-[11px] font-mono border border-[var(--border-10)] bg-[var(--bg)] hover:border-[var(--accent)] hover:text-[var(--text-heading)] transition-colors"
                  style={{ color: atomColor(sym) }}
                >
                  {sym}
                </button>
              ))}
              <span className="h-4 w-px bg-[var(--border-10)] mx-1" />
              <button
                type="button"
                onClick={handleDeleteAtom}
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11px] border border-[var(--border-10)] bg-[var(--bg)] text-[var(--status-fail)] hover:border-[var(--status-fail)]/50 transition-colors"
                title="Delete selected atom"
              >
                <Trash2 size={11} />
                Del
              </button>
            </div>

            {/* Attach substituent row */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text2)] w-12 shrink-0">Attach</span>
              {SUBSTITUENT_LIST.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => handleAttachGroup(g.id)}
                  title={g.title}
                  className="h-7 px-2 rounded-md text-[11px] font-mono border border-[var(--border-10)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--selection)] hover:text-[var(--selection)] transition-colors"
                >
                  {g.label}
                </button>
              ))}
            </div>

            {/* Direct SMILES bar */}
            <div className="flex items-center gap-2 pt-1">
              <input
                type="text"
                value={smilesInput}
                onChange={(e) => setSmilesInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleApplySmiles();
                }}
                aria-label="Analog SMILES"
                className="flex-1 min-w-0 h-8 px-2.5 rounded-md text-[11px] font-mono bg-[var(--bg)] border border-[var(--border-10)] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={handleApplySmiles}
                className="h-8 px-3 rounded-md text-[11px] font-medium border border-[var(--border-10)] text-[var(--text)] hover:border-[var(--accent)] transition-colors shrink-0"
              >
                Apply
              </button>
            </div>
            {editError && (
              <div className="text-[11px] text-[var(--status-warn)]">{editError}</div>
            )}
          </div>

          {/* Right: Live Pareto Shift & Property Deltas */}
          <div className="space-y-3 min-w-0">
            {statusMeta && (
              <div className={`px-3 py-2.5 rounded-lg border text-[12px] font-medium ${statusMeta.tone}`}>
                <div>{statusMeta.label}</div>
                {impact && impact.inheritedKeys.length > 0 && (
                  <div className="text-[10px] font-normal opacity-80 mt-0.5">
                    {impact.inheritedKeys.join(', ')} inherited from parent baseline; RDKit descriptors update live.
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] text-[var(--text2)]">
                <span>Live Pareto shift</span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-heading)]" /> Parent
                  <ArrowRight size={10} />
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--selection)]" /> Analog
                </span>
              </div>
              {renderMiniScatter()}
            </div>

            {/* Delta Table */}
            <div className="bg-[var(--bg)] border border-[var(--border-5)] rounded-lg overflow-hidden">
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="border-b border-[var(--border-10)] text-[10px] uppercase tracking-[0.05em] text-[var(--text2)]">
                    <th className="py-1.5 pl-3 text-left font-medium">Property</th>
                    <th className="py-1.5 px-2 text-right font-medium">Parent</th>
                    <th className="py-1.5 px-2 text-right font-medium">Analog</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Δ</th>
                  </tr>
                </thead>
                <tbody className="font-mono">
                  {deltaRows.map((row) => {
                    const pVal = parent.props[row.key] as number;
                    const aVal = analogMol ? (analogMol.props[row.key] as number) : null;
                    const rawDelta = aVal !== null ? aVal - pVal : null;
                    const delta = rawDelta !== null && Math.abs(rawDelta) < 1e-6 ? 0 : rawDelta;
                    const isBetter =
                      delta !== null && Math.abs(delta) > 1e-4 && row.lowerBetter !== undefined
                        ? (row.lowerBetter ? delta < 0 : delta > 0)
                        : null;
                    return (
                      <tr key={row.key} className="border-b border-[var(--border-5)] last:border-b-0">
                        <td className="py-1 pl-3 font-sans text-[var(--text2)]">{row.label}</td>
                        <td className="py-1 px-2 text-right text-[var(--text2)]">{pVal.toFixed(row.dec)}</td>
                        <td className="py-1 px-2 text-right text-[var(--text-heading)]">
                          {aVal !== null ? aVal.toFixed(row.dec) : '-'}
                        </td>
                        <td
                          className={`py-1 pr-3 text-right ${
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
            </div>

            {analogMol && (
              <div className="flex flex-wrap items-center gap-2 text-[10px]">
                <span className={`px-2 py-0.5 rounded ${analogMol.filters.lipinski?.pass ? 'bg-[var(--status-pass-bg)] text-[var(--status-pass)]' : 'bg-[var(--status-fail-bg)] text-[var(--status-fail)]'}`}>
                  Ro5 {analogMol.filters.lipinski?.pass ? 'pass' : 'fail'}
                </span>
                <span className={`px-2 py-0.5 rounded ${analogMol.filters.veber?.pass ? 'bg-[var(--status-pass-bg)] text-[var(--status-pass)]' : 'bg-[var(--status-fail-bg)] text-[var(--status-fail)]'}`}>
                  Veber {analogMol.filters.veber?.pass ? 'pass' : 'fail'}
                </span>
                {!hasChanges && (
                  <span className="text-[var(--text2)] ml-auto">Edit an atom to enable save</span>
                )}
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
              className="flex-1 max-w-[260px] h-8 px-2.5 rounded-md text-[12px] bg-[var(--bg)] border border-[var(--border-10)] text-[var(--text-heading)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleReplace}
              disabled={!analogMol || !hasChanges}
              className="h-8 px-3 rounded-md text-[12px] font-medium border border-[var(--border-10)] text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              Replace parent
            </button>
            <button
              type="button"
              onClick={handleAdd}
              disabled={!analogMol || !hasChanges}
              className="h-8 px-3.5 rounded-md text-[12px] font-medium bg-[var(--accent)] text-white hover:bg-[var(--accent2)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              Add to workspace
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
