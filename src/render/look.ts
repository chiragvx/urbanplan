// The map's colours: a neutral model of the city, light or dark with the UI theme. Ground, roads and buildings are
// greys told apart by lightness; soil, greenery and water keep a hint of their hue, so only what's paved looks paved. The 2D plan, the
// 3D view and the far view all take their colours from here, so they agree where they meet.
// (Values are linear; `lin` takes sRGB hex.) A uniform, so switching theme rebuilds no pipeline.
import * as THREE from 'three/webgpu';
import { dot, max, mix, smoothstep, uniform, vec3 } from 'three/tsl';

/** 0 = light, 1 = dark (the UI theme) */
export const planDark = uniform(0);

const lin = (h: number) => { const c = new THREE.Color(h); return vec3(c.r, c.g, c.b); };
/** a colour in the light theme / in the dark one */
export const themed = (light: number, dark: number) => mix(lin(light), lin(dark), planDark);

/** paved ground (compounds, industry) / unpaved: soil, scrub, open land */
const GROUND = [0xdcdcda, 0x222224], EARTH = [0xd8d8ca, 0x232520], GREEN = [0xb7c9a8, 0x28372a], WATER = [0xb4c4cd, 0x16242d];

/** Land cover (its natural colours, painted or baked) as grey paving, soft earth, soft green and soft water. */
export function groundColor(lu: any) {
  const green = smoothstep(0.005, 0.1, lu.g.sub(max(lu.r, lu.b)));
  const water = smoothstep(0.02, 0.1, lu.b.sub(lu.r));
  // paved and bare ground differ a little in tone, as they did in colour
  const tone = smoothstep(0.1, 0.4, dot(lu, vec3(0.2126, 0.7152, 0.0722))).mul(0.12).add(0.92);
  // (paving is painted near grey; soil and scrub have far more green than blue in them)
  const earth = smoothstep(0.065, 0.11, lu.g.sub(lu.b));
  const ground = mix(themed(GROUND[0], GROUND[1]), themed(EARTH[0], EARTH[1]), earth).mul(tone);
  return mix(mix(ground, themed(GREEN[0], GREEN[1]), green), themed(WATER[0], WATER[1]), water);
}
export const waterColor = () => themed(WATER[0], WATER[1]);

/** How much of a surface's light-theme colour is left in the dark theme. Road surfaces end up a step above the ground,
 *  footpaths just above it, buildings lightest: the order of the light theme, turned round. */
export const DARK = { asphalt: 0.16, paving: 0.05, markings: 0.32, concrete: 0.12, building: 0.105, tree: 0.085, station: 0.2 };
/** a surface's own colour in the light theme; a plain grey of `k` times its lightness in the dark one */
export const dimmed = (c: any, k: number) => mix(c, mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), 0.7).mul(k), planDark);
