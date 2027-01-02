export const MOL3D_REF_CARBON = '#5CB8AE';
export const MOL3D_OVERLAY_CARBON = '#E5B96F';
export const MOL3D_POCKET_CARBON = '#A8A29E';
export const MOL3D_WATER_COLOR = '#4CC9F0';
export const MOL3D_METAL_COLOR = '#4ADE80';

export type SurfaceMode = 'off' | 'neutral' | 'lipophilicity' | 'electrostatic';
export type RibbonColorMode = 'ss' | 'chain' | 'rainbow' | 'plddt';

const HYDROPHOBIC_SURFACE_RES = new Set([
  'ILE',
  'VAL',
  'LEU',
  'PHE',
  'MET',
  'TRP',
  'ALA',
  'PRO',
]);

const CHARGED_SURFACE_RES = new Set(['ASP', 'GLU', 'ARG', 'LYS']);

const CHAIN_PALETTE = [
  '#5CB8AE',
  '#E5B96F',
  '#7B8CDE',
  '#D97B8C',
  '#6CC484',
  '#C48CE0',
  '#E09A6B',
  '#6BAED6',
];

const RAINBOW_STOPS: ReadonlyArray<readonly [number, number, number]> = [
  [46, 107, 230],
  [56, 182, 232],
  [76, 201, 160],
  [199, 217, 75],
  [240, 168, 66],
  [224, 90, 78],
];

export function buildMol3DElemMap(carbonColor: string): Record<string, string> {
  return {
    C: carbonColor,
    N: '#3050F8',
    O: '#FF0D0D',
    S: '#FFFF30',
    P: '#FF8000',
    F: '#90E050',
    Cl: '#1FF01F',
    CL: '#1FF01F',
    Br: '#A62929',
    BR: '#A62929',
    I: '#940094',
    H: '#FFFFFF',
  };
}

export function plddtColor(atom: { b?: number }): string {
  const b = atom.b ?? 0;
  if (b >= 90) return '#0053D6';
  if (b >= 70) return '#65CBF3';
  if (b >= 50) return '#FFDB13';
  return '#FF7D45';
}

export function proteinCartoonColor(atom: { ss?: string }): string {
  if (atom.ss === 'h') return '#547D88';
  if (atom.ss === 's') return '#A48C68';
  return '#625D57';
}

function resolveAtomElem(elem?: string, atomName?: string): string {
  const cleaned = (elem ?? '').replace(/[^A-Za-z]/g, '').toUpperCase();
  if (cleaned) return cleaned;
  return (atomName ?? '').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 1);
}

export function pocketSurfaceLipophilicityColor(atom: {
  resn?: string;
  elem?: string;
  atom?: string;
}): string {
  const resn = (atom.resn ?? '').toUpperCase();
  const elem = resolveAtomElem(atom.elem, atom.atom);
  if (elem === 'N' || elem === 'O') return '#4CC9F0';
  if (HYDROPHOBIC_SURFACE_RES.has(resn) && (elem === 'C' || elem === 'S' || !elem)) {
    return '#E5B96F';
  }
  if (resn === 'TYR' || resn === 'CYS') return '#D4B584';
  if (CHARGED_SURFACE_RES.has(resn)) return '#4A90D9';
  return '#A8B5B2';
}

export function pocketSurfaceElectrostaticColor(atom: {
  resn?: string;
  elem?: string;
  atom?: string;
}): string {
  const resn = (atom.resn ?? '').toUpperCase();
  const atomName = (atom.atom ?? '').toUpperCase();
  const isAcidicSidechain =
    (resn === 'ASP' && atomName.startsWith('OD')) ||
    (resn === 'GLU' && atomName.startsWith('OE'));
  if (isAcidicSidechain || atomName === 'O' || atomName === 'OXT') {
    return '#E05252';
  }
  if (resn === 'ASP' || resn === 'GLU') return '#C96D6D';

  const isBasicSidechain =
    (resn === 'LYS' && atomName === 'NZ') ||
    (resn === 'ARG' && (atomName.startsWith('NH') || atomName.startsWith('NE'))) ||
    (resn === 'HIS' && (atomName === 'ND1' || atomName === 'NE2'));
  if (isBasicSidechain) return '#3066F6';
  if (resn === 'ARG' || resn === 'LYS' || resn === 'HIS') return '#5E8AE6';

  return '#D4D2CE';
}

export function proteinChainColor(atom: { chain?: string }): string {
  const chain = (atom.chain ?? 'A').trim();
  if (!chain) return CHAIN_PALETTE[0];
  if (chain.length === 1) {
    const code = chain.toUpperCase().charCodeAt(0);
    if (code >= 65 && code <= 90) {
      return CHAIN_PALETTE[(code - 65) % CHAIN_PALETTE.length];
    }
  }
  let hash = 0;
  for (let i = 0; i < chain.length; i++) {
    hash = (hash * 31 + chain.charCodeAt(i)) >>> 0;
  }
  return CHAIN_PALETTE[hash % CHAIN_PALETTE.length];
}

function toHexByte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
}

export function createRainbowColorFunc(
  minRes: number,
  maxRes: number,
): (atom: { resi?: number }) => string {
  const span = maxRes - minRes;
  const maxIdx = RAINBOW_STOPS.length - 1;
  return (atom: { resi?: number }): string => {
    const resi = atom.resi ?? minRes;
    const t = span > 0 ? Math.max(0, Math.min(1, (resi - minRes) / span)) : 0.5;
    const scaled = t * maxIdx;
    const lo = Math.min(maxIdx - 1, Math.floor(scaled));
    const frac = scaled - lo;
    const a = RAINBOW_STOPS[lo];
    const b = RAINBOW_STOPS[lo + 1];
    const r = a[0] + (b[0] - a[0]) * frac;
    const g = a[1] + (b[1] - a[1]) * frac;
    const bl = a[2] + (b[2] - a[2]) * frac;
    return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(bl)}`;
  };
}
