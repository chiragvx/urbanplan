// The rendered city, driven by the City Document. Roads update the moment they're edited; the things that react to
// roads (terrain carving, buildings cut back from roads, trees, rail snapping) refresh lazily per region —
// on idle or when the 3D view is opened.
import * as THREE from 'three/webgpu';
import { mix, texture, vertexColor } from 'three/tsl';
import { GeomBuilder, rgbHex, signedArea } from '../build/geom';
import { buildBuildings } from '../build/buildings';
import { clearOfRoads, RoadIndex, shapesOf } from '../build/roadcut';
import { buildRail } from '../build/rail';
import { autoRail, railStamps } from '../build/railauto';
import { lowBridges, raised } from '../build/railunder';
import { buildTerrainPatch, buildTerrainSkirt, buildWater } from '../build/terrain';
import { shiftInto } from '../geo/heightfield';
import { GREENS, placeTrees, treeGeometry, type TreeInstance } from '../build/vegetation';
import { buildPlotModel } from '../build/plotmesh';
import { plantGeometries, PLANT_GREENS } from '../build/plants';
import { landuseRect, landuseUV, type Materials, detailEye, detailRange, buildingLod, buildingReach, packReach, REACH_FROM, REACH_MAX } from '../render/materials';
import type { Building, TileData } from '../data/tile';
import type { Heightfield } from '../geo/heightfield';
import { RoadRaster } from '../geo/roadraster';
import { COVER_IN, MESH_LAYERS, stampTargetsOf, type MeshLayer, type Packed, type Stamp } from '../net/generate';
import type { Compiler } from '../doc/compile';
import type { CityDoc, Change } from '../doc/doc';
import type { BuildingObj, Id, LineObj, PlotObj, SectionObj } from '../doc/types';
import type { PlotReport } from '../doc/plot';
import { ringOf, UNIT_COLOR, type SiteReport } from '../doc/site';
import { triangles } from '../doc/ground';
import { hex, prismTris, type Box } from '../build/prism';
import { LINE_COLOR } from '../doc/base';
import { ChunkSet, type ChunkItem } from './chunks';
import { releaseAfterUpload } from '../render/release';
import { buildStations, type Station } from '../build/station';
import { buildRailStations, onPlatform } from '../build/railstation';
import { airfieldCover, buildAirfield, inOutline, type Airport, type Cover } from '../build/airfield';
import { buildAssets3d, carves, stampChannel, type AssetItem } from '../build/assets3d';
import { assetOf, lineShape } from '../assets';
import type { Graphics } from '../render/engine';
import { DARK, dimmed, groundColor, planDark, themed, waterColor } from '../render/look';
import earcut from 'earcut';
import { TerrainHoles } from './holes';

type Region = [number, number, number, number];

/** terrain / tree chunk size (m): a piece of a region is 4 × 4 of them, so chunks survive window moves */
const CHUNK = 512;
interface TChunk { key: string; wx0: number; wz0: number; wx1: number; wz1: number; cx: number; cz: number; radius: number; hi: THREE.Mesh; lo: THREE.Mesh }
interface TreeChunk { list: TreeInstance[]; hi: THREE.InstancedMesh; lo: THREE.InstancedMesh; cx: number; cz: number; x0: number; z0: number }

const pack = (gb: GeomBuilder): Packed | undefined => gb.idx.length
  ? { pos: new Float32Array(gb.pos), nor: new Float32Array(gb.nor), col: new Float32Array(gb.col), uv: new Float32Array(gb.uv), idx: new Uint32Array(gb.idx) }
  : undefined;


/** Unlit plan-view materials (2D): flat colours, no tone mapping surprises — a light and a dark map style. */
function planMaterials(landuse: THREE.Texture) {
  const vc = (dark: number) => {
    const m = new THREE.MeshBasicNodeMaterial();
    m.colorNode = dimmed(vertexColor().rgb, dark);
    return m;
  };
  const terrain = new THREE.MeshBasicNodeMaterial();
  terrain.colorNode = groundColor(texture(landuse, landuseUV()).rgb);
  const asphalt = vc(DARK.asphalt), paving = vc(DARK.paving), concrete = vc(DARK.concrete);
  const markings = vc(DARK.markings);
  asphalt.polygonOffset = true; asphalt.polygonOffsetFactor = -1; asphalt.polygonOffsetUnits = -1;
  markings.polygonOffset = true; markings.polygonOffsetFactor = -4; markings.polygonOffsetUnits = -4;
  const roofs = new THREE.MeshBasicNodeMaterial();
  roofs.colorNode = themed(0xf6f6f5, 0x434346);
  const water = new THREE.MeshBasicNodeMaterial();
  water.colorNode = waterColor();
  return { terrain, asphalt, paving, markings, concrete, roofs, water };
}

/** Draw distances (m) per look: the simple look leans on a closer haze and drops small detail sooner. */
const DIST: Record<Graphics, { treesHi: number; treesLo: number; buildings?: number; /** roof details: start to go, gone */ detail: [number, number]; markings: number; paving: number; terrainHi: number }> = {
  simple: { treesHi: 200, treesLo: 2200, buildings: 4500, detail: [160, 300], markings: 450, paving: 1000, terrainHi: 600 },
  high: { treesHi: 700, treesLo: 6000, detail: [280, 520], markings: 900, paving: 1600, terrainHi: 900 },
};

export class World {
  readonly scene: THREE.Scene;
  /** everything; clipped to a small square round a plot in Site Studio (see setClip) */
  readonly root = new THREE.ClippingGroup();
  roads!: ChunkSet<MeshLayer>;
  paths!: ChunkSet<MeshLayer>;
  buildings!: ChunkSet<'roofs' | 'detail'>;
  /** terrain in 512 m chunks keyed by their world position (they outlive a region's window moves) */
  terrain: TChunk[] = [];
  skirt!: THREE.Mesh;
  water!: THREE.Mesh;
  rail = new THREE.Group();
  metro = new THREE.Group();
  /** airports, a group each (made when the window first reaches one) */
  airfields = new THREE.Group();
  trees = new THREE.Group();
  utilities = new THREE.Group();
  /** pond water surfaces (terraforming) */
  ponds = new THREE.Group();
  /** sandbox plots: the land lost to the DP road, the buildable footprint and the envelope (3D only) */
  plots = new THREE.Group();
  private plantGeos?: THREE.BufferGeometry[];
  /** the planting's instanced meshes, kept from one rebuild to the next: three's WebGPU renderer builds an
   *  instanced mesh's shaders afresh for every new one (it keys them by the object), a long stall on every edit */
  private plantIMs: (THREE.InstancedMesh | undefined)[] = [];
  private plotM?: { lost: THREE.Material; net: THREE.Material; mass: THREE.Material; edge: THREE.LineBasicNodeMaterial; build: THREE.Material; floor: THREE.LineBasicNodeMaterial; clash: THREE.LineBasicNodeMaterial; flag: THREE.LineBasicNodeMaterial; solid: THREE.Material; glass: THREE.Material };
  private utilityLayers = new Map<Id, THREE.Mesh>();
  /** catalogue assets that aren't streets / tracks / pipes (canals, power lines, structures, areas), per layer */
  readonly assets = new THREE.Group();
  private assetLayers = new Map<Id, THREE.Group>();
  private assetsDirty = false;
  private assetMat: THREE.MeshLambertNodeMaterial;
  /** stations: a step lighter than the buildings in the dark theme, the line's colour kept */
  private stationMat: THREE.MeshLambertNodeMaterial;
  /** last extent of lines that cut the terrain (so an edit refreshes where they were) */
  private lineExtent = new Map<Id, Region>();
  /** trees in 512 m chunks keyed by their world position */
  private treeChunks = new Map<string, TreeChunk>();
  raster: RoadRaster;
  targets: Float32Array;
  /** building footprints' extents; their meshes are generated when their chunk is (not kept in memory) */
  private bItems = new Map<Id, ChunkItem & { /** how far off it can be seen from (m) */ reach: number }>();
  /** buildings dropped because a road runs through them (not drawn, not pickable) */
  private bDropped = new Set<Id>();
  graphics: Graphics = 'simple';
  private lastExtent = new Map<string, { x0: number; z0: number; x1: number; z1: number }>();
  private dirty: Region[] = [];
  private railDirty = false;
  private utilDirty = new Set<Id>();
  plan = false;
  xray = false;
  private planM: ReturnType<typeof planMaterials>;
  /** set when something visible changed (plan view renders on demand) */
  needsRender = true;
  /** open cuts (underpass trenches): the terrain isn't drawn inside them */
  readonly holes: TerrainHoles;
  /** where the heightfield's grid was when `targets` was laid out (a region's window moves it) */
  private gx0 = 0; private gz0 = 0;

  /** a region's window (pieces stream in around the camera) rather than a whole tile */
  readonly region: boolean;

  constructor(
    scene: THREE.Scene, public tile: TileData, readonly hf: Heightfield, readonly doc: CityDoc,
    readonly C: Compiler, readonly M: Materials, readonly landuse: THREE.Texture,
  ) {
    this.scene = scene;
    this.region = tile.ox !== undefined;
    this.raster = new RoadRaster(tile.half, tile.ox, tile.oz);
    this.targets = new Float32Array(hf.n * hf.n).fill(NaN);
    this.gx0 = hf.x0; this.gz0 = hf.z0;
    this.planM = planMaterials(landuse);
    this.holes = new TerrainHoles(tile.half, tile.ox, tile.oz);
    M.terrain.maskNode = this.holes.keep;
    this.planM.terrain.maskNode = this.holes.keep;
    this.assetMat = new THREE.MeshLambertNodeMaterial();
    this.assetMat.colorNode = vertexColor().rgb;
    this.stationMat = new THREE.MeshLambertNodeMaterial();
    this.stationMat.colorNode = mix(vertexColor().rgb, vertexColor().rgb.mul(DARK.station), planDark);
    scene.add(this.root);
    this.root.add(this.rail, this.metro, this.airfields, this.trees, this.utilities, this.ponds, this.assets, this.plots);
  }

  /** Initial build of everything (after compiler.full()). */
  build(progress: (f: number, msg: string) => void = () => {}) {
    const { hf, M, C } = this;
    const items = (k: string) => C.mesher.items.get(k);
    const roadMats = { asphalt: M.asphalt, paving: M.paving, markings: M.markings, concrete: M.concrete } as Record<MeshLayer, THREE.Material>;
    // big chunks: fewer draw calls (an edit re-packs a chunk's items, which is a plain copy)
    this.roads = new ChunkSet(MESH_LAYERS, { ...roadMats }, items, 800, { markings: { receive: false, maxDist: 900 }, paving: { maxDist: 1600 }, concrete: { cast: true } });
    this.paths = new ChunkSet(MESH_LAYERS, { ...roadMats }, items, 800, { paving: { maxDist: 1300 } });
    const keys = [...C.mesher.items.keys()];
    this.roads.touch(keys.filter((k) => k[0] !== 'p'));
    this.paths.touch(keys.filter((k) => k[0] === 'p'));
    this.roads.flush(); this.paths.flush();
    this.root.add(this.roads.group, this.paths.group);
    for (const [k, it] of C.mesher.items) this.lastExtent.set(k, { x0: it.x0, z0: it.z0, x1: it.x1, z1: it.z1 });

    progress(0.6, 'Fitting the ground to the roads…');
    C.mesher.stampTargets(this.targets);
    stampTargetsOf(hf, this.targets, this.trackStamps(), (x, z) => hf.sample(x, z));
    this.stampChannels();
    hf.conform(this.targets);
    this.holes.update(this.gridRect(), this.holeStamps());
    C.mesher.stampRaster(this.raster);
    this.ensureTerrain(this.gridRect());
    this.skirt = new THREE.Mesh(buildTerrainSkirt(hf), M.skirt);
    this.water = new THREE.Mesh(buildWater(this.tile, hf), M.water);
    this.water.receiveShadow = true;
    this.root.add(this.skirt, this.water);

    progress(0.75, `Raising ${this.doc.ids('building').size.toLocaleString()} buildings…`);
    this.buildings = new ChunkSet<'roofs' | 'detail'>(['roofs', 'detail'], { roofs: M.roofs, detail: M.roofDetail }, (k) => this.bItems.get(k), 400, { roofs: { cast: true }, detail: { cast: true, near: DIST.simple.detail[1] } });
    for (const b of this.doc.all('building')) this.buildBuilding(b);
    this.buildings.touch(this.bItems.keys());
    this.buildings.flush();
    this.root.add(this.buildings.group);

    progress(0.85, 'Laying railway and metro…');
    this.buildRail();
    this.buildAirfields();
    this.buildAssets();
    progress(0.9, 'Planting trees…');
    this.buildTrees();
  }

  /** The world square the terrain grid covers. */
  gridRect(): Region { const h = this.hf; return [h.x0, h.z0, h.x0 + 2 * h.half, h.z0 + 2 * h.half]; }

  /** Terrain chunks for every 512 m square over a rectangle (geometry built from the current heightfield). */
  private ensureTerrain(r: Region, build = true) {
    const g = this.gridRect(), C = CHUNK;
    const x0 = Math.max(r[0], g[0]), z0 = Math.max(r[1], g[1]), x1 = Math.min(r[2], g[2]), z1 = Math.min(r[3], g[3]);
    const have = new Set(this.terrain.map((c) => c.key));
    const mat = this.plan ? this.planM.terrain : this.M.terrain;
    for (let cz = Math.floor(z0 / C); cz * C < z1; cz++) for (let cx = Math.floor(x0 / C); cx * C < x1; cx++) {
      const key = `${cx},${cz}`;
      if (have.has(key)) continue;
      const wx0 = Math.max(cx * C, g[0]), wz0 = Math.max(cz * C, g[1]), wx1 = Math.min((cx + 1) * C, g[2]), wz1 = Math.min((cz + 1) * C, g[3]);
      if (wx1 - wx0 < this.hf.cell || wz1 - wz0 < this.hf.cell) continue;
      const hi = new THREE.Mesh(new THREE.BufferGeometry(), mat), lo = new THREE.Mesh(new THREE.BufferGeometry(), mat);
      for (const m of [hi, lo]) { m.receiveShadow = true; m.matrixAutoUpdate = false; m.frustumCulled = false; this.root.add(m); }
      const c: TChunk = { key, wx0, wz0, wx1, wz1, cx: (wx0 + wx1) / 2, cz: (wz0 + wz1) / 2, radius: Math.hypot(wx1 - wx0, wz1 - wz0) / 2 + 50, hi, lo };
      this.terrain.push(c);
      if (build) this.rebuildChunk(c);
    }
  }

  /** A chunk's grid range on the current heightfield. */
  private chunkRange(c: TChunk) {
    const h = this.hf, n = h.n - 1;
    return { i0: Math.max(0, Math.round((c.wx0 - h.x0) / h.cell)), j0: Math.max(0, Math.round((c.wz0 - h.z0) / h.cell)), i1: Math.min(n, Math.round((c.wx1 - h.x0) / h.cell)), j1: Math.min(n, Math.round((c.wz1 - h.z0) / h.cell)) };
  }

  private rebuildChunk(c: TChunk) {
    const g = this.chunkRange(c);
    c.hi.geometry.dispose(); c.lo.geometry.dispose();
    c.hi.geometry = buildTerrainPatch(this.hf, g.i0, g.j0, g.i1, g.j1, 1);
    c.lo.geometry = buildTerrainPatch(this.hf, g.i0, g.j0, g.i1, g.j1, 4);
    c.hi.frustumCulled = c.lo.frustumCulled = true;
    releaseAfterUpload(c.hi.geometry); releaseAfterUpload(c.lo.geometry);
  }

  /** Drop terrain and tree chunks outside a rectangle (a region's window moved off them). */
  private dropOutside(r: Region) {
    const out = (x0: number, z0: number, x1: number, z1: number) => x1 <= r[0] || x0 >= r[2] || z1 <= r[1] || z0 >= r[3];
    this.terrain = this.terrain.filter((c) => {
      if (!out(c.wx0, c.wz0, c.wx1, c.wz1)) return true;
      this.root.remove(c.hi, c.lo); c.hi.geometry.dispose(); c.lo.geometry.dispose();
      return false;
    });
    for (const [k, c] of this.treeChunks) if (out(c.x0, c.z0, c.x0 + CHUNK, c.z0 + CHUNK)) { this.trees.remove(c.hi, c.lo); c.hi.dispose(); c.lo.dispose(); this.treeChunks.delete(k); }
  }

  /**
   * A region's window moved: the heightfield is already on the new centre (the overlap carried over). The grids
   * that follow it shift too (road cut targets, road footprint, cut-outs), and terrain / trees off the new window go.
   * The pieces that arrived are then `settle`d one by one, and `endMove` finishes the window-wide things.
   */
  beginMove(tile: TileData) {
    const { hf } = this;
    const targets = new Float32Array(hf.n * hf.n).fill(NaN);
    shiftInto(this.targets, this.gx0, this.gz0, targets, hf.x0, hf.z0, hf.n, hf.cell);
    this.targets = targets;
    this.gx0 = hf.x0; this.gz0 = hf.z0;
    this.tile = tile;
    this.raster = this.raster.movedTo(tile.ox ?? 0, tile.oz ?? 0);
    this.holes.moveTo(tile.ox ?? 0, tile.oz ?? 0);
    this.railCut = null;
    this.dropOutside(this.gridRect());
    this.terrainRev++;
  }

  /** One piece of a region arrived (its roads are compiled): cut the ground under them, its terrain, trees and buildings. */
  settle(rect: Region) {
    const M = 48, r: Region = [rect[0] - M, rect[1] - M, rect[2] + M, rect[3] + M];
    this.raster.clear(r);
    this.C.mesher.stampRaster(this.raster, r);
    // (the roads round it: a building chunk reaches past the piece)
    const R = 600;
    this.roadIx = new RoadIndex(shapesOf(this.C, this.doc, [rect[0] - R, rect[1] - R, rect[2] + R, rect[3] + R]));
    this.ensureTerrain(rect, false);
    this.syncTerrain(r);
    this.plantTrees(rect);
    const ids: Id[] = [];
    for (const [id, it] of this.bItems) if (it.x1 >= rect[0] && it.x0 <= rect[2] && it.z1 >= rect[1] && it.z0 <= rect[3]) ids.push(id);
    this.buildings.touch(ids);
    this.buildings.flush();
    this.roadIx = null;
    this.needsRender = true;
  }

  /** A region's window move is done: water, rail and ponds over the new window. */
  endMove() {
    this.water.geometry.dispose();
    this.water.geometry = buildWater(this.tile, this.hf);
    this.railDirty = false;
    this.buildRail();
    this.buildAirfields();
    this.buildPonds();
    this.applyLayers();
    this.needsRender = true;
  }

  // ---------------- buildings ----------------

  private asBuilding(b: BuildingObj): Building {
    const src = this.tile.buildings[b.src];
    return { outer: new Float32Array(b.outer), holes: b.holes.map((h) => new Float32Array(h)), h: b.h, minH: b.minH, kind: b.bk ?? src?.kind ?? 0, roof: b.roof ?? src?.roof ?? 0, name: b.name, id: b.src >= 0 ? b.src : 100000 + (hashId(b.id) % 100000) };
  }

  /** Register a building (its extent); the mesh is made when its chunk is built. */
  private buildBuilding(b: BuildingObj | undefined, id?: Id) {
    const key = b?.id ?? id!;
    this.bGrid = null;
    if (!b) { this.bItems.delete(key); this.bDropped.delete(key); return; }
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < b.outer.length; i += 2) { x0 = Math.min(x0, b.outer[i]); x1 = Math.max(x1, b.outer[i]); z0 = Math.min(z0, b.outer[i + 1]); z1 = Math.max(z1, b.outer[i + 1]); }
    const self = this;
    this.bItems.set(key, { get layers() { return self.buildingMesh(key) ?? {}; }, x0, z0, x1, z1, reach: buildingReach(Math.abs(signedArea(b.outer)), b.h) });
  }

  /** the outlines of the roads as they are now, for buildings to keep clear of (null: to be gathered again) */
  private roadIx: RoadIndex | null = null;
  private roadShapes(): RoadIndex { return (this.roadIx ??= new RoadIndex(shapesOf(this.C, this.doc))); }

  /** A building's mesh (without the strip a road takes, or nothing when a main road runs over it). */
  private buildingMesh(id: Id): { roofs?: Packed; detail?: Packed } | undefined {
    const b = this.doc.get<'building'>(id);
    if (!b) return undefined;
    // (cleared off the studio's plot: the scheme stands there instead)
    if (this.cleared && b.outer.length >= 6) {
      let cx = 0, cz = 0;
      for (let i = 0; i < b.outer.length; i += 2) { cx += b.outer[i]; cz += b.outer[i + 1]; }
      if (inRing(cx / (b.outer.length / 2), cz / (b.outer.length / 2), this.cleared)) return undefined;
    }
    const kept = clearOfRoads(this.asBuilding(b), this.roadShapes());
    if (!kept.length) { this.bDropped.add(id); return undefined; }
    this.bDropped.delete(id);
    const m = buildBuildings(kept, this.hf);
    const all = pack(m.body), reach = this.bItems.get(id)?.reach ?? REACH_MAX;
    let foot = Infinity;
    if (all) for (let i = 1; i < all.pos.length; i += 3) foot = Math.min(foot, all.pos[i]);
    if (all) for (let i = 0; i < all.uv.length / 2; i++) all.uv[i * 2] = packReach(reach, all.pos[i * 3 + 1] - foot);
    return { roofs: all, detail: pack(m.detail) };
  }

  // ---------------- rail / metro ----------------

  /** where railways are off the ground (their boxes): a road changed there can raise or lower one */
  private railUps: Region[] = [];
  /** The railway bridges that stay near the ground (src/build/railunder.ts), by line: over whole lines, not cut to the window. */
  private lowRails(): Set<Id> {
    const g = this.gridRect(), M = this.C.mesher, hf = this.hf;
    const lines = this.doc.linesOf('rail').filter((l) => { if (lineShape(l) !== 'route' || l.pts.length < 4) return false; const b = lineBox(l.pts, 0); return b[0] < g[2] && b[2] > g[0] && b[1] < g[3] && b[3] > g[1]; });
    const rails = lines.map((l): TileData['rails'][number] => ({ pts: new Float32Array(l.pts), bridge: l.props.bridge === 1 || l.depth < -0.5, tunnel: l.depth > 3, layer: l.depth < -0.5 ? Math.max(1, Math.round(-l.depth / 7.5)) : 0, service: false, metro: false, ...(assetOf(l) ? { deck: -l.depth } : {}) }));
    this.railUps = lines.flatMap((l, i) => (raised(rails[i]) ? [lineBox(l.pts, 10) as Region] : []));
    const near = (p: Float32Array) => { const b = lineBox(p, 0); return this.railUps.some((r) => b[0] < r[2] && b[2] > r[0] && b[1] < r[3] && b[3] > r[1]); };
    const roads = [...M.geos.values()].filter((r) => near(r.pts)).map((r) => {
      const z = M.levelOf(r), P = r.pts;
      return { pts: P, above: (i: number, f: number) => { const x = P[i * 2] + (P[i * 2 + 2] - P[i * 2]) * f, y = P[i * 2 + 1] + (P[i * 2 + 3] - P[i * 2 + 1]) * f; return z(r.cum[i] + (r.cum[i + 1] - r.cum[i]) * f, x, y) - hf.sample(x, y); } };
    });
    const low = lowBridges(rails, roads);
    return new Set(lines.filter((_, i) => low[i]).map((l) => l.id));
  }

  private railsFromDoc(layer: 'rail' | 'metro', low?: Set<Id>): TileData['rails'] {
    const lines = this.doc.linesOf(layer).filter((l) => lineShape(l) === 'route' && l.pts.length >= 4);
    // a region: city-wide lines, cut to the window (the heightfield only covers that)
    const parts: [LineObj, number[]][] = this.region ? lines.flatMap((l) => clipPolyline(l.pts, this.gridRect(), 2).map((p) => [l, p] as [LineObj, number[]])) : lines.map((l) => [l, l.pts]);
    return parts.filter(([, pts]) => pts.length >= 4).flatMap(([l, pts]) => {
      const a = assetOf(l), p = a?.profile.type === 'track' ? a.profile : undefined;
      const r: TileData['rails'][number] = {
        pts: new Float32Array(pts),
        bridge: l.props.bridge === 1 || l.depth < -0.5, tunnel: l.depth > 3 || p?.structure === 'tunnel', layer: l.depth < -0.5 ? Math.max(1, Math.round(-l.depth / 7.5)) : 0,
        service: l.props.service === 1, metro: layer === 'metro', both: l.props.both === 1, low: low?.has(l.id),
        ...(p ? { tracks: p.tracks, tc: p.tc, gauge: p.gauge, formation: p.formation, deck: l.depth < -0.5 ? -l.depth : undefined } : {}),
      };
      // a track drawn at grade: viaduct / at grade / tunnel worked out per stretch, as roads do (auto height)
      return p && p.structure === 'grade' && !r.bridge && !r.tunnel && Math.abs(l.depth) <= 0.5 ? autoRail(r, this.hf, (x, z) => this.waterAt(x, z), -l.depth) : [r];
    });
  }

  private overRailUp(o: SectionObj) {
    const b = lineBox(o.path.flatMap((p) => [p.x, p.z]), 0);
    return this.railUps.some((r) => b[0] < r[2] && b[2] > r[0] && b[1] < r[3] && b[3] > r[1]);
  }

  /** Water surface (scene metres) at a point over water, else null. */
  private waterAt(x: number, z: number): number | null {
    const T = this.tile.terrain, hf = this.hf;
    if (!T?.waterMask || T.n !== hf.n) return null;
    const i = Math.round((x - hf.x0) / hf.cell), j = Math.round((z - hf.z0) / hf.cell);
    if (i < 0 || j < 0 || i >= hf.n || j >= hf.n) return null;
    const k = j * hf.n + i;
    return T.waterMask[k] ? T.waterLevel[k] - hf.base : null;
  }

  /** Terrain stamps of the auto-height tracks (cut / filled to them, holes where cut deep); null: to work out again. */
  private railCut: Stamp[] | null = null;
  /** Everything that cuts or covers the terrain (TerrainHoles), in a region (all if omitted). */
  private holeStamps(box?: Region): Stamp[] {
    const items = box ? this.C.mesher.itemsIn(...box) : [...this.C.mesher.items.values()];
    return [...items.flatMap((it) => it.stamps), ...this.trackStamps(), ...this.plotCover, ...this.airCover(box)];
  }
  /** the realistic plot's site works hide the terrain under them (its ground is draped on the terrain's surface) */
  private plotCover: Stamp[] = [];

  private trackStamps(): Stamp[] {
    return (this.railCut ??= railStamps([...this.railsFromDoc('rail'), ...this.railsFromDoc('metro')], (x, z) => this.hf.sample(x, z)));
  }

  /** the city's metro and railway stations (fixed: from their own files, not the document) */
  stations: Station[] = [];
  private buildRail() {
    const M = this.M;
    for (const [group, layer] of [[this.rail, 'rail'], [this.metro, 'metro']] as const) {
      for (const c of [...group.children]) { group.remove(c); (c as THREE.Mesh).geometry.dispose(); }
      const t = { ...this.tile, rails: this.railsFromDoc(layer, layer === 'rail' ? this.lowRails() : undefined) };
      const viaduct = layer === 'metro' && !t.rails.some((q) => q.both) ? [...this.C.mesher.geos.values()].filter((g) => g.s.viaduct).map((g) => ({ pts: g.pts, oneway: g.t.oneway })) : [];
      const r = buildRail(t, this.hf, viaduct);
      for (const [gb, mat, cast] of [[r.ballast, M.paving, false], [r.structure, M.concrete, true], [r.steel, M.steel, false]] as const) {
        if (!gb.vertexCount) continue;
        const m = new THREE.Mesh(gb.build(), mat);
        m.castShadow = cast && this.graphics === 'high'; m.receiveShadow = true; m.matrixAutoUpdate = false;
        m.userData.cast = cast;
        group.add(m);
      }
      const w = this.gridRect(), gb = new GeomBuilder();
      const here = this.stations.filter((s) => (s.mode ?? 'metro') === layer && s.x > w[0] && s.x < w[2] && s.z > w[1] && s.z < w[3]);
      (layer === 'rail' ? buildRailStations : buildStations)(gb, here, r.decks, (x, z) => this.hf.sampleSurface(x, z));
      if (!gb.vertexCount) continue;
      const m = new THREE.Mesh(gb.build(), this.stationMat);
      m.castShadow = this.graphics === 'high'; m.receiveShadow = true; m.matrixAutoUpdate = false; m.userData.cast = true;
      group.add(m);
    }
  }

  // ---------------- airports ----------------

  /** the city's airports (fixed: from their own file, not the document) */
  airports: Airport[] = [];
  private covers: Cover[] | null = null;
  /** Runways, taxiways and aprons over a rectangle: the terrain isn't drawn under them. */
  private airCover(r: Region = this.gridRect()) {
    return (this.covers ??= this.airports.flatMap(airfieldCover)).filter((c) => c.box[0] < r[2] && c.box[2] > r[0] && c.box[1] < r[3] && c.box[3] > r[1]);
  }
  private airMats = new Map<string, THREE.Material>();
  private airfieldMat(k: string): THREE.Material {
    const P = this.planM, M = this.M, on = { apron: 0, shoulder: -2, taxi: -3, runway: -5, paint: -8 }[k];
    if (on === undefined) return this.plan ? P.concrete : this.stationMat;
    // (one surface on another, centimetres apart: from far off the upper ones are pulled forward so they don't flicker; service roads, at -1, run over the aprons)
    const id = `${k}${this.plan}`; let m = this.airMats.get(id);
    if (!m) { m = (k === 'paint' ? (this.plan ? P.markings : M.markings) : this.plan ? P.asphalt : M.asphalt).clone(); m.polygonOffset = true; m.polygonOffsetFactor = m.polygonOffsetUnits = on; this.airMats.set(id, m); }
    return m;
  }
  /** Those the window reaches, each built once and kept: they stand on their own level, not the terrain's. */
  private buildAirfields() {
    const w = this.gridRect();
    for (const A of this.airports) {
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (let i = 0; i < A.ring.length; i += 2) { x0 = Math.min(x0, A.ring[i]); x1 = Math.max(x1, A.ring[i]); z0 = Math.min(z0, A.ring[i + 1]); z1 = Math.max(z1, A.ring[i + 1]); }
      const here = x0 < w[2] && x1 > w[0] && z0 < w[3] && z1 > w[1];
      let g = this.airfields.children.find((c) => c.userData.id === A.id);
      if (g) { g.visible = here; continue; }
      if (!here) continue;
      g = new THREE.Group(); g.userData = { id: A.id, x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: Math.hypot(x1 - x0, z1 - z0) / 2 };
      for (const [k, gb] of Object.entries(buildAirfield(A))) {
        if (!gb.vertexCount) continue;
        const m = new THREE.Mesh(gb.build(), this.airfieldMat(k));
        m.userData = { k, cast: k === 'body' }; m.castShadow = k === 'body' && this.graphics === 'high'; m.receiveShadow = k !== 'paint'; m.matrixAutoUpdate = false;
        if (k === 'paint') m.renderOrder = 1;
        g.add(m);
      }
      this.airfields.add(g);
    }
  }

  // ---------------- trees ----------------

  private buildTrees() { this.plantTrees(this.gridRect()); }

  /** Trees over a rectangle (replacing the chunks there): mapped trees, parks and woods, street trees, open ground. */
  private plantTrees(r: Region) {
    const T = this.tile, inR = (x0: number, z0: number, x1: number, z1: number) => x1 >= r[0] && x0 <= r[2] && z1 >= r[1] && z0 <= r[3];
    const boxOf = (p: Float32Array) => { let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]); } return [x0, z0, x1, z1] as const; };
    const keep = <X extends { outer: Float32Array }>(list: X[]) => list.filter((p) => inR(...boxOf(p.outer)));
    const tr: number[] = [];
    for (let i = 0; i < T.trees.length; i += 2) if (inR(T.trees[i], T.trees[i + 1], T.trees[i], T.trees[i + 1])) tr.push(T.trees[i], T.trees[i + 1]);
    // the rectangle as a tile of its own (placeTrees fills its square)
    const sub: TileData = { ...T, half: Math.max(r[2] - r[0], r[3] - r[1]) / 2, ox: (r[0] + r[2]) / 2, oz: (r[1] + r[3]) / 2, buildings: keep(T.buildings), areas: keep(T.areas), waters: keep(T.waters), trees: new Float32Array(tr) };
    const streets = [...this.C.mesher.geos.values()].filter((g) => { const b = boxOf(g.pts); return inR(b[0], b[1], b[2], b[3]); }).map((g) => ({ pts: g.pts, hw: Math.max(g.t.hwL, g.t.hwR), cls: g.s.cls }));
    const trees = placeTrees(sub, this.hf, streets, this.raster);
    const buckets = new Map<string, TreeInstance[]>();
    for (const t of trees) {
      if (t.x < r[0] || t.x >= r[2] || t.z < r[1] || t.z >= r[3]) continue;
      const k = `${Math.floor(t.x / CHUNK)},${Math.floor(t.z / CHUNK)}`;
      (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(t);
    }
    // chunks wholly inside the rectangle are replaced; ones it only grazes get its trees added
    const hiG = treeGeometry('high'), loG = treeGeometry('low');
    for (const [k, list] of buckets) {
      const old = this.treeChunks.get(k);
      const [cx, cz] = k.split(',').map(Number);
      const whole = cx * CHUNK >= r[0] && (cx + 1) * CHUNK <= r[2] && cz * CHUNK >= r[1] && (cz + 1) * CHUNK <= r[3];
      const all = old && !whole ? [...old.list.filter((t) => t.x < r[0] || t.x >= r[2] || t.z < r[1] || t.z >= r[3]), ...list] : list;
      if (old) { this.trees.remove(old.hi, old.lo); old.hi.dispose(); old.lo.dispose(); }
      const hi = new THREE.InstancedMesh(hiG, this.M.trees, all.length), lo = new THREE.InstancedMesh(loG, this.M.trees, all.length);
      hi.castShadow = true; lo.castShadow = this.graphics === 'high';
      for (const m of [hi, lo]) { m.receiveShadow = true; this.trees.add(m); }
      const c: TreeChunk = { list: all, hi, lo, cx: (cx + 0.5) * CHUNK, cz: (cz + 0.5) * CHUNK, x0: cx * CHUNK, z0: cz * CHUNK };
      this.placeTreeInstances(c);
      this.treeChunks.set(k, c);
    }
  }

  /** under a station's platforms and stairs */
  private atStation(x: number, z: number) {
    if (this.airports.some((A) => inOutline(x, z, A.ring))) return true;
    return this.stations.some((s) => { const dx = x - s.x, dz = z - s.z; if (s.mode) return Math.abs(dx) < s.len && Math.abs(dz) < s.len && onPlatform(s, x, z); if (Math.abs(dx) > 130 || Math.abs(dz) > 130 || s.under) return false; const c = Math.cos(s.rot), n = Math.sin(s.rot); return Math.abs(dx * c + dz * n) < s.len / 2 + 4 && Math.abs(dz * c - dx * n) < 15; });
  }

  private placeTreeInstances(c: TreeChunk) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const col = new THREE.Color();
    c.list.forEach((t, i) => {
      const blocked = this.raster.onRoad(t.x, t.z) || this.atStation(t.x, t.z) || (!!this.cleared && inRing(t.x, t.z, this.cleared));
      q.setFromAxisAngle(up, t.rot);
      s.set(blocked ? 0 : t.s, blocked ? 0 : t.h, blocked ? 0 : t.s);
      p.set(t.x, this.hf.sampleSurface(t.x, t.z) - 0.2, t.z);
      m.compose(p, q, s);
      c.hi.setMatrixAt(i, m); c.lo.setMatrixAt(i, m);
      col.setHex(GREENS[Math.floor(t.tint * GREENS.length)]);
      c.hi.setColorAt(i, col); c.lo.setColorAt(i, col);
    });
    for (const im of [c.hi, c.lo]) { im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; im.computeBoundingSphere(); }
  }

  // ---------------- utilities (3D pipes) ----------------

  private buildUtilityLayer(layer: Id) {
    const old = this.utilityLayers.get(layer);
    if (old) { this.utilities.remove(old); old.geometry.dispose(); this.utilityLayers.delete(layer); }
    const L = this.doc.get<'layer'>(layer);
    if (!L) return;
    const gb = new GeomBuilder();
    const rgb = rgbHex(new THREE.Color(L.color ?? LINE_COLOR[L.lineKind ?? 'other']).getHex());
    const T = (x: number, z: number) => this.hf.sampleSurface(x, z);
    for (const l of this.doc.linesOf(layer)) {
      const a = assetOf(l);
      if (lineShape(l) !== 'route' || (a && a.profile.type !== 'conduit')) continue;
      const r = Math.max(0.12, l.size / 2), p = l.pts;
      for (let i = 0; i + 3 < p.length; i += 2) {
        const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3];
        const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
        if (len < 0.05) continue;
        const nx = (dz / len) * r, nz = (-dx / len) * r;
        const ya = T(ax, az) - l.depth, yb = T(bx, bz) - l.depth;
        // a square duct: top, bottom and two sides
        gb.wall(ax + nx, az + nz, bx + nx, bz + nz, ya - r, yb - r, ya + r, yb + r, rgb);
        gb.wall(bx - nx, bz - nz, ax - nx, az - nz, yb - r, ya - r, yb + r, ya + r, rgb);
        const k = gb.v(ax + nx, ya + r, az + nz, 0, 1, 0, ...rgb);
        gb.v(bx + nx, yb + r, bz + nz, 0, 1, 0, ...rgb); gb.v(bx - nx, yb + r, bz - nz, 0, 1, 0, ...rgb); gb.v(ax - nx, ya + r, az - nz, 0, 1, 0, ...rgb);
        gb.tri(k, k + 2, k + 1); gb.tri(k, k + 3, k + 2);
      }
    }
    if (!gb.vertexCount) return;
    const mat = new THREE.MeshLambertNodeMaterial();
    mat.colorNode = vertexColor().rgb;
    const mesh = new THREE.Mesh(gb.build(), mat);
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = 2;
    this.utilityLayers.set(layer, mesh);
    this.utilities.add(mesh);
  }

  // ---------------- edits ----------------

  /** Mesh items rebuilt by the compiler for a document change. */
  onChange(c: Change, itemKeys: Set<string>) {
    const region: Region = [Infinity, Infinity, -Infinity, -Infinity];
    const grow = (it: { x0: number; z0: number; x1: number; z1: number } | undefined) => {
      if (!it) return;
      region[0] = Math.min(region[0], it.x0); region[1] = Math.min(region[1], it.z0);
      region[2] = Math.max(region[2], it.x1); region[3] = Math.max(region[3], it.z1);
    };
    // old extents of rebuilt road items (chunk sets still hold them) + new extents
    for (const k of itemKeys) grow(this.lastExtent.get(k));
    for (const k of itemKeys) { const it = this.C.mesher.items.get(k); grow(it); if (it) this.lastExtent.set(k, { x0: it.x0, z0: it.z0, x1: it.x1, z1: it.z1 }); else this.lastExtent.delete(k); }
    this.roads.touch([...itemKeys].filter((k) => k[0] !== 'p'));
    this.paths.touch([...itemKeys].filter((k) => k[0] === 'p'));
    this.roads.flush(); this.paths.flush();
    const bTouched: Id[] = [];
    for (const id of c.ids) {
      const o = this.doc.get(id);
      const kind = o?.kind ?? (this.bItems.has(id) ? 'building' : undefined);
      if (kind === 'building') { grow(this.bItems.get(id)); this.buildBuilding(o as BuildingObj | undefined, id); grow(this.bItems.get(id)); bTouched.push(id); }
      else if (o?.kind === 'line' || (!o && c.structural)) {
        const layer = o?.kind === 'line' ? o.layer : undefined;
        if (o?.kind === 'line' ? !!assetOf(o) : true) this.assetsDirty = true;
        // canals wide enough to cut the terrain: refresh where the line was and where it is
        const was = this.lineExtent.get(id);
        if (was) { grow({ x0: was[0], z0: was[1], x1: was[2], z1: was[3] }); this.lineExtent.delete(id); }
        if (o?.kind === 'line') { const a = assetOf(o); if (a && (carves(a) || layer === 'rail' || layer === 'metro')) { const e = lineBox(o.pts, o.size / 2 + 12); this.lineExtent.set(id, e); grow({ x0: e[0], z0: e[1], x1: e[2], z1: e[3] }); } }
        if (layer === 'rail' || layer === 'metro') this.railDirty = true;
        else if (layer && layer !== 'paths') this.utilDirty.add(layer);
        else if (!o) { this.railDirty = true; for (const l of this.utilityLayers.keys()) this.utilDirty.add(l); }
      } else if (o?.kind === 'section' && (o.viaduct || (this.railUps.length && this.overRailUp(o)))) this.railDirty = true;
    }
    if (this.railDirty) this.railCut = null;
    // paging (a region's window moving): arriving buildings are made when their piece settles; nothing to re-sync
    const page = c.origin === 'page';
    if (bTouched.length) { this.buildings.touch(page ? bTouched.filter((id) => !this.bItems.has(id)) : bTouched); this.buildings.flush(); }
    if (region[0] < Infinity && !page) this.dirty.push([region[0] - 20, region[1] - 20, region[2] + 20, region[3] + 20]);
    this.needsRender = true;
  }
  /**
   * Terrain only, for a region: road cut / fill on the designed ground, then the terrain patches (fast enough to run
   * while a terraforming brush is dragged). Returns the grid range it touched.
   */
  /** bumps whenever the rendered terrain surface changes */
  terrainRev = 0;

  syncTerrain(r: Region) {
    this.terrainRev++;
    const { hf, C } = this;
    const g = hf.gridRange(r[0], r[1], r[2], r[3]);
    const pad = 3;
    // road targets are read up to `radius` cells around a vertex: stamp a little wider than we conform
    const s0 = Math.max(0, g.i0 - pad * 2), t0 = Math.max(0, g.j0 - pad * 2), s1 = Math.min(hf.n - 1, g.i1 + pad * 2), t1 = Math.min(hf.n - 1, g.j1 + pad * 2);
    for (let j = t0; j <= t1; j++) this.targets.fill(NaN, j * hf.n + s0, j * hf.n + s1 + 1);
    const box: Region = [hf.x0 + s0 * hf.cell - 0.01, hf.z0 + t0 * hf.cell - 0.01, hf.x0 + s1 * hf.cell + 0.01, hf.z0 + t1 * hf.cell + 0.01];
    C.mesher.stampTargets(this.targets, box);
    stampTargetsOf(hf, this.targets, this.trackStamps(), (x, z) => hf.sample(x, z), box);
    this.stampChannels(box);
    this.holes.update(box, this.holeStamps(box));
    hf.conformRegion(this.targets, Math.max(0, g.i0 - pad), Math.max(0, g.j0 - pad), Math.min(hf.n - 1, g.i1 + pad), Math.min(hf.n - 1, g.j1 + pad));
    for (const t of this.terrain) {
      const c = this.chunkRange(t);
      if (c.i1 < g.i0 - pad || c.i0 > g.i1 + pad || c.j1 < g.j0 - pad || c.j0 > g.j1 + pad) continue;
      this.rebuildChunk(t);
    }
    this.needsRender = true;
    return g;
  }

  /** Queue a region for the full sync (buildings, trees, road footprint) the next time 3D needs it. */
  markDirty(r: Region) { this.dirty.push(r); }

  /** Pond water surfaces from the pond earthworks. */
  buildPonds() {
    for (const c of [...this.ponds.children]) { this.ponds.remove(c); (c as THREE.Mesh).geometry.dispose(); }
    for (const o of this.doc.all('earthwork')) {
      if (o.op !== 'pond' || o.pts.length < 6 || o.height === undefined) continue;
      const tris = earcut(o.pts);
      const y = o.height - this.hf.base;
      const pos = new Float32Array((o.pts.length / 2) * 3);
      for (let i = 0; i < o.pts.length / 2; i++) { pos[i * 3] = o.pts[i * 2]; pos[i * 3 + 1] = y; pos[i * 3 + 2] = o.pts[i * 2 + 1]; }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.length).fill(1), 3));
      // earcut winds by input order; make the triangles face up
      const idx: number[] = [];
      for (let k = 0; k < tris.length; k += 3) {
        const [a, b, c] = [tris[k], tris[k + 1], tris[k + 2]];
        const cross = (o.pts[b * 2] - o.pts[a * 2]) * (o.pts[c * 2 + 1] - o.pts[a * 2 + 1]) - (o.pts[b * 2 + 1] - o.pts[a * 2 + 1]) * (o.pts[c * 2] - o.pts[a * 2]);
        if (cross > 0) idx.push(a, c, b); else idx.push(a, b, c);
      }
      geo.setIndex(idx);
      const m = new THREE.Mesh(geo, this.plan ? this.planM.water : this.M.water);
      m.receiveShadow = true;
      this.ponds.add(m);
    }
    this.needsRender = true;
  }

  /** Sandbox plots in 3D: the DP strip (red) and the rest (blue) on the ground, the envelope as a glass outline,
   *  and the building in it: flats coloured by type floor by floor, cores, and the stilt / podium levels. */
  buildPlots(list: { o: PlotObj; r: PlotReport | null; d: SiteReport | null }[], look: 'real' | 'flats' = 'flats', real?: Id | null) {
    for (const c of [...this.plots.children]) {
      this.plots.remove(c);
      if (c.userData.keep) continue;
      if (!(c instanceof THREE.InstancedMesh)) (c as THREE.Mesh).geometry.dispose(); else c.dispose();
    }
    if (!this.plotM) {
      const flat = (color: number, opacity: number) => new THREE.MeshBasicNodeMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 });
      this.plotM = {
        lost: flat(0xe5484d, 0.45), net: flat(0x2f5bff, 0.22),
        mass: new THREE.MeshLambertNodeMaterial({ color: 0x8fa6ff, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }),
        edge: new THREE.LineBasicNodeMaterial({ color: 0x2f5bff, transparent: true, opacity: 0.6 }),
        build: new THREE.MeshLambertNodeMaterial({ vertexColors: true }),
        floor: new THREE.LineBasicNodeMaterial({ color: 0x1c2333, transparent: true, opacity: 0.35 }),
        clash: new THREE.LineBasicNodeMaterial({ color: 0xe5484d }),
        flag: new THREE.LineBasicNodeMaterial({ color: 0xe0a020 }),
        solid: new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 }),
        glass: new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.25, metalness: 0.1 }),
      };
    }
    const M = this.plotM;
    let cleared: number[] | null = null, cover: number[] | null = null;
    const ground = (x: number, z: number) => this.hf.sample(x, z);
    // a ring laid on the ground, a little above it so it doesn't flicker
    const drape = (ring: number[], mat: THREE.Material) => {
      if (ring.length < 6) return;
      const tris = earcut(ring);
      const pos = new Float32Array((ring.length / 2) * 3);
      for (let i = 0; i < ring.length / 2; i++) { pos[i * 3] = ring[i * 2]; pos[i * 3 + 1] = ground(ring[i * 2], ring[i * 2 + 1]) + 0.25; pos[i * 3 + 2] = ring[i * 2 + 1]; }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setIndex(tris);
      const m = new THREE.Mesh(geo, mat);
      m.renderOrder = 2;
      this.plots.add(m);
    };
    for (const { o, r, d } of list) {
      if (!r) { drape(o.ring, M.net); continue; }
      // the studio's plot, as it would be built
      if (look === 'real' && o.id === real && d) { this.plotModel(r, d, o.use); cleared = o.ring; cover = r.net.length >= 6 ? r.net : r.footprint; continue; }
      drape(r.net, M.net);
      if (r.lost > 0.5) for (const L of r.lostRings) drape(L, M.lost);
      const F = d?.envelope.length ? d.envelope : r.footprint, H = d?.buildings.length ? d.height : r.height;
      if (F.length < 6 || H <= 0) continue;
      let base = Infinity;
      for (let i = 0; i < F.length; i += 2) base = Math.min(base, ground(F[i], F[i + 1]));
      // the envelope: a faint glass block with its outline
      const env = prism([{ ring: F, y0: base, y1: base + H, color: [1, 1, 1] }], false);
      const mass = new THREE.Mesh(env, M.mass);
      mass.renderOrder = 3;
      this.plots.add(mass);
      const e: number[] = [], n = F.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        for (const y of [base, base + H]) e.push(F[i * 2], y, F[i * 2 + 1], F[j * 2], y, F[j * 2 + 1]);
        e.push(F[i * 2], base, F[i * 2 + 1], F[i * 2], base + H, F[i * 2 + 1]);
      }
      const eg = new THREE.BufferGeometry();
      eg.setAttribute('position', new THREE.Float32BufferAttribute(e, 3));
      const lines = new THREE.LineSegments(eg, M.edge);
      lines.renderOrder = 4;
      this.plots.add(lines);
      if (!d?.buildings.length) continue;
      // the buildings: stilt and podium levels, then the flats floor by floor, the cores the whole height
      const fh = r.rules.floorH, boxes: Box[] = [], fl: number[] = [], red: number[] = [];
      const grey = hex('#b9bec9'), core = hex('#6b7280'), hall = hex('#d9dce3');
      const colors = UNIT_COLOR.map(hex), amberA = hex('#e0a020'), amberB = hex('#f3cf7a'), amber: number[] = [];
      for (let k = 0; k < d.under; k++) {
        const stilt = d.site.stilt && k === 0;
        for (const w of stilt ? d.buildings.flatMap((b) => b.quads) : [d.envelope]) boxes.push({ ring: w, y0: base + k * fh + (stilt ? fh - 0.4 : 0), y1: base + (k + 1) * fh - (stilt ? 0 : 0.3), color: grey });
      }
      // surface bays, marked out on the ground
      const bay = hex('#9aa0ab');
      for (const q of d.parking.levels.filter((l) => l.kind === 'surface' || l.kind === 'lot').flatMap((l) => l.bays)) boxes.push({ ring: insetQuad(q, 0.12), y0: base + 0.02, y1: base + 0.07, color: bay });
      // the ground: the drive, the open space, the compound wall and its gate posts
      const G = d.ground, asphalt = hex('#5b6068'), lawn = hex('#86b46a'), wallC = hex('#ddd6c8'), post = hex('#8a8f99');
      // (the ground's layers, each at its own height: they never share a square metre)
      const GM = G.map, paveC = hex('#cfc8bb');
      for (const [m, y, c] of [[GM.road, 0.04, asphalt], [GM.lot, 0.05, hex('#6b7079')], [GM.fire, 0.06, paveC], [GM.apron, 0.07, paveC], [GM.path, 0.07, hex('#dccfae')], [GM.green, 0.08, lawn], [GM.lawn, 0.08, lawn], [GM.bed, 0.12, hex('#5f8a45')], [GM.island, 0.1, lawn], [GM.lotIsland, 0.1, lawn]] as const) {
        for (const t of triangles(m)) boxes.push({ ring: t, y0: base, y1: base + y, color: c });
      }
      for (const e of d.site.elements ?? []) if (e.kind === 'parking') { const q = ringOf(e); if (q.length >= 6) boxes.push({ ring: q, y0: base, y1: base + 3 * Math.max(1, e.levels ?? 3), color: grey }); }
      for (const w of G.wall) { const q = band(w, 0.12); if (q) boxes.push({ ring: q, y0: base - 0.3, y1: base + 1.8, color: wallC }); }
      for (const g of G.gates) for (const [x, z] of [[g[0], g[1]], [g[2], g[3]]]) boxes.push({ ring: [x - 0.25, z - 0.25, x + 0.25, z - 0.25, x + 0.25, z + 0.25, x - 0.25, z + 0.25], y0: base - 0.3, y1: base + 2.2, color: post });
      for (const b of d.buildings) {
        for (let f = 0; f < b.floors; f++) {
          const y0 = base + (d.under + f) * fh, y1 = y0 + fh - 0.25;
          // (floors above the height limit: amber, banded floor by floor, a departure flagged not refused)
          const over = b.overHeight && f >= b.allowedFloors;
          for (const u of b.units) boxes.push({ ring: u.ring, y0, y1, color: over ? (f % 2 ? amberA : amberB) : colors[u.t] });
          for (const c of b.corridors) boxes.push({ ring: c, y0, y1, color: hall });
        }
        for (const c of b.cores) boxes.push({ ring: c, y0: base, y1: base + b.height + 2.5, color: core });
        // a line round every floor; red all the way up where it breaks the margins or runs into another building
        for (const q of b.quads) for (let i = 0; i < q.length; i += 2) {
          const j = (i + 2) % q.length;
          for (let f = 1; f <= b.floors; f++) { const y = base + (d.under + f) * fh - 0.13; fl.push(q[i], y, q[i + 1], q[j], y, q[j + 1]); }
          // red where it runs into another building; amber where it's past the margins (a departure)
          if (b.clash) (b.clash === 'overlap' ? red : amber).push(q[i], base, q[i + 1], q[i], base + b.height, q[i + 1], q[i], base + b.height + 0.05, q[i + 1], q[j], base + b.height + 0.05, q[j + 1]);
          // and diagonal amber strokes on the faces past the margins
          if (b.clash === 'margins') for (let t = 0; t < b.height; t += 3) amber.push(q[i], base + t, q[i + 1], q[j], base + Math.min(b.height, t + 3), q[j + 1]);
        }
      }
      const bm = new THREE.Mesh(prism(boxes, true), M.build);
      bm.castShadow = true; bm.receiveShadow = true;
      this.plots.add(bm);
      const segs = (pts: number[], mat: THREE.LineBasicNodeMaterial) => {
        if (!pts.length) return;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        this.plots.add(new THREE.LineSegments(g, mat));
      };
      segs(fl, M.floor);
      segs(red, M.clash);
      segs(amber, M.flag);
    }
    this.setCleared(cleared);
    this.setPlotCover(cover);
    this.plots.visible = !this.plan;
    this.needsRender = true;
  }

  private setPlotCover(ring: number[] | null) {
    const was = this.plotCover[0]?.ring;
    if (!was && !ring) return;
    if (was && ring && was.length === ring.length && was.every((v, i) => v === ring[i])) return;
    this.plotCover = ring ? [{ ring: new Float32Array(ring), carve: false, code: 0, cover: COVER_IN }] : [];
    for (const R of [was, ring]) {
      if (!R) continue;
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (let i = 0; i < R.length; i += 2) { x0 = Math.min(x0, R[i]); x1 = Math.max(x1, R[i]); z0 = Math.min(z0, R[i + 1]); z1 = Math.max(z1, R[i + 1]); }
      const box: Region = [x0 - 8, z0 - 8, x1 + 8, z1 + 8];
      this.holes.update(box, this.holeStamps(box));
    }
    this.needsRender = true;
  }

  /** the plot cleared of the city's buildings and trees (the one shown realistic in the studio) */
  private cleared: number[] | null = null;
  private setCleared(ring: number[] | null) {
    const was = this.cleared;
    if (was === ring || (was && ring && was.length === ring.length && was.every((v, i) => v === ring[i]))) return;
    this.cleared = ring;
    for (const R of [was, ring]) {
      if (!R) continue;
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (let i = 0; i < R.length; i += 2) { x0 = Math.min(x0, R[i]); x1 = Math.max(x1, R[i]); z0 = Math.min(z0, R[i + 1]); z1 = Math.max(z1, R[i + 1]); }
      const ids: Id[] = [];
      for (const [id, it] of this.bItems) if (it.x1 >= x0 && it.x0 <= x1 && it.z1 >= z0 && it.z0 <= z1) ids.push(id);
      this.buildings.touch(ids);
      for (const c of this.treeChunks.values()) if (c.x0 < x1 && c.x0 + CHUNK > x0 && c.z0 < z1 && c.z0 + CHUNK > z0) { this.placeTreeInstances(c); c.hi.instanceMatrix.needsUpdate = true; c.lo.instanceMatrix.needsUpdate = true; }
    }
    this.buildings.flush();
  }

  /** The realistic model of a plot's scheme: styled buildings on the ground as it lies, the site works, trees. */
  private plotModel(r: PlotReport, d: SiteReport, use: PlotObj['use']) {
    const M = this.plotM!;
    const { solid, glass, trees } = buildPlotModel(r, d, use, (x, z) => this.hf.sampleSurface(x, z));
    for (const [gb, mat] of [[solid, M.solid], [glass, M.glass]] as const) {
      if (!gb.vertexCount) continue;
      const m = new THREE.Mesh(gb.build(), mat);
      m.castShadow = true; m.receiveShadow = true;
      this.plots.add(m);
    }
    // the planting, kind by kind, modelled close (the city's own trees stay cheap)
    const geos = (this.plantGeos ??= plantGeometries(true));
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    for (let k = 0; k < geos.length; k++) {
      const list = trees.filter((t) => t.kind === k);
      if (!list.length) continue;
      let had = this.plantIMs[k];
      if (!had || had.instanceMatrix.count < list.length) {
        had?.dispose();
        had = this.plantIMs[k] = new THREE.InstancedMesh(geos[k], this.M.trees, Math.max(64, Math.ceil(list.length * 1.5)));
        had.userData.keep = true;
      }
      const im = had;
      im.count = list.length;
      const G = PLANT_GREENS[k];
      list.forEach((t, i) => {
        q.setFromAxisAngle(up, t.rot); sc.set(t.s, t.h, t.s); p.set(t.x, t.y, t.z);
        im.setMatrixAt(i, m.compose(p, q, sc));
        im.setColorAt(i, col.setHex(G[Math.floor(t.tint * G.length)]));
      });
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.castShadow = true; im.receiveShadow = true;
      im.computeBoundingSphere();
      this.plots.add(im);
    }
  }

  /** Show only a square of the city (x0, z0, x1, z1), cut clean at its edges; null shows it all. */
  setClip(b: [number, number, number, number] | null) {
    const R = this.root;
    R.enabled = !!b;
    R.clipShadows = true;
    R.clippingPlanes = b ? [
      new THREE.Plane(new THREE.Vector3(1, 0, 0), -b[0]), new THREE.Plane(new THREE.Vector3(-1, 0, 0), b[2]),
      new THREE.Plane(new THREE.Vector3(0, 0, 1), -b[1]), new THREE.Plane(new THREE.Vector3(0, 0, -1), b[3]),
    ] : [];
    this.needsRender = true;
  }

  /** Vertical exaggeration of everything (terrain view in 3D: Pune's relief is gentle). */
  setExaggeration(k: number) { this.exag = k; this.root.scale.y = k; this.root.updateMatrixWorld(true); this.applyLayers(); }
  /** vertical exaggeration (buildings and trees are hidden while it's on: stretched they'd hide the ground) */
  private exag = 1;

  get stale() { return this.dirty.length > 0 || this.railDirty || this.utilDirty.size > 0 || this.assetsDirty; }

  // ---------------- catalogue assets ----------------

  /** Lower the terrain targets under canals / nallas wide enough to cut in. */
  private stampChannels(region?: Region) {
    for (const l of this.doc.all('line')) {
      const a = assetOf(l);
      if (!a || !carves(a) || a.profile.type !== 'channel' || lineShape(l) !== 'route') continue;
      if (!this.lineExtent.has(l.id)) this.lineExtent.set(l.id, lineBox(l.pts, l.size / 2 + 12));
      if (region) { const e = this.lineExtent.get(l.id)!; if (e[2] < region[0] || e[0] > region[2] || e[3] < region[1] || e[1] > region[3]) continue; }
      stampChannel(this.hf, this.targets, l.pts, a.profile, region);
    }
  }

  /** Canals, power lines, structures and areas, one group per layer. */
  private buildAssets() {
    this.assetsDirty = false;
    for (const g of this.assetLayers.values()) {
      for (const c of [...g.children]) { g.remove(c); (c as THREE.Mesh).geometry.dispose(); }
      this.assets.remove(g);
    }
    this.assetLayers.clear();
    const byLayer = new Map<Id, AssetItem[]>();
    for (const l of this.doc.all('line')) {
      const a = assetOf(l);
      if (!a) continue;
      const shape = lineShape(l), t = a.profile.type;
      // tracks are the rail builder's, pipes the utility builder's, paths the road mesher's
      if (shape === 'route' && (t === 'track' || t === 'conduit' || t === 'path' || t === 'street')) continue;
      const color = this.doc.get<'layer'>(l.layer)?.color ?? '#888';
      (byLayer.get(l.layer) ?? byLayer.set(l.layer, []).get(l.layer)!).push({ id: l.id, pts: l.pts, a, lift: -l.depth, rot: Number(l.props.rot ?? 0), shape, color });
    }
    for (const [layer, items] of byLayer) {
      const { solid, water } = buildAssets3d(items, this.hf);
      const g = new THREE.Group();
      if (solid.vertexCount) { const m = new THREE.Mesh(solid.build(), this.assetMat); m.castShadow = true; m.receiveShadow = true; m.matrixAutoUpdate = false; g.add(m); }
      if (water.vertexCount) { const m = new THREE.Mesh(water.build(), this.M.water); m.receiveShadow = true; m.matrixAutoUpdate = false; g.add(m); }
      this.assetLayers.set(layer, g);
      this.assets.add(g);
    }
    this.applyLayers();
  }

  /** Bring terrain, buildings, trees, rail and pipes up to date with the roads. */
  sync() {
    if (!this.dirty.length && !this.railDirty && !this.utilDirty.size) return;
    const regions = mergeRegions(this.dirty);
    this.dirty = [];
    const { hf, C } = this;
    this.roadIx = null;
    for (const r of regions) {
      this.syncTerrain(r);
      // road footprint
      this.raster.clear(r);
      C.mesher.stampRaster(this.raster, r);
      // buildings around (their chunks regenerate against the new road footprint)
      const ids: Id[] = [];
      for (const b of this.doc.all('building')) {
        if (!this.bItems.has(b.id)) this.buildBuilding(b);
        const it = this.bItems.get(b.id)!;
        if (it.x1 < r[0] - 10 || it.x0 > r[2] + 10 || it.z1 < r[1] - 10 || it.z0 > r[3] + 10) continue;
        ids.push(b.id);
      }
      this.buildings.touch(ids);
      for (const c of this.treeChunks.values()) if (c.x0 < r[2] && c.x0 + CHUNK > r[0] && c.z0 < r[3] && c.z0 + CHUNK > r[1]) this.placeTreeInstances(c);
    }
    this.buildings.flush();
    if (this.railDirty) { this.railDirty = false; this.buildRail(); }
    if (this.assetsDirty) this.buildAssets();
    for (const l of this.utilDirty) if (this.utilityLayers.has(l) || this.doc.get<'layer'>(l)?.visible) this.buildUtilityLayer(l);
    this.utilDirty.clear();
    this.needsRender = true;
  }

  // ---------------- views ----------------

  /** Plan (2D) vs 3D materials. */
  setPlan(on: boolean) {
    this.plan = on;
    const P = this.planM, M = this.M;
    const roadM = on ? { asphalt: P.asphalt, paving: P.paving, markings: P.markings, concrete: P.concrete } : { asphalt: M.asphalt, paving: M.paving, markings: M.markings, concrete: M.concrete };
    for (const set of [this.roads, this.paths]) for (const L of MESH_LAYERS) set.setMaterial(L, roadM[L]);
    this.buildings.setMaterial('roofs', on ? P.roofs : M.roofs);
    for (const t of this.terrain) { t.hi.material = on ? P.terrain : M.terrain; t.lo.material = on ? P.terrain : M.terrain; }
    this.water.material = on ? P.water : M.water;
    for (const c of this.ponds.children) (c as THREE.Mesh).material = on ? P.water : M.water;
    if (on) { this.roads.showAll(); this.paths.showAll(); this.buildings.showAll(); for (const t of this.terrain) { t.hi.visible = true; t.lo.visible = false; } }
    for (const g of this.airfields.children) for (const c of g.children) (c as THREE.Mesh).material = this.airfieldMat(c.userData.k);
    this.applyLayers();
    this.needsRender = true;
  }

  /** detail shown (a region's 2D view zoomed out shows only the far view) */
  private detail = true;
  setDetail(on: boolean) { if (on === this.detail) return; this.detail = on; this.applyLayers(); }

  private ghost = false;
  /** Roads and buildings see-through over imagery (2D), to check how they line up. */
  setGhost(on: boolean) {
    if (on === this.ghost) return;
    this.ghost = on;
    const P = this.planM;
    for (const m of [P.asphalt, P.paving, P.markings, P.concrete, P.roofs] as THREE.Material[]) {
      m.transparent = on; m.opacity = on ? (m === P.roofs ? 0.25 : 0.45) : 1; m.depthWrite = !on; m.needsUpdate = true;
    }
    this.needsRender = true;
  }

  /** X-ray: see-through ground and city so underground layers show (3D). */
  setXray(on: boolean) {
    this.xray = on;
    const M = this.M;
    for (const m of [M.terrain, M.asphalt, M.paving, M.markings, M.roofs, M.roofDetail, M.skirt, M.water] as THREE.Material[]) {
      m.transparent = on; m.opacity = on ? (m === M.roofs || m === M.roofDetail ? 0.15 : 0.3) : 1; m.depthWrite = !on; m.needsUpdate = true;
    }
    this.applyLayers();
  }

  applyLayers() {
    const vis = (id: string) => this.doc.get<'layer'>(id)?.visible ?? true;
    // satellite imagery as the ground (2D): it takes the place of the terrain and water; roads can go see-through
    const imgs = this.plan ? this.doc.all('layer').filter((l) => l.type === 'xyz' && l.visible && l.url) : [];
    const ground = imgs.some((l) => l.mode === 'ground');
    for (const t of this.terrain) { t.hi.visible = vis('terrain') && !ground && (this.plan || t.hi.visible || !t.lo.visible); if (!vis('terrain') || ground) { t.hi.visible = t.lo.visible = false; } }
    this.skirt.visible = vis('terrain') && !this.plan && !this.region; // a region's window sits in the far-view terrain
    this.water.visible = vis('water') && !ground;
    for (const c of this.ponds.children) c.visible = !ground;
    this.plots.visible = !this.plan;
    this.setGhost(imgs.some((l) => l.roads === 'ghost'));
    this.roads.group.visible = vis('roads');
    this.paths.group.visible = vis('paths');
    this.buildings.group.visible = vis('buildings') && this.exag === 1;
    this.trees.visible = vis('trees') && !this.plan && this.exag === 1;
    this.rail.visible = vis('rail') && !this.plan;
    this.metro.visible = vis('metro') && !this.plan;
    this.airfields.visible = true;
    for (const [layer, g] of this.assetLayers) g.visible = vis(layer) && !this.plan;
    // underground pipes: 3D only (2D draws them as vector lines)
    for (const L of this.doc.all('layer')) {
      if (L.group !== 'underground' || L.type !== 'lines') continue;
      if (L.visible && !this.plan && !this.utilityLayers.has(L.id)) this.buildUtilityLayer(L.id);
      const m = this.utilityLayers.get(L.id);
      if (m) m.visible = L.visible && !this.plan;
    }
    if (!this.detail) {
      for (const t of this.terrain) t.hi.visible = t.lo.visible = false;
      for (const o of [this.water, this.skirt, this.ponds, this.roads.group, this.paths.group, this.buildings.group, this.trees, this.rail, this.metro, this.airfields, this.assets, this.utilities]) o.visible = false;
    }
    this.needsRender = true;
  }

  /** The 3D look: draw distances and which things cast shadows. */
  setGraphics(g: Graphics) {
    this.graphics = g;
    const D = DIST[g], high = g === 'high';
    this.roads.opts.markings!.maxDist = D.markings;
    this.roads.opts.paving!.maxDist = D.paving;
    this.paths.opts.paving!.maxDist = D.paving * 0.8;
    this.reach = (D.buildings ?? REACH_MAX) / REACH_MAX;
    this.buildings.opts.detail!.near = D.detail[1];
    detailRange.value.set(D.detail[0], D.detail[1]);
    // shadows: buildings always; trees, flyover concrete and rail structures in the high look only
    this.roads.opts.concrete!.cast = high;
    this.roads.setShadows(true);
    for (const c of this.treeChunks.values()) { c.hi.castShadow = true; c.lo.castShadow = high; }
    for (const grp of [this.rail, this.metro, ...this.airfields.children]) for (const m of grp.children) m.castShadow = high && !!m.userData.cast;
    this.needsRender = true;
  }

  /** LOD / distance culling for the 3D view (when the camera moves). */
  frame(cam: THREE.Vector3, focus: THREE.Vector3, flat = 0, dist = 0) {
    if (this.plan || !this.detail) return;
    const D = DIST[this.graphics];
    const camH = Math.max(0, cam.y - focus.y);
    this.roads.cull(cam.x, cam.z, camH * 0.5);
    this.paths.cull(cam.x, cam.z, camH * 0.5);
    // (flattening into the plan, which shows every building, they come back up)
    // and drawing right back they all go, towers too: from there the city is its districts (editor/districts.ts)
    const u = Math.min(1, Math.max(0, (dist - 3000) / 3000)), reach = this.reach * Math.max(0.02, 1 - u * u * (3 - 2 * u));
    buildingLod.value.set(reach, 1 - flat);
    this.buildings.opts.roofs!.gone = flat ? undefined : REACH_MAX * reach;
    this.buildings.cull(cam.x, cam.z, camH, camH);
    detailEye.value.copy(cam);
    if (this.doc.get<'layer'>('terrain')?.visible !== false) for (const c of this.terrain) {
      const near = Math.hypot(c.cx - cam.x, c.cz - cam.z) - c.radius < D.terrainHi + camH * 0.5;
      c.hi.visible = near; c.lo.visible = !near;
    }
    // fences, gates, masts and signs: close to an airport only
    for (const g of this.airfields.children) for (const c of g.children) if (c.userData.k === 'fine') c.visible = Math.hypot(cam.x - g.userData.x, cam.z - g.userData.z) - g.userData.r + camH < 1800;
    for (const c of this.treeChunks.values()) {
      // (to the chunk's nearest edge, about: the trees beside the camera are always the modelled ones)
      const d = Math.max(0, Math.hypot(c.cx - cam.x, c.cz - cam.z) - CHUNK * 0.6);
      c.hi.visible = d < D.treesHi; c.lo.visible = d >= D.treesHi && d < D.treesLo + camH;
    }
  }

  /** scale on how far buildings are seen from (the graphics setting) */
  private reach = 1;

  /** buildings by 64 m square, for `rayBuilding`; made when first asked for after they change */
  private bGrid: Map<number, Id[]> | null = null;
  private bTop = 0;

  /** The first building a line of sight meets within `max` metres: its walls or its roof. */
  rayBuilding(o: THREE.Vector3, d: THREE.Vector3, max: number): { id: Id; t: number } | null {
    if (!this.buildings?.group.visible) return null;
    const S = 64, key = (i: number, j: number) => i * 100003 + j;
    if (!this.bGrid) {
      this.bGrid = new Map(); this.bTop = -Infinity;
      for (const [id, it] of this.bItems) {
        const b = this.doc.get<'building'>(id);
        if (!b) continue;
        this.bTop = Math.max(this.bTop, this.hf.sampleSurface((it.x0 + it.x1) / 2, (it.z0 + it.z1) / 2) + b.h + 6);
        for (let i = Math.floor(it.x0 / S); i <= Math.floor(it.x1 / S); i++) for (let j = Math.floor(it.z0 / S); j <= Math.floor(it.z1 / S); j++) {
          const k = key(i, j), l = this.bGrid.get(k);
          if (l) l.push(id); else this.bGrid.set(k, [id]);
        }
      }
    }
    // from where the line comes down to the tallest roof, square by square
    const t0 = d.y < 0 ? Math.max(0, (this.bTop - o.y) / d.y) : 0;
    const seen = new Set<Id>();
    let who: Id | null = null, near = Infinity;
    for (let t = t0; t < max + S && t < t0 + 12000; t += S / 3) {
      if (near < t - S * 1.5) break;
      for (const id of this.bGrid.get(key(Math.floor((o.x + d.x * t) / S), Math.floor((o.z + d.z * t) / S))) ?? []) {
        if (seen.has(id)) continue;
        seen.add(id);
        const it = this.bItems.get(id), b = this.doc.get<'building'>(id);
        if (!it || !b || this.bDropped.has(id)) continue;
        // sunk away from up here (see buildingReach): not there to touch
        const from = Math.hypot((it.x0 + it.x1) / 2 - detailEye.value.x, (it.z0 + it.z1) / 2 - detailEye.value.z, detailEye.value.y);
        if (!this.plan && buildingLod.value.y > 0.5 && from > it.reach * buildingLod.value.x * (1 + REACH_FROM) / 2) continue;
        const g = this.hf.sampleSurface((it.x0 + it.x1) / 2, (it.z0 + it.z1) / 2), top = g + b.h, foot = g + (b.minH || -1);
        const hit = (at: number) => { if (at > 0 && at <= max && at < near) { near = at; who = id; } };
        const roof = (top - o.y) / d.y;
        if (inRing(o.x + d.x * roof, o.z + d.z * roof, b.outer)) hit(roof);
        const n = b.outer.length / 2;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n, ax = b.outer[i * 2], az = b.outer[i * 2 + 1], ex = b.outer[j * 2] - ax, ez = b.outer[j * 2 + 1] - az;
          const den = d.x * ez - d.z * ex;
          if (Math.abs(den) < 1e-9) continue;
          const at = ((ax - o.x) * ez - (az - o.z) * ex) / den, u = ((ax - o.x) * d.z - (az - o.z) * d.x) / den, y = o.y + d.y * at;
          if (u >= 0 && u <= 1 && y >= foot && y <= top) hit(at);
        }
      }
    }
    return who === null ? null : { id: who, t: near };
  }

  /** Building at a point (for picking). */
  buildingAt(x: number, z: number): Id | undefined {
    for (const [id, it] of this.bItems) {
      if (x < it.x0 || x > it.x1 || z < it.z0 || z > it.z1 || this.bDropped.has(id)) continue;
      const b = this.doc.get<'building'>(id);
      if (b && inRing(x, z, b.outer)) return id;
    }
    return undefined;
  }
}

/** A polyline (flat x, z pairs) cut to a rectangle shrunk by `inset`: the runs inside it. */
function clipPolyline(p: number[], r: Region, inset = 0): number[][] {
  const x0 = r[0] + inset, z0 = r[1] + inset, x1 = r[2] - inset, z1 = r[3] - inset;
  const inside = (x: number, z: number) => x >= x0 && x <= x1 && z >= z0 && z <= z1;
  const out: number[][] = [];
  let cur: number[] = [];
  for (let i = 0; i < p.length; i += 2) {
    if (inside(p[i], p[i + 1])) cur.push(p[i], p[i + 1]);
    else { if (cur.length >= 4) out.push(cur); cur = []; }
  }
  if (cur.length >= 4) out.push(cur);
  return out;
}

function inRing(x: number, z: number, r: number[]) {
  let c = false;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = r[i * 2], zi = r[i * 2 + 1], xj = r[j * 2], zj = r[j * 2 + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

function lineBox(p: ArrayLike<number>, pad: number): Region {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]); }
  return [x0 - pad, z0 - pad, x1 + pad, z1 + pad];
}

function hashId(s: string) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }

/** Merge overlapping rectangles. */
function mergeRegions(rs: Region[]): Region[] {
  const out: Region[] = [];
  for (const r of rs) {
    let cur: Region = [...r];
    let merged = true;
    while (merged) {
      merged = false;
      for (let i = 0; i < out.length; i++) {
        const o = out[i];
        if (o[0] <= cur[2] && o[2] >= cur[0] && o[1] <= cur[3] && o[3] >= cur[1]) {
          cur = [Math.min(o[0], cur[0]), Math.min(o[1], cur[1]), Math.max(o[2], cur[2]), Math.max(o[3], cur[3])];
          out.splice(i, 1); merged = true; break;
        }
      }
    }
    out.push(cur);
  }
  return out;
}

// ---------------- plot buildings ----------------

function prism(boxes: Box[], floors: boolean): THREE.BufferGeometry {
  const { pos, col } = prismTris(boxes, floors);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** A convex quad drawn in by `k` towards its centre (bays read as marked out, not one slab). */
function insetQuad(q: number[], k: number): number[] {
  let cx = 0, cz = 0;
  for (let i = 0; i < q.length; i += 2) { cx += q[i]; cz += q[i + 1]; }
  cx /= q.length / 2; cz /= q.length / 2;
  return q.map((v, i) => { const c = i % 2 ? cz : cx, dx = v - c; return c + dx * Math.max(0, 1 - k / (Math.abs(dx) || 1)); });
}

/** A straight run (x0,z0,x1,z1) as a quad `h` either side of it. */
function band(s: number[], h: number): number[] | null {
  const [ax, az, bx, bz] = s, L = Math.hypot(bx - ax, bz - az);
  if (L < 0.05) return null;
  const nx = (-(bz - az) / L) * h, nz = ((bx - ax) / L) * h;
  return [ax + nx, az + nz, bx + nx, bz + nz, bx - nx, bz - nz, ax - nx, az - nz];
}
