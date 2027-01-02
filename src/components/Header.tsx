import { useState, useRef, useEffect } from 'react';
import {
  Download, FileText, MoreHorizontal, ChevronDown, Menu, X,
  Share2, Check, MessageSquare, Keyboard, Search, ExternalLink,
  Quote, FlaskConical, BookOpen, FileSpreadsheet, Presentation, Image, Database,
} from 'lucide-react';
import { VIEW_GROUPS, groupOfView } from '../utils/views';

const GitHubIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z"/>
  </svg>
);

interface HeaderProps {
  moleculeCount: number;
  activeTab?: string;
  onSelectTab?: (tab: string) => void;
  onReset?: () => void;
  onExportCSV?: () => void;
  onExportXLSX?: () => void;
  onExportSlide?: () => void;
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
  onOpenCopilot?: () => void;
  onOpenShortcuts?: () => void;
  sidebarOpen?: boolean;
  onToggleSidebar?: () => void;
}

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
const MOD_K_LABEL = IS_MAC ? '⌘K' : 'Ctrl K';

const BTN_GHOST_BASE =
  'inline-flex items-center justify-center gap-1.5 h-7 text-[12px] font-medium leading-none rounded-md text-[var(--text2)] hover:bg-[var(--surface2)] hover:text-[var(--text-heading)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)] transition-colors whitespace-nowrap shrink-0';

const BTN_GHOST = `${BTN_GHOST_BASE} px-2`;

const ICON_GHOST =
  'inline-flex items-center justify-center w-8 h-8 md:w-7 md:h-7 rounded-md text-[var(--text2)] hover:bg-[var(--surface2)] hover:text-[var(--text-heading)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)] transition-colors shrink-0';

export default function Header({
  moleculeCount, activeTab, onSelectTab, onReset, onExportCSV, onExportXLSX, onExportSlide, onExportJSON, onExportSDF, onExportSDFPareto,
  onExportFigure, onExportSummaryReport, onExportManifest, onShareURL, onCite,
  onDocs, onParetoADMET, onOpenPalette, onOpenCopilot, onOpenShortcuts,
  sidebarOpen, onToggleSidebar,
}: HeaderProps) {
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  const shareTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastViewByGroupRef = useRef<Record<string, string>>({});

  useEffect(() => {
    return () => {
      if (shareTimerRef.current) clearTimeout(shareTimerRef.current);
    };
  }, []);

  const handleShareClick = () => {
    onShareURL?.();
    setCopiedShare(true);
    if (shareTimerRef.current) clearTimeout(shareTimerRef.current);
    shareTimerRef.current = setTimeout(() => setCopiedShare(false), 1800);
  };

  useEffect(() => {
    if (activeTab) {
      lastViewByGroupRef.current[groupOfView(activeTab)] = activeTab;
    }
  }, [activeTab]);

  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOverflowOpen(false);
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) setExportOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (overflowOpen || moreOpen || exportOpen)) {
        e.stopPropagation();
        setOverflowOpen(false);
        setMoreOpen(false);
        setExportOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [overflowOpen, moreOpen, exportOpen]);

  const activeGroup = activeTab ? groupOfView(activeTab) : null;

  const exportGroups = [
    {
      label: 'Decks & spreadsheets',
      items: [
        { icon: <FileSpreadsheet size={13} />, label: 'Excel with structures', ext: 'XLSX', onClick: onExportXLSX },
        { icon: <Presentation size={13} />, label: 'One-slide Pareto deck', ext: 'PNG', onClick: onExportSlide },
        { icon: <Image size={13} />, label: 'Current figure', ext: 'PNG', onClick: onExportFigure },
      ],
    },
    {
      label: 'Data & structures',
      items: [
        { icon: <Database size={13} />, label: 'All properties', ext: 'CSV', onClick: onExportCSV },
        { icon: <Database size={13} />, label: 'Pareto-optimal set', ext: 'SDF', onClick: onExportSDFPareto },
        { icon: <Database size={13} />, label: 'All molecules', ext: 'SDF', onClick: onExportSDF },
        { icon: <FileText size={13} />, label: 'Full dataset', ext: 'JSON', onClick: onExportJSON },
      ],
    },
    {
      label: 'Reports',
      items: [
        { icon: <FileText size={13} />, label: 'Summary report', ext: 'MD', onClick: onExportSummaryReport },
        { icon: <FileText size={13} />, label: 'Reproducibility manifest', ext: 'JSON', onClick: onExportManifest },
      ],
    },
  ];

  const moreActions = [
    { icon: <Quote size={13} />, label: 'Cite', onClick: onCite },
    { icon: <FlaskConical size={13} />, label: 'ParetoADMET benchmark', onClick: onParetoADMET },
    { icon: <BookOpen size={13} />, label: 'Docs', onClick: onDocs },
    ...(onOpenShortcuts ? [{ icon: <Keyboard size={13} />, label: 'Keyboard shortcuts', hint: '?', onClick: onOpenShortcuts }] : []),
  ];

  const mobileActionGroups = [
    {
      label: 'Workspace',
      items: [
        ...(onOpenPalette ? [{ icon: <Search size={14} />, label: `Search (${MOD_K_LABEL})`, onClick: onOpenPalette }] : []),
        ...(onShareURL ? [{ icon: <Share2 size={14} />, label: 'Share link', onClick: onShareURL }] : []),
        ...(onOpenCopilot ? [{ icon: <MessageSquare size={14} />, label: 'AI Copilot', onClick: onOpenCopilot }] : []),
      ],
    },
    {
      label: 'Export',
      items: [
        { icon: <FileSpreadsheet size={14} />, label: 'Excel (.xlsx)', onClick: onExportXLSX },
        { icon: <Presentation size={14} />, label: 'One-slide deck (.png)', onClick: onExportSlide },
        { icon: <Image size={14} />, label: 'Figure (.png)', onClick: onExportFigure },
        { icon: <Download size={14} />, label: 'All properties (.csv)', onClick: onExportCSV },
        { icon: <Download size={14} />, label: 'Pareto-optimal (.sdf)', onClick: onExportSDFPareto },
        { icon: <Download size={14} />, label: 'All molecules (.sdf)', onClick: onExportSDF },
        { icon: <Download size={14} />, label: 'Dataset (.json)', onClick: onExportJSON },
        { icon: <FileText size={14} />, label: 'Summary report (.md)', onClick: onExportSummaryReport },
        { icon: <FileText size={14} />, label: 'Manifest (.json)', onClick: onExportManifest },
      ],
    },
    {
      label: 'Resources',
      items: [
        { icon: <Quote size={14} />, label: 'Cite', onClick: onCite },
        { icon: <FlaskConical size={14} />, label: 'ParetoADMET benchmark', onClick: onParetoADMET },
        { icon: <BookOpen size={14} />, label: 'Docs', onClick: onDocs },
        ...(onOpenShortcuts ? [{ icon: <Keyboard size={14} />, label: 'Shortcuts (?)', onClick: onOpenShortcuts }] : []),
      ],
    },
  ].filter((g) => g.items.length > 0);

  const mobileLandingActions = [
    { icon: <FlaskConical size={14} />, label: 'ParetoADMET', onClick: onParetoADMET },
    { icon: <BookOpen size={14} />, label: 'Docs', onClick: onDocs },
    ...(onOpenShortcuts ? [{ icon: <Keyboard size={14} />, label: 'Shortcuts (?)', onClick: onOpenShortcuts }] : []),
  ];

  return (
    <header
      className={`h-12 shrink-0 px-3 sm:px-4 md:px-5 border-b border-[var(--border-5)] bg-bg/90 backdrop-blur-md relative z-30 ${
        moleculeCount > 0
          ? 'flex items-center justify-between gap-2 lg:grid lg:grid-cols-[1fr_auto_1fr] lg:items-center lg:gap-3'
          : 'flex items-center justify-between gap-2'
      }`}
    >
      {/* Left: Mobile menu + clean brand */}
      <div className="flex items-center gap-2 min-w-0 shrink-0 lg:justify-self-start">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
          aria-expanded={sidebarOpen}
          className="md:hidden inline-flex items-center justify-center w-8 h-8 rounded-md text-[var(--text2)] hover:bg-[var(--surface2)] hover:text-[var(--text-heading)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)] transition-colors -ml-1"
          title={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
        >
          {sidebarOpen ? <X size={18} /> : <Menu size={18} />}
        </button>
        <button
          type="button"
          onClick={onReset}
          className="flex items-center gap-2 text-left px-1 -ml-1 h-7 rounded-md hover:bg-surface2/60 transition-colors whitespace-nowrap shrink-0"
          title="Reset to start"
        >
          <span className="text-[16px] font-semibold tracking-[-0.02em] leading-none">
            <span className="bg-gradient-to-r from-[var(--accent)] to-[var(--accent-fg)] bg-clip-text text-transparent">Pareto</span>
            <span className="text-[var(--logo-mol)]">Mol</span>
          </span>
        </button>
      </div>

      {/* Center: 6 clean borderless workspace tabs (desktop only when data is loaded) */}
      {moleculeCount > 0 && onSelectTab && (
        <nav
          aria-label="Workspace sections"
          className="hidden md:flex items-center justify-center h-full gap-0.5 lg:gap-1 lg:justify-self-center min-w-0"
        >
          {VIEW_GROUPS.map((grp) => {
            const isActive = grp.id === activeGroup;
            return (
              <button
                key={grp.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onSelectTab(lastViewByGroupRef.current[grp.id] ?? grp.defaultView)}
                className={`relative h-12 px-1.5 lg:px-2 xl:px-2.5 text-[12px] lg:text-[12.5px] xl:text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:text-[var(--text-heading)] ${
                  isActive
                    ? 'text-[var(--text-heading)]'
                    : 'text-[var(--text2)] hover:text-[var(--text)]'
                }`}
              >
                {grp.label}
                {isActive && (
                  <span className="absolute inset-x-1.5 lg:inset-x-2.5 bottom-0 h-[2px] rounded-t-full bg-[var(--accent2)]" />
                )}
              </button>
            );
          })}
        </nav>
      )}

      {/* Right: Calm ghost controls + ONE high-contrast primary pill (Export) */}
      <div className="flex items-center gap-1 shrink-0 lg:justify-self-end">
        {moleculeCount > 0 ? (
          <>
            <div className="hidden md:flex items-center gap-1">
              {onOpenPalette && (
                <button
                  type="button"
                  onClick={onOpenPalette}
                  className={`${BTN_GHOST_BASE} w-7 px-0 xl:w-auto xl:px-2`}
                  title={`Search views, sets and molecules (${MOD_K_LABEL})`}
                  aria-label="Search"
                >
                  <Search size={13} />
                  <kbd className="hidden xl:inline font-mono text-[10px] leading-none px-1 py-0.5 rounded bg-[var(--surface2)] border border-[var(--border-5)] text-[var(--text2)]">{MOD_K_LABEL}</kbd>
                </button>
              )}

              {onShareURL && (
                <button
                  type="button"
                  onClick={handleShareClick}
                  className={ICON_GHOST}
                  title={copiedShare ? 'Link copied' : 'Copy shareable link'}
                  aria-label={copiedShare ? 'Link copied' : 'Share link'}
                >
                  {copiedShare ? <Check size={14} className="text-[var(--accent2)]" /> : <Share2 size={14} />}
                </button>
              )}

              {onOpenCopilot && (
                <button
                  type="button"
                  onClick={onOpenCopilot}
                  className={`${BTN_GHOST_BASE} w-7 px-0 xl:w-auto xl:px-2`}
                  title="Open AI Copilot (c)"
                  aria-label="Open AI Copilot"
                >
                  <MessageSquare size={13} />
                  <span className="hidden xl:inline">AI</span>
                </button>
              )}

              {/* Primary Export pill */}
              <div className="relative ml-0.5" ref={exportRef}>
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={exportOpen}
                  onClick={() => { setExportOpen((o) => !o); setMoreOpen(false); }}
                  className="inline-flex items-center justify-center gap-1.5 h-7 px-2.5 rounded-md bg-[var(--text-heading)] text-[var(--bg)] hover:opacity-90 text-[12px] font-medium leading-none transition-opacity whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
                >
                  <Download size={13} />
                  <span>Export</span>
                  <ChevronDown size={11} className={`opacity-80 transition-transform duration-150 ${exportOpen ? 'rotate-180' : ''}`} />
                </button>
                {exportOpen && (
                  <div
                    role="menu"
                    className="absolute top-full right-0 mt-1.5 bg-[var(--surface)] surface-popover rounded-xl p-1 min-w-[248px] max-h-[calc(100vh-64px)] overflow-y-auto custom-scrollbar z-[60]"
                  >
                    {exportGroups.map((group, gi) => (
                      <div key={group.label} className={gi > 0 ? 'mt-1 pt-1 border-t border-[var(--border-5)]' : ''}>
                        <div className="px-2.5 py-1 text-[10px] uppercase tracking-[0.06em] font-medium text-text2/70">
                          {group.label}
                        </div>
                        {group.items.map((a) => (
                          <button
                            key={a.label}
                            type="button"
                            role="menuitem"
                            onClick={() => { a.onClick?.(); setExportOpen(false); }}
                            className="flex items-center justify-between gap-3 w-full h-8 px-2.5 text-[12px] text-[var(--text)] rounded-lg hover:bg-[var(--surface2)] transition-colors text-left whitespace-nowrap"
                          >
                            <span className="inline-flex items-center gap-2">
                              <span className="text-[var(--text2)]">{a.icon}</span>
                              <span>{a.label}</span>
                            </span>
                            <span className="font-mono text-[10px] text-[var(--text2)]">{a.ext}</span>
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <span className="h-3.5 w-px bg-[var(--border-10)] mx-1" />

              {/* Secondary links inside quiet overflow menu */}
              <div className="relative" ref={moreRef}>
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={moreOpen}
                  onClick={() => { setMoreOpen((o) => !o); setExportOpen(false); }}
                  className={ICON_GHOST}
                  title="More options"
                  aria-label="More options"
                >
                  <MoreHorizontal size={15} />
                </button>
                {moreOpen && (
                  <div
                    role="menu"
                    className="absolute top-full right-0 mt-1.5 bg-[var(--surface)] surface-popover rounded-xl p-1 min-w-[220px] max-h-[calc(100vh-64px)] overflow-y-auto custom-scrollbar z-[60]"
                  >
                    {moreActions.map((a) => (
                      <button
                        key={a.label}
                        type="button"
                        role="menuitem"
                        onClick={() => { a.onClick?.(); setMoreOpen(false); }}
                        className="flex items-center justify-between gap-2 w-full h-8 px-2.5 text-[12px] text-[var(--text)] rounded-lg hover:bg-[var(--surface2)] transition-colors text-left whitespace-nowrap"
                      >
                        <span className="inline-flex items-center gap-2">
                          <span className="text-[var(--text2)]">{a.icon}</span>
                          <span>{a.label}</span>
                        </span>
                        {'hint' in a && a.hint && (
                          <kbd className="font-mono text-[10px] text-[var(--text2)]">{a.hint}</kbd>
                        )}
                      </button>
                    ))}
                    <div className="my-1 border-t border-[var(--border-5)]" />
                    <a
                      role="menuitem"
                      href="https://github.com/IlkhamFY/paretomol"
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setMoreOpen(false)}
                      className="flex items-center justify-between gap-2 w-full h-8 px-2.5 text-[12px] text-[var(--text)] rounded-lg hover:bg-[var(--surface2)] transition-colors text-left whitespace-nowrap"
                    >
                      <span className="inline-flex items-center gap-2">
                        <span className="text-[var(--text2)]"><GitHubIcon /></span>
                        <span>GitHub repository</span>
                      </span>
                      <ExternalLink size={11} className="text-[var(--text2)]" />
                    </a>
                  </div>
                )}
              </div>
            </div>

            {/* Mobile search + overflow menu */}
            <div className="flex md:hidden items-center gap-1">
              {onOpenPalette && (
                <button
                  type="button"
                  onClick={onOpenPalette}
                  className={ICON_GHOST}
                  title={`Search (${MOD_K_LABEL})`}
                  aria-label="Search"
                >
                  <Search size={15} />
                </button>
              )}
              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={overflowOpen}
                  onClick={() => setOverflowOpen((o) => !o)}
                  className={ICON_GHOST}
                  aria-label="More actions"
                >
                  <MoreHorizontal size={16} />
                </button>
                {overflowOpen && (
                  <div
                    role="menu"
                    className="absolute top-full right-0 mt-1.5 bg-[var(--surface)] surface-popover rounded-xl p-1 min-w-[220px] max-h-[calc(100vh-64px)] overflow-y-auto custom-scrollbar z-[60]"
                  >
                    {mobileActionGroups.map((group, gi) => (
                      <div key={group.label} className={gi > 0 ? 'mt-1 pt-1 border-t border-[var(--border-5)]' : ''}>
                        <div className="px-2.5 py-1 text-[10px] uppercase tracking-[0.06em] font-medium text-text2/70">
                          {group.label}
                        </div>
                        {group.items.map((a) => (
                          <button
                            key={a.label}
                            type="button"
                            role="menuitem"
                            onClick={() => { a.onClick?.(); setOverflowOpen(false); }}
                            className="flex items-center gap-2 w-full h-8 px-2.5 text-[12px] text-[var(--text)] rounded-lg hover:bg-[var(--surface2)] transition-colors text-left whitespace-nowrap"
                          >
                            <span className="text-[var(--text2)]">{a.icon}</span>
                            <span>{a.label}</span>
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-1.5">
            <div className="hidden md:flex items-center gap-1.5">
              <button type="button" onClick={onParetoADMET} className={BTN_GHOST}>
                ParetoADMET
              </button>
              <button type="button" onClick={onDocs} className={BTN_GHOST}>
                Docs
              </button>
              {onOpenShortcuts && (
                <button
                  type="button"
                  onClick={onOpenShortcuts}
                  className={ICON_GHOST}
                  title="Keyboard shortcuts (?)"
                  aria-label="Keyboard shortcuts"
                >
                  <Keyboard size={14} />
                </button>
              )}
            </div>
            <a
              href="https://github.com/IlkhamFY/paretomol"
              target="_blank"
              rel="noopener noreferrer"
              className={ICON_GHOST}
              title="GitHub repository"
              aria-label="GitHub repository"
            >
              <GitHubIcon />
            </a>
            <div className="relative md:hidden" ref={menuRef}>
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={overflowOpen}
                onClick={() => setOverflowOpen((o) => !o)}
                className={ICON_GHOST}
                aria-label="More links"
              >
                <MoreHorizontal size={16} />
              </button>
              {overflowOpen && (
                <div
                  role="menu"
                  className="absolute top-full right-0 mt-1.5 bg-[var(--surface)] surface-popover rounded-xl p-1 min-w-[180px] max-h-[calc(100vh-64px)] overflow-y-auto custom-scrollbar z-[60]"
                >
                  {mobileLandingActions.map((a) => (
                    <button
                      key={a.label}
                      type="button"
                      role="menuitem"
                      onClick={() => { a.onClick?.(); setOverflowOpen(false); }}
                      className="flex items-center gap-2 w-full h-8 px-2.5 text-[12px] text-[var(--text)] rounded-lg hover:bg-[var(--surface2)] transition-colors text-left whitespace-nowrap"
                    >
                      <span className="text-[var(--text2)]">{a.icon}</span>
                      <span>{a.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
