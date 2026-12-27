// Zero-dependency client-side OOXML (.xlsx) writer with embedded 2D PNG molecule images.

import type { Molecule, ParetoObjective } from './types';
import { computeMpoScores } from './mpoScore';
import { formatMoleculePrice } from './pricingDisplay';
import { computeSeriesHealth } from './seriesStats';
import type { UncertaintyAnalysis } from './paretoUncertainty';

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const encoder = new TextEncoder();

function encodeUtf8(str: string): Uint8Array {
  return encoder.encode(str);
}

/** Build a standard STORE (uncompressed, method 0) PKZIP archive readable by Excel, Sheets, and LibreOffice. */
export function buildZipArchive(entries: readonly ZipEntry[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encodeUtf8(entry.name);
    const data = entry.data;
    const crc = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    localParts.push(local, data);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    centralParts.push(central);
    offset += local.length + data.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetters(colIdxZeroBased: number): string {
  let n = colIdxZeroBased + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

type CellValue = string | number | null | undefined;

function cellXml(rowNum: number, colIdx: number, value: CellValue, styleIdx = 0): string {
  const ref = `${colLetters(colIdx)}${rowNum}`;
  if (value === null || value === undefined || value === '') {
    return styleIdx > 0 ? `<c r="${ref}" s="${styleIdx}"/>` : '';
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${ref}" s="${styleIdx}"><v>${value}</v></c>`;
  }
  return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${escapeXml(String(value))}</t></is></c>`;
}

export interface BuildXlsxOptions {
  molecules: readonly Molecule[];
  objectives: readonly ParetoObjective[];
  customPropNames: readonly string[];
  pngImages?: readonly (Uint8Array | null)[];
  uncertainty?: UncertaintyAnalysis | null;
}

export function buildXlsxBytes(options: BuildXlsxOptions): Uint8Array {
  const { molecules, objectives, customPropNames, pngImages = [], uncertainty = null } = options;
  const hasAnyImages = pngImages.some((img) => img !== null && img.length > 0);
  const includeUnc = uncertainty !== null;

  const headers: string[] = [
    ...(hasAnyImages ? ['Structure'] : []),
    'Name',
    'SMILES',
    'Pareto Rank',
    ...(includeUnc ? ['P(Front 1) %', 'Robustness'] : []),
    'Oral MPO (0-100)',
    'Ro5',
    'Veber',
    'MW',
    'LogP',
    'TPSA',
    'HBD',
    'HBA',
    'RotBonds',
    'FrCSP3',
    'QED',
    'SA/Synth',
    'Price / Vendors',
    ...customPropNames,
  ];

  const colWidths = headers.map((h) => {
    if (h === 'Structure') return 26;
    if (h === 'SMILES') return 36;
    if (h === 'Name') return 18;
    if (h === 'Price / Vendors') return 18;
    return Math.max(11, Math.min(20, h.length + 3));
  });

  const rowsXml: string[] = [];
  const headerCells = headers.map((h, ci) => cellXml(1, ci, h, 1)).join('');
  rowsXml.push(`<row r="1" ht="24" customHeight="1">${headerCells}</row>`);

  const mediaFiles: ZipEntry[] = [];
  const drawingAnchors: string[] = [];
  const drawingRels: string[] = [];

  const mpoResults = computeMpoScores([...molecules], 'oral', [...objectives]);
  molecules.forEach((m, idx) => {
    const rNum = idx + 2;
    const mpo = mpoResults[idx];
    const priceInfo = formatMoleculePrice(m);
    const unc = uncertainty?.byIndex.get(idx);
    const saVal = typeof m.customProps.SA_Score === 'number' ? m.customProps.SA_Score : m.props.SC;

    const values: CellValue[] = [
      ...(hasAnyImages ? [''] : []),
      m.name,
      m.smiles,
      m.paretoRank ?? null,
      ...(includeUnc ? [unc?.pFront1 ?? null, unc?.tier ?? ''] : []),
      mpo.score !== null ? Math.round(mpo.score * 10) / 10 : null,
      m.filters.lipinski?.pass ? 'Pass' : 'Fail',
      m.filters.veber?.pass ? 'Pass' : 'Fail',
      Number(m.props.MW.toFixed(2)),
      Number(m.props.LogP.toFixed(2)),
      Number(m.props.TPSA.toFixed(2)),
      m.props.HBD,
      m.props.HBA,
      m.props.RotBonds,
      Number(m.props.FrCSP3.toFixed(3)),
      Number(m.props.QED.toFixed(3)),
      Number(saVal.toFixed(2)),
      priceInfo.status === 'unchecked' ? '' : priceInfo.text,
      ...customPropNames.map((k) => {
        const v = m.customProps?.[k];
        return typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(4)) : null;
      }),
    ];

    const isFront1 = m.paretoRank === 1;
    const rowCells = values
      .map((val, ci) => cellXml(rNum, ci, val, isFront1 ? 2 : 0))
      .join('');
    const rowHt = hasAnyImages ? 74 : 20;
    rowsXml.push(`<row r="${rNum}" ht="${rowHt}" customHeight="1">${rowCells}</row>`);

    const img = pngImages[idx];
    if (hasAnyImages && img && img.length > 0) {
      const mediaIdx = mediaFiles.length + 1;
      const rId = `rId${mediaIdx}`;
      mediaFiles.push({ name: `xl/media/image${mediaIdx}.png`, data: img });
      drawingRels.push(
        `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image${mediaIdx}.png"/>`,
      );
      const zeroRow = idx + 1;
      drawingAnchors.push(
        `<xdr:twoCellAnchor editAs="oneCell">` +
          `<xdr:from><xdr:col>0</xdr:col><xdr:colOff>38100</xdr:colOff><xdr:row>${zeroRow}</xdr:row><xdr:rowOff>38100</xdr:rowOff></xdr:from>` +
          `<xdr:to><xdr:col>0</xdr:col><xdr:colOff>1750000</xdr:colOff><xdr:row>${zeroRow}</xdr:row><xdr:rowOff>900000</xdr:rowOff></xdr:to>` +
          `<xdr:pic>` +
            `<xdr:nvPicPr><xdr:cNvPr id="${mediaIdx + 1}" name="${escapeXml(m.name)}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>` +
            `<xdr:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
            `<xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr>` +
          `</xdr:pic>` +
          `<xdr:clientData/>` +
        `</xdr:twoCellAnchor>`,
      );
    }
  });

  const colsXml = colWidths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('');

  const sheet1Xml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
      `<cols>${colsXml}</cols>` +
      `<sheetData>${rowsXml.join('')}</sheetData>` +
      `<autoFilter ref="A1:${colLetters(headers.length - 1)}${molecules.length + 1}"/>` +
      (mediaFiles.length > 0 ? `<drawing r:id="rId1"/>` : '') +
    `</worksheet>`;

  const health = computeSeriesHealth(molecules);
  const summaryRows: [string, CellValue][] = [
    ['Exported by', 'ParetoMol (https://paretomol.com)'],
    ['Total compounds', health.total],
    ['Pareto Front 1 count', health.paretoCount],
    ['Pareto Front 1 (%)', health.paretoPct],
    ['Lipinski Ro5 pass (%)', health.filters.lipinski.pct],
    ['Veber pass (%)', health.filters.veber.pct],
    ['Lead-like pass (%)', health.filters.leadlike.pct],
    ['Chemical diversity (1 - Tanimoto)', Number(health.diversity.toFixed(3))],
    ['Active objectives', objectives.map((o) => `${o.key} (${o.direction})`).join(', ')],
    ['Citation', 'Yabbarov & Vargas-Hernández, Digital Discovery 5, 4231-4247 (2026)'],
    ['DOI', '10.1039/d6dd00366d'],
  ];
  const s2RowsXml = [
    `<row r="1" ht="22" customHeight="1">${cellXml(1, 0, 'Metric', 1)}${cellXml(1, 1, 'Value', 1)}</row>`,
    ...summaryRows.map(
      ([label, val], i) => `<row r="${i + 2}" ht="20" customHeight="1">${cellXml(i + 2, 0, label, 0)}${cellXml(i + 2, 1, val, 0)}</row>`,
    ),
  ].join('');
  const sheet2Xml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<cols><col min="1" max="1" width="32" customWidth="1"/><col min="2" max="2" width="58" customWidth="1"/></cols>` +
      `<sheetData>${s2RowsXml}</sheetData>` +
    `</worksheet>`;

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<fonts count="2">` +
        `<font><sz val="10"/><name val="Calibri"/><color rgb="FF1A1918"/></font>` +
        `<font><b/><sz val="10"/><name val="Calibri"/><color rgb="FFFFFFFF"/></font>` +
      `</fonts>` +
      `<fills count="4">` +
        `<fill><patternFill patternType="none"/></fill>` +
        `<fill><patternFill patternType="gray125"/></fill>` +
        `<fill><patternFill patternType="solid"><fgColor rgb="FF26332C"/></patternFill></fill>` +
        `<fill><patternFill patternType="solid"><fgColor rgb="FFF4F1E6"/></patternFill></fill>` +
      `</fills>` +
      `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="3">` +
        `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>` +
        `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
        `<xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
      `</cellXfs>` +
    `</styleSheet>`;

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets>` +
        `<sheet name="Molecules" sheetId="1" r:id="rId1"/>` +
        `<sheet name="Pareto Summary" sheetId="2" r:id="rId2"/>` +
      `</sheets>` +
    `</workbook>`;

  const workbookRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>` +
      `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Default Extension="png" ContentType="image/png"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
      `<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      (mediaFiles.length > 0
        ? `<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`
        : '') +
    `</Types>`;

  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: encodeUtf8(contentTypesXml) },
    { name: '_rels/.rels', data: encodeUtf8(rootRelsXml) },
    { name: 'xl/workbook.xml', data: encodeUtf8(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: encodeUtf8(workbookRelsXml) },
    { name: 'xl/styles.xml', data: encodeUtf8(stylesXml) },
    { name: 'xl/worksheets/sheet1.xml', data: encodeUtf8(sheet1Xml) },
    { name: 'xl/worksheets/sheet2.xml', data: encodeUtf8(sheet2Xml) },
  ];

  if (mediaFiles.length > 0) {
    const sheet1RelsXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>` +
      `</Relationships>`;
    const drawingXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        drawingAnchors.join('') +
      `</xdr:wsDr>`;
    const drawingRelsXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        drawingRels.join('') +
      `</Relationships>`;

    entries.push(
      { name: 'xl/worksheets/_rels/sheet1.xml.rels', data: encodeUtf8(sheet1RelsXml) },
      { name: 'xl/drawings/drawing1.xml', data: encodeUtf8(drawingXml) },
      { name: 'xl/drawings/_rels/drawing1.xml.rels', data: encodeUtf8(drawingRelsXml) },
      ...mediaFiles,
    );
  }

  return buildZipArchive(entries);
}

async function renderStructurePng(smiles: string, width = 240, height = 150): Promise<Uint8Array | null> {
  const rdkit = window.RDKitModule;
  if (!rdkit) return null;
  let svg = '';
  try {
    const mol = rdkit.get_mol(smiles);
    if (!mol || !mol.is_valid()) {
      mol?.delete();
      return null;
    }
    svg = mol.get_svg_with_highlights(
      JSON.stringify({
        width,
        height,
        bondLineWidth: 1.5,
        backgroundColour: [1, 1, 1, 1],
      }),
    );
    mol.delete();
  } catch {
    return null;
  }
  if (!svg) return null;

  return new Promise<Uint8Array | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob((blob) => {
          if (!blob) {
            resolve(null);
            return;
          }
          blob.arrayBuffer().then(
            (buf) => resolve(new Uint8Array(buf)),
            () => resolve(null),
          );
        }, 'image/png');
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

export async function exportMoleculesXlsx(
  molecules: readonly Molecule[],
  objectives: readonly ParetoObjective[],
  customPropNames: readonly string[],
  uncertainty: UncertaintyAnalysis | null = null,
): Promise<number> {
  const pngImages: (Uint8Array | null)[] = [];
  // Cap embedded images at 200 to keep browser memory responsive on huge uploads.
  const imgLimit = Math.min(molecules.length, 200);
  for (let i = 0; i < molecules.length; i++) {
    pngImages.push(i < imgLimit ? await renderStructurePng(molecules[i].smiles) : null);
  }
  const bytes = buildXlsxBytes({ molecules, objectives, customPropNames, pngImages, uncertainty });
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'paretomol-molecules.xlsx';
  link.click();
  URL.revokeObjectURL(url);
  return pngImages.filter(Boolean).length;
}
