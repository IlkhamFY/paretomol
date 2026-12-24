import { DOI, DOI_URL } from '../utils/citation';

interface LandingPageProps {
  onLoadExample?: (key: string) => void;
  onOpenSidebar?: () => void;
  onOpenParetoADMET?: () => void;
  onOpenPalette?: () => void;
}

/** Example sets offered on the ground floor, in the order a chemist meets them. */
const SETS: { key: string; label: string; note: string }[] = [
  { key: 'kinase', label: 'Kinase inhibitors', note: 'Marketed inhibitors' },
  { key: 'fda_approved', label: 'FDA approved drugs', note: 'Oral small molecules' },
  { key: 'statins', label: 'Statins', note: 'One congeneric series' },
  { key: 'cns_drugs', label: 'CNS drugs', note: 'Brain penetrant set' },
];

export default function LandingPage({ onLoadExample, onOpenSidebar, onOpenParetoADMET, onOpenPalette }: LandingPageProps) {
  return (
    <div className="h-full overflow-y-auto custom-scrollbar">
      <div className="px-6 md:px-10 lg:px-14 py-12 md:py-16">
        {/* Flush left, display scale, no centred dead half. */}
        <div className="grid-12">
          <h2 className="col-span-12 lg:col-span-9 text-[39px] md:text-[49px] lg:text-[61px] font-semibold leading-[1.02] tracking-[-0.02em] text-[var(--text-heading)]">
            Multi-objective molecule analysis
          </h2>
        </div>

        <div className="grid-12 mt-8 md:mt-10">
          <p className="col-span-12 md:col-span-7 lg:col-span-5 text-[20px] leading-[1.45] text-[var(--text)]">
            Paste SMILES, drop an SDF, or fetch a ChEMBL target. Pareto ranking,
            drug-likeness filters, ADMET predictions and 15 interactive views,
            entirely in your browser.
          </p>
          <dl className="col-span-12 md:col-span-5 lg:col-span-4 lg:col-start-9 mt-8 md:mt-0 border-t border-[var(--ink)] pt-3 text-[13px]">
            {[
              ['Molecules per session', 'up to 2,000'],
              ['ADMET endpoints', '41'],
              ['Analysis views', '15'],
              ['Data sent to a server', 'none'],
            ].map(([term, value], i, all) => (
              <div
                key={term}
                className={`flex justify-between gap-4 py-1.5 ${i < all.length - 1 ? 'border-b border-[var(--border-5)]' : ''}`}
              >
                <dt className="text-[var(--text2)]">{term}</dt>
                <dd className="font-mono text-[var(--text-heading)]">{value}</dd>
              </div>
            ))}
          </dl>
        </div>

        {/* Two actions, one of them primary. Nothing else competes. */}
        <div className="grid-12 mt-10">
          <div className="col-span-12 flex flex-wrap items-stretch gap-3">
            <button
              onClick={() => onLoadExample?.('kinase')}
              className="ctl px-6 bg-[var(--ink)] text-[var(--bg)] text-[16px] font-semibold hover:bg-[var(--accent)] transition-colors"
            >
              Load the example set
            </button>
            <button
              onClick={onOpenSidebar}
              className="ctl px-6 border border-[var(--ink)] text-[var(--text-heading)] text-[16px] font-semibold hover:bg-[var(--surface2)] transition-colors"
            >
              Paste SMILES or drop a file
            </button>
            {onOpenPalette && (
              <button
                onClick={onOpenPalette}
                className="ctl px-4 text-[13px] text-[var(--text2)] hover:text-[var(--text-heading)] transition-colors"
              >
                Search everything
                <kbd className="ml-2 font-mono text-[10px] border border-[var(--border-10)] px-1.5 py-0.5">Cmd K</kbd>
              </button>
            )}
          </div>
        </div>

        {/* Example sets read as an index, not as cards. */}
        <div className="grid-12 mt-14">
          <div className="col-span-12 md:col-span-7">
            <h3 className="text-[13px] text-[var(--text2)] border-b border-[var(--ink)] pb-2">Start from a set</h3>
            <ul>
              {SETS.map((s) => (
                <li key={s.key}>
                  <button
                    onClick={() => onLoadExample?.(s.key)}
                    className="ctl w-full justify-between gap-4 text-left border-b border-[var(--border-5)] group"
                  >
                    <span className="text-[16px] text-[var(--text-heading)] group-hover:text-[var(--accent-text)] transition-colors">{s.label}</span>
                    <span className="text-[13px] text-[var(--text2)]">{s.note}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="col-span-12 md:col-span-4 md:col-start-9 mt-10 md:mt-0">
            <h3 className="text-[13px] text-[var(--text2)] border-b border-[var(--ink)] pb-2">Reference</h3>
            <p className="mt-3 text-[13px] leading-[1.6] text-[var(--text)]">
              Yabbarov, I.; Vargas-Hernández, R. A. ParetoMol: a free web application
              for multi-objective pareto analysis of molecular safety and
              pharmacokinetics. <span className="italic">Digital Discovery</span> 2026,
              5 (10), 4231-4247.
            </p>
            <a
              href={DOI_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="ctl -ml-1 px-1 font-mono text-[13px] text-[var(--accent-text)] hover:underline"
            >
              doi:{DOI}
            </a>

            <h3 className="mt-8 text-[13px] text-[var(--text2)] border-b border-[var(--ink)] pb-2">ParetoADMET v0.1</h3>
            <button
              onClick={onOpenParetoADMET}
              className="ctl w-full justify-between gap-4 text-left border-b border-[var(--border-5)] group"
            >
              <span className="text-[16px] text-[var(--text-heading)] group-hover:text-[var(--accent-text)] transition-colors">TDC benchmark</span>
              <span className="font-mono text-[13px] text-[var(--text2)]">8 / 22 first place</span>
            </button>
          </div>
        </div>

        <div className="grid-12 mt-16">
          <p className="col-span-12 text-[13px] text-[var(--text2)]">
            100% client-side.{' '}
            <a href="https://github.com/IlkhamFY/paretomol" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-[var(--text-heading)]">Open source</a>
            {' · '}
            <a href="https://github.com/IlkhamFY/paretomol/blob/main/CONTRIBUTING.md" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-[var(--text-heading)]">Contribute</a>
          </p>
        </div>
      </div>
    </div>
  );
}
