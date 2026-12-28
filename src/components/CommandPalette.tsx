import { useEffect, useMemo, useRef, useState } from 'react';
import type { Molecule } from '../utils/types';
import { VIEWS, groupOfView, VIEW_GROUPS } from '../utils/views';

/* One keyboard entry point for the whole application.
   Fifteen views, example sets, a handful of commands and every loaded
   molecule are reachable from the same field. */

export interface PaletteCommand {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

interface Item {
  id: string;
  section: string;
  label: string;
  hint?: string;
  run: () => void;
}

const EXAMPLE_SETS: { key: string; label: string }[] = [
  { key: 'kinase', label: 'Kinase inhibitors' },
  { key: 'fda_approved', label: 'FDA approved drugs' },
  { key: 'statins', label: 'Statins' },
  { key: 'cns_drugs', label: 'CNS drugs' },
  { key: 'antihypertensives', label: 'Antihypertensives' },
  { key: 'druglike', label: 'Drug-like set' },
  { key: 'diverse', label: 'Diverse chemical space' },
];

/** Weighted match: prefix > substring > word-boundary > tight subsequence. */
function score(query: string, text: string): number | null {
  if (!query) return 0;
  const q = query.trim().toLowerCase();
  const t = text.toLowerCase();
  if (t.startsWith(q)) return 0;
  const direct = t.indexOf(q);
  if (direct >= 0) return 1 + direct / 100;
  const words = t.split(/[\s\-_/·]+/);
  if (words.some((w) => w.startsWith(q))) return 3;
  // Require tight subsequence matching so "erlo" doesn't match unrelated sentences.
  let qi = 0;
  let gaps = 0;
  let last = -1;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      if (last >= 0) gaps += ti - last - 1;
      last = ti;
      qi++;
    }
  }
  if (qi !== q.length || gaps > Math.max(2, q.length)) return null;
  return 50 + gaps / 10;
}

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  molecules: Molecule[];
  onSelectView: (id: string) => void;
  onSelectMolecule: (idx: number) => void;
  onLoadExample: (key: string) => void;
  commands: PaletteCommand[];
  hasMolecules: boolean;
}

export default function CommandPalette(props: CommandPaletteProps) {
  if (!props.isOpen) return null;
  return <CommandPaletteDialog {...props} />;
}

function CommandPaletteDialog({
  onClose, molecules, onSelectView, onSelectMolecule, onLoadExample, commands, hasMolecules,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, []);

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    for (const c of commands) {
      out.push({ id: `cmd:${c.id}`, section: 'Commands', label: c.label, hint: c.hint, run: c.run });
    }
    if (hasMolecules) {
      for (const v of VIEWS) {
        const group = VIEW_GROUPS.find((g) => g.id === groupOfView(v.id))?.label ?? '';
        out.push({
          id: `view:${v.id}`,
          section: 'Views',
          label: v.label,
          hint: `${group} · ${v.hint}`,
          run: () => onSelectView(v.id),
        });
      }
    }
    for (const s of EXAMPLE_SETS) {
      out.push({
        id: `set:${s.key}`,
        section: 'Example sets',
        label: s.label,
        hint: 'Replaces the loaded molecules',
        run: () => onLoadExample(s.key),
      });
    }
    molecules.forEach((m, idx) => {
      out.push({
        id: `mol:${idx}`,
        section: 'Molecules',
        label: m.name.replace(/_/g, ' '),
        hint: m.smiles.length > 48 ? `${m.smiles.slice(0, 48)}…` : m.smiles,
        run: () => onSelectMolecule(idx),
      });
    });
    return out;
  }, [commands, molecules, hasMolecules, onSelectView, onSelectMolecule, onLoadExample]);

  const results = useMemo(() => {
    if (!query.trim()) {
      // Without a query, show the shape of the application rather than a
      // thousand molecules: commands and views first, a few molecules at most.
      return items.filter((i) => i.section !== 'Molecules').slice(0, 40);
    }
    return items
      .map((item) => {
        const s = Math.min(
          score(query, item.label) ?? Infinity,
          (score(query, item.hint ?? '') ?? Infinity) + 10,
        );
        return { item, s };
      })
      .filter((r) => Number.isFinite(r.s))
      .sort((a, b) => a.s - b.s)
      .slice(0, 60)
      .map((r) => r.item);
  }, [items, query]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, Math.max(0, results.length - 1))); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); return; }
      if (e.key === 'Enter') {
        e.preventDefault();
        const item = results[active];
        if (item) { item.run(); onClose(); }
      }
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [results, active, onClose]);

  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const activeId = results[active] ? `palette-opt-${results[active].id}` : undefined;

  return (
    <div
      className="fixed inset-0 z-[90] bg-[var(--overlay)] backdrop-blur-[2px] flex items-start justify-center pt-[12vh] px-4 animate-fade-in"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="w-full max-w-[640px] bg-[var(--bg)] border border-[var(--border-10)] rounded-xl shadow-2xl overflow-hidden"
      >
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded="true"
          aria-controls="command-palette-list"
          aria-activedescendant={activeId}
          value={query}
          onChange={(e) => { setQuery(e.target.value); setActive(0); }}
          placeholder="Search views, example sets, molecules and commands"
          aria-label="Search views, example sets, molecules and commands"
          className="w-full bg-transparent border-b border-[var(--border-10)] px-4 py-4 text-[15px] text-[var(--text)] placeholder-[var(--text2)] outline-none focus-visible:outline-none"
        />
        <div
          id="command-palette-list"
          ref={listRef}
          role="listbox"
          className="max-h-[52vh] overflow-y-auto custom-scrollbar pt-1 pb-2"
        >
          {results.length === 0 && (
            <p className="px-4 py-6 text-[13px] text-[var(--text2)]">No match for “{query}”.</p>
          )}
          {results.map((item, i) => {
            const header = i === 0 || results[i - 1].section !== item.section ? item.section : null;
            return (
              <div key={item.id}>
                {header && (
                  <div className="px-4 pt-3 pb-1 text-[10px] uppercase tracking-[1.2px] font-medium text-[var(--text2)]/70">
                    {header}
                  </div>
                )}
                <button
                  id={`palette-opt-${item.id}`}
                  role="option"
                  aria-selected={i === active}
                  data-active={i === active}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => { item.run(); onClose(); }}
                  className={`w-full flex items-center justify-between gap-4 px-4 py-2 text-left transition-colors ${
                    i === active ? 'bg-[var(--surface2)]' : 'hover:bg-[var(--surface2)]/60'
                  }`}
                >
                  <span className="text-[13px] text-[var(--text-heading)] truncate" title={item.label}>{item.label}</span>
                  {item.hint && (
                    <span className="text-[12px] text-[var(--text2)] truncate max-w-[55%] text-right" title={item.hint}>{item.hint}</span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-4 px-4 py-2.5 border-t border-[var(--border-5)] text-[11px] text-[var(--text2)]">
          <span><kbd className="font-mono bg-[var(--surface2)] border border-[var(--border-10)] rounded px-1.5 py-0.5">↑</kbd> <kbd className="font-mono bg-[var(--surface2)] border border-[var(--border-10)] rounded px-1.5 py-0.5">↓</kbd> move</span>
          <span><kbd className="font-mono bg-[var(--surface2)] border border-[var(--border-10)] rounded px-1.5 py-0.5">Enter</kbd> open</span>
          <span><kbd className="font-mono bg-[var(--surface2)] border border-[var(--border-10)] rounded px-1.5 py-0.5">Esc</kbd> close</span>
        </div>
      </div>
    </div>
  );
}
