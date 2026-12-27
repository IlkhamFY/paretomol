/**
 * V2000 molblock pruning helper that preserves and remaps M  CHG, M  RAD,
 * and M  ISO property lines when removing non-ring atoms.
 */

function remapPropertyLine(line: string, oldToNew: Map<number, number>): string | null {
  const prefix = line.slice(0, 6);
  const count = parseInt(line.slice(6, 9).trim(), 10);
  if (!Number.isFinite(count) || count <= 0) return null;

  const keptPairs: string[] = [];
  for (let i = 0; i < count; i++) {
    const start = 9 + i * 8;
    const oldIdx = parseInt(line.slice(start, start + 4).trim(), 10) - 1;
    const valueStr = line.slice(start + 4, start + 8);
    const mapped = oldToNew.get(oldIdx);
    if (mapped === undefined) continue;
    keptPairs.push(String(mapped + 1).padStart(4) + valueStr);
  }

  if (keptPairs.length === 0) return null;
  return prefix + String(keptPairs.length).padStart(3) + keptPairs.join('');
}

export function pruneMolblockKeepingAtoms(molblock: string, alive: Set<number>): string {
  const lines = molblock.split(/\r?\n/);
  if (lines.length < 5) return '';

  const countsLine = lines[3];
  const nAtoms = parseInt(countsLine.slice(0, 3).trim(), 10);
  const nBonds = parseInt(countsLine.slice(3, 6).trim(), 10);
  if (!Number.isFinite(nAtoms) || !Number.isFinite(nBonds) || nAtoms <= 0) return '';

  const bondStart = 4 + nAtoms;
  const propStart = bondStart + nBonds;

  const oldToNew = new Map<number, number>();
  const newAtomLines: string[] = [];
  for (let a = 0; a < nAtoms; a++) {
    if (!alive.has(a)) continue;
    oldToNew.set(a, newAtomLines.length);
    newAtomLines.push(lines[4 + a]);
  }
  if (newAtomLines.length === 0) return '';

  const newBondLines: string[] = [];
  for (let b = 0; b < nBonds; b++) {
    const bline = lines[bondStart + b];
    if (!bline) continue;
    const a1 = parseInt(bline.slice(0, 3).trim(), 10) - 1;
    const a2 = parseInt(bline.slice(3, 6).trim(), 10) - 1;
    const n1 = oldToNew.get(a1);
    const n2 = oldToNew.get(a2);
    if (n1 === undefined || n2 === undefined) continue;
    newBondLines.push(
      String(n1 + 1).padStart(3) + String(n2 + 1).padStart(3) + bline.slice(6)
    );
  }

  const newPropLines: string[] = [];
  for (let p = propStart; p < lines.length; p++) {
    const line = lines[p];
    if (line.startsWith('M  END')) break;
    if (
      line.startsWith('M  CHG') ||
      line.startsWith('M  RAD') ||
      line.startsWith('M  ISO')
    ) {
      const remapped = remapPropertyLine(line, oldToNew);
      if (remapped) newPropLines.push(remapped);
    }
  }

  const newCounts =
    String(newAtomLines.length).padStart(3) +
    String(newBondLines.length).padStart(3) +
    countsLine.slice(6);

  return [
    lines[0],
    lines[1],
    lines[2],
    newCounts,
    ...newAtomLines,
    ...newBondLines,
    ...newPropLines,
    'M  END',
    '',
  ].join('\n');
}
