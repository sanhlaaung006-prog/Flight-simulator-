use rapier3d::prelude::*;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum VehicleMode {
    Aircraft,
    Drone,
}

pub struct FlightPhysics {
    pub pipeline: PhysicsPipeline,
    pub gravity: Vector<f32>,
    pub integration_parameters: IntegrationParameters,
    pub island_manager: IslandManager,
    pub broad_phase: DefaultBroadPhase,
    pub narrow_phase: NarrowPhase,
    pub rigid_body_set: RigidBodySet,
    pub collider_set: ColliderSet,
    pub impulse_joint_set: ImpulseJointSet,
    pub multibody_joint_set: MultibodyJointSet,
    pub ccd_solver: CCDSolver,
    pub vehicle_handle: RigidBodyHandle,
    pub mode: VehicleMode,
}

impl FlightPhysics {
    pub fn new() -> Self {
        let mut rigid_body_set = RigidBodySet::new();
        let mut collider_set = ColliderSet::new();

        // Ground / Runway collider
        let ground = ColliderBuilder::cuboid(4000.0, 1.0, 4000.0)
            .translation(vector![0.0, -1.0, 0.0])
            .friction(0.6)
            .build();
        collider_set.insert(ground);

        // Vehicle rigid body
        let rb = RigidBodyBuilder::dynamic()
            .translation(vector![0.0, 2.0, 0.0])
            .linear_damping(0.15)
            .angular_damping(1.8)
            .build();
        let vehicle_handle = rigid_body_set.insert(rb);
        let collider = ColliderBuilder::cuboid(1.2, 0.5, 1.8)
            .mass(12.0)
            .friction(0.4)
            .build();
        collider_set.insert_with_parent(collider, vehicle_handle, &mut rigid_body_set);

        Self {
            pipeline: PhysicsPipeline::new(),
            gravity: vector![0.0, -9.81, 0.0],
            integration_parameters: IntegrationParameters::default(),
            island_manager: IslandManager::new(),
            broad_phase: DefaultBroadPhase::new(),
            narrow_phase: NarrowPhase::new(),
            rigid_body_set,
            collider_set,
            impulse_joint_set: ImpulseJointSet::new(),
            multibody_joint_set: MultibodyJointSet::new(),
            ccd_solver: CCDSolver::new(),
            vehicle_handle,
            mode: VehicleMode::Aircraft,
        }
    }

    pub fn step(&mut self, throttle: f32, pitch: f32, roll: f32, yaw: f32) {
        let dt = self.integration_parameters.dt;
        if let Some(body) = self.rigid_body_set.get_mut(self.vehicle_handle) {
            let rot = *body.rotation();
            let vel = *body.linvel();

            match self.mode {
                VehicleMode::Aircraft => {
                    let forward = rot * vector![0.0, 0.0, -1.0];
                    let forward_speed = vel.dot(&forward);
                    body.apply_impulse(forward * (throttle * 260.0 * dt), true);

                    if forward_speed > 2.0 {
                        let up = rot * vector![0.0, 1.0, 0.0];
                        let lift = (forward_speed * 6.5).min(220.0);
                        body.apply_impulse(up * (lift * dt), true);
                    }

                    let auth = (forward_speed / 15.0).clamp(0.25, 1.0);
                    let torque = rot * vector![pitch * 18.0 * auth, yaw * 10.0 * auth, -roll * 22.0 * auth];
                    body.apply_torque_impulse(torque * dt, true);
                }
                VehicleMode::Drone => {
                    let up = rot * vector![0.0, 1.0, 0.0];
                    body.apply_impulse(up * (throttle * 220.0 * dt), true);
                    let torque = rot * vector![pitch * 16.0, yaw * 14.0, -roll * 16.0];
                    body.apply_torque_impulse(torque * dt, true);
                }
            }
        }

        self.pipeline.step(
            &self.gravity,
            &self.integration_parameters,
            &mut self.island_manager,
            &mut self.broad_phase,
            &mut self.narrow_phase,
            &mut self.rigid_body_set,
            &mut self.collider_set,
            &mut self.impulse_joint_set,
            &mut self.multibody_joint_set,
            &mut self.ccd_solver,
            None,
            &(),
            &(),
        );
    }
}
