import { useMemo, useState } from 'react';
import { Sun, Moon, X } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import logoLight from '../assets/paretoadmet_logo_light.svg';
import logoDark from '../assets/paretoadmet_logo_dark.svg';
import { ADMET_GROUPS, PARETOADMET_BENCHMARK, type AdmetGroup } from '../data/paretoadmetBenchmark';

interface ParetoADMETPageProps {
  onClose: () => void;
}

const CODE_URL = 'https://github.com/IlkhamFY/paretomol/tree/main/paretoadmet';
const HF_URL = 'https://huggingface.co/datasets/ilkhamfy/paretoadmet-predictions';

export default function ParetoADMETPage({ onClose }: ParetoADMETPageProps) {
  const { theme, toggleTheme } = useTheme();
  const [group, setGroup] = useState<AdmetGroup | 'All'>('All');
  const rows = useMemo(
    () => (group === 'All' ? PARETOADMET_BENCHMARK : PARETOADMET_BENCHMARK.filter((r) => r.group === group)),
    [group],
  );

  return (
    <div className="fixed inset-0 z-[100] bg-[var(--bg)] flex flex-col">
      <div className="flex items-center justify-between px-5 md:px-8 py-3 border-b border-[var(--ink)] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onClose}
            className="ctl-sm w-9 shrink-0 text-[var(--text2)] hover:text-[var(--text-heading)]"
            title="Close"
          >
            <X size={20} />
          </button>
          <img
            src={theme === 'dark' ? logoDark : logoLight}
            alt="ParetoADMET"
            className="h-6 md:h-7 w-auto"
          />
        </div>
        <button
          onClick={toggleTheme}
          className="ctl-sm w-9 text-[var(--text2)] border border-[var(--border-10)] hover:border-[var(--ink)] hover:text-[var(--text-heading)]"
          title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto custom-scrollbar">
        <div className="max-w-4xl mx-auto px-5 md:px-8 py-10 md:py-14">
          <h1 className="sr-only">ParetoADMET</h1>
          <p className="text-[20px] text-[var(--text)] leading-relaxed max-w-[62ch]">
            Three-stream ADMET prediction on the 22 Therapeutics Data Commons endpoints.
            Fine-tuned NV-KERMT-70M, MapLight v2 gradient-boosted trees and a frozen-KERMT residual MLP,
            combined by an out-of-fold simplex meta-learner.
          </p>

          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-y-6 sm:gap-x-6 mt-12 border-t border-[var(--ink)] pt-4">
            <Stat value="8 / 22" label="endpoints ranked first on TDC" />
            <Stat value="13 / 22" label="endpoints in the TDC top three" />
            <Stat value="22 / 22" label="endpoints ahead of ADMET-AI" />
          </dl>

          <section className="mt-12">
            <h2 className="text-[25px] font-semibold text-[var(--text-heading)] mb-3">Ensemble</h2>
            <p className="text-[13px] text-[var(--text2)] leading-relaxed max-w-2xl">
              Stream 1 fine-tunes NV-KERMT-70M-v2-1 per endpoint. Stream 2 trains CatBoost and LightGBM
              on MapLight v2 features plus out-of-fold KERMT embeddings. Stream 3 fits a residual MLP
              on frozen KERMT embeddings with Bemis-Murcko scaffold cross-validation. Blend weights
              and the prediction transform are chosen only on scaffold out-of-fold predictions.
              No test label enters model or weight selection.
            </p>
          </section>

          <section className="mt-12">
            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 mb-4">
              <div>
                <h2 className="text-[25px] font-semibold text-[var(--text-heading)]">TDC ADMET benchmark</h2>
                <p className="text-[13px] text-[var(--text2)] mt-1">
                  Mean ± standard deviation over five TDC seeds. Lower MAE is better, and higher AUROC, AUPRC and Spearman are better.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 mb-4">
              {(['All', ...ADMET_GROUPS] as const).map((g) => (
                <button
                  key={g}
                  onClick={() => setGroup(g)}
                  aria-pressed={group === g}
                  className={`ctl-sm px-2.5 text-[13px] ${
                    group === g
                      ? 'bg-[var(--ink)] text-[var(--bg)]'
                      : 'text-[var(--text2)] hover:text-[var(--text-heading)]'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left border-collapse">
                <thead>
                  <tr className="border-y border-[var(--ink)]">
                    <th className="px-3 py-2 text-[13px] font-semibold text-[var(--text-heading)]">Group</th>
                    <th className="px-3 py-2 text-[13px] font-semibold text-[var(--text-heading)]">Endpoint</th>
                    <th className="px-3 py-2 text-[13px] font-semibold text-[var(--text-heading)]">Metric</th>
                    <th className="px-3 py-2 text-[13px] font-semibold text-[var(--text-heading)]">ParetoADMET</th>
                    <th className="px-3 py-2 text-[13px] font-semibold text-[var(--text-heading)]">ADMET-AI</th>
                    <th className="px-3 py-2 text-[13px] font-semibold text-[var(--text-heading)] text-right">TDC rank</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const top = row.tdcRank <= 3;
                    return (
                      <tr key={row.endpoint} className="border-b border-[var(--border-5)] last:border-0">
                        <td className="px-3 py-2 text-[13px] text-[var(--text2)] whitespace-nowrap">{row.group}</td>
                        <td className="px-3 py-2 text-[13px] text-[var(--text)] whitespace-nowrap">{row.label}</td>
                        <td className="px-3 py-2 text-[13px] text-[var(--text2)]">{row.metric}</td>
                        <td className={`px-3 py-2 text-[13px] tabular-nums whitespace-nowrap ${top ? 'font-semibold text-[var(--text-heading)]' : 'text-[var(--text)]'}`}>
                          {row.paretoAdmet}
                        </td>
                        <td className="px-3 py-2 text-[13px] tabular-nums text-[var(--text2)] whitespace-nowrap">{row.admetAi}</td>
                        <td className={`px-3 py-2 text-[13px] tabular-nums text-right ${top ? 'font-semibold text-[var(--accent-text)]' : 'text-[var(--text2)]'}`}>
                          {row.tdcRank}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-[10px] text-[var(--text2)] mt-2">
              Rank is the position of ParetoADMET among TDC leaderboard entries plus itself. Scores and ranks in bold are in the top three.
            </p>
          </section>

          <section className="mt-12">
            <h2 className="text-[25px] font-semibold text-[var(--text-heading)] mb-3">Code and predictions</h2>
            <ul className="space-y-2 text-[13px]">
              <li>
                <a href={CODE_URL} target="_blank" rel="noopener noreferrer" className="text-[var(--text)] underline underline-offset-2 hover:text-[var(--accent-text)]">
                  Code and scripts
                </a>
                <span className="text-[var(--text2)]"> on GitHub</span>
              </li>
              <li>
                <a href={HF_URL} target="_blank" rel="noopener noreferrer" className="text-[var(--text)] underline underline-offset-2 hover:text-[var(--accent-text)]">
                  Hugging Face dataset
                </a>
                <span className="text-[var(--text2)]"> with 81,895 test predictions across 22 endpoints and 5 seeds</span>
              </li>
            </ul>
          </section>

          <p className="mt-10 text-[13px] text-[var(--text2)] leading-relaxed max-w-2xl">
            Live ADMET predictions inside ParetoMol continue to run on admet-ai-api while the full 22-endpoint ParetoADMET weights are prepared for release.
          </p>

          <div className="border-t border-[var(--border-10)] pt-8 mt-12 text-[13px] text-[var(--text-dim)] text-center space-x-2">
            <span>ParetoADMET</span>
            <span>·</span>
            <a href="https://paretomol.com" className="hover:text-[var(--text2)] transition-colors">ParetoMol</a>
            <span>·</span>
            <a href={CODE_URL} target="_blank" rel="noopener noreferrer" className="hover:text-[var(--text2)] transition-colors">GitHub</a>
          </div>
        </div>
      </div>
    </div>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <dt className="sr-only">{label}</dt>
      <dd className="text-[39px] leading-none font-semibold text-[var(--text-heading)] tabular-nums">{value}</dd>
      <p className="text-[13px] text-[var(--text2)] mt-2 max-w-[28ch]">{label}</p>
    </div>
  );
}
