// One-slide 16:9 widescreen (1920x1080) executive Pareto front export.

import type { Molecule, ParetoObjective } from './types';
import { getMolSvg } from './chem';
import { rankByUtopiaDistance } from './paretoKnee';
import { labelFor } from './propertyLabels';
import { computeSeriesHealth, formatStatValue, getMolNumericValue } from './seriesStats';
import type { UncertaintyAnalysis } from './paretoUncertainty';

function esc(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inlineStructureMarkup(svgRaw: string, x: number, y: number, w: number, h: number): string {
  if (!svgRaw) return '';
  const innerMatch = svgRaw.match(/<svg[^>]*>([\s\S]*?)<\/svg>/i);
  const wMatch = svgRaw.match(/width=['"](\d+(?:\.\d+)?)/i);
  const hMatch = svgRaw.match(/height=['"](\d+(?:\.\d+)?)/i);
  const inner = innerMatch ? innerMatch[1] : '';
  const vw = wMatch ? wMatch[1] : '200';
  const vh = hMatch ? hMatch[1] : '150';
  return `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="0 0 ${vw} ${vh}">${inner}</svg>`;
}

export interface SlideExportOptions {
  molecules: readonly Molecule[];
  objectives: readonly ParetoObjective[];
  uncertainty?: UncertaintyAnalysis | null;
  title?: string;
}

export function buildParetoSlideSvg(options: SlideExportOptions): string {
  const { molecules, objectives, uncertainty = null, title = 'Multi-Objective Pareto Summary' } = options;
  const W = 1920;
  const H = 1080;
  const health = computeSeriesHealth(molecules);
  const xObj = objectives[0] ?? { key: 'MW', direction: 'min' as const };
  const yObj = objectives[1] ?? { key: 'LogP', direction: 'min' as const };
  const dateStr = new Date().toISOString().slice(0, 10);

  // Left scatter panel bounds
  const px = 72;
  const py = 152;
  const pw = 1040;
  const ph = 790;
  const plotL = px + 92;
  const plotR = px + pw - 42;
  const plotT = py + 76;
  const plotB = py + ph - 74;

  const xs = molecules.map((m) => getMolNumericValue(m, xObj.key)).filter((v): v is number => v !== null);
  const ys = molecules.map((m) => getMolNumericValue(m, yObj.key)).filter((v): v is number => v !== null);
  const minX = xs.length ? Math.min(...xs) : 0;
  const maxX = xs.length ? Math.max(...xs) : 1;
  const minY = ys.length ? Math.min(...ys) : 0;
  const maxY = ys.length ? Math.max(...ys) : 1;
  const padX = (maxX - minX || 1) * 0.08;
  const padY = (maxY - minY || 1) * 0.08;
  const loX = minX - padX;
  const hiX = maxX + padX;
  const loY = minY - padY;
  const hiY = maxY + padY;
  const toX = (v: number) => plotL + ((v - loX) / (hiX - loX || 1)) * (plotR - plotL);
  const toY = (v: number) => plotB - ((v - loY) / (hiY - loY || 1)) * (plotB - plotT);

  const gridLines: string[] = [];
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    const gx = plotL + t * (plotR - plotL);
    const gy = plotT + t * (plotB - plotT);
    const xv = loX + t * (hiX - loX);
    const yv = hiY - t * (hiY - loY);
    gridLines.push(
      `<line x1="${gx}" y1="${plotT}" x2="${gx}" y2="${plotB}" stroke="rgba(255,255,255,0.06)" stroke-width="1"/>` +
      `<line x1="${plotL}" y1="${gy}" x2="${plotR}" y2="${gy}" stroke="rgba(255,255,255,0.06)" stroke-width="1"/>` +
      `<text x="${gx}" y="${plotB + 28}" text-anchor="middle" fill="#9C9893" font-size="16" font-family="Geist Mono, monospace">${formatStatValue(xv)}</text>` +
      `<text x="${plotL - 16}" y="${gy + 5}" text-anchor="end" fill="#9C9893" font-size="16" font-family="Geist Mono, monospace">${formatStatValue(yv)}</text>`,
    );
  }

  const frontPoints: { x: number; y: number; name: string }[] = [];
  const dots: string[] = [];
  molecules.forEach((m, idx) => {
    const xv = getMolNumericValue(m, xObj.key);
    const yv = getMolNumericValue(m, yObj.key);
    if (xv === null || yv === null) return;
    const cx = toX(xv);
    const cy = toY(yv);
    const isF1 = m.paretoRank === 1;
    const u = uncertainty?.byIndex.get(idx);
    if (isF1) {
      frontPoints.push({ x: cx, y: cy, name: m.name.replace(/_/g, ' ') });
      const dash = u?.tier === 'sensitive' ? ' stroke-dasharray="6 4"' : '';
      dots.push(
        `<circle cx="${cx}" cy="${cy}" r="14" fill="rgba(229,185,111,0.2)" stroke="#E5B96F" stroke-width="2.5"${dash}/>` +
        `<circle cx="${cx}" cy="${cy}" r="7" fill="#E5B96F"/>`,
      );
    } else {
      const ring = u?.tier === 'contender'
        ? `<circle cx="${cx}" cy="${cy}" r="11" fill="none" stroke="#5CB8AE" stroke-width="2" stroke-dasharray="4 3"/>`
        : '';
      dots.push(`${ring}<circle cx="${cx}" cy="${cy}" r="6" fill="#798F81" opacity="0.65"/>`);
    }
  });

  frontPoints.sort((a, b) => a.x - b.x);
  const frontLine = frontPoints.length > 1
    ? `<polyline points="${frontPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}" fill="none" stroke="rgba(229,185,111,0.45)" stroke-width="2" stroke-dasharray="6 5"/>`
    : '';
  const frontLabels = frontPoints
    .slice(0, 8)
    .map((p, i) => {
      const dy = i % 2 === 0 ? -20 : 28;
      return `<text x="${p.x.toFixed(1)}" y="${(p.y + dy).toFixed(1)}" text-anchor="middle" fill="#F7F6F4" font-size="16" font-weight="500" font-family="Geist, sans-serif">${esc(p.name)}</text>`;
    })
    .join('');

  // Right panel: top 4 Pareto leads
  const leads = rankByUtopiaDistance([...molecules], [...objectives], { maxFront: 1 }).slice(0, 4);
  const rx = 1144;
  const ry = 152;
  const rw = 704;
  const cardH = 178;
  const cardGap = 20;

  const leadCards = leads
    .map((lead, idx) => {
      const m = molecules[lead.index];
      if (!m) return '';
      const cy = ry + idx * (cardH + cardGap);
      const rawSvg = m.svg || (typeof window !== 'undefined' && window.RDKitModule ? getMolSvg(m.smiles) : '');
      const structSvg = inlineStructureMarkup(rawSvg, rx + 18, cy + 20, 210, 138);
      const ro5Pass = m.filters.lipinski?.pass ?? false;
      const veberPass = m.filters.veber?.pass ?? false;
      const u = uncertainty?.byIndex.get(lead.index);
      const keyMetrics = objectives
        .slice(0, 3)
        .map((o) => {
          const val = getMolNumericValue(m, o.key);
          return `${esc(labelFor(o.key))} ${val !== null ? formatStatValue(val) : '—'}`;
        })
        .join('   ·   ');

      return (
        `<rect x="${rx}" y="${cy}" width="${rw}" height="${cardH}" rx="16" fill="#1B1A18" stroke="rgba(255,255,255,0.08)" stroke-width="1.5"/>` +
        `<rect x="${rx + 18}" y="${cy + 18}" width="210" height="142" rx="10" fill="#141312"/>` +
        structSvg +
        `<text x="${rx + 252}" y="${cy + 48}" fill="#E5B96F" font-size="14" font-family="Geist Mono, monospace" font-weight="600">#${idx + 1} COMPROMISE · d ${lead.distance.toFixed(3)}</text>` +
        `<text x="${rx + 252}" y="${cy + 86}" fill="#F7F6F4" font-size="28" font-weight="600" font-family="Geist, sans-serif">${esc(m.name.replace(/_/g, ' '))}</text>` +
        `<text x="${rx + 252}" y="${cy + 120}" fill="#E8E6E3" font-size="16" font-family="Geist Mono, monospace">${keyMetrics}</text>` +
        `<text x="${rx + 252}" y="${cy + 150}" fill="${ro5Pass ? '#4ADE80' : '#E07070'}" font-size="14" font-family="Geist, sans-serif">Ro5 ${ro5Pass ? 'pass' : 'fail'}</text>` +
        `<text x="${rx + 332}" y="${cy + 150}" fill="${veberPass ? '#4ADE80' : '#E07070'}" font-size="14" font-family="Geist, sans-serif">Veber ${veberPass ? 'pass' : 'fail'}</text>` +
        (u
          ? `<text x="${rx + rw - 24}" y="${cy + 48}" text-anchor="end" fill="${u.tier === 'robust' ? '#4ADE80' : '#E5B96F'}" font-size="14" font-family="Geist Mono, monospace">P(F1) ${u.pFront1}%</text>`
          : '')
      );
    })
    .join('');

  const objList = objectives.map((o) => `${labelFor(o.key)} (${o.direction === 'min' ? '↓' : '↑'})`).join('  ·  ');

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
      `<rect width="${W}" height="${H}" fill="#141312"/>` +
      // Top header
      `<text x="72" y="76" fill="#F7F6F4" font-size="38" font-weight="600" font-family="Geist, sans-serif">${esc(title)}</text>` +
      `<text x="72" y="114" fill="#9C9893" font-size="19" font-family="Geist, sans-serif">${health.total} compounds  ·  ${health.paretoCount} Pareto Front 1 (${health.paretoPct}%)  ·  ${objectives.length} active objectives</text>` +
      `<text x="${W - 72}" y="76" text-anchor="end" fill="#798F81" font-size="26" font-weight="600" font-family="Geist, sans-serif">Pareto<tspan fill="#D4D2CE">Mol</tspan></text>` +
      `<text x="${W - 72}" y="114" text-anchor="end" fill="#9C9893" font-size="16" font-family="Geist Mono, monospace">${esc(dateStr)}</text>` +
      // Left scatter card
      `<rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="16" fill="#1B1A18" stroke="rgba(255,255,255,0.08)" stroke-width="1.5"/>` +
      `<text x="${px + 36}" y="${py + 46}" fill="#F7F6F4" font-size="22" font-weight="600" font-family="Geist, sans-serif">${esc(labelFor(xObj.key))} vs ${esc(labelFor(yObj.key))}</text>` +
      `<text x="${px + pw - 36}" y="${py + 46}" text-anchor="end" fill="#E5B96F" font-size="16" font-family="Geist, sans-serif">● Front 1 (${health.paretoCount})   <tspan fill="#798F81">● Dominated</tspan></text>` +
      gridLines.join('') +
      `<rect x="${plotL}" y="${plotT}" width="${plotR - plotL}" height="${plotB - plotT}" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>` +
      frontLine +
      dots.join('') +
      frontLabels +
      `<text x="${(plotL + plotR) / 2}" y="${plotB + 58}" text-anchor="middle" fill="#E8E6E3" font-size="18" font-family="Geist, sans-serif">${esc(labelFor(xObj.key))} (${xObj.direction === 'min' ? 'lower is better' : 'higher is better'})</text>` +
      `<text x="${plotL - 66}" y="${(plotT + plotB) / 2}" text-anchor="middle" transform="rotate(-90 ${plotL - 66} ${(plotT + plotB) / 2})" fill="#E8E6E3" font-size="18" font-family="Geist, sans-serif">${esc(labelFor(yObj.key))} (${yObj.direction === 'min' ? 'lower is better' : 'higher is better'})</text>` +
      // Right top 4 lead cards
      leadCards +
      // Footer
      `<line x1="72" y1="984" x2="${W - 72}" y2="984" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>` +
      `<text x="72" y="1028" fill="#9C9893" font-size="16" font-family="Geist, sans-serif">Objectives: ${esc(objList)}   ·   Ro5 ${health.filters.lipinski.pct}%   ·   Veber ${health.filters.veber.pct}%   ·   Diversity ${health.diversity.toFixed(2)}</text>` +
      `<text x="${W - 72}" y="1028" text-anchor="end" fill="#9C9893" font-size="15" font-family="Geist Mono, monospace">Digital Discovery (2026) · paretomol.com</text>` +
    `</svg>`
  );
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export async function exportParetoSlidePng(options: SlideExportOptions): Promise<'png' | 'svg'> {
  const svg = buildParetoSlideSvg(options);
  return new Promise<'png' | 'svg'>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 1920;
        canvas.height = 1080;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), 'paretomol-pareto-slide.svg');
          resolve('svg');
          return;
        }
        ctx.fillStyle = '#141312';
        ctx.fillRect(0, 0, 1920, 1080);
        ctx.drawImage(img, 0, 0, 1920, 1080);
        canvas.toBlob((blob) => {
          if (!blob) {
            downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), 'paretomol-pareto-slide.svg');
            resolve('svg');
            return;
          }
          downloadBlob(blob, 'paretomol-pareto-slide.png');
          resolve('png');
        }, 'image/png');
      } catch {
        downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), 'paretomol-pareto-slide.svg');
        resolve('svg');
      }
    };
    img.onerror = () => {
      downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), 'paretomol-pareto-slide.svg');
      resolve('svg');
    };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}
