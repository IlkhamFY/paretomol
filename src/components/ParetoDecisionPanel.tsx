import { useMemo, useState } from 'react';
import type { Molecule, ParetoObjective } from '../utils/types';
import type { Constraints } from '../utils/decisionModel';
import { maxFrontRank, molValue } from '../utils/decisionModel';
import { rankByUtopiaDistance } from '../utils/paretoKnee';

/* Decision tools for the Pareto front.
   Three controls, in the order a chemist uses them: what counts as better,
   what is admissible at all, and how far past the front to look. */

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

  const depthBtn = (active: boolean) =>
    `px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-30 ${
      active
        ? 'bg-[var(--accent)]/15 text-[var(--accent)]'
        : 'text-[var(--text2)] hover:text-[var(--text)]'
    }`;

  return (
    <section className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <button
          onClick={() => setOpen(v => !v)}
          aria-expanded={open}
          className="flex items-center gap-2 text-[13px] text-[var(--text-heading)] hover:text-[var(--accent)] transition-colors"
        >
          <span className="font-mono text-[11px] text-[var(--text2)] w-3">{open ? '−' : '+'}</span>
          Decision model
          <span className="text-[12px] text-[var(--text2)] font-normal">
            {objectives.length} objective{objectives.length === 1 ? '' : 's'}
            {Object.keys(constraints).length > 0 && `, ${Object.keys(constraints).length} cutoff${Object.keys(constraints).length === 1 ? '' : 's'}`}
          </span>
        </button>

        <div className="flex items-center gap-1 text-[12px]">
          <span className="text-[var(--text2)] mr-1">Fronts</span>
          <div className="flex items-center bg-[var(--surface2)] border border-[var(--border-5)] rounded-md overflow-hidden">
            {[1, 2, 3].map(d => (
              <button
                key={d}
                onClick={() => setFrontDepth(d)}
                disabled={d > deepest}
                aria-pressed={frontDepth === d}
                className={depthBtn(frontDepth === d)}
                title={`Show fronts 1 to ${d}`}
              >
                {d === 1 ? 'Rank 1' : `1–${d}`}
              </button>
            ))}
            <button
              onClick={() => setFrontDepth(Infinity)}
              aria-pressed={!Number.isFinite(frontDepth)}
              className={depthBtn(!Number.isFinite(frontDepth))}
            >
              All
            </button>
          </div>
        </div>
      </div>

      {excludedCount > 0 && (
        <p className="mt-2 text-[12px] text-[var(--accent)]">
          {excludedCount} molecule{excludedCount === 1 ? '' : 's'} excluded by hard cutoffs
          {' ('}
          {Object.entries(excludedBy).filter(([, n]) => n > 0).map(([k, n]) => `${labelFor(k)} ${n}`).join(', ')}
          {')'}. They stay in the set but are left off every front.
        </p>
      )}

      {open && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-[12px] border-collapse min-w-[520px]">
            <thead>
              <tr className="border-b border-[var(--border-10)] text-[var(--text2)]">
                <th className="text-left font-medium py-1.5 pr-3">Objective</th>
                <th className="text-left font-medium py-1.5 pr-3 w-[100px]">Direction</th>
                <th className="text-left font-medium py-1.5 pr-3 w-[180px]">Hard cutoff</th>
                <th className="text-right font-medium py-1.5 w-[110px]">Range in set</th>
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
                    <td className="py-1.5 pr-3">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={!!obj}
                          onChange={() => toggleObjective(key)}
                          className="w-3.5 h-3.5 accent-[var(--accent)]"
                        />
                        <span className={obj ? 'text-[var(--text-heading)]' : 'text-[var(--text2)]'}>{labelFor(key)}</span>
                      </label>
                    </td>
                    <td className="py-1.5 pr-3">
                      {obj ? (
                        <div className="inline-flex bg-[var(--surface2)] border border-[var(--border-5)] rounded-md overflow-hidden">
                          {(['min', 'max'] as const).map(d => (
                            <button
                              key={d}
                              onClick={() => setDirection(key, d)}
                              aria-pressed={obj.direction === d}
                              className={`px-2 py-0.5 text-[11px] font-medium transition-colors ${
                                obj.direction === d
                                  ? 'bg-[var(--accent)]/15 text-[var(--accent)]'
                                  : 'text-[var(--text2)] hover:text-[var(--text)]'
                              }`}
                            >
                              {d}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[var(--text2)]/50">–</span>
                      )}
                    </td>
                    <td className="py-1.5 pr-3">
                      <div className="flex items-center gap-1">
                        <select
                          value={c?.op ?? '<='}
                          onChange={(e) => {
                            const op = e.target.value as '<=' | '>=';
                            if (c) setConstraints({ ...constraints, [key]: { ...c, op } });
                          }}
                          aria-label={`Cutoff direction for ${labelFor(key)}`}
                          className="bg-[var(--bg)] border border-[var(--border-10)] rounded px-1 py-0.5 font-mono text-[11px] text-[var(--text)] outline-none"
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
                          className="w-[88px] bg-[var(--bg)] border border-[var(--border-10)] rounded px-2 py-0.5 font-mono text-[11px] text-[var(--text)] placeholder-[var(--text2)] outline-none focus:border-[var(--accent)]"
                        />
                        {removed > 0 && (
                          <span className="font-mono text-[10px] text-[var(--accent)]" title={`${removed} molecules fail this cutoff`}>
                            −{removed}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-1.5 text-right font-mono text-[11px] text-[var(--text2)]">
                      {range ? `${fmt(range.lo)} to ${fmt(range.hi)}` : '–'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <p className="mt-3 text-[12px] text-[var(--text2)] max-w-[70ch] leading-relaxed">
            A cutoff is not traded against anything: molecules outside it leave the dominance
            relation entirely, so every compound left on the front is already admissible.
            Fronts are peeled in order, so front 2 is what remains once front 1 is removed.
          </p>
        </div>
      )}

      {compromise.length > 0 && (
        <div className="mt-3 border-t border-[var(--border-5)] pt-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-[12px] font-medium text-[var(--text-heading)] uppercase tracking-[1px]">Best compromise</h3>
            <span className="text-[11px] text-[var(--text2)]">
              Ranked by distance to the ideal across {objectives.length} objective{objectives.length === 1 ? '' : 's'}
            </span>
          </div>
          <table className="w-full mt-2 text-[12px] border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-10)] text-[var(--text2)]">
                <th className="text-left font-medium py-1 pr-3">Molecule</th>
                <th className="text-left font-medium py-1 pr-3 w-[70px]">Front</th>
                <th className="text-left font-medium py-1 pr-3 w-[80px] sm:w-[180px]">Distance to ideal</th>
                <th className="text-right font-medium py-1 w-[160px]">Worst objective</th>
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
                    className={`border-b border-[var(--border-5)] ${isSelected ? 'bg-[var(--accent)]/10' : ''}`}
                  >
                    <td className="py-1.5 pr-3">
                      <div className="flex items-center gap-2">
                        {onTogglePin && (
                          <button
                            onClick={() => onTogglePin(row.index)}
                            aria-pressed={pinned?.has(row.index) ?? false}
                            aria-label={`Pin ${m.name.replace(/_/g, ' ')} for side-by-side comparison`}
                            title={pinned?.has(row.index) ? 'Unpin' : 'Pin for side-by-side comparison'}
                            className={`w-6 h-6 flex items-center justify-center rounded text-[12px] transition-colors ${
                              pinned?.has(row.index)
                                ? 'text-[var(--accent)] bg-[var(--accent)]/10'
                                : 'text-[var(--text2)]/50 hover:text-[var(--text)] hover:bg-[var(--surface2)]'
                            }`}
                          >
                            {pinned?.has(row.index) ? '■' : '□'}
                          </button>
                        )}
                        <button
                          onClick={() => onSelectMolecule?.(row.index)}
                          className="text-left text-[var(--text-heading)] hover:text-[var(--accent)] truncate max-w-[26ch] transition-colors"
                        >
                          {i === 0 && <span className="font-mono text-[10px] text-[var(--accent)] mr-2 uppercase tracking-wide">best</span>}
                          {m.name.replace(/_/g, ' ')}
                        </button>
                      </div>
                    </td>
                    <td className="py-1.5 pr-3 font-mono text-[var(--text2)]">
                      {row.front}
                      <span className="text-[var(--text2)]/50"> /{frontCounts.get(row.front ?? 1) ?? 0}</span>
                    </td>
                    <td className="py-1.5 pr-3">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[var(--text)] w-[44px]">{row.distance.toFixed(3)}</span>
                        <span className="hidden sm:block flex-1 h-[6px] bg-[var(--surface2)] rounded-full overflow-hidden">
                          <span
                            className="block h-full bg-[var(--accent)] rounded-full"
                            style={{ width: `${Math.min(100, (row.distance / Math.max(1e-9, compromise[compromise.length - 1].distance)) * 100)}%` }}
                          />
                        </span>
                      </div>
                    </td>
                    <td className="py-1.5 text-right text-[var(--text2)]">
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
