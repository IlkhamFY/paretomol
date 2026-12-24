// Single registry for the fifteen analysis views.
//
// The tab strip used to carry all fifteen in one row, which overflowed on every
// screen narrower than a desktop and left the ordering to chance. Grouping them
// by the question they answer keeps the first row to five stable entries and
// the second row to at most five, so nothing ever scrolls out of reach. The
// command palette, the keyboard shortcuts and the URL all read this same list.

export type ViewGroupId = 'front' | 'properties' | 'admet' | 'structure' | 'stats';

export interface ViewDef {
  id: string;
  label: string;
  group: ViewGroupId;
  /** What the view answers, shown in the command palette. */
  hint: string;
}

export const VIEW_GROUPS: { id: ViewGroupId; label: string }[] = [
  { id: 'front', label: 'Front' },
  { id: 'properties', label: 'Properties' },
  { id: 'admet', label: 'ADMET' },
  { id: 'structure', label: 'Structure' },
  { id: 'stats', label: 'Stats' },
];

export const VIEWS: ViewDef[] = [
  { id: 'pareto', label: 'Pareto', group: 'front', hint: 'Trade-off scatter plots and the non-dominated front' },
  { id: 'scoring', label: 'Scoring', group: 'front', hint: 'Weighted-sum ranking against a property profile' },
  { id: 'mpo', label: 'MPO', group: 'front', hint: 'Geometric-mean desirability score' },

  { id: 'table', label: 'Table', group: 'properties', hint: 'Every descriptor, sortable, with formula columns' },
  { id: 'radar', label: 'Radar', group: 'properties', hint: 'Normalised property profile per molecule' },
  { id: 'parallel', label: 'Parallel', group: 'properties', hint: 'Parallel coordinates with per-axis brushing' },
  { id: 'makeability', label: 'Make-ability', group: 'properties', hint: 'Synthetic difficulty, vendors and make-or-buy' },

  { id: 'admet-ai', label: 'ADMET', group: 'admet', hint: '41 predicted endpoints across five categories' },
  { id: 'egg', label: 'BOILED-Egg', group: 'admet', hint: 'Passive gut absorption and brain penetration' },

  { id: 'scaffolds', label: 'Scaffolds', group: 'structure', hint: 'Bemis-Murcko cores and their front share' },
  { id: 'chemspace', label: 'Chem space', group: 'structure', hint: 'UMAP, PCA or t-SNE over Morgan fingerprints' },
  { id: 'similarity', label: 'Similarity', group: 'structure', hint: 'Pairwise Tanimoto heat map' },
  { id: 'cliffs', label: 'Activity cliffs', group: 'structure', hint: 'Similar pairs with large property gaps' },
  { id: 'compare', label: 'Compare', group: 'structure', hint: 'Two molecules side by side' },

  { id: 'statistics', label: 'Statistics', group: 'stats', hint: 'Distributions, box plots and correlations' },
];

export const VIEW_IDS = VIEWS.map((v) => v.id);

/** Older shared links used view ids that have since been merged or renamed. */
export const LEGACY_VIEW_IDS: Record<string, string> = {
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
  return VIEWS.find((v) => v.id === id)?.group ?? 'front';
}

export function labelOfView(id: string): string {
  return VIEWS.find((v) => v.id === id)?.label ?? id;
}
