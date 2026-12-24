import { useMemo, useState } from 'react';
import type { Molecule, ParetoObjective } from '../utils/types';
import { getMolSvg } from '../utils/chem';
import { molValue } from '../utils/decisionModel';
import { labelFor } from './ParetoDecisionPanel';

/* Pinned candidates travel across tabs: the strip stays visible, and opening
   it shows structures and objective values side by side with the best value
   in each row marked. */

export const MAX_PINS = 4;

const CORE: { key: string; label: string; digits: number }[] = [
  { key: 'MW', label: 'MW', digits: 1 },
  { key: 'LogP', label: 'LogP', digits: 2 },
  { key: 'TPSA', label: 'TPSA', digits: 1 },
  { key: 'HBD', label: 'HBD', digits: 0 },
  { key: 'HBA', label: 'HBA', digits: 0 },
  { key: 'RotBonds', label: 'RotB', digits: 0 },
  { key: 'QED', label: 'QED', digits: 3 },
];

function themedSvg(svg: string): string {
  const w = svg.match(/width='(\d+)px'/)?.[1] ?? '200';
  const h = svg.match(/height='(\d+)px'/)?.[1] ?? '150';
  return svg
    .replace(/width='[^']*'/, "width='100%'")
    .replace(/height='[^']*'/, "height='100%'")
    .replace(/<svg /, `<svg viewBox='0 0 ${w} ${h}' `);
}

interface Props {
  molecules: Molecule[];
  pinned: Set<number>;
  togglePin: (idx: number) => void;
  clearPins: () => void;
  objectives: ParetoObjective[];
  onSelectMolecule?: (idx: number) => void;
}

export default function PinnedCandidates({ molecules, pinned, togglePin, clearPins, objectives, onSelectMolecule }: Props) {
  const [open, setOpen] = useState(false);

  const pins = useMemo(
    () => Array.from(pinned).filter(i => molecules[i]).slice(0, MAX_PINS),
    [pinned, molecules],
  );

  // Objective rows first (they are what the decision rests on), then the
  // physicochemical core that is not already covered.
  const rows = useMemo(() => {
    const seen = new Set<string>();
    const out: { key: string; label: string; digits: number; direction: 'min' | 'max' | null }[] = [];
    for (const o of objectives) {
      if (seen.has(o.key)) continue;
      seen.add(o.key);
      const core = CORE.find(c => c.key === o.key);
      out.push({ key: o.key, label: labelFor(o.key), digits: core?.digits ?? 2, direction: o.direction });
    }
    for (const c of CORE) {
      if (seen.has(c.key)) continue;
      seen.add(c.key);
      out.push({ ...c, direction: null });
    }
    return out;
  }, [objectives]);

  if (pins.length === 0) return null;

  return (
    <section className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg px-3 py-2 mb-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          onClick={() => setOpen(v => !v)}
          aria-expanded={open}
          className="flex items-center gap-2 text-[13px] text-[var(--text-heading)] hover:text-[var(--accent)] transition-colors"
        >
          <span className="font-mono text-[11px] text-[var(--text2)] w-3">{open ? '−' : '+'}</span>
          Pinned candidates
          <span className="font-mono text-[11px] text-[var(--text2)]">{pins.length}/{MAX_PINS}</span>
        </button>
        <div className="flex flex-wrap items-center gap-x-2">
          {pins.map(i => (
            <span key={i} className="inline-flex items-center gap-0.5 bg-[var(--surface2)] border border-[var(--border-5)] rounded-md pl-2 pr-0.5 py-0.5">
              <button
                onClick={() => onSelectMolecule?.(i)}
                className="text-[12px] text-[var(--text)] hover:text-[var(--accent)] truncate max-w-[16ch] transition-colors"
              >
                {molecules[i].name.replace(/_/g, ' ')}
              </button>
              <button
                onClick={() => togglePin(i)}
                aria-label={`Unpin ${molecules[i].name}`}
                className="w-5 h-5 flex items-center justify-center text-[11px] text-[var(--text2)] hover:text-[var(--red)] rounded transition-colors"
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <span className="flex-1" />
        <button
          onClick={clearPins}
          className="px-2 py-1 text-[11px] text-[var(--text2)] hover:text-[var(--text)] rounded-md hover:bg-[var(--surface2)] transition-colors"
        >
          Clear
        </button>
      </div>

      {open && (
        <div className="overflow-x-auto mt-3 pb-1">
          <table className="w-full min-w-[520px] text-[12px] border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-10)] align-bottom">
                <th className="text-left font-medium text-[var(--text2)] py-2 pr-4 w-[120px]">Property</th>
                {pins.map(i => (
                  <th key={i} className="text-left font-medium py-2 pr-4 min-w-[140px]">
                    <div
                      className="h-[72px] w-[120px] mb-1.5 bg-[var(--bg-deep)] rounded-md [&>svg]:max-w-full [&>svg]:max-h-full flex items-center justify-center"
                      dangerouslySetInnerHTML={{ __html: themedSvg(getMolSvg(molecules[i].smiles)) }}
                    />
                    <button
                      onClick={() => onSelectMolecule?.(i)}
                      className="text-[12px] font-semibold text-[var(--text-heading)] hover:text-[var(--accent)] text-left truncate max-w-[18ch] block transition-colors"
                    >
                      {molecules[i].name.replace(/_/g, ' ')}
                    </button>
                    <span className="text-[10px] text-[var(--text2)]">
                      {molecules[i].paretoRank == null ? 'unranked' : `front ${molecules[i].paretoRank}`}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(row => {
                const values = pins.map(i => molValue(molecules[i], row.key));
                const defined = values.filter((v): v is number => v !== undefined);
                let best: number | undefined;
                if (row.direction && defined.length > 1) {
                  best = row.direction === 'min' ? Math.min(...defined) : Math.max(...defined);
                }
                return (
                  <tr key={row.key} className="border-b border-[var(--border-5)]">
                    <td className="py-1.5 pr-4 text-[var(--text2)]">
                      {row.label}
                      {row.direction && (
                        <span className="ml-1 font-mono text-[10px] text-[var(--text2)]/60">
                          {row.direction === 'min' ? '↓' : '↑'}
                        </span>
                      )}
                    </td>
                    {values.map((v, k) => {
                      const isBest = best !== undefined && v === best;
                      return (
                        <td key={k} className="py-1.5 pr-4 font-mono">
                          {v === undefined ? (
                            <span className="text-[var(--text2)]/50">–</span>
                          ) : (
                            <span className={isBest ? 'text-[var(--text-heading)] font-semibold' : 'text-[var(--text)]'}>
                              {v.toFixed(row.digits)}
                              {isBest && <span className="ml-1 text-[10px] text-[var(--accent)]" title="Best among the pinned candidates">best</span>}
                            </span>
                          )}
                        </td>
                      );
                    })}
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
