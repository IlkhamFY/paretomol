import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type {
  AtomScoreSummary,
  GrowCavity,
  PosePlausibilityAudit,
} from '../../../utils/proteinAnalytics';
import type { ParsedPAEMatrix } from '../../../utils/proteinDockingAndCompare';
import type {
  InteractionType,
  PocketAnalysis,
  PocketInteraction,
} from '../../../utils/proteinPocket';
import {
  findRingCentroidForBond,
  formatHeteroatomLabel,
  orientMol2DHorizontally,
  parseMolblock2D,
  type ParsedAtom,
  type ParsedMol2D,
} from '../../../utils/analogEditor';

const IX_STYLE: Record<
  InteractionType,
  { label: string; short: string; color: string; dashed: boolean }
> = {
  covalent: { label: 'Covalent', short: 'Cov', color: '#E5B96F', dashed: false },
  hbond: { label: 'H-bond', short: 'HB', color: '#4ADE80', dashed: true },
  salt_bridge: { label: 'Salt bridge', short: 'Salt', color: '#9DB8A5', dashed: true },
  water_bridge: { label: 'Water bridge', short: 'H2O', color: '#7BA8B8', dashed: true },
  halogen: { label: 'Halogen', short: 'Hal', color: '#C489A4', dashed: true },
  pi_stack: { label: 'π-stack', short: 'π', color: '#9DB8A5', dashed: true },
  cation_pi: { label: 'Cation-π', short: 'Cat-π', color: '#9DB8A5', dashed: true },
  hydrophobic: { label: 'Hydrophobic', short: 'Hyd', color: '#9C9893', dashed: true },
  clash: { label: 'Clash', short: 'Clash', color: '#E07070', dashed: false },
};

const IX_PRIORITY: Record<InteractionType, number> = {
  covalent: 0,
  salt_bridge: 1,
  hbond: 2,
  water_bridge: 3,
  halogen: 4,
  pi_stack: 5,
  cation_pi: 6,
  clash: 7,
  hydrophobic: 8,
};

const HETERO_COLOR: Record<string, string> = {
  N: '#809FFF',
  O: '#FF8A80',
  S: '#E0D64A',
  F: '#66E0E0',
  CL: '#69DB7C',
  BR: '#E89B72',
  P: '#FFB366',
  I: '#C489A4',
};

const SVG_W = 380;
const SVG_H = 256;
const CX = SVG_W / 2;
const CY = SVG_H / 2;
const LIG_BOX_W = 162;
const LIG_BOX_H = 110;
const PILL_W = 68;
const PILL_H = 28;
const MAX_PILLS = 10;

export interface PoseView2DProps {
  smiles: string | null;
  ligandName: string;
  analysis: PocketAnalysis;
  enabledTypes: Set<InteractionType>;
  hoveredResKey: string | null;
  focusedResKey: string | null;
  onHoverResidue: (key: string | null) => void;
  onFocusResidue: (chain: string, resSeq: number, key: string) => void;
}

interface PositionedMol2D {
  parsed: ParsedMol2D;
  screenAtoms: Array<{ x: number; y: number; atom: ParsedAtom; label: string }>;
  scale: number;
  midX: number;
  midY: number;
}

interface ResidueGroup {
  key: string;
  chain: string;
  resName: string;
  resSeq: number;
  label: string;
  primary: PocketInteraction;
  count: number;
  priority: number;
}

interface PlacedResidueCallout {
  group: ResidueGroup;
  pillX: number;
  pillY: number;
  atomX: number;
  atomY: number;
  edgeX: number;
  edgeY: number;
  ctrlX: number;
  ctrlY: number;
}

function parseElementFromAtomName(raw: string): string {
  const clean = raw.replace(/[^A-Za-z]/g, '').toUpperCase();
  if (clean.startsWith('CL')) return 'CL';
  if (clean.startsWith('BR')) return 'BR';
  if (clean.startsWith('SI')) return 'SI';
  return clean.slice(0, 1) || 'C';
}

function buildPositionedMol2D(smiles: string | null): PositionedMol2D | null {
  if (!smiles) return null;
  const rdkit = window.RDKitModule;
  if (!rdkit) return null;
  rdkit.prefer_coordgen?.(true);

  let mol: ReturnType<typeof rdkit.get_mol> = null;
  let molblock = '';
  try {
    mol = rdkit.get_mol(smiles);
    if (!mol || !mol.is_valid()) return null;
    molblock = mol.get_molblock();
  } catch {
    return null;
  } finally {
    mol?.delete();
  }

  if (!molblock) return null;
  const rawParsed = parseMolblock2D(molblock);
  if (!rawParsed || rawParsed.atoms.length === 0) return null;

  const { parsed } = orientMol2DHorizontally(rawParsed);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const a of parsed.atoms) {
    if (a.x < minX) minX = a.x;
    if (a.x > maxX) maxX = a.x;
    if (a.y < minY) minY = a.y;
    if (a.y > maxY) maxY = a.y;
  }

  const spanX = Math.max(0.5, maxX - minX);
  const spanY = Math.max(0.5, maxY - minY);
  const scale = Math.min((LIG_BOX_W - 24) / spanX, (LIG_BOX_H - 22) / spanY, 26);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  const screenAtoms = parsed.atoms.map((atom) => ({
    atom,
    x: CX + (atom.x - midX) * scale,
    y: CY - (atom.y - midY) * scale,
    label: formatHeteroatomLabel(atom, parsed.bonds),
  }));

  return { parsed, screenAtoms, scale, midX, midY };
}

function buildResidueGroups(
  analysis: PocketAnalysis,
  enabledTypes: Set<InteractionType>,
): ResidueGroup[] {
  const byRes = new Map<string, { items: PocketInteraction[]; primary: PocketInteraction }>();
  for (const ix of analysis.interactions) {
    if (!enabledTypes.has(ix.type)) continue;
    const key = `${ix.chain}:${ix.resName}${ix.resSeq}`;
    const existing = byRes.get(key);
    if (!existing) {
      byRes.set(key, { items: [ix], primary: ix });
      continue;
    }
    existing.items.push(ix);
    const pDiff = IX_PRIORITY[ix.type] - IX_PRIORITY[existing.primary.type];
    if (pDiff < 0 || (pDiff === 0 && ix.distance < existing.primary.distance)) {
      existing.primary = ix;
    }
  }

  const groups: ResidueGroup[] = [];
  for (const [key, val] of byRes.entries()) {
    groups.push({
      key,
      chain: val.primary.chain,
      resName: val.primary.resName,
      resSeq: val.primary.resSeq,
      label: val.primary.residueLabel,
      primary: val.primary,
      count: val.items.length,
      priority: IX_PRIORITY[val.primary.type],
    });
  }

  groups.sort(
    (a, b) =>
      a.priority - b.priority ||
      a.primary.distance - b.primary.distance ||
      a.label.localeCompare(b.label),
  );

  return groups.slice(0, MAX_PILLS);
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-4) return (px - x1) * (px - x1) + (py - y1) * (py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return (px - projX) * (px - projX) + (py - projY) * (py - projY);
}

function segmentCrossingCount(
  mol2d: PositionedMol2D,
  skipIdx: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  let hits = 0;
  for (let i = 0; i < mol2d.screenAtoms.length; i++) {
    if (i === skipIdx) continue;
    const a = mol2d.screenAtoms[i];
    if (pointToSegmentDistSq(a.x, a.y, x1, y1, x2, y2) < 11 * 11) {
      hits++;
    }
  }
  return hits;
}

function matchBestAtomIndex(
  mol2d: PositionedMol2D,
  ix: PocketInteraction,
  ligCentroid: [number, number, number],
  usedCounts: Map<number, number>,
): number {
  const targetElem = parseElementFromAtomName(ix.ligandAtom);
  const dx3 = ix.pPos[0] - ligCentroid[0];
  const dy3 = ix.pPos[1] - ligCentroid[1];
  const targetAngle = Math.atan2(-dy3, dx3);
  const probeX = CX + Math.cos(targetAngle) * 150;
  const probeY = CY + Math.sin(targetAngle) * 102;

  const exactCandidates = mol2d.screenAtoms
    .map((sa, idx) => ({ sa, idx }))
    .filter(({ sa }) => sa.atom.symbol.toUpperCase() === targetElem);
  const pool =
    exactCandidates.length > 0
      ? exactCandidates
      : mol2d.screenAtoms.map((sa, idx) => ({ sa, idx }));

  let bestIdx = pool[0]?.idx ?? 0;
  let bestScore = Infinity;

  for (const { sa, idx } of pool) {
    const atomAngle = Math.atan2(sa.y - CY, sa.x - CX);
    let angDiff = Math.abs(atomAngle - targetAngle);
    if (angDiff > Math.PI) angDiff = Math.PI * 2 - angDiff;
    const reusePenalty = (usedCounts.get(idx) ?? 0) * 0.45;
    const crossPenalty = segmentCrossingCount(mol2d, idx, sa.x, sa.y, probeX, probeY) * 0.85;
    const score = angDiff + reusePenalty + crossPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  }

  usedCounts.set(bestIdx, (usedCounts.get(bestIdx) ?? 0) + 1);
  return bestIdx;
}

function rectEdgePoint(
  rx: number,
  ry: number,
  halfW: number,
  halfH: number,
  tx: number,
  ty: number,
): [number, number] {
  const dx = tx - rx;
  const dy = ty - ry;
  if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) return [rx, ry];
  const sx = Math.abs(dx) > 1e-4 ? halfW / Math.abs(dx) : Infinity;
  const sy = Math.abs(dy) > 1e-4 ? halfH / Math.abs(dy) : Infinity;
  const t = Math.min(sx, sy);
  return [rx + dx * t, ry + dy * t];
}

function layoutResidueCallouts(
  mol2d: PositionedMol2D,
  groups: ResidueGroup[],
  ligCentroid: [number, number, number],
): PlacedResidueCallout[] {
  if (groups.length === 0) return [];
  const usedCounts = new Map<number, number>();
  const ringRx = 151;
  const ringRy = 104;

  const raw = groups.map((group) => {
    const atomIdx = matchBestAtomIndex(mol2d, group.primary, ligCentroid, usedCounts);
    const atomPt = mol2d.screenAtoms[atomIdx] ?? { x: CX, y: CY };
    let vx = atomPt.x - CX;
    let vy = atomPt.y - CY;
    if (Math.hypot(vx, vy) < 6) {
      vx = group.primary.pPos[0] - ligCentroid[0];
      vy = -(group.primary.pPos[1] - ligCentroid[1]);
    }
    const angle = Math.atan2(vy, vx);
    return { group, atomIdx, atomPt, angle };
  });

  raw.sort((a, b) => a.angle - b.angle);

  // Enforce a minimum angular separation around the perimeter ring.
  const minSep = Math.min(0.6, ((Math.PI * 2) / Math.max(raw.length, 1)) * 0.88);
  const angles = raw.map((r) => r.angle);
  for (let pass = 0; pass < 14; pass++) {
    for (let i = 0; i < angles.length; i++) {
      const next = (i + 1) % angles.length;
      let diff = angles[next] - angles[i];
      if (next === 0) diff += Math.PI * 2;
      if (diff < minSep) {
        const push = (minSep - diff) * 0.5;
        angles[i] -= push;
        angles[next] += push;
      }
    }
  }

  const marginX = PILL_W / 2 + 6;
  const marginY = PILL_H / 2 + 8;

  return raw.map((entry, idx) => {
    const ang = angles[idx];
    const px = Math.max(marginX, Math.min(SVG_W - marginX, CX + Math.cos(ang) * ringRx));
    const py = Math.max(marginY, Math.min(SVG_H - marginY, CY + Math.sin(ang) * ringRy));
    const [edgeX, edgeY] = rectEdgePoint(
      px,
      py,
      PILL_W / 2,
      PILL_H / 2,
      entry.atomPt.x,
      entry.atomPt.y,
    );
    const midX = (entry.atomPt.x + edgeX) / 2;
    const midY = (entry.atomPt.y + edgeY) / 2;
    let ctrlX = midX;
    let ctrlY = midY;
    // Gently bow the spoke away from the molecule center if a straight line crosses nearby atoms.
    if (segmentCrossingCount(mol2d, entry.atomIdx, entry.atomPt.x, entry.atomPt.y, edgeX, edgeY) > 0) {
      const dx = edgeX - entry.atomPt.x;
      const dy = edgeY - entry.atomPt.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const outwardSign = (midX + nx * 16 - CX) ** 2 + (midY + ny * 16 - CY) ** 2 >= (midX - nx * 16 - CX) ** 2 + (midY - ny * 16 - CY) ** 2 ? 1 : -1;
      ctrlX = midX + nx * 20 * outwardSign;
      ctrlY = midY + ny * 20 * outwardSign;
    }
    return {
      group: entry.group,
      pillX: px,
      pillY: py,
      atomX: entry.atomPt.x,
      atomY: entry.atomPt.y,
      edgeX,
      edgeY,
      ctrlX,
      ctrlY,
    };
  });
}

function renderBondElements(
  mol2d: PositionedMol2D,
): React.ReactNode[] {
  const { parsed, screenAtoms } = mol2d;
  const elements: React.ReactNode[] = [];
  const strokeMain = '#E8E6E3';

  parsed.bonds.forEach((bond, idx) => {
    const p1 = screenAtoms[bond.a1];
    const p2 = screenAtoms[bond.a2];
    if (!p1 || !p2) return;

    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) return;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;

    const trim1 = p1.atom.symbol !== 'C' ? 7.5 : 0;
    const trim2 = p2.atom.symbol !== 'C' ? 7.5 : 0;
    const x1 = p1.x + ux * trim1;
    const y1 = p1.y + uy * trim1;
    const x2 = p2.x - ux * trim2;
    const y2 = p2.y - uy * trim2;

    if (bond.order === 2) {
      const off = 2.0;
      elements.push(
        <line
          key={`b-${idx}-a`}
          x1={x1 + nx * off}
          y1={y1 + ny * off}
          x2={x2 + nx * off}
          y2={y2 + ny * off}
          stroke={strokeMain}
          strokeWidth={1.35}
          strokeLinecap="round"
        />,
        <line
          key={`b-${idx}-b`}
          x1={x1 - nx * off}
          y1={y1 - ny * off}
          x2={x2 - nx * off}
          y2={y2 - ny * off}
          stroke={strokeMain}
          strokeWidth={1.35}
          strokeLinecap="round"
        />,
      );
      return;
    }

    if (bond.order === 3) {
      const off = 2.7;
      elements.push(
        <line
          key={`b-${idx}-m`}
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke={strokeMain}
          strokeWidth={1.25}
          strokeLinecap="round"
        />,
        <line
          key={`b-${idx}-a`}
          x1={x1 + nx * off}
          y1={y1 + ny * off}
          x2={x2 + nx * off}
          y2={y2 + ny * off}
          stroke={strokeMain}
          strokeWidth={1.15}
          strokeLinecap="round"
        />,
        <line
          key={`b-${idx}-b`}
          x1={x1 - nx * off}
          y1={y1 - ny * off}
          x2={x2 - nx * off}
          y2={y2 - ny * off}
          stroke={strokeMain}
          strokeWidth={1.15}
          strokeLinecap="round"
        />,
      );
      return;
    }

    if (bond.order === 4) {
      const centroid = findRingCentroidForBond(parsed, idx);
      let side = 1;
      if (centroid) {
        const mx = (p1.x + p2.x) / 2;
        const my = (p1.y + p2.y) / 2;
        const rcx = CX + (centroid.x - mol2d.midX) * mol2d.scale;
        const rcy = CY - (centroid.y - mol2d.midY) * mol2d.scale;
        if ((rcx - mx) * nx + (rcy - my) * ny < 0) side = -1;
      }
      const off = 3.0 * side;
      elements.push(
        <line
          key={`b-${idx}-outer`}
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke={strokeMain}
          strokeWidth={1.35}
          strokeLinecap="round"
        />,
        <line
          key={`b-${idx}-inner`}
          x1={x1 + nx * off + ux * 2.2}
          y1={y1 + ny * off + uy * 2.2}
          x2={x2 + nx * off - ux * 2.2}
          y2={y2 + ny * off - uy * 2.2}
          stroke={strokeMain}
          strokeWidth={1.05}
          strokeDasharray="2.5 2.2"
          strokeLinecap="round"
          opacity={0.78}
        />,
      );
      return;
    }

    elements.push(
      <line
        key={`b-${idx}`}
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke={strokeMain}
        strokeWidth={1.4}
        strokeLinecap="round"
      />,
    );
  });

  return elements;
}

export function PoseView2D({
  smiles,
  ligandName,
  analysis,
  enabledTypes,
  hoveredResKey,
  focusedResKey,
  onHoverResidue,
  onFocusResidue,
}: PoseView2DProps) {
  const mol2d = useMemo(() => buildPositionedMol2D(smiles), [smiles]);
  const groups = useMemo(
    () => buildResidueGroups(analysis, enabledTypes),
    [analysis, enabledTypes],
  );
  const callouts = useMemo(() => {
    if (!mol2d) return [];
    return layoutResidueCallouts(mol2d, groups, analysis.centroid);
  }, [mol2d, groups, analysis.centroid]);

  const bondElements = useMemo(
    () => (mol2d ? renderBondElements(mol2d) : []),
    [mol2d],
  );

  if (!mol2d) return null;

  const hasHighlight = hoveredResKey !== null || focusedResKey !== null;

  return (
    <div className="relative shrink-0 rounded-md border border-[var(--border-5)] bg-[var(--bg)] overflow-hidden">
      <div className="flex items-center justify-between px-2.5 py-1 border-b border-[var(--border-5)]">
        <span className="text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--text2)] truncate">
          2D Pose Map
        </span>
        <span className="text-[10px] font-mono tabular-nums text-[var(--text2)] truncate max-w-[160px]">
          {ligandName || 'Ligand'}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        className="w-full h-auto block select-none"
        role="img"
        aria-label={`2D ligand interaction diagram for ${ligandName || 'ligand'}`}
      >
        {/* Interaction lines cleanly behind molecule & pills (distances live inside pills to avoid atom overlap) */}
        {callouts.map((c) => {
          const style = IX_STYLE[c.group.primary.type];
          const active = c.group.key === hoveredResKey || c.group.key === focusedResKey;
          const dim = hasHighlight && !active;
          return (
            <g key={`line-${c.group.key}`} style={{ opacity: dim ? 0.22 : 1 }}>
              <path
                d={`M ${c.atomX.toFixed(1)} ${c.atomY.toFixed(1)} Q ${c.ctrlX.toFixed(1)} ${c.ctrlY.toFixed(1)} ${c.edgeX.toFixed(1)} ${c.edgeY.toFixed(1)}`}
                fill="none"
                stroke={style.color}
                strokeWidth={active ? 1.85 : 1.15}
                strokeDasharray={style.dashed ? '3.5 2.5' : undefined}
                strokeLinecap="round"
                opacity={active ? 0.98 : 0.7}
              />
              <circle
                cx={c.atomX}
                cy={c.atomY}
                r={active ? 3.2 : 2.1}
                fill={style.color}
                opacity={active ? 1 : 0.85}
              />
            </g>
          );
        })}

        {/* Central 2D molecule depiction */}
        <g>{bondElements}</g>
        <g>
          {mol2d.screenAtoms.map((sa, idx) => {
            const elem = sa.atom.symbol.toUpperCase();
            if (elem === 'C') return null;
            const fill = HETERO_COLOR[elem] ?? '#E8E6E3';
            const badgeW = Math.max(10, sa.label.length * 6.2 + 2);
            return (
              <g key={`atom-${idx}`}>
                <rect
                  x={sa.x - badgeW / 2}
                  y={sa.y - 6.2}
                  width={badgeW}
                  height={12.4}
                  rx={2.5}
                  fill="#141312"
                  fillOpacity={0.9}
                />
                <text
                  x={sa.x}
                  y={sa.y + 3.4}
                  textAnchor="middle"
                  fontSize="9.8"
                  fontWeight={600}
                  fontFamily="Geist Mono, ui-monospace, monospace"
                  fill={fill}
                >
                  {sa.label}
                </text>
              </g>
            );
          })}
        </g>

        {/* Outer interacting residue pills */}
        {callouts.map((c) => {
          const style = IX_STYLE[c.group.primary.type];
          const isHovered = c.group.key === hoveredResKey;
          const isFocused = c.group.key === focusedResKey;
          const active = isHovered || isFocused;
          const dim = hasHighlight && !active;

          return (
            <g
              key={`pill-${c.group.key}`}
              className="cursor-pointer"
              style={{ opacity: dim ? 0.42 : 1 }}
              onMouseEnter={() => onHoverResidue(c.group.key)}
              onMouseLeave={() => onHoverResidue(null)}
              onClick={() => onFocusResidue(c.group.chain, c.group.resSeq, c.group.key)}
            >
              <title>{`${c.group.label} (${c.group.chain}) · ${style.label} ${c.group.primary.distance.toFixed(2)} Å`}</title>
              <rect
                x={c.pillX - PILL_W / 2}
                y={c.pillY - PILL_H / 2}
                width={PILL_W}
                height={PILL_H}
                rx={5}
                fill={active ? '#242320' : '#1B1A18'}
                stroke={active ? style.color : 'rgba(255,255,255,0.14)'}
                strokeWidth={active ? 1.35 : 0.8}
              />
              <circle
                cx={c.pillX - PILL_W / 2 + 8}
                cy={c.pillY - 4}
                r={2.4}
                fill={style.color}
              />
              <text
                x={c.pillX + 3.5}
                y={c.pillY - 1}
                textAnchor="middle"
                fontSize="8.6"
                fontWeight={active ? 600 : 500}
                fontFamily="Geist Mono, ui-monospace, monospace"
                fill={active ? '#F7F6F4' : '#E8E6E3'}
              >
                {c.group.label}
              </text>
              <text
                x={c.pillX + 2}
                y={c.pillY + 9}
                textAnchor="middle"
                fontSize="7.4"
                fontFamily="Geist Mono, ui-monospace, monospace"
                fill={active ? style.color : '#9C9893'}
              >
                {`${style.short} · ${c.group.primary.distance.toFixed(1)} Å`}
              </text>
              {c.group.count > 1 && (
                <g>
                  <rect
                    x={c.pillX + PILL_W / 2 - 14}
                    y={c.pillY - PILL_H / 2 - 6}
                    width={17}
                    height={11}
                    rx={3}
                    fill={style.color}
                  />
                  <text
                    x={c.pillX + PILL_W / 2 - 5.5}
                    y={c.pillY - PILL_H / 2 + 2.5}
                    textAnchor="middle"
                    fontSize="7.5"
                    fontWeight={700}
                    fontFamily="Geist Mono, ui-monospace, monospace"
                    fill="#141312"
                  >
                    {`×${c.group.count}`}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export interface PoseBustersCardProps {
  audit: PosePlausibilityAudit;
  atomSummary: AtomScoreSummary | null;
  onPushToPareto?: () => void;
}

export function PoseBustersCard({
  audit,
  atomSummary,
  onPushToPareto,
}: PoseBustersCardProps) {
  const [expanded, setExpanded] = useState(false);

  const hasFail = audit.checks.some((c) => c.status === 'fail');
  const badgeColor = audit.overallPass
    ? '#4ADE80'
    : hasFail
      ? '#E07070'
      : '#E5B96F';
  const badgeBg = audit.overallPass
    ? 'rgba(74,222,128,0.12)'
    : hasFail
      ? 'rgba(224,112,112,0.13)'
      : 'rgba(229,185,111,0.13)';
  const badgeBorder = audit.overallPass
    ? 'rgba(74,222,128,0.38)'
    : hasFail
      ? 'rgba(224,112,112,0.38)'
      : 'rgba(229,185,111,0.38)';

  return (
    <div className="shrink-0 rounded-md border border-[var(--border-5)] bg-[var(--surface)] overflow-hidden">
      <div className="flex items-center justify-between gap-1.5 px-2 py-1.5">
        <div className="flex items-center gap-1 min-w-0 overflow-x-auto scrollbar-none">
          <span
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-mono tabular-nums font-semibold whitespace-nowrap shrink-0"
            style={{
              color: badgeColor,
              backgroundColor: badgeBg,
              border: `1px solid ${badgeBorder}`,
            }}
          >
            {`PoseBusters ${audit.passCount}/${audit.totalChecks}`}
          </span>

          {atomSummary && (
            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-mono tabular-nums bg-surface2/80 text-[var(--text)] border border-[var(--border-5)] whitespace-nowrap shrink-0">
              <span className="text-[var(--text2)]">HYDE</span>
              <span
                style={{
                  color:
                    atomSummary.netScore > 0
                      ? '#4ADE80'
                      : atomSummary.netScore < 0
                        ? '#E07070'
                        : '#E8E6E3',
                }}
              >
                {atomSummary.netScore > 0
                  ? `+${atomSummary.netScore.toFixed(1)}`
                  : atomSummary.netScore.toFixed(1)}
              </span>
            </span>
          )}

          {audit.le !== null && (
            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-mono tabular-nums bg-surface2/80 text-[var(--text)] border border-[var(--border-5)] whitespace-nowrap shrink-0">
              <span className="text-[var(--text2)]">LE</span>
              {audit.le.toFixed(2)}
            </span>
          )}

          {audit.lle !== null && (
            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-mono tabular-nums bg-surface2/80 text-[var(--text)] border border-[var(--border-5)] whitespace-nowrap shrink-0">
              <span className="text-[var(--text2)]">LLE</span>
              {audit.lle.toFixed(2)}
            </span>
          )}

          {audit.le === null && audit.lle === null && (
            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-mono tabular-nums bg-surface2/80 text-[var(--text)] border border-[var(--border-5)] whitespace-nowrap shrink-0">
              <span className="text-[var(--text2)]">Burial</span>
              {`${Math.round(audit.burialPct)}%`}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1 h-6 px-1.5 rounded-md text-[10px] font-medium text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-surface2/80 transition-colors shrink-0"
          aria-expanded={expanded}
        >
          <span>{expanded ? 'Hide' : 'Checks'}</span>
          {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>
      </div>

      {expanded && (
        <div className="border-t border-[var(--border-5)] px-2.5 py-2 space-y-1.5 bg-[var(--bg)]">
          {audit.checks.map((item) => {
            const color =
              item.status === 'pass'
                ? '#4ADE80'
                : item.status === 'warn'
                  ? '#E5B96F'
                  : '#E07070';
            return (
              <div
                key={item.id}
                className="flex items-start justify-between gap-2 text-[11px] leading-snug"
              >
                <div className="flex items-start gap-1.5 min-w-0">
                  {item.status === 'pass' && (
                    <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" style={{ color }} />
                  )}
                  {item.status === 'warn' && (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" style={{ color }} />
                  )}
                  {item.status === 'fail' && (
                    <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" style={{ color }} />
                  )}
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--text)]">{item.label}</div>
                    <div className="text-[10px] text-[var(--text2)]">{item.detail}</div>
                  </div>
                </div>
              </div>
            );
          })}

          {onPushToPareto && (
            <div className="pt-1.5 border-t border-[var(--border-5)] flex justify-end">
              <button
                type="button"
                onClick={onPushToPareto}
                className="inline-flex items-center gap-1 h-6 px-2 rounded-md text-[10px] font-medium bg-[var(--surface2)] text-[var(--text-heading)] border border-[var(--border-10)] hover:border-accent-fg/45 transition-colors shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]"
              >
                <Sparkles className="w-3 h-3 text-[var(--accent-fg)]" />
                Add audit to Pareto
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export interface GrowSpacePanelProps {
  cavities: GrowCavity[];
  activeCavityId: string | null;
  onSelectCavity: (cavity: GrowCavity | null) => void;
  onOpenAnalog?: (cavity: GrowCavity) => void;
}

const CAVITY_STYLE: Record<
  GrowCavity['character'],
  { label: string; color: string; bg: string; border: string }
> = {
  hydrophobic: {
    label: 'Hydrophobic',
    color: '#E5B96F',
    bg: 'rgba(229,185,111,0.12)',
    border: 'rgba(229,185,111,0.34)',
  },
  polar: {
    label: 'Polar',
    color: '#7BA8B8',
    bg: 'rgba(123,168,184,0.12)',
    border: 'rgba(123,168,184,0.34)',
  },
  mixed: {
    label: 'Mixed',
    color: '#9DB8A5',
    bg: 'rgba(157,184,165,0.12)',
    border: 'rgba(157,184,165,0.34)',
  },
};

export function GrowSpacePanel({
  cavities,
  activeCavityId,
  onSelectCavity,
  onOpenAnalog,
}: GrowSpacePanelProps) {
  if (cavities.length === 0) {
    return (
      <div className="rounded-md border border-[var(--border-5)] bg-[var(--surface)] px-3 py-3 text-[11px] text-[var(--text2)]">
        Pocket is tightly packed; no reachable grow cavities detected.
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      {cavities.slice(0, 4).map((cavity, idx) => {
        const isActive = cavity.id === activeCavityId;
        const style = CAVITY_STYLE[cavity.character];
        const shortId = `G${idx + 1}`;
        return (
          <div
            key={cavity.id}
            role="button"
            tabIndex={0}
            onClick={() => onSelectCavity(isActive ? null : cavity)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectCavity(isActive ? null : cavity);
              }
            }}
            className={`w-full rounded-md border px-2.5 py-2 cursor-pointer transition-colors ${
              isActive
                ? 'bg-[var(--surface2)] border-accent-fg/45 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]'
                : 'bg-[var(--surface)] border-[var(--border-5)] hover:border-[var(--border-10)] hover:bg-surface2/60'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-mono tabular-nums text-[11px] font-semibold text-[var(--text-heading)]">
                  {shortId}
                </span>
                <span
                  className="inline-flex items-center rounded px-1.5 py-0.5 text-[9.5px] font-medium"
                  style={{
                    color: style.color,
                    backgroundColor: style.bg,
                    border: `1px solid ${style.border}`,
                  }}
                >
                  {style.label}
                </span>
              </div>
              <div className="flex items-center gap-2 font-mono tabular-nums text-[10px] text-[var(--text)]">
                <span>{`${cavity.volumeA3.toFixed(0)} Å³`}</span>
                <span className="text-[var(--text2)]">{`~${cavity.estimatedHeavyAtoms} HA`}</span>
              </div>
            </div>

            <div className="mt-1.5 flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono tabular-nums text-[var(--text2)] truncate">
                {`near ${cavity.nearestLigandAtom.name} · ${cavity.nearestLigandAtom.distance.toFixed(1)} Å`}
              </span>
              {onOpenAnalog && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenAnalog(cavity);
                  }}
                  className="inline-flex items-center gap-1 h-6 px-2 rounded-md text-[10px] font-medium text-[var(--text-heading)] bg-[var(--bg)] border border-[var(--border-10)] hover:border-accent-fg/45 transition-colors shrink-0"
                >
                  <span>Grow</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export interface PAEHeatmapProps {
  pae: ParsedPAEMatrix;
}

const PAE_CANVAS_SIZE = 192;

function paeValueToRgb(val: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(30, val));
  if (clamped <= 10) {
    const t = clamped / 10;
    return [
      Math.round(74 + (95 - 74) * t),
      Math.round(222 + (115 - 222) * t),
      Math.round(128 + (103 - 128) * t),
    ];
  }
  if (clamped <= 20) {
    const t = (clamped - 10) / 10;
    return [
      Math.round(95 + (42 - 95) * t),
      Math.round(115 + (40 - 115) * t),
      Math.round(103 + (37 - 103) * t),
    ];
  }
  const t = (clamped - 20) / 10;
  return [
    Math.round(42 + (20 - 42) * t),
    Math.round(40 + (19 - 40) * t),
    Math.round(37 + (18 - 37) * t),
  ];
}

export function PAEHeatmap({ pae }: PAEHeatmapProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{ i: number; j: number; val: number } | null>(
    null,
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const n = pae.size;
    if (n <= 0 || pae.grid.length === 0) return;

    const img = ctx.createImageData(PAE_CANVAS_SIZE, PAE_CANVAS_SIZE);
    const data = img.data;
    for (let py = 0; py < PAE_CANVAS_SIZE; py++) {
      const r = Math.min(n - 1, Math.floor((py / PAE_CANVAS_SIZE) * n));
      const row = pae.grid[r];
      for (let px = 0; px < PAE_CANVAS_SIZE; px++) {
        const c = Math.min(n - 1, Math.floor((px / PAE_CANVAS_SIZE) * n));
        const val = row?.[c] ?? 0;
        const [red, green, blue] = paeValueToRgb(val);
        const offset = (py * PAE_CANVAS_SIZE + px) * 4;
        data[offset] = red;
        data[offset + 1] = green;
        data[offset + 2] = blue;
        data[offset + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    if (pae.chainBreaks.length > 0) {
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1;
      for (const brk of pae.chainBreaks) {
        const pos = Math.round((brk / n) * PAE_CANVAS_SIZE) + 0.5;
        ctx.beginPath();
        ctx.moveTo(pos, 0);
        ctx.lineTo(pos, PAE_CANVAS_SIZE);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, pos);
        ctx.lineTo(PAE_CANVAS_SIZE, pos);
        ctx.stroke();
      }
    }
  }, [pae]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || pae.size <= 0) return;
    const xFrac = Math.max(0, Math.min(0.9999, (e.clientX - rect.left) / rect.width));
    const yFrac = Math.max(0, Math.min(0.9999, (e.clientY - rect.top) / rect.height));
    const r = Math.floor(yFrac * pae.size);
    const c = Math.floor(xFrac * pae.size);
    const val = pae.grid[r]?.[c] ?? 0;
    const resI = Math.min(pae.fullLength, Math.floor(yFrac * pae.fullLength) + 1);
    const resJ = Math.min(pae.fullLength, Math.floor(xFrac * pae.fullLength) + 1);
    setHoverInfo({ i: resI, j: resJ, val });
  };

  return (
    <div className="rounded-md border border-[var(--border-5)] bg-[var(--surface)] p-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2 text-[10px]">
        <span className="font-medium uppercase tracking-[0.06em] text-[var(--text2)]">
          Predicted Aligned Error
        </span>
        <span className="font-mono tabular-nums text-[var(--text)]">
          {`Mean ${pae.meanPae.toFixed(1)} Å · ${pae.fullLength} res`}
        </span>
      </div>

      <div className="flex items-start gap-2.5">
        <canvas
          ref={canvasRef}
          width={PAE_CANVAS_SIZE}
          height={PAE_CANVAS_SIZE}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverInfo(null)}
          className="rounded border border-[var(--border-10)] cursor-crosshair shrink-0"
          style={{ width: PAE_CANVAS_SIZE, height: PAE_CANVAS_SIZE }}
          aria-label="Predicted aligned error heatmap"
        />

        <div className="flex flex-col justify-between h-[192px] py-0.5 text-[9.5px] font-mono tabular-nums text-[var(--text2)]">
          <span>0 Å</span>
          <div
            className="w-2 flex-1 my-1.5 rounded-sm border border-[var(--border-5)]"
            style={{
              background:
                'linear-gradient(to bottom, #4ADE80 0%, #5F7367 33%, #2A2825 66%, #141312 100%)',
            }}
          />
          <span>30 Å</span>
        </div>
      </div>

      <div className="text-[10px] font-mono tabular-nums text-[var(--text2)] min-h-[14px]">
        {hoverInfo
          ? `Res ${hoverInfo.i} → Res ${hoverInfo.j}: ${hoverInfo.val.toFixed(1)} Å`
          : 'Hover matrix to inspect pairwise error (Å)'}
      </div>
    </div>
  );
}
