import { useState, useRef, useEffect } from 'react';
import { Menu, X, Sun, Moon, Search } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';

const GitHubIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z"/>
  </svg>
);

interface HeaderProps {
  moleculeCount: number;
  onReset?: () => void;
  onExportCSV?: () => void;
  onExportJSON?: () => void;
  onExportSDF?: () => void;
  onExportSDFPareto?: () => void;
  onExportFigure?: () => void;
  onExportSummaryReport?: () => void;
  onExportManifest?: () => void;
  onShareURL?: () => void;
  onCite?: () => void;
  onDocs?: () => void;
  onParetoADMET?: () => void;
  onOpenPalette?: () => void;
  sidebarOpen?: boolean;
  onToggleSidebar?: () => void;
}

export default function Header({
  moleculeCount, onReset, onExportCSV, onExportJSON, onExportSDF, onExportSDFPareto,
  onExportFigure, onExportSummaryReport, onExportManifest, onShareURL, onCite, onDocs,
  onParetoADMET, onOpenPalette, sidebarOpen, onToggleSidebar,
}: HeaderProps) {
  const [menuOpen, setMenuOpen] = useState<'export' | 'more' | null>(null);
  const barRef = useRef<HTMLElement>(null);
  const { theme, toggleTheme } = useTheme();

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setMenuOpen(null);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const exportActions = [
    { label: 'Figure (PNG)', onClick: onExportFigure },
    { label: 'CSV', onClick: onExportCSV },
    { label: 'SDF, Pareto front only', onClick: onExportSDFPareto },
    { label: 'SDF, all molecules', onClick: onExportSDF },
    { label: 'JSON', onClick: onExportJSON },
    { label: 'Reproducibility manifest', onClick: onExportManifest },
    { label: 'Summary report (Markdown)', onClick: onExportSummaryReport },
  ].filter((a) => a.onClick);

  const moreActions = [
    { label: 'Copy share link', onClick: onShareURL },
    { label: 'Copy citation', onClick: onCite },
    { label: 'ParetoADMET', onClick: onParetoADMET },
    { label: 'Docs', onClick: onDocs },
  ].filter((a) => a.onClick);

  const quiet = 'ctl-sm px-3 text-[13px] text-[var(--text2)] hover:text-[var(--text-heading)] transition-colors';

  return (
    <header ref={barRef} className="flex items-center justify-between gap-3 px-5 md:px-8 border-b border-[var(--ink)] relative">
      <div className="flex items-center gap-3 min-w-0">
        <button
          onClick={onToggleSidebar}
          className="ctl md:hidden w-11 -ml-3 text-[var(--text2)] hover:text-[var(--text-heading)] transition-colors"
          aria-label={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
        >
          {sidebarOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
        <button onClick={onReset} className="ctl gap-3 text-left" title="Back to the start">
          <h1 className="text-[20px] font-semibold tracking-[-0.02em] leading-none text-[var(--text-heading)]">
            ParetoMol
          </h1>
          <span className="hidden sm:block h-4 w-px bg-[var(--border-10)]" />
          <span className="hidden sm:inline text-[13px] text-[var(--text2)] leading-none">
            Multi-objective molecule analysis
          </span>
        </button>
      </div>

      <div className="flex items-center">
        {onOpenPalette && (
          <button onClick={onOpenPalette} className={`${quiet} gap-2`} title="Search views, sets and molecules">
            <Search size={14} />
            <kbd className="hidden lg:inline font-mono text-[10px] border border-[var(--border-10)] px-1.5 py-0.5">Cmd K</kbd>
          </button>
        )}

        {moleculeCount > 0 && exportActions.length > 0 && (
          <div className="relative">
            <button
              onClick={() => setMenuOpen((m) => (m === 'export' ? null : 'export'))}
              aria-expanded={menuOpen === 'export'}
              className={quiet}
            >
              Export
            </button>
            {menuOpen === 'export' && (
              <div className="absolute top-full right-0 z-50 min-w-[220px] bg-[var(--bg)] border border-[var(--ink)] py-1">
                {exportActions.map((a) => (
                  <button
                    key={a.label}
                    onClick={() => { a.onClick?.(); setMenuOpen(null); }}
                    className="ctl-sm w-full justify-start px-3 text-[13px] text-[var(--text)] hover:bg-[var(--surface2)] text-left"
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="relative sm:hidden">
          <button
            onClick={() => setMenuOpen((m) => (m === 'more' ? null : 'more'))}
            aria-expanded={menuOpen === 'more'}
            className={quiet}
          >
            More
          </button>
          {menuOpen === 'more' && (
            <div className="absolute top-full right-0 z-50 min-w-[200px] bg-[var(--bg)] border border-[var(--ink)] py-1">
              {moreActions.map((a) => (
                <button
                  key={a.label}
                  onClick={() => { a.onClick?.(); setMenuOpen(null); }}
                  className="ctl-sm w-full justify-start px-3 text-[13px] text-[var(--text)] hover:bg-[var(--surface2)] text-left"
                >
                  {a.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="hidden sm:flex items-center">
          {moleculeCount > 0 && onShareURL && (
            <button onClick={onShareURL} className={quiet}>Share</button>
          )}
          <button onClick={onCite} className={quiet}>Cite</button>
          <button onClick={onParetoADMET} className={quiet}>ParetoADMET</button>
          <button onClick={onDocs} className={quiet}>Docs</button>
          <a
            href="https://github.com/IlkhamFY/paretomol"
            target="_blank"
            rel="noopener noreferrer"
            className={`${quiet} gap-2`}
          >
            <GitHubIcon /> <span className="hidden lg:inline">GitHub</span>
          </a>
        </div>

        <button
          onClick={toggleTheme}
          className="ctl-sm w-10 text-[var(--text2)] hover:text-[var(--text-heading)] transition-colors"
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        </button>
      </div>
    </header>
  );
}
