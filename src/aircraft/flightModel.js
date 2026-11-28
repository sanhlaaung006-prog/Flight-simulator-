import * as THREE from 'three';
import {
  surfaceHeight,
  onRunway,
  terrainSlope,
  RUNWAY_ELEVATION,
  RUNWAY_LENGTH,
} from '../world/terrain.js';
import { clamp, mix } from '../core/noise.js';

const G = 9.80665;

// --- Airframe constants (loosely a Cessna 172) ------------------------------
const MASS = 1043;          // kg
const WING_AREA = 16.2;     // m^2
const WING_SPAN = 11.0;     // m
const MAX_THRUST = 2850;    // N, static at sea level
const RHO0 = 1.225;         // kg/m^3, sea-level density
const THRUST_RHO_EXP = 0.8; // prop thrust falls off with density
const BRAKE_COEF = 0.35;    // ~3.4 m/s^2 of deceleration, a hard stop for a 172
const CL0_BASE = 0.28;
const CL_ALPHA = 4.9;       // per radian
const ALPHA_STALL = 0.27;   // rad (~15.5 deg)
const CD0 = 0.033;
const INDUCED_K = 0.045;
const GEAR_DRAG = 0.012;
const SIDE_FORCE = 0.9;
const WHEEL_HEIGHT = 1.47;

const TAU_PITCH = 0.22;
const TAU_ROLL = 0.13;
const TAU_YAW = 0.26;

export const FlapSettings = [
  { label: 'UP', cl: 0, cd: 0, alphaTrim: 0.02 },
  { label: '10', cl: 0.14, cd: 0.013, alphaTrim: 0.0 },
  { label: '20', cl: 0.3, cd: 0.032, alphaTrim: -0.02 },
  { label: '30', cl: 0.46, cd: 0.06, alphaTrim: -0.045 },
];

/**
 * The trainer's numbers, exactly as this file shipped them before aircraft were
 * selectable. Every field is overridable per aircraft; see specs.js.
 */
export const DEFAULTS = {
  mass: MASS,
  wingArea: WING_AREA,
  span: WING_SPAN,
  maxThrust: MAX_THRUST,
  thrustLapse: 0.42,
  thrustRhoExp: THRUST_RHO_EXP,
  cl0: CL0_BASE,
  clAlpha: CL_ALPHA,
  alphaStall: ALPHA_STALL,
  cd0: CD0,
  inducedK: INDUCED_K,
  gearDrag: GEAR_DRAG,
  sideForce: SIDE_FORCE,
  gPos: 3.8,
  gNeg: -1.5,
  brakeCoef: BRAKE_COEF,
  vneKt: 163,
  wheelHeight: WHEEL_HEIGHT,
  viewScale: 1,
  flaps: FlapSettings,
};

const _v = new THREE.Vector3();
const _vb = new THREE.Vector3();
const _air = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _up = new THREE.Vector3();
const _lift = new THREE.Vector3();
const _force = new THREE.Vector3();
const _omega = new THREE.Vector3();
const _dq = new THREE.Quaternion();
const _axis = new THREE.Vector3();
const _euler = new THREE.Euler();

/** Air density from a standard-atmosphere-ish exponential fit. */
export function airDensity(altitude) {
  return RHO0 * Math.exp(-Math.max(altitude, 0) / 8500);
}

export class FlightModel {
  constructor(spec = {}) {
    // Spread the trainer defaults first, so any aircraft only states what differs.
    this.p = { ...DEFAULTS, ...spec };
    if (!spec.flaps) this.p.flaps = DEFAULTS.flaps;
    this.position = new THREE.Vector3(0, RUNWAY_ELEVATION + this.p.wheelHeight, RUNWAY_LENGTH / 2 - 120);
    this.quaternion = new THREE.Quaternion();
    this.velocity = new THREE.Vector3();
    this.angularVelocity = new THREE.Vector3();

    this.throttle = 0;
    this.flaps = 0;
    this.brake = 0;
    this.elevator = 0;
    this.aileron = 0;
    this.rudder = 0;

    this.onGround = true;
    this.crashed = false;
    this.crashReason = '';
    this.touchdownVerticalSpeed = 0;
    this.impactSpeed = 0;
    this.impactAirspeed = 0;
    this.landingQuality = null;
    this.stalled = false;
    this.stallSeverity = 0;

    this.airspeed = 0;      // m/s true airspeed
    this.alpha = 0;
    this.beta = 0;
    this.gLoad = 1;
    this.pitchAngle = 0;
    this.bankAngle = 0;
    this.heading = 0;
    this.rpm = 0;           // 0..1 for audio / propeller animation

    this.wind = new THREE.Vector3();
    this.time = 0;
    this.windEnabled = true;
    this._windTarget = new THREE.Vector3();
  }

  reset(mode = 'runway') {
    this.crashed = false;
    this.crashReason = '';
    this.landingQuality = null;
    this.stalled = false;
    this.stallSeverity = 0;
    this.flaps = 0;
    this.brake = 0;
    this.elevator = 0;
    this.aileron = 0;
    this.rudder = 0;
    this.angularVelocity.set(0, 0, 0);
    this.touchdownVerticalSpeed = 0;

    if (mode === 'air') {
      // Start on a downwind leg, trimmed for cruise.
      const alt = 520;
      this.position.set(-900, alt, 1500);
      this.quaternion.setFromEuler(new THREE.Euler(0, Math.PI * 0.62, 0));
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.quaternion);
      this.velocity.copy(forward).multiplyScalar(52);
      this.throttle = 0.62;
      this.onGround = false;
    } else {
      this.position.set(0, RUNWAY_ELEVATION + this.p.wheelHeight, RUNWAY_LENGTH / 2 - 120);
      this.quaternion.setFromEuler(new THREE.Euler(0, 0, 0));
      this.velocity.set(0, 0, 0);
      this.throttle = 0;
      this.onGround = true;
    }
    this.rpm = this.throttle;
  }

  /** Euler angles for the HUD. */
  updateAttitude() {
    _euler.setFromQuaternion(this.quaternion, 'YXZ');
    this.pitchAngle = _euler.x;
    this.bankAngle = _euler.z;
    this.heading = ((-_euler.y * 180) / Math.PI + 360) % 360;
  }

  update(dt, controls, quality = 1) {
    if (this.crashed) {
      this.velocity.multiplyScalar(Math.max(0, 1 - dt * 3));
      this.updateAttitude();
      return;
    }

    // Blend control inputs toward their commanded positions.
    this.elevator += (controls.elevator - this.elevator) * Math.min(1, dt * 12);
    this.aileron += (controls.aileron - this.aileron) * Math.min(1, dt * 12);
    this.rudder += (controls.rudder - this.rudder) * Math.min(1, dt * 10);
    if (controls.throttle !== undefined) this.throttle = controls.throttle;
    if (controls.brake !== undefined) this.brake += (controls.brake - this.brake) * Math.min(1, dt * 6);

    this.time += dt;
    this.updateWind(dt);

    const steps = quality > 0.6 ? 3 : 2;
    const h = dt / steps;
    for (let i = 0; i < steps; i++) this.step(h);

    this.updateAttitude();
    this.rpm = mix(this.rpm, clamp(0.12 + this.throttle * 0.88, 0, 1), Math.min(1, dt * 4));
  }

  updateWind(dt) {
    if (!this.windEnabled) {
      this.wind.multiplyScalar(1 - Math.min(1, dt * 2));
      return;
    }
    const t = this.time;
    const gust = 2.4;
    this._windTarget.set(
      Math.sin(t * 0.31) * gust + Math.sin(t * 1.7) * gust * 0.18,
      Math.sin(t * 0.83 + 1.2) * gust * 0.35,
      Math.cos(t * 0.23) * gust + Math.cos(t * 2.1) * gust * 0.12
    );
    this.wind.lerp(this._windTarget, Math.min(1, dt * 0.9));
  }

  step(dt) {
    const flap = this.p.flaps[this.flaps];

    // Air-relative velocity drives everything aerodynamic.
    _air.copy(this.velocity).sub(this.wind);
    const speed = _air.length();
    this.airspeed = speed;

    // Body-frame velocity.
    _vb.copy(_air).applyQuaternion(_dq.copy(this.quaternion).invert());

    const forwardComp = -_vb.z; // nose points down -Z
    const rho = airDensity(this.position.y);
    const q = 0.5 * rho * speed * speed;

    // Angle of attack / sideslip.
    const alphaRaw = Math.atan2(-_vb.y, Math.max(forwardComp, 0.001));
    const betaRaw = Math.atan2(_vb.x, Math.max(forwardComp, 0.001));
    this.alpha = forwardComp > 0.6 ? alphaRaw : 0;
    this.beta = forwardComp > 0.6 ? betaRaw : 0;

    // ---- Lift coefficient, including the post-stall droop ----
    const cl0 = this.p.cl0 + flap.cl;
    const clMax = cl0 + this.p.clAlpha * this.p.alphaStall;
    const a = this.alpha;
    let cl;
    let stallSev = 0;
    if (a > this.p.alphaStall) {
      stallSev = clamp((a - this.p.alphaStall) / 0.13, 0, 1);
      cl = mix(clMax, clMax * 0.52, stallSev);
    } else if (a < -this.p.alphaStall * 0.85) {
      stallSev = clamp((-a - this.p.alphaStall * 0.85) / 0.13, 0, 1);
      const clMin = cl0 - this.p.clAlpha * this.p.alphaStall * 0.85;
      cl = mix(clMin, clMin * 0.55, stallSev);
    } else {
      cl = cl0 + this.p.clAlpha * a;
    }
    this.stallSeverity = stallSev;
    this.stalled = stallSev > 0.12 && speed > 8;

    let cd = this.p.cd0 + this.p.inducedK * cl * cl + flap.cd + this.p.gearDrag;
    cd += stallSev * 0.14;

    // ---- Forces in body space ----
    _force.set(0, 0, 0);

    // Thrust along -Z.
    // Thrust falls off with airspeed (prop efficiency) and with density (thin
    // air gives the propeller less to bite on). Without the density term the
    // aircraft had no service ceiling at all: it could climb to space.
    const thrust = this.throttle * this.p.maxThrust
      * Math.pow(rho / RHO0, this.p.thrustRhoExp)
      * (1 - this.p.thrustLapse * clamp(speed / 95, 0, 1));
    _force.z -= thrust;

    if (speed > 0.5) {
      // Every aerodynamic direction is resolved in the body frame: _vb is the
      // air-relative velocity in body axes, so lift, drag and side force all
      // fall out of the same decomposition.
      const flow = _dir.copy(_vb).normalize();

      // Lift is perpendicular to the airflow and lies in the body's plane of
      // symmetry (body up, projected off the flow direction).
      _up.set(0, 1, 0);
      _lift.copy(_up).addScaledVector(flow, -_up.dot(flow));
      if (_lift.lengthSq() < 1e-6) _lift.copy(_up);
      _lift.normalize();

      // Structural limit: the wing will not pull more than +3.8g / -1.5g.
      const rawLift = q * this.p.wingArea * cl;
      const liftMag = clamp(rawLift, this.p.gNeg * this.p.mass * G, this.p.gPos * this.p.mass * G);
      _force.addScaledVector(_lift, liftMag);
      this.gLoad = liftMag / (this.p.mass * G);

      // Drag opposes the airflow (in body space, the airflow is _vb).
      const dragMag = q * this.p.wingArea * cd;
      _force.addScaledVector(flow, -dragMag);

      // Side force damps sideslip so the aircraft tracks its nose.
      _force.x -= q * this.p.wingArea * this.p.sideForce * clamp(this.beta, -0.6, 0.6) * 0.35;
    } else {
      this.gLoad = 0;
    }

    // Convert to world and add gravity.
    _force.applyQuaternion(this.quaternion).addScaledVector(_v.set(0, -G, 0), this.p.mass);

    // ---- Rotational targets ----
    // Pitch is commanded as an angle of attack rather than a raw moment: the
    // tail sets the attitude and the airframe weathervanes onto it. Handling
    // stays predictable, yet full back-stick still reaches the stall alpha.
    const authority = clamp((speed - 4) / 22, 0, 1);
    const rollAuthority = clamp(speed / 48, 0.25, 1);

    let alphaCmd = flap.alphaTrim + this.elevator * 0.32;
    if (this.onGround) alphaCmd = clamp(alphaCmd, -0.03, 0.19);
    alphaCmd = clamp(alphaCmd, -0.42, 0.42);

    let pitchTarget = clamp((alphaCmd - this.alpha) * 1.9, -0.8, 0.8) * authority;
    // Let the nose fall through a bank so turns feel coordinated.
    pitchTarget += Math.sin(this.bankAngle) * 0.06 * clamp(speed / 60, 0, 1);

    const rollTarget = -this.aileron * 1.45 * rollAuthority;

    // Rudder yaws the nose; the airframe then weathervanes into the airflow.
    let yawTarget = -this.rudder * 0.32 * authority;
    yawTarget -= clamp(this.beta * 1.6, -0.5, 0.5) * clamp(speed / 45, 0, 1.2);

    // Stall buffet shakes the airframe.
    if (stallSev > 0.05) {
      pitchTarget += (Math.random() - 0.5) * stallSev * 0.16;
      yawTarget += (Math.random() - 0.5) * stallSev * 0.10;
    }

    _omega.set(pitchTarget, yawTarget, rollTarget);
    const kp = 1 - Math.exp(-dt / TAU_PITCH);
    const kr = 1 - Math.exp(-dt / TAU_ROLL);
    const ky = 1 - Math.exp(-dt / TAU_YAW);
    this.angularVelocity.x += (_omega.x - this.angularVelocity.x) * kp;
    this.angularVelocity.y += (_omega.y - this.angularVelocity.y) * ky;
    this.angularVelocity.z += (_omega.z - this.angularVelocity.z) * kr;

    // Integrate rotation in the body frame.
    const wlen = this.angularVelocity.length();
    if (wlen > 1e-7) {
      _axis.copy(this.angularVelocity).normalize();
      _dq.setFromAxisAngle(_axis, wlen * dt);
      this.quaternion.multiply(_dq).normalize();
    }

    // ---- Integrate translation ----
    this.velocity.addScaledVector(_force, dt / this.p.mass);
    this.position.addScaledVector(this.velocity, dt);

    this.handleGround(dt, speed);

    // Keep the aircraft inside the world so it cannot fly off the heightmap.
    const limit = 4800;
    if (Math.abs(this.position.x) > limit) this.position.x = Math.sign(this.position.x) * limit;
    if (Math.abs(this.position.z) > limit) this.position.z = Math.sign(this.position.z) * limit;
    if (this.position.y > 6000) this.position.y = 6000;
  }

  handleGround(dt, speed) {
    const x = this.position.x;
    const z = this.position.z;
    const ground = surfaceHeight(x, z);
    const contactY = ground + this.p.wheelHeight;

    // Clear of the surface: nothing to do, whatever the vertical speed.
    if (this.position.y > contactY + 0.06) {
      this.onGround = false;
      return;
    }

    // Lift has overcome weight — let the wheels leave the surface.
    if (this.velocity.y > 0.12) {
      this.onGround = false;
      return;
    }

    // --- Contact ---
    const verticalSpeed = this.velocity.y;
    if (!this.onGround) {
      this.touchdownVerticalSpeed = verticalSpeed;
      const bankDeg = Math.abs((this.bankAngle * 180) / Math.PI);
      const pitchDeg = Math.abs((this.pitchAngle * 180) / Math.PI);
      const offField = !onRunway(x, z, 60) && terrainSlope(x, z, 10) > 0.09;

      if (verticalSpeed < -4.6 || bankDeg > 24 || pitchDeg > 26 || offField) {
        this.crash(
          verticalSpeed < -4.6
            ? 'Hard impact'
            : bankDeg > 24
            ? 'Wingtip strike'
            : offField
            ? 'Touched down off-field'
            : 'Nose-over'
        );
        return;
      }

      const kt = speed * 1.94384;
      let quality;
      if (verticalSpeed > -0.9 && kt > 38 && kt < 95) quality = 'Smooth landing';
      else if (verticalSpeed > -2.4) quality = 'Firm landing';
      else quality = 'Heavy landing';
      this.landingQuality = { text: quality, vs: verticalSpeed, speedKt: kt };
      this.onGround = true;
    }

    // Sit on the wheels.
    this.position.y = contactY;
    if (this.velocity.y < 0) this.velocity.y = 0;

    // The gear will not let the aircraft roll over.
    const rollCorrection = -this.bankAngle * Math.min(1, dt * 7);
    this.angularVelocity.z += rollCorrection;
    this.angularVelocity.z *= 1 - Math.min(1, dt * 6);
    this.angularVelocity.x *= 1 - Math.min(1, dt * 5);

    // Nosewheel steering.
    if (speed < 40) {
      this.angularVelocity.y = -this.rudder * 0.45 * clamp(speed / 8, 0, 1);
    }

    // Rolling / braking friction.
    const planar = Math.hypot(this.velocity.x, this.velocity.z);
    if (planar > 0.01) {
      const braking = this.brake > 0.05 ? this.p.brakeCoef * this.brake : 0;
      const rolling = onRunway(x, z, 20) ? 0.035 : 0.16;
      const decel = (rolling + braking) * G;
      const newPlanar = Math.max(0, planar - decel * dt);
      const scale = newPlanar / planar;
      this.velocity.x *= scale;
      this.velocity.z *= scale;
    }

    if (planar < 0.6 && this.throttle < 0.02) {
      this.velocity.x *= 0.9;
      this.velocity.z *= 0.9;
    }
  }

  crash(reason) {
    if (this.crashed) return;
    this.crashed = true;
    this.crashReason = reason;
    this.impactSpeed = Math.max(0, -this.velocity.y);
    this.impactAirspeed = this.airspeed;
    this.velocity.multiplyScalar(0.25);
    this.angularVelocity.set(0, 0, 0);
  }

  /** Flap label for the current setting, per aircraft. */
  get flapLabel() {
    return this.p.flaps[this.flaps]?.label ?? 'UP';
  }

  /** Never-exceed speed in knots, per aircraft. */
  get vneKt() {
    return this.p.vneKt;
  }
}
export { WHEEL_HEIGHT, MASS, WING_SPAN };
