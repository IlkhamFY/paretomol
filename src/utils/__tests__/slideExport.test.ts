import { describe, expect, it } from 'vitest';
import type { Molecule } from '../types';
import { buildParetoSlideSvg } from '../slideExport';

function mol(name: string, mw: number, logp: number, rank: number): Molecule {
  return {
    name,
    smiles: 'CCO',
    svg: '<svg width="200" height="150"><line x1="0" y1="0" x2="10" y2="10"/></svg>',
    formula: 'C2H6O',
    fingerprint: '',
    fpPacked: new Uint32Array(64),
    props: {
      MW: mw,
      LogP: logp,
      HBD: 1,
      HBA: 2,
      TPSA: 40,
      RotBonds: 2,
      FrCSP3: 0.3,
      Rings: 1,
      AromaticRings: 1,
      HeavyAtoms: 20,
      MR: 80,
      NumAtoms: 20,
      QED: 0.7,
      SC: 2,
    },
    customProps: { pChEMBL: 8.5, hERG: 0.4 },
    filters: {
      lipinski: { pass: true, violations: 0 },
      veber: { pass: true, violations: 0 },
    },
    paretoRank: rank,
    dominates: [],
    dominatedBy: [],
  };
}

describe('slideExport', () => {
  it('renders a standalone 1920x1080 SVG slide with top leads and escaped labels', () => {
    const svg = buildParetoSlideSvg({
      molecules: [mol('lead_<1>', 350, 2.2, 1), mol('lead_2', 420, 3.8, 2)],
      objectives: [
        { key: 'MW', direction: 'min' },
        { key: 'LogP', direction: 'min' },
      ],
    });
    expect(svg).toContain('viewBox="0 0 1920 1080"');
    expect(svg).toContain('lead &lt;1&gt;');
    expect(svg).toContain('MW vs LogP');
    expect(svg).toContain('Pareto<tspan fill="#D4D2CE">Mol</tspan>');
    expect(svg).toContain('Digital Discovery (2026)');
  });
});
