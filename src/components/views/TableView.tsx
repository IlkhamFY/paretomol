import React, { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Plus, X } from 'lucide-react';
import type { Molecule, FormulaColumn, ParetoObjective } from '../../utils/types';
import { PROPERTIES, DRUG_FILTERS } from '../../utils/types';
import { validateFormula, parseFormula } from '../../utils/formula';
import {
  computeMpoScores,
  MPO_PROFILE_META,
  type MpoBand,
  type MpoProfileId,
} from '../../utils/mpoScore';

const MPO_BAND_COLORS: Record<MpoBand, string> = {
  pass: 'var(--status-pass)',
  warn: 'var(--status-warn)',
  fail: 'var(--status-fail)',
  missing: 'var(--text2)',
};

const MPO_BAND_BG: Record<MpoBand, string> = {
  pass: 'var(--status-pass-bg)',
  warn: 'var(--status-warn-bg)',
  fail: 'var(--status-fail-bg)',
  missing: 'transparent',
};

const PAGE_SIZE = 100; // rows per page — keeps DOM small

type SortState = { key: string; dir: 1 | -1 } | null;

function SortIndicator({ active, dir }: { active: boolean; dir: 1 | -1 }) {
  if (!active) return <span className="ml-1 opacity-20 text-[10px]">⇅</span>;
  return <span className="ml-1 text-[var(--accent-fg)] text-[10px]">{dir === 1 ? '▲' : '▼'}</span>;
}

function TableView({ molecules, selectedMolIdx, setSelectedMolIdx, hoveredMolIdx, onHoverMolecule, customPropNames = [], formulaColumns, setFormulaColumns, paretoObjectives = [] }: { molecules: Molecule[]; selectedMolIdx: number | null; setSelectedMolIdx?: (idx: number | null) => void; hoveredMolIdx?: number | null; onHoverMolecule?: (idx: number | null) => void; customPropNames?: string[]; formulaColumns?: FormulaColumn[]; setFormulaColumns?: (cols: FormulaColumn[]) => void; paretoObjectives?: ParetoObjective[] }) {
  const [activeFilters, setActiveFilters] = useState<Set<string>>(new Set(Object.keys(DRUG_FILTERS)));
  const [sort, setSort] = useState<SortState>(null);
  const [page, setPage] = useState(0);
  const [nameSearch, setNameSearch] = useState('');
  const [showFormulaModal, setShowFormulaModal] = useState(false);
  const [formulaName, setFormulaName] = useState('');
  const [formulaExpr, setFormulaExpr] = useState('');
  const [formulaError, setFormulaError] = useState<string | null>(null);
  const [mpoProfile, setMpoProfile] = useState<MpoProfileId>('oral');
  const [mpoHover, setMpoHover] = useState<{ idx: number; rect: { left: number; top: number; bottom: number; width: number } } | null>(null);

  const mpoScores = useMemo(
    () => computeMpoScores(molecules, mpoProfile, paretoObjectives),
    [molecules, mpoProfile, paretoObjectives],
  );
  const mpoIndexByMol = useMemo(() => {
    const map = new Map<Molecule, number>();
    molecules.forEach((m, i) => map.set(m, i));
    return map;
  }, [molecules]);

  const toggleFilter = (name: string) => {
    setActiveFilters(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  // Three-click cycle: none → asc → desc → none
  const handleSort = (key: string) => {
    setSort(prev => {
      if (!prev || prev.key !== key) return { key, dir: 1 };
      if (prev.dir === 1) return { key, dir: -1 };
      return null; // third click clears
    });
    setPage(0);
  };

  const searchLower = nameSearch.toLowerCase();

  const sortedMolecules = useMemo(() => {
    let list = [...molecules];
    // Apply name search filter
    if (searchLower) {
      list = list.filter(m => m.name.toLowerCase().includes(searchLower));
    }
    if (!sort) return list;
    const { key, dir } = sort;
    const isCustom = customPropNames.includes(key);
    return list.sort((a, b) => {
      if (key === 'paretoRank') {
        const rA = a.paretoRank;
        const rB = b.paretoRank;
        if (rA === null && rB === null) return 0;
        if (rA === null) return 1;
        if (rB === null) return -1;
        return (rA - rB) * dir;
      }
      if (key === 'mpo') {
        const idxA = mpoIndexByMol.get(a) ?? -1;
        const idxB = mpoIndexByMol.get(b) ?? -1;
        const sA = idxA >= 0 ? mpoScores[idxA]?.score : null;
        const sB = idxB >= 0 ? mpoScores[idxB]?.score : null;
        if (sA === null && sB === null) return 0;
        if (sA === null) return 1;
        if (sB === null) return -1;
        return (sA - sB) * dir;
      }
      if (isCustom) {
        const cA = a.customProps[key];
        const cB = b.customProps[key];
        const okA = typeof cA === 'number' && Number.isFinite(cA);
        const okB = typeof cB === 'number' && Number.isFinite(cB);
        if (!okA && !okB) return 0;
        if (!okA) return 1;
        if (!okB) return -1;
        return (cA - cB) * dir;
      }
      const vA = a.props[key as keyof Molecule['props']] as number;
      const vB = b.props[key as keyof Molecule['props']] as number;
      return (vA - vB) * dir;
    });
  }, [molecules, sort, customPropNames, searchLower, mpoIndexByMol, mpoScores]);

  const pageCount = Math.ceil(sortedMolecules.length / PAGE_SIZE);
  const visibleRows = sortedMolecules.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const filterCols = Array.from(activeFilters);

  const thClass = (key: string) =>
    `px-2.5 py-2 font-medium cursor-pointer select-none whitespace-nowrap hover:text-[var(--text-heading)] transition-colors ${sort?.key === key ? 'text-[var(--text-heading)]' : ''}`;

  return (
    <div className="space-y-3">
      {/* Filters & MPO profile row */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[11px] text-[var(--text2)] py-1 mr-0.5">Show filters:</span>
          {Object.entries(DRUG_FILTERS).map(([fname, fdef]) => (
            <button
              key={fname}
              onClick={() => toggleFilter(fname)}
              className={`h-7 px-2.5 text-[11px] rounded-md border transition-colors ${
                activeFilters.has(fname)
                  ? 'bg-[var(--status-pass-bg)] border-status-pass/30 text-[var(--status-pass)]'
                  : 'bg-[var(--surface2)] border-[var(--border-5)] text-[var(--text2)] hover:border-[var(--border-20)] hover:text-[var(--text)]'
              }`}
            >
              {(fdef as { label: string }).label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] text-[var(--text2)]">MPO:</span>
          <div className="inline-flex items-center h-7 p-0.5 rounded-md bg-[var(--bg)] border border-[var(--border-10)]" role="group" aria-label="MPO desirability profile">
            {([
              ['off', 'Off'],
              ['oral', 'Oral'],
              ['cns', 'CNS'],
              ['objectives', 'Active'],
            ] as const).map(([id, label]) => {
              const active = mpoProfile === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setMpoProfile(id);
                    setMpoHover(null);
                    if (id === 'off' && sort?.key === 'mpo') setSort(null);
                  }}
                  title={id === 'off' ? 'Hide MPO score column' : MPO_PROFILE_META[id].desc}
                  className={`h-6 px-2.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]'
                      : 'text-[var(--text2)] hover:text-[var(--text)]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-5)] flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h3 className="text-[14px] font-medium text-[var(--text-heading)]">Molecular Properties</h3>
            <p className="text-[12px] text-[var(--text2)]">
              {customPropNames.length > 0
                ? `Click column headers to sort · ${customPropNames.length} extra column${customPropNames.length === 1 ? '' : 's'} to the right →`
                : 'Click column headers to sort, again to reverse, third click to clear'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {/* Add computed column button */}
            {setFormulaColumns && (
              <button
                type="button"
                onClick={() => { setShowFormulaModal(true); setFormulaName(''); setFormulaExpr(''); setFormulaError(null); }}
                className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-medium text-[var(--text2)] hover:text-[var(--text-heading)] bg-[var(--bg)] border border-[var(--border-10)] hover:border-[var(--accent)] rounded-md transition-colors whitespace-nowrap"
                title="Add computed column"
              >
                <Plus size={12} />
                <span>Column</span>
              </button>
            )}
            {/* Name search */}
            <div className="relative">
              <input
                type="text"
                value={nameSearch}
                onChange={(e) => { setNameSearch(e.target.value); setPage(0); }}
                placeholder="Filter by name…"
                className="bg-[var(--bg)] border border-[var(--border-10)] rounded-md h-7 px-2.5 text-[12px] text-[var(--text)] placeholder-text2/60 outline-none focus:border-[var(--accent)] transition-colors w-[180px]"
              />
              {nameSearch && (
                <button
                  type="button"
                  aria-label="Clear name filter"
                  onClick={() => { setNameSearch(''); setPage(0); }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text2)] hover:text-[var(--text)]"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Formula column modal */}
        {showFormulaModal && (
          <div className="p-4 border-b border-[var(--border-5)] bg-[var(--bg)]">
            <div className="text-[13px] font-medium text-[var(--text-heading)] mb-2">Add Computed Column</div>
            <div className="flex flex-col gap-2">
              <input
                type="text"
                value={formulaName}
                onChange={e => setFormulaName(e.target.value)}
                placeholder="Column name (e.g. LLE)"
                className="bg-[var(--surface)] border border-[var(--border-5)] rounded px-2.5 py-1.5 text-[12px] text-[var(--text)] outline-none focus:border-[var(--accent)] transition-colors w-full"
              />
              <input
                type="text"
                value={formulaExpr}
                onChange={e => {
                  setFormulaExpr(e.target.value);
                  if (e.target.value.trim()) {
                    const availVars = ['MW', 'LogP', 'LogD74', 'pKaBase', 'pKaAcid', 'LogS', 'HBD', 'HBA', 'TPSA', 'RotBonds', 'FrCSP3', 'HeavyAtoms', 'MR', 'Rings', 'AromaticRings', 'NumAtoms', ...customPropNames];
                    const result = validateFormula(e.target.value, availVars);
                    setFormulaError(result.valid ? null : (result.error ?? 'Invalid'));
                  } else {
                    setFormulaError(null);
                  }
                }}
                placeholder="Expression (e.g. LogP - log(MW))"
                className="bg-[var(--surface)] border border-[var(--border-5)] rounded px-2.5 py-1.5 text-[12px] font-mono text-[var(--text)] outline-none focus:border-[var(--accent)] transition-colors w-full"
              />
              {formulaError && <div className="text-[11px] text-[var(--status-fail)]">{formulaError}</div>}
              {/* Preview value for first molecule */}
              {formulaExpr.trim() && !formulaError && molecules.length > 0 && (
                <div className="text-[11px] text-[var(--text2)]">
                  Preview ({molecules[0].name}): {(() => {
                    try {
                      const fn = parseFormula(formulaExpr);
                      const vars = { ...molecules[0].props, ...molecules[0].customProps };
                      return fn(vars).toFixed(3);
                    } catch { return 'error'; }
                  })()}
                </div>
              )}
              {/* Available variables */}
              <div className="flex flex-wrap gap-1">
                {['MW', 'LogP', 'LogD74', 'LogS', 'HBD', 'HBA', 'TPSA', 'RotBonds', 'FrCSP3', ...customPropNames].map(v => (
                  <button
                    key={v}
                    onClick={() => setFormulaExpr(prev => prev + (prev.length > 0 && !/[\s(+\-*/^,]$/.test(prev) ? ' ' : '') + v)}
                    className="px-1.5 py-0.5 text-[10px] font-mono bg-[var(--surface2)] border border-[var(--border-5)] rounded hover:border-[var(--accent)] text-[var(--text2)] transition-colors"
                  >
                    {v}
                  </button>
                ))}
              </div>
              <div className="flex gap-2 mt-1">
                <button
                  onClick={() => {
                    if (!formulaName.trim() || !formulaExpr.trim() || formulaError) return;
                    const cols = formulaColumns ?? [];
                    setFormulaColumns?.([...cols.filter(c => c.name !== formulaName.trim()), { name: formulaName.trim(), expr: formulaExpr.trim() }]);
                    setShowFormulaModal(false);
                  }}
                  disabled={!formulaName.trim() || !formulaExpr.trim() || !!formulaError}
                  className="px-3 py-1.5 text-[12px] font-medium bg-[var(--accent)] text-white rounded hover:opacity-90 transition-opacity disabled:opacity-30"
                >
                  Add
                </button>
                <button
                  onClick={() => setShowFormulaModal(false)}
                  className="px-3 py-1.5 text-[12px] text-[var(--text2)] hover:text-[var(--text)] transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
        
        <div
          className="overflow-auto max-h-[65vh] custom-scrollbar"
          style={{ maxWidth: '100%' }}
          onScroll={() => { if (mpoHover) setMpoHover(null); }}
        >
          <table className="min-w-full text-left border-collapse text-[12px]" style={{ width: 'max-content' }}>
            <thead className="sticky top-0 z-20">
              <tr className="bg-[var(--bg)] text-[var(--text2)] border-b border-[var(--border-10)] uppercase tracking-wider">
                <th className="px-2.5 py-2 font-medium whitespace-nowrap min-w-[136px] max-w-[172px] sticky left-0 top-0 bg-[var(--bg)] z-30 border-r border-[var(--border-5)]">Molecule</th>
                <th className={thClass('paretoRank')} onClick={() => handleSort('paretoRank')}>
                  Pareto<SortIndicator active={sort?.key === 'paretoRank'} dir={sort?.dir ?? 1} />
                </th>
                {mpoProfile !== 'off' && (
                  <th
                    className={thClass('mpo')}
                    onClick={() => handleSort('mpo')}
                    title={MPO_PROFILE_META[mpoProfile].desc}
                  >
                    MPO<SortIndicator active={sort?.key === 'mpo'} dir={sort?.dir ?? 1} />
                  </th>
                )}
                {(['MW', 'LogP', 'LogS', 'TPSA', 'HBD', 'HBA', 'RotBonds'] as const).map(key => (
                  <th
                    key={key}
                    className={`${thClass(key)} text-right`}
                    onClick={() => handleSort(key)}
                    title={key === 'LogS' ? 'ESOL LogS (Delaney 2004, offline estimate, log mol/L)' : undefined}
                  >
                    {key === 'RotBonds' ? 'RotB' : key}<SortIndicator active={sort?.key === key} dir={sort?.dir ?? 1} />
                  </th>
                ))}
                {filterCols.map(fn => (
                  <th key={fn} className="px-2.5 py-2 font-medium whitespace-nowrap">{(DRUG_FILTERS as Record<string, { label: string }>)[fn]?.label}</th>
                ))}
                {customPropNames.map(cp => {
                  const isFormula = formulaColumns?.some(fc => fc.name === cp);
                  return (
                    <th key={cp} className={`${thClass(cp)} text-right text-selection/80 hover:text-[var(--selection)]`} onClick={() => handleSort(cp)}>
                      <span className="inline-flex items-center gap-1 justify-end">
                        {cp}<SortIndicator active={sort?.key === cp} dir={sort?.dir ?? 1} />
                        {isFormula && setFormulaColumns && (
                          <button
                            type="button"
                            aria-label={`Remove ${cp}`}
                            onClick={(e) => { e.stopPropagation(); setFormulaColumns((formulaColumns ?? []).filter(fc => fc.name !== cp)); }}
                            className="text-text2/50 hover:text-[var(--status-fail)] ml-0.5 inline-flex items-center"
                            title="Remove computed column"
                          >
                            <X size={10} />
                          </button>
                        )}
                      </span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={9 + (mpoProfile !== 'off' ? 1 : 0) + filterCols.length + customPropNames.length} className="p-6 text-center text-[var(--text2)] text-[12px]">
                    No molecules match "{nameSearch}"
                  </td>
                </tr>
              ) : visibleRows.map(m => {
                const originalIdx = mpoIndexByMol.get(m) ?? -1;
                const isSelected = selectedMolIdx === originalIdx;
                const isHovered = hoveredMolIdx === originalIdx;
                const displayName = m.name.replace(/_/g, ' ');

                return (
                  <tr
                    key={`${m.smiles}-${originalIdx}`}
                    onMouseEnter={() => onHoverMolecule?.(originalIdx)}
                    onMouseLeave={() => onHoverMolecule?.(null)}
                    className={`group border-b border-[var(--border-5)] cursor-pointer transition-colors ${
                      isSelected ? 'bg-[var(--row-selected)]' : isHovered ? 'bg-[var(--surface2)]' : 'bg-[var(--surface)] hover:bg-[var(--surface2)]'
                    }`}
                    onClick={() => setSelectedMolIdx?.(isSelected ? null : originalIdx)}
                  >
                    <td
                      className={`px-2.5 py-2 font-medium text-[var(--text-heading)] truncate max-w-[172px] sticky left-0 z-10 border-r border-[var(--border-5)] transition-colors ${
                        isSelected ? 'bg-[var(--row-selected)]' : isHovered ? 'bg-[var(--surface2)]' : 'bg-[var(--surface)] group-hover:bg-[var(--surface2)]'
                      }`}
                      title={displayName}
                    >
                      {displayName}
                    </td>

                    <td
                      className="px-2.5 py-2 font-medium whitespace-nowrap"
                      title={
                        m.paretoRank === 1
                          ? 'Pareto-optimal (Front 1)'
                          : m.paretoRank === null
                            ? `Not ranked: no value for ${m.missingObjectives?.join(', ')}`
                            : `Pareto Front ${m.paretoRank}`
                      }
                    >
                      {m.paretoRank === 1 ? (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-mono font-medium tabular-nums bg-[var(--status-pass-bg)] text-[var(--status-pass)]">
                          F1
                        </span>
                      ) : m.paretoRank === null ? (
                        <span className="text-[11px] text-[var(--text2)]">unranked</span>
                      ) : (
                        <span className="text-[11px] font-mono tabular-nums text-[var(--status-fail)]">F{m.paretoRank}</span>
                      )}
                    </td>

                    {mpoProfile !== 'off' && (() => {
                      const mpo = mpoScores[originalIdx];
                      const openHover = (el: HTMLElement) => {
                        const r = el.getBoundingClientRect();
                        setMpoHover({ idx: originalIdx, rect: { left: r.left, top: r.top, bottom: r.bottom, width: r.width } });
                      };
                      return (
                        <td
                          className="px-2.5 py-1.5 whitespace-nowrap"
                          onMouseEnter={(e) => openHover(e.currentTarget)}
                          onMouseLeave={() => setMpoHover((prev) => (prev?.idx === originalIdx ? null : prev))}
                          onFocus={(e) => openHover(e.currentTarget)}
                          onBlur={() => setMpoHover((prev) => (prev?.idx === originalIdx ? null : prev))}
                          tabIndex={0}
                        >
                          {mpo && mpo.score !== null ? (
                            <span className="inline-flex items-center gap-1.5">
                              <span
                                className="inline-flex items-center justify-center min-w-[36px] px-1.5 py-0.5 rounded font-mono text-[11px] font-semibold tabular-nums"
                                style={{
                                  color: MPO_BAND_COLORS[mpo.band],
                                  backgroundColor: MPO_BAND_BG[mpo.band],
                                }}
                              >
                                {Math.round(mpo.score)}
                              </span>
                              {mpo.partial && (
                                <span
                                  className="text-[10px] font-mono text-text2/80"
                                  title={`Computed from ${mpo.present} of ${mpo.total} components`}
                                >
                                  ({mpo.present}/{mpo.total})
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-text2/50 font-mono text-[11px]">-</span>
                          )}
                        </td>
                      );
                    })()}

                    {(['MW', 'LogP', 'LogS', 'TPSA', 'HBD', 'HBA', 'RotBonds'] as const).map(key => {
                      const v = m.props[key];
                      if (key === 'LogS') {
                        const cls = typeof v !== 'number'
                          ? 'text-[var(--text2)]'
                          : v < -6
                            ? 'text-[var(--status-fail)]'
                            : v < -4
                              ? 'text-[var(--status-warn)]'
                              : 'text-[var(--text2)]';
                        return (
                          <td key={key} className={`px-2.5 py-2 font-mono text-right tabular-nums ${cls}`}>
                            {typeof v === 'number' && Number.isFinite(v) ? v.toFixed(2) : '-'}
                          </td>
                        );
                      }
                      const num = v as number;
                      const propDef = PROPERTIES.find(p => p.key === key);
                      const isBad = propDef?.lipinski ? num > propDef.lipinski.max : false;
                      const isInt = key === 'HBD' || key === 'HBA' || key === 'RotBonds';
                      return (
                        <td key={key} className={`px-2.5 py-2 font-mono text-right tabular-nums ${isBad ? 'text-[var(--status-fail)]' : 'text-[var(--text2)]'}`}>
                          {isInt ? Math.round(num) : num.toFixed(1)}
                        </td>
                      );
                    })}

                    {filterCols.map(fn => {
                      const res = m.filters[fn];
                      return (
                        <td key={fn} className="px-2.5 py-2 whitespace-nowrap">
                          {res?.pass ? (
                            <span className="text-[var(--status-pass)]">pass</span>
                          ) : (
                            <span className="text-[var(--status-fail)]">{res?.violations || 1} fail</span>
                          )}
                        </td>
                      );
                    })}

                    {customPropNames.map(cp => (
                      <td key={cp} className="px-2.5 py-2 font-mono text-right tabular-nums text-selection/85">
                        {m.customProps[cp] != null ? m.customProps[cp].toFixed(2) : '-'}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination */}
      {pageCount > 1 && (
        <div className="flex items-center justify-between text-[12px] text-[var(--text2)] px-1">
          <span>{page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, sortedMolecules.length)} of {sortedMolecules.length}{nameSearch ? ` (filtered from ${molecules.length})` : ''}</span>
          <div className="flex gap-1">
            <button
              onClick={() => setPage(0)}
              disabled={page === 0}
              className="px-2 py-1 rounded bg-[var(--surface2)] border border-[var(--border-5)] disabled:opacity-30 hover:border-[var(--accent)] transition-colors"
            >«</button>
            <button
              onClick={() => setPage(p => Math.max(0, p - 1))}
              disabled={page === 0}
              className="px-2 py-1 rounded bg-[var(--surface2)] border border-[var(--border-5)] disabled:opacity-30 hover:border-[var(--accent)] transition-colors"
            >‹</button>
            {Array.from({ length: Math.min(5, pageCount) }, (_, i) => {
              const start = Math.max(0, Math.min(page - 2, pageCount - 5));
              const p = start + i;
              return (
                <button
                  key={p}
                  onClick={() => setPage(p)}
                  className={`px-2 py-1 rounded border transition-colors ${p === page ? 'bg-accent/20 border-accent/50 text-[var(--accent-fg)]' : 'bg-[var(--surface2)] border-[var(--border-5)] hover:border-[var(--accent)]'}`}
                >{p + 1}</button>
              );
            })}
            <button
              onClick={() => setPage(p => Math.min(pageCount - 1, p + 1))}
              disabled={page === pageCount - 1}
              className="px-2 py-1 rounded bg-[var(--surface2)] border border-[var(--border-5)] disabled:opacity-30 hover:border-[var(--accent)] transition-colors"
            >›</button>
            <button
              onClick={() => setPage(pageCount - 1)}
              disabled={page === pageCount - 1}
              className="px-2 py-1 rounded bg-[var(--surface2)] border border-[var(--border-5)] disabled:opacity-30 hover:border-[var(--accent)] transition-colors"
            >»</button>
          </div>
        </div>
      )}

      <DominanceMatrix
        molecules={molecules}
        objectives={paretoObjectives}
        selectedMolIdx={selectedMolIdx}
        setSelectedMolIdx={setSelectedMolIdx}
      />

      {mpoProfile !== 'off' && mpoHover && mpoScores[mpoHover.idx] && molecules[mpoHover.idx] && (() => {
        const mpo = mpoScores[mpoHover.idx];
        const mol = molecules[mpoHover.idx];
        const meta = MPO_PROFILE_META[mpoProfile];
        const estHeight = 96 + mpo.components.length * 22 + (mpo.partial ? 14 : 0);
        const flipUp = mpoHover.rect.bottom + estHeight + 12 > window.innerHeight;
        const top = flipUp
          ? Math.max(8, mpoHover.rect.top - estHeight - 6)
          : Math.max(8, Math.min(window.innerHeight - estHeight - 8, mpoHover.rect.bottom + 6));
        const left = Math.min(window.innerWidth - 268, Math.max(8, mpoHover.rect.left));
        return createPortal(
          <div
            className="fixed z-[90] w-[260px] p-3 rounded-xl border border-[var(--border-10)] surface-popover pointer-events-none"
            style={{ top, left, backgroundColor: 'var(--surface)' }}
          >
            <div className="flex items-baseline justify-between gap-2 mb-2">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[var(--text-heading)] truncate">{mol.name}</div>
                <div className="text-[10px] text-[var(--text2)]">{meta.label}</div>
              </div>
              <div className="text-right shrink-0">
                <span className="text-[14px] font-mono font-semibold tabular-nums" style={{ color: MPO_BAND_COLORS[mpo.band] }}>
                  {mpo.score !== null ? Math.round(mpo.score) : '-'}
                </span>
                <span className="text-[10px] text-[var(--text2)] ml-0.5">/100</span>
                {mpo.partial && (
                  <div className="text-[9px] font-mono text-[var(--text2)]">({mpo.present}/{mpo.total} present)</div>
                )}
              </div>
            </div>
            <div className="space-y-1.5">
              {mpo.components.map((c) => {
                const pct = c.desirability !== null ? Math.round(c.desirability * 100) : null;
                return (
                  <div key={c.key} className="grid grid-cols-[72px_1fr_44px] items-center gap-2 text-[10px]">
                    <span className="text-[var(--text2)] truncate" title={c.label}>{c.label}</span>
                    <div className="h-1.5 rounded-full bg-[var(--surface2)] overflow-hidden">
                      {pct !== null && (
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${pct}%`, backgroundColor: MPO_BAND_COLORS[c.band] }}
                        />
                      )}
                    </div>
                    <span className="text-right font-mono tabular-nums text-[var(--text)]">
                      {c.value !== null ? (Math.abs(c.value) >= 100 ? c.value.toFixed(0) : c.value.toFixed(2)) : '-'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>,
          document.body,
        );
      })()}
    </div>
  );
}

export default React.memo(TableView);

function DominanceMatrix({
  molecules,
  objectives = [],
  selectedMolIdx = null,
  setSelectedMolIdx,
}: {
  molecules: Molecule[];
  objectives?: ParetoObjective[];
  selectedMolIdx?: number | null;
  setSelectedMolIdx?: (idx: number | null) => void;
}) {
  const n = molecules.length;
  const showMatrix = n >= 2 && n <= 30;
  const cellSize = n <= 8 ? 44 : n <= 15 ? 36 : 30;
  const fontSize = n <= 8 ? 11 : n <= 15 ? 10 : 9;
  const labelWidth = n <= 8 ? 110 : n <= 15 ? 88 : 72;
  const objDesc = objectives.length > 0
    ? objectives.map((o) => `${o.key} (${o.direction})`).join(', ')
    : 'MW, LogP, TPSA';

  if (n < 2) {
    return (
      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-5">
        <h3 className="text-[14px] font-medium text-[var(--text-heading)] mb-1">Dominance Matrix</h3>
        <p className="text-[12px] text-[var(--text2)]">
          Load at least 2 molecules to compute pairwise dominance across objectives ({objDesc}).
        </p>
      </div>
    );
  }

  return (
    <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-4 sm:p-5">
      {showMatrix && (
        <>
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-[14px] font-medium text-[var(--text-heading)]">Dominance Matrix</h3>
              <p className="text-[12px] text-[var(--text2)]">Row dominates column ({objDesc})</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-[var(--text2)]">
              <span className="inline-flex items-center gap-1">
                <span className="px-1 py-0.5 rounded font-mono font-semibold bg-[var(--status-pass-bg)] text-[var(--status-pass)]">DOM</span>
                <span>dominates</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="px-1 py-0.5 rounded font-mono bg-[var(--status-fail-bg)] text-[var(--status-fail)]">dom</span>
                <span>dominated</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="px-1 py-0.5 rounded font-mono bg-[var(--bg)] border border-[var(--border-5)] text-[var(--text2)]">~</span>
                <span>incomparable</span>
              </span>
            </div>
          </div>

          <div className="overflow-auto custom-scrollbar" style={{ maxHeight: 500 }}>
            <table className="border-collapse" style={{ borderSpacing: 0 }}>
              <thead>
                <tr>
                  <th style={{ width: labelWidth, minWidth: labelWidth }} />
                  {molecules.map((m, j) => {
                    const display = m.name.replace(/_/g, ' ');
                    const isSel = selectedMolIdx === j;
                    return (
                      <th
                        key={j}
                        onClick={() => setSelectedMolIdx?.(isSel ? null : j)}
                        className={`font-normal truncate cursor-pointer transition-colors ${
                          isSel ? 'text-[var(--selection)] font-medium' : 'text-[var(--text2)] hover:text-[var(--text-heading)]'
                        }`}
                        style={{
                          width: cellSize, minWidth: cellSize, maxWidth: cellSize,
                          fontSize: fontSize - 1, padding: '2px 1px 4px',
                          textAlign: 'center', verticalAlign: 'bottom',
                        }}
                        title={`Select ${display}`}
                      >
                        <div className="truncate" style={{ maxWidth: cellSize }}>{display}</div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {molecules.map((rowMol, i) => {
                  const rowDisplay = rowMol.name.replace(/_/g, ' ');
                  const isRowSel = selectedMolIdx === i;
                  return (
                    <tr key={i}>
                      <td
                        onClick={() => setSelectedMolIdx?.(isRowSel ? null : i)}
                        className={`truncate text-right pr-2 cursor-pointer transition-colors ${
                          isRowSel ? 'text-[var(--selection)] font-medium' : 'text-[var(--text2)] hover:text-[var(--text-heading)]'
                        }`}
                        style={{ fontSize, width: labelWidth, maxWidth: labelWidth }}
                        title={`Select ${rowDisplay}`}
                      >
                        {rowDisplay}
                      </td>
                      {molecules.map((colMol, j) => {
                        const isDiag = i === j;
                        const dominates = rowMol.dominates?.includes(j);
                        const dominated = rowMol.dominatedBy?.includes(j);
                        const colDisplay = colMol.name.replace(/_/g, ' ');
                        return (
                          <td
                            key={j}
                            onClick={() => setSelectedMolIdx?.(isRowSel ? null : i)}
                            className="text-center font-mono select-none cursor-pointer border border-[var(--border-5)]"
                            style={{
                              width: cellSize, height: cellSize,
                              minWidth: cellSize, maxWidth: cellSize,
                              fontSize,
                              backgroundColor: isDiag ? 'var(--surface2)' : dominates ? 'var(--status-pass-bg)' : dominated ? 'var(--status-fail-bg)' : 'var(--bg)',
                              color: dominates ? 'var(--status-pass)' : dominated ? 'var(--status-fail)' : 'var(--text2)',
                              fontWeight: dominates ? 700 : 400,
                              opacity: isDiag ? 0.5 : (!dominates && !dominated) ? 0.45 : 1,
                              padding: 0,
                            }}
                            title={isDiag ? rowDisplay : dominates ? `${rowDisplay} dominates ${colDisplay}` : dominated ? `${rowDisplay} dominated by ${colDisplay}` : `${rowDisplay} and ${colDisplay} are incomparable`}
                          >
                            {isDiag ? '-' : dominates ? 'DOM' : dominated ? 'dom' : '~'}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className={showMatrix ? 'mt-5 border-t border-[var(--border-5)] pt-4' : ''}>
        <h4 className="text-[13px] font-medium text-[var(--text-heading)] mb-3">Dominance Summary</h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[12px]">
          {molecules.map((m, idx) => {
            const display = m.name.replace(/_/g, ' ');
            const domCount = m.dominates?.length || 0;
            const domByCount = m.dominatedBy?.length || 0;
            const isSel = selectedMolIdx === idx;
            return (
              <div
                key={`s_${m.smiles}_${idx}`}
                onClick={() => setSelectedMolIdx?.(isSel ? null : idx)}
                className={`flex justify-between items-center gap-2 p-2.5 rounded-md border cursor-pointer transition-colors ${
                  isSel
                    ? 'bg-[var(--row-selected)] border-selection/40'
                    : 'bg-[var(--bg)] border-[var(--border-5)] hover:border-[var(--border-10)]'
                }`}
              >
                <span className="text-[var(--text-heading)] font-medium truncate min-w-0 flex-1" title={display}>{display}</span>
                <span className="font-mono tabular-nums text-[11px] text-[var(--text2)] whitespace-nowrap shrink-0">
                  <span className="sm:hidden">{domCount} / {domByCount}</span>
                  <span className="hidden sm:inline">{domCount} DOM / {domByCount} dom</span>
                </span>
                {m.paretoRank === 1 ? (
                  <span
                    className="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-mono font-medium tabular-nums bg-[var(--status-pass-bg)] text-[var(--status-pass)]"
                    title="Pareto-optimal (Front 1)"
                  >
                    F1
                  </span>
                ) : m.paretoRank === null ? (
                  <span className="shrink-0 text-[11px] text-[var(--text2)]">unranked</span>
                ) : (
                  <span className="shrink-0 text-[11px] font-mono tabular-nums text-[var(--status-fail)]">F{m.paretoRank}</span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
