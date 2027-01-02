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

export interface Mol3DModelHandle {
  getID?: () => number;
}

export interface Mol3DCoord {
  x: number;
  y: number;
  z: number;
}

export interface Mol3DScreenCoord {
  x: number;
  y: number;
}

export interface Mol3DAtomInfo {
  chain?: string;
  resi?: number;
  resn?: string;
  atom?: string;
  elem?: string;
  hetflag?: boolean;
  x?: number;
  y?: number;
  z?: number;
}

export interface Mol3DViewerHandle {
  addModel: (data: string, format: string) => Mol3DModelHandle | void;
  removeModel?: (model: Mol3DModelHandle) => void;
  setStyle: (sel: Record<string, unknown>, style: Record<string, unknown>) => void;
  addStyle?: (sel: Record<string, unknown>, style: Record<string, unknown>) => void;
  addSurface?: (
    type: number | string,
    style: Record<string, unknown>,
    atomsel?: Record<string, unknown>,
    allsel?: Record<string, unknown>,
  ) => unknown;
  removeAllSurfaces?: () => void;
  addCylinder?: (spec: Record<string, unknown>) => unknown;
  addSphere?: (spec: Record<string, unknown>) => unknown;
  addLabel?: (text: string, options: Record<string, unknown>, sel?: Record<string, unknown>) => unknown;
  removeAllShapes?: () => void;
  removeAllLabels?: () => void;
  zoomTo: (sel?: Record<string, unknown>, animationDuration?: number) => void;
  zoom?: (factor: number, animationDuration?: number) => void;
  spin: (axis: string | boolean, speed?: number) => void;
  render: () => void;
  clear: () => void;
  setBackgroundColor: (color: string, alpha?: number) => void;
  resize: () => void;
  modelToScreen?: (coords: Mol3DCoord | Mol3DCoord[]) => Mol3DScreenCoord | Mol3DScreenCoord[];
  setViewChangeCallback?: (cb: ((view: number[]) => void) | null) => void;
  setHoverable?: (
    sel: Record<string, unknown>,
    hoverable: boolean,
    hoverCb?: (atom: Mol3DAtomInfo) => void,
    unhoverCb?: (atom: Mol3DAtomInfo) => void,
  ) => void;
  setHoverDuration?: (ms: number) => void;
  setClickable?: (
    sel: Record<string, unknown>,
    clickable: boolean,
    clickCb?: (atom: Mol3DAtomInfo) => void,
  ) => void;
  setSlab?: (near: number, far: number) => void;
  getView?: () => number[];
  setView?: (view: number[], animationDuration?: number) => void;
  pngURI?: () => string;
}

export interface Mol3DNamespace {
  SurfaceType?: { VDW: number; MS: number; SAS: number; SES: number };
  createViewer: (
    element: HTMLElement,
    config: {
      backgroundColor: string;
      backgroundAlpha?: number;
      antialias?: boolean;
      ambientOcclusion?: boolean | { strength?: number; radius?: number };
    },
  ) => Mol3DViewerHandle;
}

declare global {
  interface Window {
    RDKitModule?: RDKitModule;
    initRDKitModule: () => Promise<RDKitModule>;
    $3Dmol?: Mol3DNamespace;
  }
}
