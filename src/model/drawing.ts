// The drawing as the engine described it, reduced from its records. Every
// field comes from the file; nothing is filled in.

import type { EngineRecord } from '../bridge/engine.ts';

export type P3 = [number, number, number];
export type P2 = [number, number];

export interface Header {
  format: 'dwg' | 'dxf';
  version: string;
  codepage: string;
  codepage_assumed?: boolean;
  insunits: number;
  measurement: number;
  extmin?: P3;
  extmax?: P3;
  ltscale: number;
  /** 1 colour-dependent plot styles, 0 named. */
  pstylemode?: number;
  layouts: LayoutInfo[];
}

export interface LayoutInfo {
  name: string;
  block: string;
  tab: number;
  /** The plot style table it names, by file name only. */
  styles?: string;
  /** Whether it plots with that table. */
  plot_styles?: boolean;
  /** 0 inches, 1 millimetres, 2 pixels. */
  paper_units?: number;
  /** Plot scale: paper units per drawing unit is scale_num / scale_den. */
  scale_num?: number;
  scale_den?: number;
  /** Paper size in millimetres; 0 when no page is set up. */
  paper_w?: number;
  paper_h?: number;
  /** Quarter turns. */
  rotation?: number;
  plot_type?: number;
  /** Linetypes in viewports scaled to paper space. */
  psltscale?: boolean;
  /** Whether objects plot with their lineweights. */
  plot_lw?: boolean;
}

/** Non-graphical objects of one type, found from the root dictionary down. */
export interface ObjectCount {
  name: string;
  count: number;
  unknown: boolean;
  /**
   * How many are defaults every drawing carries and a CAD program makes again
   * when a file lacks them: the three default materials, and the standard
   * dictionaries of the root that hold nothing else. Absent when none.
   */
  defaults?: number;
  /**
   * How many of the unknown ones the engine kept as they were read from a
   * DWG file, which a DWG copy of the same version carries. Absent when none.
   */
  raw?: number;
}

export interface Layer {
  name: string;
  on: boolean;
  frozen: boolean;
  locked: boolean;
  plot: boolean;
  /** Hundredths of a millimetre; -3 the default. */
  lw?: number;
  /** Its named plot style. */
  pstyle?: string;
  /** Transparency in percent; absent when opaque. */
  tr?: number;
  color: number;
  rgb?: string;
  linetype: string;
  entities: number;
}

export interface Linetype {
  name: string;
  description: string;
  pattern: number[];
}

export interface Style {
  name: string;
  font: string;
  bigfont: string;
  kind: 'shx' | 'ttf' | 'unknown';
  backwards: boolean;
  upside: boolean;
  height: number;
  width: number;
}

export interface Block {
  name: string;
  base: P3;
  layout: boolean;
  anonymous: boolean;
  external: boolean;
  overlay: boolean;
  dependent: boolean;
  path_present: boolean;
  xref_file?: string;
  xref_folder?: string;
  units?: number;
  attributes: string[];
  entities: number;
}

export interface Attrib {
  h: string;
  tag: string;
  layer: string;
  raw: string;
  at: P3;
  align?: P3;
  height: number;
  rot: number;
  style: string;
  backwards?: boolean;
  n?: P3;
}

/** One entity record; geometry fields depend on the kind. */
export interface Entity {
  h: string;
  kind: string;
  layer: string;
  owner: string;
  color: number;
  rgb?: string;
  lt: string;
  lts?: number;
  /** Hundredths of a millimetre; -2 by block, -3 the default; absent by layer. */
  lw?: number;
  /** A named plot style of its own, "ByBlock", or "?" when not found; absent by layer. */
  pstyle?: string;
  /** Transparency in percent, 0 opaque to 90; 100 by block; absent by layer. */
  tr?: number;
  /** MTEXT: a background fill, 1 its own colour, 2 the window's; its colour and reach. */
  bg?: number;
  bg_color?: number;
  bg_rgb?: string;
  bg_scale?: number;
  /** Hatch: a gradient fill. */
  gradient?: boolean;
  /** Hatch: pattern lines, each angle, base x, y, offset x, y, then dashes. */
  plines?: number[][];
  invisible?: boolean;
  /** A digest of the entity's extended data, when it has any. */
  xd?: string;
  unknown?: boolean;
  proxy?: boolean;
  // Geometry, by kind.
  a?: P3;
  b?: P3;
  c?: P3;
  r?: number;
  a0?: number;
  a1?: number;
  n?: P3;
  major?: P3;
  ratio?: number;
  t0?: number;
  t1?: number;
  pts?: number[][];
  bulges?: number[];
  closed?: boolean;
  elev?: number;
  d3?: boolean;
  degree?: number;
  periodic?: boolean;
  ctrl?: P3[];
  knots?: number[];
  weights?: number[];
  fit?: P3[];
  flags?: number;
  flags1?: number;
  /** Spline knot parametrization: 0 chord, 1 square root, 2 uniform, 15 custom. */
  kp?: number;
  tan0?: P3;
  tan1?: P3;
  ktol?: number;
  ctol?: number;
  ftol?: number;
  at?: P3;
  align?: P3;
  halign?: number;
  valign?: number;
  raw?: string;
  height?: number;
  rot?: number;
  style?: string;
  wf?: number;
  backwards?: boolean;
  upside?: boolean;
  width?: number;
  attach?: number;
  tag?: string;
  prompt?: string;
  block?: string;
  sx?: number;
  sy?: number;
  sz?: number;
  cols?: number;
  rows?: number;
  cs?: number;
  rs?: number;
  attribs?: Attrib[];
  text?: string;
  measurement?: number;
  measurement_kind?: 'length' | 'angle';
  dimension_factor?: number;
  dimension_suffix?: string;
  /** Dimension: its type flags, style, definition points and placing. */
  dtype?: number;
  dimstyle?: string;
  def?: P3;
  ins?: P3;
  p1?: P3;
  p2?: P3;
  vertex?: P3;
  arcpt?: P3;
  drot?: number;
  erot?: number;
  trot?: number;
  hdir?: number;
  dattach?: number;
  lsf?: number;
  lss?: number;
  flip1?: boolean;
  flip2?: boolean;
  leader?: number;
  feature?: P3;
  leader_end?: P3;
  arc_center?: P3;
  arc_a0?: number;
  arc_a1?: number;
  partial?: boolean;
  has_leader?: boolean;
  lp1?: P3;
  lp2?: P3;
  pattern?: string;
  solid?: boolean;
  loops?: P2[][];
  /** Hatch: pattern type, angle (radians) and scale, and its style. */
  ptype?: number;
  pangle?: number;
  pscale?: number;
  double?: boolean;
  assoc?: boolean;
  hstyle?: number;
  npaths?: number;
  nedges?: number;
  /** HATCH: a digest of its exact boundary edges, pattern lines and seeds. IMAGE: a digest of its clip and display settings. */
  sig?: string;
  /** The same digest without positions, with their count and their sum. */
  shape?: string;
  npts?: number;
  psum?: P2;
  u?: P3;
  v?: P3;
  size?: P2;
  /** IMAGE: the handle of the definition it shows. */
  imagedef?: string;
  path_present?: boolean;
  w?: number;
  ht?: number;
  view?: P2;
  view_height?: number;
  id?: number;
  twist?: number;
  target?: P3;
  view_dir?: P3;
  /** Viewport: layers frozen in this viewport only. */
  frozen?: string[];
  /** Viewport: turned off. */
  off?: boolean;
  /** Viewport: clipped to an outline other than its rectangle. */
  clip_shape?: boolean;
  /** Viewport: a perspective view. */
  perspective?: boolean;
  /** VIEWPORT: the handle of the visual style it shows with, if any. */
  vstyle?: string;
  class?: string;
}

/**
 * The content of one non-graphical object whose content the engine reads
 * (Objects.cs): a digest of what it holds, or a draw-order table's pairs.
 */
export interface ObjectContent {
  h: string;
  /** The DXF name of its type, as in the object census. */
  name: string;
  /** The owner's handle; empty when it has none. */
  owner: string;
  /**
   * The entity or table entry it hangs on, through dictionaries; empty when
   * it hangs on the root dictionary.
   */
  top: string;
  /**
   * The type of the nearest object above it that is not a dictionary, such
   * as the view style or material an xrecord hangs on. Absent when none.
   */
  under?: string;
  sig?: string;
  /** SORTENTSTABLE: [entity handle, sort handle]. */
  pairs?: Array<[string, string]>;
  /**
   * An object of a type the CAD library does not read, kept as it was read
   * from a DWG file: `sig` is a digest of its bytes.
   */
  raw?: true;
  /** For `raw`: how many handles it refers to that the drawing does not hold. */
  miss?: number;
}

export interface ClassInfo {
  name: string;
  cpp: string;
  app: string;
  /** The count the file states, which can include objects since erased. */
  instances: number;
  /** How many objects of it the drawing holds, which a copy must keep. */
  live?: number;
  entity: boolean;
  unknown: number;
  /** Objects of it the engine kept as read, which a same-version DWG copy carries. */
  raw?: number;
}

export interface Drawing {
  header: Header;
  layers: Layer[];
  linetypes: Linetype[];
  styles: Style[];
  blocks: Map<string, Block>;
  externals: Array<{ kind: string; name: string; path_present: boolean }>;
  entities: Entity[];
  /** Entities by owner block record name. */
  byOwner: Map<string, Entity[]>;
  kinds: Map<string, number>;
  classes: ClassInfo[];
  objects: ObjectCount[];
  /** Object content, read with the entities. */
  contents: ObjectContent[];
  /** What the reader said about the file: its first distinct messages. */
  notes: Array<{ level: 'error' | 'warning'; text: string; count: number }>;
  end: {
    entities: number;
    unknown: number;
    proxies: number;
    unknown_objects: number;
    errors: number;
    warnings: number;
    /** Messages past the first ones kept in `notes`. */
    notes_more?: number;
    ms: number;
  };
}

export function emptyDrawing(): Drawing {
  return {
    header: {
      format: 'dwg',
      version: '',
      codepage: '',
      insunits: 0,
      measurement: 0,
      ltscale: 1,
      layouts: [],
    },
    layers: [],
    linetypes: [],
    styles: [],
    blocks: new Map(),
    externals: [],
    entities: [],
    byOwner: new Map(),
    kinds: new Map(),
    classes: [],
    objects: [],
    contents: [],
    notes: [],
    end: {
      entities: 0,
      unknown: 0,
      proxies: 0,
      unknown_objects: 0,
      errors: 0,
      warnings: 0,
      ms: 0,
    },
  };
}

/** Fold one engine record into the drawing. */
export function reduce(d: Drawing, r: EngineRecord): void {
  const { p: _p, type, ...rest } = r;
  switch (type) {
    case 'header':
      d.header = rest as unknown as Header;
      return;
    case 'layer':
      d.layers.push(rest as unknown as Layer);
      return;
    case 'linetype':
      d.linetypes.push(rest as unknown as Linetype);
      return;
    case 'style':
      d.styles.push(rest as unknown as Style);
      return;
    case 'block': {
      const b = rest as unknown as Block;
      d.blocks.set(b.name, b);
      return;
    }
    case 'external':
      d.externals.push(
        rest as unknown as {
          kind: string;
          name: string;
          path_present: boolean;
        },
      );
      return;
    case 'entity': {
      const e = rest as unknown as Entity;
      d.entities.push(e);
      const list = d.byOwner.get(e.owner);
      if (list) list.push(e);
      else d.byOwner.set(e.owner, [e]);
      return;
    }
    case 'kind':
      d.kinds.set(String(rest.name), Number(rest.count));
      return;
    case 'class':
      d.classes.push(rest as unknown as ClassInfo);
      return;
    case 'object':
      d.objects.push(rest as unknown as ObjectCount);
      return;
    case 'content':
      d.contents.push(rest as unknown as ObjectContent);
      return;
    case 'note':
      d.notes.push(rest as unknown as Drawing['notes'][number]);
      return;
    case 'end':
      d.end = rest as unknown as Drawing['end'];
      return;
  }
}

/** The release that wrote a version code. */
export const RELEASES: Record<string, string> = {
  AC1009: 'R11/R12',
  AC1012: 'R13',
  AC1014: 'R14',
  AC1015: 'AutoCAD 2000',
  AC1018: 'AutoCAD 2004',
  AC1021: 'AutoCAD 2007',
  AC1024: 'AutoCAD 2010',
  AC1027: 'AutoCAD 2013',
  AC1032: 'AutoCAD 2018',
};

export const MODEL = '*Model_Space';

/** The layout a block record belongs to, or null for an ordinary block. */
export function layoutOf(d: Drawing, owner: string): string | null {
  const found = d.header.layouts.find(
    (l) => l.block.toLowerCase() === owner.toLowerCase(),
  );
  if (found) return found.name;
  if (owner.toLowerCase() === '*model_space') return 'Model';
  if (owner.toLowerCase().startsWith('*paper_space')) return owner;
  return null;
}

/** Block record names whose entities lie in the chosen space. */
export function spaceBlocks(d: Drawing, space: string): string[] {
  if (space === 'all')
    return [...d.blocks.values()].filter((b) => b.layout).map((b) => b.name);
  const want = space.toLowerCase();
  if (want === 'model') {
    const model = [...d.blocks.keys()].find(
      (n) => n.toLowerCase() === '*model_space',
    );
    return [model ?? MODEL];
  }
  const layout = d.header.layouts.find((l) => l.name.toLowerCase() === want);
  return layout ? [layout.block] : [];
}

/** The layout names a --space flag may take. */
export function spaceNames(d: Drawing): string[] {
  return d.header.layouts.map((l) => l.name);
}
