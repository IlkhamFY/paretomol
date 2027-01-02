import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Pin, X } from 'lucide-react';
import type { Molecule, ParetoObjective } from '../utils/types';
import { getMolSvg } from '../utils/chem';
import { molValue } from '../utils/decisionModel';
import { labelFor } from '../utils/propertyLabels';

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
    () => Array.from(pinned).filter((i) => molecules[i]).slice(0, MAX_PINS),
    [pinned, molecules],
  );

  const rows = useMemo(() => {
    const seen = new Set<string>();
    const out: { key: string; label: string; digits: number; direction: 'min' | 'max' | null }[] = [];
    for (const o of objectives) {
      if (seen.has(o.key)) continue;
      seen.add(o.key);
      const core = CORE.find((c) => c.key === o.key);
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
    <section className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg px-3 py-1.5 mb-3">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="inline-flex items-center gap-1.5 h-7 text-[12px] font-medium text-[var(--text-heading)] hover:text-[var(--accent-fg)] transition-colors whitespace-nowrap"
        >
          {open ? <ChevronDown size={13} className="text-[var(--text2)]" /> : <ChevronRight size={13} className="text-[var(--text2)]" />}
          <Pin size={12} className="text-[var(--accent-fg)] fill-current" />
          <span>Pinned</span>
          <span className="font-mono text-[11px] text-[var(--text2)]">{pins.length}/{MAX_PINS}</span>
        </button>
        <div className="flex flex-wrap items-center gap-1.5">
          {pins.map((i) => (
            <span
              key={i}
              className="inline-flex items-center gap-0.5 h-6 bg-[var(--surface2)] border border-[var(--border-5)] rounded-md pl-2 pr-0.5"
            >
              <button
                type="button"
                onClick={() => onSelectMolecule?.(i)}
                title={molecules[i].name.replace(/_/g, ' ')}
                className="text-[11px] text-[var(--text)] hover:text-[var(--text-heading)] truncate max-w-[16ch] transition-colors"
              >
                {molecules[i].name.replace(/_/g, ' ')}
              </button>
              <button
                type="button"
                onClick={() => togglePin(i)}
                aria-label={`Unpin ${molecules[i].name}`}
                className="w-5 h-5 inline-flex items-center justify-center text-[var(--text2)] hover:text-[var(--status-fail)] rounded transition-colors"
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
        <span className="flex-1" />
        <button
          type="button"
          onClick={clearPins}
          className="h-6 px-2 text-[11px] text-[var(--text2)] hover:text-[var(--text-heading)] rounded-md hover:bg-[var(--surface2)] transition-colors"
        >
          Clear
        </button>
      </div>

      {open && (
        <div className="overflow-x-auto mt-2.5 pt-2.5 border-t border-[var(--border-5)] pb-1">
          <table className="w-auto text-[12px] border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-10)] align-bottom">
                <th className="text-left font-medium text-[var(--text2)] py-2 pr-4 w-[120px]">Property</th>
                {pins.map((i) => (
                  <th key={i} className="text-left font-medium py-2 pr-4 min-w-[140px]">
                    <div className="h-[72px] w-[120px] mb-1.5 bg-[var(--bg-deep)] border border-[var(--border-5)] rounded-md [&>svg]:max-w-full [&>svg]:max-h-full flex items-center justify-center">
                      <span dangerouslySetInnerHTML={{ __html: themedSvg(getMolSvg(molecules[i].smiles)) }} className="w-full h-full flex items-center justify-center" />
                    </div>
                    <div className="flex items-center gap-1 max-w-[156px]">
                      <button
                        type="button"
                        onClick={() => onSelectMolecule?.(i)}
                        title={molecules[i].name.replace(/_/g, ' ')}
                        className="text-[12px] font-semibold text-[var(--text-heading)] hover:text-[var(--accent-fg)] text-left truncate flex-1 min-w-0 transition-colors"
                      >
                        {molecules[i].name.replace(/_/g, ' ')}
                      </button>
                      <button
                        type="button"
                        onClick={() => togglePin(i)}
                        aria-label={`Unpin ${molecules[i].name}`}
                        title={`Unpin ${molecules[i].name.replace(/_/g, ' ')}`}
                        className="shrink-0 w-5 h-5 inline-flex items-center justify-center rounded text-[var(--text2)] hover:text-[var(--status-fail)] hover:bg-[var(--status-fail-bg)] transition-colors"
                      >
                        <X size={11} />
                      </button>
                    </div>
                    <span className="font-mono text-[10px] text-[var(--text2)]">
                      {molecules[i].paretoRank == null ? 'unranked' : `F${molecules[i].paretoRank}`}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const values = pins.map((i) => molValue(molecules[i], row.key));
                const defined = values.filter((v): v is number => v !== undefined);
                let best: number | undefined;
                if (row.direction && defined.length > 1) {
                  best = row.direction === 'min' ? Math.min(...defined) : Math.max(...defined);
                }
                return (
                  <tr key={row.key} className="border-b border-[var(--border-5)] last:border-b-0">
                    <td className="py-1.5 pr-4 text-[var(--text2)]">
                      {row.label}
                      {row.direction && (
                        <span className="ml-1 font-mono text-[10px] text-text2/60">
                          {row.direction === 'min' ? '↓' : '↑'}
                        </span>
                      )}
                    </td>
                    {values.map((v, k) => {
                      const isBest = best !== undefined && v === best;
                      return (
                        <td key={k} className="py-1.5 pr-4 font-mono">
                          {v === undefined ? (
                            <span className="text-text2/50">-</span>
                          ) : (
                            <span className={isBest ? 'text-[var(--text-heading)] font-semibold' : 'text-[var(--text)]'}>
                              {v.toFixed(row.digits)}
                              {isBest && (
                                <span className="ml-1.5 text-[10px] text-[var(--accent-fg)]" title="Best among pinned candidates">
                                  best
                                </span>
                              )}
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
