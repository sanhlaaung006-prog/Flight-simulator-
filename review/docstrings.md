        # model review: docstrings

        `Qwen/Qwen2.5-Coder-1.5B-Instruct` on GitHub Actions 1000000072, CPU, no GPU.

        Source: `noise.js` (1261 prompt tokens, 768 output cap)

        ---

        ```javascript
/**
 * Determines deterministic value-noise + fBm helpers.
 * Small, dependency-free, and fast enough to sample thousands of times per
 * frame for terrain collision and hundreds of thousands of times at build time.
 */

/**
 * Hashes two integers using a simple polynomial multiplication method.
 * @param {number} ix - The first integer.
 * @param {number} iy - The second integer.
 * @returns {number} The hashed value.
 */
function hash2(ix, iy) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Calculates a smooth transition between two values.
 * @param {number} t - The interpolation factor.
 * @returns {number} The interpolated value.
 */
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/**
 * Performs linear interpolation between two values.
 * @param {number} a - The starting value.
 * @param {number} b - The ending value.
 * @param {number} t - The interpolation factor.
 * @returns {number} The interpolated value.
 */
const lerp = (a, b, t) => a + (b - a) * t;

/**
 * Computes a smooth 2D value noise in the range [0,1].
 * @param {number} x - The x-coordinate.
 * @param {number} y - The y-coordinate.
 * @returns {number} The value noise.
 */
export function valueNoise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);

  const v00 = hash2(ix, iy);
  const v10 = hash2(ix + 1, iy);
  const v01 = hash2(ix, iy + 1);
  const v11 = hash2(ix + 1, iy + 1);

  return lerp(lerp(v00, v10, fx), lerp(v01, v11, fx), fy);
}

/**
 * Generates a signed fBm in the range approximately [-1,1].
 * @param {number} x - The x-coordinate.
 * @param {number} y - The y-coordinate.
 * @param {number} octaves - The number of octaves.
 * @param {number} lacunarity - The frequency multiplier.
 * @param {number} gain - The amplitude multiplier.
 * @returns {number} The fBm value.
 */
export function fbm(x, y, octaves = 4, lacunarity = 2.03, gain = 0.5) {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * (valueNoise(x * freq, y * freq) * 2 - 1);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

/**
 * Generates a ridged multifractal in the
