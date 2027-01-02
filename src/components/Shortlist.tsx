import { useMemo, useCallback } from 'react';
import { Star, ChevronDown, Download, X } from 'lucide-react';
import type { Molecule } from '../utils/types';
import { DRUG_FILTERS } from '../utils/types';
import { getMolSvg } from '../utils/chem';

interface ShortlistProps {
  molecules: Molecule[];
  shortlist: Set<number>;
  toggleShortlist: (idx: number) => void;
  setSelectedMolIdx?: (idx: number | null) => void;
  onToast?: (msg: string) => void;
  trailing?: React.ReactNode;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
}

function getMolRationale(m: Molecule): string {
  const parts: string[] = [];
  if (m.paretoRank === 1) parts.push('Pareto-optimal');
  const violations = Object.values(m.filters).reduce((a, f) => a + (f.pass ? 0 : 1), 0);
  if (violations === 0) {
    parts.push('all filters pass');
  } else {
    const fails = Object.entries(m.filters)
      .filter(([, r]) => !r.pass)
      .map(([k]) => DRUG_FILTERS[k as keyof typeof DRUG_FILTERS]?.label ?? k);
    parts.push(`${fails.join(', ')} fail`);
  }
  const risks: string[] = [];
  if ((m.customProps?.['hERG'] ?? 0) > 0.5) risks.push('hERG');
  if ((m.customProps?.['DILI'] ?? 0) > 0.5) risks.push('DILI');
  if (risks.length) parts.push(`Risk: ${risks.join(', ')}`);
  return parts.join(' · ');
}

function themedSvg(svg: string): string {
  const w = svg.match(/width='(\d+)px'/)?.[1] ?? '200';
  const h = svg.match(/height='(\d+)px'/)?.[1] ?? '150';
  return svg
    .replace(/width='[^']*'/, "width='100%'")
    .replace(/height='[^']*'/, "height='100%'")
    .replace(/<svg /, `<svg viewBox='0 0 ${w} ${h}' `);
}

export function ShortlistTrigger({
  count,
  isOpen,
  onToggle,
}: {
  count: number;
  isOpen: boolean;
  onToggle: () => void;
}) {
  if (count === 0) return null;
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[11.5px] font-medium border transition-colors whitespace-nowrap ${
        isOpen
          ? 'bg-accent/10 border-accent/40 text-[var(--text-heading)]'
          : 'bg-[var(--surface)] border-[var(--border-10)] text-[var(--text)] hover:border-[var(--border-20)]'
      }`}
      title="Toggle shortlist panel"
    >
      <Star size={11} className="fill-current text-[var(--status-warn)]" />
      <span className="font-mono">{count}</span>
      <ChevronDown size={11} className={`text-[var(--text2)] transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`} />
    </button>
  );
}

export function ShortlistPanel({
  molecules,
  shortlist,
  toggleShortlist,
  setSelectedMolIdx,
  onToast,
}: {
  molecules: Molecule[];
  shortlist: Set<number>;
  toggleShortlist: (idx: number) => void;
  setSelectedMolIdx?: (idx: number | null) => void;
  onToast?: (msg: string) => void;
}) {
  const shortlistMols = useMemo(
    () => Array.from(shortlist).filter((i) => molecules[i]).map((i) => ({ molecule: molecules[i], idx: i })),
    [shortlist, molecules],
  );

  const exportShortlist = useCallback(() => {
    if (shortlistMols.length === 0) { onToast?.('Star molecules in the sidebar first'); return; }
    const lines = ['Name,SMILES,MW,LogP,HBD,HBA,TPSA,RotBonds,Pareto,Rationale'];
    shortlistMols.forEach(({ molecule: m }) => {
      const rationale = getMolRationale(m).replace(/"/g, "'");
      lines.push(
        `"${m.name}","${m.smiles}",${m.props.MW.toFixed(1)},${m.props.LogP.toFixed(2)},` +
        `${m.props.HBD},${m.props.HBA},${m.props.TPSA.toFixed(1)},${m.props.RotBonds},` +
        `${m.paretoRank === 1 ? 'yes' : 'no'},"${rationale}"`,
      );
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'paretomol_shortlist.csv'; a.click();
    URL.revokeObjectURL(url);
    onToast?.(`Exported ${shortlistMols.length} compound${shortlistMols.length !== 1 ? 's' : ''}`);
  }, [shortlistMols, onToast]);

  if (shortlist.size === 0) return null;

  return (
    <div className="mb-3 p-2 rounded-xl bg-[var(--surface)] border border-[var(--border-5)] animate-fade-in">
      <div className="flex items-center justify-between px-1.5 pb-1.5 mb-1 border-b border-[var(--border-5)]">
        <span className="text-[11px] font-medium text-[var(--text-heading)]">
          Shortlist ({shortlist.size})
        </span>
        <button
          type="button"
          onClick={exportShortlist}
          className="inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium text-[var(--text2)] border border-[var(--border-10)] hover:text-[var(--text-heading)] hover:border-[var(--border-20)] transition-colors"
        >
          <Download size={11} />
          CSV
        </button>
      </div>
      <div className="max-h-[240px] overflow-y-auto custom-scrollbar">
        {shortlistMols.map(({ molecule: m, idx }) => {
          const rationale = getMolRationale(m);
          const riskIdx = rationale.indexOf('Risk:');
          const baseRationale = riskIdx >= 0 ? rationale.slice(0, riskIdx) : rationale;
          const riskPart = riskIdx >= 0 ? rationale.slice(riskIdx) : null;
          return (
            <div
              key={idx}
              className="flex items-center gap-2.5 py-1.5 px-1.5 rounded-lg hover:bg-surface2/70 transition-colors"
            >
              <button
                type="button"
                className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                onClick={() => setSelectedMolIdx?.(idx)}
              >
                <div
                  className="w-[44px] h-[32px] shrink-0 rounded [&>svg]:max-w-full [&>svg]:max-h-full flex items-center justify-center"
                  dangerouslySetInnerHTML={{ __html: themedSvg(getMolSvg(m.smiles)) }}
                />
                <div className="flex-1 min-w-0">
                  <div className="text-[12px] font-medium text-[var(--text-heading)] truncate" title={m.name.replace(/_/g, ' ')}>
                    {m.name.replace(/_/g, ' ')}
                  </div>
                  <div className="text-[10px] truncate text-[var(--text2)]" title={rationale}>
                    {baseRationale}
                    {riskPart && <span className="text-[var(--status-fail)]">{riskPart}</span>}
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => toggleShortlist(idx)}
                title="Remove from shortlist"
                className="shrink-0 w-6 h-6 rounded-md inline-flex items-center justify-center text-[var(--text2)] hover:text-[var(--status-fail)] hover:bg-[var(--status-fail-bg)] transition-colors"
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function Shortlist({
  molecules, shortlist, toggleShortlist, setSelectedMolIdx,
  onToast, trailing, isOpen, setIsOpen,
}: ShortlistProps) {
  const count = shortlist.size;
  return (
    <div className="mb-3">
      <div className="flex flex-wrap items-center gap-2 min-h-[28px]">
        <ShortlistTrigger count={count} isOpen={isOpen} onToggle={() => setIsOpen(!isOpen)} />
        {trailing && <><span className="flex-1 min-w-[8px]" />{trailing}</>}
      </div>
      {isOpen && count > 0 && (
        <div className="mt-2">
          <ShortlistPanel
            molecules={molecules}
            shortlist={shortlist}
            toggleShortlist={toggleShortlist}
            setSelectedMolIdx={setSelectedMolIdx}
            onToast={onToast}
          />
        </div>
      )}
    </div>
  );
}
