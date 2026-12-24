import { useMemo, useState } from 'react';
import type { Molecule, ParetoObjective } from '../utils/types';
import type { Constraints } from '../utils/decisionModel';
import { maxFrontRank, molValue } from '../utils/decisionModel';
import { rankByUtopiaDistance } from '../utils/paretoKnee';

/* ─── Decision tools for the Pareto front ─────────────────────────────────────
   Three controls, in the order a chemist uses them: what counts as better,
   what is admissible at all, and how far past the front to look. The best
   compromise table turns the answer into a shortlist. */

const LABELS: Record<string, string> = {
  SC: 'Synth. estimate', SA_Score: 'SA score', RAScore: 'RAScore', SCScore: 'SCScore',
  Vendors: 'Vendors', ZincCatalogs: 'ZINC catalogs', Price: 'Price ($/g)',
  MW: 'MW', LogP: 'LogP', TPSA: 'TPSA', HBD: 'HBD', HBA: 'HBA',
  RotBonds: 'RotB', FrCSP3: 'Fsp³', QED: 'QED',
};
export const labelFor = (k: string) => LABELS[k] ?? k;

const BUILTIN = ['MW', 'LogP', 'TPSA', 'HBD', 'HBA', 'RotBonds', 'FrCSP3', 'QED', 'SC'];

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
  pinned?: Set<number>;
  onTogglePin?: (idx: number) => void;
}

export default function ParetoDecisionPanel({
  molecules, customPropNames, objectives, setObjectives, constraints, setConstraints,
  frontDepth, setFrontDepth, excludedBy, excludedCount,
  selectedMolIdx, onSelectMolecule, pinned, onTogglePin,
}: Props) {
  const [open, setOpen] = useState(false);

  const available = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const k of [...BUILTIN, ...customPropNames]) {
      if (!seen.has(k)) { seen.add(k); out.push(k); }
    }
    return out;
  }, [customPropNames]);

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

  const setDirection = (key: string, direction: 'min' | 'max') =>
    setObjectives(objectives.map(o => (o.key === key ? { ...o, direction } : o)));

  const toggleObjective = (key: string) => {
    const active = objectives.some(o => o.key === key);
    if (active) setObjectives(objectives.filter(o => o.key !== key));
    else setObjectives([...objectives, { key, direction: key === 'QED' ? 'max' : 'min' }]);
  };

  const setCutoff = (key: string, raw: string, op: '<=' | '>=') => {
    const next = { ...constraints };
    const value = parseFloat(raw);
    if (raw.trim() === '' || !Number.isFinite(value)) delete next[key];
    else next[key] = { op, value };
    setConstraints(next);
  };

  const statRange = (key: string) => {
    let lo = Infinity, hi = -Infinity;
    for (const m of molecules) {
      const v = molValue(m, key);
      if (v === undefined) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return lo <= hi ? { lo, hi } : null;
  };

  return (
    <section className="border-t border-[var(--ink)]">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-1">
        <button
          onClick={() => setOpen(v => !v)}
          aria-expanded={open}
          className="ctl-sm gap-2 text-[13px] text-[var(--text-heading)]"
        >
          <span className="font-mono text-[10px] text-[var(--text2)]">{open ? '−' : '+'}</span>
          Decision model
          <span className="text-[var(--text2)]">
            {objectives.length} objective{objectives.length === 1 ? '' : 's'}
            {Object.keys(constraints).length > 0 && `, ${Object.keys(constraints).length} cutoff${Object.keys(constraints).length === 1 ? '' : 's'}`}
          </span>
        </button>

        <div className="flex items-center gap-1 text-[13px]">
          <span className="text-[var(--text2)] mr-1">Fronts</span>
          {[1, 2, 3].map(d => (
            <button
              key={d}
              onClick={() => setFrontDepth(d)}
              disabled={d > deepest}
              aria-pressed={frontDepth === d}
              className={`ctl-sm px-2 border transition-colors disabled:opacity-30 ${
                frontDepth === d
                  ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--bg)]'
                  : 'border-[var(--border-10)] text-[var(--text2)] hover:border-[var(--ink)] hover:text-[var(--text-heading)]'
              }`}
              title={`Show fronts 1 to ${d}`}
            >
              {d === 1 ? '1' : `1–${d}`}
            </button>
          ))}
          <button
            onClick={() => setFrontDepth(Infinity)}
            aria-pressed={!Number.isFinite(frontDepth)}
            className={`ctl-sm px-2 border transition-colors ${
              !Number.isFinite(frontDepth)
                ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--bg)]'
                : 'border-[var(--border-10)] text-[var(--text2)] hover:border-[var(--ink)] hover:text-[var(--text-heading)]'
            }`}
          >
            All
          </button>
        </div>
      </div>

      {excludedCount > 0 && (
        <p className="pb-2 text-[13px] text-[var(--accent-text)]">
          {excludedCount} molecule{excludedCount === 1 ? '' : 's'} excluded by hard cutoffs
          {' ('}
          {Object.entries(excludedBy).filter(([, n]) => n > 0).map(([k, n]) => `${labelFor(k)} ${n}`).join(', ')}
          {')'}. They stay in the set but are left off every front.
        </p>
      )}

      {open && (
        <div className="pb-4">
          <table className="w-full text-[13px] border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-10)] text-[var(--text2)]">
                <th className="text-left font-normal py-1.5 pr-3">Objective</th>
                <th className="text-left font-normal py-1.5 pr-3 w-[100px]">Direction</th>
                <th className="text-left font-normal py-1.5 pr-3 w-[180px]">Hard cutoff</th>
                <th className="text-right font-normal py-1.5 w-[110px]">Range in set</th>
              </tr>
            </thead>
            <tbody>
              {available.map(key => {
                const obj = objectives.find(o => o.key === key);
                const c = constraints[key];
                const range = statRange(key);
                const removed = excludedBy[key] ?? 0;
                return (
                  <tr key={key} className="border-b border-[var(--border-5)]">
                    <td className="py-1 pr-3">
                      <label className="ctl-sm gap-2 cursor-pointer justify-start">
                        <input
                          type="checkbox"
                          checked={!!obj}
                          onChange={() => toggleObjective(key)}
                          className="w-4 h-4 accent-[var(--accent)]"
                        />
                        <span className={obj ? 'text-[var(--text-heading)]' : 'text-[var(--text2)]'}>{labelFor(key)}</span>
                      </label>
                    </td>
                    <td className="py-1 pr-3">
                      {obj ? (
                        <div className="inline-flex border border-[var(--border-10)]">
                          {(['min', 'max'] as const).map(d => (
                            <button
                              key={d}
                              onClick={() => setDirection(key, d)}
                              aria-pressed={obj.direction === d}
                              className={`ctl-sm px-2 text-[13px] ${
                                obj.direction === d
                                  ? 'bg-[var(--ink)] text-[var(--bg)]'
                                  : 'text-[var(--text2)] hover:text-[var(--text-heading)]'
                              }`}
                            >
                              {d}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[var(--text-dim)]">–</span>
                      )}
                    </td>
                    <td className="py-1 pr-3">
                      <div className="flex items-center gap-1">
                        <select
                          value={c?.op ?? '<='}
                          onChange={(e) => {
                            const op = e.target.value as '<=' | '>=';
                            if (c) setConstraints({ ...constraints, [key]: { ...c, op } });
                          }}
                          aria-label={`Cutoff direction for ${labelFor(key)}`}
                          className="ctl-sm bg-transparent border border-[var(--border-10)] px-1 font-mono text-[13px] text-[var(--text)]"
                        >
                          <option value="<=">≤</option>
                          <option value=">=">≥</option>
                        </select>
                        <input
                          type="number"
                          step="any"
                          value={c ? String(c.value) : ''}
                          onChange={(e) => setCutoff(key, e.target.value, c?.op ?? '<=')}
                          placeholder="none"
                          aria-label={`Hard cutoff for ${labelFor(key)}`}
                          className="ctl-sm w-[88px] bg-transparent border border-[var(--border-10)] px-2 font-mono text-[13px] text-[var(--text)] placeholder-[var(--text-dim)]"
                        />
                        {removed > 0 && (
                          <span className="font-mono text-[10px] text-[var(--accent-text)]" title={`${removed} molecules fail this cutoff`}>
                            −{removed}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-1 text-right font-mono text-[13px] text-[var(--text2)]">
                      {range ? `${fmt(range.lo)} to ${fmt(range.hi)}` : '–'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <p className="mt-3 text-[13px] text-[var(--text2)] max-w-[70ch]">
            A cutoff is not traded against anything: molecules outside it leave the dominance
            relation entirely, so every compound left on the front is already admissible.
            Fronts are peeled in order, so front 2 is what remains once front 1 is removed.
          </p>
        </div>
      )}

      {/* Best compromise: the front turned into a shortlist. */}
      {compromise.length > 0 && (
        <div className="border-t border-[var(--border-10)] py-3">
          <div className="flex items-baseline justify-between gap-4">
            <h3 className="text-[13px] text-[var(--text-heading)]">Best compromise</h3>
            <span className="text-[13px] text-[var(--text2)]">
              Ranked by distance to the ideal across {objectives.length} objective{objectives.length === 1 ? '' : 's'}
            </span>
          </div>
          <table className="w-full mt-2 text-[13px] border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-10)] text-[var(--text2)]">
                <th className="text-left font-normal py-1 pr-3">Molecule</th>
                <th className="text-left font-normal py-1 pr-3 w-[70px]">Front</th>
                <th className="text-left font-normal py-1 pr-3 w-[80px] sm:w-[180px]">Distance to ideal</th>
                <th className="text-right font-normal py-1 w-[160px]">Worst objective</th>
              </tr>
            </thead>
            <tbody>
              {compromise.map((row, i) => {
                const m = molecules[row.index];
                if (!m) return null;
                let worstIdx = -1;
                let worst = -1;
                row.costs.forEach((c, oi) => { if (c != null && c > worst) { worst = c; worstIdx = oi; } });
                const isSelected = selectedMolIdx === row.index;
                return (
                  <tr
                    key={row.index}
                    className={`border-b border-[var(--border-5)] ${isSelected ? 'bg-[var(--surface2)]' : ''}`}
                  >
                    <td className="py-1 pr-3">
                      <div className="flex items-center gap-2">
                        {onTogglePin && (
                          <button
                            onClick={() => onTogglePin(row.index)}
                            aria-pressed={pinned?.has(row.index) ?? false}
                            aria-label={`Pin ${m.name.replace(/_/g, ' ')} for side-by-side comparison`}
                            title={pinned?.has(row.index) ? 'Unpin' : 'Pin for side-by-side comparison'}
                            className={`ctl-sm w-7 font-mono text-[13px] ${
                              pinned?.has(row.index) ? 'text-[var(--accent-text)]' : 'text-[var(--text-dim)] hover:text-[var(--text-heading)]'
                            }`}
                          >
                            {pinned?.has(row.index) ? '■' : '□'}
                          </button>
                        )}
                        <button
                          onClick={() => onSelectMolecule?.(row.index)}
                          className="ctl-sm justify-start text-left text-[var(--text-heading)] hover:text-[var(--accent-text)] truncate max-w-[26ch]"
                        >
                          {i === 0 && <span className="font-mono text-[10px] text-[var(--accent-text)] mr-2">best</span>}
                          {m.name.replace(/_/g, ' ')}
                        </button>
                      </div>
                    </td>
                    <td className="py-1 pr-3 font-mono text-[var(--text2)]">
                      {row.front}
                      <span className="text-[var(--text-dim)]"> /{frontCounts.get(row.front ?? 1) ?? 0}</span>
                    </td>
                    <td className="py-1 pr-3">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[var(--text)] w-[44px]">{row.distance.toFixed(3)}</span>
                        <span className="hidden sm:block flex-1 h-[6px] bg-[var(--surface2)] border border-[var(--border-5)]">
                          <span
                            className="block h-full bg-[var(--ink)]"
                            style={{ width: `${Math.min(100, (row.distance / Math.max(1e-9, compromise[compromise.length - 1].distance)) * 100)}%` }}
                          />
                        </span>
                      </div>
                    </td>
                    <td className="py-1 text-right text-[var(--text2)]">
                      {worstIdx >= 0 ? `${labelFor(objectives[worstIdx].key)} ${(worst * 100).toFixed(0)}%` : '–'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function fmt(v: number): string {
  if (Math.abs(v) >= 1000) return v.toFixed(0);
  if (Math.abs(v) >= 10) return v.toFixed(1);
  return v.toFixed(2);
}
