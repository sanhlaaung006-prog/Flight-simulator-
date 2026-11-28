import * as THREE from 'three';
import { terrainHeight } from '../world/terrain.js';

/** Waypoints for the ring course: (x, z) with a minimum altitude. */
const WAYPOINTS = [
  { x: 0, z: -950, alt: 230 },
  { x: 430, z: -1750, alt: 340 },
  { x: 1080, z: -2480, alt: 520 },
  { x: 720, z: -3230, alt: 760 },
  { x: -260, z: -3080, alt: 900 },
  { x: -1230, z: -2320, alt: 840 },
  { x: -1290, z: -1120, alt: 600 },
  { x: -470, z: -320, alt: 320 },
];

const RING_RADIUS = 34;

export class RingCourse {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'ring-course';
    scene.add(this.group);

    this.rings = [];
    this.nextIndex = 0;
    this.passed = 0;
    this.completed = false;
    this._prev = new THREE.Vector3();
    this._hasPrev = false;
    this._tmp = new THREE.Vector3();
    this._beam = null;

    this.build();
  }

  build() {
    const points = WAYPOINTS.map((w) => {
      const ground = terrainHeight(w.x, w.z);
      return new THREE.Vector3(w.x, Math.max(ground + 130, w.alt), w.z);
    });
    this.points = points;

    const ringGeo = new THREE.TorusGeometry(RING_RADIUS, 1.35, 8, 44);
    const glowGeo = new THREE.TorusGeometry(RING_RADIUS, 2.0, 6, 44);

    for (let i = 0; i < points.length; i++) {
      const group = new THREE.Group();
      group.position.copy(points[i]);

      const nextPoint = points[i + 1] || new THREE.Vector3(0, 240, 400);
      group.lookAt(nextPoint); // torus normal (+Z) follows the course

      const material = new THREE.MeshStandardMaterial({
        color: 0x1d4f6b,
        emissive: 0x2ea8d8,
        emissiveIntensity: 0.9,
        roughness: 0.35,
        metalness: 0.6,
      });

      const ring = new THREE.Mesh(ringGeo, material);
      group.add(ring);

      const glow = new THREE.Mesh(
        glowGeo,
        new THREE.MeshBasicMaterial({
          color: 0x5fd5ff,
          transparent: true,
          opacity: 0.12,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        })
      );
      group.add(glow);

      // Small marker ticks around the rim for a technical look.
      const tickMat = new THREE.MeshBasicMaterial({ color: 0xbdf0ff });
      for (let t = 0; t < 4; t++) {
        const tick = new THREE.Mesh(new THREE.BoxGeometry(0.5, 4.5, 0.5), tickMat);
        const a = (t / 4) * Math.PI * 2;
        tick.position.set(Math.cos(a) * RING_RADIUS, Math.sin(a) * RING_RADIUS, 0);
        tick.rotation.z = a;
        group.add(tick);
      }

      this.group.add(group);
      this.rings.push({
        group,
        ring,
        glow,
        material,
        center: points[i].clone(),
        normal: new THREE.Vector3(0, 0, 1).applyQuaternion(group.quaternion).normalize(),
        radius: RING_RADIUS,
        passed: false,
      });
    }

    // Guidance beam above the active gate.
    const beamGeo = new THREE.CylinderGeometry(2.2, 2.2, 260, 8, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0x7fe3ff,
      transparent: true,
      opacity: 0.07,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    this._beam = new THREE.Mesh(beamGeo, beamMat);
    this.group.visible = false;
    this.group.add(this._beam);
  }

  reset() {
    this.nextIndex = 0;
    this.passed = 0;
    this.completed = false;
    this._hasPrev = false;
    for (const r of this.rings) {
      r.passed = false;
      r.material.emissive.setHex(0x2ea8d8);
      r.material.emissiveIntensity = 0.9;
      r.group.visible = true;
      r.group.scale.setScalar(1);
      r.glow.material.opacity = 0.12;
    }
    this.group.visible = true;
    this.updateBeam();
  }

  setVisible(v) {
    this.group.visible = v;
  }

  updateBeam() {
    if (!this._beam) return;
    const ring = this.rings[this.nextIndex];
    if (!ring) {
      this._beam.visible = false;
      return;
    }
    this._beam.visible = true;
    this._beam.position.copy(ring.center);
    this._beam.position.y += 110;
  }

  /**
   * Detect a gate crossing between the previous and current aircraft positions.
   * Returns the index that was just passed, or -1.
   */
  update(dt, position, time) {
    const active = this.rings[this.nextIndex];
    if (active) {
      const pulse = 1 + Math.sin(time * 2.4) * 0.02;
      active.group.scale.setScalar(pulse);
      active.material.emissiveIntensity = 1.5 + Math.sin(time * 3.2) * 0.5;
      active.glow.material.opacity = 0.18 + Math.sin(time * 3.2) * 0.06;
    }

    let passedIndex = -1;
    if (this._hasPrev && active) {
      const prev = this._prev;
      const d0 = this._tmp.copy(prev).sub(active.center).dot(active.normal);
      const d1 = this._tmp.copy(position).sub(active.center).dot(active.normal);

      if (d0 > 0 !== d1 > 0) {
        const t = d0 / (d0 - d1);
        const hit = new THREE.Vector3().lerpVectors(prev, position, t);
        const radial = hit.sub(active.center).length();
        if (radial < active.radius * 0.98) {
          passedIndex = this.nextIndex;
          this.markPassed(passedIndex);
        } else {
          passedIndex = -2; // near miss
        }
      }
    }

    this._prev.copy(position);
    this._hasPrev = true;
    return passedIndex;
  }

  markPassed(index) {
    const r = this.rings[index];
    if (!r || r.passed) return;
    r.passed = true;
    r.group.scale.setScalar(1);
    r.material.emissive.setHex(0x5defa0);
    r.material.emissiveIntensity = 1.2;
    r.glow.material.opacity = 0.1;
    this.passed++;
    this.nextIndex++;
    this.updateBeam();
    if (this.nextIndex >= this.rings.length) this.completed = true;
  }

  /** HUD-facing summary. */
  getStatus(position) {
    const next = this.rings[this.nextIndex];
    if (!next) {
      return {
        distance: 0,
        bearing: 0,
        complete: true,
      };
    }
    const dx = next.center.x - position.x;
    const dz = next.center.z - position.z;
    const distance = Math.hypot(dx, dz);
    const bearing = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
    return { distance, bearing, complete: false, index: this.nextIndex };
  }
}
