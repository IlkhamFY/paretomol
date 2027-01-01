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
} from 'lucide-react';
import type { Molecule } from '../../utils/types';
import type { Mol3DNamespace, Mol3DViewerHandle } from '../../utils/rdkitTypes';
import { waitFor3Dmol } from '../../utils/cdnReady';
import { fetchConformer } from '../../utils/conformerCache';
import { isStrictOfflineMode } from '../../utils/privacy';
import {
  alignConformerToPocket,
  analyzePocket,
  exportAf3Json,
  exportBoltz2Yaml,
  exportBoltzApiJson,
  fetchAlphaFoldStructure,
  fetchPdbStructure,
  parseCofoldMetrics,
  parseStructure,
  type InteractionType,
  type OverlayResult,
  type ParsedCofoldMetrics,
  type ParsedStructure,
  type PocketAnalysis,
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
  salt_bridge: { label: 'Salt bridge', color: '#5CB8AE', short: 'Salt' },
  halogen: { label: 'Halogen', color: '#B6A9C9', short: 'Hal' },
  pi_stack: { label: 'pi-stack', color: '#C7B899', short: 'pi' },
  hydrophobic: { label: 'Hydrophobic', color: '#8B857F', short: 'Hyd' },
  clash: { label: 'Clash', color: '#E07070', short: 'Clash' },
};

const INTERACTION_ORDER: InteractionType[] = [
  'covalent',
  'hbond',
  'salt_bridge',
  'halogen',
  'pi_stack',
  'hydrophobic',
  'clash',
];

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

interface RadialPocketMapProps {
  ligandName: string;
  analysis: PocketAnalysis;
  focusedResKey: string | null;
  onFocusResidue: (chain: string, resSeq: number, key: string) => void;
}

function RadialPocketMap({ ligandName, analysis, focusedResKey, onFocusResidue }: RadialPocketMapProps) {
  const nodes = useMemo(() => {
    const map = new Map<string, {
      key: string;
      chain: string;
      resSeq: number;
      label: string;
      type: InteractionType;
      dist: number;
    }>();
    for (const ix of analysis.interactions) {
      const key = `${ix.chain}:${ix.resSeq}`;
      const existing = map.get(key);
      if (!existing || INTERACTION_ORDER.indexOf(ix.type) < INTERACTION_ORDER.indexOf(existing.type)) {
        map.set(key, {
          key,
          chain: ix.chain,
          resSeq: ix.resSeq,
          label: ix.residueLabel,
          type: ix.type,
          dist: ix.distance,
        });
      }
    }
    return Array.from(map.values())
      .sort((a, b) => INTERACTION_ORDER.indexOf(a.type) - INTERACTION_ORDER.indexOf(b.type) || a.dist - b.dist)
      .slice(0, 10);
  }, [analysis.interactions]);

  if (nodes.length === 0) {
    return (
      <div className="h-[140px] flex items-center justify-center text-[11px] text-[var(--text2)] border border-[var(--border-5)] rounded-lg bg-[var(--bg)]">
        No direct contacts detected inside cutoff.
      </div>
    );
  }

  const cx = 160;
  const cy = 104;
  const rx = 112;
  const ry = 74;

  return (
    <div className="bg-[var(--bg)] border border-[var(--border-5)] rounded-lg p-1.5">
      <svg viewBox="0 0 320 208" className="w-full h-auto block" role="img" aria-label="2D binding pocket contact diagram">
        {nodes.map((node, i) => {
          const angle = (i / nodes.length) * Math.PI * 2 - Math.PI / 2;
          const x = cx + Math.cos(angle) * rx;
          const y = cy + Math.sin(angle) * ry;
          const mx = cx + Math.cos(angle) * (rx * 0.54);
          const my = cy + Math.sin(angle) * (ry * 0.54);
          const meta = INTERACTION_STYLE[node.type];
          const isFocused = focusedResKey === node.key;
          return (
            <g key={`line-${node.key}`}>
              <line
                x1={cx}
                y1={cy}
                x2={x}
                y2={y}
                stroke={meta.color}
                strokeWidth={isFocused ? 2 : 1.25}
                strokeOpacity={isFocused ? 1 : 0.7}
                strokeDasharray={node.type === 'covalent' ? undefined : node.type === 'hydrophobic' ? '2 3' : '4 2.5'}
              />
              <rect x={mx - 17} y={my - 7} width={34} height={14} rx={4} fill="#141312" fillOpacity={0.92} />
              <text
                x={mx}
                y={my + 3}
                textAnchor="middle"
                fill={meta.color}
                fontSize={8.5}
                fontFamily="Geist Mono, monospace"
              >
                {node.dist.toFixed(1)}A
              </text>
            </g>
          );
        })}

        <rect x={cx - 38} y={cy - 15} width={76} height={30} rx={8} fill="#1E1D1B" stroke="#5CB8AE" strokeWidth={1.2} />
        <text
          x={cx}
          y={cy + 4}
          textAnchor="middle"
          fill="#E8E6E3"
          fontSize={10.5}
          fontWeight={600}
          fontFamily="Geist Mono, monospace"
        >
          {ligandName.slice(0, 8)}
        </text>

        {nodes.map((node, i) => {
          const angle = (i / nodes.length) * Math.PI * 2 - Math.PI / 2;
          const x = cx + Math.cos(angle) * rx;
          const y = cy + Math.sin(angle) * ry;
          const meta = INTERACTION_STYLE[node.type];
          const isFocused = focusedResKey === node.key;
          return (
            <g
              key={`node-${node.key}`}
              className="cursor-pointer"
              onClick={() => onFocusResidue(node.chain, node.resSeq, node.key)}
            >
              <rect
                x={x - 32}
                y={y - 12}
                width={64}
                height={24}
                rx={6}
                fill={isFocused ? '#292724' : '#181715'}
                stroke={meta.color}
                strokeWidth={isFocused ? 1.8 : 1}
              />
              <text
                x={x}
                y={y + 3.5}
                textAnchor="middle"
                fill="#E8E6E3"
                fontSize={9.2}
                fontFamily="Geist Mono, monospace"
              >
                {node.label}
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

function TargetView({ molecules, selectedMolIdx, setSelectedMolIdx, onMergeCustomProps, onToast }: TargetViewProps) {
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
  const [copiedBox, setCopiedBox] = useState(false);
  const [copiedSeq, setCopiedSeq] = useState(false);

  const [fitMolIdx, setFitMolIdx] = useState<number>(() => selectedMolIdx ?? 0);
  const [overlayLoading, setOverlayLoading] = useState(false);
  const [overlayError, setOverlayError] = useState<string | null>(null);
  const [overlayResult, setOverlayResult] = useState<{ molIdx: number; molName: string; smiles: string; result: OverlayResult } | null>(null);

  const [selectedChain, setSelectedChain] = useState<string>('');
  const [exportScope, setExportScope] = useState<ExportScope>('selected');
  const [pendingImports, setPendingImports] = useState<PendingImportRow[]>([]);

  const viewerDivRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Mol3DViewerHandle | null>(null);
  const mol3dRef = useRef<Mol3DNamespace | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const autoLoadedRef = useRef(false);

  const strictOffline = isStrictOfflineMode();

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

  // Render 3D scene via 3Dmol.js
  useEffect(() => {
    if (!structure || !viewerDivRef.current) return;
    let cancelled = false;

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

      const bgColor = getComputedStyle(document.documentElement).getPropertyValue('--bg-deep').trim() || '#11100F';
      let viewer = viewerRef.current;
      if (!viewer) {
        viewerDivRef.current.replaceChildren();
        viewer = mol3d.createViewer(viewerDivRef.current, {
          backgroundColor: bgColor,
          backgroundAlpha: 1,
          antialias: true,
        });
        viewerRef.current = viewer;
      } else {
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
              colorscheme: { prop: 'b', gradient: 'roygb', min: 50, max: 95 },
              opacity: 0.92,
            },
          },
        );
      } else {
        viewer.setStyle(
          { hetflag: false },
          { cartoon: { color: '#6E6A64', opacity: 0.88 } },
        );
      }

      // Hide waters & buffers so pocket stays crisp
      viewer.addStyle?.({ resn: ['HOH', 'WAT', 'DOD', 'SO4', 'PO4', 'GOL', 'EDO', 'PEG', 'DMS', 'CL', 'NA', 'MG', 'ZN'] }, { hidden: true });

      const activeSet = activeAnalysis;
      if (activeLigand) {
        const ligSel = { hetflag: true, resn: activeLigand.resName, chain: activeLigand.chain, resi: activeLigand.resSeq };
        if (overlayResult) {
          viewer.setStyle(ligSel, {
            stick: { radius: 0.11, color: '#5CB8AE', opacity: 0.42 },
          });
        } else {
          viewer.setStyle(
            { ...ligSel, not: { elem: 'C' } },
            {
              stick: { radius: 0.19, colorscheme: 'Jmol' },
              sphere: { scale: 0.22, colorscheme: 'Jmol' },
            },
          );
          viewer.setStyle(
            { ...ligSel, elem: 'C' },
            {
              stick: { radius: 0.19, color: '#5CB8AE' },
              sphere: { scale: 0.22, color: '#5CB8AE' },
            },
          );
        }
      }

      if (overlayResult) {
        viewer.addModel(overlayResult.result.transformedSdf, 'sdf');
        viewer.setStyle(
          { model: -1, elem: 'H' },
          { hidden: true },
        );
        viewer.setStyle(
          { model: -1, not: { elem: ['C', 'H'] } },
          {
            stick: { radius: 0.2, colorscheme: 'Jmol' },
            sphere: { scale: 0.22, colorscheme: 'Jmol' },
          },
        );
        viewer.setStyle(
          { model: -1, elem: 'C' },
          {
            stick: { radius: 0.2, color: '#E5B96F' },
            sphere: { scale: 0.22, color: '#E5B96F' },
          },
        );
      }

      if (activeSet && activeSet.residues.length > 0) {
        const pocketSel = {
          or: activeSet.residues.map((r) => ({ chain: r.chain, resi: r.resSeq, hetflag: false })),
        };
        viewer.addStyle?.(pocketSel, {
          stick: { radius: 0.12, colorscheme: 'Jmol' },
        });
        viewer.addStyle?.(
          {
            and: [
              pocketSel,
              { elem: 'C' },
            ],
          },
          { stick: { radius: 0.12, color: '#9C9893' } },
        );

        if (showSurface) {
          try {
            const surfType = mol3d.SurfaceType?.SES ?? 4;
            viewer.addSurface?.(
              surfType,
              { opacity: 0.24, color: '#2B2926' },
              pocketSel,
              { hetflag: false },
            );
          } catch { /* surface unsupported on tiny inputs */ }
        }

        const labeled = new Set<string>();
        for (const ix of activeSet.interactions) {
          if (ix.type === 'hydrophobic') continue;
          const style = INTERACTION_STYLE[ix.type];
          viewer.addCylinder?.({
            start: { x: ix.pPos[0], y: ix.pPos[1], z: ix.pPos[2] },
            end: { x: ix.lPos[0], y: ix.lPos[1], z: ix.lPos[2] },
            radius: ix.type === 'covalent' ? 0.085 : ix.type === 'clash' ? 0.075 : 0.055,
            color: style.color,
            dashed: ix.type !== 'covalent',
            dashLength: 0.22,
            gapLength: 0.18,
            opacity: 0.92,
          });
          if (showLabels) {
            const lKey = `${ix.chain}:${ix.resSeq}`;
            if (!labeled.has(lKey)) {
              labeled.add(lKey);
              viewer.addLabel?.(
                ix.residueLabel,
                {
                  position: { x: ix.pPos[0], y: ix.pPos[1], z: ix.pPos[2] },
                  fontSize: 10,
                  font: 'Geist Mono, monospace',
                  fontColor: '#E8E6E3',
                  backgroundColor: '#141312',
                  backgroundOpacity: 0.78,
                  borderThickness: 0.6,
                  borderColor: style.color,
                  showBackground: true,
                },
              );
            }
          }
        }
      }

      if (activeLigand) {
        viewer.zoomTo({ hetflag: true, resn: activeLigand.resName, chain: activeLigand.chain, resi: activeLigand.resSeq });
        viewer.zoom?.(0.88);
      } else {
        viewer.zoomTo();
      }
      viewer.spin(spinning ? 'y' : false, spinning ? 0.6 : 0);
      viewer.render();
    }

    void drawScene();
    return () => { cancelled = true; };
  }, [structure, activeLigand, activeAnalysis, overlayResult, showSurface, showLabels, colorByPLDDT, spinning]);

  useEffect(() => {
    const el = viewerDivRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      try {
        viewerRef.current?.resize();
        viewerRef.current?.render();
      } catch { /* viewer disposed */ }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [structure]);

  useEffect(() => {
    const el = viewerDivRef.current;
    return () => {
      if (viewerRef.current) {
        try { viewerRef.current.clear(); } catch { /* disposed */ }
        viewerRef.current = null;
      }
      if (el) el.replaceChildren();
    };
  }, []);

  const handleFocusResidue = useCallback((chain: string, resSeq: number, key: string) => {
    setFocusedResKey(key);
    try {
      viewerRef.current?.zoomTo({ chain, resi: resSeq, hetflag: false }, 350);
      viewerRef.current?.zoom?.(0.75, 200);
      viewerRef.current?.render();
    } catch { /* viewer disposed */ }
  }, []);

  const handleResetCamera = useCallback(() => {
    setFocusedResKey(null);
    try {
      if (activeLigand) {
        viewerRef.current?.zoomTo({ hetflag: true, resn: activeLigand.resName, chain: activeLigand.chain, resi: activeLigand.resSeq }, 350);
        viewerRef.current?.zoom?.(0.88, 200);
      } else {
        viewerRef.current?.zoomTo(undefined, 350);
      }
      viewerRef.current?.render();
    } catch { /* viewer disposed */ }
  }, [activeLigand]);

  const handleOverlaySelected = useCallback(async () => {
    if (!structure || !activeLigand) return;
    const mol = molecules[fitMolIdx];
    if (!mol) return;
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
      setOverlayResult({ molIdx: fitMolIdx, molName: mol.name, smiles: mol.smiles, result: aligned });
      setFocusedResKey(null);
      onToast?.(`Aligned ${mol.name} (${aligned.shapeOverlapPct}% overlap)`);
    } catch (err) {
      setOverlayError(err instanceof Error ? err.message : 'Conformer alignment failed.');
    } finally {
      setOverlayLoading(false);
    }
  }, [structure, activeLigand, molecules, fitMolIdx, onToast]);

  const handleApplyOverlayToPareto = useCallback(() => {
    if (!overlayResult || !onMergeCustomProps) return;
    const { pocketAnalysis, shapeOverlapPct } = overlayResult.result;
    const totalContacts =
      pocketAnalysis.counts.hbond +
      pocketAnalysis.counts.salt_bridge +
      pocketAnalysis.counts.halogen +
      pocketAnalysis.counts.pi_stack +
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
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <form
            className="flex items-center gap-1"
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
                className="h-8 w-[160px] sm:w-[180px] pl-7 pr-2 rounded-lg bg-[var(--surface)] border border-[var(--border-10)] text-[11.5px] font-mono text-[var(--text)] placeholder:text-text2/60 focus:outline-none focus:border-[var(--accent)]"
              />
            </div>
            <button
              type="submit"
              disabled={loading || strictOffline}
              className="h-8 px-3 rounded-lg bg-[var(--accent)] text-white text-[11.5px] font-medium hover:opacity-90 disabled:opacity-40 transition-opacity whitespace-nowrap"
            >
              {loading ? 'Loading...' : 'Load'}
            </button>
          </form>

          <div className="hidden sm:flex items-center gap-1 flex-wrap">
            {PRESETS.map((p) => {
              const active = metadata?.id?.toUpperCase().includes(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={loading || strictOffline}
                  title={p.note}
                  onClick={() => void loadPresetOrId(p.id, p.kind)}
                  className={`h-8 px-2.5 rounded-lg text-[11px] font-medium border transition-colors whitespace-nowrap disabled:opacity-40 ${
                    active
                      ? 'bg-accent/20 border-accent-fg/45 text-[var(--text-heading)]'
                      : 'bg-[var(--surface)] border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text-heading)] hover:border-[var(--border-20)]'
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
              }}
              aria-label="Bound ligand"
              className="h-8 px-2 rounded-lg bg-[var(--surface)] border border-[var(--border-10)] text-[11px] font-mono text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
            >
              {structure.ligands.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.resName} ({l.chain}:{l.resSeq} · {l.heavyAtomCount} ha)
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
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.4fr)_minmax(330px,1fr)] gap-3 items-start">
        {/* Left: 3D Pocket Stage */}
        <section className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg overflow-hidden">
          <div className="px-3 py-2 border-b border-[var(--border-5)] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Box size={14} className="text-[var(--selection)] shrink-0" />
              {metadata ? (
                <div className="flex items-center gap-2 min-w-0">
                  <span className="px-1.5 py-0.5 rounded bg-[var(--surface2)] border border-[var(--border-10)] font-mono text-[10.5px] font-semibold text-[var(--text-heading)] shrink-0">
                    {metadata.id}
                  </span>
                  {metadata.resolution != null && (
                    <span className="font-mono text-[10.5px] text-[var(--text2)] shrink-0">{metadata.resolution} A</span>
                  )}
                  {structure?.isConfidenceBFactor && structure.meanPLDDT != null && (
                    <span className="font-mono text-[10.5px] text-[var(--status-pass)] shrink-0">pLDDT {structure.meanPLDDT}</span>
                  )}
                  <span className="text-[11.5px] text-[var(--text2)] truncate" title={metadata.title}>
                    {metadata.title}
                  </span>
                </div>
              ) : (
                <span className="text-[12px] font-medium text-[var(--text2)]">3D Binding Pocket</span>
              )}
            </div>

            {structure && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowSurface((v) => !v)}
                  className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium border transition-colors ${
                    showSurface
                      ? 'bg-accent/20 border-accent-fg/45 text-[var(--text-heading)]'
                      : 'border-[var(--border-5)] text-[var(--text2)] hover:text-[var(--text-heading)]'
                  }`}
                  title="Toggle pocket solvent-excluded surface"
                >
                  <Layers size={11} />
                  Surface
                </button>
                <button
                  type="button"
                  onClick={() => setShowLabels((v) => !v)}
                  className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium border transition-colors ${
                    showLabels
                      ? 'bg-accent/20 border-accent-fg/45 text-[var(--text-heading)]'
                      : 'border-[var(--border-5)] text-[var(--text2)] hover:text-[var(--text-heading)]'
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
                    className={`inline-flex items-center h-7 px-2 rounded-md text-[11px] font-medium border transition-colors ${
                      colorByPLDDT
                        ? 'bg-[var(--status-pass-bg)] border-status-pass/35 text-[var(--status-pass)]'
                        : 'border-[var(--border-5)] text-[var(--text2)] hover:text-[var(--text-heading)]'
                    }`}
                  >
                    pLDDT
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSpinning((v) => !v)}
                  className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-[var(--border-5)] text-[var(--text2)] hover:text-[var(--text-heading)] transition-colors"
                  title={spinning ? 'Pause rotation' : 'Rotate slowly'}
                  aria-label={spinning ? 'Pause rotation' : 'Rotate slowly'}
                >
                  {spinning ? <Pause size={11} /> : <Play size={11} />}
                </button>
                <button
                  type="button"
                  onClick={handleResetCamera}
                  className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-[var(--border-5)] text-[var(--text2)] hover:text-[var(--text-heading)] transition-colors"
                  title="Reset camera to pocket"
                  aria-label="Reset camera to pocket"
                >
                  <RotateCcw size={11} />
                </button>
              </div>
            )}
          </div>

          <div className="relative h-[400px] lg:h-[460px] bg-[var(--bg-deep)]">
            <div ref={viewerDivRef} className="w-full h-full" />
            {loading && (
              <div className="absolute inset-0 bg-[var(--bg-deep)] flex flex-col items-center justify-center gap-2 text-[12px] text-[var(--text2)]">
                <div className="w-5 h-5 border-2 border-accent/30 border-t-[var(--accent)] rounded-full animate-spin" />
                <span>Loading structure {queryId}...</span>
              </div>
            )}
            {!structure && !loading && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center gap-3">
                <FlaskConical size={26} className="text-[var(--selection)] opacity-75" />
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
              <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-md bg-[var(--surface)] border border-yellow/40 text-[10.5px] font-mono text-[var(--yellow)] pointer-events-none">
                Overlay: {overlayResult.molName} ({overlayResult.result.shapeOverlapPct}% overlap)
              </div>
            )}
          </div>

          <div className="px-3 py-2 border-t border-[var(--border-5)] flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[var(--text2)]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {(['hbond', 'covalent', 'salt_bridge', 'pi_stack', 'clash'] as const).map((t) => (
                <span key={t} className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: INTERACTION_STYLE[t].color }} />
                  {INTERACTION_STYLE[t].label}
                </span>
              ))}
            </div>
            {activeAnalysis && (
              <div className="flex items-center gap-2">
                <span className="font-mono">{activeAnalysis.residues.length} pocket res</span>
                <button
                  type="button"
                  onClick={copyVinaBox}
                  className="inline-flex items-center gap-1 h-6 px-2 rounded bg-[var(--surface2)] border border-[var(--border-5)] hover:border-[var(--border-20)] font-mono text-[10px] text-[var(--text)] transition-colors"
                  title="Copy AutoDock Vina center and box size flags"
                >
                  {copiedBox ? <Check size={10} className="text-[var(--status-pass)]" /> : <Copy size={10} />}
                  Box {activeAnalysis.boxSize.map((v) => Math.round(v)).join('x')} A
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Right: Pocket Intelligence Panel */}
        <section className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg overflow-hidden flex flex-col">
          <div className="px-3 py-2 border-b border-[var(--border-5)] flex items-center justify-between gap-2">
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
                  className={`h-7 px-2.5 rounded-md text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                    panelTab === id
                      ? 'bg-[var(--surface2)] text-[var(--text-heading)]'
                      : 'text-[var(--text2)] hover:text-[var(--text)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {activeLigand && (
              <span
                className="px-1.5 py-0.5 rounded bg-[var(--bg)] border border-[var(--border-5)] text-[10.5px] font-mono text-[var(--selection)] shrink-0"
                title={`Bound ligand ${activeLigand.resName} (chain ${activeLigand.chain}:${activeLigand.resSeq})`}
              >
                {activeLigand.resName}
              </span>
            )}
          </div>

          <div className="p-3 space-y-3 max-h-[540px] overflow-y-auto custom-scrollbar">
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
                    <div className="flex flex-wrap gap-1.5">
                      {INTERACTION_ORDER.map((t) => {
                        const count = activeAnalysis.counts[t];
                        if (count === 0 && t !== 'hbond' && t !== 'clash') return null;
                        const style = INTERACTION_STYLE[t];
                        return (
                          <span
                            key={t}
                            className="inline-flex items-center gap-1.5 h-6 px-2 rounded-md border border-[var(--border-5)] bg-[var(--bg)] text-[10.5px] font-mono"
                          >
                            <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: style.color }} />
                            <span className="text-[var(--text2)]">{style.short}</span>
                            <span className="font-semibold text-[var(--text-heading)]">{count}</span>
                          </span>
                        );
                      })}
                    </div>

                    <RadialPocketMap
                      ligandName={overlayResult ? overlayResult.molName : activeLigand?.resName ?? 'Ligand'}
                      analysis={activeAnalysis}
                      focusedResKey={focusedResKey}
                      onFocusResidue={handleFocusResidue}
                    />

                    <div className="border border-[var(--border-5)] rounded-lg overflow-hidden">
                      <table className="w-full text-[11px] border-collapse">
                        <thead>
                          <tr className="bg-[var(--bg)] text-[var(--text2)] text-[10px] uppercase tracking-wider border-b border-[var(--border-5)]">
                            <th className="px-2.5 py-1.5 text-left font-medium">Residue</th>
                            <th className="px-2 py-1.5 text-left font-medium">Type</th>
                            <th className="px-2 py-1.5 text-left font-medium">Atoms</th>
                            <th className="px-2.5 py-1.5 text-right font-medium">Dist</th>
                          </tr>
                        </thead>
                        <tbody>
                          {activeAnalysis.residues.length === 0 || activeAnalysis.interactions.length === 0 ? (
                            <tr>
                              <td colSpan={4} className="px-3 py-4 text-center text-[var(--text2)]">
                                No interactions detected.
                              </td>
                            </tr>
                          ) : (
                            activeAnalysis.interactions.slice(0, 28).map((ix) => {
                              const style = INTERACTION_STYLE[ix.type];
                              const rKey = `${ix.chain}:${ix.resSeq}`;
                              return (
                                <tr
                                  key={ix.id}
                                  onClick={() => handleFocusResidue(ix.chain, ix.resSeq, rKey)}
                                  className={`cursor-pointer border-b border-[var(--border-5)] last:border-b-0 transition-colors ${
                                    focusedResKey === rKey ? 'bg-surface2/80' : 'hover:bg-surface2/40'
                                  }`}
                                >
                                  <td className="px-2.5 py-1.5 font-mono text-[var(--text-heading)] whitespace-nowrap">
                                    {ix.residueLabel}
                                  </td>
                                  <td className="px-2 py-1.5 whitespace-nowrap">
                                    <span className="inline-flex items-center gap-1" style={{ color: style.color }}>
                                      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: style.color }} />
                                      {style.short}
                                    </span>
                                  </td>
                                  <td className="px-2 py-1.5 font-mono text-[var(--text2)] whitespace-nowrap">
                                    {ix.proteinAtom} - {ix.ligandAtom}
                                  </td>
                                  <td className="px-2.5 py-1.5 font-mono text-right text-[var(--text)] tabular-nums">
                                    {ix.distance.toFixed(2)} A
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </>
            )}

            {/* Tab 2: Series Fit */}
            {panelTab === 'fit' && (
              <>
                <div className="space-y-2">
                  <label className="block text-[11px] text-[var(--text2)]">
                    Molecule to overlay
                    <select
                      value={fitMolIdx}
                      onChange={(e) => {
                        const idx = parseInt(e.target.value, 10);
                        setFitMolIdx(idx);
                        setSelectedMolIdx?.(idx);
                      }}
                      className="mt-1 w-full h-8 px-2.5 rounded-lg bg-[var(--bg)] border border-[var(--border-10)] text-[12px] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                    >
                      {molecules.map((m, idx) => (
                        <option key={`${m.smiles}-${idx}`} value={idx}>
                          {m.name.replace(/_/g, ' ')} {m.paretoRank === 1 ? '(F1)' : ''}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={overlayLoading || !activeLigand || molecules.length === 0}
                      onClick={() => void handleOverlaySelected()}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg bg-[var(--accent)] text-white text-[11.5px] font-medium hover:opacity-90 disabled:opacity-40 transition-opacity"
                    >
                      <Sparkles size={12} />
                      {overlayLoading ? 'Aligning...' : 'Overlay in 3D pocket'}
                    </button>
                    {overlayResult && (
                      <button
                        type="button"
                        onClick={() => setOverlayResult(null)}
                        className="h-8 px-2.5 rounded-lg bg-[var(--surface2)] border border-[var(--border-10)] text-[11px] text-[var(--text2)] hover:text-[var(--text-heading)] transition-colors"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  {overlayError && (
                    <div className="p-2 rounded bg-[var(--status-fail-bg)] border border-status-fail/35 text-[11px] text-[var(--status-fail)]">
                      {overlayError}
                    </div>
                  )}

                  {overlayResult && (
                    <div className="p-2.5 rounded-lg bg-[var(--bg)] border border-yellow/35 space-y-2">
                      <div className="flex items-center justify-between text-[11.5px]">
                        <span className="font-medium text-[var(--text-heading)] truncate">{overlayResult.molName}</span>
                        <span className="font-mono text-[var(--yellow)]">{overlayResult.result.shapeOverlapPct}% overlap</span>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5 text-center font-mono text-[10.5px]">
                        <div className="p-1.5 rounded bg-[var(--surface)] border border-[var(--border-5)]">
                          <div className="text-[var(--text2)]">H-bonds</div>
                          <div className="text-[var(--status-pass)] font-semibold text-[13px]">{overlayResult.result.pocketAnalysis.counts.hbond}</div>
                        </div>
                        <div className="p-1.5 rounded bg-[var(--surface)] border border-[var(--border-5)]">
                          <div className="text-[var(--text2)]">Hydroph.</div>
                          <div className="text-[var(--text-heading)] font-semibold text-[13px]">{overlayResult.result.pocketAnalysis.counts.hydrophobic}</div>
                        </div>
                        <div className="p-1.5 rounded bg-[var(--surface)] border border-[var(--border-5)]">
                          <div className="text-[var(--text2)]">Clashes</div>
                          <div className={`font-semibold text-[13px] ${overlayResult.result.pocketAnalysis.counts.clash > 0 ? 'text-[var(--status-fail)]' : 'text-[var(--status-pass)]'}`}>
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
                    Rigid principal-axis conformer overlay aligned to crystal reference (not flexible docking). Use Co-Fold for induced-fit scoring.
                  </p>
                </div>

                {/* Series size envelope vs reference ligand */}
                <div className="border border-[var(--border-5)] rounded-lg overflow-hidden">
                  <div className="px-2.5 py-1.5 bg-[var(--bg)] border-b border-[var(--border-5)] flex items-center justify-between text-[10.5px] text-[var(--text2)]">
                    <span>Series vs {activeLigand?.resName ?? 'crystal'}</span>
                    {refLigandHeavy > 0 && <span className="font-mono">ref: {refLigandHeavy} HA</span>}
                  </div>
                  <div className="max-h-[210px] overflow-y-auto custom-scrollbar divide-y divide-white/5">
                    {molecules.map((m, idx) => {
                      const deltaHa = refLigandHeavy > 0 ? m.props.HeavyAtoms - refLigandHeavy : null;
                      return (
                        <button
                          key={`${m.smiles}-${idx}`}
                          type="button"
                          onClick={() => {
                            setFitMolIdx(idx);
                            setSelectedMolIdx?.(idx);
                          }}
                          className={`w-full px-2.5 py-1.5 flex items-center justify-between text-[11px] text-left transition-colors ${
                            idx === fitMolIdx ? 'bg-accent/15' : 'hover:bg-surface2/40'
                          }`}
                        >
                          <span className="truncate text-[var(--text)] pr-2">
                            {m.name.replace(/_/g, ' ')}
                            {m.paretoRank === 1 && <span className="ml-1.5 text-[9.5px] font-mono text-[var(--status-pass)]">F1</span>}
                          </span>
                          <span className="font-mono text-[10.5px] text-[var(--text2)] shrink-0 tabular-nums">
                            {Math.round(m.props.HeavyAtoms)} HA
                            {deltaHa !== null && (
                              <span className={`ml-1.5 ${Math.abs(deltaHa) > 10 ? 'text-[var(--status-warn)]' : 'text-[var(--text2)]'}`}>
                                ({deltaHa >= 0 ? `+${deltaHa}` : deltaHa})
                              </span>
                            )}
                          </span>
                        </button>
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

                    <div className="p-2 rounded-md bg-[var(--bg)] border border-[var(--border-5)] font-mono text-[10px] text-[var(--text2)] break-all max-h-[60px] overflow-y-auto custom-scrollbar">
                      {activeChainObj.sequence}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] font-medium text-[var(--text-heading)]">Export inputs</span>
                      <div className="inline-flex p-0.5 rounded-md bg-[var(--bg)] border border-[var(--border-10)] text-[10.5px]">
                        <button
                          type="button"
                          onClick={() => setExportScope('selected')}
                          className={`px-2 py-0.5 rounded ${exportScope === 'selected' ? 'bg-[var(--surface2)] text-[var(--text-heading)]' : 'text-[var(--text2)]'}`}
                        >
                          Selected
                        </button>
                        <button
                          type="button"
                          onClick={() => setExportScope('front1')}
                          className={`px-2 py-0.5 rounded ${exportScope === 'front1' ? 'bg-[var(--surface2)] text-[var(--text-heading)]' : 'text-[var(--text2)]'}`}
                        >
                          Front 1 ({front1Molecules.length})
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleExportCofold('boltz-yaml')}
                        className="inline-flex items-center justify-center gap-1 h-8 px-2 rounded-lg bg-[var(--bg)] border border-[var(--border-10)] hover:border-[var(--accent)] text-[11px] font-medium text-[var(--text)] transition-colors"
                      >
                        <Download size={11} />
                        Boltz-2
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportCofold('af3-json')}
                        className="inline-flex items-center justify-center gap-1 h-8 px-2 rounded-lg bg-[var(--bg)] border border-[var(--border-10)] hover:border-[var(--accent)] text-[11px] font-medium text-[var(--text)] transition-colors"
                      >
                        <Download size={11} />
                        AF3 JSON
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportCofold('boltz-api')}
                        className="inline-flex items-center justify-center gap-1 h-8 px-2 rounded-lg bg-[var(--bg)] border border-[var(--border-10)] hover:border-[var(--accent)] text-[11px] font-medium text-[var(--text)] transition-colors"
                      >
                        <Download size={11} />
                        Boltz API
                      </button>
                    </div>
                  </div>
                )}

                <div className="border-t border-[var(--border-5)] pt-3 space-y-2">
                  <div className="text-[11px] font-medium text-[var(--text-heading)]">Import co-fold results to Pareto</div>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full py-3 px-3 rounded-lg border border-dashed border-[var(--border-10)] hover:border-[var(--accent)] bg-[var(--bg)] text-[11px] text-[var(--text2)] hover:text-[var(--text-heading)] transition-colors"
                  >
                    Drop or pick AF3 / Boltz-2 confidence &amp; affinity JSON (or .cif pose)
                  </button>

                  {pendingImports.length > 0 && (
                    <div className="space-y-2">
                      {pendingImports.map((row) => (
                        <div key={row.id} className="p-2 rounded-lg bg-[var(--bg)] border border-[var(--border-5)] space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[10.5px]">
                            <span className="font-mono text-[var(--text-heading)] truncate">{row.filename}</span>
                            <span className="px-1.5 py-0.5 rounded bg-[var(--surface2)] text-[var(--selection)] font-mono shrink-0">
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
                            className="w-full h-7 px-2 rounded bg-[var(--surface)] border border-[var(--border-10)] text-[11px] text-[var(--text)]"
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
                        className="w-full h-8 rounded-lg bg-[var(--accent)] text-white text-[11.5px] font-medium hover:opacity-90 transition-opacity"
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
