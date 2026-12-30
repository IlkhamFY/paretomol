export interface RDKitMol {
  is_valid: () => boolean;
  get_smiles: () => string;
  get_inchi: () => string;
  get_inchikey?: () => string;
  get_num_atoms: () => number;
  get_stereo_tags: () => string;
  get_svg: (width?: number, height?: number) => string;
  get_svg_with_highlights: (details: string) => string;
  get_descriptors: () => string;
  get_morgan_fp: (details?: string) => string;
  get_substruct_match: (query: RDKitMol) => string;
  get_substruct_matches: (query: RDKitMol) => string;
  get_molblock: () => string;
  add_hs?: () => string;
  remove_hs?: () => string;
  delete: () => void;
}

export interface RDKitModule {
  get_mol: (input: string, details?: string) => RDKitMol | null;
  get_qmol: (smarts: string) => RDKitMol | null;
  get_inchikey_for_inchi?: (inchi: string) => string;
  prefer_coordgen?: (useCoordgen: boolean) => void;
  version?: () => string;
}

export interface Mol3DViewerHandle {
  addModel: (data: string, format: string) => void;
  setStyle: (sel: Record<string, never>, style: Record<string, unknown>) => void;
  zoomTo: () => void;
  spin: (axis: string | boolean, speed?: number) => void;
  render: () => void;
  clear: () => void;
  setBackgroundColor: (color: string, alpha?: number) => void;
  resize: () => void;
}

export interface Mol3DNamespace {
  createViewer: (
    element: HTMLElement,
    config: { backgroundColor: string; backgroundAlpha?: number; antialias?: boolean },
  ) => Mol3DViewerHandle;
}

declare global {
  interface Window {
    RDKitModule?: RDKitModule;
    initRDKitModule: () => Promise<RDKitModule>;
    $3Dmol?: Mol3DNamespace;
  }
}
