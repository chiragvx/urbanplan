// App shell: boot, files (open / save / autosave / publish / fork), review queue, exports, frame loop.
import { isPhone } from '../device';
import type { Item } from '../search/find';
import * as THREE from 'three/webgpu';
import { Engine, PERF_URL, type Graphics } from '../render/engine';
import { releaseUploaded } from '../render/release';
import { CityControls } from '../render/controls';
import { createMaterials } from '../render/materials';
import { loadTile, type TileData } from '../data/tile';
import { loadGlobal, loadManifest, type RegionManifest } from '../data/region';
import { RegionStream } from './stream';
import { Overview } from '../scene/overview';
import { Districts, type Spot } from '../editor/districts';
import { Metro } from '../editor/metro';
import { Airports } from '../editor/airports';
import { frameMove, mapHome, moveMap, movePoint } from '../doc/frames';
import { landuseRect } from '../render/materials';
import { Heightfield } from '../geo/heightfield';
import { buildLanduseTexture } from '../build/terrain';
import type { Network } from '../net/model';
import { buildBase, baseFingerprint, baseLayers, type UtilitiesFile } from '../doc/base';
import { CityDoc, type Change } from '../doc/doc';
import { Compiler } from '../doc/compile';
import type { SurveyStatus } from '../doc/types';
import { editRegion } from '../doc/ops';
import { FILE_EXT, newMeta, openMap, parse, serialize } from '../doc/format';
import { IssueIndex, type RegionLike } from '../doc/issues';
import { earthworkBox } from '../doc/terrain';
import { riverIssues } from '../doc/rules';
import { toGeoJSON, toNetwork } from '../doc/export';
import { CityApi } from '../doc/api';
import type { Id, LayerObj, MapFile, MapMeta, Obj } from '../doc/types';
import { CLASS_RANK } from '../doc/types';
import { isStandard } from '../assets/roadmodel';
import * as xs from '../doc/xsection';
import { World } from '../scene/world';
import { OsmCompare } from '../editor/osmcompare';
import { Reference } from '../scene/reference';
import { Editor, type AppApi } from '../editor/editor';
import {
  dialog, docVersion, dpRegionsOn, fixHooks, fixing, lineLayer, mode, readOnly, saveSettings, select, selection, settings, stale3d, status, surveyFilter, toast, tool, viewing, osmCompare, accuracyView, buildOpen, paletteOpen, profileOpen, terrainView, xray,
} from '../editor/state';

/** A region in the survey list. */
export interface SurveyItem { id: string; cls: string; reserved: boolean; area: number; code?: string; status: SurveyStatus; x: number; z: number }
import { download, local, pickFile, repo, saveToDisk, slug } from './storage';
import { cloudOn, cloudState, readProject, readVersion, saveProject, type Version } from './cloud';
import { session, startAuth } from '../auth/auth';

export class App implements AppApi {
  engine!: Engine;
  controls!: CityControls;
  tile!: TileData;
  hf!: Heightfield;
  doc!: CityDoc;
  C!: Compiler;
  world!: World;
  E!: Editor;
  issues!: IssueIndex;
  ref!: Reference;
  /** file in maps/ this map was opened from / saved to (dev server) */
  repoFile: string | null = null;
  private saveTimer = 0;
  private lastChange = 0;
  private lastView = '';
  /** where this tile's / region's files are served from */
  basePath = '';
  /** a region (a whole city streamed in 2 km pieces): its manifest, the streamer and the far view */
  region: RegionManifest | null = null;
  stream: RegionStream | null = null;
  overview: Overview | null = null;
  /** 2D zoomed out past the detailed window: the far view is the whole map */
  overviewMode = false;
  /** how long each boot stage took (ms) */
  readonly bootTimes: Record<string, number> = {};

  /** Boot on a region (`region`) or a single tile (`tile`). `film`: film mode (src/film) drives every frame itself. */
  async boot(src: { tile?: string; region?: string }, progress: (f: number, msg: string) => void, opts: { film?: boolean } = {}) {
    const $ = (id: string) => document.getElementById(id) as HTMLCanvasElement;
    let tb = performance.now();
    const lap = (k: string) => { const t = performance.now(); this.bootTimes[k] = Math.round(t - tb); tb = t; };
    this.engine = new Engine($('gl'));
    this.engine.onLost = () => void this.recoverGpu();
    if (viewing.value) readOnly.value = true;
    if (isPhone()) settings.value = { ...settings.value, graphics: 'simple' };
    await this.engine.init(settings.value.graphics);
    this.engine.setTimeOfDay(10.5 * 60);
    lap('engine');
    let baseObjs: Map<Id, Obj>, fingerprint: string, docId: string, count: number;
    if (src.region) {
      const base = `${import.meta.env.BASE_URL}regions/${src.region}/`;
      this.basePath = base;
      progress(0.04, 'Opening the city…');
      const [R, G] = await Promise.all([loadManifest(base).then(async (R) => { await Promise.all([(R.metro || R.railway) && this.metro.load(base, R).catch((e) => console.error('metro', e)), R.airports && this.airports.load(base).catch((e) => console.error('airports', e))]); return R; }), loadGlobal(base)]);
      this.region = R;
      this.stream = new RegionStream(R, base);
      // where to open: the last map's edits, else Koregaon Park
      const start = await this.startPoint(R);
      progress(0.1, 'Loading the area around you…');
      lap('manifest');
      const { tile, objs } = await this.stream.open(start[0], start[1]);
      lap('pieces');
      this.tile = tile;
      this.hf = new Heightfield(tile.terrain.n, tile.terrain.cell, tile.terrain.heights, { base: R.base, ox: tile.ox, oz: tile.oz });
      baseObjs = new Map<Id, Obj>();
      for (const o of [...G.roads, ...G.lines, ...baseLayers(`${base}dp/index.json`), ...objs]) baseObjs.set(o.id, o);
      fingerprint = R.fingerprint; docId = R.id;
      count = objs.filter((o) => o.kind === 'section').length;
    } else {
      const tileId = src.tile ?? 'kp';
      const base = `${import.meta.env.BASE_URL}tiles/${tileId}/`;
      this.basePath = base;
      this.tile = await loadTile(tileId, progress);
      progress(0.15, 'Shaping the terrain…');
      this.hf = new Heightfield(this.tile.terrain.n, this.tile.terrain.cell, this.tile.terrain.heights);
      progress(0.2, 'Loading the road network…');
      const [net, util] = await Promise.all([
        fetch(base + 'network.json').then((r) => r.json()) as Promise<Network>,
        fetch(base + 'utilities.json').then((r) => (r.ok ? r.json() : null)).catch(() => null) as Promise<UtilitiesFile | null>,
      ]);
      baseObjs = buildBase(net, this.tile, util);
      fingerprint = baseFingerprint(baseObjs); docId = tileId;
      count = net.segments.length;
    }
    const base = this.basePath;
    progress(0.3, 'Building the editable map…'); await frame();
    this.doc = new CityDoc(baseObjs, newMeta(docId, fingerprint, settings.value.author));
    this.C = new Compiler(this.doc, this.hf);
    progress(0.38, `Generating ${count.toLocaleString()} roads and their junctions…`); await frame();
    lap('doc');
    this.C.full();
    lap('compile');
    const landuse = buildLanduseTexture(this.tile);
    { const h = this.tile.half; landuseRect.value.set((this.tile.ox ?? 0) - h, (this.tile.oz ?? 0) - h, 2 * h); }
    const M = createMaterials(landuse);
    this.world = new World(this.engine.scene, this.tile, this.hf, this.doc, this.C, M, landuse);
    this.world.stations = this.metro.stations;
    this.world.airports = this.airports.list;
    this.world.build((f, m) => progress(f, m));
    this.world.setGraphics(settings.value.graphics);
    lap('world');
    if (this.region) {
      // the rest of the city (far view): fetched now, built over the first frames, nearest first
      this.overview = new Overview(this.region, base);
      void this.overview.load().then(() => { this.world.root.add(this.overview!.group); this.overviewKey = ''; }).catch((e) => console.error('far view', e));
    }
    const heightAt = (x: number, z: number) => (this.hf.covers(x, z) || !this.overview?.ready ? this.hf.sampleSurface(x, z) : this.overview.height(x, z));
    this.controls = new CityControls(this.engine.canvas, this.engine.camera, (x, z) => heightAt(x, z) * (this.E?.exag ?? 1));
    this.controls.bounds = this.region?.bounds ?? this.tile.half;
    if (this.region?.districts) {
      this.controls.maxDist = 20000; // out to the whole city
      void this.districts.load(base).then(() => { if (this.E) this.E.overlayDirty = true; }).catch((e) => console.error('districts', e));
    }
    this.controls.solid = (o, d, max) => this.world.rayBuilding(o, d, max)?.t ?? null;
    this.E = new Editor(this.engine, this.controls, this.doc, this.C, this.world, this.hf, $('overlay'));
    this.E.app = this;
    if (this.region && this.stream) {
      this.E.view.bounds = this.region.bounds;
      this.E.view.minScale = 0.035;
      this.stream.attach(this.doc, this.C, this.hf, () => this.world, () => this.E?.terrain);
      this.stream.hold = () => this.controls.flying || this.E.view.moving;
      this.stream.handled = () => performance.now() - this.movedAt < 120;
      this.stream.onMoved = (tile) => {
        this.tile = tile;
        buildLanduseTexture(tile, 2048, this.world.landuse as THREE.CanvasTexture);
        landuseRect.value.set(tile.ox! - tile.half, tile.oz! - tile.half, 2 * tile.half);
      };
      this.overview?.setPlan(true);
    }
    const [lat, lon] = this.tile.center;
    this.ref = new Reference(this.doc, base, { lat, lon, kx: this.tile.proj.kx, kz: this.tile.proj.kz });
    this.ref.onLoad = () => { this.world.needsRender = true; this.lastView = ''; };
    this.ref.keys = () => settings.value.imageryKeys ?? {};
    this.E.dpr.base = base;
    let regionsChecked = false;
    this.E.dpr.onLoad = () => {
      this.E.overlayDirty = true; docVersion.value++;
      // first time the DP regions arrive: check them (buildings on reserved open space)
      if (this.E.dpr.ready && !regionsChecked && this.issues.version) { regionsChecked = true; this.issues.regionPass(); this.showMarkers(!!this.E.markers.length); }
    };
    this.engine.scene.add(this.ref.group, this.ref.groundGroup, this.ref.drapeGroup);
    this.issues = new IssueIndex(this.doc, this.C, (x0, z0, x1, z1) => this.E.hit.query(x0, z0, x1, z1));
    // water pooling in terraformed ground (not inside ponds, which hold water on purpose)
    this.issues.terrainIssues = () => {
      const ponds = this.doc.all('earthwork').filter((o) => o.op === 'pond');
      const inPond = (x: number, z: number) => ponds.some((o) => { let c = false; const P = o.pts; for (let i = 0, j = P.length / 2 - 1; i < P.length / 2; j = i++) { const xi = P[i * 2], zi = P[i * 2 + 1], xj = P[j * 2], zj = P[j * 2 + 1]; if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c; } return c; });
      return this.E.terrain.pits().filter((p) => !inPond(p.x, p.z)).map((p) => ({
        key: `pit:${Math.round(p.x)}:${Math.round(p.z)}`, sev: 'warn' as const, title: 'Water would pool here',
        detail: `A ${p.depth.toFixed(1)} m deep hollow (${Math.round(p.area).toLocaleString()} m²) with no way out — soften it, or make it a pond`, x: p.x, z: p.z,
        ids: this.doc.all('earthwork').filter((o) => { const b = earthworkBox(o); return p.x >= b[0] && p.x <= b[2] && p.z >= b[1] && p.z <= b[3]; }).map((o) => o.id),
      }));
    };
    // buildings within 15 m of the river (UDCPR §3.1.1 ii)
    this.issues.riverIssues = () => riverIssues(this.doc, (x0, z0, x1, z1) => this.E.hit.query(x0, z0, x1, z1), this.tile.waters.map((w) => w.outer));
    // DP regions for the checks: survey region objects, and traced regions not surveyed yet
    this.issues.regions = () => {
      const D = this.E.dpr;
      const out: RegionLike[] = this.doc.all('region');
      if (D.ready && D.data) for (const r of D.data.regions) if (!this.doc.get(r.id)) out.push(r);
      return out;
    };
    this.E.onAfterChange = (c) => this.afterChange(c);
    this.bindDrop();
    // start in the plan view, framing Koregaon Park (or, in a region, where the window opened)
    this.engine.setPlan(true); this.world.setPlan(true); this.engine.plan = true;
    if (this.stream) this.E.view.goTo(this.tile.ox! + this.startOffset[0], this.tile.oz! + this.startOffset[1], this.startScale, 1);
    else this.E.view.goTo(-350, 150, 0.5, 1);
    // film mode: no saved maps, no account, no frame loop (and nothing it edits is saved)
    if (opts.film) { readOnly.value = true; return; }
    progress(0.97, 'Opening your map…');
    await this.restore();
    this.resumeView();
    if (!viewing.value) { this.opened = true; this.pickUp(); }
    // signed in (now or later): the map goes to the account too
    let was = false;
    void startAuth();
    session.subscribe((x) => { const on = !!x?.user; if (on && !was) this.scheduleCloud(1500); if (!on) cloudState.value = { s: 'off' }; was = on; });
    (window as unknown as Record<string, unknown>).city = new CityApi(this.doc, {
      select: (ids) => select(ids.map((id) => ({ kind: this.doc.get(id)!.kind, id }))),
      zoom: () => this.E.zoomToSelection(),
    });
    lap('rest');
    console.info('%cUrbanPlan editor', 'font-weight:bold', '— script edits with `city`, e.g. city.help()');
    console.info('[UrbanPlan] boot', JSON.stringify(this.bootTimes));
    this.loop();
  }

  /** What the link asked for: a plot picked (back from UrbanPlan Pro), or from the viewer a road picked or a plot to draw. */
  private pickUp() {
    const u = new URL(location.href), q = u.searchParams, plot = q.get('plot'), road = q.get('road'), draw = q.get('tool') === 'plot';
    if (plot && this.doc.get(plot)?.kind === 'plot') select([{ kind: 'plot', id: plot }]);
    if (road && this.doc.get(road)?.kind === 'road') select([{ kind: 'road', id: road }]);
    if (draw && !readOnly.value) this.E.setTool('plot');
    if (road || draw) { q.delete('road'); q.delete('tool'); history.replaceState(null, '', u); }
  }

  /**
   * Edit, from the viewer: the map on screen can be changed. On the plain city that's the map last worked on here, as
   * the editor's own page opens it.
   */
  async beginEditing() {
    if (!this.opened) {
      const last = await this.lastHere(this.region?.id ?? this.tile.id, this.region?.legacy);
      if (last) await this.load(last.text, false);
    }
    this.opened = true;
    viewing.value = false;
    readOnly.value = this.locked;
    this.E.setTool('select');
    document.title = `${this.doc.meta.name} — UrbanPlan`;
  }

  /** Done, in the editor: tools down, the map saved, and nothing can be changed until Edit. */
  async finishEditing() {
    const E = this.E;
    E.closeStudio();
    E.setTool('select');
    select([]);
    dialog.value = null; paletteOpen.value = false; buildOpen.value = false; profileOpen.value = false;
    // (views the viewer has no button for)
    if (xray.value) E.setXray(false);
    if (terrainView.value) { terrainView.value = false; E.applyExaggeration(); }
    if (osmCompare.value) await this.toggleOsmCompare();
    accuracyView.value = false;
    this.showMarkers(false);
    clearTimeout(this.saveTimer); clearTimeout(this.cloudTimer);
    if (this.saveDue) { await this.persist(false); this.cloudDue = true; }
    if (this.cloudDue && cloudOn() && (this.doc.meta.cloud || this.doc.editCount)) {
      if (this.cloudBusy) await this.cloudBusy;
      void this.cloudSave(); // (it takes its copy of the map now; the sending goes on)
    }
    viewing.value = true;
    readOnly.value = true;
    E.overlayDirty = true;
  }

  /** The viewer opens on the city in 3D (or the plan, when the link says so). */
  lookRound() {
    const c = this.controls;
    this.E.view.stop(true);
    if (mode.value === '3d') return; // (back from a graphics reset, where it was)
    if (new URLSearchParams(location.search).get('view') === '2d') return;
    this.E.setMode('3d', true);
    c.dist = this.atScale ? Math.min(1500, Math.max(150, c.dist)) : 650;
    c.pitch = 0.7; c.snap();
  }

  /** Over to a point, in either view; `dist`: how far the 3D camera stands from it (m). */
  flyTo(x: number, z: number, dist: number) {
    this.stream?.expect(x, z);
    if (mode.value === '3d') { this.controls.flyTo(x, z, dist); return; }
    const V = this.E.view, s = V.h / (2 * dist * Math.tan((this.controls.lens * Math.PI) / 360));
    V.goTo(x, z, Math.min(V.maxScale, Math.max(V.minScale, s)), 700);
  }

  /** height (m) of the building a search found: its name stands over the roof */
  foundHeight = 0;
  private visiting = 0;
  /** Fly to something found by name and outline it once its part of the city is in: what it is on the map, if it's there. */
  async visit(it: Item): Promise<{ kind: 'road' | 'building'; id: Id } | null> {
    // (one search at a time)
    this.forget();
    const n = this.visiting;
    this.flyTo(it.x, it.z, Math.min(1500, Math.max(it.kind === 'building' ? 260 : 380, it.size * 1.8)));
    if (it.kind !== 'building' && it.kind !== 'road') return null;
    for (let k = 0; k < 40 && n === this.visiting; k++) {
      await new Promise((r) => setTimeout(r, 250));
      if (n !== this.visiting) return null;
      if (it.kind === 'road') {
        const ids = (it.roads ?? [it.id]).filter((id) => this.doc.get(id));
        // (its road is known city-wide; its sections come with the pieces)
        if (this.doc.all('section').some((s) => !!s.road && ids.includes(s.road))) { select(ids.map((id) => ({ kind: 'road', id }))); return { kind: 'road', id: ids[0] }; }
      } else {
        const under = this.world.buildingAt(it.x, it.z);
        const id = under ?? this.doc.all('building').find((b) => b.name === it.name && Math.hypot(b.outer[0] - it.x, b.outer[1] - it.z) < 250)?.id;
        if (id) { this.foundHeight = this.doc.get<'building'>(id)?.h ?? 0; select([{ kind: 'building', id }]); return { kind: 'building', id }; }
      }
    }
    return null;
  }
  /** Take the outline off again. */
  forget() { this.visiting++; this.foundHeight = 0; select([]); }

  fromLatLon(lat: number, lon: number): [number, number] { return [(lon - this.tile.center[1]) * this.tile.proj.kx, -(lat - this.tile.center[0]) * this.tile.proj.kz]; }
  inCity(x: number, z: number) { const B = this.region?.bounds, h = this.tile.half; return B ? x > B[0] && x < B[2] && z > B[1] && z < B[3] : Math.abs(x) < h && Math.abs(z) < h; }

  /** Where the view is, as links say it: "lat,lon,zoom" (zoom as on web maps). */
  get at(): string {
    const [x, z] = this.E.centre, [lat, lon] = this.toLatLon(x, z);
    const view = this.controls.currentDist / 0.7;
    const px = mode.value === '2d' ? this.E.view.scale : this.engine.canvas.clientHeight / (2 * view * Math.tan((this.controls.lens * Math.PI) / 360));
    return `${lat.toFixed(5)},${lon.toFixed(5)},${Math.log2(px * 156543.03 * Math.cos((lat * Math.PI) / 180)).toFixed(1)}`;
  }

  /** The viewer's Share: this place (or the published map) through a phone's share sheet, else the link copied. */
  shareView(title: string) {
    const u = new URL(location.href), q = u.searchParams;
    // (a map in this browser or account opens for nobody else: the link is to the place)
    for (const k of ['local', 'project', 'plot']) q.delete(k);
    q.set('at', this.at);
    if (mode.value === '2d') q.set('view', '2d'); else q.delete('view');
    if (isPhone() && typeof navigator.share === 'function') { void navigator.share({ title, url: u.href }).catch(() => {}); return; }
    navigator.clipboard?.writeText(u.href).then(() => toast('Link copied', 'ok'), () => toast('Couldn’t copy the link', 'warn'));
  }

  /** The 3D look (Settings): simple (light) or high. */
  setGraphics(g: Graphics) {
    if (settings.value.graphics !== g) saveSettings({ graphics: g });
    this.engine.setGraphics(g);
    this.world.setGraphics(g);
    this.world.frame(this.engine.camera.position, this.controls.focus, this.controls.flatness, this.controls.currentDist);
    this.world.needsRender = true;
  }

  // ---------------- GPU loss ----------------

  /** performance panel hook (Ctrl+Shift+P) */
  perfFrame: ((now: number) => void) | null = null;
  private perfEl: HTMLElement | null = null;

  /** A small live readout: frame rate while rendering, CPU / GPU time, draw calls, triangles, GPU objects, memory. */
  togglePerf() {
    if (this.perfEl) { this.perfEl.remove(); this.perfEl = null; this.perfFrame = null; return; }
    const el = document.createElement('div');
    el.className = 'perf-panel';
    el.style.cssText = 'position:fixed;left:50%;bottom:34px;transform:translateX(-50%);z-index:50;background:rgba(20,22,26,.86);color:#e8e6e1;font:11px/1.45 ui-monospace,Menlo,Consolas,monospace;padding:6px 10px;border-radius:6px;pointer-events:none;white-space:pre';
    document.body.appendChild(el);
    this.perfEl = el;
    let frames = 0, since = performance.now(), cpu = 0, draws = 0, tris = 0;
    const show = (now: number) => {
      const e = this.engine, r = e.renderer, info = r.info, mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      const secs = (now - since) / 1000;
      const fps = frames / Math.max(secs, 1e-3);
      if (PERF_URL) void e.sampleGpuTime();
      el.textContent =
        `${mode.value.toUpperCase()} · ${settings.value.graphics} · ${(r.getPixelRatio()).toFixed(2)}× px · ${frames ? `${fps.toFixed(0)} fps while drawing` : 'idle (not drawing)'}
` +
        `CPU ${(cpu / Math.max(frames, 1)).toFixed(1)} ms${PERF_URL ? ` · GPU ${e.gpuMs.toFixed(1)} ms` : ' · GPU time: add ?perf to the URL'} · ${draws} draws · ${(tris / 1000).toFixed(0)}k triangles (last frame)
` +
        `GPU objects: ${info.memory.geometries} geometries, ${info.memory.textures} textures · imagery ${(this.ref.bytes / 1e6).toFixed(0)} MB (${this.ref.count} tiles)` +
        (mem ? ` · JS heap ${(mem.usedJSHeapSize / 1e6).toFixed(0)} MB` : '');
      frames = 0; cpu = 0; since = now;
    };
    this.perfFrame = (now) => {
      const ri = this.engine.renderer.info.render;
      frames++; cpu += this.engine.cpuMs; draws = ri.drawCalls; tris = ri.triangles;
      if (now - since > 1000) show(now);
    };
    const idle = () => { if (!this.perfEl) return; const now = performance.now(); if (now - since > 1000) show(now); setTimeout(idle, 1000); };
    show(performance.now());
    idle();
  }

  /**
   * The GPU dropped the page (driver reset, or the system ran short of graphics memory): save, remember the view and
   * reload — the document is the source of truth, so everything is rebuilt. A second loss within a minute stops
   * auto-reloading and offers the light look instead.
   */
  private async recoverGpu() {
    const KEY = 'urbanplan:gpu-lost';
    let recent = false;
    try { recent = Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < 60000; sessionStorage.setItem(KEY, String(Date.now())); } catch { /* storage off */ }
    clearTimeout(this.saveTimer);
    try { await this.persist(); } catch (e) { console.error(e); }
    this.rememberView();
    if (recent) {
      if (settings.value.graphics !== 'simple') saveSettings({ graphics: 'simple' });
      toast('The graphics card stopped responding again. Your edits are saved.', 'error', { label: 'Reload', run: () => location.reload() }, 600000);
      return;
    }
    toast('Graphics reset — recovering the view… (your edits are saved)', 'warn', undefined, 10000);
    setTimeout(() => location.reload(), 600);
  }

  /** Keep the view for the next page in this tab that opens the map (a reload, or the viewer handing over to the editor). */
  rememberView() {
    const E = this.E, c = this.controls;
    if (!E || !c) return;
    const v = { mode: mode.value, cx: E.view.cx, cz: E.view.cz, scale: E.view.scale, t: [c.target.x, c.target.y, c.target.z], yaw: c.yaw, pitch: c.pitch, dist: c.dist };
    try { sessionStorage.setItem('urbanplan:view', JSON.stringify(v)); } catch { /* storage off */ }
  }

  /** After a recovery reload: back to the same view. */
  private resumeView() {
    let v: { mode: '2d' | '3d'; cx: number; cz: number; scale: number; t: number[]; yaw: number; pitch: number; dist: number } | null = null;
    try { v = JSON.parse(sessionStorage.getItem('urbanplan:view') ?? 'null'); sessionStorage.removeItem('urbanplan:view'); } catch { /* storage off */ }
    if (!v) return;
    this.E.view.cx = v.cx; this.E.view.cz = v.cz; this.E.view.scale = v.scale; this.E.view.apply();
    if (v.mode === '3d') {
      this.E.setMode('3d', true);
      const c = this.controls;
      c.target.set(v.t[0], v.t[1], v.t[2]); c.yaw = v.yaw; c.pitch = v.pitch; c.dist = v.dist; c.snap();
    }
  }

  // ---------------- startup: which map ----------------

  /** in a region: where the first view looks, relative to the window centre, and how close (pixels per metre) */
  private startOffset: [number, number] = [0, 0];
  private startScale = 0.5;
  /** the link said how close */
  private atScale = false;

  /**
   * A link to a place: `?at=<lat>,<lon>[,<zoom>]` (zoom as on web maps, 17 ≈ a neighbourhood) — the point in the
   * region's frame and the 2D scale, or null.
   */
  private atParam(R: RegionManifest): { p: [number, number]; scale?: number } | null {
    const v = (new URLSearchParams(location.search).get('at') ?? '').split(',').map(Number);
    if (v.length < 2 || !v.slice(0, 2).every(Number.isFinite)) return null;
    const [lat, lon, zoom] = v, F = R.frame;
    const p: [number, number] = [(lon - F.lon0) * F.kx, -(lat - F.lat0) * F.kz];
    const [x0, z0, x1, z1] = R.bounds;
    if (p[0] < x0 || p[0] > x1 || p[1] < z0 || p[1] > z1) return null; // not in this city
    return { p, scale: Number.isFinite(zoom) ? 2 ** zoom / (156543.03 * Math.cos((lat * Math.PI) / 180)) : undefined };
  }

  /** The newest map saved in this browser for this city (or a tile it took over). */
  private async lastHere(id: string, legacy: Record<string, unknown> = {}) {
    const last = await local.last();
    if (last && (last.meta.tile === id || legacy[last.meta.tile])) return last;
    return (await local.list()).find((m) => m.meta.tile === id || legacy[m.meta.tile]);
  }

  /** Region: open at the place linked to (?at=), else where the last map's edits are, else the city's start (Koregaon Park in Pune). */
  private async startPoint(R: RegionManifest): Promise<[number, number]> {
    const at = this.atParam(R);
    let p: [number, number] | null = at?.p ?? null;
    if (at?.scale) { this.startScale = at.scale; this.atScale = true; }
    if (!p && !viewing.value) try {
      const last = await this.lastHere(R.id, R.legacy);
      if (last) {
        const f = this.toRegion(parse(last.text), R);
        if (f) p = mapHome(f);
      }
    } catch { /* no saved map */ }
    const kp = R.legacy.kp;
    p ??= R.start ?? (kp ? movePoint(frameMove(kp, R.frame), -350, 150) : [0, 0]);
    const P = R.piece;
    this.startOffset = [p[0] - (Math.floor(p[0] / P) + 0.5) * P, p[1] - (Math.floor(p[1] / P) + 0.5) * P];
    return p;
  }

  /** A map file for this region: as is, or moved in from a tile the region took over (null: another city). */
  private toRegion(f: MapFile, R: RegionManifest): MapFile | null {
    if (!f.meta.tile || f.meta.tile === R.id) return f;
    const at = R.legacy[f.meta.tile];
    return at ? moveMap(f, frameMove(at, R.frame), R.id) : null;
  }

  private async restore() {
    const q = new URLSearchParams(location.search);
    if (fixing) { this.doc.meta.name = 'Main map'; document.title = 'Fix mode — UrbanPlan'; return; } // (its own drafts: src/fix)
    const url = q.get('map');
    await repo.probe();
    if (url) { await this.openUrl(url, true); return; }
    // from the start menu: one of this browser's maps, a project in the account, a new map, or a file picked there
    // (the viewer shows the city, or the map its link names; it stays in the address, so a reload shows it again)
    if (viewing.value) {
      const l = q.get('local'), p = q.get('project');
      if (p) await this.openProject(p); else if (l) await this.openLocal(l);
      return;
    }
    const lid = q.get('local'), pid = q.get('project'), fresh = q.has('new'), picked = q.get('open') === 'file', std = q.get('std');
    for (const k of ['local', 'project', 'new', 'open', 'std']) q.delete(k);
    if (lid || pid || fresh || picked || std) history.replaceState(null, '', `${location.pathname}?${q}`);
    if (pid) { await this.openProject(pid); return; }
    if (lid && (await local.get(lid))) { await this.openLocal(lid); return; }
    if (fresh) { this.newMap(false); if (isStandard(std)) this.setMeta({ standard: std }); return; }
    if (picked) {
      let text: string | null = null;
      try { text = sessionStorage.getItem('urbanplan:open'); sessionStorage.removeItem('urbanplan:open'); } catch { /* storage off */ }
      if (text) { try { await this.load(text, false, 'the file'); return; } catch (e) { toast(`Couldn't open the file: ${(e as Error).message}`, 'error'); } }
    }
    const last = await this.lastHere(this.region?.id ?? this.tile.id, this.region?.legacy);
    if (last) {
      await this.load(last.text, false);
      status.value = `Restored “${last.meta.name}” from this browser`;
    }
  }

  private async load(text: string, viewOnly: boolean, source?: string) {
    if (fixing) throw new Error('Fix mode works on the main map: leave it to open a map of your own');
    let f = parse(text);
    this.locked = viewOnly;
    this.opened = true;
    if (this.region) {
      const moved = this.toRegion(f, this.region);
      if (!moved) throw new Error(`This map is for “${f.meta.tile}”`);
      if (moved !== f) toast(`Map from the ${f.meta.tile} tile moved onto the whole-city map`, 'info');
      f = moved;
      // made on another version of the base map: bring its area in first, so its edits find their roads
      const home = f.meta.base === this.region.fingerprint ? null : mapHome(f);
      if (home && this.stream) { const c = this.stream.wants(home[0], home[1]); if (c) await this.stream.moveTo(c[0], c[1], undefined, undefined, true); }
    } else if (f.meta.tile && f.meta.tile !== this.tile.id) throw new Error(`This map is for tile “${f.meta.tile}”`);
    // same base: every id is valid even if its piece isn't loaded yet (no re-attaching needed)
    if (this.region && f.meta.base === this.region.fingerprint) {
      this.doc.load(new Map(Object.entries(f.objects)), { ...f.meta });
      this.issues.orphans = [];
      readOnly.value = viewOnly || viewing.value;
      select([]);
      if (source) status.value = `Opened ${source}`;
      docVersion.value++;
      document.title = `${this.doc.meta.name} — UrbanPlan`;
      return;
    }
    const r = openMap(this.doc, f);
    if (this.region) this.doc.meta.base = this.region.fingerprint;
    this.issues.orphans = r.unresolved.map((u) => ({ id: u.id, title: u.entry.loc?.name ?? u.id }));
    readOnly.value = viewOnly || viewing.value;
    select([]);
    if (r.remapped.length) toast(`${r.remapped.length} edit(s) re-attached to roads that changed in the base map`, 'info');
    if (r.unresolved.length) toast(`${r.unresolved.length} edit(s) no longer match the base map — see Issues`, 'warn');
    if (source) status.value = `Opened ${source}`;
    docVersion.value++;
    document.title = `${this.doc.meta.name} — UrbanPlan`;
  }

  async openUrl(url: string, viewOnly: boolean) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
      const text = await r.text();
      // your own map (known in this browser) opens editable
      const id = parse(text).meta.id;
      const mine = !!(await local.get(id));
      await this.load(text, viewOnly && !mine, url.split('/').pop());
      this.repoFile = null;
      dialog.value = null;
      const u = new URL(location.href); u.searchParams.set('map', url); history.replaceState(null, '', u);
    } catch (e) { toast(`Couldn't open the map: ${(e as Error).message}`, 'error'); }
  }

  async openLocal(id: string) {
    const m = await local.get(id);
    if (!m) return;
    // saved to the account too, and newer there (another computer): open that
    const c = m.meta.cloud;
    if (c && (await this.signedIn())) {
      try {
        const { text, project } = await readProject(c.id);
        if (project.revision > c.rev && Date.parse(project.updated_at) > Date.parse(m.savedAt)) {
          await this.load(text, false, `${project.name} (newer, from your account)`);
          this.doc.meta.cloud = { id: project.id, rev: project.revision };
          this.repoFile = null; dialog.value = null; this.clearUrl();
          void this.persist(false);
          return;
        }
      } catch { /* not reachable or not ours: the browser's copy */ }
    }
    await this.load(m.text, false, m.meta.name);
    this.repoFile = null;
    dialog.value = null;
    this.clearUrl();
  }

  /** A project from the signed-in user's account. */
  async openProject(id: string) {
    if (!(await this.signedIn())) { toast('Sign in to open your projects', 'warn'); return; }
    try {
      const { text, project } = await readProject(id);
      await this.load(text, false, project.name);
      this.doc.meta.cloud = { id: project.id, rev: project.revision };
      this.doc.meta.name = project.name;
      this.repoFile = null; dialog.value = null; this.clearUrl();
      cloudState.value = { s: 'saved', at: project.updated_at };
      void this.persist(false);
    } catch (e) { toast(`Couldn't open the project: ${(e as Error).message}`, 'error'); }
  }

  /** An earlier version of this project, as the map now (the next save makes it the newest). */
  async restoreVersion(v: Version) {
    try {
      const text = await readVersion(v);
      const keep = this.doc.meta.cloud;
      await this.load(text, false, `the version from ${new Date(v.created_at).toLocaleString()}`);
      this.doc.meta.cloud = keep;
      this.doc.version++;
      dialog.value = null;
      docVersion.value++;
      await this.persist();
      toast('Restored. The version before it is kept too.', 'ok');
    } catch (e) { toast(`Couldn't restore: ${(e as Error).message}`, 'error'); }
  }

  /** Signed in (waiting for the first session check). */
  private async signedIn() {
    for (let i = 0; i < 50 && session.value === undefined; i++) await new Promise((r) => setTimeout(r, 100));
    return cloudOn();
  }

  async openRepo(file: string) {
    try { await this.load(await repo.read(file), false, file); this.repoFile = file; dialog.value = null; this.clearUrl(); }
    catch (e) { toast(`Couldn't open ${file}: ${(e as Error).message}`, 'error'); }
  }

  async openFile(file?: File) {
    const f = file ?? (await pickFile('.json'));
    if (!f) return;
    try { await this.load(await f.text(), false, f.name); this.repoFile = null; dialog.value = null; this.clearUrl(); }
    catch (e) { toast(`Couldn't open ${f.name}: ${(e as Error).message}`, 'error'); }
  }

  /** Another map is open now: the address stops naming the old one (the viewer's goes on naming the one it shows). */
  private clearUrl() {
    const u = new URL(location.href), q = u.searchParams, gone = (viewing.value ? ['map'] : ['map', 'local', 'project']).filter((k) => q.has(k));
    for (const k of gone) q.delete(k);
    if (gone.length) history.replaceState(null, '', u);
  }

  private bindDrop() {
    window.addEventListener('dragover', (e) => { e.preventDefault(); });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      const f = e.dataTransfer?.files?.[0];
      if (f && f.name.endsWith('.json')) void this.openFile(f);
    });
  }

  /** Back to the start menu (the map stays saved in this browser). */
  home() { return this.leaveTo(`${import.meta.env.BASE_URL}app/`); }

  /** Go to another page (the website, the account pages) once the map is saved in this browser. */
  async leaveTo(url: string) {
    try { await this.persist(); } catch (e) { console.error(e); }
    location.href = url;
  }

  newMap(ask = true) {
    if (viewing.value || fixing) return;
    if (ask && this.doc.editCount && !confirm('Start a new map? Your current map stays saved in this browser.')) return;
    void this.persist();
    this.doc.load(new Map(), newMeta(this.tile.id, this.doc.meta.base ?? '', settings.value.author));
    readOnly.value = this.locked = false; this.repoFile = null; this.issues.orphans = [];
    cloudState.value = { s: cloudOn() ? 'saved' : 'off' };
    select([]); dialog.value = null; this.clearUrl();
    toast('New map — edit away', 'ok');
  }

  fork() {
    if (viewing.value) return;
    const m = this.doc.meta;
    const fresh = newMeta(this.tile.id, m.base ?? '', settings.value.author);
    this.doc.meta = { ...fresh, cloud: null, name: `${m.name} (my copy)`, description: m.description, forkedFrom: { name: m.name, author: m.author, id: m.id, url: new URLSearchParams(location.search).get('map') ?? undefined } };
    readOnly.value = this.locked = false; this.repoFile = null;
    this.clearUrl();
    this.doc.version++;
    void this.persist();
    docVersion.value++;
    toast('This is now your own copy — edits are saved in this browser', 'ok');
  }

  rename(name: string) { this.setMeta({ name }); }

  setMeta(m: Partial<MapMeta>) {
    Object.assign(this.doc.meta, m, { updated: new Date().toISOString() });
    this.doc.version++;
    document.title = `${this.doc.meta.name} — UrbanPlan`;
    docVersion.value++;
    this.scheduleSave();
  }

  // ---------------- saving ----------------

  private scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveDue = !readOnly.value;
    this.saveTimer = window.setTimeout(() => void this.persist(), 900);
  }

  /** Save in this browser now (the page is about to change). */
  async keep() { clearTimeout(this.saveTimer); await this.persist(); }

  /** Autosave into this browser; then, signed in, into the account a few seconds behind. */
  private async persist(cloud = true) {
    if (readOnly.value) return;
    this.saveDue = false;
    if (fixing) { fixHooks.draft?.(); return; }
    await local.put({ meta: { ...this.doc.meta }, text: serialize(this.doc), savedAt: new Date().toISOString(), edits: this.doc.editCount });
    if (cloud) this.scheduleCloud();
  }

  // ---------------- the account's copy ----------------

  private cloudTimer = 0;
  private cloudBusy: Promise<void> | null = null;
  private cloudAgain = false;

  private scheduleCloud(delay = 4000) {
    if (fixing) return;
    if (!cloudOn()) { cloudState.value = { s: 'off' }; return; }
    // an untouched new map isn't worth a project
    if (!this.doc.meta.cloud && !this.doc.editCount) return;
    clearTimeout(this.cloudTimer);
    this.cloudDue = !readOnly.value;
    this.cloudTimer = window.setTimeout(() => void this.cloudSave(), delay);
  }

  /** Save to the account now (one at a time; a change during a save saves again after it). */
  async cloudSave(opts: { version?: boolean; label?: string } = {}): Promise<boolean> {
    if (readOnly.value || !cloudOn() || fixing) return false;
    if (this.cloudBusy) { this.cloudAgain = true; await this.cloudBusy; if (!opts.version) return true; }
    clearTimeout(this.cloudTimer);
    this.cloudDue = false;
    let ok = false;
    this.cloudBusy = (async () => {
      cloudState.value = { s: 'saving' };
      try {
        const r = await saveProject(this.doc.meta, serialize(this.doc), this.doc.editCount, opts);
        if (r.copied) {
          this.doc.meta.name = `${this.doc.meta.name} (copy)`;
          document.title = `${this.doc.meta.name} — UrbanPlan`;
          toast('This map was changed elsewhere since you opened it: your work is saved as a copy beside it', 'warn');
        }
        this.doc.meta.cloud = { id: r.id, rev: r.revision };
        await local.put({ meta: { ...this.doc.meta }, text: serialize(this.doc), savedAt: new Date().toISOString(), edits: this.doc.editCount });
        cloudState.value = { s: 'saved', at: new Date().toISOString() };
        docVersion.value++;
        ok = true;
      } catch (e) {
        const m = (e as Error).message ?? String(e);
        cloudState.value = /fetch|network/i.test(m) || !navigator.onLine ? { s: 'offline' } : { s: 'error', msg: m };
        console.warn('cloud save:', e);
      }
    })();
    await this.cloudBusy;
    this.cloudBusy = null;
    if (this.cloudAgain) { this.cloudAgain = false; this.scheduleCloud(1000); }
    return ok;
  }

  get fileName() { return this.repoFile ?? `${slug(this.doc.meta.name)}${FILE_EXT}`; }

  async save(copy = false) {
    if (fixing) { fixHooks.save?.(); return; }
    if (readOnly.value) { toast('Make your own copy first (Edit a copy)', 'warn'); return; }
    if (!this.doc.meta.author && settings.value.author) this.doc.meta.author = settings.value.author;
    if (copy) {
      const name = prompt('Name for the copy', `${this.doc.meta.name} copy`);
      if (!name) return;
      const fresh = newMeta(this.tile.id, this.doc.meta.base ?? '', settings.value.author);
      this.doc.meta = { ...this.doc.meta, id: fresh.id, name, created: fresh.created, cloud: null };
      this.repoFile = null;
    }
    // signed in: Save is a save to the account (a version kept); Download still gives the file
    if (cloudOn() && !repo.available) {
      await this.persist(false);
      if (await this.cloudSave({ version: true })) {
        this.doc.savedVersion = this.doc.version;
        docVersion.value++;
        toast('Saved to your account', 'ok');
      } else toast('Couldn’t reach your account: saved in this browser, and it will try again', 'warn');
      return;
    }
    const text = serialize(this.doc);
    try {
      if (repo.available) {
        await repo.save(this.fileName, text);
        this.repoFile = this.fileName;
        toast(`Saved to maps/${this.fileName}`, 'ok');
      } else {
        const n = await saveToDisk(this.fileName, text, copy);
        toast(`Saved ${n}`, 'ok');
      }
      await this.persist();
      this.doc.savedVersion = this.doc.version;
      docVersion.value++;
    } catch (e) { if ((e as Error).name !== 'AbortError') toast(`Save failed: ${(e as Error).message}`, 'error'); }
  }

  download() { download(this.fileName, serialize(this.doc)); }

  async publishToSite(): Promise<string> {
    const text = serialize(this.doc);
    try {
      const url = await repo.publish(this.fileName, text);
      this.doc.savedVersion = this.doc.version;
      await this.persist();
      docVersion.value++;
      return `Published as ${url}. It's in the site gallery now; rebuild (npm run build) and upload dist/ to put it online. Share: ${location.origin}${location.pathname}?map=${url}`;
    } catch (e) { toast(`Publish failed: ${(e as Error).message}`, 'error'); return ''; }
  }

  copyLink() {
    const at = prompt('Where is the map file hosted? (a URL to the .urbanplan.json, e.g. a GitHub raw link or gist)');
    if (!at) return;
    const link = `${location.origin}${location.pathname}?map=${encodeURIComponent(at.trim())}`;
    navigator.clipboard?.writeText(link).then(() => toast('Link copied — anyone with it can view and copy your map', 'ok'), () => prompt('Copy this link', link));
  }

  exportGeoJSON(buildings: boolean) {
    const [lat0, lon0] = this.tile.center;
    const gj = toGeoJSON(this.doc, this.C, { lat0, lon0, kx: this.tile.proj.kx, kz: this.tile.proj.kz }, { buildings });
    download(`${slug(this.doc.meta.name)}.geojson`, JSON.stringify(gj), 'application/geo+json');
  }

  exportNetwork() { download('network.json', JSON.stringify(toNetwork(this.doc, this.C, this.tile.half))); }

  // ---------------- layers ----------------

  setLayer(id: Id, key: keyof LayerObj, v: unknown) {
    this.doc.transact(`Layer ${String(key)}`, () => this.doc.set(id, key, v), `layer:${id}:${String(key)}`);
  }

  /** The "compare with OpenStreetMap" view: load the OSM lines, list where roads drift off them. */
  async toggleOsmCompare() {
    osmCompare.value = !osmCompare.value;
    if (osmCompare.value) {
      this.E.osm ??= new OsmCompare(this.basePath);
      await this.E.osm.load();
      const list = this.E.osm.issues(this.doc);
      this.issues.setExternal('osm:', list);
      toast(this.E.osm.ways?.length ? `OpenStreetMap lines shown · ${list.length} place${list.length === 1 ? '' : 's'} off by more than 6 m (Issues)` : 'No OpenStreetMap lines for this map yet (re-bake the network)', this.E.osm.ways?.length ? 'info' : 'warn');
    } else this.issues.setExternal('osm:', []);
    docVersion.value++;
    this.E.overlayDirty = true;
  }

  /** Imagery tokens changed (settings): reload what's on screen. */
  refreshImagery() { this.ref.update(this.E.view.rect, this.E.view.scale, false); this.lastView = ''; }

  toggleLayer(id: Id) {
    const L = this.doc.get<'layer'>(id);
    if (L) this.setLayer(id, 'visible', !L.visible);
  }

  setLineLayer(id: Id) {
    lineLayer.value = id;
    const L = this.doc.get<'layer'>(id);
    if (L && !L.visible) this.setLayer(id, 'visible', true);
    if (!readOnly.value) this.E.setTool('line');
  }

  // ---------------- checks & review ----------------

  checkAll() {
    this.E.dpr.load(); // the DP regions join the checks when they arrive
    const t = performance.now();
    this.issues.full();
    docVersion.value++;
    const n = this.issues.byKey.size;
    toast(`${n.toLocaleString()} issue${n === 1 ? '' : 's'} found in ${Math.round(performance.now() - t)} ms`, n ? 'info' : 'ok');
    if (this.E.markers.length || n < 2000) this.showMarkers(true);
  }

  showMarkers(on: boolean) {
    if (fixing) return; // (Fix mode marks its own faults)
    this.E.markers = on ? this.issues.list().filter((i) => i.sev !== 'info').map((i) => ({ x: i.x, z: i.z, sev: i.sev as 'error' | 'warn' })) : [];
    this.E.overlayDirty = true;
    docVersion.value++;
  }

  private reviewCache: { v: number; q: { id: Id; name: string; why: string }[] } = { v: -1, q: [] };

  reviewQueue() {
    if (this.reviewCache.v === this.doc.version) return this.reviewCache.q;
    const q: { id: Id; name: string; why: string; score: number }[] = [];
    for (const s of this.doc.all('section')) {
      if (s.verified || s.cls === 'service' || s.cls === 'track') continue;
      const L = this.C.geo(s.id)?.len ?? 0;
      if (L < 25) continue;
      const w = xs.totalWidth(s.parts);
      const rank = CLASS_RANK[s.cls] ?? 8;
      let score = (9 - rank) * 10 + Math.min(20, L / 50);
      let why = `${xs.describe(s.parts)}`;
      if (s.reserve && Math.abs(w - s.reserve) > 3) { score += 25; why = `${w.toFixed(1)} m vs DP ${s.reserve} m`; }
      else if (!s.reserve && rank <= 4) { score += 8; why = `width estimated · ${why}`; }
      q.push({ id: s.id, name: s.name || 'Unnamed road', why, score });
    }
    q.sort((a, b) => b.score - a.score);
    this.reviewCache = { v: this.doc.version, q };
    return q;
  }

  reviewNext() {
    const q = this.reviewQueue();
    const cur = new Set(selection.value.map((s) => s.id));
    const next = q.find((x) => !cur.has(x.id));
    if (!next) { toast('Everything in the queue is verified 🎉', 'ok'); return; }
    if (this.doc.get<'layer'>('dp') && !this.doc.get<'layer'>('dp')!.visible && next.why.includes('DP')) this.toggleLayer('dp');
    select([{ kind: 'section', id: next.id }]);
    this.E.zoomToSelection();
    if (tool.value !== 'select') this.E.setTool('select');
    status.value = `Review: ${next.name} — ${next.why}. Fix it, or press Y if it's right.`;
  }

  // ---------------- survey (DP regions) ----------------

  private surveyCache: { key: string; q: SurveyItem[] } = { key: '', q: [] };

  /** Regions to survey (reserved sites, or every region but water), in a walking order: 300 m bands, snaking. */
  surveyQueue(): SurveyItem[] {
    const D = this.E.dpr;
    if (!D.ready || !D.data) return [];
    const key = `${this.doc.version}:${surveyFilter.value}`;
    if (this.surveyCache.key === key) return this.surveyCache.q;
    const q: SurveyItem[] = [];
    const add = (id: string, r: { cls: string; reserved: boolean; area: number; ring: number[]; code?: string; status?: SurveyStatus }) => {
      // slivers under 400 m² are mostly tracing noise along roads: not worth a visit
      if (r.cls === 'water' || r.area < 400 || (surveyFilter.value === 'reserved' && !r.reserved)) return;
      let x = 0, z = 0;
      for (let i = 0; i < r.ring.length; i += 2) { x += r.ring[i]; z += r.ring[i + 1]; }
      const n = r.ring.length / 2;
      q.push({ id, cls: r.cls, reserved: r.reserved, area: r.area, code: r.code, status: r.status ?? 'unsurveyed', x: x / n, z: z / n });
    };
    for (const t of D.data.regions) add(t.id, this.doc.get<'region'>(t.id) ?? t);
    for (const o of this.doc.all('region')) if (!D.get(o.id)) add(o.id, o);
    q.sort((a, b) => {
      const ba = Math.floor(a.z / 300), bb = Math.floor(b.z / 300);
      return ba !== bb ? ba - bb : (ba % 2 ? b.x - a.x : a.x - b.x);
    });
    this.surveyCache = { key, q };
    return q;
  }

  /** Set survey status on regions (their survey objects are created on first edit). */
  setSurvey(ids: Id[], st: SurveyStatus) {
    const D = this.E.dpr;
    this.E.edit(`Survey: ${st}`, () => {
      for (const id of ids) {
        const t = D.get(id);
        editRegion(this.doc, id, { status: st, surveyedBy: settings.value.author || undefined, surveyedAt: new Date().toISOString().slice(0, 10) }, t ? D.snapshot(t) : undefined);
      }
    });
  }

  /** Select and frame the next region not surveyed yet (after the selected one, in walking order). */
  surveyNext() {
    if (!dpRegionsOn.value) { dpRegionsOn.value = true; this.E.overlayDirty = true; }
    const D = this.E.dpr;
    D.load();
    if (!D.ready) { toast('Loading DP regions…', 'info', undefined, 1500); return; }
    const q = this.surveyQueue();
    const cur = selection.value.find((s) => s.kind === 'region')?.id;
    const at = cur ? q.findIndex((x) => x.id === cur) : -1;
    const order = [...q.slice(at + 1), ...q.slice(0, at + 1)];
    const next = order.find((x) => x.status === 'unsurveyed' && x.id !== cur);
    if (!next) { toast('Every region in the list is surveyed 🎉', 'ok'); return; }
    if (tool.value !== 'select') this.E.setTool('select');
    select([{ kind: 'region', id: next.id }]);
    this.E.zoomToSelection();
    status.value = `Survey: ${next.reserved ? 'reserved site' : 'region'} — Y matches the plan · or pick a status in the inspector · N next`;
  }

  // ---------------- coordinates ----------------

  toLatLon(x: number, z: number): [number, number] {
    const [lat0, lon0] = this.tile.center;
    return [lat0 - z / this.tile.proj.kz, lon0 + x / this.tile.proj.kx];
  }

  goTo(a: number, b: number) {
    let x = a, z = b;
    if (Math.abs(a) <= 90 && Math.abs(b) <= 180 && Math.abs(a - this.tile.center[0]) < 1) {
      x = (b - this.tile.center[1]) * this.tile.proj.kx; z = -(a - this.tile.center[0]) * this.tile.proj.kz;
    }
    this.E.zoomTo([x - 80, z - 80, x + 80, z + 80]);
  }

  // ---------------- changes & frame loop ----------------

  /** 2D view wider than this (m): the far view is the whole map and the window stays where it is */
  static OVERVIEW_WIDTH = 4500;
  /** a map was opened, or editing began: Edit goes on with it */
  private opened = false;
  /** it's someone else's: a copy is made to change it */
  private locked = false;
  /** changed since it was last saved: here, and in the account */
  private saveDue = false;
  private cloudDue = false;

  /** the city's districts, shown in the viewer when far out */
  readonly districts = new Districts();
  /** the city's metro and railway: lines, stations and what connects (fixed, not in the document) */
  readonly metro = new Metro();
  /** its airports and what they're made of (the same) */
  readonly airports = new Airports();
  /** ground from the top of the view to the bottom (m), about */
  get viewHeight() { return mode.value === '2d' ? this.E.view.h / this.E.view.scale : 2 * this.controls.currentDist * Math.tan((this.controls.lens * Math.PI) / 360); }
  drawDistricts() {
    const D = this.districts, E = this.E;
    const O = this.overview, cam = mode.value !== '2d' ? this.engine.camera : null, h = viewing.value ? this.viewHeight : null;
    const flat = (x: number, z: number) => E.view.toScreen(x, z), up = (x: number, z: number) => (O?.ready ? O.height(x, z) : 0);
    const keep = this.metro.plan(E.ctx, E.view.w, E.view.h, h, flat, cam, up);
    keep.push(...this.airports.plan(E.ctx, E.view.w, E.view.h, h, flat, cam, up, keep));
    if (D.look(h)) D.draw(E.ctx, E.view.w, E.view.h, flat, cam, up, keep);
    this.airports.paint(E.ctx);
    this.metro.paint(E.ctx);
  }
  /** Into a district, an area or a locale: a large district as far as its areas, the others down to their streets. */
  enter(d: Spot) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const r of d.rings) for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]); }
    this.districts.hover = null;
    const across = d.rings.length ? Math.max(x1 - x0, z1 - z0) : 0;
    if (d.areas && this.districts.show.area < 0.5) this.flyTo((x0 + x1) / 2, (z0 + z1) / 2, Math.min(7000, Math.max(4600, across * 1.2)) / (2 * Math.tan((this.controls.lens * Math.PI) / 360)));
    else this.flyTo(d.x, d.z, Math.min(2800, Math.max(700, across * 0.9)));
  }

  private overviewKey = '';
  /** when the view last moved */
  private movedAt = 0;

  /** Region: keep the window under the point you look at, and the far view around it. */
  private followFocus() {
    const S = this.stream!, O = this.overview, E = this.E, W = this.world;
    const plan = mode.value === '2d';
    const width = plan ? E.view.w / E.view.scale : this.controls.currentDist * 2;
    const x = plan ? E.view.cx : this.controls.focus.x, z = plan ? E.view.cz : this.controls.focus.z;
    // (3D: once the last towers are gone, the far view and the districts are all there is to draw)
    const zoomedOut = plan ? width > App.OVERVIEW_WIDTH : this.districts.list.length > 0 && viewing.value && this.controls.currentDist > 6300 && !this.controls.flatness;
    if (zoomedOut !== this.overviewMode) { this.overviewMode = zoomedOut; W.setDetail(!zoomedOut); }
    if (O?.ready) {
      if (O.pending && O.build(x, z)) this.overviewKey = '';
      O.minHalf.value = plan ? 0.9 / E.view.scale : zoomedOut ? (0.9 * this.viewHeight) / E.view.h : 0;
      const key = `${plan}|${zoomedOut}|${S.built}|${Math.round(x / 500)},${Math.round(z / 500)}|${Math.round(Math.log2(width) * 2)}`;
      if (key !== this.overviewKey) { this.overviewKey = key; O.setPlan(plan); O.update(S.ready, zoomedOut, { x, z, width, plan: plan || zoomedOut }); W.needsRender = true; }
    }
    if (zoomedOut || S.busy || S.hold()) return;
    const want = S.wants(x, z);
    if (!want) return;
    status.value = 'Loading this part of the city…';
    void S.moveTo(want[0], want[1], x, z).then((moved) => {
      if (!moved) return;
      status.value = `Loaded ${S.stats.pieces} piece${S.stats.pieces === 1 ? '' : 's'} of the city (${S.stats.ms} ms)`;
      this.overviewKey = '';
      this.lastView = '';
      E.overlayDirty = true;
      W.needsRender = true;
      docVersion.value++;
    }).catch((e) => { console.error(e); toast(`Couldn't load this part of the city: ${(e as Error).message}`, 'error'); });
  }

  private afterChange(c: Change) {
    this.lastChange = performance.now();
    if (this.issues.version) this.issues.update(c.ids);
    if (this.E.markers.length) this.showMarkers(true);
    if (c.origin !== 'load') this.scheduleSave();
    for (const id of c.ids) if (this.doc.get(id)?.kind === 'layer' || this.doc.base.get(id)?.kind === 'layer') { this.world.applyLayers(); this.lastView = ''; break; }
    if (!viewing.value) document.title = `${this.doc.dirty ? '• ' : ''}${this.doc.meta.name} — UrbanPlan`;
  }

  private loop() {
    let last = performance.now();
    // dynamic resolution: frame rate over continuous 3D rendering only (an idle 3D view doesn't render at all)
    let busy = 0, busyFrames = 0, lastStep = 0, rendered = false, settle = 0;
    const camSig = new Float32Array(17);
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const E = this.E, W = this.world;
      let draw = false;
      if (mode.value === '3d') {
        this.controls.update(dt);
        const cam = this.engine.camera;
        cam.updateMatrixWorld();
        // did the camera move since the last frame? (the controls ease forever: ignore sub-millimetre drift)
        const m = cam.matrixWorld.elements;
        let moved = Math.abs(camSig[16] - cam.aspect) > 1e-4;
        for (let i = 0; i < 15 && !moved; i++) if (Math.abs(camSig[i] - m[i]) > (i >= 12 ? 1e-3 : 2e-5)) moved = true;
        if (moved) { camSig.set(m); camSig[16] = cam.aspect; settle = 6; }
        const focus = this.controls.focus;
        if (this.engine.updateShadows(focus, Math.min(2600, Math.max(160, this.controls.currentDist * 1.1)), false, moved, this.controls.currentDist)) draw = true;
        // (while the view flattens into the plan the camera draws far back: detail goes by where it would be)
        this.engine.setHaze(this.controls.pulled + Math.max(0, this.controls.currentDist - 3500) * 1.6);
        if (moved) { this.movedAt = now; W.frame(this.controls.eye, focus, this.controls.flatness, this.controls.currentDist); E.overlayDirty = true; }
        // a few more frames after the camera stops, so LOD and shadows catch up
        if (moved || settle > 0) { draw = true; settle--; }
      }
      E.frame(now);
      if (this.stream) this.followFocus();
      if (mode.value === '2d') {
        const v = `${E.view.cx.toFixed(1)},${E.view.cz.toFixed(1)},${E.view.scale.toFixed(4)},${E.view.w},${E.view.h}`;
        if (v !== this.lastView) { this.lastView = v; this.movedAt = now; this.ref.update(E.view.rect, E.view.scale, true); W.needsRender = true; }
        // keep the 3D view ready: refresh terrain / buildings around edits while idle
        if (W.stale && now - this.lastChange > 1500 && !E.drag) { W.sync(); stale3d.value = false; }
      } else if (this.lastView) { this.ref.update(E.view.rect, E.view.scale, false); this.lastView = ''; }
      if (draw || W.needsRender) {
        W.needsRender = false;
        this.engine.render();
        releaseUploaded(this.engine.renderer);
        this.perfFrame?.(now);
        // dynamic resolution in 3D: few fixed steps, decided over ≥2 s of continuous rendering, at most every 4 s
        // (never while the view moves between 2D and 3D or flies: the picture would jump)
        if (mode.value === '3d' && rendered && !this.controls.flying) {
          busy += dt; busyFrames++;
          if (busy > 2) {
            const fps = busyFrames / busy;
            if (now - lastStep > 4000) {
              if (fps < 42 && this.engine.stepResolution(1)) lastStep = now;
              else if (fps > 57 && this.engine.stepResolution(-1)) lastStep = now;
            }
            busy = 0; busyFrames = 0;
          }
        }
        rendered = true;
      } else rendered = false;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    window.addEventListener('resize', () => { this.world.needsRender = true; });
    void THREE;
  }
}

const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
