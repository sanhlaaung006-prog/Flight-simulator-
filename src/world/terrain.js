import { fbm, ridged, smoothstep, mix, clamp } from '../core/noise.js';

export const WORLD_SIZE = 18000;     // metres, square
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

/**
 * Terrain colour for a vertex. Authored in sRGB and converted to linear here —
 * vertex colours are consumed as linear values, so authoring them directly as
 * linear made every surface wash out.
 */
const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

export function terrainColor(x, z, height, slope, out) {
  const rockSlope = 0.55;
  const snowLine = 900;
  const tint = fbm(x * 0.0016 + 31, z * 0.0016 - 12, 2) * 0.5 + 0.5;      // 0..1 patchiness
  const patch = fbm(x * 0.006 - 4, z * 0.006 + 8, 2) * 0.5 + 0.5;        // finer mottling

  let r, g, b;
  if (height < 2.5) {
    // Wet sand at the waterline.
    const t = clamp((height + 4) / 8, 0, 1);
    r = mix(0.62, 0.74, t);
    g = mix(0.57, 0.69, t);
    b = mix(0.44, 0.55, t);
  } else if (slope > rockSlope) {
    // Exposed rock on steep faces — mottled so big slopes are not flat slabs.
    const t = clamp((height - 150) / 700, 0, 1);
    const v = 0.82 + tint * 0.24 + (patch - 0.5) * 0.16;
    r = mix(0.36, 0.46, t) * v;
    g = mix(0.34, 0.45, t) * v;
    b = mix(0.32, 0.44, t) * v;
  } else if (height > snowLine && slope < 0.5) {
    const t = smoothstep(snowLine, snowLine + 180, height);
    r = mix(0.44, 0.95, t);
    g = mix(0.44, 0.96, t);
    b = mix(0.40, 0.99, t);
  } else {
    // Grassland, drying out with altitude.
    const dry = clamp((height - 120) / 560, 0, 1);
    const base = 0.88 + tint * 0.18 + (patch - 0.5) * 0.10;
    r = mix(0.26 * base, 0.47, dry);
    g = mix(0.34 * base, 0.43, dry);
    b = mix(0.17 * base, 0.28, dry);
  }

  out[0] = srgbToLinear(clamp(r, 0, 1));
  out[1] = srgbToLinear(clamp(g, 0, 1));
  out[2] = srgbToLinear(clamp(b, 0, 1));
  return out;
}
