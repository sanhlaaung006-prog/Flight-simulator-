//! World: terrain + layout + trees, one deterministic unit from a single seed.

use crate::math::Vec3;
use crate::settlements::{build_layout, Aabb, Settlement, SettlementKind, SettlementLayout};
use crate::terrain::Terrain;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TreeKind {
    /// Tall, high-canopy jungle tree (round, dense).
    Canopy,
    /// Broad low canopy — the classic roadside/clump tree.
    Broad,
    /// Bamboo cluster: thin culms around a common base.
    Bamboo,
    /// Teak — Myanmar's signature tall, straight hardwood with a compact crown.
    Teak,
    /// Toddy/palmyra palm — lone plains and roadside palm.
    Toddy,
    /// Low scrub — green bush, or magenta bougainvillea when `tint > 0.75`.
    Shrub,
}

#[derive(Clone, Copy, Debug)]
pub struct Tree {
    pub pos: Vec3,
    pub height: f32,
    pub canopy_radius: f32,
    pub trunk_radius: f32,
    /// Slight hue variation, 0..1 — used by the renderer for subtle color jitter.
    pub tint: f32,
    /// Shape archetype for the renderer.
    pub kind: TreeKind,
}

pub struct World {
    pub seed: u64,
    pub terrain: Terrain,
    pub layout: SettlementLayout,
    pub trees: Vec<Tree>,
}

impl World {
    pub fn new(seed: u64) -> Self {
        let terrain = Terrain::new(seed);
        let layout = build_layout(seed, &terrain);
        let trees = scatter_trees(seed, &terrain, &layout);
        World { seed, terrain, layout, trees }
    }

    pub fn height(&self, x: f32, z: f32) -> f32 { self.terrain.height(x, z) }
    pub fn in_water(&self, x: f32, z: f32) -> bool { self.terrain.in_water(x, z) }
    pub fn is_paddy(&self, x: f32, z: f32) -> bool { self.terrain.is_paddy(x, z) }
    pub fn jungle_density(&self, x: f32, z: f32) -> f32 { self.terrain.jungle_density(x, z) }
    pub fn colliders(&self) -> &[Aabb] { &self.layout.colliders }

    /// Spawn next to the smaller town, facing along the main road — on dry land.
    pub fn spawn(&self) -> (Vec3, f32) {
        let town = &self.layout.settlements[0];
        let other = &self.layout.settlements[1];
        let base_x = town.center.x - 150.0;
        let base_z = town.center.z + 60.0;
        // River 2 may run near the default spot on some seeds: spiral outwards until dry.
        let mut chosen = (base_x, base_z);
        'search: for r in [0.0f32, 45.0, 90.0, 150.0, 230.0] {
            for k in 0..8 {
                let ang = k as f32 * std::f32::consts::TAU / 8.0;
                let x = base_x + ang.cos() * r;
                let z = base_z + ang.sin() * r;
                let clear = crate::terrain::water_half_distance(self.seed, x, z) > 34.0
                    && self.terrain.height(x, z) > crate::terrain::RIVER_WATER_Y + 0.4
                    && self.terrain.slope(x, z) < 0.6;
                if clear {
                    chosen = (x, z);
                    break 'search;
                }
            }
        }
        let (x, z) = chosen;
        let ground = self.terrain.height(x, z);
        let dx = other.center.x - x;
        let dz = other.center.z - z;
        // yaw such that forward = (sin yaw, 0, cos yaw) points toward the other town.
        let yaw = dx.atan2(dz);
        (Vec3::new(x, ground, z), yaw)
    }

    pub fn nearest_settlement(&self, x: f32, z: f32) -> Option<&Settlement> {
        self.layout
            .settlements
            .iter()
            .map(|s| {
                let d = (s.center.x - x).powi(2) + (s.center.z - z).powi(2);
                (d, s)
            })
            .min_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal))
            .map(|(_, s)| s)
    }

    pub fn settlement_count(&self) -> (usize, usize) {
        let towns = self.layout.settlements.iter().filter(|s| s.kind == SettlementKind::Town).count();
        (towns, self.layout.settlements.len() - towns)
    }
}

fn scatter_trees(seed: u64, terrain: &Terrain, layout: &SettlementLayout) -> Vec<Tree> {
    let mut rng = crate::settlements::Rng(seed ^ 0x7EE5_0000_1234_ABCD);
    let mut trees = Vec::with_capacity(1600);
    let step = 26.0f32;
    let mut x = 40.0f32;
    while x < crate::terrain::WORLD_SIZE - 40.0 {
        let mut z = 40.0f32;
        while z < crate::terrain::WORLD_SIZE - 40.0 {
            let jx = x + rng.range(-11.0, 11.0);
            let jz = z + rng.range(-11.0, 11.0);
            let density = terrain.jungle_density(jx, jz);
            let clear_of_settlements = layout
                .settlements
                .iter()
                .all(|s| ((s.center.x - jx).powi(2) + (s.center.z - jz).powi(2)).sqrt() > s.radius + 22.0);
            let clear_of_roads = layout.roads.iter().all(|r| r.distance(jx, jz) > 4.2);
            let in_river = crate::terrain::water_half_distance(seed, jx, jz) < 26.0;
            let h = terrain.height(jx, jz);
            // treeline — no trees on the high rock and snow
            if density > 0.56 && clear_of_settlements && clear_of_roads && !in_river && h < 42.0 {
                let roll = rng.unit();
                let river_d = crate::terrain::water_half_distance(seed, jx, jz);
                // Bamboo clings to the river corridor; teak stands tall on the
                // deep jungle floor; broadleaf dominates the fringes.
                let kind = if river_d < 55.0 && roll < 0.45 {
                    TreeKind::Bamboo
                } else if roll < 0.30 {
                    TreeKind::Teak
                } else if roll < 0.55 {
                    TreeKind::Broad
                } else {
                    TreeKind::Canopy
                };
                let (height, radius, trunk) = match kind {
                    TreeKind::Canopy => (rng.range(7.5, 13.0), rng.range(2.2, 4.3), rng.range(0.24, 0.46)),
                    TreeKind::Broad => (rng.range(5.0, 8.5), rng.range(3.0, 5.2), rng.range(0.30, 0.55)),
                    TreeKind::Bamboo => (rng.range(8.0, 12.5), rng.range(1.1, 1.9), rng.range(0.09, 0.16)),
                    TreeKind::Teak => (rng.range(15.0, 22.0), rng.range(1.6, 2.6), rng.range(0.26, 0.38)),
                    TreeKind::Toddy => (rng.range(9.0, 15.0), rng.range(2.0, 3.1), rng.range(0.20, 0.30)),
                    TreeKind::Shrub => (rng.range(1.1, 2.1), rng.range(0.9, 1.7), 0.0),
                };
                trees.push(Tree {
                    pos: Vec3::new(jx, h, jz),
                    height,
                    canopy_radius: radius,
                    trunk_radius: trunk,
                    tint: rng.unit(),
                    kind,
                });
            } else if clear_of_settlements && clear_of_roads && !in_river && h < 30.0 && rng.unit() < 0.055 {
                // open plain: lone toddy palms (the Myanmar roadside silhouette)
                trees.push(Tree {
                    pos: Vec3::new(jx, h, jz),
                    height: rng.range(9.0, 15.0),
                    canopy_radius: rng.range(2.0, 3.1),
                    trunk_radius: rng.range(0.20, 0.30),
                    tint: rng.unit(),
                    kind: TreeKind::Toddy,
                });
            }
            // undergrowth scrub everywhere below the treeline (some magenta bougainvillea)
            if clear_of_settlements && clear_of_roads && !in_river && h < 40.0 && rng.unit() < 0.09 {
                trees.push(Tree {
                    pos: Vec3::new(jx + rng.range(-9.0, 9.0), h, jz + rng.range(-9.0, 9.0)),
                    height: rng.range(1.1, 2.1),
                    canopy_radius: rng.range(0.9, 1.7),
                    trunk_radius: 0.0,
                    tint: rng.unit(),
                    kind: TreeKind::Shrub,
                });
            }
            z += step;
        }
        x += step;
    }
    trees
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn world_builds_deterministically() {
        let a = World::new(777);
        let b = World::new(777);
        assert_eq!(a.trees.len(), b.trees.len());
        assert_eq!(a.layout.settlements.len(), b.layout.settlements.len());
    }

    #[test]
    fn spawn_is_on_dry_land_with_finite_yaw() {
        let w = World::new(777);
        let (pos, yaw) = w.spawn();
        assert!(!w.in_water(pos.x, pos.z));
        assert!(yaw.is_finite());
        assert!((pos.y - w.height(pos.x, pos.z)).abs() < 0.01);
    }

    #[test]
    fn trees_avoid_settlements_and_roads() {
        let w = World::new(777);
        for tree in &w.trees {
            for s in &w.layout.settlements {
                let d = ((s.center.x - tree.pos.x).powi(2) + (s.center.z - tree.pos.z).powi(2)).sqrt();
                assert!(d >= s.radius + 21.9, "tree inside a settlement");
            }
            for r in &w.layout.roads {
                assert!(r.distance(tree.pos.x, tree.pos.z) > 4.19, "tree on a road");
            }
        }
    }
}
