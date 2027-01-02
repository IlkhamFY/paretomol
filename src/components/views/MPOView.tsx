import React, { useState, useMemo } from 'react';
import type { Molecule } from '../../utils/types';
import { sigmoidDesirability } from '../../utils/mpo';
import { computeMpoScores, type MpoBand, type MpoComponentBreakdown } from '../../utils/mpoScore';

const ADMET_MPO_DEFS = [
  { key: 'hERG', label: 'hERG safe', invert: true },
  { key: 'AMES', label: 'AMES safe', invert: true },
  { key: 'DILI', label: 'DILI safe', invert: true },
  { key: 'ClinTox', label: 'ClinTox safe', invert: true },
  { key: 'QED', label: 'QED', invert: false },
] as const;

const ACTIVE_PILL_CLASS =
  'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]';

interface PropDesirability {
  idealMin: number;
  idealMax: number;
  acceptMin: number;
  acceptMax: number;
}

type EditablePropKey = 'MW' | 'LogP' | 'HBD' | 'HBA' | 'TPSA' | 'RotBonds';
type CnsPropKey = 'MW' | 'LogP' | 'LogD74' | 'TPSA' | 'HBD' | 'pKaBase';
type AnyPropKey = EditablePropKey | CnsPropKey;
type MPOProfile = Record<EditablePropKey, PropDesirability>;
type CurveType = 'linear' | 'sigmoid';
type ProfileKey = 'oral' | 'cns' | 'leadlike' | 'custom';

const CNS_WAGER_PROFILE: Record<CnsPropKey, PropDesirability> = {
  MW: { idealMin: 0, idealMax: 360, acceptMin: 0, acceptMax: 500 },
  LogP: { idealMin: -2, idealMax: 3.0, acceptMin: -4, acceptMax: 5.0 },
  LogD74: { idealMin: -2, idealMax: 2.0, acceptMin: -4, acceptMax: 4.0 },
  TPSA: { idealMin: 40, idealMax: 90, acceptMin: 20, acceptMax: 120 },
  HBD: { idealMin: 0, idealMax: 0.5, acceptMin: 0, acceptMax: 3.5 },
  pKaBase: { idealMin: 0, idealMax: 8.0, acceptMin: 0, acceptMax: 10.0 },
};

const CNS_PROP_KEYS: CnsPropKey[] = ['MW', 'LogP', 'LogD74', 'TPSA', 'HBD', 'pKaBase'];

const PROFILES: Record<ProfileKey, { label: string; desc: string; profile: MPOProfile }> = {
  oral: {
    label: 'Oral Drug',
    desc: 'Lipinski Ro5-based (MW ≤ 500, LogP ≤ 5, HBD ≤ 5, HBA ≤ 10)',
    profile: {
      MW: { idealMin: 150, idealMax: 400, acceptMin: 100, acceptMax: 500 },
      LogP: { idealMin: 0, idealMax: 3.5, acceptMin: -1, acceptMax: 5 },
      HBD: { idealMin: 0, idealMax: 3, acceptMin: 0, acceptMax: 5 },
      HBA: { idealMin: 0, idealMax: 7, acceptMin: 0, acceptMax: 10 },
      TPSA: { idealMin: 40, idealMax: 100, acceptMin: 20, acceptMax: 140 },
      RotBonds: { idealMin: 0, idealMax: 5, acceptMin: 0, acceptMax: 10 },
    },
  },
  cns: {
    label: 'CNS Drug',
    desc: 'Pfizer CNS MPO (Wager et al. 2010), arithmetic mean (0–100) matching the Table MPO column.',
    profile: {
      MW: { idealMin: 0, idealMax: 360, acceptMin: 0, acceptMax: 500 },
      LogP: { idealMin: -2, idealMax: 3.0, acceptMin: -4, acceptMax: 5.0 },
      HBD: { idealMin: 0, idealMax: 0.5, acceptMin: 0, acceptMax: 3.5 },
      HBA: { idealMin: 0, idealMax: 5, acceptMin: 0, acceptMax: 7 },
      TPSA: { idealMin: 40, idealMax: 90, acceptMin: 20, acceptMax: 120 },
      RotBonds: { idealMin: 0, idealMax: 4, acceptMin: 0, acceptMax: 8 },
    },
  },
  leadlike: {
    label: 'Lead-like',
    desc: 'Optimization headroom (MW ≤ 350, LogP ≤ 3.5)',
    profile: {
      MW: { idealMin: 120, idealMax: 280, acceptMin: 80, acceptMax: 350 },
      LogP: { idealMin: -1, idealMax: 2.5, acceptMin: -2, acceptMax: 3.5 },
      HBD: { idealMin: 0, idealMax: 2, acceptMin: 0, acceptMax: 4 },
      HBA: { idealMin: 0, idealMax: 5, acceptMin: 0, acceptMax: 8 },
      TPSA: { idealMin: 20, idealMax: 90, acceptMin: 0, acceptMax: 120 },
      RotBonds: { idealMin: 0, idealMax: 4, acceptMin: 0, acceptMax: 7 },
    },
  },
  custom: {
    label: 'Custom',
    desc: 'Edit ranges below to match your target profile',
    profile: {
      MW: { idealMin: 150, idealMax: 400, acceptMin: 100, acceptMax: 500 },
      LogP: { idealMin: 0, idealMax: 3.5, acceptMin: -1, acceptMax: 5 },
      HBD: { idealMin: 0, idealMax: 3, acceptMin: 0, acceptMax: 5 },
      HBA: { idealMin: 0, idealMax: 7, acceptMin: 0, acceptMax: 10 },
      TPSA: { idealMin: 40, idealMax: 100, acceptMin: 20, acceptMax: 140 },
      RotBonds: { idealMin: 0, idealMax: 5, acceptMin: 0, acceptMax: 10 },
    },
  },
};

const PROP_META: Record<AnyPropKey, { label: string; short: string; unit: string; step: number; min: number; max: number }> = {
  MW: { label: 'Molecular Weight', short: 'MW', unit: 'Da', step: 10, min: 50, max: 1000 },
  LogP: { label: 'LogP', short: 'LogP', unit: '', step: 0.5, min: -5, max: 10 },
  LogD74: { label: 'LogD7.4 (est.)', short: 'LogD7.4', unit: '', step: 0.5, min: -5, max: 10 },
  HBD: { label: 'H-Bond Donors', short: 'HBD', unit: '', step: 1, min: 0, max: 15 },
  HBA: { label: 'H-Bond Acceptors', short: 'HBA', unit: '', step: 1, min: 0, max: 20 },
  TPSA: { label: 'TPSA', short: 'TPSA', unit: 'Å²', step: 5, min: 0, max: 250 },
  RotBonds: { label: 'Rotatable Bonds', short: 'RotB', unit: '', step: 1, min: 0, max: 20 },
  pKaBase: { label: 'pKa (base)', short: 'pKa', unit: '', step: 0.5, min: 0, max: 14 },
};

const PROP_KEYS: EditablePropKey[] = ['MW', 'LogP', 'HBD', 'HBA', 'TPSA', 'RotBonds'];

function linearDesirability(value: number, d: PropDesirability): number {
  if (value < d.acceptMin || value > d.acceptMax) return 0;
  if (value >= d.idealMin && value <= d.idealMax) return 1;
  if (value < d.idealMin) {
    const range = d.idealMin - d.acceptMin;
    return range <= 0 ? 1 : (value - d.acceptMin) / range;
  }
  const range = d.acceptMax - d.idealMax;
  return range <= 0 ? 1 : (d.acceptMax - value) / range;
}

function evalSigmoidDesirability(value: number, d: PropDesirability): number {
  return Math.min(1, Math.max(0, sigmoidDesirability(value, d)));
}

function desirability(value: number, d: PropDesirability, curveType: CurveType = 'linear'): number {
  return curveType === 'sigmoid' ? evalSigmoidDesirability(value, d) : linearDesirability(value, d);
}

function geometricMean(values: number[]): number {
  if (values.length === 0) return 0;
  const product = values.reduce((acc, v) => acc * Math.max(v, 0.01), 1);
  return Math.pow(product, 1 / values.length);
}

function dTone(d: number): { fg: string; bg: string; border: string } {
  if (d >= 0.8) {
    return { fg: 'var(--status-pass)', bg: 'var(--status-pass-bg)', border: 'rgba(74, 222, 128, 0.35)' };
  }
  if (d >= 0.5) {
    return { fg: 'var(--status-warn)', bg: 'var(--status-warn-bg)', border: 'rgba(229, 185, 111, 0.35)' };
  }
  return { fg: 'var(--status-fail)', bg: 'var(--status-fail-bg)', border: 'rgba(224, 112, 112, 0.35)' };
}

function bandTone(band: MpoBand): { fg: string; bg: string; border: string } {
  if (band === 'pass') {
    return { fg: 'var(--status-pass)', bg: 'var(--status-pass-bg)', border: 'rgba(74, 222, 128, 0.35)' };
  }
  if (band === 'warn') {
    return { fg: 'var(--status-warn)', bg: 'var(--status-warn-bg)', border: 'rgba(229, 185, 111, 0.35)' };
  }
  if (band === 'fail') {
    return { fg: 'var(--status-fail)', bg: 'var(--status-fail-bg)', border: 'rgba(224, 112, 112, 0.35)' };
  }
  return { fg: 'var(--text2)', bg: 'var(--surface)', border: 'var(--border-10)' };
}

function dColor(d: number): string {
  return dTone(d).fg;
}

function fmtVal(val: number | null | undefined, key: AnyPropKey): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '-';
  if (key === 'HBD' || key === 'HBA' || key === 'RotBonds') return String(Math.round(val));
  if (key === 'MW') return val.toFixed(1);
  return val.toFixed(2);
}

function DesirCurve({
  d,
  value,
  profile,
  curveType = 'linear',
  missingValue = false,
}: {
  d: number;
  value: number;
  profile: PropDesirability;
  curveType?: CurveType;
  missingValue?: boolean;
}) {
  const { acceptMin, idealMin, idealMax, acceptMax } = profile;
  const totalRange = acceptMax - acceptMin;
  const pad = totalRange * 0.12;
  const lo = acceptMin - pad;
  const hi = acceptMax + pad;
  const w = 120;
  const h = 28;
  const py = 4;
  const px = 4;
  const plotW = w - px * 2;
  const plotH = h - py * 2;

  const toX = (v: number) => px + ((v - lo) / (hi - lo)) * plotW;
  const toY = (dv: number) => py + (1 - dv) * plotH;

  let pathD: string;
  let fillD: string;

  if (curveType === 'sigmoid') {
    const numPoints = 50;
    const curvePoints: Array<[number, number]> = [];
    for (let i = 0; i <= numPoints; i++) {
      const xVal = lo + (hi - lo) * (i / numPoints);
      const dVal = evalSigmoidDesirability(xVal, profile);
      curvePoints.push([toX(xVal), toY(dVal)]);
    }
    pathD = curvePoints.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    fillD = pathD + ` L${toX(hi).toFixed(1)},${toY(0).toFixed(1)} L${toX(lo).toFixed(1)},${toY(0).toFixed(1)} Z`;
  } else {
    const points = [
      [toX(lo), toY(0)],
      [toX(acceptMin), toY(0)],
      [toX(idealMin), toY(1)],
      [toX(idealMax), toY(1)],
      [toX(acceptMax), toY(0)],
      [toX(hi), toY(0)],
    ];
    pathD = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const fillPoints = [
      [toX(acceptMin), toY(0)],
      [toX(idealMin), toY(1)],
      [toX(idealMax), toY(1)],
      [toX(acceptMax), toY(0)],
    ];
    fillD =
      fillPoints.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ') +
      ` L${toX(acceptMax).toFixed(1)},${toY(0).toFixed(1)} L${toX(acceptMin).toFixed(1)},${toY(0).toFixed(1)} Z`;
  }

  const markerVal = missingValue ? (idealMin + idealMax) / 2 : value;
  const mx = toX(Math.max(lo, Math.min(hi, markerVal)));
  const my = toY(d);
  const col = dColor(d);

  return (
    <svg width="100%" height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid meet" className="block max-w-[120px]">
      <path d={fillD} fill="rgba(95, 115, 103, 0.14)" />
      <path d={pathD} fill="none" stroke="var(--border-20)" strokeWidth="1" />
      <line x1={toX(idealMin)} y1={toY(1)} x2={toX(idealMax)} y2={toY(1)} stroke="var(--status-pass)" strokeOpacity="0.45" strokeWidth="2" />
      {!missingValue && (
        <>
          <line x1={mx} y1={toY(0)} x2={mx} y2={my} stroke={col} strokeWidth="1" strokeDasharray="2,2" opacity="0.6" />
          <circle cx={mx} cy={my} r="3.5" fill={col} stroke="var(--bg)" strokeWidth="1" />
        </>
      )}
      {missingValue && <circle cx={mx} cy={my} r="3" fill="var(--bg)" stroke={col} strokeWidth="1.5" />}
    </svg>
  );
}

interface ScoredItem {
  idx: number;
  mol: Molecule;
  perProp: Partial<Record<AnyPropKey, number>>;
  propValues: Partial<Record<AnyPropKey, number | null>>;
  admetD: Record<string, number>;
  mpo: number;
  cnsScore: number | null;
  cnsBand: MpoBand | null;
  cnsComponents: MpoComponentBreakdown[] | null;
  worstKey: AnyPropKey;
  worstD: number;
}

function MPOView({
  molecules,
  selectedMolIdx,
  setSelectedMolIdx,
}: {
  molecules: Molecule[];
  selectedMolIdx?: number | null;
  setSelectedMolIdx?: (idx: number | null) => void;
}) {
  const [profileName, setProfileName] = useState<ProfileKey>('oral');
  const [customProfile, setCustomProfile] = useState<MPOProfile>({ ...PROFILES.custom.profile });
  const [showRangeEditor, setShowRangeEditor] = useState(false);
  const [sortBy, setSortBy] = useState<'mpo' | AnyPropKey>('mpo');
  const [curveType, setCurveType] = useState<CurveType>('linear');
  const [includeAdmet, setIncludeAdmet] = useState(false);

  const isCns = profileName === 'cns';
  const activePropKeys: AnyPropKey[] = isCns ? CNS_PROP_KEYS : PROP_KEYS;

  const admetPresent = useMemo(
    () => molecules.some((m) => m.customProps && ADMET_MPO_DEFS.some((d) => m.customProps[d.key] != null)),
    [molecules],
  );

  const activeProfile: MPOProfile = profileName === 'custom' ? customProfile : PROFILES[profileName].profile;

  const selectProfile = (name: ProfileKey) => {
    setProfileName(name);
    if (name !== 'custom') setCustomProfile({ ...PROFILES[name].profile });
    const nextKeys: AnyPropKey[] = name === 'cns' ? CNS_PROP_KEYS : PROP_KEYS;
    if (sortBy !== 'mpo' && !nextKeys.includes(sortBy)) {
      setSortBy('mpo');
    }
  };

  const updateBoundary = (prop: EditablePropKey, field: keyof PropDesirability, raw: string) => {
    const val = parseFloat(raw);
    if (isNaN(val)) return;
    setCustomProfile((prev) => ({ ...prev, [prop]: { ...prev[prop], [field]: val } }));
    setProfileName('custom');
  };

  const scored = useMemo<ScoredItem[]>(() => {
    if (isCns) {
      const cnsResults = computeMpoScores(molecules, 'cns', []);
      const items: ScoredItem[] = molecules.map((mol, idx) => {
        const res = cnsResults[idx];
        const perProp: Partial<Record<AnyPropKey, number>> = {};
        const propValues: Partial<Record<AnyPropKey, number | null>> = {};
        let worstKey: AnyPropKey = 'MW';
        let worstD = 2;

        res.components.forEach((comp) => {
          const k = comp.key as CnsPropKey;
          const d = comp.desirability ?? 0;
          perProp[k] = d;
          propValues[k] = comp.value;
          if (d < worstD) {
            worstD = d;
            worstKey = k;
          }
        });

        const score100 = res.score ?? 0;
        return {
          idx,
          mol,
          perProp,
          propValues,
          admetD: {},
          mpo: score100 / 100,
          cnsScore: res.score,
          cnsBand: res.band,
          cnsComponents: res.components,
          worstKey,
          worstD,
        };
      });

      if (sortBy === 'mpo') {
        items.sort((a, b) => (b.cnsScore ?? -1) - (a.cnsScore ?? -1));
      } else {
        items.sort((a, b) => (a.perProp[sortBy] ?? 0) - (b.perProp[sortBy] ?? 0));
      }
      return items;
    }

    const items: ScoredItem[] = molecules.map((mol, idx) => {
      const perProp: Partial<Record<AnyPropKey, number>> = {};
      const propValues: Partial<Record<AnyPropKey, number | null>> = {};
      let worstKey: AnyPropKey = 'MW';
      let worstD = 2;
      PROP_KEYS.forEach((k) => {
        const val = mol.props[k];
        const d = desirability(val, activeProfile[k], curveType);
        perProp[k] = d;
        propValues[k] = val;
        if (d < worstD) {
          worstD = d;
          worstKey = k;
        }
      });

      const admetD: Record<string, number> = {};
      if (includeAdmet && mol.customProps) {
        ADMET_MPO_DEFS.forEach(({ key, invert }) => {
          const raw = mol.customProps[key];
          if (raw != null) {
            admetD[key] = invert ? 1 - raw : raw;
          }
        });
      }

      const mpo = geometricMean([...(Object.values(perProp) as number[]), ...Object.values(admetD)]);
      return {
        idx,
        mol,
        perProp,
        propValues,
        admetD,
        mpo,
        cnsScore: null,
        cnsBand: null,
        cnsComponents: null,
        worstKey,
        worstD,
      };
    });

    if (sortBy === 'mpo') {
      items.sort((a, b) => b.mpo - a.mpo);
    } else {
      items.sort((a, b) => (a.perProp[sortBy] ?? 0) - (b.perProp[sortBy] ?? 0));
    }
    return items;
  }, [molecules, isCns, activeProfile, sortBy, curveType, includeAdmet]);

  const effectiveCurveType: CurveType = isCns ? 'sigmoid' : curveType;

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-[14px] font-medium text-[var(--text-heading)]">MPO Desirability Scoring</h3>
        <p className="text-[12px] text-[var(--text2)] mt-0.5">{PROFILES[profileName].desc}</p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-[var(--bg)] border border-[var(--border-10)] overflow-x-auto max-w-full">
          {(Object.entries(PROFILES) as [ProfileKey, (typeof PROFILES)[ProfileKey]][]).map(([name, def]) => (
            <button
              key={name}
              type="button"
              onClick={() => selectProfile(name)}
              title={def.desc}
              className={`h-7 px-2.5 rounded-md text-[11px] font-medium transition-all whitespace-nowrap ${
                profileName === name
                  ? ACTIVE_PILL_CLASS
                  : 'text-[var(--text2)] hover:text-[var(--text)]'
              }`}
            >
              {def.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {admetPresent && !isCns && (
            <button
              type="button"
              onClick={() => setIncludeAdmet((v) => !v)}
              title="Include hERG/AMES/DILI/QED desirability in the MPO geometric mean"
              className={`h-7 px-2.5 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap ${
                includeAdmet
                  ? 'bg-accent/20 text-[var(--accent-fg)] border-accent/30'
                  : 'bg-[var(--bg)] text-[var(--text2)] border-[var(--border-10)] hover:text-[var(--text)]'
              }`}
            >
              + ADMET
            </button>
          )}

          {!isCns ? (
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-[var(--bg)] border border-[var(--border-10)]">
              {(['linear', 'sigmoid'] as const).map((ct) => (
                <button
                  key={ct}
                  type="button"
                  onClick={() => setCurveType(ct)}
                  className={`h-7 px-2.5 rounded-md text-[11px] font-medium transition-all whitespace-nowrap ${
                    curveType === ct
                      ? ACTIVE_PILL_CLASS
                      : 'text-[var(--text2)] hover:text-[var(--text)]'
                  }`}
                >
                  {ct === 'linear' ? 'Linear' : 'Sigmoid'}
                </button>
              ))}
            </div>
          ) : (
            <span className="h-7 px-2.5 rounded-md inline-flex items-center text-[10px] font-mono border border-accent/30 bg-accent/10 text-[var(--accent-fg)] whitespace-nowrap">
              Wager 2010 Sigmoid
            </span>
          )}

          <button
            type="button"
            onClick={() => setShowRangeEditor((p) => !p)}
            className="h-7 px-2.5 rounded-md border border-[var(--border-10)] bg-[var(--surface2)] text-[11px] font-medium text-[var(--text)] hover:text-[var(--text-heading)] hover:border-[var(--border-20)] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            Ranges
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className={`transition-transform ${showRangeEditor ? 'rotate-180' : ''}`}
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        </div>
      </div>

      {showRangeEditor && isCns && (
        <div className="border border-[var(--border-5)] rounded-lg overflow-hidden bg-[var(--surface)]">
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full min-w-[460px] border-collapse">
              <thead>
                <tr className="text-[10px] font-medium text-[var(--text2)] bg-[var(--bg)] border-b border-[var(--border-5)]">
                  <th className="px-3 py-2 text-left">Parameter (Wager et al. 2010)</th>
                  <th className="px-2 py-2 text-center w-24">Accept min</th>
                  <th className="px-2 py-2 text-center w-24 text-[var(--accent-fg)]">Ideal min</th>
                  <th className="px-2 py-2 text-center w-24 text-[var(--accent-fg)]">Ideal max</th>
                  <th className="px-3 py-2 text-center w-24">Accept max</th>
                </tr>
              </thead>
              <tbody>
                {CNS_PROP_KEYS.map((key) => {
                  const meta = PROP_META[key];
                  const vals = CNS_WAGER_PROFILE[key];
                  return (
                    <tr key={key} className="border-t border-[var(--border-5)]">
                      <td className="px-3 py-2">
                        <div className="text-[12px] text-[var(--text)]">{meta.label}</div>
                        {meta.unit && <div className="text-[10px] text-[var(--text2)]">{meta.unit}</div>}
                      </td>
                      {(['acceptMin', 'idealMin', 'idealMax', 'acceptMax'] as const).map((field) => (
                        <td
                          key={field}
                          className={`px-2 py-2 text-center text-[12px] font-mono tabular-nums ${
                            field === 'idealMin' || field === 'idealMax'
                              ? 'text-[var(--accent-fg)]'
                              : 'text-[var(--text2)]'
                          }`}
                        >
                          {vals[field]}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="px-3 py-2 border-t border-[var(--border-5)] bg-[var(--bg)] text-[10px] text-[var(--text2)]">
            Fixed canonical Pfizer CNS MPO thresholds. Switch to Custom to edit ranges. Missing LogD7.4 falls back to LogP; neutral/acidic molecules with no basic pKa receive d = 1.00.
          </div>
        </div>
      )}

      {showRangeEditor && !isCns && (
        <div className="border border-[var(--border-5)] rounded-lg overflow-hidden bg-[var(--surface)]">
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full min-w-[460px] border-collapse">
              <thead>
                <tr className="text-[10px] font-medium text-[var(--text2)] bg-[var(--bg)] border-b border-[var(--border-5)]">
                  <th className="px-3 py-2 text-left">Property</th>
                  <th className="px-2 py-2 text-center w-24">Accept min</th>
                  <th className="px-2 py-2 text-center w-24 text-[var(--accent-fg)]">Ideal min</th>
                  <th className="px-2 py-2 text-center w-24 text-[var(--accent-fg)]">Ideal max</th>
                  <th className="px-3 py-2 text-center w-24">Accept max</th>
                </tr>
              </thead>
              <tbody>
                {PROP_KEYS.map((key) => {
                  const meta = PROP_META[key];
                  const vals = activeProfile[key];
                  return (
                    <tr key={key} className="border-t border-[var(--border-5)]">
                      <td className="px-3 py-2">
                        <div className="text-[12px] text-[var(--text)]">{meta.label}</div>
                        {meta.unit && <div className="text-[10px] text-[var(--text2)]">{meta.unit}</div>}
                      </td>
                      {(['acceptMin', 'idealMin', 'idealMax', 'acceptMax'] as const).map((field) => (
                        <td key={field} className="px-2 py-2 text-center">
                          <input
                            type="number"
                            value={vals[field]}
                            step={meta.step}
                            min={meta.min}
                            max={meta.max}
                            onChange={(e) => updateBoundary(key, field, e.target.value)}
                            className={`w-20 text-center text-[12px] font-mono tabular-nums rounded-md h-7 px-2 border bg-[var(--bg)] outline-none focus:border-accent/60 transition-colors ${
                              field === 'idealMin' || field === 'idealMax'
                                ? 'border-accent/30 text-[var(--accent-fg)]'
                                : 'border-[var(--border-10)] text-[var(--text2)]'
                            }`}
                          />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-4 px-3 py-2 border-t border-[var(--border-5)] bg-[var(--bg)]">
            {[
              { color: 'var(--status-pass)', label: 'Ideal (d = 1.0)' },
              {
                color: 'var(--status-warn)',
                label: curveType === 'sigmoid' ? 'Transition (sigmoid)' : 'Acceptable (linear 0–1)',
              },
              { color: 'var(--status-fail)', label: 'Unacceptable (d = 0)' },
            ].map((z) => (
              <div key={z.label} className="flex items-center gap-1.5 text-[10px] text-[var(--text2)]">
                <div className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: z.color, opacity: 0.7 }} />
                {z.label}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center gap-1.5 text-[11px] flex-wrap">
        <span className="text-[var(--text2)] mr-1">Sort by:</span>
        <button
          type="button"
          onClick={() => setSortBy('mpo')}
          className={`h-7 px-2.5 rounded-md transition-colors ${
            sortBy === 'mpo'
              ? 'bg-accent/20 text-[var(--accent-fg)] font-medium'
              : 'text-[var(--text2)] hover:text-[var(--text)] hover:bg-[var(--surface)]'
          }`}
        >
          MPO score
        </button>
        {activePropKeys.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setSortBy(k)}
            className={`h-7 px-2 rounded-md transition-colors ${
              sortBy === k
                ? 'bg-accent/20 text-[var(--accent-fg)] font-medium'
                : 'text-[var(--text2)] hover:text-[var(--text)] hover:bg-[var(--surface)]'
            }`}
          >
            {PROP_META[k].short}
          </button>
        ))}
      </div>

      <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1 custom-scrollbar">
        {scored.map((r, ri) => {
          const mpoTone = isCns && r.cnsBand ? bandTone(r.cnsBand) : dTone(r.mpo);
          const mpoCol = mpoTone.fg;
          const isSelected = selectedMolIdx === r.idx;
          const getProfile = (k: AnyPropKey): PropDesirability =>
            isCns ? CNS_WAGER_PROFILE[k as CnsPropKey] : activeProfile[k as EditablePropKey];

          return (
            <div
              key={r.idx}
              className={`rounded-md border transition-colors cursor-pointer ${
                isSelected
                  ? 'border-[var(--accent)] bg-accent/10'
                  : r.mol.paretoRank === 1
                    ? 'border-accent/20 bg-accent/5 hover:bg-accent/10'
                    : 'border-[var(--border-5)] bg-[var(--bg)] hover:bg-[var(--surface)]'
              }`}
              onClick={() => setSelectedMolIdx?.(isSelected ? null : r.idx)}
            >
              <div className="flex items-center gap-3 p-3">
                <div className="font-mono tabular-nums text-[11px] text-[var(--text2)] w-6 text-center shrink-0">
                  #{ri + 1}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-[13px] font-medium text-[var(--text-heading)] truncate">
                      {r.mol.name.replace(/_/g, ' ')}
                    </span>
                    {r.mol.paretoRank === 1 && (
                      <span className="shrink-0 text-[9px] font-medium text-[var(--status-pass)] bg-[var(--status-pass-bg)] px-1 py-0.5 rounded">
                        P
                      </span>
                    )}
                    {r.worstD < 0.5 && (() => {
                      const wt = dTone(r.worstD);
                      return (
                        <span
                          className="text-[10px] px-1.5 py-0 rounded-full shrink-0"
                          style={{
                            color: wt.fg,
                            backgroundColor: wt.bg,
                            border: `1px solid ${wt.border}`,
                          }}
                        >
                          ↓ {PROP_META[r.worstKey].short}
                        </span>
                      );
                    })()}
                  </div>

                  <div className="flex sm:hidden gap-1 flex-wrap">
                    {activePropKeys.map((k) => {
                      const d = r.perProp[k] ?? 0;
                      const dt = dTone(d);
                      return (
                        <span
                          key={k}
                          className="text-[9px] tabular-nums px-1.5 py-0.5 rounded"
                          style={{ color: dt.fg, backgroundColor: dt.bg }}
                        >
                          {PROP_META[k].short} {d.toFixed(1)}
                        </span>
                      );
                    })}
                  </div>

                  <div className="hidden sm:grid grid-cols-6 gap-1.5 mt-1 min-w-0">
                    {activePropKeys.map((k) => {
                      const d = r.perProp[k] ?? 0;
                      const rawVal = r.propValues[k];
                      const missingVal = rawVal === null || rawVal === undefined;
                      const isWorst = k === r.worstKey && r.worstD < 0.8;
                      const valLabel = missingVal && k === 'pKaBase' ? 'none (neutral/acidic)' : fmtVal(rawVal, k);
                      return (
                        <div
                          key={k}
                          className={`flex flex-col items-center min-w-0 ${isWorst ? 'opacity-100' : 'opacity-80'}`}
                          title={`${PROP_META[k].label}: ${valLabel} → d=${d.toFixed(2)}`}
                        >
                          <DesirCurve
                            d={d}
                            value={rawVal ?? 0}
                            profile={getProfile(k)}
                            curveType={effectiveCurveType}
                            missingValue={missingVal}
                          />
                          <span
                            className="text-[9px] text-[var(--text2)]"
                            style={isWorst ? { color: dColor(d), fontWeight: 500 } : undefined}
                          >
                            {PROP_META[k].short}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col items-end shrink-0 pl-2">
                  {isCns && r.cnsScore !== null ? (
                    <>
                      <div className="flex items-baseline gap-0.5 leading-tight">
                        <span className="text-[18px] font-bold font-mono tabular-nums" style={{ color: mpoCol }}>
                          {Math.round(r.cnsScore)}
                        </span>
                        <span className="text-[10px] font-mono tabular-nums text-[var(--text2)]">/100</span>
                      </div>
                      <div className="w-16 h-1.5 bg-[var(--border-5)] rounded-full overflow-hidden mt-1">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{ width: `${Math.max(r.cnsScore, r.cnsScore > 0 ? 4 : 0)}%`, backgroundColor: mpoCol }}
                        />
                      </div>
                      <span className="text-[9px] font-mono tabular-nums text-[var(--text2)] mt-0.5">
                        {((r.cnsScore / 100) * 6).toFixed(2)}/6
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-[18px] font-bold font-mono tabular-nums leading-tight" style={{ color: mpoCol }}>
                        {r.mpo.toFixed(2)}
                      </span>
                      <div className="w-16 h-1.5 bg-[var(--border-5)] rounded-full overflow-hidden mt-1">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{ width: `${Math.max(r.mpo * 100, r.mpo > 0 ? 4 : 0)}%`, backgroundColor: mpoCol }}
                        />
                      </div>
                      <span className="text-[9px] text-[var(--text2)] mt-0.5">MPO</span>
                    </>
                  )}
                </div>
              </div>

              {isSelected && (
                <div className="px-3 pb-3 border-t border-[var(--border-5)]">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-2">
                    {activePropKeys.map((k) => {
                      const rawVal = r.propValues[k];
                      const missingVal = rawVal === null || rawVal === undefined;
                      const d = r.perProp[k] ?? 0;
                      const tone = dTone(d);
                      const col = tone.fg;
                      const ap = getProfile(k);
                      const isWorst = k === r.worstKey;
                      const usedLogPFallback =
                        isCns && k === 'LogD74' && (r.mol.props.LogD74 === undefined || r.mol.props.LogD74 === null);
                      return (
                        <div
                          key={k}
                          className={`flex flex-col gap-1 p-2.5 rounded border ${
                            isWorst && r.worstD < 0.5
                              ? 'border-status-fail/30 bg-[var(--status-fail-bg)]'
                              : 'border-[var(--border-5)] bg-[var(--surface)]'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] text-[var(--text2)]">{PROP_META[k].label}</span>
                            {isWorst && r.worstD < 0.5 && (
                              <span className="text-[9px] px-1 rounded" style={{ color: tone.fg, backgroundColor: tone.bg }}>
                                bottleneck
                              </span>
                            )}
                          </div>
                          <div className="text-[14px] font-mono tabular-nums font-medium text-[var(--text-heading)]">
                            {missingVal && k === 'pKaBase' ? (
                              <span className="text-[12px] font-sans text-[var(--text2)]">No basic center</span>
                            ) : (
                              <>
                                {fmtVal(rawVal, k)}
                                {PROP_META[k].unit && (
                                  <span className="text-[10px] text-[var(--text2)] ml-0.5">{PROP_META[k].unit}</span>
                                )}
                                {usedLogPFallback && <span className="text-[9px] text-[var(--text2)] ml-1">(LogP)</span>}
                              </>
                            )}
                          </div>
                          <DesirCurve
                            d={d}
                            value={rawVal ?? 0}
                            profile={ap}
                            curveType={effectiveCurveType}
                            missingValue={missingVal}
                          />
                          <div className="flex items-center justify-between">
                            <span className="text-[9px] text-text2/60 tabular-nums">
                              ideal [{ap.idealMin}–{ap.idealMax}]
                            </span>
                            <span className="text-[11px] font-mono tabular-nums font-medium" style={{ color: col }}>
                              d = {d.toFixed(2)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {Object.keys(r.admetD).length > 0 && (
                    <div className="mt-3 pt-3 border-t border-[var(--border-5)]">
                      <div className="text-[10px] font-medium text-[var(--text2)] mb-2">ADMET Safety</div>
                      <div className="flex flex-wrap gap-2">
                        {ADMET_MPO_DEFS.map(({ key, label }) => {
                          const d = r.admetD[key];
                          if (d == null) return null;
                          const tone = dTone(d);
                          const col = tone.fg;
                          const raw = r.mol.customProps?.[key];
                          return (
                            <div
                              key={key}
                              className="flex flex-col items-center px-2 py-1 rounded border text-center"
                              style={{ borderColor: tone.border, backgroundColor: tone.bg }}
                            >
                              <span className="text-[9px] text-[var(--text2)]">{label}</span>
                              <span className="text-[13px] font-mono tabular-nums font-medium" style={{ color: col }}>
                                {d.toFixed(2)}
                              </span>
                              {typeof raw === 'number' && (
                                <span className="text-[9px] tabular-nums text-text2/70">{raw.toFixed(2)}</span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {scored.length > 0 && (
        <div>
          <div className="text-[11px] text-[var(--text2)] mb-2 font-medium">
            {isCns ? 'Pfizer CNS MPO distribution (0–100)' : 'MPO distribution (0–1)'}
          </div>
          <div className="flex items-end gap-1.5 h-16 overflow-x-auto custom-scrollbar pb-0.5">
            {scored.map((r) => {
              const col = isCns && r.cnsBand ? bandTone(r.cnsBand).fg : dColor(r.mpo);
              const isSel = selectedMolIdx === r.idx;
              const cleanName = r.mol.name.replace(/_/g, ' ');
              const titleText =
                isCns && r.cnsScore !== null
                  ? `${cleanName}: ${r.cnsScore.toFixed(1)}/100 (${((r.cnsScore / 100) * 6).toFixed(2)}/6)`
                  : `${cleanName}: ${r.mpo.toFixed(3)}`;
              return (
                <div
                  key={r.idx}
                  className="flex flex-col items-center gap-0.5 cursor-pointer flex-1 min-w-[28px] max-w-[72px]"
                  title={titleText}
                  onClick={() => setSelectedMolIdx?.(isSel ? null : r.idx)}
                >
                  <div className="w-full flex items-end" style={{ height: '50px' }}>
                    <div
                      className={`w-full rounded-sm transition-all duration-300 ${isSel ? 'ring-1 ring-white/40' : ''}`}
                      style={{
                        height: `${Math.max(r.mpo * 100, 4)}%`,
                        backgroundColor: col,
                        opacity: isSel ? 1 : 0.72,
                      }}
                    />
                  </div>
                  <span
                    className="text-[9px] truncate w-full text-center"
                    style={{ color: isSel ? 'var(--text-heading)' : 'var(--text2)' }}
                  >
                    {cleanName}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="text-[10px] text-text2/60 border-t border-[var(--border-5)] pt-3">
        {isCns ? (
          <>
            Score = Pfizer CNS MPO (Wager et al. 2010), arithmetic mean of 6 sigmoid desirability functions (MW, LogP, LogD7.4, TPSA, HBD, basic pKa), scaled 0–100 to match the Table MPO column. Green ≥ 70 · Yellow ≥ 45 · Red &lt; 45.
          </>
        ) : (
          <>
            Score = geometric mean of {includeAdmet && admetPresent ? '6 physicochemical + ADMET safety' : '6'} {curveType === 'sigmoid' ? 'sigmoid' : 'linear'} desirability functions (d floored at 0.01). Green ≥ 0.8 · Yellow ≥ 0.5 · Red &lt; 0.5. Bottleneck = lowest individual desirability.
            {!admetPresent && ' Run ADMET predictions to unlock "+ ADMET" scoring.'}
          </>
        )}
      </div>
    </div>
  );
}

export default React.memo(MPOView);
