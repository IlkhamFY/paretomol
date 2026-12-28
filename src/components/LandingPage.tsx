import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { BIBTEX } from '../utils/citation';
import Mol3DViewer from './Mol3DViewer';
import { fetchConformer, peekConformer } from '../utils/conformerCache';

interface LandingPageProps {
  onLoadExample?: (key: string) => void;
  onLoadFlagship?: () => void;
  onFocusInput?: () => void;
  onOpenParetoADMET?: () => void;
}

const HERO_SMILES = [
  'C#Cc1cccc(Nc2ncnc3cc(OCCOC)c(OCCOC)cc23)c1',
  'C=CC(=O)Nc1cc(Nc2nccc(-c3cn(C)c4ccccc34)n2)c(OC)cc1N(C)CCN(C)C',
  'CC(C)c1c(C(=O)Nc2ccccc2)c(-c2ccccc2)c(-c2ccc(F)cc2)n1CC[C@@H](O)C[C@@H](O)CC(=O)O',
  'Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1Nc1nccc(-c2cccnc2)n1',
  'COc1cc2ncnc(Nc3ccc(F)c(Cl)c3)c2cc1OCCCN1CCOCC1',
] as const;

const CYCLE_MS = 6500;
const FADE_MS = 450;

function nextReadyIndex(current: number): number {
  const order = HERO_SMILES.map((_, step) => (current + 1 + step) % HERO_SMILES.length);
  return order.find((i) => peekConformer(HERO_SMILES[i]) !== undefined) ?? current;
}

const VALUE_PILLARS = [
  {
    title: 'Private by architecture',
    body: 'RDKit WASM runs locally in your tab. Evaluate proprietary series without sending structures to a server.',
  },
  {
    title: 'One workspace, zero glue',
    body: 'Pareto fronts, MPO, BOILED-Egg, scaffolds, cliffs, and 3D conformers without switching tools.',
  },
  {
    title: 'Grounded in real benchmarks',
    body: 'Compare against 1,276 FDA oral drugs, fetch live ChEMBL assays, and export SVG, SDF, or CSV.',
  },
] as const;

export default function LandingPage({
  onLoadExample,
  onLoadFlagship,
  onOpenParetoADMET,
}: LandingPageProps) {
  const preloadWorkspace = () => {
    void import('../data/flagship_egfr');
    void import('./views/ParetoView');
  };

  useEffect(() => {
    const timer = setTimeout(preloadWorkspace, 1500);
    return () => clearTimeout(timer);
  }, []);

  const [heroIdx, setHeroIdx] = useState(0);
  const [fading, setFading] = useState(false);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function prefetch() {
      await fetchConformer(HERO_SMILES[0]);
      for (const smi of HERO_SMILES.slice(1)) {
        if (cancelled) return;
        await fetchConformer(smi);
      }
    }
    void prefetch();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (paused) return;
    let fadeTimer: ReturnType<typeof setTimeout> | null = null;
    const interval = setInterval(() => {
      const target = nextReadyIndex(heroIdx);
      if (target === heroIdx) return;
      setFading(true);
      fadeTimer = setTimeout(() => {
        setHeroIdx(target);
        setFading(false);
      }, FADE_MS);
    }, CYCLE_MS);
    return () => {
      clearInterval(interval);
      if (fadeTimer) clearTimeout(fadeTimer);
    };
  }, [paused, heroIdx]);

  return (
    <div className="flex flex-col items-center justify-center min-h-full px-6 pt-4 pb-28 sm:py-5 animate-fade-in">
      <div className="max-w-[760px] w-full text-center">
        {/* Frameless auto-cycling 3D molecule showcase */}
        <div
          className="relative max-w-md mx-auto mb-2"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
        >
          <div
            className="pointer-events-none absolute inset-x-10 inset-y-4 rounded-full blur-3xl opacity-20"
            style={{ background: 'radial-gradient(circle, var(--accent2) 0%, transparent 70%)' }}
          />
          <div
            className={`relative z-10 transition-[opacity,transform,filter] duration-[450ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${fading ? 'opacity-0 scale-[0.96] blur-[2px]' : 'opacity-100 scale-100 blur-0'}`}
          >
            <Mol3DViewer smiles={HERO_SMILES[heroIdx]} height={164} frameless hideControls />
          </div>
          <div className="relative z-10 flex items-center justify-center gap-1.5 mt-0.5">
            {HERO_SMILES.map((smi, idx) => (
              <button
                key={smi}
                type="button"
                aria-label={`Show flagship molecule ${idx + 1}`}
                aria-pressed={heroIdx === idx}
                onClick={() => {
                  if (idx === heroIdx) return;
                  setFading(true);
                  setTimeout(() => {
                    setHeroIdx(idx);
                    setFading(false);
                  }, FADE_MS / 2);
                }}
                className={`h-1.5 rounded-full transition-all duration-200 ${
                  heroIdx === idx
                    ? 'w-4 bg-[var(--accent2)]'
                    : 'w-1.5 bg-[var(--border-20)] hover:bg-[var(--text2)]'
                }`}
              />
            ))}
          </div>
        </div>

        <h1 className="text-[30px] sm:text-[38px] font-semibold text-[var(--text-heading)] tracking-[-0.032em] leading-[1.08] max-w-[560px] mx-auto">
          Decide which molecules to synthesize next.
        </h1>

        <p className="text-[13.5px] sm:text-[14.5px] text-[var(--text2)] leading-relaxed mt-3 max-w-[520px] mx-auto">
          Balance potency, ADMET liability, scaffolds, and activity cliffs in one workspace. Runs locally via RDKit WASM. No uploads, no login.
        </p>

        <div className="flex items-center justify-center mt-5">
          <button
            type="button"
            onMouseEnter={preloadWorkspace}
            onFocus={preloadWorkspace}
            onClick={() => (onLoadFlagship ? onLoadFlagship() : onLoadExample?.('kinase'))}
            className="inline-flex items-center justify-center gap-2 h-10 px-6 rounded-lg bg-[var(--text-heading)] text-[var(--bg)] hover:opacity-90 text-[13px] font-medium transition-opacity"
          >
            <span>Try with EGFR leads</span>
            <ArrowRight size={14} />
          </button>
        </div>

        {/* Minimalist 3-column editorial value strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 mt-7 pt-6 border-t border-[var(--border-5)] text-left">
          {VALUE_PILLARS.map((pillar) => (
            <div key={pillar.title} className="space-y-1.5">
              <h2 className="text-[13px] font-medium text-[var(--text-heading)] tracking-[-0.01em]">
                {pillar.title}
              </h2>
              <p className="text-[12px] text-[var(--text2)] leading-relaxed">
                {pillar.body}
              </p>
            </div>
          ))}
        </div>

        {/* Quiet proof and citation row */}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1.5 text-[11px] text-[var(--text2)]">
          <span className="whitespace-nowrap">1,276 FDA drugs</span>
          <span className="text-[var(--border-20)]" aria-hidden="true">·</span>
          <span className="whitespace-nowrap">41 ADMET endpoints</span>
          {onOpenParetoADMET && (
            <>
              <span className="text-[var(--border-20)]" aria-hidden="true">·</span>
              <button
                type="button"
                onClick={onOpenParetoADMET}
                className="whitespace-nowrap hover:text-[var(--text-heading)] transition-colors underline underline-offset-4 decoration-[var(--border-20)]"
              >
                ParetoADMET v0.1
              </button>
            </>
          )}
          <span className="text-[var(--border-20)]" aria-hidden="true">·</span>
          <a
            href="https://doi.org/10.1039/d6dd00366d"
            target="_blank"
            rel="noopener noreferrer"
            className="whitespace-nowrap hover:text-[var(--text-heading)] transition-colors"
            title={BIBTEX}
          >
            Digital Discovery (2026)
          </a>
          <span className="text-[var(--border-20)]" aria-hidden="true">·</span>
          <a
            href="https://github.com/IlkhamFY/paretomol"
            target="_blank"
            rel="noopener noreferrer"
            className="whitespace-nowrap hover:text-[var(--text-heading)] transition-colors"
          >
            MIT License
          </a>
        </div>
      </div>
    </div>
  );
}
