import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Download } from 'lucide-react';
import type { Molecule, ParetoObjective } from '../../utils/types';
import { initRDKitCache, getMolSvg } from '../../utils/chem';
import type { RDKitModule } from '../../utils/rdkitTypes';
import { mannWhitneyU, sigStars } from '../../utils/stats';
import { PRIMARY_ADMET_KEYS, ADMET_AI_PROPERTY_META, formatAdmetAIValue, getAdmetAICategoryColor } from '../../utils/admetAI';
import { sanitizeSpreadsheetCell } from '../../utils/security';
import { pruneMolblockKeepingAtoms } from '../../utils/molblock';
import {
  computeFragmentShifts,
  computeMmpAnalysis,
  detectCommonFragments,
  type FragmentDef,
  type MmpAnalysisResult,
  type MmpOutcome,
} from '../../utils/mmp';

const MMP_OUTCOME_STYLE: Record<MmpOutcome, { label: string; color: string; bg: string }> = {
  dominating: { label: 'Dominating', color: 'var(--status-pass)', bg: 'var(--status-pass-bg)' },
  tradeoff: { label: 'Trade-off', color: 'var(--text2)', bg: 'var(--surface2)' },
  equal: { label: 'Equal', color: 'var(--text2)', bg: 'var(--surface2)' },
  worsening: { label: 'Worsening', color: 'var(--status-fail)', bg: 'var(--status-fail-bg)' },
};

const SPECULAR_ACTIVE =
  'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]';

function formatDelta(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '-';
  const sign = val > 0 ? '+' : '';
  const abs = Math.abs(val);
  if (abs >= 100) return `${sign}${val.toFixed(0)}`;
  if (abs >= 10) return `${sign}${val.toFixed(1)}`;
  return `${sign}${val.toFixed(2)}`;
}

/* ═══════════════════════════════════════════════════════
   Types
   ═══════════════════════════════════════════════════════ */

interface ScaffoldInfo {
  smiles: string;
  svg: string;
  count: number;
  molIndices: number[];
  avgMW: number;
  avgLogP: number;
  avgTPSA: number;
  paretoFraction: number;
}

interface EndpointResult {
  endpoint: string;
  scaffoldMean: number;
  restMean: number;
  delta: number;
  p: number;
  stars: string;
  fracAbove: number;
  isLiability: boolean;
  category: string;
}

interface ScaffoldReport {
  scaffold: ScaffoldInfo;
  endpoints: EndpointResult[];
  liabilityCount: number;
  topLiabilities: EndpointResult[];
}

interface Props {
  molecules: Molecule[];
  selectedMolIdx?: number | null;
  setSelectedMolIdx?: (idx: number | null) => void;
  paretoObjectives?: ParetoObjective[];
  substructureFilter?: string;
  onSetSubstructureFilter?: (smarts: string) => void;
  onComparePair?: (i: number, j: number) => void;
}

type SubTab = 'structure' | 'mmp' | 'safety' | 'detail';

/* ═══════════════════════════════════════════════════════
   Constants
   ═══════════════════════════════════════════════════════ */

const SUB_TABS: { id: SubTab; label: string }[] = [
  { id: 'structure', label: 'Structure' },
  { id: 'mmp', label: 'MMP & R-Groups' },
  { id: 'safety', label: 'Safety' },
  { id: 'detail', label: 'Detail' },
];

const HEATMAP_KEYS = [
  'hERG', 'AMES', 'DILI', 'ClinTox', 'NR-AhR',
  'BBB_Martins', 'CYP3A4_Veith', 'CYP1A2_Veith',
  'Pgp_Broccatelli', 'HIA_Hou',
];

const HEATMAP_SHORT: Record<string, string> = {
  hERG: 'hERG', AMES: 'Ames', DILI: 'DILI', ClinTox: 'ClinTox',
  'NR-AhR': 'AhR', 'BBB_Martins': 'BBB', 'CYP3A4_Veith': 'CYP3A4',
  'CYP1A2_Veith': 'CYP1A2', 'Pgp_Broccatelli': 'Pgp', 'HIA_Hou': 'HIA',
};

/* ═══════════════════════════════════════════════════════
   SVG helpers
   ═══════════════════════════════════════════════════════ */

function themeSvg(svg: string): string {
  const cs = getComputedStyle(document.documentElement);
  const stroke = cs.getPropertyValue('--mol-stroke').trim() || '#E8E6E3';
  return svg
    .replace(/fill:#FFFFFF/g, 'fill:transparent')
    .replace(/fill:#ffffff/g, 'fill:transparent')
    .replace(/fill:white/gi, 'fill:transparent')
    .replace(/fill:#000000/g, `fill:${stroke}`)
    .replace(/stroke:#000000/g, `stroke:${stroke}`)
    .replace(/<rect[^>]*style=['"][^'"]*fill:\s*(white|#FFFFFF)[^'"]*['"][^>]*>/gi, (m) =>
      m.replace(/fill:\s*(white|#FFFFFF)/i, 'fill:transparent')
    )
    .replace(/fill:#0000FF/gi, 'fill:#7BA8B8')
    .replace(/fill:#FF0000/gi, 'fill:#E07070')
    .replace(/fill:#00CC00/gi, 'fill:#4ADE80')
    .replace(/fill:#33CCCC/gi, 'fill:#5CB8AE')
    .replace(/fill:#B2B200/gi, 'fill:#E5B96F');
}

function scalableSvg(svg: string): string {
  const wMatch = svg.match(/width='(\d+)px'/);
  const hMatch = svg.match(/height='(\d+)px'/);
  const w = wMatch ? wMatch[1] : '200';
  const h = hMatch ? hMatch[1] : '150';
  return svg
    .replace(/width='[^']*'/, `width='100%'`)
    .replace(/height='[^']*'/, `height='100%'`)
    .replace(/<svg /, `<svg viewBox='0 0 ${w} ${h}' `);
}

function getThemedScaffoldSvg(smiles: string, RDKit: RDKitModule): string {
  try {
    const mol = RDKit.get_mol(smiles);
    if (mol && mol.is_valid()) {
      const raw = mol.get_svg_with_highlights(
        JSON.stringify({ width: 200, height: 150, bondLineWidth: 1.5, backgroundColour: [0, 0, 0, 0] })
      );
      mol.delete();
      return scalableSvg(themeSvg(raw));
    }
  } catch { /* ignore */ }
  return '';
}

/* ═══════════════════════════════════════════════════════
   Murcko scaffold extraction
   ═══════════════════════════════════════════════════════ */

async function extractScaffolds(molecules: Molecule[]): Promise<ScaffoldInfo[]> {
  const RDKit = await initRDKitCache();
  const scaffoldMap = new Map<string, number[]>();

  for (let i = 0; i < molecules.length; i++) {
    const { smiles } = molecules[i];
    let scaffoldSmiles = '';

    try {
      const mol = RDKit.get_mol(smiles);
      if (mol && mol.is_valid()) {
        const desc = JSON.parse(mol.get_descriptors());
        const numRings = desc.NumRings || 0;

        const ringQ = RDKit.get_qmol('[R]');
        let ringAtoms = new Set<number>();
        if (ringQ) {
          try {
            const ringMatches = JSON.parse(mol.get_substruct_matches(ringQ));
            ringAtoms = new Set(ringMatches.map((m: { atoms: number[] }) => m.atoms[0]));
          } catch { /* parse failed */ }
          ringQ.delete();
        }

        if (ringAtoms.size === 0 && numRings > 0) {
          for (const pattern of ['[r]', '[R1]', '[x2]']) {
            const q = RDKit.get_qmol(pattern);
            if (q) {
              try {
                const mm = JSON.parse(mol.get_substruct_matches(q));
                q.delete();
                if (mm.length > 0) { ringAtoms = new Set(mm.map((m: { atoms: number[] }) => m.atoms[0])); break; }
              } catch { q.delete(); }
            }
          }
        }

        if (ringAtoms.size > 0) {
          const molblock = mol.get_molblock();
          const lines = molblock.split('\n');
          const countsLine = lines[3];
          const nAtoms = parseInt(countsLine.substring(0, 3).trim());
          const nBonds = parseInt(countsLine.substring(3, 6).trim());
          const bondStart = 4 + nAtoms;
          const adj: Set<number>[] = Array.from({ length: nAtoms }, () => new Set());
          for (let b = 0; b < nBonds; b++) {
            const bline = lines[bondStart + b];
            const a1 = parseInt(bline.substring(0, 3).trim()) - 1;
            const a2 = parseInt(bline.substring(3, 6).trim()) - 1;
            adj[a1].add(a2); adj[a2].add(a1);
          }

          // Iterative pruning: remove leaf non-ring atoms
          const alive = new Set<number>();
          for (let a = 0; a < nAtoms; a++) alive.add(a);
          let changed = true;
          while (changed) {
            changed = false;
            for (const a of alive) {
              if (ringAtoms.has(a)) continue;
              let deg = 0;
              for (const nb of adj[a]) { if (alive.has(nb)) deg++; }
              if (deg <= 1) { alive.delete(a); changed = true; }
            }
          }

          if (alive.size > 0 && alive.size < nAtoms) {
            const newMolblock = pruneMolblockKeepingAtoms(molblock, alive);
            if (newMolblock) {
              const scaffMol = RDKit.get_mol(newMolblock);
              if (scaffMol && scaffMol.is_valid()) { scaffoldSmiles = scaffMol.get_smiles(); scaffMol.delete(); }
            }
          } else if (alive.size === nAtoms) {
            scaffoldSmiles = mol.get_smiles();
          }
        }
        mol.delete();
      }
    } catch { /* acyclic */ }

    if (!scaffoldMap.has(scaffoldSmiles)) scaffoldMap.set(scaffoldSmiles, []);
    scaffoldMap.get(scaffoldSmiles)!.push(i);
  }

  const infos: ScaffoldInfo[] = [];
  for (const [smiles, indices] of scaffoldMap) {
    const mols = indices.map(i => molecules[i]);
    const avgMW = mols.reduce((s, m) => s + m.props.MW, 0) / mols.length;
    const avgLogP = mols.reduce((s, m) => s + m.props.LogP, 0) / mols.length;
    const avgTPSA = mols.reduce((s, m) => s + m.props.TPSA, 0) / mols.length;
    const paretoFraction = mols.filter(m => m.paretoRank === 1).length / mols.length;
    const svg = smiles.length > 0 ? getThemedScaffoldSvg(smiles, RDKit) : '';
    infos.push({ smiles, svg, count: indices.length, molIndices: indices, avgMW, avgLogP, avgTPSA, paretoFraction });
  }
  infos.sort((a, b) => b.count - a.count);
  return infos.slice(0, 30);
}

/* ═══════════════════════════════════════════════════════
   Helpers
   ═══════════════════════════════════════════════════════ */

function getVal(mol: Molecule, ep: string): number | null {
  const v = mol.customProps[ep];
  return typeof v === 'number' ? v : null;
}

function DeltaBar({ value, max, isBadDirection }: { value: number; max: number; isBadDirection?: boolean }) {
  const pct = max > 0 ? Math.min(Math.abs(value) / max, 1) * 50 : 0;
  const isPositive = value > 0;
  const bad = isBadDirection ?? isPositive;
  return (
    <div className="flex-1 h-[3px] bg-[var(--border-5)] rounded-full overflow-hidden relative">
      <div
        className="absolute top-0 h-full rounded-full transition-all"
        style={{
          width: `${pct}%`,
          left: isPositive ? '50%' : `${50 - pct}%`,
          backgroundColor: Math.abs(value) < 1e-4 ? 'var(--text2)' : bad ? 'var(--status-fail)' : 'var(--status-pass)',
          opacity: 0.7,
        }}
      />
      <div className="absolute top-0 left-1/2 w-px h-full bg-[var(--border-20)]" />
    </div>
  );
}

/* ═══════════════════════════════════════════════════════
   MolCard — reusable compound card
   ═══════════════════════════════════════════════════════ */

function MolCard({ mol, isSelected, onClick }: {
  mol: Molecule; isSelected: boolean; onClick: () => void;
}) {
  const svg = getMolSvg(mol.smiles);
  const themed = svg ? scalableSvg(themeSvg(svg)) : null;
  return (
    <div
      onClick={onClick}
      className={`flex items-center gap-2.5 p-2 rounded-md cursor-pointer border transition-colors ${
        isSelected
          ? 'bg-accent/10 border-accent/30'
          : 'bg-[var(--bg)] border-[var(--border-5)] hover:border-[var(--border-10)]'
      }`}
    >
      <div className="shrink-0 w-[48px] h-[36px] rounded overflow-hidden border border-[var(--border-5)] bg-[var(--surface)] flex items-center justify-center">
        {themed
          ? <span className="block w-full h-full" dangerouslySetInnerHTML={{ __html: themed }} style={{ lineHeight: 0 }} />
          : <span className="text-[8px] text-[var(--text2)]">?</span>
        }
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-medium text-[var(--text)] truncate">{mol.name}</span>
          {mol.paretoRank === 1 && (
            <span className="shrink-0 text-[8px] font-medium text-[var(--status-pass)] bg-[var(--status-pass-bg)] px-1 py-0.5 rounded">P</span>
          )}
        </div>
        <div className="text-[9px] text-[var(--text2)] mt-0.5">
          MW {mol.props.MW.toFixed(0)} / LogP {mol.props.LogP.toFixed(1)} / TPSA {mol.props.TPSA.toFixed(0)}
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════
   Main Component
   ═══════════════════════════════════════════════════════ */

function ScaffoldView({
  molecules,
  selectedMolIdx,
  setSelectedMolIdx,
  paretoObjectives = [],
  substructureFilter = '',
  onSetSubstructureFilter,
  onComparePair,
}: Props) {
  const [scaffoldState, setScaffoldState] = useState<{ forMolecules: Molecule[]; infos: ScaffoldInfo[] }>({
    forMolecules: [],
    infos: [],
  });
  const scaffolds = useMemo(
    () => (scaffoldState.forMolecules === molecules ? scaffoldState.infos : []),
    [scaffoldState, molecules],
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedScaffold, setSelectedScaffold] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<SubTab>('structure');
  const [fragments, setFragments] = useState<Array<{ def: FragmentDef; indices: number[] }>>([]);
  const [selectedFragId, setSelectedFragId] = useState<string | null>(null);
  const [mmpResult, setMmpResult] = useState<MmpAnalysisResult | null>(null);
  const [mmpLoading, setMmpLoading] = useState(false);
  const [mmpMode, setMmpMode] = useState<'pairs' | 'swaps'>('pairs');
  const [mmpDominatingOnly, setMmpDominatingOnly] = useState(false);

  useEffect(() => {
    if (molecules.length < 3) {
      setFragments([]);
      setSelectedFragId(null);
      return;
    }
    let cancelled = false;
    detectCommonFragments(molecules)
      .then((found) => {
        if (!cancelled) setFragments(found);
      })
      .catch(() => {
        if (!cancelled) setFragments([]);
      });
    return () => { cancelled = true; };
  }, [molecules]);

  useEffect(() => {
    if (molecules.length < 2) {
      setMmpResult(null);
      return;
    }
    if (subTab !== 'mmp') return;
    let cancelled = false;
    setMmpResult(null);
    setMmpLoading(true);
    computeMmpAnalysis(molecules, paretoObjectives)
      .then((res) => {
        if (!cancelled) setMmpResult(res);
      })
      .catch(() => {
        if (!cancelled) setMmpResult({ pairs: [], transformations: [], analyzedCount: 0, capped: false });
      })
      .finally(() => {
        if (!cancelled) setMmpLoading(false);
      });
    return () => { cancelled = true; };
  }, [subTab, molecules, paretoObjectives]);

  const activeFragment = useMemo(
    () => fragments.find((f) => f.def.id === selectedFragId) ?? null,
    [fragments, selectedFragId],
  );
  const activeFragmentShifts = useMemo(
    () => (activeFragment ? computeFragmentShifts(molecules, activeFragment.indices, paretoObjectives) : []),
    [molecules, activeFragment, paretoObjectives],
  );
  const filteredMmpPairs = useMemo(() => {
    if (!mmpResult) return [];
    return mmpDominatingOnly ? mmpResult.pairs.filter((p) => p.outcome === 'dominating') : mmpResult.pairs;
  }, [mmpResult, mmpDominatingOnly]);

  // Extract scaffolds (re-run on theme change to regenerate SVGs)
  useEffect(() => {
    if (molecules.length === 0) {
      setScaffoldState({ forMolecules: molecules, infos: [] });
      setSelectedScaffold(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    extractScaffolds(molecules).then(infos => {
      if (cancelled) return;
      setScaffoldState({ forMolecules: molecules, infos });
      if (infos.length > 0 && !infos.some((s) => s.smiles === selectedScaffold)) {
        setSelectedScaffold(infos[0].smiles);
      }
      setLoading(false);
    }).catch(e => {
      if (!cancelled) { setError(e instanceof Error ? e.message : 'Failed'); setLoading(false); }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [molecules]);

  const activeScaffold = scaffolds.find(s => s.smiles === selectedScaffold) ?? null;

  const bestScaffold = useMemo(() => {
    if (scaffolds.length === 0) return null;
    return scaffolds.reduce((best, s) => (s.paretoFraction > best.paretoFraction || (s.paretoFraction === best.paretoFraction && s.count > best.count)) ? s : best);
  }, [scaffolds]);

  /* ─── ADMET/Safety computations ──────────────────── */

  const availableEndpoints = useMemo(() => {
    const minObs = Math.min(3, molecules.length);
    if (minObs === 0) return [];
    return (PRIMARY_ADMET_KEYS as unknown as string[]).filter(ep => {
      let n = 0;
      for (const mol of molecules) { if (getVal(mol, ep) !== null) n++; if (n >= minObs) return true; }
      return false;
    });
  }, [molecules]);

  const heatmapKeys = useMemo(() => HEATMAP_KEYS.filter(k => availableEndpoints.includes(k)), [availableEndpoints]);
  const hasAdmet = availableEndpoints.length > 0;

  // Statistical reports (scaffolds with n>=3)
  const reports = useMemo<ScaffoldReport[]>(() => {
    if (scaffolds.length < 2 || availableEndpoints.length === 0) return [];
    const eligible = scaffolds.filter(g => g.count >= 3);
    if (eligible.length === 0) return [];
    const nTests = eligible.length * availableEndpoints.length;
    return eligible.map(scaffold => {
      const scaffoldMols = scaffold.molIndices.map(i => molecules[i]).filter((m): m is Molecule => !!m);
      const restSet = new Set(scaffold.molIndices);
      const restMols = molecules.filter((_, i) => !restSet.has(i));
      const endpoints = availableEndpoints.map(ep => {
        const sv = scaffoldMols.map(m => getVal(m, ep)).filter((v): v is number => v !== null);
        const rv = restMols.map(m => getVal(m, ep)).filter((v): v is number => v !== null);
        const sm = sv.length ? sv.reduce((a, b) => a + b) / sv.length : 0;
        const rm = rv.length ? rv.reduce((a, b) => a + b) / rv.length : 0;
        const delta = sm - rm;
        const meta = ADMET_AI_PROPERTY_META[ep];
        const cat = meta?.category || 'toxicity';
        if (sv.length < 2 || rv.length < 2) return { endpoint: ep, scaffoldMean: sm, restMean: rm, delta, p: 1, stars: '', fracAbove: 0, isLiability: false, category: cat };
        const { p } = mannWhitneyU(sv, rv);
        const cp = Math.min(p * nTests, 1);
        const isBinary = meta?.type === 'classification';
        const frac = isBinary ? sv.filter(v => v > 0.5).length / sv.length : 0;
        let isLiability = false;
        if (isBinary && meta?.safeDir === 'low') {
          isLiability = frac >= 0.8 && cp < 0.05 && sm > rm;
        } else if (isBinary && meta?.safeDir === 'high') {
          const fracLow = sv.filter(v => v < 0.5).length / sv.length;
          isLiability = fracLow >= 0.8 && cp < 0.05 && sm < rm;
        }
        return { endpoint: ep, scaffoldMean: sm, restMean: rm, delta, p: cp, stars: sigStars(cp), fracAbove: frac, isLiability, category: cat };
      });
      const liabs = endpoints.filter(e => e.isLiability);
      return { scaffold, endpoints, liabilityCount: liabs.length, topLiabilities: liabs.sort((a, b) => a.p - b.p) };
    });
  }, [scaffolds, availableEndpoints, molecules]);

  const totalAlerts = useMemo(() => reports.reduce((s, r) => s + r.liabilityCount, 0), [reports]);
  const hasStats = reports.length > 0;

  const activeReport = useMemo(() =>
    selectedScaffold ? reports.find(r => r.scaffold.smiles === selectedScaffold) : null,
    [selectedScaffold, reports]);

  const meanOnlyRows = useMemo(() => {
    if (!activeScaffold || activeReport || !hasAdmet) return [];
    const scaffoldMols = activeScaffold.molIndices.map(i => molecules[i]).filter((m): m is Molecule => !!m);
    const restSet = new Set(activeScaffold.molIndices);
    const restMols = molecules.filter((_, i) => !restSet.has(i));
    return availableEndpoints.map(ep => {
      const sv = scaffoldMols.map(m => getVal(m, ep)).filter((v): v is number => v !== null);
      const rv = restMols.map(m => getVal(m, ep)).filter((v): v is number => v !== null);
      const sm = sv.length ? sv.reduce((a, b) => a + b, 0) / sv.length : null;
      const rm = rv.length ? rv.reduce((a, b) => a + b, 0) / rv.length : null;
      const delta = sm !== null && rm !== null ? sm - rm : 0;
      const meta = ADMET_AI_PROPERTY_META[ep];
      const cat = meta?.category || 'toxicity';
      const isBinary = meta?.type === 'classification';
      const fracAbove = isBinary && sv.length > 0 ? sv.filter(v => v > 0.5).length / sv.length : null;
      return { endpoint: ep, scaffoldMean: sm, restMean: rm, delta, fracAbove, category: cat };
    });
  }, [activeScaffold, activeReport, hasAdmet, molecules, availableEndpoints]);

  const maxDelta = useMemo(() => {
    let m = 0;
    for (const r of reports) for (const e of r.endpoints) m = Math.max(m, Math.abs(e.delta));
    for (const row of meanOnlyRows) m = Math.max(m, Math.abs(row.delta));
    return m || 1;
  }, [reports, meanOnlyRows]);

  const handleSelectScaffold = useCallback((smiles: string) => {
    setSelectedScaffold(smiles);
  }, []);

  // Auto-switch to safety tab when ADMET data appears and alerts detected
  useEffect(() => {
    if (totalAlerts > 0 && subTab === 'structure') {
      // Don't auto-switch if user already interacted
    }
  }, [totalAlerts, subTab]);

  /* ─── Loading / Error / Empty ────────────────────── */

  const isPending = loading || (molecules.length > 0 && scaffoldState.forMolecules !== molecules);
  const visibleScaffolds = useMemo(() => {
    if (!activeFragment) return scaffolds;
    const matchSet = new Set(activeFragment.indices);
    return scaffolds.filter((s) => s.molIndices.some((idx) => matchSet.has(idx)));
  }, [scaffolds, activeFragment]);

  if (isPending) {
    return (
      <div className="flex items-center justify-center h-40 gap-3 text-[var(--text2)] text-[13px]">
        <div className="w-4 h-4 border-2 border-accent/30 border-t-[var(--accent)] rounded-full animate-spin" />
        Computing Murcko scaffolds…
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-5 text-center text-[var(--status-fail)] text-[13px]">
        {error}
      </div>
    );
  }

  if (scaffolds.length === 0) {
    return (
      <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-12 text-center">
        <p className="text-[var(--text2)] text-[13px]">No molecules to analyse.</p>
      </div>
    );
  }

  /* ─── Render ─────────────────────────────────────── */
  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-medium text-[var(--text-heading)]">Scaffold Analysis</h3>
          <p className="text-[12px] text-[var(--text2)] mt-0.5 tabular-nums">
            {scaffolds.length} unique scaffold{scaffolds.length !== 1 ? 's' : ''} across {molecules.length} molecule{molecules.length !== 1 ? 's' : ''}
            {scaffolds.length === 30 ? ' (top 30)' : ''}
            {hasAdmet && <> · {availableEndpoints.length} ADMET endpoints</>}
            {hasStats && <> · {reports.length} testable (n≥3)</>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {bestScaffold && bestScaffold.count > 1 && (
            <button
              type="button"
              className="h-7 px-2.5 rounded-md text-[11px] text-[var(--text2)] hover:text-[var(--text-heading)] hover:bg-[var(--surface)] border border-transparent hover:border-[var(--border-10)] transition-colors tabular-nums"
              onClick={() => { handleSelectScaffold(bestScaffold.smiles); setSubTab('detail'); }}
            >
              Best: {(bestScaffold.paretoFraction * 100).toFixed(0)}% Pareto, {bestScaffold.count} mols
            </button>
          )}
          <button
            type="button"
            className="h-7 px-2.5 inline-flex items-center gap-1.5 text-[11px] font-medium rounded-md border border-[var(--border-10)] bg-[var(--bg)] text-[var(--text2)] hover:text-[var(--text-heading)] hover:border-[var(--border-20)] transition-colors"
            title="Export scaffold summary as CSV"
            onClick={() => {
              const admetCols = availableEndpoints.slice(0, 10);
              const header = ['scaffold_smiles','n_compounds','pareto_fraction','avg_MW','avg_LogP','avg_TPSA',
                ...admetCols.map(k => `mean_${k}`)].join(',');
              const rows = scaffolds.map(s => {
                const rep = reports.find(r => r.scaffold.smiles === s.smiles);
                const admetVals = admetCols.map(k => {
                  const ep = rep?.endpoints.find(e => e.endpoint === k);
                  return ep ? ep.scaffoldMean.toFixed(3) : '';
                });
                return [
                  `"${sanitizeSpreadsheetCell(s.smiles).replace(/"/g, '""')}"`,
                  s.count,
                  s.paretoFraction.toFixed(3),
                  s.avgMW.toFixed(1),
                  s.avgLogP.toFixed(2),
                  s.avgTPSA.toFixed(1),
                  ...admetVals,
                ].join(',');
              });
              const csv = [header, ...rows].join('\n');
              const blob = new Blob([csv], { type: 'text/csv' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url; a.download = 'scaffold_summary.csv'; a.click();
              URL.revokeObjectURL(url);
            }}
          >
            <Download size={12} />
            CSV
          </button>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="inline-flex flex-wrap items-center gap-0.5 p-0.5 rounded-lg bg-[var(--bg)] border border-[var(--border-10)]">
        {SUB_TABS.map(t => {
          const showBadge = t.id === 'safety' && totalAlerts > 0;
          return (
            <button
              key={t.id}
              type="button"
              aria-pressed={subTab === t.id}
              onClick={() => setSubTab(t.id)}
              className={`h-7 px-3 rounded-md text-[11.5px] font-medium transition-colors flex items-center gap-1.5 ${
                subTab === t.id
                  ? SPECULAR_ACTIVE
                  : 'text-[var(--text2)] hover:text-[var(--text)]'
              }`}
            >
              {t.label}
              {showBadge && (
                <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-[var(--status-fail-bg)] text-[var(--status-fail)] leading-none tabular-nums">
                  {totalAlerts}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Alerts banner (visible on all tabs when liabilities exist) */}
      {hasStats && totalAlerts > 0 && (
        <div className="p-3 bg-[var(--status-fail-bg)] border border-status-fail/30 rounded-lg space-y-2">
          <div className="flex items-center gap-2 text-[12px]">
            <span className="w-2 h-2 rounded-full bg-[var(--status-fail)] shrink-0" />
            <span className="font-semibold text-[var(--status-fail)]">{totalAlerts} scaffold-level liabilit{totalAlerts === 1 ? 'y' : 'ies'}</span>
            <span className="text-[var(--text2)]">across {reports.filter(r => r.liabilityCount > 0).length} scaffold{reports.filter(r => r.liabilityCount > 0).length !== 1 ? 's' : ''}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {reports.filter(r => r.liabilityCount > 0).map(r => (
              <button
                key={r.scaffold.smiles}
                onClick={() => { handleSelectScaffold(r.scaffold.smiles); setSubTab('detail'); }}
                className={`flex items-center gap-2 px-2.5 py-1.5 bg-[var(--surface)] border rounded text-[11px] transition-colors ${
                  selectedScaffold === r.scaffold.smiles
                    ? 'border-status-fail/45 ring-1 ring-status-fail/20'
                    : 'border-status-fail/25 hover:border-status-fail/45'
                }`}
              >
                {r.scaffold.svg ? (
                  <div className="w-8 h-6 shrink-0" dangerouslySetInnerHTML={{ __html: r.scaffold.svg }} />
                ) : (
                  <span className="text-[9px] text-[var(--text2)] w-8 shrink-0">{r.scaffold.smiles === '' ? 'acyc' : '…'}</span>
                )}
                <span className="text-[var(--text)] font-medium">{r.scaffold.count} mols</span>
                <span className="text-[var(--status-fail)] font-semibold">{r.liabilityCount}</span>
              </button>
            ))}
          </div>
          <p className="text-[10px] text-[var(--text2)]">≥80% of scaffold above 0.5 threshold, Bonferroni-corrected p &lt; 0.05</p>
        </div>
      )}

      {/* ═══════════════════════════════════════════════
           STRUCTURE tab — Pareto-focused scaffold grid
         ═══════════════════════════════════════════════ */}
      {subTab === 'structure' && (
        <>
          {(fragments.length > 0 || substructureFilter.trim().length > 0) && (
            <div className="p-3 bg-[var(--surface)] border border-[var(--border-5)] rounded-lg space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[10px] uppercase tracking-wider font-medium text-[var(--text2)]">
                  Clickable Fragments (Median Objective Shift)
                </span>
                {substructureFilter.trim().length > 0 && onSetSubstructureFilter && (
                  <button
                    type="button"
                    onClick={() => onSetSubstructureFilter('')}
                    className="h-6 px-2.5 rounded-md text-[10px] font-medium bg-[var(--status-warn-bg)] text-[var(--status-warn)] border border-status-warn/30 hover:opacity-85 transition-opacity"
                  >
                    Clear workspace filter
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {fragments.map((f) => {
                  const active = selectedFragId === f.def.id;
                  const isFiltered = substructureFilter === f.def.smarts;
                  return (
                    <button
                      key={f.def.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedFragId((prev) => (prev === f.def.id ? null : f.def.id))}
                      className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-[11px] font-medium border transition-colors ${
                        active || isFiltered
                          ? 'bg-accent/20 border-accent-fg/45 text-[var(--text-heading)] shadow-sm'
                          : 'bg-[var(--bg)] border-[var(--border-5)] text-[var(--text2)] hover:border-[var(--border-10)] hover:text-[var(--text)]'
                      }`}
                    >
                      <span>{f.def.label}</span>
                      <span className="font-mono text-[10px] opacity-75">{f.indices.length}</span>
                    </button>
                  );
                })}
              </div>
              {activeFragment && (
                <div className="pt-2 border-t border-[var(--border-5)] flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex flex-wrap items-center gap-2">
                    {activeFragmentShifts.map((shift) => {
                      const color = shift.favorable === null
                        ? 'var(--text2)'
                        : shift.favorable ? 'var(--status-pass)' : 'var(--status-fail)';
                      return (
                        <div
                          key={shift.key}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-[var(--bg)] border border-[var(--border-5)] text-[11px]"
                          title={`With ${activeFragment.def.label}: median ${shift.medianIn?.toFixed(2) ?? '-'} (n=${shift.nIn}) vs without: ${shift.medianOut?.toFixed(2) ?? '-'} (n=${shift.nOut})`}
                        >
                          <span className="text-[var(--text2)]">{ADMET_AI_PROPERTY_META[shift.key]?.label ?? shift.key}</span>
                          <span className="font-mono font-semibold tabular-nums" style={{ color }}>
                            Δ {formatDelta(shift.delta)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  {onSetSubstructureFilter && (
                    <button
                      type="button"
                      onClick={() => onSetSubstructureFilter(
                        substructureFilter === activeFragment.def.smarts ? '' : activeFragment.def.smarts,
                      )}
                      className="h-7 px-3 rounded-md text-[11px] font-medium bg-[var(--text-heading)] text-[var(--bg)] hover:opacity-90 transition-opacity whitespace-nowrap"
                    >
                      {substructureFilter === activeFragment.def.smarts ? 'Clear filter' : `Filter workspace (${activeFragment.indices.length})`}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {activeFragment && (
            <div className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--text2)]">
              <span>
                Showing <span className="font-mono text-[var(--text-heading)]">{visibleScaffolds.length}</span> of {scaffolds.length} scaffolds matching <span className="text-[var(--text-heading)] font-medium">{activeFragment.def.label}</span>
              </span>
              <button
                type="button"
                onClick={() => setSelectedFragId(null)}
                className="text-[11px] text-[var(--accent-fg)] hover:underline"
              >
                Clear
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5">
            {visibleScaffolds.map((s, idx) => {
              const isSelected = s.smiles === selectedScaffold;
              const report = reports.find(r => r.scaffold.smiles === s.smiles);
              const liabCount = report?.liabilityCount ?? 0;
              return (
                <div
                  key={s.smiles || '__acyclic__'}
                  className={`relative rounded-lg border p-2.5 transition-all flex flex-col ${
                    isSelected
                      ? 'bg-accent/10 border-accent/50 ring-1 ring-accent/30'
                      : liabCount > 0
                        ? 'bg-[var(--surface)] border-status-fail/25 hover:border-status-fail/40'
                        : 'bg-[var(--surface)] border-[var(--border-5)] hover:border-[var(--border-20)] hover:bg-[var(--bg)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectScaffold(s.smiles)}
                    className="text-left w-full flex-1 focus:outline-none"
                    aria-pressed={isSelected}
                  >
                    <span className="absolute top-1.5 left-2 text-[9px] font-mono tabular-nums text-[var(--text2)]">#{idx + 1}</span>
                    <span className="absolute top-1.5 right-2 text-[10px] font-semibold tabular-nums text-[var(--text-heading)]">{s.count}</span>

                    <div className="w-full flex items-center justify-center mt-3 mb-2" style={{ height: 70 }}>
                      {s.svg
                        ? <span className="block w-full h-full" dangerouslySetInnerHTML={{ __html: s.svg }} style={{ lineHeight: 0 }} />
                        : <span className="text-[11px] text-[var(--text2)] text-center leading-relaxed">{s.smiles === '' ? 'Acyclic' : s.smiles.slice(0, 16)}</span>
                      }
                    </div>

                    {/* Pareto bar */}
                    {s.paretoFraction > 0 && (
                      <div className="flex items-center gap-1.5 mt-1">
                        <div className="flex-1 h-1 bg-[var(--border-5)] rounded-full overflow-hidden">
                          <div className="h-full rounded-full bg-status-pass/75" style={{ width: `${s.paretoFraction * 100}%` }} />
                        </div>
                        <span className="text-[9px] font-mono tabular-nums text-[var(--status-pass)] shrink-0">{(s.paretoFraction * 100).toFixed(0)}%</span>
                      </div>
                    )}

                    {/* Liability indicator */}
                    {liabCount > 0 && (
                      <div className="flex items-center gap-1 mt-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--status-fail)]" />
                        <span className="text-[9px] text-[var(--status-fail)] tabular-nums">{liabCount} liabilit{liabCount === 1 ? 'y' : 'ies'}</span>
                      </div>
                    )}
                  </button>

                  <div className="mt-2 pt-1.5 border-t border-[var(--border-5)] flex justify-end">
                    <button
                      type="button"
                      onClick={() => { handleSelectScaffold(s.smiles); setSubTab('detail'); }}
                      className="text-[10px] font-medium text-[var(--accent-fg)] hover:text-[var(--text-heading)] transition-colors"
                    >
                      Inspect →
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Selected scaffold detail panel (structure mode) */}
          {activeScaffold && (
            <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-5">
              <div className="flex items-center gap-6 mb-4 flex-wrap">
                <div className="flex items-center gap-3 min-w-0">
                  {activeScaffold.svg && (
                    <div className="shrink-0 w-[80px] h-[60px] rounded border border-[var(--border-5)] overflow-hidden">
                      <span className="block w-full h-full" dangerouslySetInnerHTML={{ __html: activeScaffold.svg }} style={{ lineHeight: 0 }} />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-[var(--text-heading)]">
                      {activeScaffold.smiles ? 'Scaffold' : 'Acyclic'} ({activeScaffold.count} {activeScaffold.count === 1 ? 'molecule' : 'molecules'})
                    </div>
                    {activeScaffold.smiles && (
                      <div className="text-[10px] font-mono text-[var(--text2)] truncate mt-0.5" title={activeScaffold.smiles}>
                        {activeScaffold.smiles}
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-4 text-[12px]">
                  {[
                    { label: 'MW', value: activeScaffold.avgMW.toFixed(0) },
                    { label: 'LogP', value: activeScaffold.avgLogP.toFixed(2) },
                    { label: 'TPSA', value: activeScaffold.avgTPSA.toFixed(0) },
                  ].map(stat => (
                    <div key={stat.label} className="text-center">
                      <div className="text-[10px] text-[var(--text2)]">{stat.label}</div>
                      <div className="font-mono text-[var(--text-heading)]">{stat.value}</div>
                    </div>
                  ))}
                  <div className="text-center">
                    <div className="text-[10px] text-[var(--text2)]">Pareto</div>
                    <div className={`font-mono tabular-nums font-semibold ${activeScaffold.paretoFraction > 0 ? 'text-[var(--status-pass)]' : 'text-[var(--text2)]'}`}>
                      {(activeScaffold.paretoFraction * 100).toFixed(0)}%
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSubTab('detail')}
                  className="ml-auto h-7 px-2.5 rounded-md text-[11px] font-medium bg-accent/25 border border-accent/40 text-[var(--accent-fg)] hover:bg-accent/40 hover:text-[var(--text-heading)] transition-colors whitespace-nowrap"
                >
                  Inspect →
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-[400px] overflow-y-auto custom-scrollbar">
                {activeScaffold.molIndices.map(molIdx => (
                  <MolCard
                    key={molIdx}
                    mol={molecules[molIdx]}
                    isSelected={selectedMolIdx === molIdx}
                    onClick={() => setSelectedMolIdx?.(selectedMolIdx === molIdx ? null : molIdx)}
                  />
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* ═══════════════════════════════════════════════
           MMP & R-GROUPS tab — Client-side Matched Molecular Pairs
         ═══════════════════════════════════════════════ */}
      {subTab === 'mmp' && (
        <div className="space-y-4">
          {mmpLoading ? (
            <div className="flex items-center justify-center py-12 gap-2 text-[12px] text-[var(--text2)]">
              <div className="w-4 h-4 border-2 border-accent/30 border-t-[var(--accent)] rounded-full animate-spin" />
              <span>Computing single-cut matched molecular pairs…</span>
            </div>
          ) : !mmpResult || mmpResult.pairs.length === 0 ? (
            <div className="p-6 bg-[var(--surface)] border border-[var(--border-5)] rounded-lg text-center text-[12px] text-[var(--text2)]">
              No single-cut matched molecular pairs found in this set. Load a congeneric analog series sharing a common core to inspect R-group swaps and Δ shifts.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3 flex-wrap p-3 bg-[var(--surface)] border border-[var(--border-5)] rounded-lg">
                <div className="flex items-center gap-4 text-[12px] flex-wrap">
                  <div>
                    <span className="text-[var(--text2)] mr-1.5">Matched pairs:</span>
                    <span className="font-mono font-semibold text-[var(--text-heading)]">{mmpResult.pairs.length}</span>
                  </div>
                  <div>
                    <span className="text-[var(--text2)] mr-1.5">Pareto-dominating:</span>
                    <span className="font-mono font-semibold text-[var(--status-pass)]">
                      {mmpResult.pairs.filter((p) => p.outcome === 'dominating').length}
                    </span>
                  </div>
                  {mmpResult.capped && (
                    <span className="text-[11px] text-[var(--status-warn)]">First {mmpResult.analyzedCount} molecules analyzed</span>
                  )}
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg)] border border-[var(--border-10)]">
                    {(['pairs', 'swaps'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={mmpMode === mode}
                        onClick={() => setMmpMode(mode)}
                        className={`h-7 px-2.5 rounded-md text-[11px] font-medium transition-colors ${
                          mmpMode === mode
                            ? SPECULAR_ACTIVE
                            : 'text-[var(--text2)] hover:text-[var(--text)]'
                        }`}
                      >
                        {mode === 'pairs' ? 'Pairs' : 'Top swaps'}
                      </button>
                    ))}
                  </div>
                  {mmpMode === 'pairs' && (
                    <button
                      type="button"
                      aria-pressed={mmpDominatingOnly}
                      onClick={() => setMmpDominatingOnly((v) => !v)}
                      className={`h-7 px-2.5 rounded-md text-[11px] font-medium border transition-colors ${
                        mmpDominatingOnly
                          ? 'bg-[var(--status-pass-bg)] border-status-pass/40 text-[var(--status-pass)]'
                          : 'bg-[var(--bg)] border-[var(--border-5)] text-[var(--text2)] hover:text-[var(--text)]'
                      }`}
                    >
                      Dominating only
                    </button>
                  )}
                </div>
              </div>

              {mmpMode === 'pairs' ? (
                <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg overflow-x-auto custom-scrollbar">
                  <table className="min-w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="border-b border-[var(--border-10)] text-[10px] uppercase tracking-wider text-[var(--text2)]">
                        <th className="px-2 py-2 font-medium whitespace-nowrap">Pair</th>
                        <th className="px-2 py-2 font-medium whitespace-nowrap">Swap (R1 → R2)</th>
                        {paretoObjectives.map((obj) => (
                          <th key={obj.key} className="px-1.5 py-2 font-medium text-right whitespace-nowrap">
                            Δ {ADMET_AI_PROPERTY_META[obj.key]?.label ?? obj.key}
                          </th>
                        ))}
                        <th className="px-2 py-2 font-medium text-right whitespace-nowrap">Outcome</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredMmpPairs.length === 0 ? (
                        <tr>
                          <td colSpan={3 + paretoObjectives.length} className="p-6 text-center text-[var(--text2)]">
                            No Pareto-dominating transformations match the current filter.
                          </td>
                        </tr>
                      ) : filteredMmpPairs.slice(0, 80).map((pair) => {
                        const style = MMP_OUTCOME_STYLE[pair.outcome];
                        return (
                          <tr
                            key={`${pair.fromIdx}-${pair.toIdx}-${pair.coreSmiles}`}
                            onClick={() => onComparePair?.(pair.fromIdx, pair.toIdx)}
                            className={`border-b border-[var(--border-5)] transition-colors ${
                              onComparePair ? 'cursor-pointer hover:bg-surface2/60' : ''
                            }`}
                            title={onComparePair ? 'Click to compare side-by-side' : pair.coreSmiles}
                          >
                            <td className="px-2 py-2 whitespace-nowrap font-medium text-[var(--text-heading)]">
                              {pair.fromName} <span className="text-[var(--text2)] mx-0.5">→</span> {pair.toName}
                            </td>
                            <td className="px-2 py-2 font-mono text-[10px] text-[var(--text2)] max-w-[200px] truncate" title={`${pair.rFrom} → ${pair.rTo}`}>
                              {pair.rFrom} <span className="text-[var(--text)] mx-0.5">→</span> {pair.rTo}
                            </td>
                            {paretoObjectives.map((obj) => {
                              const d = pair.deltas[obj.key];
                              const hasD = d !== undefined && Number.isFinite(d);
                              const good = hasD && Math.abs(d) > 1e-6 && (obj.direction === 'max' ? d > 0 : d < 0);
                              const bad = hasD && Math.abs(d) > 1e-6 && !good;
                              return (
                                <td
                                  key={obj.key}
                                  className="px-1.5 py-2 text-right font-mono tabular-nums whitespace-nowrap"
                                  style={{ color: good ? 'var(--status-pass)' : bad ? 'var(--status-fail)' : 'var(--text2)' }}
                                >
                                  {formatDelta(d)}
                                </td>
                              );
                            })}
                            <td className="px-2 py-2 text-right whitespace-nowrap">
                              <span
                                className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-medium"
                                style={{ color: style.color, backgroundColor: style.bg }}
                              >
                                {style.label}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg overflow-x-auto custom-scrollbar">
                  <table className="min-w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="border-b border-[var(--border-10)] text-[10px] uppercase tracking-wider text-[var(--text2)]">
                        <th className="p-2.5 font-medium whitespace-nowrap">Swap (R1 → R2)</th>
                        <th className="p-2.5 font-medium text-right whitespace-nowrap">Pairs</th>
                        <th className="p-2.5 font-medium text-right whitespace-nowrap">Dominating</th>
                        {paretoObjectives.map((obj) => (
                          <th key={obj.key} className="p-2.5 font-medium text-right whitespace-nowrap">
                            Med Δ {ADMET_AI_PROPERTY_META[obj.key]?.label ?? obj.key}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {mmpResult.transformations.slice(0, 50).map((t) => (
                        <tr key={`${t.rFrom}>>${t.rTo}`} className="border-b border-[var(--border-5)]">
                          <td className="p-2.5 font-mono text-[10px] text-[var(--text)] max-w-[280px] truncate" title={`${t.rFrom} → ${t.rTo}`}>
                            {t.rFrom} <span className="text-[var(--text2)] mx-0.5">→</span> {t.rTo}
                          </td>
                          <td className="p-2.5 text-right font-mono tabular-nums text-[var(--text-heading)]">{t.count}</td>
                          <td className="p-2.5 text-right font-mono tabular-nums text-[var(--status-pass)]">{t.dominatingCount}</td>
                          {paretoObjectives.map((obj) => {
                            const d = t.medianDeltas[obj.key];
                            const hasD = d !== undefined && Number.isFinite(d);
                            const good = hasD && Math.abs(d) > 1e-6 && (obj.direction === 'max' ? d > 0 : d < 0);
                            const bad = hasD && Math.abs(d) > 1e-6 && !good;
                            return (
                              <td
                                key={obj.key}
                                className="p-2.5 text-right font-mono tabular-nums whitespace-nowrap"
                                style={{ color: good ? 'var(--status-pass)' : bad ? 'var(--status-fail)' : 'var(--text2)' }}
                              >
                                {formatDelta(d)}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ═══════════════════════════════════════════════
           SAFETY tab — ADMET heatmap + liability summary
         ═══════════════════════════════════════════════ */}
      {subTab === 'safety' && (
        <>
          {!hasAdmet && (
            <div className="p-3 bg-[var(--status-warn-bg)] border border-status-warn/30 rounded-lg text-[12px] text-[var(--status-warn)]">
              <span className="font-medium">ADMET predictions needed.</span>{' '}
              <span className="opacity-80">Go to the ADMET tab (predictions run automatically), then return here.</span>
            </div>
          )}

          {hasAdmet && heatmapKeys.length > 0 && (
            <div className="overflow-x-auto border border-[var(--border-5)] rounded-lg" style={{ maxWidth: '100%' }}>
              <table className="min-w-full border-collapse" style={{ width: 'max-content' }}>
                <thead>
                  <tr className="bg-[var(--surface)]">
                    <th className="sticky left-0 bg-[var(--surface)] z-10 px-3 py-2 text-left text-[10px] uppercase tracking-wider text-[var(--text2)] font-medium border-b border-[var(--border-5)] min-w-[130px]">Scaffold</th>
                    <th className="px-2 py-2 text-center text-[10px] uppercase tracking-wider text-[var(--text2)] font-medium border-b border-[var(--border-5)] min-w-[32px]">n</th>
                    {heatmapKeys.map(k => {
                      const meta = ADMET_AI_PROPERTY_META[k];
                      return (
                        <th
                          key={k}
                          className="px-2 py-2 text-center text-[10px] uppercase tracking-wider font-medium border-b border-[var(--border-5)] min-w-[52px]"
                          style={{ color: meta ? getAdmetAICategoryColor(meta.category) : 'var(--text2)' }}
                          title={meta?.description}
                        >
                          {HEATMAP_SHORT[k] || k}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {scaffolds.map(g => {
                    const mols = g.molIndices.map(i => molecules[i]);
                    const isSelected = selectedScaffold === g.smiles;
                    return (
                      <tr
                        key={g.smiles}
                        onClick={() => { handleSelectScaffold(g.smiles); setSubTab('detail'); }}
                        className={`cursor-pointer transition-colors border-b border-[var(--border-5)] ${
                          isSelected ? 'bg-[var(--row-selected)]' : 'hover:bg-surface2/60'
                        }`}
                      >
                        <td className={`sticky left-0 z-10 px-3 py-1.5 border-b border-r border-[var(--border-5)] ${
                          isSelected ? 'bg-[var(--row-selected)]' : 'bg-[var(--bg)]'
                        }`}>
                          <div className="flex items-center gap-2">
                            <div className="shrink-0 w-10 h-8 rounded border border-[var(--border-5)] overflow-hidden flex items-center justify-center bg-[var(--surface)]">
                              {g.svg
                                ? <span className="block w-full h-full" dangerouslySetInnerHTML={{ __html: g.svg }} style={{ lineHeight: 0 }} />
                                : <span className="text-[8px] text-[var(--text2)]">{g.smiles === '' ? 'acyc' : '?'}</span>
                              }
                            </div>
                            <div className="min-w-0">
                              {g.molIndices.length === 1
                                ? <div className="text-[11px] font-medium text-[var(--text)] truncate max-w-[70px]">{molecules[g.molIndices[0]].name}</div>
                                : <div className="text-[10px] font-mono text-[var(--text2)] truncate max-w-[70px]" title={g.smiles}>{g.smiles.slice(0, 14) || 'Acyclic'}</div>
                              }
                            </div>
                          </div>
                        </td>
                        <td className="px-2 py-1.5 text-center text-[11px] font-medium tabular-nums text-[var(--text2)] border-b border-[var(--border-5)]">{g.count}</td>
                        {heatmapKeys.map(ep => {
                          const vals = mols.map(m => getVal(m, ep)).filter((v): v is number => v !== null);
                          if (!vals.length) return <td key={ep} className="px-2 py-1.5 text-center text-[11px] text-text2/40 border-b border-[var(--border-5)]">-</td>;
                          const mean = vals.reduce((a, b) => a + b) / vals.length;
                          const fmt = formatAdmetAIValue(ep, mean);
                          const cellBg =
                            fmt.color === 'var(--status-pass)'
                              ? 'var(--status-pass-bg)'
                              : fmt.color === 'var(--status-warn)'
                                ? 'var(--status-warn-bg)'
                                : fmt.color === 'var(--status-fail)'
                                  ? 'var(--status-fail-bg)'
                                  : undefined;
                          return (
                            <td
                              key={ep}
                              className="px-2 py-1.5 text-center text-[11px] font-mono tabular-nums border-b border-[var(--border-5)]"
                              style={{ color: fmt.color, backgroundColor: cellBg }}
                              title={`${ep}: ${vals.map(v => v.toFixed(3)).join(', ')}`}
                            >
                              {fmt.text}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="flex items-center gap-4 px-3 py-2 border-t border-[var(--border-5)] text-[10px] text-[var(--text2)]">
                <span className="flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-full bg-[var(--status-pass)]" /> Safe</span>
                <span className="flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-full bg-[var(--status-warn)]" /> Moderate</span>
                <span className="flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-full bg-[var(--status-fail)]" /> High risk</span>
                <span className="text-text2/50 ml-1">Mean per scaffold. Computational predictions.</span>
              </div>
            </div>
          )}

          {hasStats && totalAlerts === 0 && (
            <div className="flex items-center gap-2 px-3 py-2 bg-[var(--status-pass-bg)] border border-status-pass/30 rounded text-[12px] text-[var(--status-pass)]">
              No significant scaffold-level liabilities (Bonferroni p &lt; 0.05, n≥3 scaffolds).
            </div>
          )}
          {hasAdmet && !hasStats && (
            <div className="p-3 bg-[var(--surface)] border border-[var(--border-5)] rounded-lg text-[12px] text-[var(--text2)]">
              {scaffolds.length < 2
                ? 'Only 1 scaffold present. Comparative scaffold testing requires at least 2 distinct scaffolds.'
                : 'All scaffolds have fewer than 3 compounds. Statistical testing requires n≥3 per scaffold.'}
            </div>
          )}
        </>
      )}

      {/* ═══════════════════════════════════════════════
           DETAIL tab — deep-dive on selected scaffold
         ═══════════════════════════════════════════════ */}
      {subTab === 'detail' && activeScaffold && (
        <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg overflow-hidden">
          {/* Panel header */}
          <div className="flex items-center gap-4 p-4 border-b border-[var(--border-5)]">
            <div className="shrink-0 w-[72px] h-[54px] rounded border border-[var(--border-5)] bg-[var(--bg)] overflow-hidden flex items-center justify-center">
              {activeScaffold.svg
                ? <span className="block w-full h-full p-1" dangerouslySetInnerHTML={{ __html: activeScaffold.svg }} style={{ lineHeight: 0 }} />
                : <span className="text-[11px] text-[var(--text2)]">{activeScaffold.smiles === '' ? 'Acyclic' : '?'}</span>
              }
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[13px] font-semibold text-[var(--text-heading)] tabular-nums">{activeScaffold.count} compound{activeScaffold.count === 1 ? '' : 's'}</span>
                {/* Pareto */}
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                  activeScaffold.paretoFraction > 0
                    ? 'bg-[var(--status-pass-bg)] border-status-pass/30 text-[var(--status-pass)]'
                    : 'bg-[var(--surface2)] border-[var(--border-10)] text-[var(--text2)]'
                }`}>
                  {(activeScaffold.paretoFraction * 100).toFixed(0)}% Pareto
                </span>
                {/* Liability badge */}
                {activeReport && activeReport.liabilityCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--status-fail-bg)] border border-status-fail/30 text-[var(--status-fail)]">
                    {activeReport.liabilityCount} liabilit{activeReport.liabilityCount === 1 ? 'y' : 'ies'}
                  </span>
                )}
                {activeReport && activeReport.liabilityCount === 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--status-pass-bg)] border border-status-pass/30 text-[var(--status-pass)]">
                    Safety clear
                  </span>
                )}
              </div>
              <div className="text-[10px] font-mono text-[var(--text2)] truncate mt-0.5" title={activeScaffold.smiles}>
                {activeScaffold.smiles || 'Acyclic (no ring system)'}
              </div>
            </div>
            {/* Properties summary */}
            <div className="hidden sm:flex items-center gap-4 text-[12px]">
              {[
                { label: 'MW', value: activeScaffold.avgMW.toFixed(0) },
                { label: 'LogP', value: activeScaffold.avgLogP.toFixed(2) },
                { label: 'TPSA', value: activeScaffold.avgTPSA.toFixed(0) },
              ].map(stat => (
                <div key={stat.label} className="text-center">
                  <div className="text-[10px] text-[var(--text2)]">{stat.label}</div>
                  <div className="font-mono text-[var(--text-heading)]">{stat.value}</div>
                </div>
              ))}
            </div>
            {/* Navigate between scaffolds */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Previous scaffold"
                disabled={scaffolds.findIndex(s => s.smiles === selectedScaffold) <= 0}
                onClick={() => {
                  const idx = scaffolds.findIndex(s => s.smiles === selectedScaffold);
                  if (idx > 0) handleSelectScaffold(scaffolds[idx - 1].smiles);
                }}
                className="p-1.5 rounded hover:bg-[var(--bg)] text-[var(--text2)] hover:text-[var(--text)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6" /></svg>
              </button>
              <span className="text-[10px] text-[var(--text2)] px-1 tabular-nums">
                {scaffolds.findIndex(s => s.smiles === selectedScaffold) + 1}/{scaffolds.length}
              </span>
              <button
                type="button"
                aria-label="Next scaffold"
                disabled={scaffolds.findIndex(s => s.smiles === selectedScaffold) >= scaffolds.length - 1}
                onClick={() => {
                  const idx = scaffolds.findIndex(s => s.smiles === selectedScaffold);
                  if (idx < scaffolds.length - 1) handleSelectScaffold(scaffolds[idx + 1].smiles);
                }}
                className="p-1.5 rounded hover:bg-[var(--bg)] text-[var(--text2)] hover:text-[var(--text)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 18 15 12 9 6" /></svg>
              </button>
            </div>
          </div>

          {/* ADMET endpoint comparison (if stats available) */}
          {activeReport && (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr className="bg-[var(--bg)]">
                    <th className="text-left px-4 py-2 font-medium text-[var(--text2)] text-[10px] uppercase tracking-wider">Endpoint</th>
                    <th className="text-right px-3 py-2 font-medium text-[var(--text2)] text-[10px] uppercase tracking-wider">Scaffold</th>
                    <th className="text-right px-3 py-2 font-medium text-[var(--text2)] text-[10px] uppercase tracking-wider">Rest</th>
                    <th className="text-center px-3 py-2 font-medium text-[var(--text2)] text-[10px] uppercase tracking-wider w-[100px]">Δ</th>
                    <th className="text-right px-3 py-2 font-medium text-[var(--text2)] text-[10px] uppercase tracking-wider">% &gt;0.5</th>
                    <th className="text-right px-3 py-2 font-medium text-[var(--text2)] text-[10px] uppercase tracking-wider">p (corr.)</th>
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    const cats = ['toxicity', 'absorption', 'distribution', 'metabolism', 'excretion'];
                    const sorted = [...activeReport.endpoints].sort((a, b) => {
                      const ci = cats.indexOf(a.category); const cj = cats.indexOf(b.category);
                      if (ci !== cj) return ci - cj;
                      return a.p - b.p;
                    });
                    let lastCat = '';
                    return sorted.map(ep => {
                      const showCat = ep.category !== lastCat;
                      lastCat = ep.category;
                      const meta = ADMET_AI_PROPERTY_META[ep.endpoint];
                      const catColor = meta ? getAdmetAICategoryColor(meta.category) : 'var(--text2)';
                      return (
                        <React.Fragment key={ep.endpoint}>
                          {showCat && (
                            <tr><td colSpan={6} className="px-4 pt-3 pb-1"><span className="text-[10px] uppercase tracking-wider font-medium" style={{ color: catColor }}>{ep.category}</span></td></tr>
                          )}
                          <tr className={`border-t border-[var(--border-5)] ${ep.isLiability ? 'bg-[var(--status-fail-bg)]' : ''}`}>
                            <td className="px-4 py-1.5 font-medium text-[var(--text)]">
                              <span className="flex items-center gap-1.5">
                                {meta?.label ?? ep.endpoint}
                                {ep.isLiability && <span className="w-1.5 h-1.5 rounded-full bg-[var(--status-fail)] shrink-0" />}
                                {ep.stars && <span className="text-[var(--status-warn)] font-bold text-[10px]">{ep.stars}</span>}
                              </span>
                            </td>
                            <td className="text-right px-3 py-1.5 font-mono">{ep.scaffoldMean.toFixed(3)}</td>
                            <td className="text-right px-3 py-1.5 font-mono text-[var(--text2)]">{ep.restMean.toFixed(3)}</td>
                            <td className="px-3 py-1.5">
                              {(() => {
                                const isBad = meta?.safeDir === 'high' ? ep.delta < -0.01 : meta?.safeDir === 'low' ? ep.delta > 0.01 : false;
                                const isGood = meta?.safeDir === 'high' ? ep.delta > 0.01 : meta?.safeDir === 'low' ? ep.delta < -0.01 : false;
                                const deltaColor = isBad ? 'text-[var(--status-fail)]' : isGood ? 'text-[var(--status-pass)]' : 'text-[var(--text2)]';
                                return (
                                  <div className="flex items-center gap-1">
                                    <span className={`text-right font-mono text-[10px] w-12 shrink-0 ${deltaColor}`}>
                                      {ep.delta > 0 ? '+' : ''}{ep.delta.toFixed(3)}
                                    </span>
                                    <DeltaBar value={ep.delta} max={maxDelta} isBadDirection={isBad} />
                                  </div>
                                );
                              })()}
                            </td>
                            <td className="text-right px-3 py-1.5 font-mono">{(ep.fracAbove * 100).toFixed(0)}%</td>
                            <td className="text-right px-3 py-1.5 font-mono text-[var(--text2)]">{ep.p < 0.001 ? '<0.001' : ep.p.toFixed(3)}</td>
                          </tr>
                        </React.Fragment>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </div>
          )}

          {/* Mean-only ADMET table when hasAdmet is true but n < 3 / single scaffold */}
          {!activeReport && hasAdmet && meanOnlyRows.length > 0 && (
            <div className="overflow-x-auto">
              <div className="px-4 py-2 bg-[var(--bg)] border-b border-[var(--border-5)] text-[11px] text-[var(--text2)]">
                {scaffolds.length < 2
                  ? 'Single scaffold: mean only (comparative p-values require at least 2 scaffolds)'
                  : 'n < 3: mean only (Mann-Whitney p-values and liability enrichment require n ≥ 3)'}
              </div>
              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr className="bg-[var(--bg)]">
                    <th className="text-left px-4 py-2 font-medium text-[var(--text2)] text-[10px] uppercase tracking-wider">Endpoint</th>
                    <th className="text-right px-3 py-2 font-medium text-[var(--text2)] text-[10px] uppercase tracking-wider">Scaffold</th>
                    <th className="text-right px-3 py-2 font-medium text-[var(--text2)] text-[10px] uppercase tracking-wider">Rest</th>
                    <th className="text-center px-3 py-2 font-medium text-[var(--text2)] text-[10px] uppercase tracking-wider w-[100px]">Δ</th>
                    <th className="text-right px-3 py-2 font-medium text-[var(--text2)] text-[10px] uppercase tracking-wider">% &gt;0.5</th>
                    <th className="text-right px-3 py-2 font-medium text-[var(--text2)] text-[10px] uppercase tracking-wider">p (corr.)</th>
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    const cats = ['toxicity', 'absorption', 'distribution', 'metabolism', 'excretion'];
                    const sorted = [...meanOnlyRows].sort((a, b) => cats.indexOf(a.category) - cats.indexOf(b.category));
                    let lastCat = '';
                    return sorted.map(ep => {
                      const showCat = ep.category !== lastCat;
                      lastCat = ep.category;
                      const meta = ADMET_AI_PROPERTY_META[ep.endpoint];
                      const catColor = meta ? getAdmetAICategoryColor(meta.category) : 'var(--text2)';
                      const hasDelta = ep.scaffoldMean !== null && ep.restMean !== null;
                      const isBad = hasDelta && (meta?.safeDir === 'high' ? ep.delta < -0.01 : meta?.safeDir === 'low' ? ep.delta > 0.01 : false);
                      const isGood = hasDelta && (meta?.safeDir === 'high' ? ep.delta > 0.01 : meta?.safeDir === 'low' ? ep.delta < -0.01 : false);
                      const deltaColor = isBad ? 'text-[var(--status-fail)]' : isGood ? 'text-[var(--status-pass)]' : 'text-[var(--text2)]';
                      return (
                        <React.Fragment key={ep.endpoint}>
                          {showCat && (
                            <tr><td colSpan={6} className="px-4 pt-3 pb-1"><span className="text-[10px] uppercase tracking-wider font-medium" style={{ color: catColor }}>{ep.category}</span></td></tr>
                          )}
                          <tr className="border-t border-[var(--border-5)]">
                            <td className="px-4 py-1.5 font-medium text-[var(--text)]">{meta?.label ?? ep.endpoint}</td>
                            <td className="text-right px-3 py-1.5 font-mono tabular-nums">{ep.scaffoldMean !== null ? ep.scaffoldMean.toFixed(3) : '-'}</td>
                            <td className="text-right px-3 py-1.5 font-mono tabular-nums text-[var(--text2)]">{ep.restMean !== null ? ep.restMean.toFixed(3) : '-'}</td>
                            <td className="px-3 py-1.5">
                              {hasDelta ? (
                                <div className="flex items-center gap-1">
                                  <span className={`text-right font-mono tabular-nums text-[10px] w-12 shrink-0 ${deltaColor}`}>
                                    {ep.delta > 0 ? '+' : ''}{ep.delta.toFixed(3)}
                                  </span>
                                  <DeltaBar value={ep.delta} max={maxDelta} isBadDirection={isBad} />
                                </div>
                              ) : (
                                <div className="text-center text-[var(--text2)]">-</div>
                              )}
                            </td>
                            <td className="text-right px-3 py-1.5 font-mono tabular-nums">{ep.fracAbove !== null ? `${(ep.fracAbove * 100).toFixed(0)}%` : '-'}</td>
                            <td className="text-right px-3 py-1.5 font-mono tabular-nums text-[var(--text2)]">-</td>
                          </tr>
                        </React.Fragment>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </div>
          )}
          {!activeReport && !hasAdmet && (
            <div className="p-4 text-[12px] text-[var(--text2)]">
              Run ADMET predictions (ADMET tab) to see safety analysis for this scaffold.
            </div>
          )}

          {/* Members list */}
          <div className="border-t border-[var(--border-5)] p-4">
            <div className="text-[10px] uppercase tracking-wider text-[var(--text2)] font-medium mb-2">
              Compounds ({activeScaffold.count})
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-[300px] overflow-y-auto custom-scrollbar">
              {activeScaffold.molIndices.map(idx => (
                <MolCard
                  key={idx}
                  mol={molecules[idx]}
                  isSelected={selectedMolIdx === idx}
                  onClick={() => setSelectedMolIdx?.(selectedMolIdx === idx ? null : idx)}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === 'detail' && !activeScaffold && (
        <div className="text-center py-8 text-[var(--text2)] text-[13px]">
          Select a scaffold from the grid to see details.
        </div>
      )}

      {/* Methodology footnote */}
      <div className="flex items-center gap-2 pt-2 border-t border-[var(--border-5)] text-[10px] text-[var(--text2)] leading-relaxed">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 opacity-50"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
        <span>
          Murcko scaffold decomposition (RDKit.js).{' '}
          {hasStats
            ? `Two-tailed Mann-Whitney U, Bonferroni correction (${reports.length * availableEndpoints.length} tests). Liability: ≥80% above 0.5 AND corrected p < 0.05 (n≥3 only).`
            : hasAdmet ? 'Statistical tests require n≥3 per scaffold.' : ''
          }{' '}
          {hasAdmet && 'All predictions are computational.'}
        </span>
      </div>
    </div>
  );
}

export default React.memo(ScaffoldView);
