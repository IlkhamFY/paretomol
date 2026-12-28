import React, { useMemo, useState, useRef, useEffect, useCallback } from 'react';
import type { Molecule } from '../../utils/types';
import { computeSimilarityMatrix, computeActivityCliffs, getMolSvg, readMolProp, DEFAULT_CLIFF_KEYS, type SimilarityMetric } from '../../utils/chem';
import { computeSelfiesTEDMatrix } from '../../utils/selfies';

interface ActivityCliffsViewProps {
  molecules: Molecule[];
  onComparePair?: (i: number, j: number) => void;
}

// ─── Force-directed network types ───────────────────────────────────────────

interface NodePos {
  x: number;
  y: number;
  vx: number;
  vy: number;
  idx: number;
}

interface Edge {
  i: number;
  j: number;
  tanimoto: number;
}

const PROP_OPTIONS = ['MW', 'LogP', 'TPSA', 'HBD', 'HBA', 'RotBonds'];

// ─── Network canvas component ────────────────────────────────────────────────

interface NetworkCanvasProps {
  molecules: Molecule[];
  edges: Edge[];
  nodeProp: string;
  onSelectMol?: (idx: number) => void;
  selectedIdx: number | null;
}

function NetworkCanvas({ molecules, edges, nodeProp, onSelectMol, selectedIdx }: NetworkCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const nodesRef = useRef<NodePos[]>([]);
  const animFrameRef = useRef<number>(0);


  // Initialize positions in a circle and run spring layout
  useEffect(() => {
    const n = molecules.length;
    if (n === 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const W = canvas.offsetWidth || 600;
    const H = canvas.offsetHeight || 500;
    const cx = W / 2;
    const cy = H / 2;
    const r = Math.min(W, H) * 0.38;

    // Init positions on a circle
    nodesRef.current = molecules.map((_, i) => ({
      x: cx + r * Math.cos((2 * Math.PI * i) / n),
      y: cy + r * Math.sin((2 * Math.PI * i) / n),
      vx: 0,
      vy: 0,
      idx: i,
    }));

    const nodes = nodesRef.current;

    // Run 120 force iterations
    for (let iter = 0; iter < 120; iter++) {
      const damping = 0.85;
      const repulseK = 5000;
      const springK = 0.05;
      const springLen = 80;

      // Repulsion: all pairs
      for (let a = 0; a < n; a++) {
        for (let b = a + 1; b < n; b++) {
          const dx = nodes[a].x - nodes[b].x;
          const dy = nodes[a].y - nodes[b].y;
          const d2 = dx * dx + dy * dy + 1;
          const f = repulseK / d2;
          const nx = (dx / Math.sqrt(d2)) * f;
          const ny = (dy / Math.sqrt(d2)) * f;
          nodes[a].vx += nx;
          nodes[a].vy += ny;
          nodes[b].vx -= nx;
          nodes[b].vy -= ny;
        }
      }

      // Attraction: connected pairs
      for (const e of edges) {
        const a = nodes[e.i];
        const b = nodes[e.j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const f = springK * (d - springLen);
        a.vx += (dx / d) * f;
        a.vy += (dy / d) * f;
        b.vx -= (dx / d) * f;
        b.vy -= (dy / d) * f;
      }

      // Center gravity
      for (const nd of nodes) {
        nd.vx += (cx - nd.x) * 0.005;
        nd.vy += (cy - nd.y) * 0.005;
      }

      // Apply damping
      for (const nd of nodes) {
        nd.vx *= damping;
        nd.vy *= damping;
        nd.x += nd.vx;
        nd.y += nd.vy;
        // Keep in bounds
        nd.x = Math.max(20, Math.min(W - 20, nd.x));
        nd.y = Math.max(20, Math.min(H - 20, nd.y));
      }
    }
  }, [molecules, edges]);

  // Draw
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.offsetWidth;
    const H = canvas.offsetHeight;
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
      canvas.width = W * dpr;
      canvas.height = H * dpr;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, H);

    const nodes = nodesRef.current;
    if (nodes.length === 0) return;

    // Compute node size from prop
    const propVals = molecules.map(m => {
      const v = (m.props as unknown as Record<string, number | undefined>)[nodeProp] ?? m.customProps?.[nodeProp];
      return typeof v === 'number' && isFinite(v) ? v : 0;
    });
    const pMin = Math.min(...propVals);
    const pMax = Math.max(...propVals) || 1;
    const nodeRadius = (i: number) => {
      const t = (propVals[i] - pMin) / (pMax - pMin + 1e-9);
      return 5 + t * 12;
    };

    // Draw edges
    ctx.lineWidth = 0.8;
    for (const e of edges) {
      const a = nodes[e.i];
      const b = nodes[e.j];
      if (!a || !b) continue;
      const alpha = 0.2 + e.tanimoto * 0.4;
      ctx.strokeStyle = `rgba(100,150,120,${alpha})`;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // Draw nodes
    for (const nd of nodes) {
      const mol = molecules[nd.idx];
      const isPareto = mol.paretoRank === 1;
      const isSelected = nd.idx === selectedIdx;
      const r = nodeRadius(nd.idx);

      // Outer glow for selected
      if (isSelected) {
        ctx.beginPath();
        ctx.arc(nd.x, nd.y, r + 4, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(92,184,174,0.3)';
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(nd.x, nd.y, r, 0, Math.PI * 2);
      ctx.fillStyle = isPareto ? '#5F7367' : '#6b7280';
      ctx.fill();
      ctx.strokeStyle = isSelected ? '#5CB8AE' : isPareto ? '#9DB8A5' : '#9C9893';
      ctx.lineWidth = isSelected ? 2 : 1;
      ctx.stroke();

      // Label for selected
      if (isSelected) {
        ctx.font = '10px system-ui';
        ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--text').trim() || '#000000';
        ctx.textAlign = 'center';
        ctx.fillText(mol.name, nd.x, nd.y - r - 4);
      }
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }, [molecules, edges, nodeProp, selectedIdx]);

  // Redraw when state changes
  useEffect(() => {
    cancelAnimationFrame(animFrameRef.current);
    animFrameRef.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(animFrameRef.current);
  }, [draw]);

  // Handle click to select node
  const handleClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    const nodes = nodesRef.current;
    let best: number | null = null;
    let bestDist = 20;
    for (const nd of nodes) {
      const d = Math.sqrt((nd.x - mx) ** 2 + (nd.y - my) ** 2);
      if (d < bestDist) { bestDist = d; best = nd.idx; }
    }
    if (best !== null) onSelectMol?.(best);
  }, [onSelectMol]);

  return (
    <canvas
      ref={canvasRef}
      onClick={handleClick}
      style={{ width: '100%', height: '500px', display: 'block', cursor: 'pointer' }}
    />
  );
}

// ─── Main view ───────────────────────────────────────────────────────────────

const CLIFF_METRIC_LABELS: Record<SimilarityMetric, string> = {
  'tanimoto-r2': 'Tanimoto (r=2)',
  'tanimoto-r3': 'Tanimoto (r=3)',
  'tanimoto-r6': 'Tanimoto (r=6)',
  'selfies-ted': 'SELFIES-TED (IBM)',
};

function ActivityCliffsView({ molecules, onComparePair }: ActivityCliffsViewProps) {
  const [minTanimoto, setMinTanimoto] = useState(0.3);
  const [viewMode, setViewMode] = useState<'list' | 'network'>('list');
  const [nodeProp, setNodeProp] = useState('MW');
  // '' = physicochemical profile (default 6 descriptors); otherwise a single
  // property key (e.g. imported activity pChEMBL) for classic SAR activity cliffs.
  const [cliffProp, setCliffProp] = useState('');
  const [networkSelectedIdx, setNetworkSelectedIdx] = useState<number | null>(null);
  const [simMetric, setSimMetric] = useState<SimilarityMetric>('tanimoto-r2');
  const [tedState, setTedState] = useState<{ key: string; matrix: number[][] | null; error: string | null } | null>(null);
  const tedKey = useMemo(() => molecules.map((m) => m.smiles).join('|'), [molecules]);

  useEffect(() => {
    if (simMetric !== 'selfies-ted') return;
    let cancelled = false;
    computeSelfiesTEDMatrix(molecules).then((result) => {
      if (cancelled) return;
      if ('error' in result) setTedState({ key: tedKey, matrix: null, error: result.error });
      else setTedState({ key: tedKey, matrix: result.matrix, error: null });
    });
    return () => { cancelled = true; };
  }, [molecules, simMetric, tedKey]);

  const tedLoading = simMetric === 'selfies-ted' && tedState?.key !== tedKey;
  const tedMatrix = simMetric === 'selfies-ted' && tedState?.key === tedKey ? tedState.matrix : null;
  const tedError = simMetric === 'selfies-ted' && tedState?.key === tedKey ? tedState.error : null;

  const activeMatrix = useMemo(() => {
    if (simMetric === 'selfies-ted') return tedMatrix;
    return computeSimilarityMatrix(molecules, simMetric);
  }, [molecules, simMetric, tedMatrix]);

  // Numeric custom/ADMET/activity columns available as a cliff property.
  const customProps = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const m of molecules) {
      for (const [k, v] of Object.entries(m.customProps ?? {})) {
        if (typeof v === 'number' && isFinite(v) && !seen.has(k)) { seen.add(k); out.push(k); }
      }
    }
    return out;
  }, [molecules]);

  const cliffs = useMemo(() => {
    if (!activeMatrix) return [];
    const keys = cliffProp ? [cliffProp] : DEFAULT_CLIFF_KEYS;
    return computeActivityCliffs(molecules, activeMatrix, minTanimoto, 15, keys);
  }, [molecules, minTanimoto, activeMatrix, cliffProp]);

  // Network edges: all pairs with similarity > threshold
  const networkEdges = useMemo<Edge[]>(() => {
    if (viewMode !== 'network' || molecules.length === 0 || !activeMatrix) return [];
    const edges: Edge[] = [];
    const n = molecules.length;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const t = activeMatrix[i][j];
        if (t >= minTanimoto) edges.push({ i, j, tanimoto: t });
      }
    }
    return edges;
  }, [molecules, minTanimoto, viewMode, activeMatrix]);

  const selectedMol = networkSelectedIdx !== null ? molecules[networkSelectedIdx] : null;

  if (simMetric === 'selfies-ted' && tedLoading) {
    return (
      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-12 text-center text-[13px] text-[var(--text2)]">
        Computing SELFIES-TED embeddings…
      </div>
    );
  }

  if (simMetric === 'selfies-ted' && tedError) {
    return (
      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-12 text-center">
        <p className="text-[13px] text-[var(--status-fail)]">{tedError}</p>
        <p className="text-[12px] text-[var(--text2)] mt-2">Add your HuggingFace token in the Similarity Matrix view to authenticate.</p>
      </div>
    );
  }

  return (
    <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-5">
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-medium text-[var(--text-heading)]">Activity cliffs (structurally similar, property-different)</h3>
          <p
            className="text-[12px] text-[var(--text2)] mt-1 cursor-help"
            title={'Cliff score (SAS) = similarity × ‖Δproperty‖₂\nEach property is min–max normalized to [0,1] across the loaded set, then the Euclidean distance is scaled by the pairwise similarity. Select a single property (e.g. pChEMBL / IC50 / an ADMET endpoint) for a classic SAR activity cliff.'}
          >
            Top pairs by cliff score = similarity × {cliffProp ? `normalized Δ${cliffProp}` : 'normalized property distance'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {/* List / Network toggle */}
          <div className="flex items-center gap-0.5 bg-[var(--bg)] rounded-md border border-[var(--border-10)] p-0.5">
            {(['list', 'network'] as const).map(m => (
              <button
                key={m}
                onClick={() => setViewMode(m)}
                className={`h-6 px-3 text-[11px] font-medium rounded capitalize transition-colors ${
                  viewMode === m
                    ? 'bg-[var(--surface2)] text-[var(--text-heading)] shadow-sm'
                    : 'text-[var(--text2)] hover:text-[var(--text)]'
                }`}
              >
                {m === 'list' ? 'List' : 'Network'}
              </button>
            ))}
          </div>

          {/* Similarity metric */}
          <select
            value={simMetric}
            onChange={e => setSimMetric(e.target.value as SimilarityMetric)}
            className="h-7 text-[11px] px-2 rounded-md border border-[var(--border-10)] bg-[var(--bg)] text-[var(--text)] cursor-pointer focus:outline-none focus:border-[var(--accent)]"
          >
            {(Object.keys(CLIFF_METRIC_LABELS) as SimilarityMetric[]).map(m => (
              <option key={m} value={m}>{CLIFF_METRIC_LABELS[m]}</option>
            ))}
          </select>

          {/* Cliff property: physicochemical profile (default) or a single property (e.g. activity for SAR) */}
          <div className="flex items-center gap-1.5 text-[11px] text-[var(--text2)]" title="Property used for the cliff distance. Choose a single activity/ADMET column (e.g. pChEMBL) for SAR activity cliffs.">
            <span>Cliff on</span>
            <select
              value={cliffProp}
              onChange={e => setCliffProp(e.target.value)}
              className="h-7 text-[11px] px-2 rounded-md border border-[var(--border-10)] bg-[var(--bg)] text-[var(--text)] cursor-pointer focus:outline-none focus:border-[var(--accent)]"
            >
              <option value="">Physicochemical profile</option>
              {customProps.length > 0 && (
                <optgroup label="Activity / ADMET / custom">
                  {customProps.map(p => <option key={p} value={p}>{p}</option>)}
                </optgroup>
              )}
              <optgroup label="Single descriptor">
                {['MW', 'LogP', 'TPSA', 'HBD', 'HBA', 'RotBonds', 'QED'].map(p => <option key={p} value={p}>{p}</option>)}
              </optgroup>
            </select>
          </div>

          {/* Min similarity slider */}
          <div className="flex items-center gap-2 text-[11px] text-[var(--text2)]">
            <span>Min similarity</span>
            <input
              type="range" min="0.1" max="0.8" step="0.05"
              value={minTanimoto}
              onChange={e => setMinTanimoto(parseFloat(e.target.value))}
              className="w-20 accent-[var(--accent2)]"
            />
            <span className="font-mono text-[var(--text)] w-8">{(minTanimoto * 100).toFixed(0)}%</span>
          </div>

          {/* Node size prop (network only) */}
          {viewMode === 'network' && (
            <div className="flex items-center gap-2 text-[11px] text-[var(--text2)]">
              <span>Node size:</span>
              <select
                value={nodeProp}
                onChange={e => setNodeProp(e.target.value)}
                className="h-7 bg-[var(--bg)] border border-[var(--border-10)] rounded-md px-2 text-[11px] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
              >
                {PROP_OPTIONS.map(p => <option key={p} value={p}>{p}</option>)}
                {customProps.length > 0 && (
                  <optgroup label="Activity / ADMET / custom">
                    {customProps.map(p => <option key={p} value={p}>{p}</option>)}
                  </optgroup>
                )}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Network mode */}
      {viewMode === 'network' && (
        <div>
          {/* Legend */}
          <div className="flex flex-wrap items-center gap-4 mb-3 text-[11px] text-[var(--text2)]">
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full inline-block bg-[var(--accent)]" />
              Pareto-optimal
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full inline-block" style={{ background: '#6b7280' }} />
              Dominated
            </span>
            <span className="text-[var(--text2)]/60">Node size ∝ {nodeProp} · Edge opacity ∝ similarity · Click to select</span>
          </div>
          <div className="rounded-lg overflow-hidden border border-[var(--border-5)] bg-[var(--bg)]">
            <NetworkCanvas
              molecules={molecules}
              edges={networkEdges}
              nodeProp={nodeProp}
              onSelectMol={idx => setNetworkSelectedIdx(prev => prev === idx ? null : idx)}
              selectedIdx={networkSelectedIdx}
            />
          </div>

          {/* Selected molecule info */}
          {selectedMol && (
            <div className="mt-3 p-3 bg-[var(--bg)] border border-[var(--border-5)] rounded-lg flex flex-wrap items-center gap-4">
              <div
                className="h-[80px] w-[80px] flex items-center justify-center shrink-0 [&>svg]:max-h-full"
                dangerouslySetInnerHTML={{ __html: getMolSvg(selectedMol.smiles) }}
              />
              <div>
                <div className="text-[13px] font-semibold text-[var(--selection)]">{selectedMol.name}</div>
                <div className="text-[11px] text-[var(--text2)] mt-0.5 font-mono">
                  MW {selectedMol.props.MW.toFixed(0)} · LogP {selectedMol.props.LogP.toFixed(1)} · TPSA {selectedMol.props.TPSA.toFixed(0)}
                </div>
                <div className="text-[11px] text-[var(--text2)] mt-0.5">
                  {selectedMol.paretoRank === 1
                    ? <span className="text-[var(--accent-fg)] font-medium">Pareto-optimal</span>
                    : selectedMol.paretoRank === null
                      ? <span title={`No value for ${selectedMol.missingObjectives?.join(', ')}`}>Unranked</span>
                      : <span>Front {selectedMol.paretoRank}</span>}
                  {' '}· Index {networkSelectedIdx}
                </div>
              </div>
              {onComparePair && cliffs.some(c => c.i === networkSelectedIdx || c.j === networkSelectedIdx) && (
                <button
                  type="button"
                  onClick={() => {
                    const cliff = cliffs.find(c => c.i === networkSelectedIdx || c.j === networkSelectedIdx);
                    if (cliff) onComparePair(cliff.i, cliff.j);
                  }}
                  className="ml-auto h-7 px-3 text-[11px] font-medium bg-[var(--accent)]/30 text-[var(--accent-fg)] rounded-md hover:bg-[var(--accent)]/50 transition-colors"
                >
                  Compare cliff pair
                </button>
              )}
            </div>
          )}

          {/* Network stats */}
          <div className="mt-2 text-[11px] text-[var(--text2)] flex gap-4">
            <span>{molecules.length} nodes</span>
            <span>{networkEdges.length} edges</span>
            <span>{molecules.filter(m => m.paretoRank === 1).length} Pareto-optimal</span>
          </div>
        </div>
      )}

      {/* List mode */}
      {viewMode === 'list' && (
        cliffs.length === 0 ? (
          <div className="py-10 text-center rounded-md border border-[var(--border-5)] bg-[var(--bg)] text-[12px] text-[var(--text2)]">
            No activity cliffs found at this similarity threshold. Lower the threshold or add more analogs.
          </div>
        ) : (
        <div className="space-y-3 max-h-[600px] overflow-y-auto custom-scrollbar">
          {cliffs.map((c, idx) => {
            const mA = molecules[c.i];
            const mB = molecules[c.j];
            return (
              <div
                key={`${c.i}-${c.j}`}
                className="p-3 bg-[var(--bg)] border border-[var(--border-5)] rounded-md"
              >
                {/* Header row */}
                <div className="flex items-center gap-3 mb-3 flex-wrap">
                  <span className="text-[11px] text-[var(--text2)] font-mono w-6">#{idx + 1}</span>
                  <div className="flex items-center gap-3 text-[12px]">
                    <span className="text-[var(--text2)]">{simMetric === 'selfies-ted' ? 'Similarity' : 'Tanimoto'}: <span className="font-mono text-[var(--text-heading)]">{(c.tanimoto * 100).toFixed(0)}%</span></span>
                    <span className="text-[var(--text2)]">Cliff: <span className="font-mono text-[var(--status-warn)]">{c.cliffScore.toFixed(2)}</span></span>
                    <span className="text-[var(--text2)]">Differs in: <span className="text-[var(--text)]">{c.topDifferingProps.join(', ')}</span></span>
                  </div>
                  {onComparePair && (
                    <button
                      type="button"
                      onClick={() => onComparePair(c.i, c.j)}
                      className="ml-auto px-2 py-1 text-[11px] font-medium bg-[var(--accent)]/30 text-[var(--accent-fg)] rounded hover:bg-[var(--accent)]/50 hover:text-[var(--text-heading)] transition-colors"
                    >
                      Compare
                    </button>
                  )}
                </div>
                {/* Side-by-side structure cards */}
                <div className="grid grid-cols-2 gap-3">
                  {[{ mol: mA, color: 'var(--selection)', tag: 'a' }, { mol: mB, color: 'var(--yellow)', tag: 'b' }].map(({ mol, color, tag }) => (
                    <div key={`${mol.smiles}-${tag}`} className="rounded bg-[var(--surface)] border border-[var(--border-5)] p-2 text-center">
                      <div
                        className="flex justify-center h-[100px] items-center mb-1 [&>svg]:max-h-full"
                        dangerouslySetInnerHTML={{ __html: getMolSvg(mol.smiles) }}
                      />
                      <div className="text-[12px] font-medium truncate" style={{ color }}>{mol.name}</div>
                      <div className="text-[10px] text-[var(--text2)] mt-0.5 font-mono">
                        MW {mol.props.MW.toFixed(0)} · LogP {mol.props.LogP.toFixed(1)} · TPSA {mol.props.TPSA.toFixed(0)}
                      </div>
                      {cliffProp && !['MW', 'LogP', 'TPSA'].includes(cliffProp) && (() => {
                        const v = readMolProp(mol, cliffProp);
                        return (
                          <div className="text-[10px] mt-0.5 font-mono text-[var(--status-warn)]">
                            {cliffProp}: {v === undefined ? '—' : Number.isInteger(v) ? String(v) : v.toFixed(2)}
                          </div>
                        );
                      })()}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        )
      )}
    </div>
  );
}

export default React.memo(ActivityCliffsView);