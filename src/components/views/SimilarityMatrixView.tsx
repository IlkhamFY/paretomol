import React, { useMemo, useState, useEffect } from 'react';
import { ArrowRight } from 'lucide-react';
import type { Molecule } from '../../utils/types';
import { computeSimilarityMatrix, getDiversityScore, getMolSvg, type SimilarityMetric } from '../../utils/chem';
import { computeSelfiesTEDMatrix } from '../../utils/selfies';

const MATRIX_LIMIT = 50;

// Ramp strictly from --surface2 (#242320) to --selection (#5CB8AE)
const RAMP_LOW: [number, number, number] = [36, 35, 32];
const RAMP_HIGH: [number, number, number] = [92, 184, 174];

function lerpColor(t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const r = Math.round(RAMP_LOW[0] + (RAMP_HIGH[0] - RAMP_LOW[0]) * clamped);
  const g = Math.round(RAMP_LOW[1] + (RAMP_HIGH[1] - RAMP_LOW[1]) * clamped);
  const b = Math.round(RAMP_LOW[2] + (RAMP_HIGH[2] - RAMP_LOW[2]) * clamped);
  return `rgb(${r},${g},${b})`;
}

function lerpColorRgba(t: number, alpha: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const r = Math.round(RAMP_LOW[0] + (RAMP_HIGH[0] - RAMP_LOW[0]) * clamped);
  const g = Math.round(RAMP_LOW[1] + (RAMP_HIGH[1] - RAMP_LOW[1]) * clamped);
  const b = Math.round(RAMP_LOW[2] + (RAMP_HIGH[2] - RAMP_LOW[2]) * clamped);
  return `rgba(${r},${g},${b},${alpha})`;
}

function contrastText(t: number): string {
  return t > 0.58 ? '#0E0D0C' : '#E8E6E3';
}

function formatDelta(val: number, decimals: number): string {
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals)}`;
}

/** Top similar pairs list for large datasets */
function TopPairsList({
  molecules,
  matrix,
  onComparePair,
}: {
  molecules: Molecule[];
  matrix: number[][];
  onComparePair?: (i: number, j: number) => void;
}) {
  const pairs = useMemo(() => {
    const n = molecules.length;
    const all: { i: number; j: number; sim: number }[] = [];
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        all.push({ i, j, sim: matrix[i][j] });
      }
    }
    all.sort((a, b) => b.sim - a.sim);
    return all.slice(0, 50);
  }, [molecules.length, matrix]);

  return (
    <div className="space-y-1">
      <div className="text-[11px] text-[var(--text2)] mb-3 tabular-nums">
        Showing top 50 most similar pairs out of {((molecules.length * (molecules.length - 1)) / 2).toLocaleString()} total
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
        {pairs.map((p, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => onComparePair?.(p.i, p.j)}
            className="flex items-center justify-between p-2.5 bg-[var(--bg)] border border-[var(--border-5)] rounded-md hover:border-accent/40 transition-colors text-left"
          >
            <div className="flex-1 min-w-0">
              <div className="text-[12px] text-[var(--text-heading)] truncate">{molecules[p.i].name.replace(/_/g, ' ')}</div>
              <div className="text-[10px] text-[var(--text2)] truncate">vs {molecules[p.j].name.replace(/_/g, ' ')}</div>
            </div>
            <div className="ml-3 shrink-0">
              <span
                className="text-[12px] font-mono tabular-nums font-medium px-2 py-0.5 rounded"
                style={{
                  backgroundColor: lerpColorRgba(p.sim, 0.22),
                  color: p.sim > 0.45 ? 'var(--selection)' : 'var(--text)',
                }}
              >
                {(p.sim * 100).toFixed(0)}%
              </span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Right-side pair inspector card filling desktop whitespace cleanly */
function PairInspector({
  molecules,
  matrix,
  activePair,
  topPairs,
  onSelectPair,
  onComparePair,
  metricLabel,
}: {
  molecules: Molecule[];
  matrix: number[][];
  activePair: { i: number; j: number } | null;
  topPairs: { i: number; j: number; sim: number }[];
  onSelectPair: (pair: { i: number; j: number }) => void;
  onComparePair?: (i: number, j: number) => void;
  metricLabel: string;
}) {
  const mA = activePair ? molecules[activePair.i] : null;
  const mB = activePair ? molecules[activePair.j] : null;
  const sim = activePair ? (matrix[activePair.i]?.[activePair.j] ?? 0) : 0;
  const isDiag = activePair ? activePair.i === activePair.j : false;

  return (
    <aside className="xl:w-[290px] shrink-0 bg-[var(--bg)] border border-[var(--border-5)] rounded-lg p-3.5 space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] uppercase tracking-wider font-medium text-[var(--text2)]">
          Pair Inspector
        </span>
        {activePair && (
          <span className="text-[11px] font-mono tabular-nums font-semibold text-[var(--selection)]">
            {(sim * 100).toFixed(1)}%
          </span>
        )}
      </div>

      {mA && mB && activePair ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {([mA, mB] as const).map((mol, side) => (
              <div
                key={`${mol.smiles}-${side}`}
                className="rounded-md bg-[var(--surface)] border border-[var(--border-5)] p-2 text-center min-w-0"
              >
                <div
                  className="h-[64px] flex items-center justify-center mb-1 [&>svg]:max-h-full"
                  dangerouslySetInnerHTML={{ __html: getMolSvg(mol.smiles) }}
                />
                <div className="text-[11px] font-medium text-[var(--text-heading)] truncate" title={mol.name}>
                  {mol.name.replace(/_/g, ' ')}
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] text-[var(--text2)]">
              <span>{metricLabel}</span>
              <span className="font-mono tabular-nums text-[var(--text)]">{(sim * 100).toFixed(1)}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[var(--surface2)] overflow-hidden">
              <div
                className="h-full rounded-full transition-all"
                style={{ width: `${Math.max(0, Math.min(100, sim * 100))}%`, backgroundColor: '#5CB8AE' }}
              />
            </div>
          </div>

          {!isDiag && (
            <div className="grid grid-cols-3 gap-1.5 text-center">
              {[
                { label: 'ΔMW', value: formatDelta(mB.props.MW - mA.props.MW, 0) },
                { label: 'ΔLogP', value: formatDelta(mB.props.LogP - mA.props.LogP, 1) },
                { label: 'ΔTPSA', value: formatDelta(mB.props.TPSA - mA.props.TPSA, 0) },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded bg-[var(--surface)] border border-[var(--border-5)] py-1.5 px-1"
                >
                  <div className="text-[9.5px] text-[var(--text2)]">{stat.label}</div>
                  <div className="text-[11px] font-mono tabular-nums text-[var(--text-heading)]">{stat.value}</div>
                </div>
              ))}
            </div>
          )}

          {onComparePair && !isDiag && (
            <button
              type="button"
              onClick={() => onComparePair(activePair.i, activePair.j)}
              className="w-full h-7 px-3 rounded-md text-[11px] font-medium bg-accent/25 border border-accent/40 text-[var(--accent-fg)] hover:bg-accent/40 hover:text-[var(--text-heading)] transition-colors inline-flex items-center justify-center gap-1.5"
            >
              <span>Compare pair</span>
              <ArrowRight size={12} />
            </button>
          )}
        </div>
      ) : (
        <div className="text-[12px] text-[var(--text2)] py-4 text-center">
          Hover a cell to inspect similarity.
        </div>
      )}

      {topPairs.length > 0 && (
        <div className="pt-3 border-t border-[var(--border-5)] space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider font-medium text-[var(--text2)]">
            Most similar pairs
          </div>
          {topPairs.map((p) => {
            const isActive =
              activePair &&
              ((activePair.i === p.i && activePair.j === p.j) || (activePair.i === p.j && activePair.j === p.i));
            return (
              <button
                key={`${p.i}-${p.j}`}
                type="button"
                onClick={() => onSelectPair({ i: p.i, j: p.j })}
                className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-left border transition-colors ${
                  isActive
                    ? 'bg-[var(--row-selected)] border-selection/40'
                    : 'bg-[var(--surface)] border-[var(--border-5)] hover:border-[var(--border-10)]'
                }`}
              >
                <span className="text-[10.5px] text-[var(--text)] truncate">
                  {molecules[p.i].name.replace(/_/g, ' ')} / {molecules[p.j].name.replace(/_/g, ' ')}
                </span>
                <span className="text-[10.5px] font-mono tabular-nums text-[var(--selection)] shrink-0">
                  {(p.sim * 100).toFixed(0)}%
                </span>
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
}

/** HTML table-based heatmap with unclipped rotated headers */
function MatrixTable({
  molecules,
  matrix,
  metricLabel,
  onComparePair,
}: {
  molecules: Molecule[];
  matrix: number[][];
  metricLabel: string;
  onComparePair?: (i: number, j: number) => void;
}) {
  const n = molecules.length;
  const [hover, setHover] = useState<{ i: number; j: number } | null>(null);
  const [pinned, setPinned] = useState<{ i: number; j: number } | null>(null);

  const topPairs = useMemo(() => {
    const all: { i: number; j: number; sim: number }[] = [];
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        all.push({ i, j, sim: matrix[i][j] });
      }
    }
    all.sort((a, b) => b.sim - a.sim);
    return all.slice(0, 4);
  }, [n, matrix]);

  const cellSize = n <= 8 ? 44 : n <= 14 ? 34 : n <= 20 ? 28 : 23;
  const fontSize = n <= 8 ? 11 : n <= 14 ? 10 : n <= 20 ? 9 : 8;
  const labelWidth = n <= 8 ? 108 : n <= 14 ? 92 : 82;

  const maxNameLen = useMemo(
    () =>
      molecules.reduce((max, m) => Math.max(max, Math.min(18, m.name.replace(/_/g, ' ').length)), 8),
    [molecules],
  );
  const headerHeight = Math.max(76, Math.min(120, Math.round(maxNameLen * 5.6 + 24)));
  const rightGutter = Math.round(headerHeight * 0.72);

  const activePair = hover ?? pinned ?? (topPairs[0] ? { i: topPairs[0].i, j: topPairs[0].j } : null);

  return (
    <div className="flex flex-col xl:flex-row xl:items-start gap-5">
      <div className="min-w-0 flex-1">
        <div
          className="overflow-auto custom-scrollbar relative pb-2"
          style={{ maxHeight: 620, paddingRight: rightGutter }}
        >
          <table className="border-separate" style={{ borderSpacing: 0 }}>
            <thead className="sticky top-0 z-20 bg-[var(--surface)]">
              <tr>
                <th
                  className="sticky left-0 z-30 border-b border-[var(--border-5)] bg-[var(--surface)]"
                  style={{ width: labelWidth, minWidth: labelWidth, height: headerHeight }}
                />
                {molecules.map((m, j) => {
                  const fullLabel = m.name.replace(/_/g, ' ');
                  const displayLabel = fullLabel.length > 18 ? `${fullLabel.slice(0, 17)}…` : fullLabel;
                  return (
                    <th
                      key={j}
                      className="font-normal border-b border-[var(--border-5)] p-0 align-bottom"
                      style={{
                        width: cellSize,
                        minWidth: cellSize,
                        maxWidth: cellSize,
                        height: headerHeight,
                        position: 'relative',
                        backgroundColor: 'transparent',
                        overflow: 'visible',
                      }}
                      title={fullLabel}
                    >
                      <span
                        className={`block absolute bottom-1.5 left-1/2 origin-bottom-left -rotate-45 whitespace-nowrap text-[10px] leading-none pointer-events-none transition-colors ${
                          hover?.j === j ? 'text-[var(--text-heading)] font-medium' : 'text-[var(--text2)]'
                        }`}
                      >
                        {displayLabel}
                      </span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {molecules.map((rowMol, i) => {
                const rowLabel = rowMol.name.replace(/_/g, ' ');
                return (
                  <tr key={i}>
                    <td
                      className={`sticky left-0 z-10 truncate text-right pr-2 border-r border-[var(--border-5)] bg-[var(--surface)] transition-colors ${
                        hover?.i === i ? 'text-[var(--text-heading)] font-medium' : 'text-[var(--text2)]'
                      }`}
                      style={{ fontSize: Math.max(9.5, fontSize), width: labelWidth, maxWidth: labelWidth }}
                      title={rowLabel}
                    >
                      {rowLabel}
                    </td>
                    {molecules.map((_colMol, j) => {
                      const t = matrix[i][j];
                      const isDiag = i === j;
                      const isHover = hover?.i === i && hover?.j === j;
                      const isCrosshair = hover !== null && (hover.i === i || hover.j === j) && !isHover;
                      return (
                        <td
                          key={j}
                          className={`text-center font-mono tabular-nums select-none ${!isDiag ? 'cursor-pointer' : ''}`}
                          style={{
                            width: cellSize,
                            height: cellSize,
                            minWidth: cellSize,
                            maxWidth: cellSize,
                            fontSize,
                            backgroundColor: isDiag ? 'rgb(44, 110, 103)' : lerpColor(t),
                            color: isDiag ? '#F7F6F4' : contrastText(t),
                            fontWeight: isDiag ? 600 : 400,
                            opacity: hover === null || isHover || isCrosshair ? 1 : 0.78,
                            outline: isHover ? '2px solid var(--text-heading)' : 'none',
                            outlineOffset: -1,
                            padding: 0,
                          }}
                          onMouseEnter={() => setHover({ i, j })}
                          onMouseLeave={() => setHover(null)}
                          onClick={() => {
                            if (i !== j) {
                              setPinned({ i, j });
                              onComparePair?.(i, j);
                            }
                          }}
                          title={`${rowLabel} vs ${molecules[j].name.replace(/_/g, ' ')}: ${(t * 100).toFixed(1)}%`}
                        >
                          {(t * 100).toFixed(0)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-2.5 min-h-[18px] text-[11px] text-[var(--text2)]">
          {hover ? (
            <>
              <span className="text-[var(--text-heading)]">{molecules[hover.i].name.replace(/_/g, ' ')}</span> vs{' '}
              <span className="text-[var(--text-heading)]">{molecules[hover.j].name.replace(/_/g, ' ')}</span>:{' '}
              <span className="font-mono tabular-nums text-[var(--selection)]">
                {(matrix[hover.i][hover.j] * 100).toFixed(1)}%
              </span>
              {hover.i !== hover.j && <span className="ml-2 opacity-60">click to compare</span>}
            </>
          ) : (
            <span className="opacity-70">Hover any cell to inspect pairwise similarity. Click an off-diagonal cell to compare.</span>
          )}
        </div>
      </div>

      <PairInspector
        molecules={molecules}
        matrix={matrix}
        activePair={activePair}
        topPairs={topPairs}
        onSelectPair={(pair) => setPinned(pair)}
        onComparePair={onComparePair}
        metricLabel={metricLabel}
      />
    </div>
  );
}

const METRIC_LABELS: Record<SimilarityMetric, string> = {
  'tanimoto-r2': 'Tanimoto (ECFP4, r=2)',
  'tanimoto-r3': 'Tanimoto (ECFP6, r=3)',
  'tanimoto-r6': 'Tanimoto (ECFP12, r=6)',
  'selfies-ted': 'SELFIES-TED (IBM)',
};

const METRIC_DESCRIPTIONS: Record<SimilarityMetric, string> = {
  'tanimoto-r2': 'Morgan fingerprints (radius 2, 2048 bits) with Tanimoto coefficient',
  'tanimoto-r3': 'Morgan fingerprints (radius 3, 2048 bits) with Tanimoto coefficient',
  'tanimoto-r6': 'Morgan fingerprints (radius 6, 2048 bits) with Tanimoto coefficient',
  'selfies-ted': 'SELFIES Transformer Encoder (IBM Research, arXiv:2410.12348)',
};

function SimilarityMatrixView({
  molecules,
  onComparePair,
}: {
  molecules: Molecule[];
  onComparePair?: (i: number, j: number) => void;
}) {
  const n = molecules.length;
  const [metric, setMetric] = useState<SimilarityMetric>('tanimoto-r2');
  const [tedRetry, setTedRetry] = useState(0);
  const [tedState, setTedState] = useState<{ key: string; matrix: number[][] | null; error: string | null } | null>(null);
  const tedKey = useMemo(() => `${tedRetry}:${molecules.map((m) => m.smiles).join('|')}`, [molecules, tedRetry]);

  useEffect(() => {
    if (metric !== 'selfies-ted' || n < 2) return;
    let cancelled = false;
    computeSelfiesTEDMatrix(molecules).then((result) => {
      if (cancelled) return;
      if ('error' in result) setTedState({ key: tedKey, matrix: null, error: result.error });
      else setTedState({ key: tedKey, matrix: result.matrix, error: null });
    });
    return () => {
      cancelled = true;
    };
  }, [molecules, metric, tedKey, n]);

  const tedLoading = metric === 'selfies-ted' && n >= 2 && tedState?.key !== tedKey;
  const tedMatrix = metric === 'selfies-ted' && tedState?.key === tedKey ? tedState.matrix : null;
  const tedError = metric === 'selfies-ted' && tedState?.key === tedKey ? tedState.error : null;

  const syncResult = useMemo(() => {
    if (metric === 'selfies-ted' || n < 2) return null;
    const mat = computeSimilarityMatrix(molecules, metric);
    return { matrix: mat, diversity: getDiversityScore(mat) };
  }, [molecules, metric, n]);

  const matrix = metric === 'selfies-ted' ? tedMatrix : (syncResult?.matrix ?? []);
  const diversity =
    metric === 'selfies-ted'
      ? tedMatrix
        ? getDiversityScore(tedMatrix)
        : 0
      : (syncResult?.diversity ?? 0);

  function retryTED() {
    setTedRetry((prev) => prev + 1);
  }

  return (
    <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-5">
      <div className="mb-4 flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <h3 className="text-[14px] font-medium text-[var(--text-heading)]">Similarity Matrix</h3>
          <select
            value={metric}
            onChange={(e) => setMetric(e.target.value as SimilarityMetric)}
            className="h-7 text-[11.5px] px-2 rounded-md border border-[var(--border-10)] bg-[var(--bg)] text-[var(--text)] cursor-pointer focus:outline-none focus:border-[var(--accent)]"
            title={METRIC_DESCRIPTIONS[metric]}
          >
            {(Object.keys(METRIC_LABELS) as SimilarityMetric[]).map((m) => (
              <option key={m} value={m}>{METRIC_LABELS[m]}</option>
            ))}
          </select>
        </div>

        {n >= 2 && (
          <div className="flex items-center gap-4 flex-wrap">
            {/* Horizontal Tanimoto colorbar legend */}
            <div className="flex items-center gap-2 text-[10.5px] text-[var(--text2)]">
              <span className="font-mono tabular-nums">0%</span>
              <span
                className="inline-block w-24 h-2 rounded-sm border border-[var(--border-10)]"
                style={{ background: 'linear-gradient(to right, #242320, #5CB8AE)' }}
                aria-label="Similarity color scale from 0% to 100%"
              />
              <span className="font-mono tabular-nums">100%</span>
            </div>

            <span className="text-[12px] text-[var(--text2)] tabular-nums">
              Diversity:{' '}
              <span className="font-mono text-[var(--text-heading)]">{(diversity * 100).toFixed(1)}%</span>
              <span className="ml-1 opacity-60">({n} molecules)</span>
            </span>
          </div>
        )}
      </div>

      {metric === 'selfies-ted' && tedLoading && (
        <div className="py-8 text-center text-[13px] text-[var(--text2)]">
          Computing SELFIES-TED embeddings…
        </div>
      )}

      {metric === 'selfies-ted' && tedError && (
        <div className="py-4 flex items-center gap-3">
          <span className="text-[12px] text-[var(--status-fail)] flex-1">{tedError}</span>
          <button
            type="button"
            onClick={retryTED}
            className="h-7 text-[12px] px-3 rounded-md bg-[var(--accent)] text-white hover:bg-[var(--accent2)] shrink-0 transition-colors"
          >
            Retry
          </button>
        </div>
      )}

      {n < 2 && (
        <div className="py-10 text-center rounded-md border border-[var(--border-5)] bg-[var(--bg)] text-[13px] text-[var(--text2)]">
          Load at least 2 molecules to compute pairwise similarity.
        </div>
      )}

      {n >= 2 &&
        matrix &&
        matrix.length > 0 &&
        (n <= MATRIX_LIMIT ? (
          <MatrixTable
            molecules={molecules}
            matrix={matrix}
            metricLabel={metric === 'selfies-ted' ? 'SELFIES-TED similarity' : 'Tanimoto similarity'}
            onComparePair={onComparePair}
          />
        ) : (
          <TopPairsList molecules={molecules} matrix={matrix} onComparePair={onComparePair} />
        ))}
    </div>
  );
}

export default React.memo(SimilarityMatrixView);
