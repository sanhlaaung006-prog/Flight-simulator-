import RAPIER from '@dimforge/rapier3d-compat';

// State buffer layout (Float32Array, 16 floats):
// [0..2]: pos (x, y, z)
// [3..6]: quat (x, y, z, w)
// [7]: airspeed (m/s)
// [8]: altitude (m)
// [9]: verticalSpeed (m/s)
// [10]: throttle (0..1)
// [11]: pitchInput (-1..1)
// [12]: rollInput (-1..1)
// [13]: yawInput (-1..1)
// [14]: mode (0 = aircraft, 1 = drone)
// [15]: resetFlag (1 = reset)

let world = null;
let body = null;
let sharedView = null;
let useShared = false;

const FIXED_DT = 1 / 60;
let mode = 0; // 0 = aircraft, 1 = drone
const inputs = { throttle: 0, pitch: 0, roll: 0, yaw: 0 };

// Pre-allocated math helpers
const tmpVel = { x: 0, y: 0, z: 0 };

function initWorld() {
  const gravity = { x: 0.0, y: -9.81, z: 0.0 };
  world = new RAPIER.World(gravity);

  // Ground / Runway collider (flat plane at y = 0)
  const groundDesc = RAPIER.ColliderDesc.cuboid(4000, 1.0, 4000)
    .setTranslation(0, -1.0, 0)
    .setFriction(0.6)
    .setRestitution(0.1);
  world.createCollider(groundDesc);

  createVehicleBody();
}

function createVehicleBody() {
  if (body) {
    world.removeRigidBody(body);
  }
  const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(0, 2.0, 0)
    .setLinearDamping(0.15)
    .setAngularDamping(1.8);
  body = world.createRigidBody(bodyDesc);

  const colliderDesc = RAPIER.ColliderDesc.cuboid(1.2, 0.5, 1.8)
    .setMass(12.0)
    .setFriction(0.4)
    .setRestitution(0.05);
  world.createCollider(colliderDesc, body);
}

function rotateVecByQuat(vx, vy, vz, qx, qy, qz, qw, out) {
  const ix = qw * vx + qy * vz - qz * vy;
  const iy = qw * vy + qz * vx - qx * vz;
  const iz = qw * vz + qx * vy - qy * vx;
  const iw = -qx * vx - qy * vy - qz * vz;

  out.x = ix * qw + iw * -qx + iy * -qz - iz * -qy;
  out.y = iy * qw + iw * -qy + iz * -qx - ix * -qz;
  out.z = iz * qw + iw * -qz + ix * -qy - iy * -qx;
}

function stepPhysics() {
  if (!world || !body) return;

  const q = body.rotation();
  const v = body.linvel();

  if (mode === 0) {
    // --- AIRCRAFT AERODYNAMICS ---
    // Forward is -Z in Three.js
    rotateVecByQuat(0, 0, -1, q.x, q.y, q.z, q.w, tmpVel);
    const forwardSpeed = v.x * tmpVel.x + v.y * tmpVel.y + v.z * tmpVel.z;

    // Thrust along local -Z
    const thrust = inputs.throttle * 260.0;
    body.applyImpulse(
      {
        x: tmpVel.x * thrust * FIXED_DT,
        y: tmpVel.y * thrust * FIXED_DT,
        z: tmpVel.z * thrust * FIXED_DT
      },
      true
    );

    // Aerodynamic lift along local +Y proportional to forwardSpeed
    if (forwardSpeed > 2.0) {
      rotateVecByQuat(0, 1, 0, q.x, q.y, q.z, q.w, tmpVel);
      const lift = Math.min(forwardSpeed * 6.5, 220.0);
      body.applyImpulse(
        {
          x: tmpVel.x * lift * FIXED_DT,
          y: tmpVel.y * lift * FIXED_DT,
          z: tmpVel.z * lift * FIXED_DT
        },
        true
      );
    }

    // Control torques in local space
    const controlAuthority = Math.min(1.0, Math.max(0.25, forwardSpeed / 15.0));
    rotateVecByQuat(
      inputs.pitch * 18.0 * controlAuthority,
      inputs.yaw * 10.0 * controlAuthority,
      -inputs.roll * 22.0 * controlAuthority,
      q.x,
      q.y,
      q.z,
      q.w,
      tmpVel
    );
    body.applyTorqueImpulse(
      {
        x: tmpVel.x * FIXED_DT,
        y: tmpVel.y * FIXED_DT,
        z: tmpVel.z * FIXED_DT
      },
      true
    );
  } else {
    // --- DRONE QUADCOPTER PHYSICS ---
    // Thrust along local +Y
    rotateVecByQuat(0, 1, 0, q.x, q.y, q.z, q.w, tmpVel);
    const hoverThrust = inputs.throttle * 220.0;
    body.applyImpulse(
      {
        x: tmpVel.x * hoverThrust * FIXED_DT,
        y: tmpVel.y * hoverThrust * FIXED_DT,
        z: tmpVel.z * hoverThrust * FIXED_DT
      },
      true
    );

    // Responsive attitude torque
    rotateVecByQuat(
      inputs.pitch * 16.0,
      inputs.yaw * 14.0,
      -inputs.roll * 16.0,
      q.x,
      q.y,
      q.z,
      q.w,
      tmpVel
    );
    body.applyTorqueImpulse(
      {
        x: tmpVel.x * FIXED_DT,
        y: tmpVel.y * FIXED_DT,
        z: tmpVel.z * FIXED_DT
      },
      true
    );
  }

  world.step();
}

function writeState(view) {
  if (!body || !view) return;
  const p = body.translation();
  const q = body.rotation();
  const v = body.linvel();

  view[0] = p.x;
  view[1] = p.y;
  view[2] = p.z;
  view[3] = q.x;
  view[4] = q.y;
  view[5] = q.z;
  view[6] = q.w;
  view[7] = Math.hypot(v.x, v.y, v.z);
  view[8] = Math.max(0, p.y);
  view[9] = v.y;
}

self.onmessage = async (e) => {
  const msg = e.data;

  if (msg.type === 'init') {
    await RAPIER.init();
    initWorld();

    if (msg.sharedBuffer) {
      sharedView = new Float32Array(msg.sharedBuffer);
      useShared = true;
    }

    setInterval(() => {
      if (useShared && sharedView) {
        inputs.throttle = sharedView[10];
        inputs.pitch = sharedView[11];
        inputs.roll = sharedView[12];
        inputs.yaw = sharedView[13];
        mode = sharedView[14] | 0;
        if (sharedView[15] === 1) {
          sharedView[15] = 0;
          createVehicleBody();
        }
        stepPhysics();
        writeState(sharedView);
      } else {
        stepPhysics();
      }
    }, 1000 / 60);

    self.postMessage({ type: 'ready' });
  } else if (msg.type === 'step' && !useShared) {
    // Transferable Float32Array fallback
    const view = new Float32Array(msg.buffer);
    inputs.throttle = view[10];
    inputs.pitch = view[11];
    inputs.roll = view[12];
    inputs.yaw = view[13];
    mode = view[14] | 0;
    if (view[15] === 1) {
      view[15] = 0;
      createVehicleBody();
    }
    writeState(view);
    self.postMessage({ type: 'state', buffer: view.buffer }, [view.buffer]);
  }
};
