export function buildMol3DElemMap(carbonColor: string): Record<string, string> {
  return {
    C: carbonColor,
    N: '#7BA8B8',
    O: '#E07070',
    S: '#E5B96F',
    P: '#E5B96F',
    F: '#4ADE80',
    Cl: '#4ADE80',
    CL: '#4ADE80',
    Br: '#C489A4',
    BR: '#C489A4',
    I: '#C489A4',
    H: '#9C9893',
  };
}

export function plddtColor(atom: { b?: number }): string {
  const b = atom.b ?? 0;
  if (b >= 90) return '#4ADE80';
  if (b >= 70) return '#9DB8A5';
  if (b >= 50) return '#E5B96F';
  return '#E07070';
}
