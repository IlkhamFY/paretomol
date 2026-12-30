import React, { useRef, useEffect } from 'react';
import type { Molecule } from '../../utils/types';
import { DRUG_FILTERS } from '../../utils/types';
import { getMolSvg } from '../../utils/chem';

interface CompareProps {
  molecules: Molecule[];
  compareIndices: number[];
  setCompareIndices?: React.Dispatch<React.SetStateAction<number[]>>;
}

// ---------------------------------------------------------------------------
// Property Delta canvas bar chart
// ---------------------------------------------------------------------------

interface DeltaRow {
  label: string;
  /** raw values for A and B */
  valA: number;
  valB: number;
  /** 'min' = lower is better, 'max' = higher is better, null = neutral */
  direction: 'min' | 'max' | null;
  unit: string;
}

interface PropertyDeltaChartProps {
  rows: DeltaRow[];
  nameA: string;
  nameB: string;
}

const ROW_H = 22;
const LABEL_W = 118;
const BAR_AREA = 168; // px for each side (A and B)
const VALUE_W = 68;
const PADDING_V = 6;

function readThemeVar(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

const PropertyDeltaChart = React.memo(function PropertyDeltaChart({ rows, nameA, nameB }: PropertyDeltaChartProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const divX = LABEL_W + VALUE_W + BAR_AREA;
  const totalH = rows.length * ROW_H + 24 + PADDING_V * 2; // 24 for header
  const totalW = LABEL_W + VALUE_W * 2 + BAR_AREA * 2 + 8;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const colA = readThemeVar('--selection', '#5CB8AE');
    const colB = readThemeVar('--yellow', '#E5B96F');
    const colPass = readThemeVar('--status-pass', '#4ADE80');
    const colFail = readThemeVar('--status-fail', '#E07070');
    const colText2 = readThemeVar('--text2', '#9C9893');

    const dpr = window.devicePixelRatio || 1;
    canvas.width = totalW * dpr;
    canvas.height = totalH * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(0, 0, totalW, totalH);

    // Header
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillStyle = colA;
    ctx.fillText(nameA, divX - 6, 14);
    ctx.textAlign = 'left';
    ctx.fillStyle = colB;
    ctx.fillText(nameB, divX + 6, 14);
    ctx.textAlign = 'left';
    ctx.fillStyle = colText2;
    ctx.fillText('Property', 6, 14);

    rows.forEach((row, i) => {
      const y = 24 + PADDING_V + i * ROW_H;
      const midY = y + ROW_H / 2;

      // Row bg
      if (i % 2 === 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.025)';
        ctx.fillRect(0, y, totalW, ROW_H);
      }

      // Property label strictly inside [0..LABEL_W]
      ctx.textAlign = 'left';
      ctx.font = '10px sans-serif';
      ctx.fillStyle = colText2;
      ctx.fillText(row.label, 6, midY + 3.5);

      const absA = Math.abs(row.valA);
      const absB = Math.abs(row.valB);
      const maxVal = Math.max(absA, absB, 1e-6);

      const pctA = Math.min(absA / maxVal, 1);
      const pctB = Math.min(absB / maxVal, 1);
      const barH = ROW_H * 0.45;

      // Determine winner
      let winnerA = false;
      let winnerB = false;
      if (row.direction === 'min') {
        winnerA = row.valA < row.valB;
        winnerB = row.valB < row.valA;
      } else if (row.direction === 'max') {
        winnerA = row.valA > row.valB;
        winnerB = row.valB > row.valA;
      }

      const colorA = winnerA ? colPass : winnerB ? colFail : colA;
      const colorB = winnerB ? colPass : winnerA ? colFail : colB;

      // Bar A: draws right-to-left from divX - 2, max width BAR_AREA - 6
      const barAW = pctA * (BAR_AREA - 6);
      ctx.save();
      ctx.globalAlpha = winnerA ? 0.92 : winnerB ? 0.62 : 0.72;
      ctx.fillStyle = colorA;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(divX - barAW - 2, midY - barH / 2, barAW, barH, 2);
      else ctx.rect(divX - barAW - 2, midY - barH / 2, barAW, barH);
      ctx.fill();

      // Bar B: draws left-to-right from divX + 2
      const barBW = pctB * (BAR_AREA - 6);
      ctx.globalAlpha = winnerB ? 0.92 : winnerA ? 0.62 : 0.72;
      ctx.fillStyle = colorB;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(divX + 2, midY - barH / 2, barBW, barH, 2);
      else ctx.rect(divX + 2, midY - barH / 2, barBW, barH);
      ctx.fill();
      ctx.restore();

      // Value labels guaranteed inside dedicated VALUE_W gutter
      const fmt = (v: number) => {
        if (Math.abs(v) >= 1000) return v.toFixed(0);
        if (Math.abs(v) >= 10) return v.toFixed(1);
        return v.toFixed(2);
      };
      ctx.font = '10px monospace';
      ctx.textAlign = 'right';
      ctx.fillStyle = winnerA ? colPass : colText2;
      ctx.fillText(fmt(row.valA) + (row.unit ? ' ' + row.unit : ''), divX - barAW - 6, midY + 3.5);

      ctx.textAlign = 'left';
      ctx.fillStyle = winnerB ? colPass : colText2;
      ctx.fillText(fmt(row.valB) + (row.unit ? ' ' + row.unit : ''), divX + barBW + 6, midY + 3.5);
    });

    // Centre line
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(divX, 20);
    ctx.lineTo(divX, totalH);
    ctx.stroke();
  }, [rows, nameA, nameB, divX, totalH, totalW]);

  return (
    <canvas
      ref={canvasRef}
      style={{ display: 'block', width: '100%', height: 'auto', maxWidth: totalW }}
    />
  );
});

const COMPARE_PROPS = [
  { key: 'MW', label: 'Molecular Weight', unit: 'Da', ideal: 'lower', idealRange: [0, 500] as const, decimals: 1 },
  { key: 'LogP', label: 'cLogP', unit: '', ideal: 'range', idealRange: [0, 5] as const, decimals: 2 },
  { key: 'LogD74', label: 'LogD7.4 (est.)', unit: '', ideal: 'range', idealRange: [0, 3] as const, decimals: 2 },
  { key: 'LogS', label: 'ESOL LogS', unit: 'log mol/L', ideal: 'higher', idealRange: [-4, 0] as const, decimals: 2 },
  { key: 'HBD', label: 'H-Bond Donors', unit: '', ideal: 'lower', idealRange: [0, 5] as const, decimals: 0 },
  { key: 'HBA', label: 'H-Bond Acceptors', unit: '', ideal: 'lower', idealRange: [0, 10] as const, decimals: 0 },
  { key: 'TPSA', label: 'TPSA', unit: 'Å²', ideal: 'range', idealRange: [20, 140] as const, decimals: 1 },
  { key: 'RotBonds', label: 'Rotatable Bonds', unit: '', ideal: 'lower', idealRange: [0, 10] as const, decimals: 0 },
  { key: 'FrCSP3', label: 'Fraction Csp3', unit: '', ideal: 'higher', idealRange: [0, 1] as const, decimals: 3 },
  { key: 'HeavyAtoms', label: 'Heavy Atoms', unit: '', ideal: 'lower', idealRange: [0, 50] as const, decimals: 0 },
  { key: 'MR', label: 'Molar Refractivity', unit: '', ideal: 'range', idealRange: [40, 130] as const, decimals: 1 },
];

function normalizedBarPct(
  key: string,
  val: number,
  v1: number,
  v2: number,
  idealRange: readonly [number, number],
): number {
  if (key === 'LogS') {
    return Math.max(4, Math.min(100, ((val + 8) / 8) * 100));
  }
  if (key === 'LogP' || key === 'LogD74') {
    return Math.max(4, Math.min(100, ((val + 2) / 9) * 100));
  }
  const maxVal = Math.max(Math.abs(v1), Math.abs(v2), idealRange[1], 1e-6);
  return Math.max(4, Math.min(100, (Math.abs(val) / maxVal) * 100));
}

function getWinner(prop: typeof COMPARE_PROPS[0], v1: number, v2: number) {
  if (prop.ideal === 'lower') return v1 < v2 ? 1 : v1 > v2 ? 2 : 0;
  if (prop.ideal === 'higher') return v1 > v2 ? 1 : v1 < v2 ? 2 : 0;
  if (prop.ideal === 'range') {
    const [lo, hi] = prop.idealRange;
    const d1 = (v1 >= lo && v1 <= hi) ? 0 : Math.min(Math.abs(v1 - lo), Math.abs(v1 - hi));
    const d2 = (v2 >= lo && v2 <= hi) ? 0 : Math.min(Math.abs(v2 - lo), Math.abs(v2 - hi));
    return d1 < d2 ? 1 : d1 > d2 ? 2 : 0;
  }
  return 0;
}

function CompareView({ molecules, compareIndices, setCompareIndices }: CompareProps) {
  const needsSelection = !compareIndices || compareIndices.length < 2 || !molecules[compareIndices[0]] || !molecules[compareIndices[1]];

  if (needsSelection) {
    const idx0 = compareIndices?.[0] ?? -1;
    const idx1 = compareIndices?.[1] ?? -1;
    return (
      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-8">
        <h3 className="text-[17px] font-medium text-[var(--text-heading)] mb-2">Select 2 molecules to compare</h3>
        <p className="text-[var(--text2)] text-[13px] mb-6">
          Pick from dropdowns below, or click the ⇄ compare button on any two molecule cards in the sidebar.
        </p>
        <div className="flex gap-4 items-end">
          <label className="flex-1">
            <span className="text-[11px] text-[var(--text2)] uppercase tracking-wider">Molecule A</span>
            <select
              value={idx0}
              onChange={e => setCompareIndices?.(prev => [parseInt(e.target.value), prev[1] ?? -1])}
              className="w-full mt-1 h-7 bg-[var(--bg)] border border-[var(--border-10)] rounded-md px-2.5 text-[12px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
            >
              <option value={-1}>Select...</option>
              {molecules.map((m, i) => <option key={i} value={i}>{m.name}</option>)}
            </select>
          </label>
          <span className="text-[var(--text2)] text-[16px] pb-2">vs</span>
          <label className="flex-1">
            <span className="text-[11px] text-[var(--text2)] uppercase tracking-wider">Molecule B</span>
            <select
              value={idx1}
              onChange={e => setCompareIndices?.(prev => [prev[0] ?? -1, parseInt(e.target.value)])}
              className="w-full mt-1 h-7 bg-[var(--bg)] border border-[var(--border-10)] rounded-md px-2.5 text-[12px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
            >
              <option value={-1}>Select...</option>
              {molecules.map((m, i) => <option key={i} value={i}>{m.name}</option>)}
            </select>
          </label>
        </div>
      </div>
    );
  }

  const m1 = molecules[compareIndices[0]];
  const m2 = molecules[compareIndices[1]];
  let m1Wins = 0, m2Wins = 0, ties = 0;
  COMPARE_PROPS.forEach(p => {
    const w = getWinner(p, m1.props[p.key as keyof Molecule['props']] as number, m2.props[p.key as keyof Molecule['props']] as number);
    if (w === 1) m1Wins++;
    else if (w === 2) m2Wins++;
    else ties++;
  });

  const EXCLUDED_DELTA_KEYS = /^(PubChemCID|CID|Vendors|Price|.*_pct)$/i;
  const customKeys = Object.keys(m1.customProps ?? {}).filter(k => {
    if (EXCLUDED_DELTA_KEYS.test(k)) return false;
    const v1 = m1.customProps?.[k];
    const v2 = m2.customProps?.[k];
    return typeof v1 === 'number' && typeof v2 === 'number' && isFinite(v1) && isFinite(v2);
  });
  const customDeltaRows: DeltaRow[] = customKeys.map(key => ({
    label: key.length > 14 ? key.slice(0, 12) + '…' : key,
    valA: m1.customProps[key],
    valB: m2.customProps[key],
    direction: null,
    unit: '',
  }));

  return (
    <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-5">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h3 className="text-[14px] font-medium text-[var(--text-heading)]">Molecule Comparison</h3>
          <p className="text-[12px] text-[var(--text2)]">{m1.name} vs {m2.name}</p>
        </div>
        {setCompareIndices && (
          <button
            type="button"
            onClick={() => setCompareIndices(prev => [prev[1], prev[0]])}
            className="h-7 px-3 text-[11px] bg-[var(--surface2)] border border-[var(--border-10)] rounded-md text-[var(--text2)] hover:text-[var(--text-heading)] hover:border-[var(--accent)] transition-colors"
            title="Swap A and B"
          >
            ⇄ Swap
          </button>
        )}
      </div>

      {/* Score summary */}
      <div className="flex justify-center gap-12 mb-8 p-4 bg-[var(--bg)] rounded-md border border-[var(--border-5)]">
        <div className="text-center">
          <div className="text-3xl font-bold text-[var(--selection)]">{m1Wins}</div>
          <div className="text-[11px] text-[var(--text2)] mt-1">{m1.name} wins</div>
        </div>
        <div className="text-center">
          <div className="text-3xl font-bold text-[var(--text2)]">{ties}</div>
          <div className="text-[11px] text-[var(--text2)] mt-1">ties</div>
        </div>
        <div className="text-center">
          <div className="text-3xl font-bold text-[var(--yellow)]">{m2Wins}</div>
          <div className="text-[11px] text-[var(--text2)] mt-1">{m2.name} wins</div>
        </div>
      </div>

      {/* Structures */}
      <div className="grid grid-cols-2 gap-4 mb-8">
        <div className="text-center p-3 bg-[var(--bg)] rounded-lg border border-selection/40 min-w-0">
          <div className="flex justify-center h-[120px] items-center [&>svg]:max-h-full" dangerouslySetInnerHTML={{ __html: getMolSvg(m1.smiles) }} />
          <div className="font-semibold text-[var(--text-heading)] mt-2 text-[13px] truncate" title={m1.name}>{m1.name}</div>
          <div className="text-[10px] text-[var(--text2)] font-mono mt-1 truncate px-2" title={m1.smiles}>{m1.smiles}</div>
        </div>
        <div className="text-center p-3 bg-[var(--bg)] rounded-lg border border-yellow/40 min-w-0">
          <div className="flex justify-center h-[120px] items-center [&>svg]:max-h-full" dangerouslySetInnerHTML={{ __html: getMolSvg(m2.smiles) }} />
          <div className="font-semibold text-[var(--text-heading)] mt-2 text-[13px] truncate" title={m2.name}>{m2.name}</div>
          <div className="text-[10px] text-[var(--text2)] font-mono mt-1 truncate px-2" title={m2.smiles}>{m2.smiles}</div>
        </div>
      </div>

      {/* Property comparison bars */}
      <div className="mb-8 overflow-hidden">
        <div className="grid grid-cols-[1fr_140px_1fr] gap-1 mb-2 text-[10px] text-[var(--text2)] uppercase tracking-wide items-center">
          <div className="flex items-center justify-start gap-1.5 pl-1 min-w-0">
            <span className="w-1.5 h-1.5 rounded-full bg-selection shrink-0" />
            <span className="truncate">{m1.name}</span>
          </div>
          <div className="text-center">Property</div>
          <div className="flex items-center justify-end gap-1.5 pr-1 min-w-0">
            <span className="w-1.5 h-1.5 rounded-full bg-yellow shrink-0" />
            <span className="truncate">{m2.name}</span>
          </div>
        </div>

        <div className="space-y-1">
          {COMPARE_PROPS.map(p => {
            const raw1 = m1.props[p.key as keyof Molecule['props']];
            const raw2 = m2.props[p.key as keyof Molecule['props']];
            const has1 = typeof raw1 === 'number' && Number.isFinite(raw1);
            const has2 = typeof raw2 === 'number' && Number.isFinite(raw2);
            if (!has1 && !has2) return null;
            const v1 = has1 ? raw1 : 0;
            const v2 = has2 ? raw2 : 0;
            const pct1 = has1 ? normalizedBarPct(p.key, v1, v1, v2, p.idealRange) : 0;
            const pct2 = has2 ? normalizedBarPct(p.key, v2, v1, v2, p.idealRange) : 0;
            const winner = has1 && has2 ? getWinner(p, v1, v2) : 0;
            const bar1Class = winner === 1 ? 'bg-selection' : winner === 2 ? 'bg-selection/35' : 'bg-selection/70';
            const bar2Class = winner === 2 ? 'bg-yellow' : winner === 1 ? 'bg-yellow/35' : 'bg-yellow/70';
            const idealHint = p.ideal === 'lower'
              ? 'Lower is better'
              : p.ideal === 'higher'
                ? 'Higher is better'
                : `Ideal range: ${p.idealRange[0]} to ${p.idealRange[1]}`;

            return (
              <div key={p.key} className="grid grid-cols-[80px_1fr_140px_1fr_80px] gap-1 items-center bg-bg/50 py-1 hover:bg-[var(--bg)] rounded-sm">
                <div className={`text-right font-mono tabular-nums text-[12px] pr-2 ${winner === 1 ? 'text-[var(--status-pass)] font-semibold' : 'text-[var(--text)]'}`}>
                  {has1 ? v1.toFixed(p.decimals) : '-'}
                </div>
                <div className="relative h-4 flex justify-end items-center mr-2">
                  <div className={`h-2 rounded-l-sm transition-all ${bar1Class}`} style={{ width: `${pct1}%` }} />
                </div>
                <div className="text-center text-[12px] text-[var(--text2)] truncate px-1" title={idealHint}>
                  {p.label}
                  {p.unit && <span className="text-[10px] text-text2/60 ml-1">({p.unit})</span>}
                </div>
                <div className="relative h-4 flex justify-start items-center ml-2">
                  <div className={`h-2 rounded-r-sm transition-all ${bar2Class}`} style={{ width: `${pct2}%` }} />
                </div>
                <div className={`text-left font-mono tabular-nums text-[12px] pl-2 ${winner === 2 ? 'text-[var(--status-pass)] font-semibold' : 'text-[var(--text)]'}`}>
                  {has2 ? v2.toFixed(p.decimals) : '-'}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ADMET & Custom Property Delta Chart */}
      {customDeltaRows.length > 0 && (
        <div className="mb-8">
          <div className="text-[13px] font-semibold text-[var(--text-heading)] mb-3">ADMET & Custom Property Delta</div>
          <div className="bg-[var(--bg)] border border-[var(--border-5)] rounded-lg p-3 overflow-x-auto">
            <PropertyDeltaChart rows={customDeltaRows} nameA={m1.name} nameB={m2.name} />
          </div>
        </div>
      )}

      {/* Filter comparison */}
      <div>
        <div className="text-[13px] font-semibold text-[var(--text-heading)] mb-3">Drug-likeness Filters</div>
        <div className="bg-[var(--bg)] rounded-lg border border-[var(--border-5)] divide-y divide-white/5">
          {Object.entries(DRUG_FILTERS).map(([fname, fdef]) => {
            const r1 = m1.filters[fname];
            const r2 = m2.filters[fname];
            return (
              <div key={fname} className="flex justify-between items-center px-4 py-2.5 text-[12px]">
                <span className={`w-24 text-right ${r1?.pass ? 'text-[var(--status-pass)]' : 'text-[var(--status-fail)]'}`}>
                  {r1?.pass ? 'Pass' : `Fail (${r1?.violations})`}
                </span>
                <span className="text-[var(--text2)] truncate px-4">{fdef.label}</span>
                <span className={`w-24 text-left ${r2?.pass ? 'text-[var(--status-pass)]' : 'text-[var(--status-fail)]'}`}>
                  {r2?.pass ? 'Pass' : `Fail (${r2?.violations})`}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default React.memo(CompareView);
