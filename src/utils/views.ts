// Single registry for the sixteen analysis views.
// Top bar, command palette, keyboard shortcuts and the URL all read this same list.

export type ViewGroupId = 'explore' | 'admet' | 'target' | 'structure' | 'properties' | 'stats';

export interface ViewDef {
  id: string;
  label: string;
  group: ViewGroupId;
  /** What the view answers, shown in the command palette. */
  hint: string;
}

export const VIEW_GROUPS: { id: ViewGroupId; label: string; defaultView: string }[] = [
  { id: 'explore', label: 'Explore', defaultView: 'pareto' },
  { id: 'admet', label: 'ParetoADMET', defaultView: 'admet-ai' },
  { id: 'target', label: 'ParetoProtein', defaultView: 'paretoprotein' },
  { id: 'structure', label: 'Structure', defaultView: 'scaffolds' },
  { id: 'properties', label: 'Properties', defaultView: 'mpo' },
  { id: 'stats', label: 'Stats', defaultView: 'statistics' },
];

/** Canonical view order (sub-tabs within each group appear in this order). */
export const VIEWS: ViewDef[] = [
  // Explore
  { id: 'pareto', label: 'Pareto', group: 'explore', hint: 'Trade-off scatter plots and the non-dominated front' },
  { id: 'table', label: 'Table', group: 'explore', hint: 'Every descriptor, sortable, with formula columns' },
  { id: 'compare', label: 'Compare', group: 'explore', hint: 'Two molecules side by side' },
  // ParetoADMET
  { id: 'admet-ai', label: 'ParetoADMET', group: 'admet', hint: 'Fine-tuned oral endpoints, with ADMET-AI filling the remaining panel in hybrid mode' },
  { id: 'egg', label: 'BOILED-Egg', group: 'admet', hint: 'Passive gut absorption and brain penetration' },
  { id: 'makeability', label: 'Make-ability', group: 'admet', hint: 'Synthetic difficulty, vendors and make-or-buy' },
  // ParetoProtein
  { id: 'paretoprotein', label: 'ParetoProtein', group: 'target', hint: 'Protein binding pocket, 3D contacts, conformer overlay, and Boltz-2 / AF3 bridge' },
  // Structure
  { id: 'scaffolds', label: 'Scaffolds', group: 'structure', hint: 'Bemis-Murcko cores and their front share' },
  { id: 'cliffs', label: 'Cliffs', group: 'structure', hint: 'Similar pairs with large property gaps' },
  { id: 'chemspace', label: 'Chem Space', group: 'structure', hint: 'UMAP, PCA or t-SNE over Morgan fingerprints' },
  { id: 'similarity', label: 'Similarity', group: 'structure', hint: 'Pairwise Tanimoto heat map' },
  // Properties
  { id: 'mpo', label: 'MPO', group: 'properties', hint: 'Oral, Pfizer CNS (Wager 2010), lead-like, and custom desirability scoring' },
  { id: 'scoring', label: 'Scoring', group: 'properties', hint: 'Weighted Chebyshev ranking against a property profile' },
  { id: 'radar', label: 'Radar', group: 'properties', hint: 'Normalised property profile per molecule' },
  { id: 'parallel', label: 'Parallel', group: 'properties', hint: 'Parallel coordinates with per-axis brushing' },
  // Stats
  { id: 'statistics', label: 'Statistics', group: 'stats', hint: 'Distributions, box plots and correlations' },
];

export const VIEW_IDS = VIEWS.map((v) => v.id);

export const LEGACY_VIEW_IDS: Record<string, string> = {
  target: 'paretoprotein',
  histograms: 'statistics',
  boxplots: 'statistics',
  correlations: 'statistics',
  'scaffold-intel': 'scaffolds',
};

export function resolveViewId(id: string | null | undefined): string | null {
  if (!id) return null;
  const resolved = LEGACY_VIEW_IDS[id] ?? id;
  return VIEW_IDS.includes(resolved) ? resolved : null;
}

export function viewsInGroup(group: ViewGroupId): ViewDef[] {
  return VIEWS.filter((v) => v.group === group);
}

export function groupOfView(id: string): ViewGroupId {
  return VIEWS.find((v) => v.id === id)?.group ?? 'explore';
}

export function labelOfView(id: string): string {
  return VIEWS.find((v) => v.id === id)?.label ?? id;
}
