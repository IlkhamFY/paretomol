import { useState, useEffect, useCallback } from 'react';
import { X, Key, Eye, EyeOff, ChevronRight, ArrowUp, Sparkles } from 'lucide-react';
import type { Molecule, ParetoObjective } from '../utils/types';
import { type AIProvider, getStoredApiKey, setStoredApiKey, askAI } from '../utils/ai';

interface CopilotPanelProps {
  isOpen: boolean;
  onClose: () => void;
  molecules: Molecule[];
  selectedMolIdx?: number | null;
  paretoObjectives?: ParetoObjective[];
}

function buildCannedSummary(molecules: Molecule[], objectives?: ParetoObjective[]): string {
  if (molecules.length === 0) return 'Load some molecules first to get a summary.';
  const pareto = molecules.filter((m) => m.paretoRank === 1);
  const ro5Fail = molecules.filter((m) => !m.filters.lipinski?.pass);
  const objLabel = objectives && objectives.length > 0
    ? objectives.map((o) => `${o.key} (${o.direction})`).join(', ')
    : 'MW, LogP, HBD, HBA, TPSA, RotBonds';
  let text = `You have ${molecules.length} molecule(s). `;
  text += `${pareto.length} are Pareto-optimal (non-dominated on ${objLabel}). `;
  text += ro5Fail.length > 0 ? `${ro5Fail.length} fail Lipinski Ro5. ` : 'All pass Lipinski Ro5. ';
  if (pareto.length > 0) {
    const names = pareto.slice(0, 5).map((m) => m.name.replace(/_/g, ' ')).join(', ');
    text += `Pareto set: ${names}${pareto.length > 5 ? '…' : ''}. Use Properties → Scoring to rank by profile.`;
  }
  return text;
}

function buildWhyPareto(molecules: Molecule[], nameOrIndex: string, objectives?: ParetoObjective[]): string {
  const trimmed = nameOrIndex.trim();
  const parsedPos = /^\d+$/.test(trimmed) ? parseInt(trimmed, 10) - 1 : -1;
  const idx = parsedPos >= 0 && parsedPos < molecules.length
    ? parsedPos
    : molecules.findIndex((m) => m.name.toLowerCase().includes(trimmed.toLowerCase()));
  const m = idx >= 0 ? molecules[idx] : null;
  if (!m) return `I couldn't find a molecule matching "${nameOrIndex}". Try using the exact name from the sidebar or its position (1-based).`;
  const activeObjs: ParetoObjective[] = objectives && objectives.length > 0
    ? objectives
    : (['MW', 'LogP', 'HBD', 'HBA', 'TPSA', 'RotBonds'] as const).map((key) => ({ key, direction: 'min' }));
  const objLabel = activeObjs.map((o) => `${o.key} (${o.direction})`).join(', ');
  if (m.paretoRank !== 1) {
    return `${m.name} is not Pareto-optimal: it is dominated by at least one other molecule on the active objectives (${objLabel}). Check the Dominance matrix in Explore → Table to see which candidates dominate it.`;
  }
  const best: string[] = [];
  for (const o of activeObjs) {
    const getV = (mol: Molecule) => (o.key in mol.props ? (mol.props[o.key as keyof Molecule['props']] as number) : mol.customProps?.[o.key]);
    const val = getV(m);
    if (typeof val !== 'number' || !Number.isFinite(val)) continue;
    const vals = molecules.map(getV).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (vals.length === 0) continue;
    const extreme = o.direction === 'min' ? Math.min(...vals) : Math.max(...vals);
    if (val === extreme) best.push(o.key);
  }
  return `${m.name} is Pareto-optimal because no other molecule dominates it across all active objectives (${objLabel}). It leads on: ${best.length ? best.join(', ') : 'balanced trade-off'}.`;
}

const PROVIDERS: { id: AIProvider; label: string }[] = [
  { id: 'gemini', label: 'Google Gemini (free tier)' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'anthropic', label: 'Anthropic' },
];

export default function CopilotPanel({ isOpen, onClose, molecules, selectedMolIdx, paretoObjectives }: CopilotPanelProps) {
  const [input, setInput] = useState('');
  const [replies, setReplies] = useState<{ user: string; text: string; error?: boolean }[]>([]);
  const [provider, setProvider] = useState<AIProvider>('gemini');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [storedKey, setStoredKey] = useState('');
  const [keyVisible, setKeyVisible] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const existing = getStoredApiKey(provider);
    setApiKeyInput(existing);
    setStoredKey(existing);
  }, [provider, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const hasKey = storedKey.length > 0;

  const handleSaveKey = () => {
    const trimmed = apiKeyInput.trim();
    setStoredApiKey(provider, trimmed);
    setStoredKey(trimmed);
  };

  const submitQuery = useCallback(async (raw: string) => {
    const q = raw.trim();
    if (!q || loading) return;
    setInput('');

    if (hasKey) {
      setLoading(true);
      setReplies((prev) => [...prev, { user: q, text: '…' }]);
      try {
        const text = await askAI(provider, storedKey, q, molecules, paretoObjectives);
        setReplies((prev) => {
          const next = [...prev];
          next[next.length - 1] = { user: q, text };
          return next;
        });
      } catch (e) {
        const errMsg = e instanceof Error ? e.message : String(e);
        setReplies((prev) => {
          const next = [...prev];
          next[next.length - 1] = { user: q, text: `Error: ${errMsg}`, error: true };
          return next;
        });
      } finally {
        setLoading(false);
      }
      return;
    }

    const qLower = q.toLowerCase();
    let text: string;
    if (qLower.includes('summar') || qLower.includes('overview') || qLower === 'summary') {
      text = buildCannedSummary(molecules, paretoObjectives);
    } else if (qLower.includes('trade-off') || qLower.includes('tradeoff')) {
      const pareto = molecules.filter((m) => m.paretoRank === 1);
      if (pareto.length < 2) {
        text = 'Not enough Pareto-optimal molecules to analyze trade-offs. Add more diverse molecules.';
      } else {
        const activeKeys = paretoObjectives && paretoObjectives.length > 0
          ? paretoObjectives.map((o) => o.key)
          : ['MW', 'LogP', 'HBD', 'HBA', 'TPSA', 'RotBonds'];
        const ranges = activeKeys.map((k) => {
          const vals = pareto
            .map((m) => (k in m.props ? m.props[k as keyof Molecule['props']] : m.customProps?.[k]))
            .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
          if (vals.length === 0) return null;
          return { key: k, min: Math.min(...vals), max: Math.max(...vals), range: Math.max(...vals) - Math.min(...vals) };
        }).filter((r): r is { key: string; min: number; max: number; range: number } => r !== null).sort((a, b) => b.range - a.range);
        text = `Trade-off analysis across ${pareto.length} Pareto-optimal molecules:\n\n`;
        text += ranges.map((r) => `${r.key}: ${r.min.toFixed(1)} to ${r.max.toFixed(1)} (spread: ${r.range.toFixed(1)})`).join('\n');
        text += '\n\nLargest spread = biggest trade-off dimension.';
      }
    } else if (qLower.includes('fail') && (qLower.includes('ro5') || qLower.includes('lipinski'))) {
      const failures = molecules.filter((m) => !m.filters.lipinski?.pass);
      text = failures.length === 0
        ? 'All molecules pass Lipinski Ro5.'
        : `${failures.length} molecule(s) fail Lipinski Ro5:\n\n` + failures.map((m) => `${m.name}: ${m.filters.lipinski?.violations ?? 0} violation(s)`).join('\n');
    } else if (qLower.includes('why') && (qLower.includes('pareto') || qLower.includes('optimal') || qLower.includes('dominated'))) {
      const name = q.replace(/why\s*(is\s*)?/i, '').replace(/\s*(pareto|optimal|dominated).*$/i, '').trim() || (molecules[0]?.name ?? '');
      text = buildWhyPareto(molecules, name, paretoObjectives);
    } else {
      text = 'Add an API key above (stored in your browser only) for full AI answers, or click a quick question above.';
    }
    setReplies((prev) => [...prev, { user: q, text }]);
  }, [hasKey, loading, molecules, paretoObjectives, provider, storedKey]);

  if (!isOpen) return null;

  const selMol = selectedMolIdx != null ? molecules[selectedMolIdx] : null;
  const optimalMol = molecules.find((m) => m.paretoRank === 1) ?? null;
  const focusQuestion = selMol
    ? (selMol.paretoRank === 1 ? `Why is ${selMol.name} Pareto-optimal?` : `Why is ${selMol.name} dominated?`)
    : (optimalMol ? `Why is ${optimalMol.name} Pareto-optimal?` : null);
  const suggestions = [
    'Summarize my set',
    ...(focusQuestion ? [focusQuestion] : []),
    'Which molecules fail Ro5?',
    'What are the trade-offs?',
  ];

  return (
    <div className="fixed inset-0 z-[70] flex justify-end">
      {/* Frosted click-outside backdrop */}
      <div
        className="absolute inset-0 bg-[var(--overlay)] backdrop-blur-[2px] animate-fade-in"
        onClick={onClose}
      />
      {/* Single clean slide-over drawer */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="AI Copilot"
        className="relative w-full sm:w-[420px] h-full bg-[var(--surface)] border-l border-[var(--border-10)] shadow-2xl flex flex-col animate-fade-in"
      >
        <div className="h-[52px] px-4 border-b border-[var(--border-5)] flex items-center justify-between shrink-0">
          <h3 className="text-[14px] font-semibold text-[var(--text-heading)] flex items-center gap-2">
            <Sparkles size={15} className="text-[var(--accent-fg)]" />
            AI Copilot
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI Copilot"
            className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 p-4 overflow-y-auto custom-scrollbar space-y-4">
          {/* BYOK settings */}
          <div className="border border-[var(--border-10)] rounded-xl bg-[var(--bg)] overflow-hidden">
            <button
              type="button"
              onClick={() => setSettingsOpen((o) => !o)}
              className="w-full px-3 h-9 flex items-center justify-between text-left text-[12px] text-[var(--text2)] hover:text-[var(--text)] transition-colors"
            >
              <span className="flex items-center gap-2">
                <Key size={13} />
                API key (BYOK, browser only)
              </span>
              <ChevronRight size={14} className={`transition-transform duration-150 ${settingsOpen ? 'rotate-90' : ''}`} />
            </button>
            {settingsOpen && (
              <div className="px-3 pb-3 pt-2 space-y-2 border-t border-[var(--border-5)]">
                <label className="block text-[11px] text-[var(--text2)]">Provider</label>
                <select
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as AIProvider)}
                  className="w-full h-8 bg-[var(--surface)] border border-[var(--border-10)] rounded-lg px-2 text-[12px] text-[var(--text)]"
                >
                  {PROVIDERS.map((p) => (
                    <option key={p.id} value={p.id}>{p.label}</option>
                  ))}
                </select>
                <label className="block text-[11px] text-[var(--text2)]">API key</label>
                <div className="flex gap-1.5">
                  <input
                    type={keyVisible ? 'text' : 'password'}
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    onBlur={handleSaveKey}
                    placeholder="Paste key (never sent to our server)"
                    className="flex-1 h-8 bg-[var(--surface)] border border-[var(--border-10)] rounded-lg px-2.5 text-[12px] text-[var(--text)] placeholder-[var(--text2)]"
                  />
                  <button
                    type="button"
                    onClick={() => setKeyVisible((v) => !v)}
                    className="w-8 h-8 inline-flex items-center justify-center text-[var(--text2)] hover:text-[var(--text)] rounded-lg border border-[var(--border-10)]"
                    title={keyVisible ? 'Hide' : 'Show'}
                  >
                    {keyVisible ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleSaveKey}
                  className="w-full h-8 bg-[var(--accent)] text-white text-[12px] font-medium rounded-lg hover:bg-[var(--accent2)] transition-colors"
                >
                  Save key
                </button>
                {hasKey && <p className="text-[11px] text-[var(--status-pass)]">Key saved locally for {PROVIDERS.find((p) => p.id === provider)?.label}</p>}
              </div>
            )}
          </div>

          {replies.length === 0 && molecules.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] text-[var(--text2)]">
                {hasKey ? 'Ask anything about your molecules, or try:' : 'Instant local answers (add a key above for full LLM):'}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {suggestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => submitQuery(q)}
                    className="h-7 px-2.5 text-[11px] bg-[var(--surface2)] border border-[var(--border-10)] rounded-full text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--text-heading)] transition-colors"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          {replies.map((r, i) => (
            <div key={i} className="space-y-1.5">
              <div className="text-[11px] text-[var(--accent-fg)] font-medium">You</div>
              <div className="text-[12px] text-[var(--text)] bg-[var(--bg)] rounded-xl px-3 py-2 border border-[var(--border-5)]">{r.user}</div>
              <div className="text-[11px] text-[var(--text2)] font-medium pt-1">Copilot</div>
              <div className={`text-[12px] leading-relaxed bg-[var(--bg)] rounded-xl px-3 py-2 border whitespace-pre-wrap ${
                r.error ? 'text-[var(--status-fail)] border-[var(--status-fail)]/30' : 'text-[var(--text)] border-[var(--border-5)]'
              }`}>
                {r.text}
              </div>
            </div>
          ))}
        </div>

        <div className="p-4 border-t border-[var(--border-5)] shrink-0">
          <div className="flex gap-2">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submitQuery(input);
                }
              }}
              className="flex-1 bg-[var(--bg)] border border-[var(--border-10)] rounded-xl text-[var(--text)] text-[13px] px-3 py-2 outline-none font-sans min-h-[38px] max-h-[120px] resize-none focus:border-[var(--accent)] transition-colors"
              placeholder="Ask about your molecules…"
              rows={1}
            />
            <button
              type="button"
              onClick={() => submitQuery(input)}
              disabled={loading || !input.trim()}
              aria-label="Send message"
              className="bg-[var(--accent)] text-white w-9 h-9 rounded-xl shrink-0 inline-flex items-center justify-center hover:bg-[var(--accent2)] disabled:opacity-40 transition-colors"
            >
              {loading ? <span className="spinner-ring" /> : <ArrowUp size={16} />}
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
