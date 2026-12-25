// The City Document: what the editor edits. The baked network is only the starting point ("base");
// everything the user changes is a property-level patch on top of it, so edits survive re-imports.
import type { BridgeKind, Part } from '../net/model';

export type Id = string;

/** Where a value came from (shown in the inspector and the accuracy view). */
export type Source = 'osm' | 'dp' | 'default' | 'user' | 'survey' | 'import';

/** A path anchor: position, relative Bézier handles (in / out) and height above terrain. */
export interface Anchor { x: number; z: number; ix: number; iz: number; ox: number; oz: number; lift: number }

export interface SectionObj {
  kind: 'section';
  id: Id;
  /** end junctions; the first / last anchors follow their positions */
  a: Id; b: Id;
  path: Anchor[];
  parts: Part[];
  cls: string;
  name: string;
  road: Id;
  surface: 'asphalt' | 'dirt';
  bridge: BridgeKind;
  deck: number;
  elevated: boolean;
  /** below the ground somewhere (an underpass, trench or tunnel; heights are negative) */
  tunnel?: boolean;
  /** sunk roads: roofed from this depth on (m), for subways shallower than the usual 6.5 m */
  roof?: number;
  /** the structure kind pinned by the user (auto height, src/doc/structure.ts); undefined = worked out */
  pin?: import('./structure').StructKind;
  /**
   * Graded road (Cities: Skylines style): a fixed height profile instead of following the terrain — straight grades
   * between stations at most `step` m apart (96 m = 12 terrain cells of 8 m), heights in metres above sea level. The
   * ground is cut and filled to it. Undefined = the road follows the terrain.
   */
  grade?: { step: number; z: number[] };
  /** locked against changes (the road tools' lock mode) */
  locked?: boolean;
  viaduct: boolean;
  /** Development Plan road reserve (m), when measured */
  reserve?: number;
  /** its other name, where the two sides of the road have different ones in the source map (found by search) */
  aka?: string;
  wayIds: number[];
  /** a person checked this section against the ground / imagery */
  verified?: boolean;
  note?: string;
  /** where the width came from */
  widthSrc?: Source;
  /** the catalogue asset it was built from (src/assets) */
  asset?: string;
  /** (created sections) inheritable keys set on the section itself */
  own?: string[];
}

export interface JunctionObj {
  kind: 'junction';
  id: Id;
  x: number; z: number; lift: number;
  signals: boolean;
  /** roundabout: ring centre-line radius and lanes */
  R?: number; ringLanes?: number;
  /** kerb corner radius override (m) */
  rc?: number;
  /** zebra crossings forced on / off */
  crossings?: boolean;
  /** signal phases (default by the number of arms) and the phase shown green */
  phases?: number; phase?: number;
  /** yellow keep-clear box */
  box?: boolean;
  /** free-left slip lanes: from one arm section to the next arm round (width / radius in metres) */
  slips?: { from: Id; to: Id; w?: number; r?: number; crossing?: boolean; island?: 'green' | 'paved'; wall?: boolean; walk?: number }[];
  name?: string;
}

export interface RoadObj {
  kind: 'road';
  id: Id;
  name: string;
  cls: string;
  /** road-level cross-section / surface (set only by edits; passed down to sections that don't override them) */
  parts?: Part[];
  surface?: 'asphalt' | 'dirt';
  /** (created roads) inheritable keys set by the user */
  own?: string[];
}

export type LineKind = 'sewer' | 'storm' | 'water' | 'power' | 'gas' | 'telecom' | 'metro' | 'rail' | 'path' | 'other'
  | 'canal' | 'nalla' | 'hv' | 'transit' | 'site' | 'zone';

export interface LineObj {
  kind: 'line';
  id: Id;
  layer: Id;
  /** flat x,z pairs (tile metres) */
  pts: number[];
  /** metres below ground (negative = above ground, e.g. a viaduct deck) */
  depth: number;
  /** pipe diameter / track or path width (m) */
  size: number;
  name: string;
  props: Record<string, string | number>;
}

export interface BuildingObj {
  kind: 'building';
  id: Id;
  outer: number[];
  holes: number[][];
  h: number; minH: number;
  name: string;
  /** index in the tile's building list (render / roof style) */
  src: number;
  /** building kind (render style) and roof shape, when the base carries them itself (regions) */
  bk?: number; roof?: number;
}

export type LayerGroup = 'reference' | 'surface' | 'elevated' | 'underground';

export interface LayerObj {
  kind: 'layer';
  id: Id;
  name: string;
  group: LayerGroup;
  /** what the layer holds / how it's drawn */
  type: 'roads' | 'junctions' | 'buildings' | 'lines' | 'terrain' | 'water' | 'trees' | 'dp' | 'xyz' | 'osm';
  lineKind?: LineKind;
  visible: boolean;
  locked: boolean;
  opacity: number;
  color?: string;
  url?: string;
  source?: string;
  license?: string;
  order: number;
  /** xyz imagery: which source (a preset, or 'custom' = `url`) */
  preset?: string;
  /** xyz imagery: drawn over the map, or as the ground under roads (2D) */
  mode?: 'over' | 'ground';
  /** xyz imagery: roads over it drawn solid or as see-through ghosts (to check alignment) */
  roads?: 'solid' | 'ghost';
  /** xyz imagery: nudge (metres east, south) to line it up with the map */
  offset?: [number, number];
}

/** What a surveyor found at a DP region. */
export type SurveyStatus = 'unsurveyed' | 'matches' | 'differs' | 'built' | 'unclear';
export const SURVEY_LABEL: Record<SurveyStatus, string> = {
  unsurveyed: 'Not surveyed', matches: 'Matches the plan', differs: 'Differs from the plan', built: 'Built over / encroached', unclear: "Can't tell",
};
export const SURVEY_COLOR: Record<SurveyStatus, string> = { unsurveyed: '#8a8f98', matches: '#16a34a', differs: '#f59e0b', built: '#dc2626', unclear: '#6b7280' };

/**
 * A survey region: a land-use plot or reserved site from the Development Plan (traced from the DP sheets, see
 * tools/dp/regions.py — same id as the traced region), or one drawn by hand, with what was found on the ground.
 * Created the first time a traced region is edited; the shape is a snapshot so re-tracing the sheets can't move it.
 */
export interface RegionObj {
  kind: 'region';
  id: Id;
  /** the traced DP region it came from (tiles/<tile>/dp/regions.json), or undefined for a hand-drawn one */
  src?: string;
  /** DP land use (classes in regions.json) */
  cls: string;
  /** a site reserved for a public purpose (red verge on the sheet) */
  reserved: boolean;
  /** the reservation code printed on the sheet, e.g. "PG 61" */
  code?: string;
  /** outline x,z,… in tile metres, and holes */
  ring: number[];
  holes?: number[][];
  area: number;
  sheet?: string;
  /** where the circled code sits on the sheet */
  marker?: [number, number];
  conf?: number;
  status: SurveyStatus;
  /** what's there today */
  note?: string;
  /** photo / document links */
  links?: string[];
  surveyedBy?: string;
  surveyedAt?: string;
}

export type EarthworkOp = 'shift' | 'level' | 'soften' | 'restore' | 'slope' | 'pad' | 'embank' | 'pond';
export const EARTHWORK_LABEL: Record<EarthworkOp, string> = {
  shift: 'Raise / lower', level: 'Level', soften: 'Soften', restore: 'Restore', slope: 'Slope', pad: 'Pad', embank: 'Embankment / cutting', pond: 'Pond',
};

/**
 * Terraforming, applied in `seq` order on top of the original terrain (the designed ground roads then sit on).
 * Brushes (shift / level / soften / restore) store their dabs; shapes (slope / pad / embank / pond) their geometry.
 * Heights are metres above sea level.
 */
export interface EarthworkObj {
  kind: 'earthwork';
  id: Id;
  op: EarthworkOp;
  seq: number;
  /**
   * shift: x,z,metres per dab · level / soften / restore: x,z,strength (0–1) per dab · slope: xA,zA,xB,zB ·
   * pad / pond: polygon x,z,… · embank: x,z,height,…
   */
  pts: number[];
  /** brush radius / slope or embankment half-width (m) */
  radius: number;
  /** level target / pad height / pond water level (m above sea level); slope: the two end heights */
  height?: number;
  heights?: [number, number];
  /** pond depth below its water level (m) */
  depth?: number;
  /** side slopes as rise per metre (0.5 = 1:2) */
  sideSlope?: number;
  name?: string;
}

/**
 * A plot in the sandbox: its outline, what it's for and which road width its rules go by. What it loses to the DP
 * road and what can be built on it are worked out from the map (src/doc/plot.ts); `rules` overrides the defaults.
 */
export interface PlotObj {
  kind: 'plot';
  id: Id;
  name: string;
  /** outline x,z,… in tile metres */
  ring: number[];
  use: import('./plot').PlotUse;
  /** the section it's entered from (undefined = the widest road along it) */
  front?: Id;
  /** what-if road widths (today's, the DP's) by section, tried in Site Studio; written to the map when it closes */
  roadEdits?: Record<Id, { width?: number; reserve?: number }>;
  /** the rules follow the road's DP width or today's (undefined = DP when the road has one) */
  basis?: 'today' | 'dp';
  /** UDCPR: in a congested area (gaothan, old core: Table 6-A) */
  congested?: boolean;
  /** count the FSI of the strip handed over for the DP road on the rest of the plot */
  credit?: boolean;
  rules?: Partial<import('./plot').PlotRules>;
  /** its buildings, flat mix, parking and rates (Site Studio), and sites saved to compare */
  site?: import('./site').PlotSite;
  options?: import('./site').PlotOption[];
}

export type Obj = SectionObj | JunctionObj | RoadObj | LineObj | BuildingObj | LayerObj | RegionObj | EarthworkObj | PlotObj;
export type Kind = Obj['kind'];
export type ObjOf<K extends Kind> = Extract<Obj, { kind: K }>;

/** Section properties a road-level edit passes down to its sections (unless a section overrides them). */
export const INHERITED: (keyof SectionObj)[] = ['parts', 'cls', 'name', 'surface'];

/** Locator stored with edits to base objects, used to find them again after a re-import. */
export interface Locator { kind: Kind; x: number; z: number; name?: string; wayIds?: number[]; len?: number }

/** One object's entry in the patch. */
export interface PatchEntry {
  /** property overrides */
  set?: Record<string, unknown>;
  /** a whole object created by the user */
  add?: Obj;
  /** a base object deleted by the user */
  del?: true;
  loc?: Locator;
}

export interface MapMeta {
  id: string;
  name: string;
  author: string;
  description: string;
  tile: string;
  created: string;
  updated: string;
  forkedFrom?: { name: string; author: string; url?: string; id: string } | null;
  /** fingerprint of the base network the edits were made on */
  base?: string;
  /** the project in the signed-in user's account this map saves to, and the revision this copy is at */
  /** where it's saved; `owner` when it is someone else's project shared with this user (saved into their file) */
  cloud?: { id: string; rev: number; owner?: string } | null;
  /** the street design standard roads are matched against (irc, pune, mumbai); unset = from the city */
  standard?: string;
}

export interface MapFile {
  format: 'urbanplan/map' | 'pune-remix/map';
  version: 1;
  meta: MapMeta;
  objects: Record<Id, PatchEntry>;
}

export const ROAD_CLASSES = ['trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'busway', 'track'] as const;
export const CLASS_RANK: Record<string, number> = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, busway: 4, unclassified: 5, residential: 5, living_street: 6, service: 7, road: 6, track: 8 };
export const CLASS_LABEL: Record<string, string> = {
  motorway: 'Expressway', trunk: 'Highway', primary: 'Arterial', secondary: 'Sub-arterial', tertiary: 'Collector', busway: 'BRTS',
  unclassified: 'Local', residential: 'Residential', living_street: 'Shared street', service: 'Service lane', track: 'Track', road: 'Road',
};
