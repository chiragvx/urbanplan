// Procedural textures (canvas) + node materials. No external art needed.
import * as THREE from 'three/webgpu';
import { texture, uv, positionWorld, mix, float, vec2, vec3, uniform, normalWorld, smoothstep, time, vertexColor, fract, fwidth, floor, abs, step, positionLocal, distance } from 'three/tsl';
import { FACADE_STYLES, FLOOR, type FacadeStyle } from '../build/buildings';
import { DARK, dimmed, groundColor, themed, waterColor } from './look';

/**
 * The world square the land-use texture covers: x0, z0 (west / north edge), size. A uniform, so a region's window can
 * move (repaint the texture, set this) without touching any terrain mesh.
 */
export const landuseRect = uniform(new THREE.Vector3(-2500, -2500, 5000));
/** Land-use texture coordinates of a terrain fragment (from its world position). */
export const landuseUV = () => vec2(positionWorld.x.sub(landuseRect.x).div(landuseRect.z), float(1).sub(positionWorld.z.sub(landuseRect.y).div(landuseRect.z)));

/** Where the 3D camera is, and how far off (m) roof details start to go and are gone. */
export const detailEye = uniform(new THREE.Vector3());
export const detailRange = uniform(new THREE.Vector2(160, 300));

/**
 * Buildings drop out of the 3D view by size as you draw away: each has a reach (m) it can be seen from, sinks into the
 * ground over the last part of it, and past `REACH_MAX` none are left — the city reads as roads, parks and water.
 */
export const REACH_MAX = 6000, REACH_FROM = 0.62;
/** Reach of a building by its footprint (m²) and height (m): a small house ≈ 1.9 km, a mid-rise block ≈ 3.7 km, towers all the way. */
export const buildingReach = (area: number, h: number) => Math.min(REACH_MAX, 700 + 75 * (Math.sqrt(area) + h));
/** `uv.x` of a building's walls and roof: its reach (in 100 m steps) and the height above its foot. */
export const packReach = (reach: number, up: number) => Math.max(1, Math.round(reach / 100)) * 1024 + Math.min(1000, Math.max(0, up) + 1);
/** x: scale on every reach (graphics setting); y: 1 in 3D, 0 flattened into the plan (which shows every building) */
export const buildingLod = uniform(new THREE.Vector2(1, 1));

function canvasTex(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function rand(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Tileable value-noise grain (grey around 0.5). */
function noiseTex(size: number, scale: number, seed: number) {
  return canvasTex(size, (ctx, s) => {
    const img = ctx.createImageData(s, s);
    const r = rand(seed);
    const g = Array.from({ length: scale * scale }, () => r());
    const at = (i: number, j: number) => g[((j % scale + scale) % scale) * scale + ((i % scale + scale) % scale)];
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const fx = (x / s) * scale, fy = (y / s) * scale;
      const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const v = (at(i, j) * (1 - sx) + at(i + 1, j) * sx) * (1 - sy) + (at(i, j + 1) * (1 - sx) + at(i + 1, j + 1) * sx) * sy;
      const fine = r() * 0.25;
      const c = Math.round((0.38 + v * 0.42 + fine) * 255);
      const o = (y * s + x) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = c;
      img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, false);
}

export interface Materials {
  terrain: THREE.MeshLambertNodeMaterial;
  asphalt: THREE.MeshLambertNodeMaterial;
  paving: THREE.MeshLambertNodeMaterial;
  markings: THREE.MeshLambertNodeMaterial;
  concrete: THREE.MeshLambertNodeMaterial;
  water: THREE.MeshStandardNodeMaterial;
  roofs: THREE.MeshLambertNodeMaterial;
  roofDetail: THREE.MeshLambertNodeMaterial;
  facades: Record<FacadeStyle, THREE.MeshLambertNodeMaterial>;
  trees: THREE.MeshLambertNodeMaterial;
  steel: THREE.MeshStandardNodeMaterial;
  skirt: THREE.MeshLambertNodeMaterial;
  night: ReturnType<typeof uniform>;
}

export function createMaterials(landuse: THREE.Texture): Materials {
  const night = uniform(0);
  const grain = noiseTex(256, 8, 3);
  const grainFine = noiseTex(256, 32, 4);

  // Terrain: neutral ground, soft green and water, with a trace of grain close up; a little darker on steep slopes
  const terrain = new THREE.MeshLambertNodeMaterial({ });
  const wxz = positionWorld.xz;
  const g2 = texture(grainFine, wxz.mul(0.09)).r;
  const slope = smoothstep(0.82, 0.55, normalWorld.y);
  terrain.colorNode = groundColor(texture(landuse, landuseUV()).rgb).mul(g2.mul(0.08).add(0.95)).mul(slope.mul(-0.18).add(1));

  // Roads: flat greys (their colours are in net/generate.ts)
  const asphalt = new THREE.MeshLambertNodeMaterial({ });
  asphalt.colorNode = dimmed(vertexColor().rgb, DARK.asphalt).mul(g2.mul(0.06).add(0.97));
  asphalt.polygonOffset = true; asphalt.polygonOffsetFactor = -1; asphalt.polygonOffsetUnits = -1;

  const paving = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  paving.colorNode = dimmed(vertexColor().rgb, DARK.paving);

  const markings = new THREE.MeshLambertNodeMaterial({ });
  markings.colorNode = dimmed(vertexColor().rgb, DARK.markings);
  markings.polygonOffset = true; markings.polygonOffsetFactor = -4; markings.polygonOffsetUnits = -4;

  const concrete = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  concrete.colorNode = dimmed(vertexColor().rgb, DARK.concrete);

  const water = new THREE.MeshStandardNodeMaterial({ roughness: 0.35, metalness: 0 });
  const wv = texture(grain, wxz.mul(0.02).add(vec3(time.mul(0.004), time.mul(0.003), 0).xy)).r;
  water.colorNode = waterColor().mul(wv.mul(0.12).add(0.93));

  // Buildings (walls and roofs share this material). Walls: a fine line at every floor, faded out before it gets
  // thinner than a pixel, and a soft shade where they meet the ground. `uv.y` counts floors on a wall (see buildings.ts)
  const roofs = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  const reachStep = floor(uv().x.div(1024)), up = uv().x.sub(reachStep.mul(1024)), reach = reachStep.mul(100).mul(buildingLod.x);
  const sunk = smoothstep(reach.mul(REACH_FROM), reach, distance(positionLocal, detailEye)).mul(step(0.5, reachStep)).mul(buildingLod.y);
  roofs.positionNode = positionLocal.sub(vec3(0, up.add(2).mul(sunk), 0)); // (2 m under: clear of the ground)
  const wall = smoothstep(0.5, 0.2, abs(normalWorld.y));
  const floors = uv().y.mul(4), fw = fwidth(floors);
  const edge = abs(fract(floors.sub(0.5)).sub(0.5));
  const line = smoothstep(fw.mul(1.2).add(0.03), float(0.02), edge).mul(smoothstep(0.32, 0.08, fw)).mul(step(0.5, floors));
  const foot = smoothstep(0, 2.2, floors.mul(FLOOR / 3)).mul(0.14).add(0.86);
  roofs.colorNode = dimmed(vertexColor().rgb, DARK.building).mul(mix(float(1), foot.mul(line.mul(-0.13).add(1)), wall));

  // Parapets, stair rooms, tanks: they sink into the roof as you draw away, so a building ends as its plain shape
  // without anything popping (`uv.x`: height above the roof). The eye is a uniform: the shadow pass has its own camera
  const roofDetail = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  const gone = smoothstep(detailRange.x, detailRange.y, distance(positionLocal, detailEye));
  roofDetail.positionNode = positionLocal.sub(vec3(0, uv().x.add(0.06).mul(gone), 0));
  roofDetail.colorNode = dimmed(vertexColor().rgb, DARK.building);

  const facades = {} as Record<FacadeStyle, THREE.MeshLambertNodeMaterial>;
  for (const s of FACADE_STYLES) {
    // plain colours — no facade textures
    const m = new THREE.MeshLambertNodeMaterial();
    m.colorNode = dimmed(vertexColor().rgb, DARK.building);
    facades[s] = m;
  }

  const trees = new THREE.MeshLambertNodeMaterial({ vertexColors: true });
  trees.colorNode = dimmed(vec3(1), DARK.tree);
  const steel = new THREE.MeshStandardNodeMaterial({ color: 0xa4a6a8, roughness: 0.5, metalness: 0.4 });
  const skirt = new THREE.MeshLambertNodeMaterial({ });
  skirt.colorNode = themed(0xc4c4c2, 0x1a1a1c);

  return { terrain, asphalt, paving, markings, concrete, water, roofs, roofDetail, facades, trees, steel, skirt, night };
}
