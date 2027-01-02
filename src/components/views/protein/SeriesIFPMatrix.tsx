import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Upload,
  X,
} from 'lucide-react';
import type { DetectedPocket } from '../../../utils/proteinAnalytics';
import type {
  ContactDiffItem,
  SelectivityCompareResult,
  SeriesIFPMatrixData,
  SeriesIFPRow,
} from '../../../utils/proteinDockingAndCompare';
import type { InteractionType } from '../../../utils/proteinPocket';

const IFP_COLOR: Record<InteractionType, { label: string; color: string }> = {
  covalent: { label: 'Covalent', color: '#E5B96F' },
  hbond: { label: 'H-bond', color: '#4ADE80' },
  salt_bridge: { label: 'Salt bridge', color: '#9DB8A5' },
  water_bridge: { label: 'Water bridge', color: '#7BA8B8' },
  halogen: { label: 'Halogen', color: '#C489A4' },
  pi_stack: { label: 'π-stack', color: '#9DB8A5' },
  cation_pi: { label: 'Cation-π', color: '#9DB8A5' },
  hydrophobic: { label: 'Hydrophobic', color: '#4D4A45' },
  clash: { label: 'Clash', color: '#E07070' },
};

const QUICK_COMPARE_PDBS = ['1M17', '4ZAU', '2HYY'];

export interface SeriesIFPMatrixProps {
  data: SeriesIFPMatrixData;
  activeMolIdx: number | null;
  onSelectMol: (row: SeriesIFPRow) => void;
  onFocusResidue: (resKey: string) => void;
}

export function SeriesIFPMatrix({
  data,
  activeMolIdx,
  onSelectMol,
  onFocusResidue,
}: SeriesIFPMatrixProps) {
  if (data.rows.length === 0 || data.columns.length === 0) {
    return (
      <div className="rounded-md border border-[var(--border-5)] bg-[var(--surface)] px-3 py-3 text-[11px] text-[var(--text2)]">
        No series interaction fingerprints yet. Run pocket alignment or local docking across compounds.
      </div>
    );
  }

  const showDockCol = data.rows.some((r) => r.dockKcal !== null);
  const showPchemblCol = data.rows.some((r) => r.pChEMBL !== null);

  return (
    <div className="rounded-md border border-[var(--border-5)] bg-[var(--surface)] overflow-hidden">
      <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-[var(--border-5)] text-[10px]">
        <span className="font-medium uppercase tracking-[0.06em] text-[var(--text2)]">
          Series IFP Matrix
        </span>
        <span className="font-mono tabular-nums text-[var(--text2)]">
          {`${data.rows.length} cmpds · ${data.conservedCount} conserved`}
        </span>
      </div>

      <div className="overflow-x-auto custom-scrollbar">
        <table className="w-full border-collapse text-[10px]">
          <thead>
            <tr className="border-b border-[var(--border-5)] bg-[var(--bg)]">
              <th className="sticky left-0 z-10 bg-[var(--bg)] px-2 py-1.5 text-left font-medium text-[var(--text2)] min-w-[118px] border-r border-[var(--border-5)]">
                Compound
              </th>
              <th className="px-1.5 py-1.5 text-right font-medium text-[var(--text2)] whitespace-nowrap">
                {showDockCol ? 'Dock' : 'Overlap'}
              </th>
              {showPchemblCol && (
                <th className="px-1.5 py-1.5 text-right font-medium text-[var(--text2)] whitespace-nowrap">
                  pChEMBL
                </th>
              )}
              {data.columns.map((col) => (
                <th
                  key={col.resKey}
                  className="px-0.5 py-1 align-bottom text-center font-normal"
                >
                  <button
                    type="button"
                    onClick={() => onFocusResidue(col.resKey)}
                    title={`Focus ${col.residueLabel} (${col.frequencyPct.toFixed(0)}% of series)`}
                    className="group flex flex-col items-center gap-0.5 px-1 py-0.5 rounded hover:bg-surface2/80 transition-colors"
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{
                        backgroundColor: col.conserved ? '#4ADE80' : 'transparent',
                        border: col.conserved ? 'none' : '1px solid rgba(255,255,255,0.14)',
                      }}
                    />
                    <span className="font-mono tabular-nums text-[9px] text-[var(--text)] group-hover:text-[var(--text-heading)] whitespace-nowrap">
                      {col.residueLabel}
                    </span>
                    <span className="font-mono tabular-nums text-[8.5px] text-[var(--text2)]">
                      {`${Math.round(col.frequencyPct)}%`}
                    </span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {data.rows.map((row) => {
              const isActive = row.molIdx === activeMolIdx;
              return (
                <tr
                  key={row.molIdx}
                  onClick={() => onSelectMol(row)}
                  className={`group border-b border-[var(--border-5)] last:border-b-0 cursor-pointer transition-colors ${
                    isActive
                      ? 'bg-[var(--row-selected)]'
                      : 'hover:bg-[var(--surface2)]'
                  }`}
                >
                  <td
                    className={`sticky left-0 z-10 px-2 py-1 border-r border-[var(--border-5)] transition-colors ${
                      isActive ? 'bg-[var(--row-selected)]' : 'bg-[var(--surface)] group-hover:bg-[var(--surface2)]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`truncate max-w-[92px] text-[10.5px] ${
                          isActive
                            ? 'text-[var(--text-heading)] font-medium'
                            : 'text-[var(--text)]'
                        }`}
                      >
                        {row.molName}
                      </span>
                      {row.paretoRank === 1 && (
                        <span
                          className="inline-flex items-center rounded px-1 py-0 text-[8.5px] font-mono tabular-nums font-semibold shrink-0"
                          style={{
                            color: '#4ADE80',
                            backgroundColor: 'rgba(74,222,128,0.12)',
                            border: '1px solid rgba(74,222,128,0.34)',
                          }}
                        >
                          F1
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="px-1.5 py-1 text-right font-mono tabular-nums text-[10px] text-[var(--text)] whitespace-nowrap">
                    {showDockCol
                      ? row.dockKcal !== null
                        ? `${row.dockKcal.toFixed(1)}`
                        : '-'
                      : row.shapeOverlapPct !== null
                        ? `${Math.round(row.shapeOverlapPct)}%`
                        : '-'}
                  </td>

                  {showPchemblCol && (
                    <td className="px-1.5 py-1 text-right font-mono tabular-nums text-[10px] text-[var(--text2)] whitespace-nowrap">
                      {row.pChEMBL !== null ? row.pChEMBL.toFixed(2) : '-'}
                    </td>
                  )}

                  {data.columns.map((col) => {
                    const ixType = row.contactsByResidue[col.resKey] ?? null;
                    const meta = ixType ? IFP_COLOR[ixType] : null;
                    return (
                      <td key={`${row.molIdx}-${col.resKey}`} className="px-0.5 py-1 text-center">
                        <div className="flex items-center justify-center">
                          <span
                            title={
                              meta
                                ? `${col.residueLabel}: ${meta.label}`
                                : `${col.residueLabel}: No contact`
                            }
                            className="block rounded-sm"
                            style={{
                              width: 18,
                              height: 18,
                              backgroundColor: meta ? meta.color : 'rgba(255,255,255,0.03)',
                              border: meta
                                ? '1px solid rgba(255,255,255,0.12)'
                                : '1px solid rgba(255,255,255,0.05)',
                            }}
                          />
                        </div>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex items-center flex-wrap gap-x-2.5 gap-y-1 px-2.5 py-1.5 border-t border-[var(--border-5)] bg-[var(--bg)] text-[9.5px] text-[var(--text2)]">
        {(
          [
            ['hbond', 'HB'],
            ['water_bridge', 'H2O'],
            ['salt_bridge', 'Salt/π'],
            ['halogen', 'Hal'],
            ['hydrophobic', 'Hyd'],
            ['clash', 'Clash'],
          ] as const
        ).map(([key, label]) => (
          <span key={key} className="inline-flex items-center gap-1 whitespace-nowrap">
            <span
              className="w-2 h-2 rounded-[2px] shrink-0"
              style={{ backgroundColor: IFP_COLOR[key].color }}
            />
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

export interface ApoPocketsPanelProps {
  pockets: DetectedPocket[];
  selectedPocketId: string | null;
  onSelectPocket: (pocket: DetectedPocket | null) => void;
  onUseForCofold: (pocket: DetectedPocket) => void;
  onDockPocket?: (pocket: DetectedPocket) => void;
}

const TIER_STYLE: Record<
  DetectedPocket['tier'],
  { color: string; bg: string; border: string }
> = {
  Druggable: {
    color: '#4ADE80',
    bg: 'rgba(74,222,128,0.12)',
    border: 'rgba(74,222,128,0.34)',
  },
  Moderate: {
    color: '#E5B96F',
    bg: 'rgba(229,185,111,0.12)',
    border: 'rgba(229,185,111,0.34)',
  },
  Difficult: {
    color: '#9C9893',
    bg: 'rgba(156,152,147,0.12)',
    border: 'rgba(156,152,147,0.30)',
  },
};

export function ApoPocketsPanel({
  pockets,
  selectedPocketId,
  onSelectPocket,
  onUseForCofold,
  onDockPocket,
}: ApoPocketsPanelProps) {
  if (pockets.length === 0) {
    return (
      <div className="rounded-md border border-[var(--border-5)] bg-[var(--surface)] px-3 py-3 text-[11px] text-[var(--text2)]">
        No candidate apo cavities detected on the loaded receptor.
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      {pockets.slice(0, 5).map((pocket, idx) => {
        const isSelected = pocket.id === selectedPocketId;
        const tierStyle = TIER_STYLE[pocket.tier];
        const shortId = `P${idx + 1}`;
        const scorePct = Math.max(0, Math.min(100, Math.round(pocket.druggabilityScore * 100)));
        const liningPreview = pocket.residues
          .slice(0, 5)
          .map((r) => r.label)
          .join(', ');

        return (
          <div
            key={pocket.id}
            role="button"
            tabIndex={0}
            onClick={() => onSelectPocket(isSelected ? null : pocket)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectPocket(isSelected ? null : pocket);
              }
            }}
            className={`rounded-md border px-2.5 py-2 cursor-pointer transition-colors space-y-1.5 ${
              isSelected
                ? 'bg-[var(--surface2)] border-accent-fg/45 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]'
                : 'bg-[var(--surface)] border-[var(--border-5)] hover:border-[var(--border-10)] hover:bg-surface2/60'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="font-mono tabular-nums text-[11px] font-semibold text-[var(--text-heading)]">
                  {shortId}
                </span>
                <span
                  className="inline-flex items-center rounded px-1.5 py-0.5 text-[9.5px] font-medium"
                  style={{
                    color: tierStyle.color,
                    backgroundColor: tierStyle.bg,
                    border: `1px solid ${tierStyle.border}`,
                  }}
                >
                  {pocket.tier}
                </span>
              </div>
              <span className="font-mono tabular-nums text-[10.5px] text-[var(--text-heading)]">
                {`D ${pocket.druggabilityScore.toFixed(2)}`}
              </span>
            </div>

            <div className="h-1 w-full rounded-full bg-[var(--bg)] overflow-hidden">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${scorePct}%`,
                  backgroundColor: tierStyle.color,
                }}
              />
            </div>

            <div className="flex items-center flex-wrap gap-x-3 gap-y-0.5 text-[10px] font-mono tabular-nums text-[var(--text2)]">
              <span>{`Vol ${Math.round(pocket.volumeA3)} Å³`}</span>
              <span>{`Encl ${Math.round(pocket.enclosure * 100)}%`}</span>
              <span>{`Hyd ${Math.round(pocket.hydrophobicFraction * 100)}%`}</span>
              {pocket.meanPLDDT !== null && (
                <span>{`pLDDT ${pocket.meanPLDDT.toFixed(0)}`}</span>
              )}
            </div>

            {liningPreview && (
              <div className="text-[10px] font-mono tabular-nums text-[var(--text2)] truncate">
                {liningPreview}
              </div>
            )}

            <div className="flex items-center justify-end gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onUseForCofold(pocket);
                }}
                className="inline-flex items-center gap-1 h-6 px-2 rounded-md text-[10px] font-medium text-[var(--text-heading)] bg-[var(--bg)] border border-[var(--border-10)] hover:border-accent-fg/45 transition-colors"
              >
                <Box className="w-3 h-3 text-[var(--accent-fg)]" />
                Boltz-2
              </button>
              {onDockPocket && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDockPocket(pocket);
                  }}
                  className="inline-flex items-center gap-1 h-6 px-2 rounded-md text-[10px] font-medium text-[var(--text-heading)] bg-[var(--surface2)] border border-[var(--border-10)] hover:border-status-pass/40 transition-colors"
                >
                  Dock here
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export interface SelectivityComparePanelProps {
  primaryId: string;
  result: SelectivityCompareResult | null;
  loading: boolean;
  error: string | null;
  strictOffline: boolean;
  onLoadPreset: (pdbId: string) => void;
  onLoadCustomId: (pdbId: string) => void;
  onUploadFile: (file: File) => void;
  onClear: () => void;
  onFocusResidue: (resKey: string) => void;
}

const DIFF_STATUS_META: Record<
  ContactDiffItem['status'],
  { label: string; color: string; bg: string; border: string }
> = {
  new_clash: {
    label: 'New Clash',
    color: '#E07070',
    bg: 'rgba(224,112,112,0.13)',
    border: 'rgba(224,112,112,0.36)',
  },
  lost: {
    label: 'Lost',
    color: '#E5B96F',
    bg: 'rgba(229,185,111,0.13)',
    border: 'rgba(229,185,111,0.36)',
  },
  gained: {
    label: 'Gained',
    color: '#4ADE80',
    bg: 'rgba(74,222,128,0.12)',
    border: 'rgba(74,222,128,0.34)',
  },
  conserved: {
    label: 'Conserved',
    color: '#9C9893',
    bg: 'rgba(156,152,147,0.10)',
    border: 'rgba(156,152,147,0.28)',
  },
};

export function SelectivityComparePanel({
  primaryId,
  result,
  loading,
  error,
  strictOffline,
  onLoadPreset,
  onLoadCustomId,
  onUploadFile,
  onClear,
  onFocusResidue,
}: SelectivityComparePanelProps) {
  const [customPdb, setCustomPdb] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const normalizedPrimary = primaryId.trim().toUpperCase();
  const presetIds = QUICK_COMPARE_PDBS.filter((id) => id !== normalizedPrimary);

  const handleSubmitCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = customPdb.trim().toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(cleaned) || strictOffline || loading) return;
    onLoadCustomId(cleaned);
    setCustomPdb('');
  };

  const mutatedOrShifted = result
    ? result.residueDiffs.filter((d) => d.status === 'mutated' || d.status === 'shifted')
    : [];

  return (
    <div className="space-y-2.5">
      <div className="rounded-md border border-[var(--border-5)] bg-[var(--surface)] p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--text2)]">
            Compare Structure
          </span>
          <div className="flex items-center gap-1">
            {presetIds.map((id) => (
              <button
                key={id}
                type="button"
                disabled={strictOffline || loading}
                onClick={() => onLoadPreset(id)}
                className="h-6 px-2 rounded-md text-[10px] font-mono tabular-nums font-medium bg-[var(--bg)] text-[var(--text)] border border-[var(--border-10)] hover:border-accent-fg/45 disabled:opacity-45 transition-colors"
              >
                {id}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmitCustom} className="flex items-center gap-1.5">
          <input
            type="text"
            value={customPdb}
            maxLength={4}
            placeholder="4-char PDB"
            disabled={strictOffline || loading}
            onChange={(e) => setCustomPdb(e.target.value.toUpperCase())}
            className="h-7 flex-1 min-w-0 rounded-md px-2 text-[11px] font-mono tabular-nums uppercase bg-[var(--bg)] text-[var(--text)] placeholder:text-[var(--text2)] border border-[var(--border-10)] focus:outline-none focus:border-accent-fg/45 disabled:opacity-45"
          />
          <button
            type="submit"
            disabled={strictOffline || loading || !/^[A-Z0-9]{4}$/.test(customPdb.trim())}
            className="h-7 px-2.5 rounded-md text-[11px] font-medium bg-[var(--surface2)] text-[var(--text-heading)] border border-[var(--border-10)] hover:border-accent-fg/45 disabled:opacity-45 transition-colors"
          >
            Compare
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdb,.cif,.mmcif,.ent"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onUploadFile(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={loading}
            onClick={() => fileInputRef.current?.click()}
            title="Upload local PDB or mmCIF file"
            className="inline-flex items-center justify-center h-7 w-7 rounded-md bg-[var(--bg)] text-[var(--text2)] border border-[var(--border-10)] hover:text-[var(--text-heading)] hover:border-accent-fg/45 disabled:opacity-45 transition-colors shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
          </button>
        </form>

        {strictOffline && (
          <div className="text-[10px] text-[var(--text2)]">
            Offline mode active. Use local .pdb or .cif upload for comparisons.
          </div>
        )}

        {loading && (
          <div className="flex items-center gap-2 text-[11px] text-[var(--text2)]">
            <span className="spinner-ring" />
            Aligning receptor pockets…
          </div>
        )}

        {error && (
          <div className="flex items-start gap-1.5 rounded-md border border-status-fail/40 bg-[var(--status-fail-bg)] px-2 py-1.5 text-[10.5px] text-[var(--status-fail)]">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {result && (
        <div className="rounded-md border border-[var(--border-5)] bg-[var(--surface)] overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-2.5 py-2 border-b border-[var(--border-5)] bg-[var(--bg)]">
            <div className="min-w-0">
              <div className="text-[11px] font-mono tabular-nums font-semibold text-[var(--text-heading)] truncate">
                {`${primaryId} vs ${result.secondaryId}`}
              </div>
              <div className="text-[10px] font-mono tabular-nums text-[var(--text2)]">
                {`Pocket Cα RMSD ${result.pocketCaRmsd.toFixed(2)} Å · ${result.pairedCaCount} pairs`}
              </div>
            </div>
            <button
              type="button"
              onClick={onClear}
              title="Clear comparison"
              className="inline-flex items-center justify-center h-6 w-6 rounded-md text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-surface2/80 transition-colors shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="p-2.5 space-y-2.5">
            {mutatedOrShifted.length > 0 && (
              <div className="space-y-1">
                <div className="text-[9.5px] font-medium uppercase tracking-[0.06em] text-[var(--text2)]">
                  Mutated & Shifted Residues
                </div>
                <div className="space-y-1">
                  {mutatedOrShifted.map((diff) => {
                    const isMutated = diff.status === 'mutated';
                    const color = isMutated ? '#E07070' : '#E5B96F';
                    return (
                      <button
                        key={diff.resKey}
                        type="button"
                        onClick={() => onFocusResidue(diff.resKey)}
                        className="w-full flex items-center justify-between gap-2 rounded px-2 py-1 text-left bg-[var(--bg)] border border-[var(--border-5)] hover:border-accent-fg/45 transition-colors"
                      >
                        <span className="font-mono tabular-nums text-[10.5px] text-[var(--text)]">
                          {diff.secondaryLabel
                            ? `${diff.primaryLabel} → ${diff.secondaryLabel}`
                            : diff.primaryLabel}
                        </span>
                        <span
                          className="font-mono tabular-nums text-[10px]"
                          style={{ color }}
                        >
                          {diff.caShiftA !== null ? `${diff.caShiftA.toFixed(2)} Å` : diff.status}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-1">
              <div className="text-[9.5px] font-medium uppercase tracking-[0.06em] text-[var(--text2)]">
                Contact Diff
              </div>
              {result.contactDiffs.length === 0 ? (
                <div className="text-[10.5px] text-[var(--text2)]">
                  No contact differences detected in the pocket.
                </div>
              ) : (
                <div className="space-y-1 max-h-[220px] overflow-y-auto custom-scrollbar pr-0.5">
                  {result.contactDiffs.map((item, idx) => {
                    const meta = DIFF_STATUS_META[item.status];
                    const ixMeta = IFP_COLOR[item.type];
                    return (
                      <button
                        key={`${item.resKey}-${item.type}-${idx}`}
                        type="button"
                        onClick={() => onFocusResidue(item.resKey)}
                        className="w-full flex items-center justify-between gap-2 rounded px-2 py-1 text-left bg-[var(--bg)] border border-[var(--border-5)] hover:border-accent-fg/45 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono tabular-nums text-[10.5px] text-[var(--text)]">
                              {item.residueLabel}
                            </span>
                            <span className="text-[9.5px] text-[var(--text2)]">
                              {ixMeta.label}
                            </span>
                          </div>
                          <div className="text-[9.5px] text-[var(--text2)] truncate">
                            {item.detail}
                          </div>
                        </div>
                        <span
                          className="inline-flex items-center rounded px-1.5 py-0.5 text-[9px] font-medium shrink-0"
                          style={{
                            color: meta.color,
                            backgroundColor: meta.bg,
                            border: `1px solid ${meta.border}`,
                          }}
                        >
                          {meta.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
