import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import logoDark from '../assets/paretoadmet_logo_dark.svg';
import { ADMET_GROUPS, PARETOADMET_BENCHMARK, type AdmetGroup } from '../data/paretoadmetBenchmark';

interface ParetoADMETPageProps {
  onClose: () => void;
}

const CODE_URL = 'https://github.com/IlkhamFY/paretomol';
const HF_URL = 'https://huggingface.co/datasets/ilkhamfy/paretoadmet-predictions';

export default function ParetoADMETPage({ onClose }: ParetoADMETPageProps) {
  const [group, setGroup] = useState<AdmetGroup | 'All'>('All');
  const rows = useMemo(
    () => (group === 'All' ? PARETOADMET_BENCHMARK : PARETOADMET_BENCHMARK.filter((r) => r.group === group)),
    [group],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[100] bg-[var(--bg)] flex flex-col">
      <div className="h-12 flex items-center justify-between px-4 md:px-6 border-b border-[var(--border-5)] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={logoDark}
            alt="ParetoADMET"
            className="h-6 md:h-7 w-auto"
          />
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors shrink-0"
          title="Close (Esc)"
          aria-label="Close ParetoADMET"
        >
          <X size={16} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto custom-scrollbar">
        <div className="max-w-4xl mx-auto px-5 md:px-8 py-10 md:py-14">
          <p className="text-[11px] tracking-[0.14em] uppercase text-[var(--text2)] mb-3">ParetoADMET (SOTA) · hybrid TDC ADMET</p>
          <h1 className="sr-only">ParetoADMET</h1>
          <p className="text-[15px] md:text-[16px] text-[var(--text)] leading-relaxed max-w-2xl">
            State-of-the-art multi-stream ensemble for ADMET prediction across 22 Therapeutics Data Commons endpoints,
            evaluated over five Bemis-Murcko scaffold seeds.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-10">
            <Stat value="8 / 22" label="TDC #1 endpoints" />
            <Stat value="13 / 22" label="TDC Top-3 endpoints" />
            <Stat value="22 / 22" label="ahead of ADMET-AI" />
          </div>

          <section className="mt-12">
            <h2 className="text-[15px] font-semibold text-[var(--text-heading)] mb-3">Validation</h2>
            <p className="text-[13px] text-[var(--text2)] leading-relaxed max-w-2xl">
              Combines complementary graph neural network and descriptor-based models using scaffold out-of-fold
              meta-learning. Blend weights and calibration transforms are selected exclusively on out-of-fold
              validation splits; no test label enters model or weight selection.
            </p>
          </section>

          <section className="mt-12">
            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 mb-4">
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--text-heading)]">TDC ADMET benchmark</h2>
                <p className="text-[12px] text-[var(--text2)] mt-1">
                  Mean ± standard deviation over five TDC seeds. Lower MAE is better; higher AUROC, AUPRC, and Spearman are better.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 mb-4">
              {(['All', ...ADMET_GROUPS] as const).map((g) => (
                <button
                  key={g}
                  onClick={() => setGroup(g)}
                  className={`h-7 px-2.5 text-[11px] font-medium rounded-md border transition-all duration-150 ${
                    group === g
                      ? 'bg-[var(--surface2)] border-[var(--border-20)] text-[var(--accent-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]'
                      : 'border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text)] hover:border-[var(--border-20)]'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>

            <div className="overflow-x-auto border border-[var(--border-10)] rounded-lg">
              <table className="w-full min-w-[640px] text-left">
                <thead>
                  <tr className="border-b border-[var(--border-10)] bg-[var(--surface2)]">
                    <th className="px-3 py-2.5 text-[11px] font-medium text-[var(--text2)]">Group</th>
                    <th className="px-3 py-2.5 text-[11px] font-medium text-[var(--text2)]">Endpoint</th>
                    <th className="px-3 py-2.5 text-[11px] font-medium text-[var(--text2)]">Metric</th>
                    <th className="px-3 py-2.5 text-[11px] font-medium text-[var(--text2)]">ParetoADMET</th>
                    <th className="px-3 py-2.5 text-[11px] font-medium text-[var(--text2)]">ADMET-AI</th>
                    <th className="px-3 py-2.5 text-[11px] font-medium text-[var(--text2)] text-right">TDC rank</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const top = row.tdcRank <= 3;
                    return (
                      <tr key={row.endpoint} className="border-b border-[var(--border-5)] last:border-0">
                        <td className="px-3 py-2 text-[12px] text-[var(--text2)] whitespace-nowrap">{row.group}</td>
                        <td className="px-3 py-2 text-[12px] text-[var(--text)] whitespace-nowrap">{row.label}</td>
                        <td className="px-3 py-2 text-[12px] text-[var(--text2)]">{row.metric}</td>
                        <td className={`px-3 py-2 text-[12px] tabular-nums whitespace-nowrap ${top ? 'font-semibold text-[var(--text-heading)]' : 'text-[var(--text)]'}`}>
                          {row.paretoAdmet}
                        </td>
                        <td className="px-3 py-2 text-[12px] tabular-nums text-[var(--text2)] whitespace-nowrap">{row.admetAi}</td>
                        <td className={`px-3 py-2 text-[12px] tabular-nums text-right ${top ? 'font-semibold text-[var(--accent-fg)]' : 'text-[var(--text2)]'}`}>
                          {row.tdcRank}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-[var(--text2)] mt-2">
              Rank is the position of ParetoADMET among TDC leaderboard entries plus itself. Bold scores and ranks mark the top three.
            </p>
          </section>

          <section className="mt-12">
            <h2 className="text-[15px] font-semibold text-[var(--text-heading)] mb-3">Resources and predictions</h2>
            <ul className="space-y-2 text-[13px]">
              <li>
                <a href={CODE_URL} target="_blank" rel="noopener noreferrer" className="text-[var(--text)] underline underline-offset-2 hover:text-[var(--accent2)]">
                  ParetoMol on GitHub
                </a>
                <span className="text-[var(--text2)]"> (source repository)</span>
              </li>
              <li>
                <a href={HF_URL} target="_blank" rel="noopener noreferrer" className="text-[var(--text)] underline underline-offset-2 hover:text-[var(--accent2)]">
                  Hugging Face dataset
                </a>
                <span className="text-[var(--text2)]"> with 81,895 test predictions across 22 endpoints and 5 seeds</span>
              </li>
            </ul>
          </section>

          <p className="mt-10 text-[12px] text-[var(--text2)] leading-relaxed max-w-2xl">
            Live predictions inside ParetoMol run in hybrid ParetoADMET (SOTA) mode: the fine-tuned oral model serves HIA, BBB, Pgp, and bioavailability while ADMET-AI fills the remaining endpoints until full 22-endpoint ParetoADMET weights launch.
          </p>

          <div className="border-t border-[var(--border-5)] pt-8 mt-12 text-[12px] text-text2/50 text-center space-x-2">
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
    <div className="border border-[var(--border-10)] rounded-lg px-4 py-4 bg-[var(--surface)]">
      <div className="text-[22px] font-semibold tracking-tight text-[var(--text-heading)] tabular-nums">{value}</div>
      <div className="text-[12px] text-[var(--text2)] mt-1">{label}</div>
    </div>
  );
}
