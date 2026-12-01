//! Character physics — true gravity, jump arc, slope/stair handling, building
//! collision push-out, water drag. No external dependencies.
//!
//! Model: a vertical capsule (radius, body height) driven by a small fixed
//! timestep. All tuning constants come from measured human motion:
//! g = 9.81 m/s^2, sprint 5.4 m/s, jump v0 for a ~0.6 m apex, street stairs 0.17 m.

use crate::math::Vec3;
use crate::settlements::Aabb;
use crate::terrain::Terrain;

pub const GRAVITY: f32 = 9.81;
/// v0 for a 0.6 m apex: sqrt(2*g*h)
pub const JUMP_VELOCITY: f32 = 3.43;
pub const WALK_SPEED: f32 = 2.6;
pub const SPRINT_SPEED: f32 = 5.4;
pub const CROUCH_SPEED: f32 = 1.5;
pub const WALK_ACCEL: f32 = 34.0;
pub const GROUND_FRICTION: f32 = 11.5;
pub const AIR_CONTROL: f32 = 1.6;
pub const TERMINAL_FALL: f32 = 53.0;
pub const STAND_EYE: f32 = 1.62;
pub const CROUCH_EYE: f32 = 1.08;
pub const STAND_HEIGHT: f32 = 1.8;
pub const CROUCH_HEIGHT: f32 = 1.22;
/// Maximum stair height the controller can step onto from the ground.
pub const STEP_HEIGHT: f32 = 0.3;
pub const MOUSE_SENSITIVITY: f32 = 0.0022;

#[derive(Clone, Copy, Debug, Default)]
pub struct MoveInput {
    pub forward: bool,
    pub back: bool,
    pub left: bool,
    pub right: bool,
    pub sprint: bool,
    pub jump: bool,
    pub crouch: bool,
    /// Mouse/right-stick deltas this frame (pixels or stick units).
    pub look_dx: f32,
    pub look_dy: f32,
}

#[derive(Clone, Copy, Debug)]
pub struct CharacterBody {
    /// World position of the capsule's bottom (feet), Y-up metres.
    pub pos: Vec3,
    pub vel: Vec3,
    pub yaw: f32,
    pub pitch: f32,
    pub on_ground: bool,
    pub stamina: f32,
    pub bob_phase: f32,
    bob_distance: f32,
    pub footsteps: u64,
    pub crouching: bool,
}

impl Default for CharacterBody {
    fn default() -> Self {
        Self::new(Vec3::ZERO, 0.0)
    }
}

impl CharacterBody {
    pub fn new(feet: Vec3, yaw: f32) -> Self {
        CharacterBody {
            pos: feet,
            vel: Vec3::ZERO,
            yaw,
            pitch: 0.0,
            on_ground: true,
            stamina: 1.0,
            bob_phase: 0.0,
            bob_distance: 0.0,
            footsteps: 0,
            crouching: false,
        }
    }

    pub fn radius(&self) -> f32 { if self.crouching { 0.34 } else { 0.38 } }
    pub fn body_height(&self) -> f32 { if self.crouching { CROUCH_HEIGHT } else { STAND_HEIGHT } }
    pub fn eye_height(&self) -> f32 { if self.crouching { CROUCH_EYE } else { STAND_EYE } }
    pub fn max_speed(&self) -> f32 {
        if self.crouching { CROUCH_SPEED } else if self.sprinting_possible() { SPRINT_SPEED } else { WALK_SPEED }
    }
    fn sprinting_possible(&self) -> bool { self.stamina > 0.02 }

    /// Horizontal forward vector from yaw.
    pub fn forward_horizontal(&self) -> Vec3 {
        Vec3::new(self.yaw.sin(), 0.0, self.yaw.cos())
    }

    /// Full view direction including pitch (for the camera).
    pub fn view_forward(&self) -> Vec3 {
        let cp = self.pitch.cos();
        Vec3::new(self.yaw.sin() * cp, self.pitch.sin(), self.yaw.cos() * cp).normalize()
    }

    fn bob_offset(&self) -> f32 {
        self.bob_phase.sin() * 0.045 * self.speed_factor()
    }

    fn speed_factor(&self) -> f32 {
        let h = self.vel.horizontal_len();
        (h / SPRINT_SPEED).min(1.0)
    }

    /// Camera eye position — never drops into the ground, includes head bob.
    pub fn eye_position(&self, terrain: &Terrain) -> Vec3 {
        let min_eye = terrain.height(self.pos.x, self.pos.z) + 0.42;
        let eye = self.pos.y + self.eye_height() - self.bob_offset();
        Vec3::new(self.pos.x, eye.max(min_eye), self.pos.z)
    }

    fn wish_direction(&self, input: &MoveInput) -> Vec3 {
        let fwd = self.forward_horizontal();
        let right = Vec3::new(fwd.z, 0.0, -fwd.x); // 90 deg clockwise from fwd on the ground plane
        let mut wish = Vec3::ZERO;
        if input.forward { wish = wish + fwd; }
        if input.back { wish = wish - fwd; }
        if input.right { wish = wish + right; }
        if input.left { wish = wish - right; }
        wish.normalize()
    }

    pub fn step(
        &mut self,
        terrain: &Terrain,
        colliders: &[Aabb],
        bridges: &[crate::settlements::Bridge],
        input: &MoveInput,
        dt: f32,
    ) {
        // --- Look (applied even mid-air, like any real FPS).
        self.yaw -= input.look_dx * MOUSE_SENSITIVITY;
        self.pitch = (self.pitch - input.look_dy * MOUSE_SENSITIVITY).clamp(-1.53, 1.53);
        self.crouching = input.crouch;

        let wish = self.wish_direction(input);
        let wish_len = wish.len();
        let sprint_active = input.sprint && wish_len > 0.01 && !self.crouching && self.stamina > 0.02;
        let max_speed = if self.crouching {
            CROUCH_SPEED
        } else if sprint_active {
            SPRINT_SPEED
        } else {
            WALK_SPEED
        };

        // --- Stamina bookkeeping.
        if sprint_active {
            self.stamina = (self.stamina - dt / 5.0).max(0.0); // 5 s of sprint from full
        } else if wish_len > 0.01 {
            self.stamina = (self.stamina + dt / 12.0).min(1.0);
        } else {
            self.stamina = (self.stamina + dt / 7.0).min(1.0);
        }

        // --- Horizontal acceleration / friction.
        let target = wish * max_speed;
        if self.on_ground {
            // Exponential approach toward the target velocity, plus hard friction when idle.
            let rate = if wish_len > 0.01 { WALK_ACCEL / max_speed } else { GROUND_FRICTION };
            let k = 1.0 - (-rate * dt).exp();
            self.vel.x += (target.x - self.vel.x) * k;
            self.vel.z += (target.z - self.vel.z) * k;
        } else {
            // Weak air control.
            let k = 1.0 - (-AIR_CONTROL * dt).exp();
            self.vel.x += (target.x - self.vel.x) * k * 0.35;
            self.vel.z += (target.z - self.vel.z) * k * 0.35;
        }

        // --- Jump.
        if input.jump && self.on_ground {
            self.vel.y = JUMP_VELOCITY;
            self.on_ground = false;
        }

        // --- Gravity.
        self.vel.y -= GRAVITY * dt;
        if self.vel.y < -TERMINAL_FALL {
            self.vel.y = -TERMINAL_FALL;
        }

        // --- Water: heavy drag and a hard speed cap.
        let in_water = terrain.in_water(self.pos.x, self.pos.z) && self.pos.y < crate::terrain::RIVER_WATER_Y + 0.35;
        if in_water {
            self.vel.x *= (1.0 - 2.6 * dt).max(0.0);
            self.vel.z *= (1.0 - 2.6 * dt).max(0.0);
            let h = self.vel.horizontal_len();
            if h > 1.4 {
                let s = 1.4 / h;
                self.vel.x *= s;
                self.vel.z *= s;
            }
            self.vel.y *= 1.0 - 1.8 * dt; // buoyancy region: slow sink
        }

        // --- Integrate.
        self.pos.x += self.vel.x * dt;
        self.pos.y += self.vel.y * dt;
        self.pos.z += self.vel.z * dt;

        // --- Horizontal bounds of the world.
        let bound = crate::terrain::WORLD_SIZE - 8.0;
        if self.pos.x < 8.0 { self.pos.x = 8.0; self.vel.x = self.vel.x.max(0.0); }
        if self.pos.z < 8.0 { self.pos.z = 8.0; self.vel.z = self.vel.z.max(0.0); }
        if self.pos.x > bound { self.pos.x = bound; self.vel.x = self.vel.x.min(0.0); }
        if self.pos.z > bound { self.pos.z = bound; self.vel.z = self.vel.z.min(0.0); }

        // --- Terrain constraint (feet can never go below the ground mesh).
        // An arch bridge deck overrides the terrain when it is higher than the
        // ground, but only when the player is already near deck level — wading
        // beneath the span must not teleport them up onto it.
        let mut ground_h = terrain.height(self.pos.x, self.pos.z);
        for br in bridges {
            if let Some(deck) = br.deck_height(self.pos.x, self.pos.z) {
                if deck > ground_h && self.pos.y > deck - 1.2 {
                    ground_h = deck;
                }
            }
        }
        if self.pos.y <= ground_h {
            if self.vel.y < 0.0 {
                self.vel.y = 0.0;
            }
            self.pos.y = ground_h;
            self.on_ground = true;
        } else if self.pos.y - ground_h > 0.02 {
            self.on_ground = false;
        }

        // --- Stair/slope assist: step up small ledges when grounded.
        if self.on_ground {
            let ahead = self.pos + self.forward_horizontal() * (self.radius() + 0.28);
            let ahead_h = terrain.height(ahead.x, ahead.z);
            if ahead_h - self.pos.y > 0.0 && ahead_h - self.pos.y <= STEP_HEIGHT {
                self.pos.y = ahead_h;
            }
        }

        // --- Building collision: circle (XZ) vs rotated-footprint AABB.
        let body_top = self.pos.y + self.body_height();
        for c in colliders {
            let solid_min_y = if c.passes_through_below { c.min.y + 2.0 } else { c.min.y };
            if body_top <= solid_min_y || self.pos.y >= c.max.y {
                continue; // no vertical overlap
            }
            let cx = self.pos.x.clamp(c.min.x, c.max.x);
            let cz = self.pos.z.clamp(c.min.z, c.max.z);
            let dx = self.pos.x - cx;
            let dz = self.pos.z - cz;
            let dist_sq = dx * dx + dz * dz;
            let r = self.radius();
            if dist_sq >= r * r {
                continue;
            }
            let (push_x, push_z, dist) = if dist_sq > 1.0e-8 {
                let d = dist_sq.sqrt();
                (dx / d, dz / d, d)
            } else {
                // Centre inside the box — escape along the shallowest axis.
                let ex = (self.pos.x - c.min.x).min(c.max.x - self.pos.x);
                let ez = (self.pos.z - c.min.z).min(c.max.z - self.pos.z);
                if ex < ez {
                    let s = if self.pos.x - c.min.x < c.max.x - self.pos.x { -1.0 } else { 1.0 };
                    (s, 0.0, 0.0)
                } else {
                    let s = if self.pos.z - c.min.z < c.max.z - self.pos.z { -1.0 } else { 1.0 };
                    (0.0, s, 0.0)
                }
            };
            let penetration = r - dist.min(r);
            self.pos.x += push_x * penetration;
            self.pos.z += push_z * penetration;
            // Remove velocity into the wall.
            let vn = self.vel.x * push_x + self.vel.z * push_z;
            if vn < 0.0 {
                self.vel.x -= push_x * vn;
                self.vel.z -= push_z * vn;
            }
        }

        // --- Head bob & footsteps.
        let h_speed = self.vel.horizontal_len();
        if self.on_ground && h_speed > 0.4 {
            self.bob_phase += h_speed * dt * 1.85;
            self.bob_distance += h_speed * dt;
            let stride = if sprint_active { 1.35 } else { 1.0 };
            if self.bob_distance >= stride {
                self.bob_distance = 0.0;
                self.footsteps += 1;
            }
        } else {
            self.bob_phase *= 1.0 - (2.5 * dt).min(0.9);
            self.bob_distance = 0.0;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settlements::Aabb;
    use crate::math::Vec3;
    use crate::terrain::Terrain;

    fn flat_input() -> MoveInput { MoveInput::default() }

    fn flat_collider(x: f32, y: f32, z: f32, w: f32, h: f32, d: f32) -> Aabb {
        Aabb {
            min: Vec3::new(x - w * 0.5, y, z - d * 0.5),
            max: Vec3::new(x + w * 0.5, y + h, z + d * 0.5),
            passes_through_below: false,
        }
    }

    /// Find a dry, flat spot deterministically (river and steep hills excluded).
    fn dry_spot(t: &Terrain) -> (f32, f32) {
        for i in 0..512 {
            let x = (i as f32 * 197.3 + 137.0) % (crate::terrain::WORLD_SIZE - 120.0) + 60.0;
            let z = (i as f32 * 313.7 + 271.0) % (crate::terrain::WORLD_SIZE - 120.0) + 60.0;
            if crate::terrain::water_half_distance(t.seed, x, z) > 40.0 && t.slope(x, z) < 0.5 {
                return (x, z);
            }
        }
        panic!("no dry flat spot found")
    }

    #[test]
    fn gravity_lands_body_on_ground() {
        let t = Terrain::new(11);
        let ground = t.height(1000.0, 1000.0);
        let mut b = CharacterBody::new(Vec3::new(1000.0, ground + 10.0, 1000.0), 0.0);
        let mut input = flat_input();
        input.jump = false;
        for _ in 0..600 {
            b.step(&t, &[], &[], &input, 1.0 / 120.0);
        }
        assert!((b.pos.y - ground).abs() < 0.01, "body must rest on the ground mesh");
        assert!(b.on_ground);
        assert!(b.vel.y.abs() < 1.0e-4);
    }

    #[test]
    fn jump_reaches_roughly_apex() {
        let t = Terrain::new(11);
        let ground = t.height(1000.0, 1000.0);
        let mut b = CharacterBody::new(Vec3::new(1000.0, ground, 1000.0), 0.0);
        let mut input = flat_input();
        input.jump = true;
        b.step(&t, &[], &[], &input, 1.0 / 120.0);
        input.jump = false;
        let mut apex = b.pos.y;
        for _ in 0..400 {
            b.step(&t, &[], &[], &input, 1.0 / 120.0);
            apex = apex.max(b.pos.y);
        }
        let rise = apex - ground;
        assert!(rise > 0.45 && rise < 0.75, "jump apex should be ~0.6 m, got {rise}");
        assert!(b.on_ground, "must land after the arc");
    }

    #[test]
    fn walking_converges_to_walk_speed() {
        let t = Terrain::new(11);
        let (x, z) = dry_spot(&t);
        let ground = t.height(x, z);
        let mut b = CharacterBody::new(Vec3::new(x, ground, z), 0.0);
        let mut input = flat_input();
        input.forward = true;
        for _ in 0..1200 {
            b.step(&t, &[], &[], &input, 1.0 / 120.0);
        }
        let h = b.vel.horizontal_len();
        assert!((h - WALK_SPEED).abs() < 0.15, "walk speed should converge to {WALK_SPEED}, got {h}");
    }

    #[test]
    fn building_pushes_body_out_horizontally() {
        let t = Terrain::new(11);
        let (x, z) = dry_spot(&t);
        let ground = t.height(x, z);
        let wall = flat_collider(x + 0.9, ground, z, 2.0, 6.0, 8.0);
        // yaw = PI/2 -> forward is +X, straight into the wall.
        let mut b = CharacterBody::new(Vec3::new(x, ground, z), std::f32::consts::FRAC_PI_2);
        let mut input = flat_input();
        input.forward = true;
        input.sprint = true; // try to run straight through the wall
        for _ in 0..400 {
            b.step(&t, &[wall], &[], &input, 1.0 / 120.0);
        }
        let dx = (b.pos.x - x).abs();
        assert!(dx < 1.2, "body must not penetrate the wall, |dx| = {dx}");
    }

    #[test]
    fn stamina_drains_when_sprinting_and_refills_idle() {
        let t = Terrain::new(11);
        let ground = t.height(1200.0, 1200.0);
        let mut b = CharacterBody::new(Vec3::new(1200.0, ground, 1200.0), 0.0);
        let mut input = flat_input();
        input.forward = true;
        input.sprint = true;
        for _ in 0..180 {
            b.step(&t, &[], &[], &input, 1.0 / 60.0);
        }
        let drained = b.stamina;
        assert!(drained < 0.85, "sprint must drain stamina, got {drained}");
        let mut idle = flat_input();
        idle.sprint = false;
        for _ in 0..600 {
            b.step(&t, &[], &idle, 1.0 / 60.0);
        }
        assert!(b.stamina > drained, "stamina must refill while idle");
    }

    #[test]
    fn pitch_is_clamped() {
        let t = Terrain::new(11);
        let ground = t.height(1400.0, 1400.0);
        let mut b = CharacterBody::new(Vec3::new(1400.0, ground, 1400.0), 0.0);
        let mut input = flat_input();
        input.look_dy = -100000.0;
        b.step(&t, &[], &[], &input, 1.0 / 60.0);
        assert!(b.pitch <= 1.53 && b.pitch >= -1.53);
    }

    #[test]
    fn footsteps_accumulate_while_walking() {
        let t = Terrain::new(11);
        let ground = t.height(1800.0, 1800.0);
        let mut b = CharacterBody::new(Vec3::new(1800.0, ground, 1800.0), 0.0);
        let mut input = flat_input();
        input.forward = true;
        for _ in 0..600 {
            b.step(&t, &[], &[], &input, 1.0 / 60.0);
        }
        assert!(b.footsteps >= 3, "ten seconds of walking must produce footsteps, got {}", b.footsteps);
    }
}
