import React, { useState, useMemo } from 'react';
import type { Molecule } from '../../utils/types';
import { getMolSvg } from '../../utils/chem';
import { inferObjectiveDirection } from '../../utils/objectives';
import { ADMET_AI_PROPERTY_META } from '../../utils/admetAI';
import { labelFor } from '../../utils/propertyLabels';

function formatObjectiveLabel(key: string): string {
  return ADMET_AI_PROPERTY_META[key]?.label ?? labelFor(key).replace(/_/g, ' ');
}

const ADMET_SCORE_DEFS = [
  { key: 'hERG', label: 'hERG', desc: 'Cardiac toxicity (lower = safer)', invert: false },
  { key: 'AMES', label: 'AMES', desc: 'Mutagenicity (lower = safer)', invert: false },
  { key: 'DILI', label: 'DILI', desc: 'Liver injury (lower = safer)', invert: false },
  { key: 'ClinTox', label: 'ClinTox', desc: 'Clinical toxicity (lower = safer)', invert: false },
  { key: 'QED', label: 'QED', desc: 'Drug-likeness (higher = better)', invert: true },
] as const;

const ADMET_KEYS = new Set<string>(ADMET_SCORE_DEFS.map((d) => d.key));

const PROFILES = {
  balanced: {
    label: 'Balanced',
    desc: 'Equal emphasis on all properties',
    weights: { MW: 0.2, LogP: 0.2, HBD: 0.15, HBA: 0.15, TPSA: 0.2, RotBonds: 0.1 },
  },
  cns: {
    label: 'CNS',
    desc: 'Favors brain-penetrant molecules',
    weights: { MW: 0.25, LogP: 0.3, HBD: 0.2, HBA: 0.1, TPSA: 0.1, RotBonds: 0.05 },
  },
  oral: {
    label: 'Oral',
    desc: 'Optimized for oral bioavailability',
    weights: { MW: 0.1, LogP: 0.2, HBD: 0.2, HBA: 0.2, TPSA: 0.2, RotBonds: 0.1 },
  },
  custom: {
    label: 'Custom',
    desc: 'Manually adjust all weights',
    weights: { MW: 0, LogP: 0, HBD: 0, HBA: 0, TPSA: 0, RotBonds: 0 },
  },
} as const;

type ProfileKey = keyof typeof PROFILES;
type Weights = Record<keyof typeof PROFILES['balanced']['weights'], number>;

const PROP_SHORT: Record<string, string> = {
  MW: 'MW',
  LogP: 'LogP',
  HBD: 'HBD',
  HBA: 'HBA',
  TPSA: 'TPSA',
  RotBonds: 'RotB',
};

const PROP_UNIT: Record<string, string> = {
  MW: 'Da',
  LogP: '',
  HBD: '',
  HBA: '',
  TPSA: 'Å²',
  RotBonds: '',
};

const ACTIVE_PILL_CLASS =
  'bg-[var(--surface2)] text-[var(--text-heading)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.28)]';

const SLIDER_CLASS =
  'w-full h-1 appearance-none rounded-full bg-[var(--border-10)] cursor-pointer ' +
  '[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 ' +
  '[&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[var(--accent-fg)] ' +
  '[&::-webkit-slider-thumb]:border-0 [&::-webkit-slider-thumb]:cursor-pointer ' +
  '[&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:rounded-full ' +
  '[&::-moz-range-thumb]:bg-[var(--accent-fg)] [&::-moz-range-thumb]:border-0';

function themedSvg(svg: string): string {
  const wMatch = svg.match(/width='(\d+)px'/);
  const hMatch = svg.match(/height='(\d+)px'/);
  const w = wMatch ? wMatch[1] : '200';
  const h = hMatch ? hMatch[1] : '150';
  return svg
    .replace(/width='[^']*'/, `width='100%'`)
    .replace(/height='[^']*'/, `height='100%'`)
    .replace(/<svg /, `<svg viewBox='0 0 ${w} ${h}' `);
}

function zeroMap(keys: string[]): Record<string, number> {
  return Object.fromEntries(keys.map((k) => [k, 0]));
}

function ScoringView({
  molecules,
  selectedMolIdx,
  setSelectedMolIdx,
}: {
  molecules: Molecule[];
  selectedMolIdx?: number | null;
  setSelectedMolIdx?: (idx: number | null) => void;
}) {
  const [profile, setProfile] = useState<ProfileKey>('balanced');
  const [weights, setWeights] = useState<Weights>({ ...PROFILES.balanced.weights });
  const [showWeights, setShowWeights] = useState(false);
  const [admetWeights, setAdmetWeights] = useState<Record<string, number>>(() =>
    zeroMap(ADMET_SCORE_DEFS.map((d) => d.key)),
  );
  const [customWeights, setCustomWeights] = useState<Record<string, number>>({});

  const admetPresent = useMemo(
    () =>
      molecules.some(
        (m) =>
          m.customProps &&
          ADMET_SCORE_DEFS.some((d) => typeof m.customProps[d.key] === 'number' && Number.isFinite(m.customProps[d.key])),
      ),
    [molecules],
  );

  const customNumericDefs = useMemo(() => {
    const coreSet = new Set(Object.keys(PROFILES.balanced.weights));
    const found = new Set<string>();
    molecules.forEach((m) => {
      Object.entries(m.customProps ?? {}).forEach(([k, v]) => {
        if (!coreSet.has(k) && !ADMET_KEYS.has(k) && typeof v === 'number' && Number.isFinite(v)) {
          found.add(k);
        }
      });
    });
    return Array.from(found)
      .sort((a, b) => {
        if (a === 'pChEMBL') return -1;
        if (b === 'pChEMBL') return 1;
        return a.localeCompare(b);
      })
      .map((key) => {
        const dir = inferObjectiveDirection(key);
        return { key, maximize: dir === 'max' };
      });
  }, [molecules]);

  const selectProfile = (key: ProfileKey) => {
    setProfile(key);
    if (key === 'custom') {
      setShowWeights(true);
      return;
    }
    setWeights({ ...PROFILES[key].weights });
  };

  const resetWeights = () => {
    setProfile('balanced');
    setWeights({ ...PROFILES.balanced.weights });
    setAdmetWeights(zeroMap(ADMET_SCORE_DEFS.map((d) => d.key)));
    setCustomWeights({});
  };

  const updateWeight = (key: keyof Weights, val: number) => {
    setWeights((prev) => ({ ...prev, [key]: val }));
    setProfile('custom');
  };

  const totalWeight = useMemo(() => {
    const coreSum = Object.values(weights).reduce((a, b) => a + b, 0);
    const admetSum = Object.values(admetWeights).reduce((a, b) => a + b, 0);
    const customSum = customNumericDefs.reduce((a, d) => a + (customWeights[d.key] ?? 0), 0);
    return coreSum + admetSum + customSum;
  }, [weights, admetWeights, customNumericDefs, customWeights]);

  const ranked = useMemo(() => {
    const keys = Object.keys(weights) as (keyof Weights)[];
    const utopia: Record<string, number> = {};
    const nadir: Record<string, number> = {};
    keys.forEach((k) => {
      const vals = molecules.map((m) => m.props[k]);
      utopia[k] = Math.min(...vals);
      nadir[k] = Math.max(...vals);
    });

    const activeAdmet = ADMET_SCORE_DEFS.filter(
      (d) =>
        admetWeights[d.key] > 0 &&
        molecules.some((m) => typeof m.customProps?.[d.key] === 'number' && Number.isFinite(m.customProps[d.key])),
    );

    const activeCustom = customNumericDefs.filter((d) => (customWeights[d.key] ?? 0) > 0);
    const customBounds: Record<string, { utopia: number; nadir: number; range: number }> = {};
    activeCustom.forEach((d) => {
      const vals = molecules
        .map((m) => m.customProps?.[d.key])
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      if (vals.length === 0) return;
      const mn = Math.min(...vals);
      const mx = Math.max(...vals);
      customBounds[d.key] = {
        utopia: d.maximize ? mx : mn,
        nadir: d.maximize ? mn : mx,
        range: mx - mn || 1,
      };
    });

    return molecules
      .map((m, i) => {
        let maxTerm = 0;
        let worstKey = '';
        const terms: Record<string, number> = {};

        keys.forEach((k) => {
          const range = nadir[k] - utopia[k] || 1;
          const term = (weights[k] * Math.abs(m.props[k] - utopia[k])) / range;
          terms[k] = term;
          if (term > maxTerm) {
            maxTerm = term;
            worstKey = k;
          }
        });

        const missingExtra: string[] = [];
        activeAdmet.forEach((d) => {
          const raw = m.customProps?.[d.key];
          if (typeof raw !== 'number' || !Number.isFinite(raw)) {
            missingExtra.push(d.label);
            return;
          }
          const val = d.invert ? 1 - raw : raw;
          const term = admetWeights[d.key] * val;
          terms[d.key] = term;
          if (term > maxTerm) {
            maxTerm = term;
            worstKey = d.key;
          }
        });

        activeCustom.forEach((d) => {
          const bounds = customBounds[d.key];
          const raw = m.customProps?.[d.key];
          if (!bounds || typeof raw !== 'number' || !Number.isFinite(raw)) {
            missingExtra.push(d.key);
            return;
          }
          const term = ((customWeights[d.key] ?? 0) * Math.abs(raw - bounds.utopia)) / bounds.range;
          terms[d.key] = term;
          if (term > maxTerm) {
            maxTerm = term;
            worstKey = d.key;
          }
        });

        return { idx: i, mol: m, score: maxTerm, terms, worstKey, missingExtra };
      })
      .sort((a, b) => a.score - b.score);
  }, [molecules, weights, admetWeights, customNumericDefs, customWeights]);

  const maxScore = ranked.length > 0 ? ranked[ranked.length - 1].score : 1;
  const isSingleMol = molecules.length < 2;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-medium text-[var(--text-heading)]">Scoring</h3>
          <p className="text-[12px] text-[var(--text2)] mt-0.5">
            Rank molecules by weighted Chebyshev distance to the best values in your set
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-[var(--bg)] border border-[var(--border-10)]">
            {(Object.entries(PROFILES) as [ProfileKey, (typeof PROFILES)[ProfileKey]][]).map(([key, p]) => (
              <button
                key={key}
                type="button"
                onClick={() => selectProfile(key)}
                title={p.desc}
                className={`h-7 px-2.5 rounded-md text-[11px] font-medium transition-all whitespace-nowrap ${
                  profile === key
                    ? ACTIVE_PILL_CLASS
                    : 'text-[var(--text2)] hover:text-[var(--text)]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowWeights((v) => !v)}
            className="h-7 px-2.5 rounded-md border border-[var(--border-10)] bg-[var(--surface2)] text-[11px] font-medium text-[var(--text)] hover:text-[var(--text-heading)] hover:border-[var(--border-20)] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums"
          >
            Weights
            <span className="font-mono text-[10px] text-[var(--text2)]">Σ {totalWeight.toFixed(2)}</span>
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className={`transition-transform ${showWeights ? 'rotate-180' : ''}`}
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        </div>
      </div>

      {showWeights && (
        <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[var(--text-heading)]">Property Weights</span>
            <div className="flex items-center gap-3">
              <span className="text-[11px] font-mono tabular-nums text-[var(--text2)]">
                Σ weight = <span className="text-[var(--text-heading)]">{totalWeight.toFixed(2)}</span>
              </span>
              <button
                type="button"
                onClick={resetWeights}
                className="h-7 px-2.5 rounded-md border border-[var(--border-10)] bg-[var(--bg)] text-[11px] font-medium text-[var(--text2)] hover:text-[var(--text-heading)] hover:border-[var(--border-20)] transition-colors"
              >
                Reset
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3">
            {(Object.entries(weights) as [keyof Weights, number][]).map(([k, w]) => (
              <div key={k} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[var(--text2)]">{PROP_SHORT[k] ?? k}</span>
                  <span className="font-mono tabular-nums text-[var(--text-heading)]">{w.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={w}
                  onChange={(e) => updateWeight(k, parseFloat(e.target.value))}
                  className={SLIDER_CLASS}
                />
              </div>
            ))}
          </div>

          {admetPresent && (
            <div className="space-y-2 pt-3 border-t border-[var(--border-5)]">
              <div className="text-[10px] font-medium text-[var(--text2)] uppercase tracking-wider">
                ADMET Safety (optional)
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3">
                {ADMET_SCORE_DEFS.map((d) => (
                  <div key={d.key} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[var(--text2)]" title={d.desc}>
                        {d.label}
                        {d.invert ? ' ↑' : ' ↓'}
                      </span>
                      <span className="font-mono tabular-nums text-[var(--text-heading)]">
                        {admetWeights[d.key].toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      value={admetWeights[d.key]}
                      onChange={(e) => {
                        setAdmetWeights((prev) => ({ ...prev, [d.key]: parseFloat(e.target.value) }));
                        setProfile('custom');
                      }}
                      className={SLIDER_CLASS}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {customNumericDefs.length > 0 && (
            <div className="space-y-2 pt-3 border-t border-[var(--border-5)]">
              <div className="text-[10px] font-medium text-[var(--text2)] uppercase tracking-wider">
                Custom &amp; Activity Objectives (optional)
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3">
                {customNumericDefs.map((d) => {
                  const val = customWeights[d.key] ?? 0;
                  const displayLabel = formatObjectiveLabel(d.key);
                  return (
                    <div key={d.key} className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span
                          className="text-[var(--text2)] truncate"
                          title={`${displayLabel} (${d.maximize ? 'higher = better' : 'lower = better'})`}
                        >
                          {displayLabel}
                          {d.maximize ? ' ↑' : ' ↓'}
                        </span>
                        <span className="font-mono tabular-nums text-[var(--text-heading)] ml-2">
                          {val.toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                        value={val}
                        onChange={(e) => {
                          setCustomWeights((prev) => ({ ...prev, [d.key]: parseFloat(e.target.value) }));
                          setProfile('custom');
                        }}
                        className={SLIDER_CLASS}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {isSingleMol && (
        <div className="bg-[var(--surface)] border border-[var(--border-5)] rounded-lg px-4 py-3 text-[12px] text-[var(--text2)]">
          Single compound loaded: relative Chebyshev distance to self is <span className="font-mono tabular-nums text-[var(--text-heading)]">0.000</span>. Load at least 2 molecules to compare rankings.
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-[var(--text2)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-[var(--status-warn)]" />
          Amber label = bottleneck (limiting) term
        </span>
        <span className="font-medium text-[var(--text-heading)]">
          Chebyshev distance (lower = better)
        </span>
      </div>

      <div className="space-y-1.5 pb-4">
        {ranked.map((r, ri) => {
          const pct = isSingleMol ? 0 : maxScore > 0 ? (1 - r.score / maxScore) * 100 : 100;
          const isSelected = selectedMolIdx === r.idx;
          const bestScore = ranked.length > 0 ? ranked[0].score : 0;
          const isTop = !isSingleMol && Math.abs(r.score - bestScore) < 1e-6;
          const svg = getMolSvg(r.mol.smiles);

          return (
            <div
              key={r.idx}
              onClick={() => setSelectedMolIdx?.(isSelected ? null : r.idx)}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-lg border cursor-pointer transition-colors ${
                isSelected
                  ? 'bg-accent/10 border-accent/40 ring-1 ring-accent/20'
                  : 'bg-[var(--surface)] border-[var(--border-5)] hover:border-[var(--border-20)]'
              }`}
            >
              <span
                className={`text-[11px] font-mono tabular-nums w-5 shrink-0 text-center ${
                  isTop ? 'text-[var(--status-pass)] font-semibold' : 'text-[var(--text2)]'
                }`}
              >
                {ri + 1}
              </span>

              <div className="shrink-0 w-[52px] h-[38px] rounded-md bg-[var(--bg)] border border-[var(--border-5)] overflow-hidden flex items-center justify-center">
                {svg ? (
                  <span
                    className="block w-full h-full"
                    dangerouslySetInnerHTML={{ __html: themedSvg(svg) }}
                    style={{ lineHeight: 0 }}
                  />
                ) : (
                  <span className="text-[9px] text-[var(--text2)]">?</span>
                )}
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-[12px] font-medium text-[var(--text-heading)] truncate">
                    {r.mol.name.replace(/_/g, ' ')}
                  </span>
                  {r.mol.paretoRank === 1 && (
                    <span
                      className="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-mono font-medium tabular-nums text-[var(--status-pass)] bg-[var(--status-pass-bg)]"
                      title="Pareto-optimal (Front 1)"
                    >
                      F1
                    </span>
                  )}
                  {r.missingExtra.length > 0 && (
                    <span
                      className="shrink-0 text-[9px] text-[var(--status-warn)] bg-[var(--status-warn-bg)] border border-status-warn/30 px-1.5 py-0.5 rounded"
                      title={`Missing dimensions excluded from score: ${r.missingExtra.map(formatObjectiveLabel).join(', ')}`}
                    >
                      Missing: {r.missingExtra.map(formatObjectiveLabel).join(', ')}
                    </span>
                  )}
                </div>

                {!isSingleMol && (
                  <div className="w-full h-[3px] bg-[var(--border-5)] rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.max(pct, 2)}%`,
                        backgroundColor: isTop
                          ? 'var(--status-pass)'
                          : `color-mix(in srgb, var(--accent-fg) ${Math.max(pct, 20)}%, var(--border-10))`,
                      }}
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 mt-1 text-[10px] text-[var(--text2)] tabular-nums">
                  {(Object.entries(r.terms) as [string, number][])
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 4)
                    .map(([k]) => {
                      const val = k in r.mol.props ? r.mol.props[k as keyof Molecule['props']] : r.mol.customProps?.[k];
                      const unit = PROP_UNIT[k] || '';
                      const isWorst = !isSingleMol && k === r.worstKey;
                      const formatted =
                        typeof val === 'number' && Number.isFinite(val)
                          ? Number.isInteger(val) && Math.abs(val) < 1000 && !ADMET_KEYS.has(k)
                            ? String(val)
                            : k in r.mol.props
                              ? val.toFixed(1)
                              : val.toFixed(2)
                          : '-';
                      return (
                        <span
                          key={k}
                          title={isWorst ? 'Limiting (worst) Chebyshev term' : undefined}
                          className={isWorst ? 'text-[var(--status-warn)] font-medium' : ''}
                        >
                          {PROP_SHORT[k] || formatObjectiveLabel(k)} {formatted}
                          {unit ? ` ${unit}` : ''}
                        </span>
                      );
                    })}
                </div>
              </div>

              <div className="shrink-0 text-right">
                <span
                  className={`text-[13px] font-mono tabular-nums ${
                    isTop ? 'text-[var(--status-pass)] font-semibold' : 'text-[var(--text)]'
                  }`}
                >
                  {r.score.toFixed(3)}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex items-center gap-2 pt-2 border-t border-[var(--border-5)] text-[10px] text-[var(--text2)] leading-relaxed">
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="shrink-0 opacity-50"
        >
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="16" x2="12" y2="12" />
          <line x1="12" y1="8" x2="12.01" y2="8" />
        </svg>
        <span>
          Weighted Chebyshev scalarization: score = max weighted normalized distance to the best value per property (lower is better).
          {profile !== 'custom' && ` Profile: ${PROFILES[profile].desc.toLowerCase()}.`}
          {admetPresent && ' ADMET weights use absolute [0, 1] scale (↓ = lower risk better, ↑ = higher value better).'}
          {!admetPresent && ' Run ADMET predictions to unlock safety scoring dimensions.'}
        </span>
      </div>
    </div>
  );
}

export default React.memo(ScoringView);
