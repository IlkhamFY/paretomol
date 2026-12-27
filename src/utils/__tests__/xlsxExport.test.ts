import { describe, expect, it } from 'vitest';
import type { Molecule } from '../types';
import { buildXlsxBytes, crc32 } from '../xlsxExport';

function sampleMolecule(name: string, smiles: string, paretoRank: number): Molecule {
  return {
    name,
    smiles,
    svg: '',
    formula: 'C2H6O',
    fingerprint: '',
    fpPacked: new Uint32Array(64),
    props: {
      MW: 393.4,
      LogP: 3.41,
      HBD: 1,
      HBA: 7,
      TPSA: 74.7,
      RotBonds: 10,
      FrCSP3: 0.27,
      Rings: 3,
      AromaticRings: 3,
      HeavyAtoms: 29,
      MR: 112,
      NumAtoms: 29,
      QED: 0.42,
      SC: 2.5,
    },
    customProps: { pChEMBL: 8.7, hERG: 0.81 },
    filters: {
      lipinski: { pass: true, violations: 0 },
      veber: { pass: true, violations: 0 },
    },
    paretoRank,
    dominates: [],
    dominatedBy: [],
  };
}

describe('xlsxExport', () => {
  it('computes standard IEEE CRC-32 checksum', () => {
    const bytes = new TextEncoder().encode('123456789');
    expect(crc32(bytes)).toBe(0xcbf43926);
  });

  it('builds a valid PKZIP OOXML archive with embedded PNG drawing and XML-escaped names', () => {
    const fakePng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const mols = [sampleMolecule('lead <A&B>', 'CCO', 1)];
    const bytes = buildXlsxBytes({
      molecules: mols,
      objectives: [{ key: 'pChEMBL', direction: 'max' }],
      customPropNames: ['pChEMBL', 'hERG'],
      pngImages: [fakePng],
    });

    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);

    const text = new TextDecoder('latin1').decode(bytes);
    expect(text).toContain('[Content_Types].xml');
    expect(text).toContain('xl/worksheets/sheet1.xml');
    expect(text).toContain('xl/worksheets/sheet2.xml');
    expect(text).toContain('xl/drawings/drawing1.xml');
    expect(text).toContain('xl/media/image1.png');
    expect(text).toContain('lead &lt;A&amp;B&gt;');
  });
});
