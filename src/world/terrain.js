import { fbm, ridged, smoothstep, mix, clamp } from '../core/noise.js';

export const WORLD_SIZE = 12000;     // metres, square
export const WATER_LEVEL = 0;
export const RUNWAY_ELEVATION = 62;  // metres above sea level
export const RUNWAY_LENGTH = 1300;
export const RUNWAY_WIDTH = 34;

const RUNWAY_CLEAR_RADIUS = 420;
const RUNWAY_BLEND_RADIUS = 1250;

/**
 * Height of the terrain at a world position, before water is considered.
 * Deterministic: the mesh and the collision sampler both call this, so the
 * aircraft always touches down exactly where the ground is drawn.
 */
export function terrainHeight(x, z) {
  // Broad landmass shape.
  const continental = fbm(x * 0.00016 + 13.7, z * 0.00016 - 8.2, 4);
  let h = 95 + continental * 230;

  // The ground falls away to the south-east into the sea.
  const seaTilt = smoothstep(1400, 4200, x * 0.55 + z * 0.85);
  h -= seaTilt * 205;

  // A sheltered bay to the west.
  const bay =
    smoothstep(-1300, -3400, x) * smoothstep(-0.25, 0.3, fbm(x * 0.0004 - 21, z * 0.0004 + 4, 3));
  h -= bay * 165;

  // Mountain range to the north: ridged crests inside a masked band.
  const band = smoothstep(-700, -2500, z);
  const ridgeMask = smoothstep(-0.45, 0.05, fbm(x * 0.00042 + 51, z * 0.00042 - 17, 3));
  const crest = ridged(x * 0.00085 - 5.1, z * 0.00085 + 2.3, 5);
  h += band * ridgeMask * (0.25 + crest) * 1250;

  // Rolling hills and fine surface detail.
  h += fbm(x * 0.0022 + 7.3, z * 0.0022 - 3.9, 3) * 52;
  h += fbm(x * 0.008 - 1.7, z * 0.008 + 5.5, 2) * 6.5;

  // Flatten a corridor for the aerodrome, blending out into the hills.
  const corrX = Math.max(0, Math.abs(x) - RUNWAY_WIDTH * 1.6);
  const corrZ = Math.max(0, Math.abs(z) - (RUNWAY_LENGTH / 2 + 70));
  const corridor = Math.hypot(corrX, corrZ);
  const flat = 1 - smoothstep(0, 720, corridor);
  h = mix(h, RUNWAY_ELEVATION, flat);

  return h;
}

/** Height including water surface (never below sea level). */
export function surfaceHeight(x, z) {
  return Math.max(terrainHeight(x, z), WATER_LEVEL);
}

/** Analytic-ish normal via finite differences; good enough for colouring. */
export function terrainNormal(x, z, eps = 6) {
  const hL = terrainHeight(x - eps, z);
  const hR = terrainHeight(x + eps, z);
  const hD = terrainHeight(x, z - eps);
  const hU = terrainHeight(x, z + eps);
  const nx = hL - hR;
  const nz = hD - hU;
  const ny = 2 * eps;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

/** Slope in radians (0 = flat). */
export function terrainSlope(x, z, eps = 8) {
  const [, ny] = terrainNormal(x, z, eps);
  return Math.acos(clamp(ny, -1, 1));
}

/** Is this spot on the paved strip? */
export function onRunway(x, z, margin = 0) {
  return Math.abs(x) < RUNWAY_WIDTH / 2 + margin && Math.abs(z) < RUNWAY_LENGTH / 2 + margin;
}

/** Terrain colour for a vertex, as linear-ish sRGB triples. */
export function terrainColor(x, z, height, slope, out) {
  const rock = 0.62;
  const snowLine = 780;
  // Grass tint varies with a slow noise so the ground is not a flat plane of green.
  const tint = fbm(x * 0.0016 + 31, z * 0.0016 - 12, 2) * 0.5 + 0.5;

  let r, g, b;
  if (height < 2.5) {
    // wet sand / shoreline
    const t = clamp((height + 4) / 8, 0, 1);
    r = mix(0.42, 0.60, t);
    g = mix(0.39, 0.55, t);
    b = mix(0.31, 0.42, t);
  } else if (slope > rock) {
    // exposed rock faces
    const t = clamp((height - 200) / 600, 0, 1);
    r = mix(0.40, 0.52, t);
    g = mix(0.38, 0.50, t);
    b = mix(0.35, 0.47, t);
  } else if (height > snowLine && slope < 0.55) {
    const t = smoothstep(snowLine, snowLine + 190, height);
    r = mix(0.46, 0.93, t);
    g = mix(0.47, 0.95, t);
    b = mix(0.42, 0.97, t);
  } else {
    // grassland, drier at altitude
    const dry = clamp((height - 120) / 520, 0, 1);
    const gr = 0.30 + tint * 0.10;
    r = mix(gr * 0.92, 0.44, dry);
    g = mix(gr + 0.14, 0.41, dry);
    b = mix(gr * 0.72, 0.27, dry);
  }

  out[0] = r;
  out[1] = g;
  out[2] = b;
  return out;
}
