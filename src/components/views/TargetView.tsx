import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Box,
  Copy,
  Check,
  Download,
  Upload,
  RotateCcw,
  Pause,
  Play,
  Layers,
  Tag,
  Sparkles,
  AlertTriangle,
  FlaskConical,
  Search,
  X,
} from 'lucide-react';
import type { Molecule } from '../../utils/types';
import type {
  Mol3DAtomInfo,
  Mol3DCoord,
  Mol3DNamespace,
  Mol3DScreenCoord,
  Mol3DViewerHandle,
} from '../../utils/rdkitTypes';
import { waitFor3Dmol } from '../../utils/cdnReady';
import { fetchConformer } from '../../utils/conformerCache';
import {
  MOL3D_METAL_COLOR,
  MOL3D_OVERLAY_CARBON,
  MOL3D_POCKET_CARBON,
  MOL3D_REF_CARBON,
  MOL3D_WATER_COLOR,
  buildMol3DElemMap,
  plddtColor,
  proteinCartoonColor,
} from '../../utils/mol3dTheme';
import { isStrictOfflineMode } from '../../utils/privacy';
import {
  alignConformerToPocket,
  analyzePocket,
  exportAf3Json,
  exportBoltz2Yaml,
  exportBoltzApiJson,
  fetchAlphaFoldStructure,
  fetchPdbStructure,
  layoutProjectedLabels,
  parseCofoldMetrics,
  parseStructure,
  type InteractionType,
  type OverlayResult,
  type ParsedCofoldMetrics,
  type ParsedStructure,
  type PlacedLabel,
  type PocketAnalysis,
  type ProjectedLabelInput,
  type StructureMetadata,
} from '../../utils/proteinPocket';

interface TargetViewProps {
  molecules: Molecule[];
  selectedMolIdx: number | null;
  setSelectedMolIdx?: (idx: number | null) => void;
  onMergeCustomProps?: (
    updates: Map<string, Record<string, number>>,
    objectiveSpecs?: Array<{ key: string; direction: 'min' | 'max' }>,
  ) => void;
  onToast?: (msg: string) => void;
  overlayRequest?: { smiles: string; nonce: number } | null;
  onConsumeOverlayRequest?: () => void;
}

type PanelTab = 'contacts' | 'fit' | 'cofold';
type ExportScope = 'selected' | 'front1';

interface PresetDef {
  id: string;
  label: string;
  kind: 'pdb' | 'alphafold';
  note: string;
}

const PRESETS: PresetDef[] = [
  { id: '1M17', label: '1M17 · EGFR', kind: 'pdb', note: 'Erlotinib co-crystal' },
  { id: '4ZAU', label: '4ZAU · Osimertinib', kind: 'pdb', note: 'Osimertinib with WT EGFR' },
  { id: '2HYY', label: '2HYY · ABL1', kind: 'pdb', note: 'Imatinib complex' },
  { id: 'P00533', label: 'P00533 · AF2', kind: 'alphafold', note: 'AlphaFold EGFR' },
];

const INTERACTION_STYLE: Record<InteractionType, { label: string; color: string; short: string }> = {
  covalent: { label: 'Covalent', color: '#E5B96F', short: 'Cov' },
  hbond: { label: 'H-bond', color: '#4ADE80', short: 'HB' },
  salt_bridge: { label: 'Salt bridge', color: '#9DB8A5', short: 'Salt' },
  water_bridge: { label: 'Water bridge', color: '#7BA8B8', short: 'H2O' },
  halogen: { label: 'Halogen', color: '#C489A4', short: 'Hal' },
  pi_stack: { label: 'π-stack', color: '#9DB8A5', short: 'π' },
  cation_pi: { label: 'Cation-π', color: '#9DB8A5', short: 'Cat-π' },
  hydrophobic: { label: 'Hydrophobic', color: '#9C9893', short: 'Hyd' },
  clash: { label: 'Clash', color: '#E07070', short: 'Clash' },
};

const INTERACTION_ORDER: InteractionType[] = [
  'covalent',
  'hbond',
  'salt_bridge',
  'water_bridge',
  'halogen',
  'pi_stack',
  'cation_pi',
  'hydrophobic',
  'clash',
];

const SOLVENT_AND_ION_RESN = [
  'HOH', 'WAT', 'DOD', 'H2O', 'TIP',
  'SO4', 'PO4', 'GOL', 'EDO', 'PEG', 'DMS', 'CL', 'NA',
  'MG', 'ZN', 'MN', 'FE', 'CA', 'CU', 'NI', 'CO',
];

const ACTIVE_RAIL_CLASS =
  'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]';

const EGFR_KEYWORDS = ['erlotinib', 'osimertinib', 'gefitinib', 'afatinib', 'icotinib', 'lapatinib'];

function looksLikeEgfrSeries(molecules: Molecule[]): boolean {
  return molecules.some((m) => {
    const low = m.name.toLowerCase();
    return EGFR_KEYWORDS.some((k) => low.includes(k));
  });
}

function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function safeFileSlug(name: string): string {
  const clean = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return clean || 'compound';
}

function matchMoleculeIdx(hint: string, molecules: Molecule[], fallbackIdx: number): number {
  if (!hint || molecules.length === 0) return fallbackIdx;
  const low = hint.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!low) return fallbackIdx;
  const exact = molecules.findIndex((m) => m.name.toLowerCase().replace(/[^a-z0-9]/g, '') === low);
  if (exact >= 0) return exact;
  const partial = molecules.findIndex((m) => {
    const nm = m.name.toLowerCase().replace(/[^a-z0-9]/g, '');
    return nm.length >= 3 && (low.includes(nm) || nm.includes(low));
  });
  return partial >= 0 ? partial : fallbackIdx;
}

interface LabelCandidate {
  id: string;
  chain: string;
  resSeq: number;
  label: string;
  type: InteractionType;
  dist: number;
  pos: [number, number, number];
  priority: number;
}

interface ProjectedOverlayItem {
  placed: PlacedLabel;
  meta: LabelCandidate;
}

interface ProjectedLabelsOverlayProps {
  viewerRef: React.RefObject<Mol3DViewerHandle | null>;
  viewerDivRef: React.RefObject<HTMLDivElement | null>;
  candidates: LabelCandidate[];
  ligandCentroid: [number, number, number] | null;
  showLabels: boolean;
  hoveredResKey: string | null;
  focusedResKey: string | null;
  projectTick: number;
  onRegisterProjector: (fn: () => void) => void;
  onHoverResidue: (key: string | null) => void;
  onFocusResidue: (chain: string, resSeq: number, key: string) => void;
}

const ProjectedLabelsOverlay = React.memo(function ProjectedLabelsOverlay({
  viewerRef,
  viewerDivRef,
  candidates,
  ligandCentroid,
  showLabels,
  hoveredResKey,
  focusedResKey,
  projectTick,
  onRegisterProjector,
  onHoverResidue,
  onFocusResidue,
}: ProjectedLabelsOverlayProps) {
  const [items, setItems] = useState<ProjectedOverlayItem[]>([]);

  const visibleCandidates = useMemo(() => {
    if (showLabels) return candidates;
    return candidates.filter((c) => c.id === hoveredResKey || c.id === focusedResKey);
  }, [candidates, showLabels, hoveredResKey, focusedResKey]);

  const project = useCallback(() => {
    const viewer = viewerRef.current;
    const div = viewerDivRef.current;
    if (!viewer || !div || !viewer.modelToScreen || visibleCandidates.length === 0) {
      setItems((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    const rect = div.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    const coords: Mol3DCoord[] = visibleCandidates.map((c) => ({
      x: c.pos[0],
      y: c.pos[1],
      z: c.pos[2],
    }));
    const hasCenter = ligandCentroid !== null;
    if (ligandCentroid) {
      coords.push({ x: ligandCentroid[0], y: ligandCentroid[1], z: ligandCentroid[2] });
    }

    let rawScreen: Mol3DScreenCoord[];
    try {
      const res = viewer.modelToScreen(coords);
      rawScreen = Array.isArray(res) ? res : [res];
    } catch {
      return;
    }

    const offsetX = rect.left + window.scrollX;
    const offsetY = rect.top + window.scrollY;

    let centerX = rect.width / 2;
    let centerY = rect.height / 2;
    if (hasCenter && rawScreen.length === visibleCandidates.length + 1) {
      const cPt = rawScreen[rawScreen.length - 1];
      if (Number.isFinite(cPt.x) && Number.isFinite(cPt.y)) {
        centerX = cPt.x - offsetX;
        centerY = cPt.y - offsetY;
      }
    }

    const inputs: ProjectedLabelInput[] = [];
    const byId = new Map<string, LabelCandidate>();

    for (let i = 0; i < visibleCandidates.length; i++) {
      const pt = rawScreen[i];
      if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      const localX = pt.x - offsetX;
      const localY = pt.y - offsetY;
      if (localX < -20 || localX > rect.width + 20 || localY < -20 || localY > rect.height + 20) {
        continue;
      }
      const cand = visibleCandidates[i];
      const estWidth = Math.max(54, Math.round(cand.label.length * 6.4 + 22));
      inputs.push({
        id: cand.id,
        anchorX: localX,
        anchorY: localY,
        width: estWidth,
        height: 20,
        priority: cand.priority,
      });
      byId.set(cand.id, cand);
    }

    if (inputs.length === 0) {
      setItems((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    const placed = layoutProjectedLabels(inputs, {
      width: rect.width,
      height: rect.height,
      pad: 12,
      centerX,
      centerY,
    });

    const next: ProjectedOverlayItem[] = [];
    for (const p of placed) {
      const meta = byId.get(p.id);
      if (meta) next.push({ placed: p, meta });
    }
    setItems(next);
  }, [viewerRef, viewerDivRef, visibleCandidates, ligandCentroid]);

  useEffect(() => {
    onRegisterProjector(project);
  }, [onRegisterProjector, project]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      project();
    });
    return () => cancelAnimationFrame(id);
  }, [project, projectTick]);

  if (items.length === 0) return null;

  const activeKey = hoveredResKey ?? focusedResKey;

  return (
    <div className="absolute inset-0 pointer-events-none overflow-hidden z-[5]">
      <svg className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true">
        {items.map(({ placed, meta }) => {
          const style = INTERACTION_STYLE[meta.type];
          const isHighlighted = activeKey === placed.id;
          const isDimmed = activeKey !== null && !isHighlighted;
          return (
            <g key={`anchor-${placed.id}`} opacity={isDimmed ? 0.25 : 1}>
              {placed.displaced && (
                <line
                  x1={placed.anchorX}
                  y1={placed.anchorY}
                  x2={placed.x}
                  y2={placed.y}
                  stroke={isHighlighted ? 'rgba(157,184,165,0.65)' : 'rgba(255,255,255,0.22)'}
                  strokeWidth={isHighlighted ? 1.25 : 1}
                />
              )}
              <circle
                cx={placed.anchorX}
                cy={placed.anchorY}
                r={2.2}
                fill={style.color}
                fillOpacity={isDimmed ? 0.5 : 0.95}
              />
            </g>
          );
        })}
      </svg>

      {items.map(({ placed, meta }) => {
        const style = INTERACTION_STYLE[meta.type];
        const isHighlighted = activeKey === placed.id;
        const isDimmed = activeKey !== null && !isHighlighted;
        return (
          <button
            key={`pill-${placed.id}`}
            type="button"
            onMouseEnter={() => onHoverResidue(placed.id)}
            onMouseLeave={() => onHoverResidue(null)}
            onClick={() => onFocusResidue(meta.chain, meta.resSeq, placed.id)}
            title={`${meta.label} · ${style.label} · ${meta.dist.toFixed(2)} Å`}
            style={{
              left: placed.x,
              top: placed.y,
              transform: 'translate(-50%, -50%)',
            }}
            className={`absolute pointer-events-auto bg-bg/85 backdrop-blur-sm border rounded-md px-1.5 py-0.5 text-[10px] font-mono tabular-nums inline-flex items-center gap-1 shadow-sm transition-opacity cursor-pointer select-none whitespace-nowrap leading-none ${
              isHighlighted
                ? 'border-accent-fg/70 bg-[var(--surface2)] text-[var(--text-heading)] z-20'
                : 'border-[var(--border-10)] text-[var(--text-heading)] z-10'
            } ${isDimmed ? 'opacity-35' : 'opacity-100'}`}
          >
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: style.color }}
            />
            <span>{meta.label}</span>
          </button>
        );
      })}
    </div>
  );
});

interface RadialPocketMapProps {
  ligandName: string;
  isOverlay: boolean;
  subLabel: string;
  analysis: PocketAnalysis;
  enabledTypes: Set<InteractionType>;
  hoveredResKey: string | null;
  focusedResKey: string | null;
  onHoverResidue: (key: string | null) => void;
  onFocusResidue: (chain: string, resSeq: number, key: string) => void;
}

function getSpokePresentation(type: InteractionType): {
  strokeWidth: number;
  strokeOpacity: number;
  dashArray?: string;
} {
  if (type === 'covalent') return { strokeWidth: 1.6, strokeOpacity: 0.85 };
  if (type === 'hbond') return { strokeWidth: 1.25, strokeOpacity: 0.65, dashArray: '3.5 2.5' };
  if (type === 'salt_bridge' || type === 'water_bridge') {
    return { strokeWidth: 1.25, strokeOpacity: 0.72, dashArray: '2.5 2' };
  }
  if (type === 'clash') return { strokeWidth: 1.45, strokeOpacity: 0.85, dashArray: '2 2' };
  if (type === 'hydrophobic') return { strokeWidth: 1, strokeOpacity: 0.35, dashArray: '1.5 3' };
  return { strokeWidth: 1.2, strokeOpacity: 0.65, dashArray: '3 2.5' };
}

function RadialPocketMap({
  ligandName,
  isOverlay,
  subLabel,
  analysis,
  enabledTypes,
  hoveredResKey,
  focusedResKey,
  onHoverResidue,
  onFocusResidue,
}: RadialPocketMapProps) {
  const nodes = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        chain: string;
        resSeq: number;
        label: string;
        type: InteractionType;
        dist: number;
        count: number;
      }
    >();
    for (const ix of analysis.interactions) {
      if (!enabledTypes.has(ix.type)) continue;
      const key = `${ix.chain}:${ix.resSeq}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          key,
          chain: ix.chain,
          resSeq: ix.resSeq,
          label: ix.residueLabel,
          type: ix.type,
          dist: ix.distance,
          count: 1,
        });
        continue;
      }
      const nextCount = existing.count + 1;
      const isBetter =
        INTERACTION_ORDER.indexOf(ix.type) < INTERACTION_ORDER.indexOf(existing.type) ||
        (ix.type === existing.type && ix.distance < existing.dist);
      map.set(
        key,
        isBetter
          ? { ...existing, type: ix.type, dist: ix.distance, count: nextCount }
          : { ...existing, count: nextCount },
      );
    }
    return Array.from(map.values())
      .sort((a, b) => INTERACTION_ORDER.indexOf(a.type) - INTERACTION_ORDER.indexOf(b.type) || a.dist - b.dist)
      .slice(0, 10);
  }, [analysis.interactions, enabledTypes]);

  if (nodes.length === 0) {
    return (
      <div className="h-[148px] flex items-center justify-center text-[11px] text-[var(--text2)] border border-[var(--border-5)] rounded-lg bg-[var(--bg)]">
        No contacts match the active interaction filters.
      </div>
    );
  }

  const cx = 180;
  const cy = 118;
  const rx = 128;
  const ry = 84;
  const activeKey = hoveredResKey ?? focusedResKey;
  const hubColor = isOverlay ? '#E5B96F' : '#9DB8A5';
  const hubStroke = isOverlay ? 'rgba(229,185,111,0.5)' : 'rgba(157,184,165,0.45)';
  const displayLigand = ligandName.length > 10 ? `${ligandName.slice(0, 9)}…` : ligandName;

  return (
    <div className="bg-[var(--bg)] border border-[var(--border-5)] rounded-lg p-1.5 shrink-0">
      <svg viewBox="0 0 360 236" className="w-full h-auto block" role="img" aria-label="2D binding pocket contact diagram">
        <defs>
          <radialGradient id="pocketHubGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={hubColor} stopOpacity="0.11" />
            <stop offset="100%" stopColor={hubColor} stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx={cx} cy={cy} r={68} fill="url(#pocketHubGlow)" />
        <circle cx={cx} cy={cy} r={54} fill="none" stroke="rgba(255,255,255,0.035)" strokeDasharray="2 4" />
        <circle cx={cx} cy={cy} r={92} fill="none" stroke="rgba(255,255,255,0.035)" strokeDasharray="2 4" />

        {nodes.map((node, i) => {
          const angle = (i / nodes.length) * Math.PI * 2 - Math.PI / 2;
          const distNorm = Math.min(1, Math.max(0, (node.dist - 2.4) / 2.0));
          const rScale = 0.86 + distNorm * 0.16;
          const x = cx + Math.cos(angle) * (rx * rScale);
          const y = cy + Math.sin(angle) * (ry * rScale);
          const mx = cx + Math.cos(angle) * (rx * rScale * 0.55);
          const my = cy + Math.sin(angle) * (ry * rScale * 0.55);
          const meta = INTERACTION_STYLE[node.type];
          const spoke = getSpokePresentation(node.type);
          const isHighlighted = activeKey === node.key;
          const isDimmed = activeKey !== null && !isHighlighted;
          return (
            <g key={`line-${node.key}`} opacity={isDimmed ? 0.25 : 1}>
              <line
                x1={cx}
                y1={cy}
                x2={x}
                y2={y}
                stroke={meta.color}
                strokeWidth={isHighlighted ? Math.max(spoke.strokeWidth, 1.8) : spoke.strokeWidth}
                strokeOpacity={isHighlighted ? 0.95 : spoke.strokeOpacity}
                strokeDasharray={spoke.dashArray}
              />
              <rect
                x={mx - 16}
                y={my - 6.5}
                width={32}
                height={13}
                rx={6}
                fill="var(--bg-deep)"
                stroke="var(--border-5)"
                strokeWidth={0.75}
              />
              <text
                x={mx}
                y={my + 2.5}
                textAnchor="middle"
                fill={isHighlighted ? 'var(--text-heading)' : meta.color}
                fontSize={7.6}
                fontWeight={400}
                fontFamily="Geist Mono, monospace"
              >
                {node.dist.toFixed(1)} Å
              </text>
            </g>
          );
        })}

        <rect
          x={cx - 44}
          y={cy - 19}
          width={88}
          height={38}
          rx={16}
          fill="var(--surface)"
          stroke={hubStroke}
          strokeWidth={1.1}
        />
        <text
          x={cx}
          y={cy - 2}
          textAnchor="middle"
          fill="var(--text-heading)"
          fontSize={11}
          fontWeight={500}
          fontFamily="Geist, sans-serif"
        >
          {displayLigand}
        </text>
        <text
          x={cx}
          y={cy + 10.5}
          textAnchor="middle"
          fill="var(--text2)"
          fontSize={8}
          fontWeight={400}
          fontFamily="Geist Mono, monospace"
        >
          {subLabel}
        </text>

        {nodes.map((node, i) => {
          const angle = (i / nodes.length) * Math.PI * 2 - Math.PI / 2;
          const distNorm = Math.min(1, Math.max(0, (node.dist - 2.4) / 2.0));
          const rScale = 0.86 + distNorm * 0.16;
          const x = cx + Math.cos(angle) * (rx * rScale);
          const y = cy + Math.sin(angle) * (ry * rScale);
          const meta = INTERACTION_STYLE[node.type];
          const isHighlighted = activeKey === node.key;
          const isDimmed = activeKey !== null && !isHighlighted;
          const countSuffix = node.count > 1 ? ` ×${node.count}` : '';
          const textLen = node.label.length + countSuffix.length;
          const pillW = Math.max(58, Math.round(textLen * 5.7 + 20));
          const pillH = 22;
          const borderStroke = isHighlighted
            ? 'var(--accent-fg)'
            : node.type === 'clash'
              ? 'rgba(224,112,112,0.55)'
              : 'var(--border-10)';
          return (
            <g
              key={`node-${node.key}`}
              className="cursor-pointer"
              opacity={isDimmed ? 0.25 : 1}
              onMouseEnter={() => onHoverResidue(node.key)}
              onMouseLeave={() => onHoverResidue(null)}
              onClick={() => onFocusResidue(node.chain, node.resSeq, node.key)}
            >
              <rect
                x={x - pillW / 2}
                y={y - pillH / 2}
                width={pillW}
                height={pillH}
                rx={11}
                fill={isHighlighted ? 'var(--surface2)' : 'var(--surface)'}
                stroke={borderStroke}
                strokeWidth={isHighlighted ? 1.4 : 1}
              />
              <circle
                cx={x - pillW / 2 + 9}
                cy={y}
                r={2.5}
                fill={meta.color}
              />
              <text
                x={x + 5}
                y={y + 3.2}
                textAnchor="middle"
                fill="var(--text-heading)"
                fontSize={9.5}
                fontWeight={400}
                fontFamily="Geist Mono, monospace"
              >
                {node.label}
                {node.count > 1 && (
                  <tspan fill="var(--text2)">{countSuffix}</tspan>
                )}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

interface PendingImportRow {
  id: string;
  filename: string;
  parsed: ParsedCofoldMetrics;
  targetMolIdx: number;
}

function TargetView({
  molecules,
  selectedMolIdx,
  setSelectedMolIdx,
  onMergeCustomProps,
  onToast,
  overlayRequest = null,
  onConsumeOverlayRequest,
}: TargetViewProps) {
  const [queryId, setQueryId] = useState('1M17');
  const [structure, setStructure] = useState<ParsedStructure | null>(null);
  const [metadata, setMetadata] = useState<StructureMetadata | null>(null);
  const [selectedLigandId, setSelectedLigandId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const [panelTab, setPanelTab] = useState<PanelTab>('contacts');
  const [showSurface, setShowSurface] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [colorByPLDDT, setColorByPLDDT] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const [focusedResKey, setFocusedResKey] = useState<string | null>(null);
  const [hoveredResKey, setHoveredResKey] = useState<string | null>(null);
  const [enabledTypes, setEnabledTypes] = useState<Set<InteractionType>>(() => new Set(INTERACTION_ORDER));
  const [projectTick, setProjectTick] = useState(0);
  const [copiedBox, setCopiedBox] = useState(false);
  const [copiedSeq, setCopiedSeq] = useState(false);

  const [fitMolIdx, setFitMolIdx] = useState<number>(() => selectedMolIdx ?? 0);
  const [overlayLoading, setOverlayLoading] = useState(false);
  const [overlayError, setOverlayError] = useState<string | null>(null);
  const [overlayResult, setOverlayResult] = useState<{
    molIdx: number;
    molName: string;
    smiles: string;
    result: OverlayResult;
  } | null>(null);

  const [selectedChain, setSelectedChain] = useState<string>('');
  const [exportScope, setExportScope] = useState<ExportScope>('selected');
  const [pendingImports, setPendingImports] = useState<PendingImportRow[]>([]);

  const viewerDivRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Mol3DViewerHandle | null>(null);
  const mol3dRef = useRef<Mol3DNamespace | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const autoLoadedRef = useRef(false);
  const projectorRef = useRef<(() => void) | null>(null);
  const rafRef = useRef<number | null>(null);
  const initialViewRef = useRef<number[] | null>(null);
  const lastSceneKeyRef = useRef<string>('');
  const lastHandledNonceRef = useRef<number | null>(null);

  const strictOffline = isStrictOfflineMode();

  const registerProjector = useCallback((fn: () => void) => {
    projectorRef.current = fn;
  }, []);

  const scheduleProjection = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      projectorRef.current?.();
    });
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  useEffect(() => {
    if (selectedMolIdx !== null && selectedMolIdx >= 0 && selectedMolIdx < molecules.length) {
      setFitMolIdx(selectedMolIdx);
    }
  }, [selectedMolIdx, molecules.length]);

  const activeLigand = useMemo(() => {
    if (!structure || structure.ligands.length === 0) return null;
    return structure.ligands.find((l) => l.id === selectedLigandId) ?? structure.ligands[0];
  }, [structure, selectedLigandId]);

  const crystalAnalysis = useMemo(() => {
    if (!structure || !activeLigand) return null;
    return analyzePocket(structure, activeLigand.atoms);
  }, [structure, activeLigand]);

  const activeAnalysis = overlayResult?.result.pocketAnalysis ?? crystalAnalysis;

  const activeChainObj = useMemo(() => {
    if (!structure || structure.chains.length === 0) return null;
    return structure.chains.find((c) => c.chain === selectedChain) ?? structure.chains[0];
  }, [structure, selectedChain]);

  const front1Molecules = useMemo(
    () => molecules.filter((m) => m.paretoRank === 1),
    [molecules],
  );

  const filteredInteractions = useMemo(() => {
    if (!activeAnalysis) return [];
    return activeAnalysis.interactions.filter((ix) => enabledTypes.has(ix.type));
  }, [activeAnalysis, enabledTypes]);

  const labelCandidates = useMemo<LabelCandidate[]>(() => {
    if (!activeAnalysis) return [];
    const byRes = new Map<string, LabelCandidate>();
    const sorted = [...activeAnalysis.interactions]
      .filter((ix) => ix.type !== 'hydrophobic' && enabledTypes.has(ix.type))
      .sort((a, b) => INTERACTION_ORDER.indexOf(a.type) - INTERACTION_ORDER.indexOf(b.type) || a.distance - b.distance);

    let rank = 0;
    for (const ix of sorted) {
      const key = `${ix.chain}:${ix.resSeq}`;
      if (byRes.has(key)) continue;
      byRes.set(key, {
        id: key,
        chain: ix.chain,
        resSeq: ix.resSeq,
        label: ix.residueLabel,
        type: ix.type,
        dist: ix.distance,
        pos: ix.pPos,
        priority: rank++,
      });
      if (byRes.size >= 8) break;
    }

    const extraKeys = [focusedResKey, hoveredResKey].filter((k): k is string => k !== null);
    for (const key of extraKeys) {
      if (byRes.has(key)) continue;
      const ix = activeAnalysis.interactions.find((row) => `${row.chain}:${row.resSeq}` === key);
      if (ix) {
        byRes.set(key, {
          id: key,
          chain: ix.chain,
          resSeq: ix.resSeq,
          label: ix.residueLabel,
          type: ix.type,
          dist: ix.distance,
          pos: ix.pPos,
          priority: key === hoveredResKey ? -2 : -1,
        });
        continue;
      }
      const res = activeAnalysis.residues.find((r) => `${r.chain}:${r.resSeq}` === key);
      if (res) {
        byRes.set(key, {
          id: key,
          chain: res.chain,
          resSeq: res.resSeq,
          label: res.label,
          type: res.interactions[0] ?? 'hydrophobic',
          dist: res.minDist,
          pos: res.centroid,
          priority: key === hoveredResKey ? -2 : -1,
        });
      }
    }

    return Array.from(byRes.values());
  }, [activeAnalysis, enabledTypes, focusedResKey, hoveredResKey]);

  const focusedResLabel = useMemo(() => {
    if (!focusedResKey || !activeAnalysis) return null;
    const match = activeAnalysis.residues.find((r) => `${r.chain}:${r.resSeq}` === focusedResKey);
    return match?.label ?? focusedResKey;
  }, [focusedResKey, activeAnalysis]);

  const presentLegendTypes = useMemo(() => {
    if (!activeAnalysis) return [];
    return INTERACTION_ORDER.filter((t) => activeAnalysis.counts[t] > 0);
  }, [activeAnalysis]);

  const isDirtyQuery = useMemo(() => {
    const clean = queryId.trim().toUpperCase();
    if (!clean) return false;
    return clean !== (metadata?.id ?? '').toUpperCase();
  }, [queryId, metadata?.id]);

  const loadPresetOrId = useCallback(async (rawInput: string, forcedKind?: 'pdb' | 'alphafold') => {
    const clean = rawInput.trim().toUpperCase();
    if (!clean) return;
    if (isStrictOfflineMode()) {
      setError('Strict offline mode blocks remote protein fetches. Drop a local .pdb or .cif file instead.');
      return;
    }
    setLoading(true);
    setError(null);
    setOverlayResult(null);
    setOverlayError(null);
    setFocusedResKey(null);
    setHoveredResKey(null);
    setQueryId(clean);

    const isAf = forcedKind === 'alphafold' || (!forcedKind && clean.length > 4);
    try {
      const fetched = isAf
        ? await fetchAlphaFoldStructure(clean)
        : await fetchPdbStructure(clean);
      setStructure(fetched.structure);
      setMetadata(fetched.metadata);
      setSelectedLigandId(fetched.structure.ligands[0]?.id ?? '');
      setSelectedChain(fetched.structure.chains[0]?.chain ?? '');
      setColorByPLDDT(fetched.structure.isConfidenceBFactor);
      setShowSurface(false);
      setEnabledTypes(new Set(INTERACTION_ORDER));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to fetch structure.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (autoLoadedRef.current || strictOffline || structure || loading) return;
    if (looksLikeEgfrSeries(molecules)) {
      autoLoadedRef.current = true;
      void loadPresetOrId('1M17', 'pdb');
    }
  }, [molecules, strictOffline, structure, loading, loadPresetOrId]);

  const handleFiles = useCallback(async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    const newImports: PendingImportRow[] = [];

    for (const file of list) {
      const ext = file.name.toLowerCase().split('.').pop() ?? '';
      const text = await file.text();
      if (ext === 'json') {
        try {
          const parsed = parseCofoldMetrics(file.name, text);
          const matched = matchMoleculeIdx(parsed.matchedNameHint, molecules, selectedMolIdx ?? 0);
          newImports.push({
            id: `${file.name}-${Date.now()}-${newImports.length}`,
            filename: file.name,
            parsed,
            targetMolIdx: matched >= 0 ? matched : 0,
          });
        } catch (err) {
          onToast?.(`Failed to parse ${file.name}: ${err instanceof Error ? err.message : 'invalid JSON'}`);
        }
        continue;
      }
      if (ext === 'pdb' || ext === 'cif' || ext === 'mmcif' || ext === 'ent') {
        const format = ext === 'cif' || ext === 'mmcif' ? 'cif' : 'pdb';
        const parsed = parseStructure(text, format);
        setStructure(parsed);
        setMetadata({
          source: 'local',
          id: file.name.replace(/\.(pdb|cif|mmcif|ent)$/i, ''),
          title: parsed.title,
          method: `Local ${format.toUpperCase()}`,
        });
        setSelectedLigandId(parsed.ligands[0]?.id ?? '');
        setSelectedChain(parsed.chains[0]?.chain ?? '');
        setColorByPLDDT(parsed.isConfidenceBFactor);
        setOverlayResult(null);
        setOverlayError(null);
        setFocusedResKey(null);
        setHoveredResKey(null);
        setEnabledTypes(new Set(INTERACTION_ORDER));
        setError(null);
        onToast?.(`Loaded local structure ${file.name}`);
      }
    }

    if (newImports.length > 0) {
      setPendingImports((prev) => [...prev, ...newImports]);
      setPanelTab('cofold');
      onToast?.(`Parsed ${newImports.length} co-fold metrics file${newImports.length === 1 ? '' : 's'}`);
    }
  }, [molecules, selectedMolIdx, onToast]);

  const handleResetCamera = useCallback(() => {
    setFocusedResKey(null);
    setHoveredResKey(null);
    try {
      const viewer = viewerRef.current;
      if (!viewer) return;
      if (initialViewRef.current && viewer.setView) {
        viewer.setView([...initialViewRef.current], 350);
        viewer.setSlab?.(-14, 20);
      } else if (activeLigand) {
        viewer.zoomTo(
          { hetflag: true, resn: activeLigand.resName, chain: activeLigand.chain, resi: activeLigand.resSeq },
          350,
        );
        viewer.zoom?.(0.88, 200);
        viewer.setSlab?.(-14, 20);
      } else {
        viewer.zoomTo(undefined, 350);
      }
      viewer.render();
      scheduleProjection();
    } catch { /* viewer disposed */ }
  }, [activeLigand, scheduleProjection]);

  const handleFocusResidue = useCallback((chain: string, resSeq: number, key: string) => {
    if (focusedResKey === key) {
      handleResetCamera();
      return;
    }
    setFocusedResKey(key);
    try {
      viewerRef.current?.zoomTo({ chain, resi: resSeq, hetflag: false }, 350);
      viewerRef.current?.zoom?.(0.76, 200);
      viewerRef.current?.setSlab?.(-14, 20);
      viewerRef.current?.render();
      scheduleProjection();
    } catch { /* viewer disposed */ }
  }, [focusedResKey, handleResetCamera, scheduleProjection]);

  const handleFocusResidueRef = useRef(handleFocusResidue);
  handleFocusResidueRef.current = handleFocusResidue;

  const drawCylinders = useCallback(
    (
      viewer: Mol3DViewerHandle,
      analysis: PocketAnalysis | null,
      types: Set<InteractionType>,
      highlightKey: string | null,
    ) => {
      viewer.removeAllShapes?.();
      if (!analysis) return;
      for (const ix of analysis.interactions) {
        if (ix.type === 'hydrophobic' || !types.has(ix.type)) continue;
        const style = INTERACTION_STYLE[ix.type];
        const rKey = `${ix.chain}:${ix.resSeq}`;
        const opacity = highlightKey === null ? 0.92 : highlightKey === rKey ? 0.98 : 0.22;
        const baseRadius = ix.type === 'covalent' ? 0.085 : ix.type === 'clash' ? 0.075 : 0.052;
        if (ix.type === 'water_bridge' && ix.bridgePos) {
          viewer.addCylinder?.({
            start: { x: ix.pPos[0], y: ix.pPos[1], z: ix.pPos[2] },
            end: { x: ix.bridgePos[0], y: ix.bridgePos[1], z: ix.bridgePos[2] },
            radius: 0.048,
            color: style.color,
            dashed: true,
            dashLength: 0.2,
            gapLength: 0.16,
            opacity,
          });
          viewer.addCylinder?.({
            start: { x: ix.bridgePos[0], y: ix.bridgePos[1], z: ix.bridgePos[2] },
            end: { x: ix.lPos[0], y: ix.lPos[1], z: ix.lPos[2] },
            radius: 0.048,
            color: style.color,
            dashed: true,
            dashLength: 0.2,
            gapLength: 0.16,
            opacity,
          });
          continue;
        }
        viewer.addCylinder?.({
          start: { x: ix.pPos[0], y: ix.pPos[1], z: ix.pPos[2] },
          end: { x: ix.lPos[0], y: ix.lPos[1], z: ix.lPos[2] },
          radius: baseRadius,
          color: style.color,
          dashed: ix.type !== 'covalent',
          dashLength: 0.22,
          gapLength: 0.18,
          opacity,
        });
      }
    },
    [],
  );

  // Render base 3D scene via 3Dmol.js (zero viewer.addLabel calls, uses Retina HTML/SVG overlay)
  useEffect(() => {
    if (!structure || !viewerDivRef.current) return;
    let cancelled = false;

    const sceneKey = `${metadata?.id ?? ''}:${activeLigand?.id ?? ''}:${overlayResult?.smiles ?? ''}`;
    const isNewScene = lastSceneKeyRef.current !== sceneKey;
    lastSceneKeyRef.current = sceneKey;

    async function drawScene() {
      let mol3d: Mol3DNamespace;
      try {
        mol3d = mol3dRef.current ?? await waitFor3Dmol();
        mol3dRef.current = mol3d;
      } catch {
        if (!cancelled) setError('3Dmol.js failed to load. Check your network connection or reload.');
        return;
      }
      if (cancelled || !viewerDivRef.current || !structure) return;

      const bgColor = getComputedStyle(document.documentElement).getPropertyValue('--bg-deep').trim() || '#0E0D0C';
      let viewer = viewerRef.current;
      let savedView: number[] | null = null;
      if (!viewer) {
        viewerDivRef.current.replaceChildren();
        viewer = mol3d.createViewer(viewerDivRef.current, {
          backgroundColor: bgColor,
          backgroundAlpha: 1,
          antialias: true,
          ambientOcclusion: { strength: 0.48, radius: 3.5 },
        });
        viewerRef.current = viewer;
      } else {
        if (!isNewScene && viewer.getView) {
          try {
            const v = viewer.getView();
            if (Array.isArray(v) && v.length >= 8) savedView = [...v];
          } catch {
            savedView = null;
          }
        }
        viewer.removeAllSurfaces?.();
        viewer.removeAllShapes?.();
        viewer.removeAllLabels?.();
        viewer.clear();
        viewer.setBackgroundColor(bgColor, 1);
      }

      viewer.addModel(structure.raw, structure.format);

      if (colorByPLDDT && structure.isConfidenceBFactor) {
        viewer.setStyle(
          { hetflag: false },
          {
            cartoon: {
              colorfunc: plddtColor,
              opacity: 1,
            },
          },
        );
      } else {
        viewer.setStyle(
          { hetflag: false },
          { cartoon: { colorfunc: proteinCartoonColor, opacity: 1 } },
        );
      }

      // Hide bulk waters, buffers, and spectator ions so pocket stays crisp
      viewer.addStyle?.({ resn: SOLVENT_AND_ION_RESN }, { hidden: true });

      const activeSet = activeAnalysis;

      // Explicitly restore bridging waters and active-site metal ions inside pocket
      if (activeSet?.bridgingWaters?.length) {
        viewer.setStyle(
          {
            or: activeSet.bridgingWaters.map((w) => ({
              chain: w.chain,
              resi: w.resSeq,
              resn: w.resName,
              atom: w.name,
              hetflag: true,
            })),
          },
          { sphere: { radius: 0.34, color: MOL3D_WATER_COLOR } },
        );
      }
      if (activeSet?.activeMetals?.length) {
        viewer.setStyle(
          {
            or: activeSet.activeMetals.map((m) => ({
              chain: m.chain,
              resi: m.resSeq,
              resn: m.resName,
              atom: m.name,
              hetflag: true,
            })),
          },
          { sphere: { radius: 0.55, color: MOL3D_METAL_COLOR } },
        );
      }

      if (activeLigand) {
        const ligSel = {
          hetflag: true,
          resn: activeLigand.resName,
          chain: activeLigand.chain,
          resi: activeLigand.resSeq,
        };
        if (overlayResult) {
          viewer.setStyle(ligSel, {
            stick: { radius: 0.11, color: MOL3D_REF_CARBON, opacity: 0.42 },
          });
        } else {
          const ligScheme = { prop: 'elem', map: buildMol3DElemMap(MOL3D_REF_CARBON) };
          viewer.setStyle(ligSel, {
            stick: { radius: 0.18, colorscheme: ligScheme },
            sphere: { scale: 0.2, colorscheme: ligScheme },
          });
        }
      }

      if (overlayResult) {
        const overlayScheme = { prop: 'elem', map: buildMol3DElemMap(MOL3D_OVERLAY_CARBON) };
        viewer.addModel(overlayResult.result.transformedSdf, 'sdf');
        viewer.setStyle({ model: -1, elem: 'H' }, { hidden: true });
        viewer.setStyle(
          { model: -1, not: { elem: 'H' } },
          {
            stick: { radius: 0.19, colorscheme: overlayScheme },
            sphere: { scale: 0.21, colorscheme: overlayScheme },
          },
        );
      }

      if (activeSet && activeSet.residues.length > 0) {
        const pocketSel = {
          or: activeSet.residues.map((r) => ({ chain: r.chain, resi: r.resSeq, hetflag: false })),
        };
        viewer.addStyle?.(pocketSel, {
          stick: { radius: 0.09, colorscheme: { prop: 'elem', map: buildMol3DElemMap(MOL3D_POCKET_CARBON) } },
        });

        viewer.setHoverDuration?.(120);
        viewer.setHoverable?.(
          pocketSel,
          true,
          (atom: Mol3DAtomInfo) => {
            if (atom?.chain !== undefined && atom?.resi !== undefined) {
              setHoveredResKey(`${atom.chain}:${atom.resi}`);
            }
          },
          () => {
            setHoveredResKey(null);
          },
        );
        viewer.setClickable?.(pocketSel, true, (atom: Mol3DAtomInfo) => {
          if (atom?.chain !== undefined && atom?.resi !== undefined) {
            handleFocusResidueRef.current(atom.chain, atom.resi, `${atom.chain}:${atom.resi}`);
          }
        });

        if (showSurface) {
          try {
            const surfType = mol3d.SurfaceType?.SES ?? 4;
            viewer.addSurface?.(
              surfType,
              { opacity: 0.38, color: '#D4D2CE' },
              pocketSel,
              { hetflag: false },
            );
          } catch { /* surface unsupported on tiny inputs */ }
        }
      }

      drawCylinders(viewer, activeSet, enabledTypes, hoveredResKey ?? focusedResKey);

      viewer.setViewChangeCallback?.(() => {
        scheduleProjection();
      });

      if (savedView && viewer.setView) {
        viewer.setView(savedView);
        viewer.setSlab?.(-14, 20);
      } else if (activeLigand) {
        viewer.zoomTo({
          hetflag: true,
          resn: activeLigand.resName,
          chain: activeLigand.chain,
          resi: activeLigand.resSeq,
        });
        viewer.zoom?.(0.88);
        viewer.setSlab?.(-14, 20);
        if (isNewScene && viewer.getView) {
          try {
            const v = viewer.getView();
            if (Array.isArray(v) && v.length >= 8) initialViewRef.current = [...v];
          } catch { /* view capture unsupported */ }
        }
      } else {
        viewer.zoomTo();
        if (isNewScene && viewer.getView) {
          try {
            const v = viewer.getView();
            if (Array.isArray(v) && v.length >= 8) initialViewRef.current = [...v];
          } catch { /* view capture unsupported */ }
        }
      }
      viewer.spin(spinning ? 'y' : false, spinning ? 0.6 : 0);
      viewer.render();
      setProjectTick((t) => t + 1);
    }

    void drawScene();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structure, activeLigand, activeAnalysis, overlayResult, showSurface, colorByPLDDT]);

  // Fast cylinder update on filter, hover, or focus change (preserves camera!)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !structure) return;
    drawCylinders(viewer, activeAnalysis, enabledTypes, hoveredResKey ?? focusedResKey);
    viewer.render();
  }, [structure, activeAnalysis, enabledTypes, hoveredResKey, focusedResKey, drawCylinders]);

  // Spin toggle without resetting scene
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !structure) return;
    viewer.spin(spinning ? 'y' : false, spinning ? 0.6 : 0);
  }, [spinning, structure]);

  useEffect(() => {
    const el = viewerDivRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      try {
        viewerRef.current?.resize();
        viewerRef.current?.render();
        scheduleProjection();
      } catch { /* viewer disposed */ }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [structure, scheduleProjection]);

  useEffect(() => {
    const el = viewerDivRef.current;
    return () => {
      if (viewerRef.current) {
        try {
          viewerRef.current.setViewChangeCallback?.(null);
          viewerRef.current.clear();
        } catch { /* disposed */ }
        viewerRef.current = null;
      }
      if (el) el.replaceChildren();
    };
  }, []);

  const toggleInteractionType = useCallback((t: InteractionType) => {
    setEnabledTypes((prev) => {
      const next = new Set(prev);
      if (next.has(t)) next.delete(t);
      else next.add(t);
      return next;
    });
  }, []);

  const runOverlayForIndex = useCallback(async (targetIdx: number) => {
    if (!structure || !activeLigand) return;
    const mol = molecules[targetIdx];
    if (!mol) return;
    setFitMolIdx(targetIdx);
    setSelectedMolIdx?.(targetIdx);
    setOverlayLoading(true);
    setOverlayError(null);
    try {
      const conf = await fetchConformer(mol.smiles);
      if (!conf || !conf.is3D) {
        setOverlayError(
          isStrictOfflineMode()
            ? 'Strict offline mode blocks PubChem 3D conformer downloads. Drop a local co-fold structure instead.'
            : `Could not fetch a 3D conformer for ${mol.name}.`,
        );
        return;
      }
      const aligned = alignConformerToPocket(conf.sdf, structure, activeLigand);
      if (!aligned) {
        setOverlayError(`Could not align ${mol.name} to pocket ${activeLigand.resName}.`);
        return;
      }
      setOverlayResult({ molIdx: targetIdx, molName: mol.name, smiles: mol.smiles, result: aligned });
      setFocusedResKey(null);
      setHoveredResKey(null);
      onToast?.(`Aligned ${mol.name} (${aligned.shapeOverlapPct}% overlap)`);
    } catch (err) {
      setOverlayError(err instanceof Error ? err.message : 'Conformer alignment failed.');
    } finally {
      setOverlayLoading(false);
    }
  }, [structure, activeLigand, molecules, setSelectedMolIdx, onToast]);

  useEffect(() => {
    if (!overlayRequest) return;
    if (lastHandledNonceRef.current === overlayRequest.nonce) return;

    const targetIdx = molecules.findIndex((m) => m.smiles === overlayRequest.smiles);
    if (targetIdx < 0) return;

    setPanelTab('fit');
    setFitMolIdx(targetIdx);
    setSelectedMolIdx?.(targetIdx);

    if (strictOffline) {
      lastHandledNonceRef.current = overlayRequest.nonce;
      setOverlayError('Strict offline mode blocks PubChem 3D conformer downloads. Drop a local co-fold structure instead.');
      onConsumeOverlayRequest?.();
      return;
    }

    if (!structure || !activeLigand) return;

    lastHandledNonceRef.current = overlayRequest.nonce;
    void runOverlayForIndex(targetIdx);
    onConsumeOverlayRequest?.();
  }, [
    overlayRequest,
    molecules,
    structure,
    activeLigand,
    strictOffline,
    runOverlayForIndex,
    onConsumeOverlayRequest,
    setSelectedMolIdx,
  ]);

  const handleApplyOverlayToPareto = useCallback(() => {
    if (!overlayResult || !onMergeCustomProps) return;
    const { pocketAnalysis, shapeOverlapPct } = overlayResult.result;
    const totalContacts =
      pocketAnalysis.counts.hbond +
      pocketAnalysis.counts.salt_bridge +
      pocketAnalysis.counts.water_bridge +
      pocketAnalysis.counts.halogen +
      pocketAnalysis.counts.pi_stack +
      pocketAnalysis.counts.cation_pi +
      pocketAnalysis.counts.hydrophobic;
    const updates = new Map<string, Record<string, number>>();
    updates.set(overlayResult.smiles, {
      Pocket_HBonds: pocketAnalysis.counts.hbond,
      Pocket_Contacts: totalContacts,
      Pocket_Clashes: pocketAnalysis.counts.clash,
      Pocket_Overlap: shapeOverlapPct,
    });
    onMergeCustomProps(updates, [
      { key: 'Pocket_HBonds', direction: 'max' },
      { key: 'Pocket_Contacts', direction: 'max' },
      { key: 'Pocket_Clashes', direction: 'min' },
      { key: 'Pocket_Overlap', direction: 'max' },
    ]);
    onToast?.(`Added pocket metrics for ${overlayResult.molName} to Pareto`);
  }, [overlayResult, onMergeCustomProps, onToast]);

  const handleExportCofold = useCallback((format: 'boltz-yaml' | 'af3-json' | 'boltz-api') => {
    if (!activeChainObj) {
      onToast?.('Load a protein structure with a sequence first');
      return;
    }
    const targetMols = exportScope === 'front1' && front1Molecules.length > 0
      ? front1Molecules
      : molecules[fitMolIdx] ? [molecules[fitMolIdx]] : [];
    if (targetMols.length === 0) {
      onToast?.('Select a molecule to export');
      return;
    }

    const pocketResidues = activeAnalysis?.residues.map((r) => r.resSeq) ?? [];
    if (format === 'boltz-yaml') {
      targetMols.forEach((m, idx) => {
        const yaml = exportBoltz2Yaml({
          name: `${metadata?.id ?? 'target'}_${safeFileSlug(m.name)}`,
          proteinSequence: activeChainObj.sequence,
          ligandSmiles: m.smiles,
          chainId: activeChainObj.chain,
        });
        const prefix = targetMols.length > 1 ? `${String(idx + 1).padStart(2, '0')}_` : '';
        downloadTextFile(`${prefix}${safeFileSlug(m.name)}_boltz2.yaml`, yaml, 'text/yaml;charset=utf-8');
      });
      onToast?.(`Exported ${targetMols.length} Boltz-2 YAML input${targetMols.length === 1 ? '' : 's'}`);
      return;
    }
    if (format === 'af3-json') {
      const contents = targetMols.length === 1
        ? exportAf3Json({
          name: `${metadata?.id ?? 'target'}_${safeFileSlug(targetMols[0].name)}`,
          proteinSequence: activeChainObj.sequence,
          ligandSmiles: targetMols[0].smiles,
          chainId: activeChainObj.chain,
        })
        : `${JSON.stringify(targetMols.map((m) => JSON.parse(exportAf3Json({
          name: `${metadata?.id ?? 'target'}_${safeFileSlug(m.name)}`,
          proteinSequence: activeChainObj.sequence,
          ligandSmiles: m.smiles,
          chainId: activeChainObj.chain,
        }))), null, 2)}\n`;
      const fname = targetMols.length === 1
        ? `${safeFileSlug(targetMols[0].name)}_af3.json`
        : `${safeFileSlug(metadata?.id ?? 'target')}_front1_af3_batch.json`;
      downloadTextFile(fname, contents, 'application/json;charset=utf-8');
      onToast?.(`Exported AlphaFold 3 JSON (${targetMols.length} job${targetMols.length === 1 ? '' : 's'})`);
      return;
    }
    const contents = targetMols.length === 1
      ? exportBoltzApiJson({
        name: `${metadata?.id ?? 'target'}_${safeFileSlug(targetMols[0].name)}`,
        proteinSequence: activeChainObj.sequence,
        ligandSmiles: targetMols[0].smiles,
        chainId: activeChainObj.chain,
        pocketResidues,
      })
      : `${JSON.stringify(targetMols.map((m) => JSON.parse(exportBoltzApiJson({
        name: `${metadata?.id ?? 'target'}_${safeFileSlug(m.name)}`,
        proteinSequence: activeChainObj.sequence,
        ligandSmiles: m.smiles,
        chainId: activeChainObj.chain,
        pocketResidues,
      }))), null, 2)}\n`;
    const fname = targetMols.length === 1
      ? `${safeFileSlug(targetMols[0].name)}_boltz_api.json`
      : `${safeFileSlug(metadata?.id ?? 'target')}_front1_boltz_api_batch.json`;
    downloadTextFile(fname, contents, 'application/json;charset=utf-8');
    onToast?.(`Exported Boltz API JSON (${targetMols.length} job${targetMols.length === 1 ? '' : 's'})`);
  }, [activeChainObj, exportScope, front1Molecules, molecules, fitMolIdx, activeAnalysis, metadata, onToast]);

  const handleApplyImportsToPareto = useCallback(() => {
    if (!onMergeCustomProps || pendingImports.length === 0) return;
    const updates = new Map<string, Record<string, number>>();
    for (const row of pendingImports) {
      const mol = molecules[row.targetMolIdx];
      if (!mol) continue;
      const existing = updates.get(mol.smiles) ?? {};
      updates.set(mol.smiles, { ...existing, ...row.parsed.metrics });
    }
    if (updates.size === 0) return;
    onMergeCustomProps(updates, [
      { key: 'ipTM', direction: 'max' },
      { key: 'pTM', direction: 'max' },
      { key: 'pLDDT', direction: 'max' },
      { key: 'Boltz_pIC50', direction: 'max' },
      { key: 'Boltz_Prob', direction: 'max' },
      { key: 'Boltz_Opt', direction: 'max' },
    ]);
    setPendingImports([]);
    onToast?.(`Applied co-fold metrics to ${updates.size} molecule${updates.size === 1 ? '' : 's'}`);
  }, [onMergeCustomProps, pendingImports, molecules, onToast]);

  const copyVinaBox = useCallback(() => {
    if (!activeAnalysis) return;
    const [cx, cy, cz] = activeAnalysis.centroid.map((v) => v.toFixed(2));
    const [sx, sy, sz] = activeAnalysis.boxSize.map((v) => v.toFixed(1));
    const text = `--center_x ${cx} --center_y ${cy} --center_z ${cz} --size_x ${sx} --size_y ${sy} --size_z ${sz}`;
    void navigator.clipboard?.writeText(text);
    setCopiedBox(true);
    setTimeout(() => setCopiedBox(false), 1500);
    onToast?.('Copied Vina box coordinates');
  }, [activeAnalysis, onToast]);

  const copyFasta = useCallback(() => {
    if (!activeChainObj) return;
    const header = `>${metadata?.id ?? 'target'}_${activeChainObj.chain}`;
    void navigator.clipboard?.writeText(`${header}\n${activeChainObj.sequence}`);
    setCopiedSeq(true);
    setTimeout(() => setCopiedSeq(false), 1500);
    onToast?.('Copied FASTA sequence');
  }, [activeChainObj, metadata, onToast]);

  const refLigandHeavy = activeLigand?.heavyAtomCount ?? 0;
  const selectedMolName = molecules[fitMolIdx]?.name.replace(/_/g, ' ') ?? 'selected';
  const mapSubLabel = overlayResult
    ? `Overlay · ${overlayResult.result.shapeOverlapPct}%`
    : refLigandHeavy > 0
      ? `Ref · ${refLigandHeavy} HA`
      : 'Ref';
  const cofoldJobSummary = exportScope === 'front1' && front1Molecules.length > 0
    ? `${front1Molecules.length} job${front1Molecules.length === 1 ? '' : 's'} · Front 1 + ${metadata?.id ?? 'target'} Chain ${activeChainObj?.chain ?? 'A'}`
    : `1 job · ${selectedMolName} + ${metadata?.id ?? 'target'} Chain ${activeChainObj?.chain ?? 'A'}`;
  const isFiltered = enabledTypes.size < INTERACTION_ORDER.length;

  return (
    <div
      className={`space-y-3 relative ${dragging ? 'ring-1 ring-accent rounded-lg' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files?.length) void handleFiles(e.dataTransfer.files);
      }}
    >
      {/* Top control bar */}
      <div className="flex flex-wrap items-center gap-1.5 justify-between">
        <div className="flex items-center gap-1.5 min-w-0 max-w-full flex-wrap sm:flex-nowrap">
          <form
            className="flex items-center gap-1 shrink-0"
            onSubmit={(e) => {
              e.preventDefault();
              void loadPresetOrId(queryId);
            }}
          >
            <div className="relative">
              <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text2)] pointer-events-none" />
              <input
                type="text"
                value={queryId}
                onChange={(e) => setQueryId(e.target.value)}
                placeholder="PDB (1M17) or UniProt"
                aria-label="PDB or UniProt ID"
                className="h-8 w-[136px] xl:w-[152px] pl-7 pr-2 rounded-lg bg-[var(--surface)] border border-[var(--border-10)] text-[11.5px] font-mono text-[var(--text)] placeholder:text-text2/60 focus:outline-none focus:border-[var(--accent)]"
              />
            </div>
            <button
              type="submit"
              disabled={loading || strictOffline}
              className={`h-8 px-3 rounded-lg text-[11.5px] font-medium disabled:opacity-40 transition-colors whitespace-nowrap border ${
                isDirtyQuery
                  ? 'bg-[var(--accent)] border-transparent text-white hover:opacity-90'
                  : 'bg-[var(--surface2)] border-[var(--border-10)] text-[var(--text)] hover:text-[var(--text-heading)] hover:border-[var(--border-20)]'
              }`}
            >
              {loading ? 'Loading…' : 'Load'}
            </button>
          </form>

          <div
            className="flex items-center p-0.5 rounded-lg bg-[var(--surface)] border border-[var(--border-10)] overflow-x-auto scrollbar-none max-w-full"
            role="group"
            aria-label="Target presets"
          >
            {PRESETS.map((p) => {
              const active = metadata?.id?.toUpperCase().includes(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={loading || strictOffline}
                  title={p.note}
                  onClick={() => void loadPresetOrId(p.id, p.kind)}
                  className={`h-7 px-2.5 rounded-md text-[11px] font-medium transition-all duration-150 whitespace-nowrap disabled:opacity-40 ${
                    active
                      ? ACTIVE_RAIL_CLASS
                      : 'text-[var(--text2)] hover:text-[var(--text-heading)]'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {structure && structure.ligands.length > 1 && (
            <select
              value={activeLigand?.id ?? ''}
              onChange={(e) => {
                setSelectedLigandId(e.target.value);
                setOverlayResult(null);
                setFocusedResKey(null);
                setHoveredResKey(null);
              }}
              aria-label="Bound ligand"
              className="h-8 px-2 rounded-lg bg-[var(--surface)] border border-[var(--border-10)] text-[11px] font-mono text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
            >
              {structure.ligands.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.resName} ({l.chain}:{l.resSeq} · {l.heavyAtomCount} HA)
                </option>
              ))}
            </select>
          )}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdb,.cif,.mmcif,.ent,.json"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Upload local .pdb, .cif, .mmcif, or co-fold .json files"
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[var(--surface)] border border-[var(--border-10)] text-[11.5px] font-medium text-[var(--text2)] hover:text-[var(--text-heading)] hover:border-[var(--border-20)] transition-colors whitespace-nowrap"
          >
            <Upload size={12} />
            Upload
          </button>
        </div>
      </div>

      {/* Strict offline banner */}
      {strictOffline && !structure && (
        <div className="px-3.5 py-2.5 rounded-lg bg-[var(--status-warn-bg)] border border-status-warn/35 text-[12px] text-[var(--status-warn)] flex items-center gap-2">
          <AlertTriangle size={14} className="shrink-0" />
          <span>Strict offline mode blocks RCSB PDB and AlphaFold DB fetches. Drop a local .pdb, .cif, or co-fold .json file to inspect locally.</span>
        </div>
      )}

      {error && (
        <div className="px-3.5 py-2.5 rounded-lg bg-[var(--status-fail-bg)] border border-status-fail/35 text-[12px] text-[var(--status-fail)]">
          {error}
        </div>
      )}

      {/* Main 2-column workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.45fr)_minmax(340px,1fr)] gap-3 items-stretch">
        {/* Left: 3D Pocket Stage */}
        <section className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg overflow-hidden flex flex-col min-w-0">
          <div className="h-[44px] px-3 border-b border-[var(--border-5)] flex items-center justify-between gap-2 flex-nowrap shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Box size={14} className="text-[var(--accent-fg)] shrink-0" />
              {metadata ? (
                <div className="flex items-center gap-2 min-w-0">
                  <span className="px-1.5 py-0.5 rounded bg-[var(--surface2)] border border-[var(--border-10)] font-mono text-[10.5px] font-medium text-[var(--text-heading)] shrink-0">
                    {metadata.id}
                  </span>
                  {metadata.resolution != null && (
                    <span className="font-mono text-[10.5px] text-[var(--text2)] shrink-0 tabular-nums">
                      {metadata.resolution} Å
                    </span>
                  )}
                  {structure?.isConfidenceBFactor && structure.meanPLDDT != null && (
                    <span className="font-mono text-[10.5px] text-[var(--status-pass)] shrink-0 tabular-nums">
                      pLDDT {structure.meanPLDDT}
                    </span>
                  )}
                  <span className="text-[11.5px] text-[var(--text2)] truncate min-w-0" title={metadata.title}>
                    {metadata.title}
                  </span>
                </div>
              ) : (
                <span className="text-[12px] font-medium text-[var(--text2)]">3D Binding Pocket</span>
              )}
            </div>
          </div>

          <div className="relative h-[340px] sm:h-[400px] xl:h-[min(480px,calc(100vh-248px))] flex-1 min-h-[320px] bg-[var(--bg-deep)] overflow-hidden">
            <div ref={viewerDivRef} className="w-full h-full" />

            {/* Crisp Retina HTML/SVG 3D Labels */}
            {structure && activeAnalysis && (
              <ProjectedLabelsOverlay
                viewerRef={viewerRef}
                viewerDivRef={viewerDivRef}
                candidates={labelCandidates}
                ligandCentroid={activeAnalysis.centroid}
                showLabels={showLabels}
                hoveredResKey={hoveredResKey}
                focusedResKey={focusedResKey}
                projectTick={projectTick}
                onRegisterProjector={registerProjector}
                onHoverResidue={setHoveredResKey}
                onFocusResidue={handleFocusResidue}
              />
            )}

            {/* Floating glassmorphic viewer controls */}
            {structure && (
              <div className="absolute top-2.5 right-2.5 z-10 inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-surface/90 backdrop-blur-md border border-[var(--border-10)] surface-popover">
                <button
                  type="button"
                  onClick={() => setShowSurface((v) => !v)}
                  className={`inline-flex items-center gap-1 h-6 px-2 rounded-md text-[10.5px] font-medium transition-all ${
                    showSurface
                      ? ACTIVE_RAIL_CLASS
                      : 'text-[var(--text2)] hover:text-[var(--text-heading)]'
                  }`}
                  title="Toggle pocket solvent-excluded surface"
                >
                  <Layers size={11} />
                  Surface
                </button>
                <button
                  type="button"
                  onClick={() => setShowLabels((v) => !v)}
                  className={`inline-flex items-center gap-1 h-6 px-2 rounded-md text-[10.5px] font-medium transition-all ${
                    showLabels
                      ? ACTIVE_RAIL_CLASS
                      : 'text-[var(--text2)] hover:text-[var(--text-heading)]'
                  }`}
                  title="Toggle residue labels"
                >
                  <Tag size={11} />
                  Labels
                </button>
                {structure.isConfidenceBFactor && (
                  <button
                    type="button"
                    onClick={() => setColorByPLDDT((v) => !v)}
                    className={`inline-flex items-center gap-1 h-6 px-2 rounded-md text-[10.5px] font-medium transition-all ${
                      colorByPLDDT
                        ? ACTIVE_RAIL_CLASS
                        : 'text-[var(--text2)] hover:text-[var(--text-heading)]'
                    }`}
                    title="Color backbone by pLDDT confidence"
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${colorByPLDDT ? 'bg-[var(--status-pass)]' : 'bg-[var(--text2)]'}`} />
                    pLDDT
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSpinning((v) => !v)}
                  className={`inline-flex items-center justify-center w-6 h-6 rounded-md transition-all ${
                    spinning
                      ? ACTIVE_RAIL_CLASS
                      : 'text-[var(--text2)] hover:text-[var(--text-heading)]'
                  }`}
                  title={spinning ? 'Pause rotation' : 'Rotate slowly'}
                  aria-label={spinning ? 'Pause rotation' : 'Rotate slowly'}
                >
                  {spinning ? <Pause size={11} /> : <Play size={11} />}
                </button>
                <button
                  type="button"
                  onClick={handleResetCamera}
                  className="inline-flex items-center justify-center w-6 h-6 rounded-md text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface2)] transition-colors"
                  title="Reset camera to pocket"
                  aria-label="Reset camera to pocket"
                >
                  <RotateCcw size={11} />
                </button>
              </div>
            )}

            {loading && (
              <div className="absolute inset-0 z-20 bg-[var(--bg-deep)] flex flex-col items-center justify-center gap-2 text-[12px] text-[var(--text2)]">
                <div className="w-5 h-5 border-2 border-accent/30 border-t-[var(--accent)] rounded-full animate-spin" />
                <span>Loading structure {queryId}…</span>
              </div>
            )}

            {!structure && !loading && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center gap-3">
                <FlaskConical size={26} className="text-[var(--accent-fg)] opacity-75" />
                <div className="space-y-1 max-w-sm">
                  <div className="text-[14px] font-medium text-[var(--text-heading)]">Inspect a protein binding pocket in 3D</div>
                  <p className="text-[12px] text-[var(--text2)] leading-relaxed">
                    {strictOffline
                      ? 'Drop a local .pdb or .cif complex here. Zero structures leave your browser.'
                      : 'Enter a PDB ID or UniProt accession above, pick a preset, or drop a local .pdb / .cif file.'}
                  </p>
                </div>
                {!strictOffline && (
                  <div className="flex flex-wrap justify-center gap-1.5 pt-1">
                    {PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => void loadPresetOrId(p.id, p.kind)}
                        className="h-7 px-2.5 rounded-md bg-[var(--surface)] border border-[var(--border-10)] text-[11px] font-medium text-[var(--text)] hover:border-[var(--accent)] transition-colors"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {overlayResult && (
              <div className="absolute top-2.5 left-2.5 z-10 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-surface/85 backdrop-blur-md border border-[var(--border-10)] surface-popover text-[10.5px] font-mono text-[var(--text-heading)] pointer-events-auto max-w-[60%]">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--yellow)] shrink-0" />
                <span className="truncate">
                  Overlay: {overlayResult.molName.replace(/_/g, ' ')} ({overlayResult.result.shapeOverlapPct}%)
                </span>
                <button
                  type="button"
                  onClick={() => setOverlayResult(null)}
                  className="text-[var(--text2)] hover:text-[var(--text-heading)] transition-colors shrink-0 ml-0.5"
                  title="Clear overlay"
                  aria-label="Clear overlay"
                >
                  <X size={11} />
                </button>
              </div>
            )}
          </div>

          <div className="h-9 px-3 border-t border-[var(--border-5)] flex items-center justify-between gap-2 text-[10.5px] text-[var(--text2)] shrink-0 overflow-hidden">
            <div className="flex items-center gap-x-3 overflow-x-auto scrollbar-none min-w-0">
              {presentLegendTypes.length > 0 ? (
                presentLegendTypes.map((t) => (
                  <span key={t} className="inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: INTERACTION_STYLE[t].color }} />
                    {INTERACTION_STYLE[t].label}
                  </span>
                ))
              ) : (
                <span className="text-[var(--text2)]">No active pocket contacts</span>
              )}
            </div>
            {activeAnalysis && (
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono tabular-nums whitespace-nowrap">{activeAnalysis.residues.length} res</span>
                <button
                  type="button"
                  onClick={copyVinaBox}
                  className="inline-flex items-center gap-1 h-6 px-2 rounded-md bg-[var(--surface2)] border border-[var(--border-5)] hover:border-[var(--border-20)] font-mono text-[10px] text-[var(--text)] transition-colors whitespace-nowrap"
                  title="Copy AutoDock Vina center and box size flags"
                >
                  {copiedBox ? <Check size={10} className="text-[var(--status-pass)]" /> : <Copy size={10} />}
                  Box {activeAnalysis.boxSize.map((v) => Math.round(v)).join('×')} Å
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Right: Pocket Intelligence Panel */}
        <section className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg overflow-hidden flex flex-col min-w-0">
          <div className="h-[44px] px-3 border-b border-[var(--border-5)] flex items-center justify-between gap-2 flex-nowrap shrink-0">
            <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg)] border border-[var(--border-10)]">
              {([
                ['contacts', 'Contacts'],
                ['fit', 'Series Fit'],
                ['cofold', 'Co-Fold'],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPanelTab(id)}
                  className={`h-7 px-2.5 rounded-md text-[11.5px] font-medium transition-all duration-150 whitespace-nowrap ${
                    panelTab === id
                      ? ACTIVE_RAIL_CLASS
                      : 'text-[var(--text2)] hover:text-[var(--text)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {(activeLigand || overlayResult) && (
              <span
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[var(--bg)] border border-[var(--border-5)] text-[10px] font-mono shrink-0 max-w-[160px]"
                title={
                  overlayResult
                    ? `Aligned overlay ${overlayResult.molName}`
                    : `Bound ligand ${activeLigand?.resName} (chain ${activeLigand?.chain}:${activeLigand?.resSeq})`
                }
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    overlayResult ? 'bg-[var(--yellow)]' : 'bg-[var(--accent-fg)]'
                  }`}
                />
                <span className={`truncate ${overlayResult ? 'text-[var(--yellow)]' : 'text-[var(--accent-fg)]'}`}>
                  {overlayResult
                    ? `${overlayResult.molName.replace(/_/g, ' ')} · overlay`
                    : `${activeLigand?.resName} · ref`}
                </span>
              </span>
            )}
          </div>

          <div className="p-3 space-y-2.5 flex-1 min-h-0 overflow-y-auto custom-scrollbar flex flex-col">
            {/* Tab 1: Contacts */}
            {panelTab === 'contacts' && (
              <>
                {!activeAnalysis ? (
                  <p className="text-[12px] text-[var(--text2)] py-6 text-center">
                    {structure
                      ? 'No small-molecule ligand detected in this structure. Use Co-Fold to export inputs for your series.'
                      : 'Load a protein-ligand complex to inspect binding pocket interactions.'}
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-1 shrink-0">
                      {INTERACTION_ORDER.map((t) => {
                        const count = activeAnalysis.counts[t];
                        if (count === 0 && t !== 'hbond' && t !== 'clash') return null;
                        const style = INTERACTION_STYLE[t];
                        const isEnabled = enabledTypes.has(t);
                        return (
                          <button
                            key={t}
                            type="button"
                            onClick={() => toggleInteractionType(t)}
                            title={isEnabled ? `Hide ${style.label} contacts` : `Show ${style.label} contacts`}
                            className={`inline-flex items-center gap-1 h-6 px-2 rounded-md border text-[10.5px] font-mono tabular-nums transition-all ${
                              isEnabled
                                ? 'border-[var(--border-10)] bg-[var(--surface2)] text-[var(--text-heading)]'
                                : 'border-[var(--border-5)] bg-[var(--bg)] text-[var(--text2)] opacity-45'
                            } ${count === 0 && isEnabled ? 'opacity-45' : ''}`}
                          >
                            <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: style.color }} />
                            <span className={isEnabled ? 'text-[var(--text2)]' : ''}>{style.short}</span>
                            <span className="font-medium text-[var(--text-heading)]">{count}</span>
                          </button>
                        );
                      })}
                      {isFiltered && (
                        <button
                          type="button"
                          onClick={() => setEnabledTypes(new Set(INTERACTION_ORDER))}
                          className="h-6 px-2 rounded-md text-[10px] font-mono text-[var(--accent-fg)] hover:bg-surface2/60 transition-colors"
                        >
                          All
                        </button>
                      )}
                      {focusedResKey && focusedResLabel && (
                        <button
                          type="button"
                          onClick={handleResetCamera}
                          className="ml-auto inline-flex items-center gap-1 h-6 px-2 rounded-md bg-[var(--surface2)] border border-accent-fg/45 text-[10px] font-mono text-[var(--text-heading)] hover:border-accent-fg/70 transition-colors"
                          title="Reset focus and camera"
                        >
                          Focused: {focusedResLabel}
                          <X size={10} className="text-[var(--text2)]" />
                        </button>
                      )}
                    </div>

                    <RadialPocketMap
                      ligandName={overlayResult ? overlayResult.molName.replace(/_/g, ' ') : activeLigand?.resName ?? 'Ligand'}
                      isOverlay={Boolean(overlayResult)}
                      subLabel={mapSubLabel}
                      analysis={activeAnalysis}
                      enabledTypes={enabledTypes}
                      hoveredResKey={hoveredResKey}
                      focusedResKey={focusedResKey}
                      onHoverResidue={setHoveredResKey}
                      onFocusResidue={handleFocusResidue}
                    />

                    <div className="border border-[var(--border-5)] rounded-lg overflow-hidden shrink-0">
                      <div className="max-h-[210px] overflow-y-auto custom-scrollbar">
                        <table className="w-full text-[11px] border-collapse">
                          <thead className="sticky top-0 z-[1] bg-[var(--bg)]">
                            <tr className="text-[var(--text2)] text-[10px] uppercase tracking-wider border-b border-[var(--border-5)]">
                              <th className="px-2.5 py-1.5 text-left font-medium">Residue</th>
                              <th className="px-2 py-1.5 text-left font-medium">Type</th>
                              <th className="px-2 py-1.5 text-left font-medium">Atoms</th>
                              <th className="px-2.5 py-1.5 text-right font-medium">Dist</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredInteractions.length === 0 ? (
                              <tr>
                                <td colSpan={4} className="px-3 py-4 text-center text-[var(--text2)]">
                                  No interactions match active filters.
                                </td>
                              </tr>
                            ) : (
                              filteredInteractions.slice(0, 40).map((ix) => {
                                const style = INTERACTION_STYLE[ix.type];
                                const rKey = `${ix.chain}:${ix.resSeq}`;
                                const isActive = focusedResKey === rKey || hoveredResKey === rKey;
                                return (
                                  <tr
                                    key={ix.id}
                                    title={ix.detail ? `${ix.detail} · ${ix.proteinAtom} - ${ix.ligandAtom}` : undefined}
                                    onMouseEnter={() => setHoveredResKey(rKey)}
                                    onMouseLeave={() => setHoveredResKey(null)}
                                    onClick={() => handleFocusResidue(ix.chain, ix.resSeq, rKey)}
                                    className={`cursor-pointer border-b border-[var(--border-5)] last:border-b-0 transition-colors ${
                                      isActive ? 'bg-surface2/80' : 'hover:bg-surface2/40'
                                    }`}
                                  >
                                    <td className="px-2.5 py-1.5 font-mono text-[var(--text-heading)] whitespace-nowrap">
                                      <div>{ix.residueLabel}</div>
                                      {ix.detail && (
                                        <div className="text-[9px] text-[var(--text2)] leading-tight font-sans">{ix.detail}</div>
                                      )}
                                    </td>
                                    <td className="px-2 py-1.5 whitespace-nowrap">
                                      <span className="inline-flex items-center gap-1" style={{ color: style.color }}>
                                        <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: style.color }} />
                                        {style.short}
                                      </span>
                                    </td>
                                    <td className="px-2 py-1.5 font-mono text-[var(--text2)] whitespace-nowrap">
                                      {ix.proteinAtom}–{ix.ligandAtom}
                                    </td>
                                    <td className="px-2.5 py-1.5 font-mono text-right text-[var(--text)] tabular-nums whitespace-nowrap">
                                      {ix.distance.toFixed(2)} Å
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                )}
              </>
            )}

            {/* Tab 2: Series Fit */}
            {panelTab === 'fit' && (
              <>
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    <select
                      value={fitMolIdx}
                      aria-label="Molecule to overlay"
                      onChange={(e) => {
                        const idx = parseInt(e.target.value, 10);
                        setFitMolIdx(idx);
                        setSelectedMolIdx?.(idx);
                      }}
                      className="flex-1 min-w-0 h-7 px-2 rounded-md bg-[var(--bg)] border border-[var(--border-10)] text-[11.5px] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                    >
                      {molecules.map((m, idx) => (
                        <option key={`${m.smiles}-${idx}`} value={idx}>
                          {m.name.replace(/_/g, ' ')} {m.paretoRank === 1 ? '(F1)' : ''}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={overlayLoading || !activeLigand || molecules.length === 0}
                      onClick={() => void runOverlayForIndex(fitMolIdx)}
                      className="inline-flex items-center justify-center gap-1 h-7 px-2.5 rounded-md bg-[var(--accent)] text-white text-[11px] font-medium hover:opacity-90 disabled:opacity-40 transition-opacity whitespace-nowrap shrink-0"
                    >
                      <Sparkles size={11} />
                      {overlayLoading ? 'Aligning…' : 'Overlay'}
                    </button>
                    {overlayResult && (
                      <button
                        type="button"
                        onClick={() => setOverlayResult(null)}
                        title="Clear overlay"
                        aria-label="Clear overlay"
                        className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-[var(--surface2)] border border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text-heading)] transition-colors shrink-0"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>

                  {overlayError && (
                    <div className="p-2 rounded-md bg-[var(--status-fail-bg)] border border-status-fail/35 text-[11px] text-[var(--status-fail)]">
                      {overlayError}
                    </div>
                  )}

                  {overlayResult && (
                    <div className="p-2.5 rounded-lg bg-[var(--bg)] border border-[var(--border-10)] space-y-2">
                      <div className="flex items-center justify-between gap-2 text-[11.5px]">
                        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-heading)] min-w-0">
                          <span className="w-2 h-2 rounded-full bg-[var(--yellow)] shrink-0" />
                          <span className="truncate">{overlayResult.molName.replace(/_/g, ' ')}</span>
                        </span>
                        <span className="font-mono text-[var(--yellow)] tabular-nums shrink-0">
                          {overlayResult.result.shapeOverlapPct}% overlap
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5 text-center font-mono text-[10.5px]">
                        <div className="p-1.5 rounded-md bg-[var(--surface)] border border-[var(--border-5)]">
                          <div className="text-[var(--text2)] font-sans text-[10px]">H-bonds</div>
                          <div className="text-[var(--status-pass)] font-medium text-[13px] tabular-nums">
                            {overlayResult.result.pocketAnalysis.counts.hbond}
                          </div>
                        </div>
                        <div className="p-1.5 rounded-md bg-[var(--surface)] border border-[var(--border-5)]">
                          <div className="text-[var(--text2)] font-sans text-[10px]">Hydroph.</div>
                          <div className="text-[var(--text-heading)] font-medium text-[13px] tabular-nums">
                            {overlayResult.result.pocketAnalysis.counts.hydrophobic}
                          </div>
                        </div>
                        <div className="p-1.5 rounded-md bg-[var(--surface)] border border-[var(--border-5)]">
                          <div className="text-[var(--text2)] font-sans text-[10px]">Clashes</div>
                          <div className={`font-medium text-[13px] tabular-nums ${overlayResult.result.pocketAnalysis.counts.clash > 0 ? 'text-[var(--status-fail)]' : 'text-[var(--status-pass)]'}`}>
                            {overlayResult.result.pocketAnalysis.counts.clash}
                          </div>
                        </div>
                      </div>
                      {onMergeCustomProps && (
                        <button
                          type="button"
                          onClick={handleApplyOverlayToPareto}
                          className="w-full h-7 rounded-md bg-[var(--surface2)] border border-[var(--border-10)] hover:border-status-pass/40 text-[11px] font-medium text-[var(--text-heading)] transition-colors"
                        >
                          Add pocket metrics to Pareto
                        </button>
                      )}
                    </div>
                  )}

                  <p className="text-[10.5px] text-[var(--text2)] leading-snug">
                    Gold sticks show the rigid principal-axis conformer overlay against ghosted crystal reference (not flexible docking).
                  </p>
                </div>

                {/* Series size envelope vs reference ligand */}
                <div className="border border-[var(--border-5)] rounded-lg overflow-hidden">
                  <div className="px-2.5 py-1.5 bg-[var(--bg)] border-b border-[var(--border-5)] flex items-center justify-between text-[10.5px] text-[var(--text2)]">
                    <span>Series vs {activeLigand?.resName ?? 'crystal'}</span>
                    {refLigandHeavy > 0 && <span className="font-mono tabular-nums">ref · {refLigandHeavy} HA</span>}
                  </div>
                  <div className="max-h-[250px] overflow-y-auto custom-scrollbar">
                    {molecules.map((m, idx) => {
                      const deltaHa = refLigandHeavy > 0 ? m.props.HeavyAtoms - refLigandHeavy : null;
                      return (
                        <div
                          key={`${m.smiles}-${idx}`}
                          onClick={() => {
                            setFitMolIdx(idx);
                            setSelectedMolIdx?.(idx);
                          }}
                          className={`group w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] border-b border-[var(--border-5)] last:border-b-0 cursor-pointer transition-colors ${
                            idx === fitMolIdx ? 'bg-accent/15' : 'hover:bg-surface2/40'
                          }`}
                        >
                          <span className="truncate text-[var(--text)] min-w-0">
                            {m.name.replace(/_/g, ' ')}
                            {m.paretoRank === 1 && (
                              <span className="ml-1.5 text-[9.5px] font-mono text-[var(--status-pass)]">F1</span>
                            )}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="font-mono text-[10.5px] text-[var(--text2)] tabular-nums">
                              {Math.round(m.props.HeavyAtoms)} HA
                              {deltaHa !== null && (
                                <span className={`ml-1 ${Math.abs(deltaHa) > 10 ? 'text-[var(--status-warn)]' : 'text-[var(--text2)]'}`}>
                                  ({deltaHa >= 0 ? `+${deltaHa}` : deltaHa})
                                </span>
                              )}
                            </span>
                            {activeLigand && (
                              <button
                                type="button"
                                disabled={overlayLoading}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void runOverlayForIndex(idx);
                                }}
                                className="opacity-0 group-hover:opacity-100 focus:opacity-100 h-5 px-1.5 rounded bg-[var(--surface2)] border border-[var(--border-10)] text-[10px] font-medium text-[var(--text-heading)] hover:border-[var(--accent)] transition-opacity"
                              >
                                Fit
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {/* Tab 3: Co-Fold Bridge */}
            {panelTab === 'cofold' && (
              <>
                {!activeChainObj ? (
                  <p className="text-[12px] text-[var(--text2)] py-4 text-center">
                    Load a protein structure first to extract its FASTA sequence for Boltz-2 / AlphaFold 3 export.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <select
                        value={activeChainObj.chain}
                        onChange={(e) => setSelectedChain(e.target.value)}
                        aria-label="Target protein chain"
                        className="h-7 px-2 rounded-md bg-[var(--bg)] border border-[var(--border-10)] text-[11px] font-mono text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                      >
                        {structure?.chains.map((c) => (
                          <option key={c.chain} value={c.chain}>
                            Chain {c.chain} ({c.residueCount} aa)
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={copyFasta}
                        className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-[var(--surface2)] border border-[var(--border-5)] text-[10.5px] text-[var(--text)] hover:border-[var(--border-20)] transition-colors"
                      >
                        {copiedSeq ? <Check size={10} className="text-[var(--status-pass)]" /> : <Copy size={10} />}
                        Copy FASTA
                      </button>
                    </div>

                    <div className="p-2 rounded-md bg-[var(--bg)] border border-[var(--border-5)] font-mono text-[10px] text-[var(--text2)] leading-relaxed break-all max-h-[76px] overflow-y-auto custom-scrollbar">
                      {activeChainObj.sequence}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-[var(--text-heading)]">Export inputs</div>
                        <div className="text-[10px] font-mono text-[var(--text2)] truncate">{cofoldJobSummary}</div>
                      </div>
                      <div className="inline-flex p-0.5 rounded-md bg-[var(--bg)] border border-[var(--border-10)] text-[10.5px] shrink-0">
                        <button
                          type="button"
                          onClick={() => setExportScope('selected')}
                          className={`h-6 px-2 rounded transition-all ${
                            exportScope === 'selected' ? ACTIVE_RAIL_CLASS : 'text-[var(--text2)] hover:text-[var(--text)]'
                          }`}
                        >
                          Selected
                        </button>
                        <button
                          type="button"
                          onClick={() => setExportScope('front1')}
                          className={`h-6 px-2 rounded transition-all ${
                            exportScope === 'front1' ? ACTIVE_RAIL_CLASS : 'text-[var(--text2)] hover:text-[var(--text)]'
                          }`}
                        >
                          Front 1 ({front1Molecules.length})
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleExportCofold('boltz-yaml')}
                        className="flex flex-col items-center justify-center gap-0.5 py-1.5 px-2 rounded-lg bg-[var(--bg)] border border-[var(--border-10)] hover:border-[var(--accent)] transition-colors"
                      >
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-heading)]">
                          <Download size={10} />
                          Boltz-2
                        </span>
                        <span className="font-mono text-[9.5px] text-[var(--text2)]">YAML</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportCofold('af3-json')}
                        className="flex flex-col items-center justify-center gap-0.5 py-1.5 px-2 rounded-lg bg-[var(--bg)] border border-[var(--border-10)] hover:border-[var(--accent)] transition-colors"
                      >
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-heading)]">
                          <Download size={10} />
                          AF3
                        </span>
                        <span className="font-mono text-[9.5px] text-[var(--text2)]">JSON</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportCofold('boltz-api')}
                        className="flex flex-col items-center justify-center gap-0.5 py-1.5 px-2 rounded-lg bg-[var(--bg)] border border-[var(--border-10)] hover:border-[var(--accent)] transition-colors"
                      >
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-heading)]">
                          <Download size={10} />
                          Boltz API
                        </span>
                        <span className="font-mono text-[9.5px] text-[var(--text2)]">JSON</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="border-t border-[var(--border-5)] pt-3 space-y-2">
                  <div className="text-[11px] font-medium text-[var(--text-heading)]">Import co-fold results to Pareto</div>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full py-3 px-3 rounded-lg border border-dashed border-[var(--border-10)] hover:border-[var(--accent)] bg-[var(--bg)] text-[var(--text2)] hover:text-[var(--text-heading)] transition-colors flex flex-col items-center gap-1"
                  >
                    <Upload size={14} className="text-[var(--text2)]" />
                    <span className="text-[11px] font-medium text-[var(--text)]">Drop or pick AF3 / Boltz-2 outputs</span>
                    <span className="text-[10px] font-mono text-[var(--text2)]">.json confidence &amp; affinity or .cif pose</span>
                  </button>

                  {pendingImports.length > 0 && (
                    <div className="space-y-2">
                      {pendingImports.map((row) => (
                        <div key={row.id} className="p-2 rounded-lg bg-[var(--bg)] border border-[var(--border-5)] space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[10.5px]">
                            <span className="font-mono text-[var(--text-heading)] truncate">{row.filename}</span>
                            <span className="px-1.5 py-0.5 rounded bg-[var(--surface2)] text-[var(--accent-fg)] font-mono shrink-0">
                              {row.parsed.sourceEngine}
                            </span>
                          </div>
                          <div className="font-mono text-[10.5px] text-[var(--status-pass)]">{row.parsed.summary}</div>
                          <select
                            value={row.targetMolIdx}
                            onChange={(e) => {
                              const idx = parseInt(e.target.value, 10);
                              setPendingImports((prev) => prev.map((r) => (r.id === row.id ? { ...r, targetMolIdx: idx } : r)));
                            }}
                            aria-label={`Match molecule for ${row.filename}`}
                            className="w-full h-7 px-2 rounded-md bg-[var(--surface)] border border-[var(--border-10)] text-[11px] text-[var(--text)]"
                          >
                            {molecules.map((m, idx) => (
                              <option key={`${m.smiles}-${idx}`} value={idx}>{m.name.replace(/_/g, ' ')}</option>
                            ))}
                          </select>
                        </div>
                      ))}

                      <button
                        type="button"
                        onClick={handleApplyImportsToPareto}
                        className="w-full h-7 rounded-md bg-[var(--accent)] text-white text-[11px] font-medium hover:opacity-90 transition-opacity"
                      >
                        Apply metrics to Pareto objectives
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

export default React.memo(TargetView);
