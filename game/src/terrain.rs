//! Deterministic rural-jungle terrain: gentle plain, one ridgeline, a network
//! of meandering rivers and streams, jungle-density and paddy-field masks.
//!
//! Everything is a pure function of (seed, x, z) — no allocation, no globals.
//! Units: metres. World spans (0,0)..(WORLD_SIZE, WORLD_SIZE).
//!
//! Hydrology (all analytic, seeded):
//!  - `river_center_z`  — the broad east–west river with the two towns on its banks.
//!  - `river2_center_x` — a second big river running north–south clean across the
//!    map, crossing the first; together they quarter the world.
//!  - `stream1_center_x` / `stream2_center_x` — narrow tributary gullies from the
//!    north and south edges, dry at their heads and joining the main river.

pub const WORLD_SIZE: f32 = 4096.0;
/// Water surface height inside every corridor.
pub const RIVER_WATER_Y: f32 = 2.25;
/// Half-width of the main east–west river.
pub const RIVER_HALF_WIDTH: f32 = 17.0;
const RIVER_BANK: f32 = 34.0;
/// Half-width of the big north–south river.
pub const R2_HALF_WIDTH: f32 = 13.0;
const R2_BANK: f32 = 26.0;
/// Half-width of the narrow tributary streams.
pub const STREAM_HALF_WIDTH: f32 = 3.2;
const STREAM_BANK: f32 = 9.0;
const HEIGHTMAP_N: usize = 257; // 257 verts -> 256x256 cells, 16 m cells

#[inline]
fn hash2(seed: u64, ix: i32, iz: i32) -> f32 {
    let mut h = seed
        ^ (ix as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15)
        ^ (iz as u64).wrapping_mul(0xC2B2_AE3D_27D4_EB4F);
    h ^= h >> 30;
    h = h.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    h ^= h >> 27;
    h = h.wrapping_mul(0x94D0_49BB_1331_11EB);
    h ^= h >> 31;
    // top 24 bits -> [0,1)
    ((h >> 40) as f32) / 16_777_216.0
}

#[inline]
fn smoothstep(t: f32) -> f32 { t * t * (3.0 - 2.0 * t) }

fn value_noise(seed: u64, x: f32, z: f32) -> f32 {
    let ix = x.floor() as i32;
    let iz = z.floor() as i32;
    let fx = x - x.floor();
    let fz = z - z.floor();
    let ux = smoothstep(fx);
    let uz = smoothstep(fz);
    let a = hash2(seed, ix, iz);
    let b = hash2(seed, ix + 1, iz);
    let c = hash2(seed, ix, iz + 1);
    let d = hash2(seed, ix + 1, iz + 1);
    let ab = a + (b - a) * ux;
    let cd = c + (d - c) * ux;
    ab + (cd - ab) * uz
}

fn fbm(seed: u64, x: f32, z: f32, octaves: u32) -> f32 {
    let mut amp = 1.0f32;
    let mut freq = 1.0f32;
    let mut sum = 0.0f32;
    let mut norm = 0.0f32;
    for o in 0..octaves {
        sum += amp * value_noise(seed.wrapping_add(0x9E37_79B9 * o as u64), x * freq, z * freq);
        norm += amp;
        amp *= 0.5;
        freq *= 2.03;
    }
    if norm > 0.0 { sum / norm } else { 0.0 }
}

/// Meandering river centreline z for a given x.
#[inline]
pub fn river_center_z(seed: u64, x: f32) -> f32 {
    let s = (seed % 100_000) as f32 * 0.0171;
    WORLD_SIZE * 0.52 + 420.0 * (x * 0.0041 + s).sin() + 150.0 * (x * 0.0103 + s * 1.7 + 1.3).sin()
}

/// The big north–south river: centreline x for a given z. Kept between the
/// two towns (x ∈ 0.26·WS..0.74·WS) plus margin so the main road must cross it.
#[inline]
pub fn river2_center_x(seed: u64, z: f32) -> f32 {
    let s = (seed % 100_000) as f32 * 0.0131 + 2.7;
    WORLD_SIZE * 0.50 + 260.0 * (z * 0.0031 + s).sin() + 95.0 * (z * 0.0082 + s * 2.3 + 0.7).sin()
}

/// Stream from the north edge: centreline x for a given z.
#[inline]
pub fn stream1_center_x(seed: u64, z: f32) -> f32 {
    let s = (seed % 100_000) as f32 * 0.0211 + 5.1;
    WORLD_SIZE * 0.16 + 120.0 * (z * 0.0053 + s).sin() + 55.0 * (z * 0.0121 + s * 1.9 + 2.2).sin()
}

/// Stream from the south edge: centreline x for a given z.
#[inline]
pub fn stream2_center_x(seed: u64, z: f32) -> f32 {
    let s = (seed % 100_000) as f32 * 0.0173 + 8.4;
    WORLD_SIZE * 0.86 + 130.0 * (z * 0.0049 + s).sin() + 48.0 * (z * 0.0113 + s * 2.6 + 4.1).sin()
}

/// Distance from (x,z) to the main east–west river centreline (same x).
#[inline]
pub fn river_half_distance(seed: u64, x: f32, z: f32) -> f32 {
    (z - river_center_z(seed, x)).abs()
}

/// Distance from (x,z) to the big north–south river centreline (same z).
#[inline]
pub fn river2_distance(seed: u64, x: f32, z: f32) -> f32 {
    (x - river2_center_x(seed, z)).abs()
}

/// Distance to the northern tributary; only meaningful z ≤ its mouth.
#[inline]
pub fn stream1_distance(seed: u64, x: f32, z: f32) -> f32 {
    let mouth = river_center_z(seed, WORLD_SIZE * 0.16);
    if z > mouth + 24.0 {
        return 1.0e9;
    }
    (x - stream1_center_x(seed, z)).abs()
}

/// Distance to the southern tributary; only meaningful z ≥ its mouth.
#[inline]
pub fn stream2_distance(seed: u64, x: f32, z: f32) -> f32 {
    let mouth = river_center_z(seed, WORLD_SIZE * 0.86);
    if z < mouth - 24.0 {
        return 1.0e9;
    }
    (x - stream2_center_x(seed, z)).abs()
}

/// Nearest distance to any water corridor — for exclusion zones and bamboo.
#[inline]
pub fn water_half_distance(seed: u64, x: f32, z: f32) -> f32 {
    river_half_distance(seed, x, z)
        .min(river2_distance(seed, x, z))
        .min(stream1_distance(seed, x, z))
        .min(stream2_distance(seed, x, z))
}

/// 0 = dry land, 1 = at the waterline; per-body falloff so stream banks get
/// narrow sand ribbons and big rivers wide beaches.
#[inline]
pub fn sand_proximity(seed: u64, x: f32, z: f32) -> f32 {
    let d1 = (river_half_distance(seed, x, z) / 24.0).min(1.0);
    let d2 = (river2_distance(seed, x, z) / 19.0).min(1.0);
    let d3 = (stream1_distance(seed, x, z) / 6.5).min(1.0);
    let d4 = (stream2_distance(seed, x, z) / 6.5).min(1.0);
    (1.0 - d1.min(d2).min(d3).min(d4)).max(0.0)
}

pub struct Terrain {
    pub seed: u64,
    cells: Vec<f32>, // HEIGHTMAP_N^2 heights, metres
}

impl Terrain {
    pub fn new(seed: u64) -> Self {
        let mut cells = vec![0.0f32; HEIGHTMAP_N * HEIGHTMAP_N];
        for iz in 0..HEIGHTMAP_N {
            for ix in 0..HEIGHTMAP_N {
                let x = ix as f32 / (HEIGHTMAP_N - 1) as f32 * WORLD_SIZE;
                let z = iz as f32 / (HEIGHTMAP_N - 1) as f32 * WORLD_SIZE;
                cells[iz * HEIGHTMAP_N + ix] = raw_height(seed, x, z);
            }
        }
        Terrain { seed, cells }
    }

    /// Bilinear-interpolated height in metres.
    pub fn height(&self, x: f32, z: f32) -> f32 {
        let gx = (x / WORLD_SIZE * (HEIGHTMAP_N - 1) as f32).clamp(0.0, (HEIGHTMAP_N - 1) as f32 - 1.0e-4);
        let gz = (z / WORLD_SIZE * (HEIGHTMAP_N - 1) as f32).clamp(0.0, (HEIGHTMAP_N - 1) as f32 - 1.0e-4);
        let ix = gx.floor() as usize;
        let iz = gz.floor() as usize;
        let fx = gx - ix as f32;
        let fz = gz - iz as f32;
        let n = HEIGHTMAP_N;
        let a = self.cells[iz * n + ix];
        let b = self.cells[iz * n + ix + 1];
        let c = self.cells[(iz + 1) * n + ix];
        let d = self.cells[(iz + 1) * n + ix + 1];
        let ab = a + (b - a) * fx;
        let cd = c + (d - c) * fx;
        ab + (cd - ab) * fz
    }

    /// Approximate surface normal via central differences.
    pub fn normal(&self, x: f32, z: f32) -> Vec3Like {
        let e = 2.0f32;
        let hx = self.height(x + e, z) - self.height(x - e, z);
        let hz = self.height(x, z + e) - self.height(x, z - e);
        Vec3Like::new(-hx, 2.0 * e, -hz).normalized()
    }

    /// True when the point sits in any water corridor at/below water level.
    pub fn in_water(&self, x: f32, z: f32) -> bool {
        water_at(self.seed, x, z)
    }

    /// 0 = open plain/paddy, 1 = dense jungle canopy.
    pub fn jungle_density(&self, x: f32, z: f32) -> f32 {
        fbm(self.seed ^ 0x51ED_270B, x * 0.0016 + 13.7, z * 0.0016 + 9.2, 4)
    }

    /// True on paddy fields (open, near water).
    pub fn is_paddy(&self, x: f32, z: f32) -> bool {
        self.jungle_density(x, z) < 0.42 && water_half_distance(self.seed, x, z) < 140.0
    }

    /// Slope in [0,1] — 0 flat, 1 vertical (approx tan of slope angle capped).
    pub fn slope(&self, x: f32, z: f32) -> f32 {
        let n = self.normal(x, z);
        (n.x * n.x + n.z * n.z).sqrt() / n.y.max(0.15)
    }
}

/// Carve a channel towards `floor` (bed height), eased by quadratic falloff
/// across `bank` metres from the centreline.
#[inline]
fn carve(h: f32, dist: f32, bank: f32, floor: f32) -> f32 {
    if dist >= bank {
        return h;
    }
    let t = (dist / bank).clamp(0.0, 1.0);
    let bed = floor + (h - floor).max(0.0) * t * t;
    h.min(bed)
}

/// True when (x, z) lies inside a water corridor below the waterline —
/// using the *analytic* height, not the heightmap grid (the grid is too
/// coarse for the narrow meander crossings and would read them as dry land).
#[inline]
pub fn water_at(seed: u64, x: f32, z: f32) -> bool {
    if raw_height(seed, x, z) >= RIVER_WATER_Y {
        return false;
    }
    river_half_distance(seed, x, z) < RIVER_HALF_WIDTH
        || river2_distance(seed, x, z) < R2_HALF_WIDTH
        || stream1_distance(seed, x, z) < STREAM_HALF_WIDTH
        || stream2_distance(seed, x, z) < STREAM_HALF_WIDTH
}

/// Raw analytic height (also used to fill the heightmap).
fn raw_height(seed: u64, x: f32, z: f32) -> f32 {
    // Base plain: broad, gentle undulation.
    let base = fbm(seed, x * 0.00095, z * 0.00095, 5);
    let mut h = 2.2 + base.powf(1.35) * 16.0;

    // One ridgeline in the north-east corner.
    let ridge = fbm(seed ^ 0x7A11_0009, x * 0.00038 + 7.3, z * 0.00038 + 3.1, 4);
    if ridge > 0.60 {
        h += (ridge - 0.60) * (ridge - 0.60) * 520.0;
    }

    // A few big mountains: massive conical peaks, noise-broken silhouettes,
    // placed off the plain away from towns and the stream corridors. The river
    // carves are applied afterwards, so flanks split into gorges where they meet.
    const MOUNTAINS: [(f32, f32, f32, f32); 4] = [
        // (centre x, centre z, peak metres, base radius metres)
        (1450.0, 700.0, 165.0, 560.0),
        (2850.0, 780.0, 150.0, 470.0),
        (1100.0, 3350.0, 185.0, 580.0),
        (2650.0, 3500.0, 145.0, 470.0),
    ];
    for (mx, mz, peak, radius) in MOUNTAINS {
        let dx = x - mx;
        let dz = z - mz;
        let d = (dx * dx + dz * dz).sqrt();
        if d < radius {
            let t = 1.0 - d / radius;
            let cone = t.powf(1.55);
            let rough = 0.78 + 0.44 * fbm(seed ^ 0xA07E_11A1, x * 0.0043 + 3.7, z * 0.0043 + 8.4, 4);
            h += peak * cone * rough;
        }
    }

    // Main east–west river.
    h = carve(h, river_half_distance(seed, x, z), RIVER_BANK, 0.9);
    // The big north–south river — forced clean across the map.
    h = carve(h, river2_distance(seed, x, z), R2_BANK, 0.9);
    // Northern tributary: gully floor rises upstream, so the head is dry land.
    let mouth1 = river_center_z(seed, WORLD_SIZE * 0.16);
    if z < mouth1 + STREAM_BANK {
        let t = (z / mouth1.max(1.0)).clamp(0.0, 1.0);
        let floor = 2.55 - 1.35 * t;
        h = carve(h, stream1_distance(seed, x, z), STREAM_BANK, floor);
    }
    // Southern tributary, mirrored.
    let mouth2 = river_center_z(seed, WORLD_SIZE * 0.86);
    if z > mouth2 - STREAM_BANK {
        let t = ((WORLD_SIZE - z) / (WORLD_SIZE - mouth2).max(1.0)).clamp(0.0, 1.0);
        let floor = 2.55 - 1.35 * t;
        h = carve(h, stream2_distance(seed, x, z), STREAM_BANK, floor);
    }
    h.max(0.4)
}

/// Tiny local vector type to avoid forcing math::Vec3 into the public terrain API.
#[derive(Clone, Copy, Debug)]
pub struct Vec3Like {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}

impl Vec3Like {
    #[inline]
    pub const fn new(x: f32, y: f32, z: f32) -> Self { Self { x, y, z } }

    #[inline]
    pub fn normalized(self) -> Self {
        let l = (self.x * self.x + self.y * self.y + self.z * self.z).sqrt();
        if l < 1.0e-6 {
            Self { x: 0.0, y: 1.0, z: 0.0 }
        } else {
            Self { x: self.x / l, y: self.y / l, z: self.z / l }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn height_is_deterministic_and_bounded() {
        let t = Terrain::new(42);
        let a = t.height(1000.0, 1500.0);
        let b = t.height(1000.0, 1500.0);
        assert_eq!(a, b);
        assert!(a.is_finite() && a >= 0.0 && a < 420.0);
    }

    #[test]
    fn seeds_differ() {
        let a = Terrain::new(1);
        let b = Terrain::new(2);
        assert!((a.height(1234.0, 987.0) - b.height(1234.0, 987.0)).abs() > 0.001);
    }

    #[test]
    fn river2_carve_dips_below_water() {
        let seed = 7;
        // The north–south river must stay submerged along its whole length.
        for i in 0..20 {
            let z = 120.0 + i as f32 * 195.0;
            let x = river2_center_x(seed, z);
            let h = raw_height(seed, x, z);
            assert!(h < RIVER_WATER_Y, "river2 bed at z={z} must sit below water level, got {h}");
        }
    }

    #[test]
    fn stream_mouths_are_wet() {
        // Tributaries must join the main river underwater.
        let seed = 7;
        let mouth1 = river_center_z(seed, WORLD_SIZE * 0.16);
        for i in 1..=5 {
            let z = mouth1 * (0.72 + 0.05 * i as f32);
            let x = stream1_center_x(seed, z);
            assert!(raw_height(seed, x, z) < RIVER_WATER_Y, "stream1 bed at z={z} must be submerged");
        }
        let mouth2 = river_center_z(seed, WORLD_SIZE * 0.86);
        for i in 1..=5 {
            let z = WORLD_SIZE - (WORLD_SIZE - mouth2) * (0.72 + 0.05 * i as f32);
            let x = stream2_center_x(seed, z);
            assert!(raw_height(seed, x, z) < RIVER_WATER_Y, "stream2 bed at z={z} must be submerged");
        }
    }

    #[test]
    fn river_carve_dips_below_water() {
        let seed = 7;
        // Sample several x positions along the river; bed must be below water level.
        for i in 0..20 {
            let x = 200.0 + i as f32 * 180.0;
            let z = river_center_z(seed, x);
            let h = raw_height(seed, x, z);
            assert!(h < RIVER_WATER_Y, "river bed at x={x} must sit below water level, got {h}");
        }
    }

    #[test]
    fn normals_point_upward() {
        // Terrain never overhangs, so the surface normal must always have +Y.
        let t = Terrain::new(99);
        for i in 0..50 {
            let n = t.normal(i as f32 * 83.7 + 11.0, i as f32 * 149.3 + 7.0);
            assert!(n.y > 0.5, "normal must point upward, got {:?}", n);
        }
    }

    #[test]
    fn jungle_density_in_unit_range() {
        let t = Terrain::new(5);
        for i in 0..64 {
            let d = t.jungle_density(i as f32 * 61.7, i as f32 * 133.1);
            assert!((0.0..=1.0).contains(&d));
        }
    }
}
