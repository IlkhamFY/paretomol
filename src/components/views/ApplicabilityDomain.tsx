import { useEffect, useState } from 'react';
import type { Molecule } from '../../utils/types';
import { loadDomainReference, assessDomain, type DomainResult } from '../../utils/applicabilityDomain';

/* Applicability domain — a quiet, honest reliability cue for the ADMET predictions.
   It is a structural-novelty + property-space proxy for the model's training domain
   (nearest-neighbour ECFP4 Tanimoto to ~150 approved oral drugs, plus how many
   physicochemical descriptors fall outside that reference's central range), not the
   exact ADMET-AI training set. Predictions for "novel" compounds are extrapolations. */

const VERDICT_LABEL: Record<DomainResult['verdict'], string> = {
  typical: 'typical',
  edge: 'edge of domain',
  novel: 'novel (extrapolation)',
};

export default function ApplicabilityDomain({ molecules }: { molecules: Molecule[] }) {
  const [results, setResults] = useState<Map<string, DomainResult> | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadDomainReference().then(ref => {
      if (cancelled || !ref || ref.fps.length === 0) return;
      const map = new Map<string, DomainResult>();
      for (const m of molecules) map.set(m.smiles, assessDomain(m, ref));
      if (!cancelled) setResults(map);
    });
    return () => { cancelled = true; };
  }, [molecules]);

  if (!results || results.size === 0) return null;

  const counts = { typical: 0, edge: 0, novel: 0 };
  for (const r of results.values()) counts[r.verdict]++;
  const flagged = counts.edge + counts.novel;

  return (
    <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 hover:bg-[var(--surface2)]/40 transition-colors text-left"
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: flagged > 0 ? 'var(--status-warn)' : 'var(--status-pass)' }}
          />
          <span className="text-[11.5px] font-medium text-[var(--text)] whitespace-nowrap">Applicability domain</span>
          <span className="text-[11px] text-[var(--text2)] whitespace-nowrap">
            {flagged > 0 ? `${flagged} outside` : 'all typical'}
          </span>
        </span>
        <svg
          width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
          className={`text-[var(--text2)]/50 transition-transform shrink-0 ${expanded ? 'rotate-180' : ''}`}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {expanded && (
        <div className="px-3 py-2.5 border-t border-[var(--border-5)] space-y-2">
          <div className="text-[11px] font-mono text-[var(--text2)]">
            {counts.typical} typical · {counts.edge} edge · {counts.novel} novel
          </div>
          <p className="text-[11px] text-[var(--text2)] leading-relaxed">
            {flagged === 0
              ? 'All compounds sit within the structural and property space of approved oral drugs: predictions are interpolations.'
              : `${flagged} of ${results.size} compound${results.size === 1 ? '' : 's'} sit outside the approved-drug reference (low similarity and/or extreme properties); treat predictions as extrapolations.`}
          </p>

          {flagged > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {molecules.map((m, idx) => {
                const r = results.get(m.smiles);
                if (!r || r.verdict === 'typical') return null;
                return (
                  <span
                    key={`${m.smiles}-${idx}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] text-[var(--status-warn)] bg-[var(--status-warn-bg)]"
                    title={`Nearest approved drug: Tanimoto ${r.nn.toFixed(2)}${r.outProps.length ? ` · outside range: ${r.outProps.join(', ')}` : ''}`}
                  >
                    {m.name.replace(/_/g, ' ')} · {VERDICT_LABEL[r.verdict]}
                  </span>
                );
              })}
            </div>
          )}

          <p className="text-[10px] text-[var(--text2)]/60 leading-snug">
            Domain proxy: nearest-neighbour ECFP4 Tanimoto to ~150 approved oral drugs plus physicochemical range, not the exact ADMET-AI training set.
          </p>
        </div>
      )}
    </div>
  );
}
