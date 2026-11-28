import * as THREE from 'three';
import { clamp, mix } from './core/noise.js';

const MODES = ['chase', 'cockpit', 'wing'];

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.modeIndex = 0;
    this.position = new THREE.Vector3(0, 100, 20);
    this.target = new THREE.Vector3();
    this.orbitAngle = 0;
    this.shake = 0;
    this._snap = false;
    this._pos = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._quat = new THREE.Quaternion();
    this._fwd = new THREE.Vector3();
    this._up = new THREE.Vector3();
  }

  /** Jump straight to the current mode's framing (no fly-through). */
  snap() {
    this._snap = true;
  }

  get mode() {
    return MODES[this.modeIndex];
  }

  cycle() {
    this.modeIndex = (this.modeIndex + 1) % MODES.length;
    return this.mode;
  }

  setMode(mode) {
    const i = MODES.indexOf(mode);
    if (i >= 0) this.modeIndex = i;
  }

  /** Cinematic orbit used behind the main menu. */
  updateMenu(dt, focus = new THREE.Vector3(0, 200, 0), distance = 620) {
    this.orbitAngle += dt * 0.06;
    const height = focus.y + 150 + Math.sin(this.orbitAngle * 0.7) * 45;
    this._pos.set(
      focus.x + Math.cos(this.orbitAngle) * distance,
      height,
      focus.z + Math.sin(this.orbitAngle) * distance
    );
    this.camera.position.copy(this._pos);
    this.camera.lookAt(focus);
    this.camera.fov = mix(this.camera.fov, 55, Math.min(1, dt * 2));
    this.camera.updateProjectionMatrix();
  }

  update(dt, flight) {
    const mode = this.mode;
    // Camera stations are metres, and a Su-30 is twice the aircraft a 172 is:
    // without this the chase cam sits on the tail and the nose cam sits inside
    // the radome.
    const vs = flight.p?.viewScale || 1;
    this._quat.copy(flight.quaternion);
    this._fwd.set(0, 0, -1).applyQuaternion(this._quat);
    this._up.set(0, 1, 0).applyQuaternion(this._quat);

    const speedFactor = clamp(flight.airspeed / 90, 0, 1);

    if (mode === 'cockpit') {
      // Nose cam: an unobstructed forward view from the pilot's eye position.
      this._pos
        .copy(flight.position)
        .add(new THREE.Vector3(0, 1.05 * vs, -2.1 * vs).applyQuaternion(this._quat));
      this.position.lerp(this._pos, Math.min(1, dt * 26));
      this.target
        .copy(this.position)
        .addScaledVector(this._fwd, 40)
        .addScaledVector(this._up, 0.6);
      this.camera.position.copy(this.position);
      this.camera.up.copy(this._up);
      this.camera.lookAt(this.target);
      this.camera.fov = mix(this.camera.fov, 62 + speedFactor * 6, Math.min(1, dt * 3));
    } else if (mode === 'wing') {
      // A fixed point on the wing, looking forward past the nose.
      this._pos
        .copy(flight.position)
        .add(new THREE.Vector3(4.6 * vs, 1.5 * vs, 1.8 * vs).applyQuaternion(this._quat));
      this.position.lerp(this._pos, Math.min(1, dt * 18));
      this.target
        .copy(flight.position)
        .addScaledVector(this._fwd, 26)
        .add(new THREE.Vector3(0, 0.6, 0).applyQuaternion(this._quat));
      this.camera.position.copy(this.position);
      this.camera.up.copy(this._up);
      this.camera.lookAt(this.target);
      this.camera.fov = mix(this.camera.fov, 62, Math.min(1, dt * 3));
    } else {
      // Chase: sit behind and above, lagging the airframe a little.
      // Chase stays put: a bigger airframe simply fills more of the frame, which
      // is the point of flying one. Only the station-based views need scaling.
      const back = 25 + speedFactor * 6;
      const height = 6.2 + speedFactor * 1.4;
      this._pos.copy(flight.position).add(
        new THREE.Vector3(0, height, back).applyQuaternion(this._quat)
      );
      // Keep the camera above the ground.
      const groundClearance = flight.position.y - 400;
      if (this._pos.y < groundClearance) this._pos.y = groundClearance;

      const k = this._snap ? 1 : 1 - Math.exp(-dt * 5.5);
      this.position.lerp(this._pos, k);

      this.target
        .copy(flight.position)
        .addScaledVector(this._fwd, 26 * vs)
        .add(new THREE.Vector3(0, 1.4 * vs, 0).applyQuaternion(this._quat));

      this.camera.position.copy(this.position);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.target);
      this.camera.fov = mix(this.camera.fov, 55 + speedFactor * 8, this._snap ? 1 : Math.min(1, dt * 3));
    }

    this._snap = false;

    // Stall / touchdown shake.
    if (this.shake > 0.001) {
      const s = this.shake;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.camera.position.z += (Math.random() - 0.5) * s;
      this.shake *= 0.92;
    }

    this.camera.updateProjectionMatrix();
  }

  addShake(amount) {
    this.shake = Math.min(1.6, this.shake + amount);
  }
}
