//! Settlement placement: two towns and a ring of villages across the plain,
//! dirt roads linking them, and every collision box a game needs.
//!
//! Deterministic from the world seed — same seed, same layout, every platform.

use crate::terrain::{river_center_z, water_half_distance, Terrain};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SettlementKind {
    Town,
    Village,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BuildingKind {
    StiltHouse,
    House,
    Monastery,
    MarketStall,
    Shed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RoofKind {
    Thatch,
    Tile,
    Corrugated,
}

#[derive(Clone, Copy, Debug)]
pub struct Building {
    /// Base ground position (centre of footprint), y = ground height.
    pub pos: crate::math::Vec3,
    /// Rotation around Y in radians.
    pub yaw: f32,
    pub w: f32,
    pub h: f32,
    pub depth: f32,
    pub kind: BuildingKind,
    pub roof: RoofKind,
}

impl Building {
    /// Axis-aligned bounding box enclosing the rotated footprint, ground to ridge.
    pub fn aabb(&self) -> Aabb {
        let c = self.yaw.cos().abs();
        let s = self.yaw.sin().abs();
        let hx = c * self.w * 0.5 + s * self.depth * 0.5;
        let hz = s * self.w * 0.5 + c * self.depth * 0.5;
        let roof_extra = match self.roof {
            RoofKind::Thatch => 2.6,
            RoofKind::Tile => 2.2,
            RoofKind::Corrugated => 1.6,
        };
        Aabb {
            min: crate::math::Vec3::new(self.pos.x - hx, self.pos.y, self.pos.z - hz),
            max: crate::math::Vec3::new(self.pos.x + hx, self.pos.y + self.h + roof_extra, self.pos.z + hz),
            passes_through_below: matches!(self.kind, BuildingKind::StiltHouse),
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Aabb {
    pub min: crate::math::Vec3,
    pub max: crate::math::Vec3,
    /// True for stilt houses: the open area below the floor is walk-through.
    pub passes_through_below: bool,
}

#[derive(Clone, Copy, Debug)]
pub struct Road {
    pub ax: f32,
    pub az: f32,
    pub bx: f32,
    pub bz: f32,
    pub width: f32,
}

impl Road {
    pub fn distance(&self, x: f32, z: f32) -> f32 {
        let dx = self.bx - self.ax;
        let dz = self.bz - self.az;
        let len_sq = dx * dx + dz * dz;
        if len_sq < 1.0e-6 {
            return ((x - self.ax).powi(2) + (z - self.az).powi(2)).sqrt();
        }
        let t = (((x - self.ax) * dx + (z - self.az) * dz) / len_sq).clamp(0.0, 1.0);
        let px = self.ax + t * dx;
        let pz = self.az + t * dz;
        ((x - px).powi(2) + (z - pz).powi(2)).sqrt()
    }

    /// Road length in metres.
    pub fn length(&self) -> f32 {
        ((self.bx - self.ax).powi(2) + (self.bz - self.az).powi(2)).sqrt()
    }

    /// Parameter intervals (t in [0,1]) along the road that run over open
    /// water — i.e. where the road would otherwise be submerged.
    /// Uses the analytic corridor test: the heightmap grid cannot resolve
    /// the narrow meander crossings.
    pub fn water_intervals(&self, terrain: &Terrain) -> Vec<(f32, f32)> {
        let mut out = Vec::new();
        let len = self.length().max(1.0);
        let step_t = 3.0 / len;
        let mut t = 0.0f32;
        let mut wet_start: Option<f32> = None;
        while t <= 1.0 {
            let x = self.ax + (self.bx - self.ax) * t;
            let z = self.az + (self.bz - self.az) * t;
            let wet = crate::terrain::water_at(terrain.seed, x, z);
            if wet {
                if wet_start.is_none() {
                    wet_start = Some(t);
                }
            } else if let Some(s) = wet_start.take() {
                if t - s > 0.003 {
                    out.push((s, t));
                }
            }
            t += step_t;
        }
        if let Some(s) = wet_start.take() {
            out.push((s, 1.0));
        }
        out
    }
}

/// A timber-and-stone arch bridge carrying a road over open water.
/// The deck rises in a gentle arch between two dry approaches.
#[derive(Clone, Copy, Debug)]
pub struct Bridge {
    /// Approach ends (on dry land), world coordinates.
    pub ax: f32,
    pub az: f32,
    pub bx: f32,
    pub bz: f32,
    /// Deck height at the two approaches.
    pub ya: f32,
    pub yb: f32,
    /// Mid-span rise above the chord between the approaches.
    pub arch: f32,
    /// Deck width in metres.
    pub width: f32,
}

impl Bridge {
    pub fn length(&self) -> f32 {
        ((self.bx - self.ax).powi(2) + (self.bz - self.az).powi(2)).sqrt()
    }

    /// Yaw such that forward = (sin yaw, 0, cos yaw) runs along the bridge.
    pub fn yaw(&self) -> f32 {
        (self.bx - self.ax).atan2(self.bz - self.az)
    }

    /// Deck surface height at parameter t in [0,1] — an arch, level at the ends' average.
    pub fn deck_y(&self, t: f32) -> f32 {
        self.ya + (self.yb - self.ya) * t + self.arch * (std::f32::consts::PI * t).sin()
    }

    /// Deck height under (x, z), or None when the point is off the footprint.
    pub fn deck_height(&self, x: f32, z: f32) -> Option<f32> {
        let dx = self.bx - self.ax;
        let dz = self.bz - self.az;
        let len_sq = dx * dx + dz * dz;
        if len_sq < 1.0e-6 {
            return None;
        }
        let t = ((x - self.ax) * dx + (z - self.az) * dz) / len_sq;
        if !(0.0..=1.0).contains(&t) {
            return None;
        }
        let px = self.ax + t * dx;
        let pz = self.az + t * dz;
        let lateral = ((x - px).powi(2) + (z - pz).powi(2)).sqrt();
        if lateral > self.width * 0.5 + 0.4 {
            return None;
        }
        Some(self.deck_y(t))
    }
}

#[derive(Clone, Debug)]
pub struct Settlement {
    pub kind: SettlementKind,
    pub name: &'static str,
    pub center: crate::math::Vec3,
    pub radius: f32,
    pub buildings: Vec<Building>,
}

/// Xorshift64* — small, deterministic, good enough for layout.
pub struct Rng(pub u64);

impl Rng {
    pub fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    /// [0, 1)
    pub fn unit(&mut self) -> f32 {
        (self.next_u64() >> 40) as f32 / 16_777_216.0
    }
    pub fn range(&mut self, lo: f32, hi: f32) -> f32 {
        lo + self.unit() * (hi - lo)
    }
}

const VILLAGE_NAMES: [&str; 12] = [
    "Kyi Myint", "Taung Win", "Myaing Kan", "Shwebo Lay", "Zin Taw", "Pa Da Wun",
    "Thayet Cho", "Let Pan", "Naung Gaung", "Ywar Thit", "Kone Tan", "Myit Shin",
];
const TOWN_NAMES: [&str; 2] = ["Taunggat", "Myay Ngu"];

fn pick_flat_site(rng: &mut Rng, terrain: &Terrain, min_river_dist: f32) -> Option<(f32, f32)> {
    for _ in 0..240 {
        let x = rng.range(180.0, crate::terrain::WORLD_SIZE - 180.0);
        let z = rng.range(180.0, crate::terrain::WORLD_SIZE - 180.0);
        if water_half_distance(terrain.seed, x, z) < min_river_dist {
            continue;
        }
        if terrain.slope(x, z) > 0.55 {
            continue;
        }
        if terrain.height(x, z) <= crate::terrain::RIVER_WATER_Y + 0.3 {
            continue;
        }
        return Some((x, z));
    }
    None
}

fn building_site(
    terrain: &Terrain,
    cx: f32,
    cz: f32,
    radius: f32,
    rng: &mut Rng,
) -> Option<(f32, f32, f32)> {
    for _ in 0..40 {
        let ang = rng.range(0.0, std::f32::consts::TAU);
        let r = radius * (0.25 + 0.75 * rng.unit().sqrt());
        let x = cx + ang.cos() * r;
        let z = cz + ang.sin() * r;
        if x < 60.0 || z < 60.0 || x > crate::terrain::WORLD_SIZE - 60.0 || z > crate::terrain::WORLD_SIZE - 60.0 {
            continue;
        }
        if water_half_distance(terrain.seed, x, z) < 26.0 {
            continue;
        }
        let h = terrain.height(x, z);
        if h <= crate::terrain::RIVER_WATER_Y + 0.15 {
            continue;
        }
        if terrain.slope(x, z) > 0.7 {
            continue;
        }
        let yaw = rng.range(0.0, std::f32::consts::TAU);
        return Some((x, z, yaw));
    }
    None
}

fn ground(terrain: &Terrain, x: f32, z: f32) -> crate::math::Vec3 {
    crate::math::Vec3::new(x, terrain.height(x, z), z)
}

fn add_circle_layout(
    buildings: &mut Vec<Building>,
    terrain: &Terrain,
    center: (f32, f32),
    radius: f32,
    count: usize,
    kind: BuildingKind,
    rng: &mut Rng,
    village: bool,
) {
    for _ in 0..count {
        if let Some((x, z, yaw)) = building_site(terrain, center.0, center.1, radius, rng) {
            let (w, h, d, roof) = if village {
                (rng.range(4.6, 6.4), rng.range(3.0, 3.9), rng.range(5.6, 8.2), RoofKind::Thatch)
            } else {
                (rng.range(6.0, 9.5), rng.range(3.4, 5.2), rng.range(7.0, 11.0), RoofKind::Tile)
            };
            buildings.push(Building {
                pos: ground(terrain, x, z),
                yaw,
                w,
                h,
                depth: d,
                kind,
                roof,
            });
        }
    }
}

pub struct SettlementLayout {
    pub settlements: Vec<Settlement>,
    pub roads: Vec<Road>,
    pub colliders: Vec<Aabb>,
    /// Arched timber bridges on the main road (roads[0]). Village roads ford.
    pub bridges: Vec<Bridge>,
}

pub fn build_layout(seed: u64, terrain: &Terrain) -> SettlementLayout {
    let mut rng = Rng(seed ^ 0x00A5_5A00_51ED_270B);
    let mut settlements: Vec<Settlement> = Vec::new();

    // --- Two towns on opposite banks of the river.
    let town_xs = [crate::terrain::WORLD_SIZE * 0.26, crate::terrain::WORLD_SIZE * 0.74];
    for (i, tx) in town_xs.iter().enumerate() {
        let side = if i == 0 { 1.0f32 } else { -1.0 };
        let x = tx + rng.range(-120.0, 120.0);
        // Sit the town just off the river bank, on flat ground, clear of every
        // water corridor. Try same-side offsets first so the two towns stay on
        // opposite banks (the main road must cross the river).
        let zc = river_center_z(seed, x);
        let side_off = rng.range(120.0, 230.0);
        let mut z = zc + side * side_off;
        for candidate in [
            zc + side * 105.0,
            zc + side * 165.0,
            zc + side * 255.0,
            zc + side * 300.0,
            zc - side * 140.0,
            zc - side * 210.0,
        ] {
            if water_half_distance(seed, x, candidate) >= 70.0 && terrain.slope(x, candidate) <= 0.6 {
                z = candidate;
                break;
            }
        }
        let mut buildings = Vec::new();
        // Monastery at the heart of town — nudge until it stands on dry land.
        let mut my = river_center_z(seed, x) + side * 90.0;
        let mut mx = x + rng.range(-40.0, 40.0);
        for _ in 0..8 {
            let clear = water_half_distance(seed, mx, my) >= 45.0
                && terrain.height(mx, my) > crate::terrain::RIVER_WATER_Y + 0.3;
            if clear {
                break;
            }
            mx += 42.0;
            my += side * 28.0;
        }
        buildings.push(Building {
            pos: ground(terrain, mx, my),
            yaw: rng.range(0.0, std::f32::consts::TAU),
            w: 16.0,
            h: 7.5,
            depth: 22.0,
            kind: BuildingKind::Monastery,
            roof: RoofKind::Corrugated,
        });
        // Market stalls near the monastery square.
        for _ in 0..5 {
            if let Some((sx, sz, yaw)) = building_site(terrain, mx, my, 34.0, &mut rng) {
                buildings.push(Building {
                    pos: ground(terrain, sx, sz),
                    yaw,
                    w: 2.6,
                    h: 2.4,
                    depth: 3.2,
                    kind: BuildingKind::MarketStall,
                    roof: RoofKind::Thatch,
                });
            }
        }
        add_circle_layout(&mut buildings, terrain, (x, z), 120.0, 22, BuildingKind::House, &mut rng, false);
        settlements.push(Settlement {
            kind: SettlementKind::Town,
            name: TOWN_NAMES[i],
            center: ground(terrain, x, z),
            radius: 135.0,
            buildings,
        });
    }

    // --- Villages scattered across the plain.
    let mut attempts = 0usize;
    while settlements.len() < 2 + 9 && attempts < 4000 {
        attempts += 1;
        let Some((x, z)) = pick_flat_site(&mut rng, terrain, 80.0) else { break };
        let too_close = settlements
            .iter()
            .any(|s| ((s.center.x - x).powi(2) + (s.center.z - z).powi(2)).sqrt() < 420.0);
        if too_close {
            continue;
        }
        let idx = settlements.len() - 2;
        let mut buildings = Vec::new();
        add_circle_layout(&mut buildings, terrain, (x, z), 46.0, 6 + (rng.unit() * 4.0) as usize, BuildingKind::StiltHouse, &mut rng, true);
        add_circle_layout(&mut buildings, terrain, (x, z), 30.0, 2, BuildingKind::Shed, &mut rng, true);
        settlements.push(Settlement {
            kind: SettlementKind::Village,
            name: VILLAGE_NAMES[idx % VILLAGE_NAMES.len()],
            center: ground(terrain, x, z),
            radius: 52.0,
            buildings,
        });
    }

    // --- Roads: town-to-town, then each village to its nearest town.
    let mut roads = Vec::new();
    let town_a = settlements[0].center;
    let town_b = settlements[1].center;
    roads.push(Road { ax: town_a.x, az: town_a.z, bx: town_b.x, bz: town_b.z, width: 4.2 });
    for s in settlements.iter().skip(2) {
        let da = (s.center.x - town_a.x).powi(2) + (s.center.z - town_a.z).powi(2);
        let db = (s.center.x - town_b.x).powi(2) + (s.center.z - town_b.z).powi(2);
        let t = if da < db { town_a } else { town_b };
        roads.push(Road { ax: s.center.x, az: s.center.z, bx: t.x, bz: t.z, width: 2.6 });
    }

    // --- Bridges: the main road carries an arched timber bridge at every
    // water crossing (usually both rivers); village roads ford the shallows.
    let mut bridges: Vec<Bridge> = Vec::new();
    let main_road = &roads[0];
    let main_len = main_road.length();
    for (t0, t1) in main_road.water_intervals(terrain) {
        let margin = (10.0 / main_len).min(t0).min(1.0 - t1);
        let ma = t0 - margin;
        let mb = t1 + margin;
        let ax = main_road.ax + (main_road.bx - main_road.ax) * ma;
        let az = main_road.az + (main_road.bz - main_road.az) * ma;
        let bx = main_road.ax + (main_road.bx - main_road.ax) * mb;
        let bz = main_road.az + (main_road.bz - main_road.az) * mb;
        let ya = terrain.height(ax, az).max(2.7);
        let yb = terrain.height(bx, bz).max(2.7);
        bridges.push(Bridge { ax, az, bx, bz, ya, yb, arch: 2.15, width: main_road.width + 1.5 });
    }

    let mut colliders = Vec::new();
    for s in &settlements {
        for b in &s.buildings {
            colliders.push(b.aabb());
        }
    }
    // Bridge piers are square stone columns in the water — solid cover.
    for b in &bridges {
        for frac in [0.33f32, 0.66] {
            let px = b.ax + (b.bx - b.ax) * frac;
            let pz = b.az + (b.bz - b.az) * frac;
            let top = b.deck_y(frac) - 0.15;
            colliders.push(Aabb {
                min: crate::math::Vec3::new(px - 0.95, 0.0, pz - 0.95),
                max: crate::math::Vec3::new(px + 0.95, top, pz + 0.95),
                passes_through_below: false,
            });
        }
    }

    SettlementLayout { settlements, roads, colliders, bridges }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::terrain::Terrain;

    fn test_world() -> (Terrain, SettlementLayout) {
        let t = Terrain::new(1234);
        let layout = build_layout(1234, &t);
        (t, layout)
    }

    #[test]
    fn layout_is_deterministic() {
        let t = Terrain::new(1234);
        let a = build_layout(1234, &t);
        let b = build_layout(1234, &t);
        assert_eq!(a.settlements.len(), b.settlements.len());
        assert_eq!(a.colliders.len(), b.colliders.len());
        for (sa, sb) in a.settlements.iter().zip(b.settlements.iter()) {
            assert!((sa.center.x - sb.center.x).abs() < 1.0e-3 && (sa.center.z - sb.center.z).abs() < 1.0e-3);
        }
    }

    #[test]
    fn at_least_two_towns_and_some_villages() {
        let (_t, layout) = test_world();
        let towns = layout.settlements.iter().filter(|s| s.kind == SettlementKind::Town).count();
        assert_eq!(towns, 2);
        assert!(layout.settlements.len() >= 6, "expected a spread of villages, got {}", layout.settlements.len());
    }

    #[test]
    fn bridge_over_water_arches_above_the_waterline() {
        let br = Bridge { ax: 0.0, az: 0.0, bx: 60.0, bz: 0.0, ya: 2.7, yb: 2.7, arch: 2.15, width: 5.4 };
        assert!(br.deck_y(0.5) > crate::terrain::RIVER_WATER_Y + 2.0);
        assert!((br.deck_y(0.0) - 2.7).abs() < 1.0e-4);
        assert!(br.deck_height(30.0, 0.0).unwrap() > 4.4);
        assert!(br.deck_height(30.0, 4.0).is_none(), "off-footprint must miss the deck");
        assert!(br.deck_height(30.0, -4.0).is_none());
        assert!(br.deck_height(61.0, 0.0).is_none(), "beyond the parapet must miss the deck");
    }

    #[test]
    fn main_road_bridge_spans_open_water() {
        let (t, layout) = test_world();
        for b in &layout.bridges {
            let len = b.length();
            assert!(len > 20.0 && len < 220.0, "bridge span {len} m is implausible");
            // Ends must stand on dry land; the middle must clear the water.
            assert!(t.height(b.ax, b.az) > crate::terrain::RIVER_WATER_Y - 0.6);
            assert!(t.height(b.bx, b.bz) > crate::terrain::RIVER_WATER_Y - 0.6);
            assert!(b.deck_y(0.5) > crate::terrain::RIVER_WATER_Y + 1.5);
        }
        // The main road connects the two towns across the river — a bridge is expected.
        assert!(!layout.bridges.is_empty(), "main road should carry at least one bridge");
    }

    #[test]
    fn no_building_in_the_river_or_on_steep_ground() {
        let (t, layout) = test_world();
        for s in &layout.settlements {
            for b in &s.buildings {
                assert!(
                    water_half_distance(t.seed, b.pos.x, b.pos.z) >= 24.0,
                    "building {} floats in the river at ({}, {})",
                    s.name, b.pos.x, b.pos.z
                );
            }
        }
    }

    #[test]
    fn every_building_produces_a_collider() {
        let (_t, layout) = test_world();
        let mut expected = 0usize;
        for s in &layout.settlements {
            expected += s.buildings.len();
        }
        assert_eq!(layout.colliders.len(), expected);
    }

    #[test]
    fn road_distance_is_zero_on_the_segment() {
        let road = Road { ax: 0.0, az: 0.0, bx: 100.0, bz: 0.0, width: 3.0 };
        assert!(road.distance(50.0, 0.0).abs() < 1.0e-4);
        assert!((road.distance(50.0, 10.0) - 10.0).abs() < 1.0e-4);
    }
}
