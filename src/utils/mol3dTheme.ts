export const MOL3D_REF_CARBON = '#5CB8AE';
export const MOL3D_OVERLAY_CARBON = '#E5B96F';
export const MOL3D_POCKET_CARBON = '#A8A29E';
export const MOL3D_WATER_COLOR = '#4CC9F0';
export const MOL3D_METAL_COLOR = '#4ADE80';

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
