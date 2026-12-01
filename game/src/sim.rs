//! Fixed-step simulation shared by the desktop runner and the Android bridge.

use crate::math::Vec3;
use crate::physics::{CharacterBody, MoveInput};
use crate::world::World;

pub struct Game {
    pub world: World,
    pub player: CharacterBody,
    pub time: f32,
}

const SUBSTEP: f32 = 1.0 / 120.0;

impl Game {
    pub fn new(seed: u64) -> Self {
        let world = World::new(seed);
        let (feet, yaw) = world.spawn();
        let player = CharacterBody::new(feet, yaw);
        Game { world, player, time: 0.0 }
    }

    /// Advance the simulation, internally substeps at 1/120 s for stability.
    pub fn step(&mut self, input: &MoveInput, dt: f32) {
        let mut remaining = dt.min(0.25); // avoid huge catch-up explosions
        while remaining > 1.0e-6 {
            let h = remaining.min(SUBSTEP);
            self.player
                .step(&self.world.terrain, self.world.colliders(), &self.world.layout.bridges, input, h);
            self.time += h;
            remaining -= h;
        }
    }

    pub fn eye(&self) -> Vec3 {
        self.player.eye_position(&self.world.terrain)
    }

    /// Name of the settlement the player is standing in, if any.
    pub fn location_label(&self) -> Option<&'static str> {
        let p = &self.player.pos;
        for s in &self.world.layout.settlements {
            let d = ((s.center.x - p.x).powi(2) + (s.center.z - p.z).powi(2)).sqrt();
            if d <= s.radius {
                return Some(s.name);
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::physics::MoveInput;

    #[test]
    fn spawn_then_walk_forward_moves_player() {
        let mut game = Game::new(321);
        let start = game.player.pos;
        let mut input = MoveInput::default();
        input.forward = true;
        for _ in 0..600 {
            game.step(&input, 1.0 / 60.0);
        }
        let moved = ((game.player.pos.x - start.x).powi(2) + (game.player.pos.z - start.z).powi(2)).sqrt();
        assert!(moved > 5.0, "player must advance into the world, moved {moved} m");
        assert!(game.time > 9.0);
    }
}
