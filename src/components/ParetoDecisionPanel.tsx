import { useMemo, useState } from 'react';
import { ChevronDown, Pin, RotateCcw, SlidersHorizontal } from 'lucide-react';
import type { Molecule, ParetoObjective } from '../utils/types';
import type { Constraints } from '../utils/decisionModel';
import { maxFrontRank, molValue } from '../utils/decisionModel';
import { rankByUtopiaDistance } from '../utils/paretoKnee';
import { MAX_PINS } from './PinnedCandidates';
import { labelFor } from '../utils/propertyLabels';
import type { UncertaintyAnalysis } from '../utils/paretoUncertainty';

const BUILTIN = ['MW', 'LogP', 'TPSA', 'HBD', 'HBA', 'RotBonds', 'FrCSP3', 'QED', 'SC'];

const MAX_BY_DEFAULT = new Set([
  'QED', 'FrCSP3', 'RAScore', 'Vendors', 'ZincCatalogs',
  'pChEMBL', 'pIC50', 'pKi', 'pEC50', 'MPO', 'HIA_Hou', 'Bioavailability_Ma',
]);

type DrawerMode = 'closed' | 'rankings' | 'model';

interface Props {
  molecules: Molecule[];
  customPropNames: string[];
  objectives: ParetoObjective[];
  setObjectives: (o: ParetoObjective[]) => void;
  constraints: Constraints;
  setConstraints: (c: Constraints) => void;
  frontDepth: number;
  setFrontDepth: (d: number) => void;
  excludedBy: Record<string, number>;
  excludedCount: number;
  selectedMolIdx?: number | null;
  onSelectMolecule?: (idx: number) => void;
  onHoverMolecule?: (idx: number | null) => void;
  pinned?: Set<number>;
  onTogglePin?: (idx: number) => void;
  tradeoff?: { a: string; b: string; r: number } | null;
  uncertainty?: UncertaintyAnalysis | null;
  uncertaintyEnabled?: boolean;
  onToggleUncertainty?: () => void;
  uncertaintyScale?: number;
  onChangeUncertaintyScale?: (scale: number) => void;
}

export default function ParetoDecisionPanel({
  molecules, customPropNames, objectives, setObjectives, constraints, setConstraints,
  frontDepth, setFrontDepth, excludedBy, excludedCount,
  selectedMolIdx, onSelectMolecule, onHoverMolecule, pinned, onTogglePin, tradeoff,
  uncertainty, uncertaintyEnabled = false, onToggleUncertainty, uncertaintyScale = 1, onChangeUncertaintyScale,
}: Props) {
  const [drawer, setDrawer] = useState<DrawerMode>('closed');
  const [pendingOp, setPendingOp] = useState<Record<string, '<=' | '>='>>({});

  const available = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const k of [...BUILTIN, ...customPropNames]) {
      if (!seen.has(k)) { seen.add(k); out.push(k); }
    }
    return out;
  }, [customPropNames]);

  const statRangeMap = useMemo(() => {
    const map = new Map<string, { lo: number; hi: number }>();
    for (const key of available) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const m of molecules) {
        const v = molValue(m, key);
        if (v === undefined) continue;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (lo <= hi) map.set(key, { lo, hi });
    }
    return map;
  }, [molecules, available]);

  const deepest = useMemo(() => maxFrontRank(molecules), [molecules]);
  const compromise = useMemo(
    () => rankByUtopiaDistance(molecules, objectives, { maxFront: frontDepth }).slice(0, 6),
    [molecules, objectives, frontDepth],
  );

  const frontCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const m of molecules) {
      if (m.paretoRank == null) continue;
      counts.set(m.paretoRank, (counts.get(m.paretoRank) ?? 0) + 1);
    }
    return counts;
  }, [molecules]);

  const front1Count = frontCounts.get(1) ?? 0;
  const cutoffCount = Object.keys(constraints).length;
  const allExcluded = excludedCount > 0 && excludedCount >= molecules.length;
  const top = compromise[0] ?? null;
  const topMol = top ? molecules[top.index] : null;
  const pinCount = pinned?.size ?? 0;
  const pinsFull = pinCount >= MAX_PINS;

  const toggleDrawer = (target: 'rankings' | 'model') =>
    setDrawer((prev) => (prev === target ? 'closed' : target));

  const setDirection = (key: string, direction: 'min' | 'max') =>
    setObjectives(objectives.map((o) => (o.key === key ? { ...o, direction } : o)));

  const toggleObjective = (key: string) => {
    const active = objectives.some((o) => o.key === key);
    if (active) {
      if (objectives.length <= 1) return;
      setObjectives(objectives.filter((o) => o.key !== key));
      return;
    }
    setObjectives([...objectives, { key, direction: MAX_BY_DEFAULT.has(key) ? 'max' : 'min' }]);
  };

  const getOp = (key: string): '<=' | '>=' =>
    constraints[key]?.op ?? pendingOp[key] ?? (MAX_BY_DEFAULT.has(key) ? '>=' : '<=');

  const setCutoff = (key: string, raw: string, op: '<=' | '>=') => {
    const next = { ...constraints };
    const value = parseFloat(raw);
    if (raw.trim() === '' || !Number.isFinite(value)) delete next[key];
    else next[key] = { op, value };
    setConstraints(next);
  };

  const clearCutoffs = () => setConstraints({});

  const activeRows = available.filter((k) => objectives.some((o) => o.key === k) || constraints[k] != null);
  const inactiveRows = available.filter((k) => !objectives.some((o) => o.key === k) && constraints[k] == null);

  const depthBtn = (active: boolean) =>
    `h-6 px-2 rounded text-[11px] font-medium transition-colors disabled:opacity-30 whitespace-nowrap ${
      active
        ? 'bg-[var(--surface2)] text-[var(--text-heading)] shadow-sm'
        : 'text-[var(--text2)] hover:text-[var(--text)]'
    }`;

  const renderObjectiveRow = (key: string) => {
    const obj = objectives.find((o) => o.key === key);
    const isLastObj = !!obj && objectives.length <= 1;
    const c = constraints[key];
    const op = getOp(key);
    const range = statRangeMap.get(key) ?? null;
    const removed = excludedBy[key] ?? 0;

    return (
      <tr key={key} className="border-b border-[var(--border-5)] last:border-b-0">
        <td className="py-1.5 pr-3">
          <label
            className={`inline-flex items-center gap-2 ${isLastObj ? 'cursor-not-allowed' : 'cursor-pointer'}`}
            title={isLastObj ? 'At least one objective is required' : undefined}
          >
            <input
              type="checkbox"
              checked={!!obj}
              disabled={isLastObj}
              onChange={() => toggleObjective(key)}
              className="disabled:opacity-50"
            />
            <span className={obj ? 'text-[var(--text-heading)] font-medium' : 'text-[var(--text2)]'}>
              {labelFor(key)}
            </span>
          </label>
        </td>
        <td className="py-1.5 pr-3">
          {obj ? (
            <div className="inline-flex items-center h-7 p-0.5 bg-[var(--bg)] border border-[var(--border-10)] rounded-md">
              {(['min', 'max'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDirection(key, d)}
                  aria-pressed={obj.direction === d}
                  className={`h-6 px-2 rounded text-[10px] font-medium transition-colors ${
                    obj.direction === d
                      ? 'bg-[var(--surface2)] text-[var(--accent-fg)]'
                      : 'text-[var(--text2)] hover:text-[var(--text)]'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          ) : (
            <span className="text-[var(--text2)]/40">-</span>
          )}
        </td>
        <td className="py-1.5 pr-3">
          <div className="flex items-center gap-1">
            <select
              value={op}
              onChange={(e) => {
                const nextOp = e.target.value as '<=' | '>=';
                setPendingOp((prev) => ({ ...prev, [key]: nextOp }));
                if (c) setConstraints({ ...constraints, [key]: { ...c, op: nextOp } });
              }}
              aria-label={`Cutoff direction for ${labelFor(key)}`}
              className="h-7 bg-[var(--bg)] border border-[var(--border-10)] rounded-md px-1 font-mono text-[11px] text-[var(--text)]"
            >
              <option value="<=">≤</option>
              <option value=">=">≥</option>
            </select>
            <input
              type="number"
              step="any"
              value={c ? String(c.value) : ''}
              onChange={(e) => setCutoff(key, e.target.value, op)}
              placeholder="none"
              aria-label={`Hard cutoff for ${labelFor(key)}`}
              className="h-7 w-[84px] bg-[var(--bg)] border border-[var(--border-10)] rounded-md px-2 font-mono text-[11px] text-[var(--text)] placeholder-[var(--text2)]/60 outline-none focus:border-[var(--accent2)]"
            />
            {removed > 0 && (
              <span
                className="font-mono text-[10px] text-[var(--status-warn)] px-1"
                title={`${removed} molecules fail this cutoff`}
              >
                -{removed}
              </span>
            )}
          </div>
        </td>
        <td className="py-1.5 text-right font-mono text-[11px] text-[var(--text2)] whitespace-nowrap">
          {range ? `${fmt(range.lo, key)} to ${fmt(range.hi, key)}` : '-'}
        </td>
      </tr>
    );
  };

  return (
    <section className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg">
      {/* Compact single-row command bar (~44px tall) */}
      <div className="min-h-[44px] px-3 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {top && topMol && (
            <div className="inline-flex items-center gap-0.5 min-w-0">
              <button
                type="button"
                onClick={() => onSelectMolecule?.(top.index)}
                className={`inline-flex items-center gap-1.5 h-7 px-2 -ml-1 rounded-md text-[12px] transition-colors min-w-0 whitespace-nowrap ${
                  selectedMolIdx === top.index
                    ? 'bg-[var(--surface2)] text-[var(--text-heading)]'
                    : 'text-[var(--text)] hover:bg-[var(--surface2)]/70'
                }`}
                title={`Select top compromise (${topMol.name.replace(/_/g, ' ')}, distance ${top.distance.toFixed(3)})`}
              >
                <span className="text-[10.5px] font-medium text-[var(--accent-fg)] shrink-0">Top pick</span>
                <span className="font-semibold text-[var(--text-heading)] truncate max-w-[16ch]">{topMol.name.replace(/_/g, ' ')}</span>
              </button>
              {onTogglePin && (
                <button
                  type="button"
                  onClick={() => onTogglePin(top.index)}
                  disabled={!pinned?.has(top.index) && pinsFull}
                  aria-pressed={pinned?.has(top.index) ?? false}
                  aria-label={`Pin ${topMol.name.replace(/_/g, ' ')}`}
                  title={pinned?.has(top.index) ? 'Unpin' : pinsFull ? `Max ${MAX_PINS} pinned candidates` : 'Pin for comparison'}
                  className={`w-7 h-7 inline-flex items-center justify-center rounded-md transition-colors disabled:opacity-30 disabled:cursor-not-allowed shrink-0 ${
                    pinned?.has(top.index)
                      ? 'text-[var(--accent-fg)] bg-[var(--accent)]/15'
                      : 'text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)]'
                  }`}
                >
                  <Pin size={12} className={pinned?.has(top.index) ? 'fill-current' : ''} />
                </button>
              )}
            </div>
          )}

          {top && topMol && <span className="hidden sm:block h-3.5 w-px bg-[var(--border-10)]" />}

          <span
            className="text-[11.5px] text-[var(--text2)] whitespace-nowrap"
            title={`${front1Count} of ${molecules.length} optimal across ${objectives.length} objectives`}
          >
            {front1Count} of {molecules.length} optimal
          </span>

          {cutoffCount > 0 && (
            <span className="inline-flex items-center h-5 px-1.5 rounded text-[10px] font-medium bg-[var(--status-warn-bg)] text-[var(--status-warn)] whitespace-nowrap">
              {cutoffCount} cutoff{cutoffCount === 1 ? '' : 's'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
          <button
            type="button"
            onClick={() => toggleDrawer('model')}
            aria-expanded={drawer === 'model'}
            title="Edit Pareto objectives and hard cutoffs"
            className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11.5px] font-medium border transition-colors whitespace-nowrap ${
              drawer === 'model'
                ? 'bg-[var(--surface2)] border-[var(--border-20)] text-[var(--text-heading)]'
                : 'border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text-heading)] hover:border-[var(--border-20)] hover:bg-[var(--surface2)]/70'
            }`}
          >
            <SlidersHorizontal size={12} />
            <span>Rules</span>
            <ChevronDown size={11} className={`transition-transform duration-150 ${drawer === 'model' ? 'rotate-180' : ''}`} />
          </button>

          {top && (
            <button
              type="button"
              onClick={() => toggleDrawer('rankings')}
              aria-expanded={drawer === 'rankings'}
              className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11.5px] font-medium border transition-colors whitespace-nowrap ${
                drawer === 'rankings'
                  ? 'bg-[var(--surface2)] border-[var(--border-20)] text-[var(--text-heading)]'
                  : 'border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text-heading)] hover:border-[var(--border-20)] hover:bg-[var(--surface2)]/70'
              }`}
            >
              <span>Rankings</span>
              <span className="font-mono text-[10.5px] opacity-75">({compromise.length})</span>
              <ChevronDown size={11} className={`transition-transform duration-150 ${drawer === 'rankings' ? 'rotate-180' : ''}`} />
            </button>
          )}

          {onToggleUncertainty && (
            <button
              type="button"
              onClick={onToggleUncertainty}
              aria-pressed={uncertaintyEnabled}
              aria-label="Uncertainty-aware Pareto front"
              title="Run Monte Carlo Pareto dominance using explicit _std columns, assay noise, and calibrated ADMET spread"
              className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap border ${
                uncertaintyEnabled
                  ? 'bg-[var(--yellow)]/15 border-[var(--yellow)]/45 text-[var(--yellow)]'
                  : 'border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text-heading)] hover:border-[var(--border-20)]'
              }`}
            >
              <span className="font-mono">±σ</span>
              <span>Noise</span>
            </button>
          )}

          <div className="inline-flex items-center gap-1.5 sm:pl-1">
            <span className="hidden sm:inline text-[11px] text-[var(--text2)]">Fronts</span>
            <div
              className="inline-flex items-center h-7 p-0.5 bg-[var(--bg)] border border-[var(--border-10)] rounded-md"
              role="group"
              aria-label="Visible Pareto fronts"
            >
              {[1, 2, 3].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setFrontDepth(d)}
                  disabled={d > deepest}
                  aria-pressed={frontDepth === d}
                  className={depthBtn(frontDepth === d)}
                  title={`Show fronts 1 to ${d}`}
                >
                  {d === 1 ? '1' : `1–${d}`}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setFrontDepth(Infinity)}
                aria-pressed={!Number.isFinite(frontDepth)}
                className={depthBtn(!Number.isFinite(frontDepth))}
              >
                All
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Exclusion callout */}
      {uncertaintyEnabled && uncertainty && (
        <div className="mx-3 mb-2 px-2.5 py-1.5 rounded-md border border-[var(--border-5)] bg-[var(--bg)] flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2 font-mono">
            <span className="text-[var(--status-pass)]">{uncertainty.robustCount} robust</span>
            <span className="text-[var(--text2)]">·</span>
            <span className="text-[var(--status-warn)]">{uncertainty.sensitiveCount} sensitive</span>
            {uncertainty.contenderCount > 0 && (
              <>
                <span className="text-[var(--text2)]">·</span>
                <span className="text-[var(--selection)]">{uncertainty.contenderCount} contender{uncertainty.contenderCount === 1 ? '' : 's'}</span>
              </>
            )}
            <span className="hidden sm:inline text-[var(--text2)] font-sans">
              ({uncertainty.draws > 0 ? `${uncertainty.draws} draws` : 'exact RDKit'})
            </span>
          </div>
          {onChangeUncertaintyScale && (
            <div className="inline-flex items-center gap-0.5 bg-[var(--surface)] border border-[var(--border-5)] rounded p-0.5">
              {[0.5, 1, 1.5, 2].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => onChangeUncertaintyScale(s)}
                  className={`px-1.5 py-0.5 rounded font-mono text-[10px] transition-colors ${
                    uncertaintyScale === s
                      ? 'bg-[var(--surface2)] text-[var(--text-heading)]'
                      : 'text-[var(--text2)] hover:text-[var(--text)]'
                  }`}
                >
                  {s}×
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {excludedCount > 0 && (
        <div
          className={`mx-3 mb-2 px-2.5 py-1.5 rounded-md border flex flex-wrap items-center justify-between gap-2 text-[11px] ${
            allExcluded
              ? 'bg-[var(--status-warn-bg)] border-[var(--status-warn)]/30 text-[var(--status-warn)]'
              : 'bg-[var(--bg)] border-[var(--border-5)] text-[var(--accent-fg)]'
          }`}
        >
          <span>
            {allExcluded
              ? 'All molecules excluded by hard cutoffs.'
              : `${excludedCount} molecule${excludedCount === 1 ? '' : 's'} excluded by cutoffs (${Object.entries(excludedBy).filter(([, n]) => n > 0).map(([k, n]) => `${labelFor(k)} ${n}`).join(', ')}).`}
          </span>
          <button
            type="button"
            onClick={clearCutoffs}
            className="inline-flex items-center gap-1 font-medium hover:underline whitespace-nowrap"
          >
            <RotateCcw size={11} />
            Clear cutoffs
          </button>
        </div>
      )}

      {/* Collapsible 2-tab drawer */}
      {drawer !== 'closed' && (
        <div className="border-t border-[var(--border-5)] px-3 pt-2.5 pb-3 animate-fade-in">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="inline-flex items-center p-0.5 rounded-md bg-[var(--bg)] border border-[var(--border-5)]">
              <button
                type="button"
                onClick={() => setDrawer('rankings')}
                className={`h-6 px-2.5 rounded text-[11px] font-medium transition-colors ${
                  drawer === 'rankings'
                    ? 'bg-[var(--surface2)] text-[var(--text-heading)]'
                    : 'text-[var(--text2)] hover:text-[var(--text)]'
                }`}
              >
                Rankings
              </button>
              <button
                type="button"
                onClick={() => setDrawer('model')}
                className={`h-6 px-2.5 rounded text-[11px] font-medium transition-colors ${
                  drawer === 'model'
                    ? 'bg-[var(--surface2)] text-[var(--text-heading)]'
                    : 'text-[var(--text2)] hover:text-[var(--text)]'
                }`}
              >
                Objectives
              </button>
            </div>
            {cutoffCount > 0 && (
              <button
                type="button"
                onClick={clearCutoffs}
                className="inline-flex items-center gap-1 h-6 px-2 rounded text-[11px] text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors"
              >
                <RotateCcw size={11} />
                Clear cutoffs
              </button>
            )}
          </div>

          {drawer === 'rankings' && (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text2)] mb-2">
                <span>
                  Ranked by proximity to ideal across {objectives.length} objective{objectives.length === 1 ? '' : 's'}
                </span>
                {tradeoff && (
                  <span>
                    Sharpest trade-off:{' '}
                    <span className="text-[var(--text)]">{labelFor(tradeoff.a)}</span> vs{' '}
                    <span className="text-[var(--text)]">{labelFor(tradeoff.b)}</span>{' '}
                    <span className="font-mono text-[var(--text2)]">(r = {tradeoff.r.toFixed(2)})</span>
                  </span>
                )}
              </div>
              {compromise.length === 0 ? (
                <p className="text-[12px] text-[var(--text2)] py-3">
                  No admissible molecules remain. Clear or relax cutoffs to restore rankings.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[500px] text-[12px] border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border-10)] text-[var(--text2)]">
                        <th className="text-left font-medium py-1.5 pr-3">Molecule</th>
                        <th className="text-left font-medium py-1.5 pr-3 w-[72px]">Front</th>
                        {uncertaintyEnabled && uncertainty && (
                          <th className="text-right font-medium py-1.5 pr-3 w-[82px]">P(F1)</th>
                        )}
                        <th
                          className="text-left font-medium py-1.5 pr-3 w-[190px]"
                          title="Normalized Euclidean distance d to the ideal corner (lower is better; longer bar = closer to ideal)"
                        >
                          Proximity (d ↓)
                        </th>
                        <th className="text-right font-medium py-1.5 w-[180px]">Bottleneck</th>
                      </tr>
                    </thead>
                    <tbody>
                      {compromise.map((row, i) => {
                        const m = molecules[row.index];
                        if (!m) return null;
                        let worstIdx = -1;
                        let worst = -1;
                        let usable = 0;
                        row.costs.forEach((c, oi) => {
                          if (c == null) return;
                          usable++;
                          if (c > worst) { worst = c; worstIdx = oi; }
                        });
                        const maxTheoretical = Math.sqrt(Math.max(1, usable));
                        const closeness = Math.max(0.06, Math.min(1, 1 - row.distance / maxTheoretical));
                        const worstKey = worstIdx >= 0 ? objectives[worstIdx].key : null;
                        const worstVal = worstKey ? molValue(m, worstKey) : undefined;
                        const isSelected = selectedMolIdx === row.index;
                        const isPinned = pinned?.has(row.index) ?? false;

                        return (
                          <tr
                            key={row.index}
                            onClick={() => onSelectMolecule?.(row.index)}
                            onMouseEnter={() => onHoverMolecule?.(row.index)}
                            onMouseLeave={() => onHoverMolecule?.(null)}
                            className={`border-b border-[var(--border-5)] last:border-b-0 cursor-pointer transition-colors ${
                              isSelected ? 'bg-[var(--surface2)]/80' : 'hover:bg-[var(--surface2)]/50'
                            }`}
                          >
                            <td className="py-1.5 pr-3">
                              <div className="flex items-center gap-2">
                                {onTogglePin && (
                                  <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); onTogglePin(row.index); }}
                                    disabled={!isPinned && pinsFull}
                                    aria-pressed={isPinned}
                                    aria-label={`Pin ${m.name.replace(/_/g, ' ')} for comparison`}
                                    title={isPinned ? 'Unpin' : pinsFull ? `Max ${MAX_PINS} pinned candidates` : 'Pin for comparison'}
                                    className={`w-6 h-6 shrink-0 inline-flex items-center justify-center rounded transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
                                      isPinned
                                        ? 'text-[var(--accent-fg)] bg-[var(--accent)]/15'
                                        : 'text-[var(--text2)]/60 hover:text-[var(--text-heading)] hover:bg-[var(--surface2)]'
                                    }`}
                                  >
                                    <Pin size={12} className={isPinned ? 'fill-current' : ''} />
                                  </button>
                                )}
                                <span
                                  className="text-[var(--text-heading)] font-medium truncate max-w-[24ch]"
                                  title={m.name.replace(/_/g, ' ')}
                                >
                                  {i === 0 && (
                                    <span className="font-mono text-[10px] text-[var(--accent-fg)] mr-1.5 uppercase tracking-wide">
                                      best
                                    </span>
                                  )}
                                  {m.name.replace(/_/g, ' ')}
                                </span>
                              </div>
                            </td>
                            <td className="py-1.5 pr-3 font-mono text-[11px] text-[var(--text2)]">
                              <span className="inline-flex items-center px-1.5 h-5 rounded bg-[var(--bg)] border border-[var(--border-5)] text-[var(--text)]">
                                F{row.front}
                              </span>
                              {frontDepth > 1 && (
                                <span className="text-[var(--text2)]/60 ml-1">/{frontCounts.get(row.front ?? 1) ?? 0}</span>
                              )}
                            </td>
                            {uncertaintyEnabled && uncertainty && (() => {
                              const u = uncertainty.byIndex.get(row.index);
                              if (!u) return <td className="py-1.5 pr-3 text-right font-mono text-[11px] text-[var(--text2)]">-</td>;
                              const color = u.tier === 'robust'
                                ? 'text-[var(--status-pass)]'
                                : u.tier === 'sensitive'
                                  ? 'text-[var(--status-warn)]'
                                  : u.tier === 'contender'
                                    ? 'text-[var(--selection)]'
                                    : 'text-[var(--text2)]';
                              return (
                                <td className={`py-1.5 pr-3 text-right font-mono text-[11px] whitespace-nowrap ${color}`}>
                                  {u.pFront1}%
                                </td>
                              );
                            })()}
                            <td className="py-1.5 pr-3">
                              <div className="flex items-center gap-2.5">
                                <span className="flex-1 h-[5px] bg-[var(--bg)] rounded-full overflow-hidden border border-[var(--border-5)]">
                                  <span
                                    className="block h-full bg-[var(--accent2)] rounded-full transition-all duration-200"
                                    style={{ width: `${closeness * 100}%` }}
                                  />
                                </span>
                                <span className="font-mono text-[11px] text-[var(--text)] w-[40px] text-right shrink-0">
                                  {row.distance.toFixed(3)}
                                </span>
                              </div>
                            </td>
                            <td
                              className="py-1.5 text-right whitespace-nowrap"
                              title={worstKey ? `Bottleneck objective: ${(worst * 100).toFixed(0)}% of set range from ideal` : undefined}
                            >
                              {worstKey ? (
                                <span className="inline-grid grid-cols-[auto_44px_34px] items-center gap-1.5 text-[11px] tabular-nums">
                                  <span className="text-[var(--text2)] text-right truncate max-w-[88px]">{labelFor(worstKey)}</span>
                                  <span className="font-mono text-[var(--text)] text-right">
                                    {worstVal !== undefined ? fmt(worstVal, worstKey) : '-'}
                                  </span>
                                  <span className="font-mono text-[10px] text-[var(--text2)]/70 text-right">{(worst * 100).toFixed(0)}%</span>
                                </span>
                              ) : (
                                <span className="text-[var(--text2)]/50">-</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {drawer === 'model' && (
            <div className="overflow-x-auto max-w-[680px]">
              <table className="w-full text-[12px] border-collapse min-w-[460px]">
                <thead>
                  <tr className="border-b border-[var(--border-10)] text-[var(--text2)]">
                    <th className="text-left font-medium py-1.5 pr-3">Objective</th>
                    <th className="text-left font-medium py-1.5 pr-3 w-[100px]">Direction</th>
                    <th className="text-left font-medium py-1.5 pr-3 w-[180px]">Hard cutoff</th>
                    <th className="text-right font-medium py-1.5 w-[120px]">Range in set</th>
                  </tr>
                </thead>
                <tbody>
                  {activeRows.map(renderObjectiveRow)}
                  {inactiveRows.length > 0 && (
                    <tr>
                      <td colSpan={4} className="pt-3 pb-1 text-[10px] font-medium uppercase tracking-wider text-[var(--text2)]/70">
                        Available properties
                      </td>
                    </tr>
                  )}
                  {inactiveRows.map(renderObjectiveRow)}
                </tbody>
              </table>
              <p className="mt-2.5 text-[11px] text-[var(--text2)]">
                Cutoffs remove compounds from every front before Pareto ranking.
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

const INT_KEYS = new Set(['HBD', 'HBA', 'RotBonds', 'Vendors', 'ZincCatalogs', 'Rings', 'AromaticRings']);

function fmt(v: number, key?: string): string {
  if (key && INT_KEYS.has(key) && Math.abs(v - Math.round(v)) < 1e-6) return Math.round(v).toString();
  if (Math.abs(v) >= 1000) return v.toFixed(0);
  if (Math.abs(v) >= 10) return v.toFixed(1);
  return v.toFixed(2);
}
