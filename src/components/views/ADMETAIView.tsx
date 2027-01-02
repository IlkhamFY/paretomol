import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Download, X } from 'lucide-react';
import type { Molecule } from '../../utils/types';
import { getMolSvg, getMolSvgHighlighted, detectStructuralAlerts, type AlertHit } from '../../utils/chem';
import ApplicabilityDomain from './ApplicabilityDomain';
import {
  checkAdmetAIHealth,
  predictWithAdmetAI,
  formatAdmetAIValue,
  getAdmetAICategoryColor,
  ADMET_AI_PROPERTY_META,
  PRIMARY_ADMET_KEYS,
  getAdmetAIEndpoint,
  setAdmetAIEndpoint,
  clearEndpointOverride,
  checkApplicabilityDomain,
  interpretAtoms,
  getAtomHeatmapSvg,
  type AtomAttribution,
} from '../../utils/admetAI';
import AdmetTierModal from '../AdmetTierModal';
import { getTierState, clearPersonalSpace, setLocalDetected, getActiveEndpoint, type TierState } from '../../utils/admetTiers';
import {
  ADMET_AI_NOTE,
  categoriesForKeys,
  extractDrugBankPercentiles,
  formatPercentileSummary,
  getAdmetBackend,
  getKermtEndpoint,
  heatmapEndpointsForSources,
  PARETOADMET_HYBRID_NOTE,
  PARETOADMET_ORAL_NOTE,
  presentRadarKeys,
  propertyKeysForDisplay,
  restoreCachedPredictions,
  setAdmetBackend,
  setKermtEndpoint,
  shouldShowRadar,
  sourceLabel,
  sourcesForSingleBackend,
  summarizeRisk,
  usesAdmetAI,
  writePredictionCache,
  type AdmetBackendId,
  type PercentileMap,
  type PercentileTone,
  type PredictionSource,
  type SourceMap,
} from '../../utils/admetBackend';

const PCT_TONE_COLOR: Record<PercentileTone, string> = {
  pass: 'var(--status-pass)',
  warn: 'var(--status-warn)',
  fail: 'var(--status-fail)',
  neutral: 'var(--text2)',
};
import { checkHybridHealth, checkKermtHealth, predictHybrid, predictWithKermt } from '../../utils/kermt';
import { isStrictOfflineMode } from '../../utils/privacy';
import { isLoopbackUrl, sanitizeSpreadsheetCell } from '../../utils/security';

type Category = 'all' | 'absorption' | 'distribution' | 'metabolism' | 'excretion' | 'toxicity';
type ApiStatus = 'idle' | 'checking' | 'connected' | 'partial' | 'error';

// ---------------------------------------------------------------------------
// Radar chart — 8 key ADMET endpoints
// ---------------------------------------------------------------------------

const RADAR_LABELS: Record<string, string> = {
  hERG: 'hERG',
  AMES: 'Ames',
  DILI: 'DILI',
  ClinTox: 'ClinTox',
  HIA_Hou: 'HIA',
  BBB_Martins: 'BBB',
  Lipophilicity_AstraZeneca: 'Lipo',
  Solubility_AqSolDB: 'Solub',
};

/**
 * Normalise a radar value to [0, 1].
 * Classification endpoints are already probabilities (0–1).
 * Lipophilicity (log D, roughly –5 to +8) and Solubility (log mol/L, roughly –14 to +2)
 * are scaled into [0, 1] for display only.
 */
function normaliseRadar(key: string, value: number): number {
  if (key === 'Lipophilicity_AstraZeneca') {
    // map [-5, 8] → [0, 1]
    return Math.max(0, Math.min(1, (value + 5) / 13));
  }
  if (key === 'Solubility_AqSolDB') {
    // map [-14, 2] → [0, 1]
    return Math.max(0, Math.min(1, (value + 14) / 16));
  }
  return Math.max(0, Math.min(1, value));
}

interface RadarChartProps {
  pred: Record<string, number>;
  percentiles?: PercentileMap;
  mode?: 'raw' | 'percentile';
}

const ADMETRadarChart = React.memo(function ADMETRadarChart({ pred, percentiles, mode = 'raw' }: RadarChartProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const usePct = mode === 'percentile' && !!percentiles && presentRadarKeys(percentiles).filter((k) => Number.isFinite(pred[k])).length >= 3;
  const radarKeys = useMemo(
    () => (usePct && percentiles
      ? presentRadarKeys(percentiles).filter((k) => Number.isFinite(pred[k]))
      : presentRadarKeys(pred).filter((k) => Number.isFinite(pred[k]))),
    [usePct, percentiles, pred],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    const W = 240;
    const H = 220;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cx = W / 2;
    const cy = H / 2;
    const R = Math.min(cx, cy) - 36;
    const n = radarKeys.length;
    if (n < 3) return;

    ctx.clearRect(0, 0, W, H);

    // Grid rings
    const rings = 4;
    for (let r = 1; r <= rings; r++) {
      const rr = (R * r) / rings;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
        const x = cx + rr * Math.cos(angle);
        const y = cy + rr * Math.sin(angle);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 1;
      ctx.stroke();
      // ring label offset slightly right so it never overlaps the top vertical spoke
      if (r % 2 === 0) {
        ctx.fillStyle = 'rgba(232,230,227,0.48)';
        ctx.font = '9px sans-serif';
        ctx.textAlign = 'left';
        const lbl = usePct ? `${(r / rings * 100).toFixed(0)}%` : `${(r / rings).toFixed(1)}`;
        ctx.fillText(lbl, cx + 10, cy - rr + 3);
      }
    }

    // Spokes
    for (let i = 0; i < n; i++) {
      const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + R * Math.cos(angle), cy + R * Math.sin(angle));
      ctx.strokeStyle = 'rgba(255,255,255,0.1)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Compute normalised values
    const vals = radarKeys.map(k => (
      usePct && percentiles
        ? Math.max(0, Math.min(1, (percentiles[k] ?? 0) / 100))
        : normaliseRadar(k, pred[k] as number)
    ));

    // Safety-aware fill: for each point, determine if it's "concerning"
    const safetyKeys = new Set(['hERG', 'AMES', 'DILI', 'ClinTox']);
    const isConcernAt = (key: string, v: number): boolean => {
      if (usePct && percentiles) {
        const pct = percentiles[key];
        if (pct === undefined) return false;
        const dir = ADMET_AI_PROPERTY_META[key]?.safeDir ?? null;
        if (dir === 'low') return pct >= 75;
        if (dir === 'high') return pct <= 25;
        return false;
      }
      if (safetyKeys.has(key)) return v > 0.5;
      if (key === 'HIA_Hou') return v < 0.5;
      return false;
    };

    // Build polygon points
    const pts = vals.map((v, i) => {
      const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
      return { x: cx + R * v * Math.cos(angle), y: cy + R * v * Math.sin(angle) };
    });

    // Green fill (safe baseline)
    ctx.beginPath();
    pts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
    ctx.closePath();
    ctx.fillStyle = 'rgba(95, 115, 103, 0.30)';
    ctx.fill();
    ctx.strokeStyle = '#798F81';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Red overlay ONLY on concerning wedges so safe spokes stay sage green
    for (let i = 0; i < n; i++) {
      if (!isConcernAt(radarKeys[i], vals[i])) continue;
      const prev = pts[(i - 1 + n) % n];
      const curr = pts[i];
      const next = pts[(i + 1) % n];
      const midPrevX = (cx + prev.x) / 2;
      const midPrevY = (cy + prev.y) / 2;
      const midNextX = (cx + next.x) / 2;
      const midNextY = (cy + next.y) / 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(midPrevX, midPrevY);
      ctx.lineTo(curr.x, curr.y);
      ctx.lineTo(midNextX, midNextY);
      ctx.closePath();
      ctx.fillStyle = 'rgba(224, 112, 112, 0.22)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(224, 112, 112, 0.65)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }

    // Dots at each vertex
    pts.forEach((p, i) => {
      const isConcern = isConcernAt(radarKeys[i], vals[i]);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = isConcern ? '#E07070' : '#798F81';
      ctx.fill();
    });

    // Labels
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    radarKeys.forEach((key, i) => {
      const label = RADAR_LABELS[key] ?? key;
      const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
      const labelR = R + 22;
      const lx = cx + labelR * Math.cos(angle);
      const ly = cy + labelR * Math.sin(angle);
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fillText(label, lx, ly);
    });
  }, [pred, percentiles, usePct, radarKeys]);

  return (
    <canvas
      ref={canvasRef}
      width={280}
      height={280}
      style={{ display: 'block', margin: '0 auto' }}
    />
  );
});

interface Props {
  molecules: Molecule[];
  selectedMolIdx: number | null;
  setSelectedMolIdx?: (idx: number | null) => void;
  onPredictionsReady?: (predictions: Map<string, Record<string, number>>) => void;
}

const RISK_KEYS = ['hERG', 'AMES', 'DILI', 'ClinTox'] as const;
const RISK_THRESHOLD = 0.5;

/** Structural alert flag keys returned by the ADMET-AI API (boolean 0/1) */
const ALERT_KEYS = ['PAINS_alert', 'BRENK_alert', 'NIH_alert'] as const;

const CATEGORIES: { id: Category; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'absorption', label: 'Absorption' },
  { id: 'distribution', label: 'Distribution' },
  { id: 'metabolism', label: 'Metabolism' },
  { id: 'excretion', label: 'Excretion' },
  { id: 'toxicity', label: 'Toxicity' },
];

/* ─── Structural Alerts (collapsible) ──────────────────────────────────────── */

// ---------------------------------------------------------------------------
// Atom Attribution Heatmap Panel
// ---------------------------------------------------------------------------

const HEATMAP_ENDPOINTS = [
  { key: 'hERG', label: 'hERG (Cardiac)' },
  { key: 'AMES', label: 'Ames (Mutagen)' },
  { key: 'DILI', label: 'DILI (Liver)' },
  { key: 'ClinTox', label: 'ClinTox' },
  { key: 'BBB_Martins', label: 'BBB Penetration' },
  { key: 'HIA_Hou', label: 'HIA Absorption' },
  { key: 'CYP3A4_Veith', label: 'CYP3A4 Inhibitor' },
  { key: 'CYP2D6_Veith', label: 'CYP2D6 Inhibitor' },
  { key: 'Pgp_Broccatelli', label: 'Pgp Inhibitor' },
] as const;

function SourceBadge({ source }: { source: PredictionSource }) {
  const pareto = source === 'paretoadmet';
  return (
    <span
      className={`inline-flex items-center shrink-0 whitespace-nowrap px-1 py-px rounded text-[8px] font-medium tracking-wide ${
        pareto
          ? 'text-[var(--accent-fg)] bg-accent/15 border border-accent/25'
          : 'text-[var(--text2)] bg-[var(--surface2)] border border-[var(--border-5)]'
      }`}
    >
      {sourceLabel(source)}
    </span>
  );
}

function AtomHeatmapPanel({ smiles, pred, endpoints }: { smiles: string; pred: Record<string, number>; endpoints: readonly { key: string; label: string }[] }) {
  const [selectedEndpoint, setSelectedEndpoint] = useState<string>(endpoints[0]?.key ?? 'hERG');
  const [attribution, setAttribution] = useState<AtomAttribution | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  // Reset when molecule changes
  useEffect(() => {
    setAttribution(null);
    setError(null);
    setLoading(false);
    if (endpoints.length > 0 && !endpoints.some(ep => ep.key === selectedEndpoint)) {
      setSelectedEndpoint(endpoints[0].key);
    }
  }, [smiles, endpoints, selectedEndpoint]);

  const handleFetch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await interpretAtoms(smiles, selectedEndpoint);
      setAttribution(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [smiles, selectedEndpoint]);

  const heatmapSvg = useMemo(() => {
    if (!attribution) return '';
    return getAtomHeatmapSvg(smiles, attribution.atom_scores, 280, 220);
  }, [smiles, attribution]);

  const endpointMeta = ADMET_AI_PROPERTY_META[selectedEndpoint];
  const predVal = pred[selectedEndpoint];

  return (
    <div className="border border-[var(--border-5)] rounded-lg overflow-hidden">
      <button
        onClick={() => setExpanded(v => !v)}
        className="w-full flex items-center justify-between px-3 py-2 hover:bg-[var(--surface)] transition-colors text-left"
      >
        <span className="text-[11px] font-medium text-[var(--text2)]">
          Atom attribution · ADMET-AI
        </span>
        <svg
          width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
          className={`text-text2/40 transition-transform ${expanded ? 'rotate-180' : ''}`}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {expanded && (
        <div className="px-4 py-3 border-t border-[var(--border-5)] space-y-3">
          {/* Endpoint selector + fetch button */}
          <div className="flex items-center gap-2">
            <select
              value={selectedEndpoint}
              onChange={e => { setSelectedEndpoint(e.target.value); setAttribution(null); }}
              className="flex-1 h-7 bg-[var(--bg)] border border-[var(--border-10)] rounded-md px-2 text-[11px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
            >
              {endpoints.map(ep => (
                <option key={ep.key} value={ep.key}>{ep.label}</option>
              ))}
            </select>
            <button
              onClick={handleFetch}
              disabled={loading}
              className="h-7 px-3 rounded-md text-[11px] font-medium transition-colors border border-[var(--accent)] text-[var(--text)] hover:bg-accent/20 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5"
            >
              {loading && <span className="w-3 h-3 border border-text2/30 border-t-[var(--text2)] rounded-full animate-spin" />}
              {loading ? 'Computing…' : attribution ? 'Refresh' : 'Compute'}
            </button>
          </div>

          {/* Current prediction value for selected endpoint */}
          {predVal !== undefined && endpointMeta && (
            <div className="flex items-center gap-2 text-[11px]">
              <span className="text-[var(--text2)]">{endpointMeta.label} prediction:</span>
              <span className="font-mono font-semibold" style={{ color: formatAdmetAIValue(selectedEndpoint, predVal).color }}>
                {formatAdmetAIValue(selectedEndpoint, predVal).text}
              </span>
            </div>
          )}

          {error && (
            <div className="p-2 bg-[var(--status-fail-bg)] border border-status-fail/30 rounded text-[11px] text-[var(--status-fail)]">
              {error}
            </div>
          )}

          {/* Heatmap SVG */}
          {attribution && heatmapSvg && (
            <div className="space-y-2">
              <div
                className="mx-auto border border-[var(--border-5)] rounded-lg overflow-hidden [&>svg]:max-h-full [&>svg]:max-w-full flex items-center justify-center"
                style={{ width: 280, height: 220 }}
                dangerouslySetInnerHTML={{ __html: heatmapSvg }}
              />
              {/* Legend */}
              <div className="flex items-center justify-center gap-4 text-[10px] text-[var(--text2)]">
                <div className="flex items-center gap-1.5">
                  <span className="inline-block w-3 h-3 rounded bg-cyan/70" />
                  Reduces
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="inline-block w-3 h-3 rounded bg-[var(--border-20)]" />
                  Neutral
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="inline-block w-3 h-3 rounded bg-status-fail/70" />
                  Increases
                </div>
              </div>
              <p className="text-[10px] text-text2/60 text-center">
                ADMET-AI atom-masking perturbation. Shows which atoms drive the {endpointMeta?.label ?? selectedEndpoint} ADMET-AI prediction.
              </p>
            </div>
          )}

          {/* Empty state */}
          {!attribution && !loading && !error && (
            <p className="text-[11px] text-[var(--text2)] text-center py-2">
              Select an endpoint and click Compute to see which atoms drive the prediction.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

const RULESET_COLORS: Record<string, string> = {
  PAINS: 'bg-[var(--status-warn-bg)] text-[var(--status-warn)] border-status-warn/35',
  Brenk: 'bg-pink/15 text-[var(--pink)] border-pink/35',
  NIH: 'bg-cyan/15 text-[var(--cyan)] border-cyan/35',
};

// Highlight RGBA (0–1) per rule set — colours the isolated fragment in the zoom view.
const RULESET_RGB: Record<string, [number, number, number, number]> = {
  PAINS: [0.90, 0.73, 0.44, 0.62],
  Brenk: [0.77, 0.54, 0.64, 0.60],
  NIH: [0.48, 0.66, 0.72, 0.60],
};

/** Collapse a molecule's hits into distinct alerts (by rule set + name), unioning matched atoms/bonds. */
function distinctAlerts(hits: AlertHit[]): { ruleSet: string; name: string; atoms: number[]; bonds: number[] }[] {
  const map = new Map<string, { ruleSet: string; name: string; atoms: Set<number>; bonds: Set<number> }>();
  for (const h of hits) {
    const key = `${h.ruleSet}:${h.name}`;
    let e = map.get(key);
    if (!e) { e = { ruleSet: h.ruleSet, name: h.name, atoms: new Set(), bonds: new Set() }; map.set(key, e); }
    h.atoms.forEach(a => e!.atoms.add(a));
    h.bonds.forEach(b => e!.bonds.add(b));
  }
  return Array.from(map.values()).map(e => ({ ruleSet: e.ruleSet, name: e.name, atoms: [...e.atoms], bonds: [...e.bonds] }));
}

function StructuralAlertsPanel({ molecules }: { molecules: Molecule[] }) {
  const [expanded, setExpanded] = useState(false); // collapsed by default
  const [hits, setHits] = useState<Map<string, AlertHit[]>>(new Map());
  const [completedScanKey, setCompletedScanKey] = useState('');
  const [zoom, setZoom] = useState<{ mol: Molecule; hits: AlertHit[] } | null>(null);
  const [zoomAlert, setZoomAlert] = useState<number | null>(null); // index into distinct alerts; null = all
  const closeZoom = useCallback(() => { setZoom(null); setZoomAlert(null); }, []);

  const scanKey = molecules.map(m => m.smiles).join('|');
  const detecting = scanKey !== '' && completedScanKey !== scanKey;
  const scanned = scanKey !== '' && completedScanKey === scanKey;

  const flagged = useMemo(() =>
    molecules.filter(mol => (hits.get(mol.smiles) ?? []).length > 0),
    [molecules, hits]
  );

  // Scan every molecule with RDKit SMARTS. Independent of the prediction backend.
  useEffect(() => {
    if (!scanKey) return;
    let cancelled = false;
    (async () => {
      const map = new Map<string, AlertHit[]>();
      for (const mol of molecules) {
        if (cancelled) return;
        try { map.set(mol.smiles, await detectStructuralAlerts(mol.smiles)); }
        catch { map.set(mol.smiles, []); }
        if (!cancelled) setHits(new Map(map));
      }
      if (!cancelled) setCompletedScanKey(scanKey);
    })();
    return () => { cancelled = true; };
  }, [scanKey, molecules]);

  // Close the zoom overlay on Escape.
  useEffect(() => {
    if (!zoom) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeZoom(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoom, closeZoom]);

  if (!scanned) {
    return (
      <div className="flex items-center gap-2 px-3 py-2 bg-[var(--surface)] border border-[var(--border-5)] rounded text-[12px] text-[var(--text2)]">
        Scanning RDKit structural alerts…
      </div>
    );
  }

  if (flagged.length === 0) {
    return (
      <div className="flex items-center gap-2 px-3 py-2 bg-[var(--status-pass-bg)] border border-status-pass/30 rounded text-[12px] text-[var(--status-pass)]">
        No RDKit structural alerts (PAINS / Brenk / NIH) detected.
      </div>
    );
  }

  // ── Zoom overlay state (large depiction + per-alert isolation) ──
  const zoomDistinct = zoom ? distinctAlerts(zoom.hits) : [];
  const zoomSel = zoom && zoomAlert != null ? zoomDistinct[zoomAlert] : null;
  const zoomAtoms = zoom ? (zoomSel ? zoomSel.atoms : Array.from(new Set(zoom.hits.flatMap(x => x.atoms)))) : [];
  const zoomBonds = zoom ? (zoomSel ? zoomSel.bonds : Array.from(new Set(zoom.hits.flatMap(x => x.bonds)))) : [];
  const zoomSvg = zoom ? getMolSvgHighlighted(zoom.mol.smiles, zoomAtoms, zoomBonds, { width: 560, height: 440, color: zoomSel ? RULESET_RGB[zoomSel.ruleSet] : undefined }) : '';

  return (
    <>
      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg overflow-hidden">
        <button
          type="button"
          onClick={() => setExpanded(v => !v)}
          aria-expanded={expanded}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 hover:bg-surface2/40 transition-colors text-left"
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: flagged.length > 0 ? 'var(--status-warn)' : 'var(--status-pass)' }}
            />
            <span className="text-[11.5px] font-medium text-[var(--text)] truncate">Structural alerts</span>
            <span className="text-[11px] text-[var(--text2)] whitespace-nowrap">
              {flagged.length} flagged
              {expanded && detecting && <span className="text-text2/60"> · localizing…</span>}
            </span>
          </span>
          <svg
            width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            className={`text-text2/50 transition-transform shrink-0 ${expanded ? 'rotate-180' : ''}`}
          >
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>
        {expanded && (
          <div className="px-3 py-2.5 border-t border-[var(--border-5)] space-y-3">
            <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2.5">
              {flagged.map(mol => {
                const h = hits.get(mol.smiles);
                const atoms = h ? Array.from(new Set(h.flatMap(x => x.atoms))) : [];
                const bonds = h ? Array.from(new Set(h.flatMap(x => x.bonds))) : [];
                const svg = h && atoms.length ? getMolSvgHighlighted(mol.smiles, atoms, bonds, { width: 320, height: 240 }) : getMolSvg(mol.smiles);
                const canZoom = !!(h && atoms.length);
                // Distinct matched alert names grouped by rule set.
                const byRule = new Map<string, string[]>();
                for (const x of h ?? []) {
                  const arr = byRule.get(x.ruleSet) ?? [];
                  if (!arr.includes(x.name)) arr.push(x.name);
                  byRule.set(x.ruleSet, arr);
                }
                return (
                  <div key={mol.smiles} className="rounded-md bg-[var(--surface)] border border-[var(--border-5)] p-2 text-center">
                    <div
                      onClick={() => { if (canZoom) { setZoom({ mol, hits: h! }); setZoomAlert(null); } }}
                      title={canZoom ? 'Click to enlarge and isolate each fragment' : undefined}
                      className={`relative group flex justify-center items-center h-[150px] mb-1 rounded transition-colors ${canZoom ? 'cursor-zoom-in hover:bg-[var(--bg)]' : ''}`}
                    >
                      <div className="flex items-center justify-center [&>svg]:max-h-[150px] [&>svg]:max-w-full" dangerouslySetInnerHTML={{ __html: svg }} />
                      {canZoom && (
                        <span className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 transition-opacity text-[var(--text2)] bg-surface/80 rounded p-0.5">
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /><line x1="11" y1="8" x2="11" y2="14" /><line x1="8" y1="11" x2="14" y2="11" /></svg>
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-medium text-[var(--text)] truncate" title={mol.name.replace(/_/g, ' ')}>{mol.name.replace(/_/g, ' ')}</div>
                    <div className="mt-1 flex flex-wrap justify-center gap-1">
                      {byRule.size === 0 && (h ? (
                        <span className="text-[10px] text-text2/50">fragment not localized</span>
                      ) : (
                        <span className="text-[10px] text-text2/50">…</span>
                      ))}
                      {Array.from(byRule.entries()).map(([rs, names]) => {
                        const cleanNames = names.map(n => n.replace(/_/g, ' '));
                        return (
                          <span
                            key={rs}
                            title={`${rs}: ${cleanNames.join(', ')}`}
                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-medium border ${RULESET_COLORS[rs] ?? 'bg-[var(--border-10)] text-[var(--text2)] border-transparent'}`}
                          >
                            {rs}: {cleanNames.slice(0, 2).join(', ')}{cleanNames.length > 2 ? ` +${cleanNames.length - 2}` : ''}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="text-[10px] text-text2/50 leading-relaxed">
              RDKit FilterCatalog alerts matched client-side. Highlighted atoms mark the matched substructure: click a molecule to enlarge it and isolate each alert. PAINS: pan-assay interference; Brenk: reactive/undesirable groups; NIH: assay-interference / reactivity.
            </p>
          </div>
        )}
      </div>

      {/* Zoom / inspect overlay */}
      {zoom && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-[var(--overlay)] backdrop-blur-sm p-4"
          onClick={closeZoom}
        >
          <div
            className="bg-[var(--surface)] border border-[var(--border-10)] rounded-xl shadow-2xl p-4 w-full max-w-[640px]"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-2">
              <div className="text-[14px] font-semibold text-[var(--text-heading)] truncate">{zoom.mol.name}</div>
              <button
                type="button"
                onClick={closeZoom}
                title="Close (Esc)"
                className="text-[var(--text2)] hover:text-[var(--text)] p-1 rounded hover:bg-[var(--bg)]"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
              </button>
            </div>
            <div
              className="flex justify-center bg-[var(--bg)] rounded-lg p-3 [&>svg]:w-full [&>svg]:h-auto"
              dangerouslySetInnerHTML={{ __html: zoomSvg }}
            />
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[var(--text2)] mr-0.5">Show:</span>
              <button
                type="button"
                onClick={() => setZoomAlert(null)}
                className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${zoomAlert === null ? 'bg-[var(--status-warn-bg)] text-[var(--status-warn)] border-status-warn/40' : 'bg-[var(--bg)] text-[var(--text2)] border-[var(--border-10)] hover:text-[var(--text)]'}`}
              >
                All fragments
              </button>
              {zoomDistinct.map((d, i) => (
                <button
                  key={`${d.ruleSet}:${d.name}`}
                  type="button"
                  onClick={() => setZoomAlert(i)}
                  className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${zoomAlert === i ? `${RULESET_COLORS[d.ruleSet] ?? ''} ring-1 ring-current` : 'bg-[var(--bg)] text-[var(--text2)] border-[var(--border-10)] hover:text-[var(--text)]'}`}
                >
                  {d.ruleSet}: {d.name.replace(/_/g, ' ')}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[10px] text-text2/60">Click an alert to isolate its fragment (coloured by rule set). Esc or click outside to close.</p>
          </div>
        </div>
      )}
    </>
  );
}

function ADMETAIView({ molecules, selectedMolIdx, setSelectedMolIdx, onPredictionsReady }: Props) {
  // Separate drawer state so switching to ADMET never auto-opens a blocking drawer.
  const [drawerMolIdx, setDrawerMolIdx] = useState<number | null>(null);
  const [apiStatus, setApiStatus] = useState<ApiStatus>('idle');
  const [partialLabel, setPartialLabel] = useState<string>('Partial');
  const [tierState, setTierState] = useState<TierState>(getTierState);
  const [showTierModal, setShowTierModal] = useState(false);
  const [backend, setBackend] = useState<AdmetBackendId>(getAdmetBackend);
  const [endpoint, setEndpoint] = useState(() => (
    getAdmetBackend() === 'paretoadmet' ? getKermtEndpoint() : getAdmetAIEndpoint()
  ));
  const [paretoEndpoint, setParetoEndpoint] = useState(() => getKermtEndpoint());
  const [showConfig, setShowConfig] = useState(false);
  const [category, setCategory] = useState<Category>('all');
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  const restoredCache = restoreCachedPredictions(molecules, getAdmetBackend());

  // Restore predictions only when the cached backend matches the current model.
  const [predictions, setPredictions] = useState<Map<string, Record<string, number>>>(
    () => restoredCache?.predictions ?? new Map(),
  );
  const [sources, setSources] = useState<Map<string, SourceMap>>(
    () => restoredCache?.sources ?? new Map(),
  );
  const [percentiles, setPercentiles] = useState<Map<string, PercentileMap>>(
    () => restoredCache?.percentiles ?? new Map(),
  );
  const [radarMode, setRadarMode] = useState<'raw' | 'percentile'>('raw');

  useEffect(() => {
    if (drawerMolIdx === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setDrawerMolIdx(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerMolIdx]);

  const isRemoteBlocked = useCallback((targetBackend: AdmetBackendId) => {
    if (!isStrictOfflineMode()) return false;
    if (targetBackend === 'paretoadmet') {
      const ep = getKermtEndpoint();
      return Boolean(ep) && !isLoopbackUrl(ep);
    }
    if (targetBackend === 'admet-ai') {
      return !isLoopbackUrl(getAdmetAIEndpoint());
    }
    const kEp = getKermtEndpoint();
    return (Boolean(kEp) && !isLoopbackUrl(kEp)) || !isLoopbackUrl(getAdmetAIEndpoint());
  }, []);

  const offlineBlocked = isRemoteBlocked(backend);

  // Check health on mount; refresh tier state after to pick up detectLocalServer() result from App.tsx
  useEffect(() => {
    if (isRemoteBlocked(backend)) {
      setApiStatus('idle');
      setWarnings(['Strict offline mode blocks remote ADMET requests.']);
      return;
    }
    if (backend === 'paretoadmet' && !getKermtEndpoint()) {
      setApiStatus('idle');
      return;
    }
    setApiStatus('checking');
    if (backend === 'hybrid') {
      checkHybridHealth().then(({ pareto, admet }) => {
        if (pareto && admet) {
          setApiStatus('connected');
          setWarnings([]);
        } else if (pareto || admet) {
          setApiStatus('partial');
          setPartialLabel(admet ? 'ADMET-AI only' : 'ParetoADMET only');
          setWarnings([
            admet
              ? 'ParetoADMET Space unreachable. Showing ADMET-AI predictions.'
              : 'ADMET-AI Space unreachable. Showing ParetoADMET oral endpoints.',
          ]);
        } else {
          setApiStatus('error');
          setWarnings([
            'ParetoADMET and ADMET-AI health checks failed. Check your connection or endpoint configuration.',
          ]);
        }
        setTierState(getTierState());
      });
      return;
    }
    const check = backend === 'paretoadmet' ? checkKermtHealth : checkAdmetAIHealth;
    check().then(ok => {
      setApiStatus(ok ? 'connected' : 'error');
      setTierState(getTierState());
    });
  }, [backend, isRemoteBlocked]);

  const allKeys = useMemo(() => {
    const rows = Array.from(predictions.values());
    return propertyKeysForDisplay(backend, rows, 'all', PRIMARY_ADMET_KEYS, ADMET_AI_PROPERTY_META);
  }, [backend, predictions]);

  const visibleCategories = useMemo(() => {
    const present = new Set(categoriesForKeys(allKeys, ADMET_AI_PROPERTY_META));
    return CATEGORIES.filter(c => c.id === 'all' || present.has(c.id));
  }, [allKeys]);

  useEffect(() => {
    if (category !== 'all' && !visibleCategories.some(c => c.id === category)) {
      setCategory('all');
    }
  }, [category, visibleCategories]);

  // Filtered property keys. ParetoADMET 4-oral lists whatever the fine-tune returned.
  const filteredKeys = useMemo(() => {
    const rows = Array.from(predictions.values());
    return propertyKeysForDisplay(backend, rows, category, PRIMARY_ADMET_KEYS, ADMET_AI_PROPERTY_META);
  }, [backend, category, predictions]);

  // Auto-predict when API is connected and molecules are loaded
  // If predictions were restored from customProps, mark fingerprint as done
  const predictedForRef = React.useRef<string | null>(
    predictions.size > 0 ? molecules.map(m => m.smiles).sort().join('|') : null
  );
  useEffect(() => {
    if ((apiStatus !== 'connected' && apiStatus !== 'partial') || molecules.length === 0 || loading) return;
    const fingerprint = molecules.map(m => m.smiles).sort().join('|');
    if (predictions.size > 0 && predictedForRef.current === fingerprint) return;
    if (predictedForRef.current === fingerprint) return;
    predictedForRef.current = fingerprint;
    const timer = setTimeout(() => handlePredict(), 50);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiStatus, molecules]);

  const handlePredict = useCallback(async () => {
    if (molecules.length === 0) return;
    if (isRemoteBlocked(backend)) {
      setError('Strict offline mode blocks remote ADMET requests.');
      setApiStatus('idle');
      return;
    }
    // Update fingerprint on manual re-predict too
    predictedForRef.current = molecules.map(m => m.smiles).sort().join('|');
    setLoading(true);
    setError(null);
    setProgress({ done: 0, total: molecules.length });
    try {
      const inputs = molecules.map(m => ({ name: m.name, smiles: m.smiles }));
      const onBatch = (done: number, total: number) => setProgress({ done, total });
      let results: Array<Record<string, number | string> & { name: string; smiles: string }>;
      let sourceRows: SourceMap[];
      if (backend === 'hybrid') {
        const merged = await predictHybrid(inputs, onBatch);
        results = merged.results;
        sourceRows = merged.sources;
        setWarnings(merged.warnings);
      } else if (backend === 'paretoadmet') {
        results = await predictWithKermt(inputs, onBatch);
        sourceRows = sourcesForSingleBackend(results, 'paretoadmet');
        setWarnings([]);
      } else {
        results = await predictWithAdmetAI(inputs, onBatch);
        sourceRows = sourcesForSingleBackend(results, 'admet-ai');
        setWarnings([]);
      }
      const predMap = new Map<string, Record<string, number>>();
      const sourceMap = new Map<string, SourceMap>();
      const pctMap = new Map<string, PercentileMap>();
      const cacheSources: Record<string, SourceMap> = {};
      const cachePercentiles: Record<string, PercentileMap> = {};
      const acceptedKeys = backend === 'paretoadmet'
        ? null
        : new Set<string>(PRIMARY_ADMET_KEYS);
      results.forEach((r, i) => {
        const vals: Record<string, number> = {};
        const src: SourceMap = { ...(sourceRows[i] ?? {}) };
        const pcts = extractDrugBankPercentiles(r);
        for (const [key, v] of Object.entries(r)) {
          if (key === 'name' || key === 'smiles') continue;
          if (acceptedKeys && !acceptedKeys.has(key) && !(ALERT_KEYS as readonly string[]).includes(key)) continue;
          if (typeof v === 'number') vals[key] = v;
        }
        // ADMET-AI also returns structural-alert flags. ParetoADMET fine-tunes do not,
        // and a missing flag must not become a stored 0.
        if (usesAdmetAI(backend) && sourceRows[i]) {
          for (const ak of ALERT_KEYS) {
            const raw = r[ak];
            if (raw === undefined) continue;
            const isAlert = raw === 1 || raw === '1' || raw === 'true';
            vals[ak] = typeof raw === 'number' ? raw : (isAlert ? 1 : 0);
            src[ak] = 'admet-ai';
          }
        }
        predMap.set(r.smiles, vals);
        sourceMap.set(r.smiles, src);
        cacheSources[r.smiles] = src;
        if (Object.keys(pcts).length > 0) {
          pctMap.set(r.smiles, pcts);
          cachePercentiles[r.smiles] = pcts;
        }
      });
      setPredictions(predMap);
      setSources(sourceMap);
      setPercentiles(pctMap);
      writePredictionCache(
        backend,
        cacheSources,
        Object.keys(cachePercentiles).length > 0 ? cachePercentiles : undefined,
      );
      onPredictionsReady?.(predMap);
      if (backend === 'hybrid') {
        const hasPareto = sourceRows.some(s => Object.values(s).includes('paretoadmet'));
        const hasAdmet = sourceRows.some(s => Object.values(s).includes('admet-ai'));
        if (hasPareto && hasAdmet) {
          setApiStatus('connected');
        } else if (hasPareto || hasAdmet) {
          setApiStatus('partial');
          setPartialLabel(hasAdmet ? 'ADMET-AI only' : 'ParetoADMET only');
        } else {
          setApiStatus('error');
        }
      } else {
        setApiStatus('connected'); // mark as connected after successful prediction (e.g. Space woke up)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [molecules, onPredictionsReady, backend, isRemoteBlocked]);

  const handleBackendChange = useCallback((id: AdmetBackendId) => {
    setAdmetBackend(id);
    setBackend(id);
    setError(null);
    setEndpoint(id === 'paretoadmet' ? getKermtEndpoint() : getAdmetAIEndpoint());
    setParetoEndpoint(getKermtEndpoint());
    setPredictions(new Map());
    setSources(new Map());
    setPercentiles(new Map());
    setWarnings([]);
    predictedForRef.current = null;
  }, []);

  const handleEndpointSave = useCallback((url: string) => {
    setEndpoint(url);
    if (backend === 'paretoadmet') {
      // ParetoADMET URL is stored on its own and must not clear the ADMET-AI tier or override.
      setKermtEndpoint(url);
      setParetoEndpoint(url);
      if (!url.trim()) {
        setApiStatus('idle');
        return;
      }
      if (isRemoteBlocked(backend)) {
        setApiStatus('idle');
        setWarnings(['Strict offline mode blocks remote ADMET requests.']);
        return;
      }
      setApiStatus('checking');
      checkKermtHealth().then(ok => setApiStatus(ok ? 'connected' : 'error'));
      return;
    }
    // Manual override clears tier markers — user is explicitly bypassing the tier system
    clearPersonalSpace();
    setLocalDetected(false);
    setAdmetAIEndpoint(url);
    setTierState(getTierState()); // tier = 'shared' after clearing
    if (isRemoteBlocked(backend)) {
      setApiStatus('idle');
      setWarnings(['Strict offline mode blocks remote ADMET requests.']);
      return;
    }
    setApiStatus('checking');
    checkAdmetAIHealth().then(ok => setApiStatus(ok ? 'connected' : 'error'));
  }, [backend, isRemoteBlocked]);

  const handleResetToShared = useCallback(() => {
    clearPersonalSpace();
    setLocalDetected(false);
    clearEndpointOverride();
    setEndpoint(getActiveEndpoint()); // returns shared URL after clearing
    setTierState(getTierState());
    setApiStatus('checking');
    checkAdmetAIHealth().then(ok => setApiStatus(ok ? 'connected' : 'error'));
  }, []);

  // Download ADMET-AI predictions as CSV
  const handleDownloadADMET = useCallback(() => {
    if (predictions.size === 0) return;
    const escape = (v: unknown) => {
      if (v === null || v === undefined) return '';
      const s = sanitizeSpreadsheetCell(String(v));
      return '"' + s.replace(/"/g, '""') + '"';
    };
    const keys = filteredKeys;
    const header = ['Name', 'SMILES', ...keys.map(k => {
      const meta = ADMET_AI_PROPERTY_META[k];
      return meta ? meta.label : k;
    })];
    const rows = molecules.map(m => {
      const pred = predictions.get(m.smiles);
      return [
        escape(m.name),
        escape(m.smiles),
        ...keys.map(k => pred?.[k] != null ? String(pred[k]) : ''),
      ].join(',');
    });
    const csv = [header.map(h => escape(h)).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `paretomol_admet_${molecules.length}mol.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [predictions, molecules, filteredKeys]);

  // Risk summary
  const riskSummary = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const rk of RISK_KEYS) counts[rk] = 0;
    for (const mol of molecules) {
      const pred = predictions.get(mol.smiles);
      if (!pred) continue;
      for (const rk of RISK_KEYS) {
        if (pred[rk] !== undefined && pred[rk] > RISK_THRESHOLD) counts[rk]++;
      }
    }
    return counts;
  }, [molecules, predictions]);

  // Selected molecule predictions
  const selectedMol = drawerMolIdx != null ? molecules[drawerMolIdx] : null;
  const selectedPred = selectedMol ? predictions.get(selectedMol.smiles) : null;

  const modelNote = backend === 'hybrid'
    ? PARETOADMET_HYBRID_NOTE
    : backend === 'paretoadmet'
      ? PARETOADMET_ORAL_NOTE
      : ADMET_AI_NOTE;

  const statusBadge = (
    <span
      className={`inline-flex items-center gap-1.5 h-8 px-2 rounded-lg text-[11px] font-medium border bg-[var(--surface)] whitespace-nowrap ${
        apiStatus === 'partial'
          ? 'border-status-warn/35 text-[var(--status-warn)]'
          : 'border-[var(--border-10)]'
      }`}
      title={warnings.length > 0 ? warnings.join(' ') : undefined}
    >
      <span
        className="w-1.5 h-1.5 rounded-full shrink-0"
        style={{
          backgroundColor:
            apiStatus === 'connected' ? 'var(--status-pass)' :
            apiStatus === 'partial' ? 'var(--status-warn)' :
            apiStatus === 'error' ? 'var(--status-fail)' : 'var(--text2)',
        }}
      />
      {apiStatus === 'connected' ? 'Connected' :
       apiStatus === 'partial' ? partialLabel :
       apiStatus === 'checking' ? 'Checking...' :
       apiStatus === 'error' ? (tierState.tier === 'personal' ? 'Space sleeping' : 'Error') : 'Not started'}
      {tierState.tier === 'personal' && (
        <span className="ml-1 px-1.5 py-0.5 rounded text-[9px] font-medium bg-accent/20 text-[var(--accent-fg)] border border-accent/30">
          Your Space
        </span>
      )}
      {tierState.tier === 'local' && (
        <span className="ml-1 px-1.5 py-0.5 rounded text-[9px] font-medium bg-cyan/15 text-[var(--cyan)] border border-cyan/35">
          Local · Private
        </span>
      )}
    </span>
  );

  return (
    <div className="space-y-2">
      {/* Unified single-row top bar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={backend}
            onChange={e => handleBackendChange(e.target.value as AdmetBackendId)}
            className="h-8 box-border px-2 py-0 leading-none bg-[var(--surface)] border border-[var(--border-10)] rounded-lg text-[11.5px] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
            aria-label="ParetoADMET model"
            title={modelNote}
          >
            <option value="hybrid">ParetoADMET (SOTA)</option>
            <option value="paretoadmet">ParetoADMET (4 oral)</option>
            <option value="admet-ai">ADMET-AI</option>
          </select>
          {statusBadge}
          <button
            type="button"
            onClick={() => setShowConfig(v => !v)}
            className="h-8 px-2.5 rounded-lg text-[11px] font-medium bg-[var(--surface)] border border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text-heading)] hover:border-[var(--border-20)] transition-colors whitespace-nowrap"
          >
            Endpoint
          </button>
          {usesAdmetAI(backend) && tierState.tier === 'shared' && (
            <button
              type="button"
              onClick={() => setShowTierModal(true)}
              className="h-8 px-2 rounded-lg text-[11px] font-medium text-[var(--accent-fg)] border border-accent/35 hover:bg-accent/10 transition-colors whitespace-nowrap"
              title="Deploy your own ADMET-AI Space for unlimited predictions"
            >
              Unlimited
            </button>
          )}
        </div>
        {predictions.size > 0 && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleDownloadADMET}
              className="h-8 px-2.5 rounded-lg text-[11px] font-medium transition-colors bg-[var(--surface)] border border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text-heading)] hover:border-[var(--border-20)] inline-flex items-center gap-1.5 whitespace-nowrap"
              title="Download ADMET predictions as CSV"
            >
              <Download size={12} />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={handlePredict}
              disabled={loading}
              title="Re-run ADMET predictions"
              className="h-8 px-2 rounded-lg text-[11px] font-medium transition-colors bg-[var(--surface)] border border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text-heading)] hover:border-[var(--border-20)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 whitespace-nowrap"
            >
              {loading && <span className="w-3 h-3 border border-text2/30 border-t-[var(--text2)] rounded-full animate-spin" />}
              Re-run
            </button>
          </div>
        )}
      </div>

      {/* Quiet 1-line model description when empty or configuring endpoint */}
      {(predictions.size === 0 || showConfig) && (
        <p className="text-[11.5px] text-[var(--text2)] leading-snug">
          {modelNote}
        </p>
      )}

      {/* Progress bar */}
      {loading && (
        <div className="space-y-1.5">
          <div className="h-1.5 bg-[var(--surface2)] rounded-full overflow-hidden relative">
            {progress.total > 50 && progress.done > 0 ? (
              <div
                className="h-full bg-[var(--accent)] rounded-full transition-all duration-300"
                style={{ width: `${(progress.done / progress.total) * 100}%` }}
              />
            ) : (
              <div className="absolute inset-0 overflow-hidden rounded-full">
                <div
                  className="h-full w-1/3 bg-accent/70 rounded-full"
                  style={{ animation: 'indeterminate 1.4s ease-in-out infinite' }}
                />
              </div>
            )}
          </div>
          <div className="text-[11px] text-[var(--text2)]">
            {progress.total > 50 && progress.done > 0
              ? `Predicting ${progress.done} / ${progress.total} molecules...`
              : `Predicting ${molecules.length} molecule${molecules.length !== 1 ? 's' : ''}...`}
          </div>
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="p-3 bg-[var(--status-fail-bg)] border border-status-fail/30 rounded text-[12px] text-[var(--status-fail)]">
          {error}
        </div>
      )}

      {warnings.length > 0 && (
        <div className="px-2.5 py-1.5 bg-[var(--status-warn-bg)] border border-status-warn/30 rounded text-[11px] text-[var(--status-warn)] space-y-0.5">
          {warnings.map(w => <p key={w}>{w}</p>)}
        </div>
      )}

      {/* Configure endpoint */}
      {showConfig && (
        <div className="p-4 bg-[var(--surface)] border border-[var(--border-5)] rounded-lg space-y-3">
          <div className="text-[11px] text-[var(--text2)] uppercase tracking-wider font-medium">Endpoint</div>
          {backend === 'hybrid' && (
            <div className="space-y-2">
              <label className="block text-[11px] text-[var(--text2)]">
                ParetoADMET Space
                <div className="flex gap-2 mt-1">
                  <input
                    type="text"
                    value={paretoEndpoint}
                    onChange={e => setParetoEndpoint(e.target.value)}
                    className="flex-1 px-3 py-1.5 bg-[var(--bg)] border border-[var(--border-10)] rounded text-[12px] text-[var(--text)] font-mono focus:outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    onClick={() => {
                      setKermtEndpoint(paretoEndpoint);
                      if (isRemoteBlocked(backend)) {
                        setApiStatus('idle');
                        setWarnings(['Strict offline mode blocks remote ADMET requests.']);
                        return;
                      }
                      setApiStatus('checking');
                      checkHybridHealth().then(({ pareto, admet }) => {
                        if (pareto && admet) {
                          setApiStatus('connected');
                          setWarnings([]);
                        } else if (pareto || admet) {
                          setApiStatus('partial');
                          setPartialLabel(admet ? 'ADMET-AI only' : 'ParetoADMET only');
                          setWarnings([
                            admet
                              ? 'ParetoADMET Space unreachable. Showing ADMET-AI predictions.'
                              : 'ADMET-AI Space unreachable. Showing ParetoADMET oral endpoints.',
                          ]);
                        } else {
                          setApiStatus('error');
                          setWarnings([
                            'ParetoADMET and ADMET-AI health checks failed. Check your connection or endpoint configuration.',
                          ]);
                        }
                      });
                    }}
                    className="h-8 px-3 bg-[var(--accent)] text-white text-[11px] font-medium rounded-md hover:bg-[var(--accent2)] transition-colors"
                  >
                    Save
                  </button>
                </div>
              </label>
            </div>
          )}
          <div className="flex gap-2">
            <input
              type="text"
              value={backend === 'paretoadmet' ? paretoEndpoint : endpoint}
              onChange={e => backend === 'paretoadmet' ? setParetoEndpoint(e.target.value) : setEndpoint(e.target.value)}
              className="flex-1 h-8 px-3 bg-[var(--bg)] border border-[var(--border-10)] rounded-md text-[12px] text-[var(--text)] font-mono focus:outline-none focus:border-[var(--accent)]"
            />
            <button
              onClick={() => handleEndpointSave(backend === 'paretoadmet' ? paretoEndpoint : endpoint)}
              className="h-8 px-3 bg-[var(--accent)] text-white text-[11px] font-medium rounded-md hover:bg-[var(--accent2)] transition-colors"
            >
              Save
            </button>
          </div>
          <div className="flex items-center justify-between">
            <p className="text-[11px] text-[var(--text2)] leading-relaxed">
              {backend === 'paretoadmet'
                ? 'URL of the ParetoADMET Space serving the fine-tuned oral checkpoint (POST /predict). Leave empty to make no request. This does not change the ADMET-AI endpoint.'
                : backend === 'hybrid'
                  ? 'ADMET-AI FastAPI service used to fill the remaining hybrid endpoints. The ParetoADMET URL above stays independent.'
                  : 'Self-hosted ADMET-AI FastAPI service (Chemprop D-MPNN, TDC #1 benchmark).'}
            </p>
            {usesAdmetAI(backend) && tierState.tier !== 'shared' && (
              <button
                onClick={handleResetToShared}
                className="ml-3 shrink-0 text-[10px] text-[var(--text2)] hover:text-[var(--status-fail)] transition-colors whitespace-nowrap"
                title="Remove personal/local configuration and return to shared HF Space"
              >
                Reset to shared
              </button>
            )}
          </div>
          {apiStatus === 'error' && tierState.tier === 'personal' && (
            <div className="p-3 bg-[var(--surface2)] border border-[var(--border-5)] rounded text-[11px] text-[var(--text2)] space-y-1">
              <div className="font-medium text-[var(--text)]">Space is sleeping</div>
              <p>Free HF Spaces sleep after inactivity. Click <strong className="text-[var(--text)]">Re-run</strong> to send a request. The Space will wake up in ~30 seconds.</p>
            </div>
          )}
          {apiStatus === 'error' && tierState.tier === 'local' && (
            <div className="p-3 bg-[var(--surface2)] border border-[var(--border-5)] rounded text-[11px] text-[var(--text2)] space-y-2">
              <div className="font-medium text-[var(--text)]">Setup guide</div>
              <p>Run locally:</p>
              <code className="block bg-[var(--bg)] p-2 rounded font-mono text-[10px] text-[var(--text)]">
                pip install admet-ai fastapi uvicorn && python -m admet_ai.web
              </code>
              <p>Or point to the HuggingFace Space endpoint.</p>
            </div>
          )}
        </div>
      )}

      {/* Category segmented rail + clickable risk summary pills on one row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-nowrap overflow-x-auto scrollbar-none max-w-full items-center p-0.5 rounded-lg bg-[var(--surface)] border border-[var(--border-10)]">
          {visibleCategories.map(c => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`h-7 px-2.5 rounded-md text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                category === c.id
                  ? 'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]'
                  : 'text-[var(--text2)] hover:text-[var(--text)]'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        {predictions.size > 0 && RISK_KEYS.some(rk => filteredKeys.includes(rk)) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {RISK_KEYS.map(rk => {
              const count = riskSummary[rk];
              const meta = ADMET_AI_PROPERTY_META[rk];
              const isClear = count === 0;
              const canJumpTox = visibleCategories.some(c => c.id === 'toxicity');
              return (
                <button
                  key={rk}
                  type="button"
                  disabled={!canJumpTox}
                  onClick={() => canJumpTox && setCategory('toxicity')}
                  title={canJumpTox ? `Filter to Toxicity (${meta?.label ?? rk})` : undefined}
                  className={`inline-flex items-center gap-1.5 h-7 px-2 rounded-md text-[11px] border transition-colors ${
                    isClear
                      ? 'bg-[var(--status-pass-bg)] border-status-pass/30 text-[var(--status-pass)]'
                      : 'bg-[var(--status-fail-bg)] border-status-fail/35 text-[var(--status-fail)] hover:border-status-fail/55'
                  } disabled:cursor-default`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${isClear ? 'bg-[var(--status-pass)]' : 'bg-[var(--status-fail)]'}`} />
                  <span className="font-medium">{meta?.label ?? rk}</span>
                  {!isClear && <span className="font-mono text-[10px] opacity-80">{count}</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Compact side-by-side collapsed diagnostics */}
      {predictions.size > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2 items-start">
          <ApplicabilityDomain molecules={molecules} />
          <StructuralAlertsPanel molecules={molecules} />
        </div>
      )}

      {/* Main table */}
      {predictions.size > 0 && (
        <div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-1.5 text-[10.5px] text-[var(--text2)]">
          <span className="inline-flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-full bg-[var(--status-pass)]" /> Favorable</span>
          <span className="inline-flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-full bg-[var(--status-warn)]" /> Moderate</span>
          <span className="inline-flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-full bg-[var(--status-fail)]" /> Liability</span>
          <span className="text-text2/65">Color follows endpoint direction (e.g. high HIA = favorable, high hERG = liability) · Pxx = DrugBank percentile</span>
        </div>
        <div className="overflow-auto border border-[var(--border-5)] rounded-lg" style={{ maxWidth: '100%', maxHeight: '68vh' }}>
          <table className="min-w-full border-collapse" style={{ width: 'max-content' }}>
            <thead>
              <tr className="bg-[var(--surface)] sticky top-0 z-20">
                <th className="sticky left-0 bg-[var(--surface)] z-30 px-3 py-1.5 text-left text-[10px] uppercase tracking-wider text-[var(--text2)] font-medium border-b border-[var(--border-5)]">
                  Molecule
                </th>
                {filteredKeys.map(key => {
                  const meta = ADMET_AI_PROPERTY_META[key];
                  const colSources = new Set<PredictionSource>();
                  for (const src of sources.values()) {
                    if (src[key]) colSources.add(src[key]);
                  }
                  const colSource = colSources.size === 1 ? [...colSources][0] : null;
                  return (
                    <th
                      key={key}
                      className="sticky top-0 bg-[var(--surface)] px-2 py-1.5 text-center text-[10px] uppercase tracking-wider font-medium border-b border-[var(--border-5)] whitespace-nowrap"
                      style={{ color: meta ? getAdmetAICategoryColor(meta.category) : 'var(--text2)' }}
                      title={meta?.description}
                    >
                      <div>{meta?.label ?? key}</div>
                      {colSource && (
                        <div className="mt-0.5 flex justify-center normal-case tracking-normal">
                          <SourceBadge source={colSource} />
                        </div>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {molecules.map((mol, idx) => {
                const pred = predictions.get(mol.smiles);
                if (!pred) return null;
                const isSelected = selectedMolIdx === idx;
                const adDomain = checkApplicabilityDomain(mol);
                return (
                  <tr
                    key={`${mol.smiles}-${idx}`}
                    onClick={() => {
                      const next = drawerMolIdx === idx ? null : idx;
                      setDrawerMolIdx(next);
                      setSelectedMolIdx?.(isSelected ? null : idx);
                    }}
                    className={`group cursor-pointer transition-colors ${
                      isSelected ? 'bg-[var(--row-selected)]' : 'bg-[var(--bg)] hover:bg-[var(--surface2)]'
                    }`}
                  >
                    <td className={`sticky left-0 z-10 max-w-[180px] truncate px-3 py-1 text-[11px] text-[var(--text)] font-medium border-b border-r border-[var(--border-5)] whitespace-nowrap transition-colors ${
                      isSelected ? 'bg-[var(--row-selected)]' : 'bg-[var(--bg)] group-hover:bg-[var(--surface2)]'
                    }`} title={mol.name.replace(/_/g, ' ')}>
                      <span className="inline-flex items-center gap-1.5 truncate">
                        {mol.name.replace(/_/g, ' ')}
                        {!adDomain.inDomain && (
                          <span
                            className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-[var(--status-warn-bg)] text-[var(--status-warn)] cursor-help"
                            title={`Outside applicability domain:\n${adDomain.warnings.join('\n')}`}
                          >
                            OOD
                          </span>
                        )}
                      </span>
                    </td>
                    {filteredKeys.map(key => {
                      const v = pred[key];
                      if (v === undefined) {
                        return <td key={key} className="px-2 py-1 text-center text-[11px] text-text2/40 border-b border-[var(--border-5)]">-</td>;
                      }
                      const fmt = formatAdmetAIValue(key, v);
                      const pct = percentiles.get(mol.smiles)?.[key];
                      const pctInfo = pct !== undefined
                        ? formatPercentileSummary(pct, ADMET_AI_PROPERTY_META[key]?.safeDir ?? null)
                        : null;
                      return (
                        <td
                          key={key}
                          title={pctInfo ? `DrugBank approved: ${pctInfo.sentence}` : undefined}
                          className="px-2 py-1 text-center text-[11px] font-mono tabular-nums border-b border-[var(--border-5)]"
                          style={{ color: fmt.color }}
                        >
                          <div>{fmt.text}</div>
                          {pctInfo && (
                            <div className="text-[9px] leading-none mt-0.5 tabular-nums opacity-90" style={{ color: PCT_TONE_COLOR[pctInfo.tone] }}>
                              {pctInfo.pill}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </div>
      )}

      {/* No predictions yet */}
      {predictions.size === 0 && !loading && (
        <div className="flex flex-col items-center justify-center py-12 gap-3 text-[var(--text2)] text-[13px]">
          {apiStatus === 'connected' || apiStatus === 'partial' ? (
            <>
              <div className="w-4 h-4 border-2 border-accent/30 border-t-[var(--accent)] rounded-full animate-spin" />
              <span>Starting predictions...</span>
            </>
          ) : apiStatus === 'checking' ? (
            <>
              <div className="w-4 h-4 border-2 border-text2/20 border-t-text2/60 rounded-full animate-spin" />
              <span>Connecting to {backend === 'hybrid' ? 'ParetoADMET and ADMET-AI' : backend === 'paretoadmet' ? 'ParetoADMET' : 'ADMET-AI'}...</span>
            </>
          ) : offlineBlocked ? (
            <span>Strict offline mode blocks remote ADMET requests. Disable Strict offline or point to a local server.</span>
          ) : backend === 'paretoadmet' && apiStatus === 'idle' ? (
            <span>No ParetoADMET endpoint is configured. Save a fine-tuned Space URL to run the four oral endpoints.</span>
          ) : backend === 'paretoadmet' && apiStatus === 'error' ? (
            <span>That ParetoADMET URL did not report a healthy fine-tuned model. Embeddings are not shown as ADMET scores.</span>
          ) : apiStatus === 'error' && tierState.tier === 'personal' ? (
            <>
              <span>Your Space is sleeping. Click to wake it up.</span>
              <button
                onClick={handlePredict}
                className="px-4 py-1.5 rounded text-[11px] font-medium border border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text)] hover:border-[var(--accent)] transition-colors"
              >
                Wake &amp; Predict
              </button>
            </>
          ) : apiStatus === 'error' && tierState.tier === 'shared' ? (
            <>
              <span>ADMET-AI server temporarily unavailable.</span>
              <button
                onClick={handlePredict}
                className="px-4 py-1.5 rounded text-[11px] font-medium border border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text)] hover:border-[var(--accent)] transition-colors"
              >
                Retry
              </button>
            </>
          ) : apiStatus === 'error' ? (
            <span>Configure a local ADMET-AI endpoint to begin.</span>
          ) : (
            <span>Configure and connect to an ADMET-AI endpoint to begin.</span>
          )}
        </div>
      )}

      {/* Selected molecule detail — slide-over drawer from right */}
      {selectedMol && selectedPred && (() => {
        const selectedSources = sources.get(selectedMol.smiles);
        const selectedPercentiles = percentiles.get(selectedMol.smiles);
        const hasRadarPercentiles = !!selectedPercentiles && presentRadarKeys(selectedPercentiles).filter((k) => Number.isFinite(selectedPred[k])).length >= 3;
        const risk = summarizeRisk(selectedPred);
        const safetyMsgs: Record<string, string> = {
          hERG: 'high cardiotoxicity risk',
          AMES: 'mutagenic',
          DILI: 'liver injury risk',
          ClinTox: 'clinical trial toxicity risk',
          HIA_Hou: 'poor intestinal absorption',
        };
        const safetyEndpoints = risk.concerns.map(({ key, value }) => ({
          key,
          label: ADMET_AI_PROPERTY_META[key]?.label ?? key,
          value,
          concern: safetyMsgs[key] ?? 'flagged',
        }));
        const riskLevel = !risk.evaluatedToxicity
          ? 'Toxicity not evaluated'
          : risk.level === 'low' ? 'Low risk' : risk.level === 'moderate' ? 'Moderate risk' : 'High risk';
        const riskColor = !risk.evaluatedToxicity
          ? 'var(--text2)'
          : risk.level === 'low' ? 'var(--status-pass)' : risk.level === 'moderate' ? 'var(--status-warn)' : 'var(--status-fail)';

        const adDomain = checkApplicabilityDomain(selectedMol);
        const hasTdc = (PRIMARY_ADMET_KEYS as readonly string[]).some(k => selectedPred[k] !== undefined);
        const showRadar = shouldShowRadar(selectedPred);
        const heatmapKeys = usesAdmetAI(backend)
          ? heatmapEndpointsForSources(selectedPred, selectedSources, HEATMAP_ENDPOINTS.map(ep => ep.key))
          : [];
        const heatmapEndpoints = HEATMAP_ENDPOINTS.filter(ep => heatmapKeys.includes(ep.key));

        return createPortal(
          <>
          {/* Backdrop covers the full viewport so Content overflow cannot leave an undimmed strip. */}
          <div
            className="fixed inset-0 bg-[var(--overlay)] backdrop-blur-[1px] z-[80]"
            onClick={() => setDrawerMolIdx(null)}
          />
          {/* Drawer */}
          <div className="fixed top-0 right-0 h-full w-[420px] max-w-[90vw] z-[81] bg-[var(--bg)] border-l border-[var(--border-5)] shadow-2xl overflow-y-auto custom-scrollbar">
          <div className="sticky top-0 z-20 flex items-center justify-between px-5 py-3.5 bg-[var(--surface)] border-b border-[var(--border-5)]">
              <div className="flex items-center gap-2 min-w-0">
                <div className="text-[14px] font-semibold text-[var(--text-heading)] truncate">{selectedMol.name.replace(/_/g, ' ')}</div>
                {!adDomain.inDomain && (
                  <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--status-warn-bg)] border border-status-warn/30 text-[var(--status-warn)]" title={adDomain.warnings.join('\n')}>
                    Outside AD
                  </span>
                )}
              </div>
              <button
                type="button"
                aria-label="Close ADMET detail drawer"
                onClick={() => setDrawerMolIdx(null)}
                className="shrink-0 w-7 h-7 inline-flex items-center justify-center rounded-md text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors"
              >
                <X size={14} />
              </button>
          </div>
          <div className="p-5 space-y-4">

            {/* OOD warnings */}
            {!adDomain.inDomain && (
              <div className="p-2.5 bg-[var(--status-warn-bg)] border border-status-warn/30 rounded text-[11px] text-[var(--status-warn)] space-y-1">
                {adDomain.warnings.map(w => (
                  <div key={w} className="flex items-center gap-1.5"><span>•</span><span>{w}</span></div>
                ))}
              </div>
            )}

            {/* Molecule SVG + Radar side by side */}
            <div className="flex flex-wrap gap-6 items-start justify-center">
              {/* Structure */}
              <div className="flex flex-col items-center gap-2">
                <div
                  className="w-[180px] h-[180px] flex items-center justify-center border border-[var(--border-5)] rounded-lg overflow-hidden [&>svg]:max-h-full [&>svg]:max-w-full"
                  dangerouslySetInnerHTML={{ __html: getMolSvg(selectedMol.smiles) }}
                />
                <div className="text-[10px] font-mono text-[var(--text2)] text-center max-w-[180px] break-all leading-tight">{selectedMol.smiles.slice(0, 60)}{selectedMol.smiles.length > 60 ? '…' : ''}</div>
              </div>

              {showRadar && (
              <div className="flex flex-col items-center gap-2">
                <div className="flex items-center gap-2">
                  <div className="text-[10px] uppercase tracking-wider text-[var(--text2)] font-medium">ADMET Safety Radar</div>
                  {hasRadarPercentiles && (
                    <div className="inline-flex items-center p-0.5 rounded bg-[var(--surface)] border border-[var(--border-5)]" role="group" aria-label="Radar scale">
                      {(['raw', 'percentile'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          aria-pressed={radarMode === m}
                          onClick={() => setRadarMode(m)}
                          className={`px-1.5 py-0.5 rounded text-[9px] font-medium transition-colors ${
                            radarMode === m
                              ? 'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]'
                              : 'text-[var(--text2)] hover:text-[var(--text)]'
                          }`}
                        >
                          {m === 'raw' ? 'Raw' : 'DrugBank %'}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <ADMETRadarChart
                  pred={selectedPred}
                  percentiles={selectedPercentiles}
                  mode={hasRadarPercentiles ? radarMode : 'raw'}
                />
              </div>
              )}
            </div>

            {heatmapEndpoints.length > 0 && (
              <AtomHeatmapPanel smiles={selectedMol.smiles} pred={selectedPred} endpoints={heatmapEndpoints} />
            )}

            {(
            <div className="p-3 bg-[var(--bg)] border border-[var(--border-5)] rounded-lg space-y-2">
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-semibold" style={{ color: riskColor }}>{riskLevel}</span>
                <span className="text-[11px] text-[var(--text2)]">
                  {!risk.evaluatedToxicity
                    ? '· toxicity endpoints were not evaluated for this model'
                    : safetyEndpoints.length === 0
                    ? '· no safety concerns flagged'
                    : `· ${safetyEndpoints.length} concern${safetyEndpoints.length > 1 ? 's' : ''} flagged`}
                </span>
              </div>
              {safetyEndpoints.length > 0 && (
                <ul className="space-y-1">
                  {safetyEndpoints.map(({ key, label, value, concern }) => (
                    <li key={key} className="flex items-center gap-1.5 text-[11px]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--status-fail)] flex-shrink-0" />
                      <span className="font-semibold text-[var(--text)]">{label}: {(value * 100).toFixed(1)}%</span>
                      <span className="text-[var(--text2)]">({concern})</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            )}

            {/* Grouped properties */}
            {hasTdc ? (['absorption', 'distribution', 'metabolism', 'excretion', 'toxicity'] as const).map(cat => {
              const catKeys = (PRIMARY_ADMET_KEYS as unknown as string[]).filter(k => {
                const m = ADMET_AI_PROPERTY_META[k];
                return m && m.category === cat;
              });
              const catEntries = catKeys.filter(k => selectedPred[k] !== undefined);
              if (catEntries.length === 0) return null;
              return (
                <div key={cat}>
                  <div
                    className="text-[10px] uppercase tracking-wider font-medium mb-2"
                    style={{ color: getAdmetAICategoryColor(cat) }}
                  >
                    {cat}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {catEntries.map(key => {
                      const v = selectedPred[key];
                      const meta = ADMET_AI_PROPERTY_META[key];
                      const fmt = formatAdmetAIValue(key, v);
                      const pct = selectedPercentiles?.[key];
                      const pctInfo = pct !== undefined
                        ? formatPercentileSummary(pct, meta?.safeDir ?? null)
                        : null;
                      return (
                        <div key={key} className="p-2.5 bg-[var(--surface)] border border-[var(--border-5)] rounded-md min-w-0">
                          <div className="mb-1 min-w-0">
                            <div className="text-[10px] text-[var(--text2)] truncate" title={meta?.description}>{meta?.label ?? key}</div>
                            {selectedSources?.[key] && (
                              <div className="mt-0.5">
                                <SourceBadge source={selectedSources[key]} />
                              </div>
                            )}
                          </div>
                          <div className="flex items-baseline justify-between gap-1">
                            <div className="text-[13px] font-mono tabular-nums font-semibold" style={{ color: fmt.color }}>{fmt.text}</div>
                            {pctInfo && (
                              <span
                                className="text-[9.5px] font-mono font-medium tabular-nums shrink-0"
                                style={{ color: PCT_TONE_COLOR[pctInfo.tone] }}
                                title={pctInfo.sentence}
                              >
                                {pctInfo.pill}
                              </span>
                            )}
                          </div>
                          {meta?.type === 'classification' && (
                            <div className="mt-1 h-1 bg-[var(--surface2)] rounded-full overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all"
                                style={{
                                  width: `${Math.min(v * 100, 100)}%`,
                                  backgroundColor: fmt.color,
                                }}
                              />
                            </div>
                          )}
                          {pctInfo && pct !== undefined && (
                            <div className="mt-1.5" title={`DrugBank approved: ${pctInfo.sentence}`}>
                              <div className="relative h-1.5 rounded-full bg-[var(--border-20)]">
                                <span
                                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full ring-1 ring-[var(--bg)]"
                                  style={{
                                    left: `${Math.min(100, Math.max(0, pct))}%`,
                                    backgroundColor: PCT_TONE_COLOR[pctInfo.tone],
                                  }}
                                />
                              </div>
                              <div className="text-[10px] text-[var(--text2)] mt-1 leading-tight truncate">
                                {pctInfo.sentence}
                              </div>
                            </div>
                          )}
                          {meta?.unit && <div className="text-[9.5px] text-text2/50 mt-0.5">{meta.unit}</div>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            }) : (
              <div>
                <div className="text-[10px] uppercase tracking-wider font-medium mb-2 text-[var(--text2)]">
                  Fine-tune endpoints
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {Object.entries(selectedPred)
                    .filter(([key]) => !(ALERT_KEYS as readonly string[]).includes(key))
                    .map(([key, v]) => (
                      <div key={key} className="p-2.5 bg-[var(--surface)] border border-[var(--border-5)] rounded-md">
                        <div className="text-[10px] text-[var(--text2)] mb-1">{key.replace(/_/g, ' ')}</div>
                        <div className="text-[13px] font-mono tabular-nums font-semibold text-[var(--text)]">{v.toFixed(3)}</div>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
          </div>
          </>,
          document.body,
        );
      })()}
      {showTierModal && (
        <AdmetTierModal
          onClose={() => {
            setShowTierModal(false);
            // Refresh tier state when modal closes (handles both cancel and post-deploy)
            setTierState(getTierState());
            setEndpoint(getAdmetAIEndpoint());
          }}
          onDeployed={(url) => {
            // Clear any stale manual endpoint override so the personal Space takes effect
            clearEndpointOverride();
            setAdmetAIEndpoint(url); // also write to legacy key so getAdmetAIEndpoint() returns it
            setTierState(getTierState());
            setEndpoint(url);
            // Re-check health with new endpoint (modal stays open until user clicks Done)
            checkAdmetAIHealth().then(ok => setApiStatus(ok ? 'connected' : 'error'));
          }}
        />
      )}
    </div>
  );
}

export default React.memo(ADMETAIView);

