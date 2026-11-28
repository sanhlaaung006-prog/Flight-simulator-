import * as THREE from 'three';
import { clamp } from '../core/noise.js';

/**
 * Air-to-air combat over the aerodrome.
 *
 * Design notes:
 * - Guns are hitscan with a visible tracer. At 800 m and 100 m/s closing speed a
 *   real projectile would take a second to arrive; modelling that would make the
 *   gunsight lie, and a lying gunsight is worse than a forgiving one.
 * - Enemies patrol until the player comes inside ENGAGE_RANGE, then turn in. They
 *   are deliberately slower than the player so that running away always works.
 * - Every hit the player takes is announced in the HUD and shakes the camera;
 *   nothing kills you without you seeing it.
 */

export const ENEMY_COUNT = 6;
export const AMMO_START = 480;
export const GUN_RANGE = 800;
export const ENEMY_HP = 3;
export const PLAYER_HP = 100;

const GUN_INTERVAL = 0.085;     // seconds between rounds while the trigger is held
const HIT_RADIUS = 11;          // m, lateral tolerance of a round
const ENGAGE_RANGE = 900;       // m, an enemy turns in at this distance
const ENEMY_FIRE_RANGE = 430;   // m
const ENEMY_FIRE_INTERVAL = 1.4;
const ENEMY_SPEED_PATROL = 42;  // m/s
const ENEMY_SPEED_ATTACK = 62;  // m/s, still slower than the player's ~65 m/s max

/**
 * Closest approach of a ray to a point, in metres.
 * Exported so the aiming maths can be tested without a renderer.
 */
export function lateralMiss(origin, forward, centre) {
  const to = centre.clone().sub(origin);
  const along = clamp(to.dot(forward), 0, to.length());
  const closest = origin.clone().addScaledVector(forward, along);
  return { distance: closest.distanceTo(centre), along };
}

export class Combat {
  constructor(scene, hud, audio) {
    this.scene = scene;
    this.hud = hud;
    this.audio = audio;
    this.active = false;

    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);

    this.enemies = [];
    this.tracers = [];
    this.booms = [];

    this.ammo = AMMO_START;
    this.health = PLAYER_HP;
    this.kills = 0;
    this.cooldown = 0;
    this.hurtFlash = 0;

    this._forward = new THREE.Vector3();
    this._tmp = new THREE.Vector3();
    this._tmp2 = new THREE.Vector3();

    this.tracerGeo = new THREE.BufferGeometry();
    this.tracerGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.tracerMat = new THREE.LineBasicMaterial({
      color: 0xffe08a, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
  }

  /* ------------------------------------------------------------- setup -- */

  setActive(on) {
    this.active = on;
    this.group.visible = on;
    if (!on) this._clear();
  }

  reset(origin) {
    this._clear();
    this.ammo = AMMO_START;
    this.health = PLAYER_HP;
    this.kills = 0;
    this.cooldown = 0;

    for (let i = 0; i < ENEMY_COUNT; i += 1) {
      const angle = (i / ENEMY_COUNT) * Math.PI * 2;
      const radius = 700 + (i % 3) * 320;
      const e = {
        mesh: this._buildEnemy(),
        hp: ENEMY_HP,
        alive: true,
        cx: origin.x + Math.cos(angle) * radius,
        cz: origin.z + Math.sin(angle) * radius,
        alt: 170 + ((i * 47) % 190),
        orbit: 220 + (i % 4) * 90,
        phase: angle,
        mode: 'patrol',
        fireCd: 0.6 + i * 0.25,
      };
      this.group.add(e.mesh);
      e.mesh.position.set(
        e.cx + Math.cos(e.phase) * e.orbit,
        e.alt,
        e.cz + Math.sin(e.phase) * e.orbit,
      );
      this.enemies.push(e);
    }
  }

  _clear() {
    for (const e of this.enemies) this.group.remove(e.mesh);
    for (const t of this.tracers) this.group.remove(t);
    for (const b of this.booms) this.group.remove(b.points);
    this.enemies = [];
    this.tracers = [];
    this.booms = [];
  }

  _buildEnemy() {
    const mesh = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: 0x3b4148, roughness: 0.75, metalness: 0.2 });
    const red = new THREE.MeshStandardMaterial({ color: 0x8c2f2f, roughness: 0.6 });

    const body = new THREE.Mesh(new THREE.ConeGeometry(1.5, 7, 8), dark);
    body.rotation.x = -Math.PI / 2;
    mesh.add(body);

    const wing = new THREE.Mesh(new THREE.BoxGeometry(9, 0.35, 2.4), dark);
    mesh.add(wing);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(4, 0.3, 1.2), red);
    tail.position.set(0, 0.4, 2.6);
    mesh.add(tail);

    // A running light so a distant enemy reads as a target and not a speck.
    const light = new THREE.Mesh(
      new THREE.SphereGeometry(0.55, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0xff5a4a }),
    );
    light.position.set(0, 0.6, -1.6);
    mesh.add(light);
    mesh.userData.light = light;

    mesh.scale.setScalar(1.35);
    return mesh;
  }

  /* -------------------------------------------------------------- loop -- */

  update(dt, flight, { firing = false, time = 0 } = {}) {
    const events = { fired: 0, kills: 0, hitsTaken: 0, won: false, destroyed: false };
    if (!this.active) return events;

    this.cooldown = Math.max(0, this.cooldown - dt);
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 2);

    const forward = this._forward.set(0, 0, -1).applyQuaternion(flight.quaternion);
    const origin = this._tmp.copy(flight.position);

    if (firing) {
      const before = this.kills;
      events.fired = this._shoot(dt, flight, origin, forward);
      // _shoot only knows about the round it fired; the kill is the delta.
      events.kills = this.kills - before;
    }
    this._updateEnemies(dt, flight, events);
    this._updateEffects(dt, time);

    if (this.health <= 0 && !events.destroyed) {
      events.destroyed = true;
      this.active = false;
    }
    if (this.kills >= ENEMY_COUNT && !events.won) {
      events.won = true;
      this.active = false;
    }
    return events;
  }

  _shoot(dt, flight, origin, forward) {
    if (this.cooldown > 0 || this.ammo <= 0) return 0;
    this.cooldown = GUN_INTERVAL;
    this.ammo -= 1;

    const muzzle = origin.clone().addScaledVector(forward, 5);
    let target = null;
    let best = Infinity;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const { distance, along } = lateralMiss(muzzle, forward, e.mesh.position);
      if (along <= 0 || along > GUN_RANGE) continue;
      const tolerance = HIT_RADIUS + along * 0.004;
      if (distance < tolerance && along < best) {
        best = along;
        target = e;
      }
    }

    const end = target
      ? target.mesh.position.clone()
      : muzzle.clone().addScaledVector(forward, GUN_RANGE);
    this._addTracer(muzzle, end, 0xffe08a, 0.09);

    if (target) {
      target.hp -= 1;
      if (target.hp <= 0) this._kill(target);
      return 1;
    }
    return 1;
  }

  _kill(enemy) {
    enemy.alive = false;
    this.kills += 1;
    this.group.remove(enemy.mesh);
    this._explode(enemy.mesh.position.clone());
  }

  _updateEnemies(dt, flight, events) {
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const pos = e.mesh.position;
      const toPlayer = this._tmp2.copy(flight.position).sub(pos);
      const dist = toPlayer.length();

      if (e.mode === 'patrol' && dist < ENGAGE_RANGE) e.mode = 'attack';
      else if (e.mode === 'attack' && dist > ENGAGE_RANGE * 1.4) e.mode = 'patrol';

      if (e.mode === 'patrol') {
        e.phase += (ENEMY_SPEED_PATROL / e.orbit) * dt;
        pos.set(
          e.cx + Math.cos(e.phase) * e.orbit,
          e.alt + Math.sin(e.phase * 1.7) * 12,
          e.cz + Math.sin(e.phase) * e.orbit,
        );
        e.mesh.lookAt(this._tmp.copy(pos).add(this._tmp2.set(
          -Math.sin(e.phase), 0, Math.cos(e.phase),
        )));
      } else {
        const dir = toPlayer.normalize();
        pos.addScaledVector(dir, ENEMY_SPEED_ATTACK * dt);
        pos.y = Math.max(pos.y, 65);
        e.mesh.lookAt(flight.position);

        e.fireCd -= dt;
        const aim = this._tmp.copy(dir).dot(this._tmp2.set(0, 0, -1).applyQuaternion(e.mesh.quaternion));
        if (e.fireCd <= 0 && dist < ENEMY_FIRE_RANGE && aim > 0.9) {
          e.fireCd = ENEMY_FIRE_INTERVAL * (0.7 + Math.random() * 0.6);
          const from = pos.clone().addScaledVector(dir, 6);
          this._addTracer(from, flight.position.clone(), 0xff7a55, 0.12);
          const chance = clamp(1 - dist / (ENEMY_FIRE_RANGE * 1.3), 0.12, 0.62);
          if (Math.random() < chance) {
            this.health = Math.max(0, this.health - (5 + Math.random() * 5));
            this.hurtFlash = 1;
            events.hitsTaken += 1;
          }
        }
      }
    }
  }

  _updateEffects(dt, time) {
    for (let i = this.tracers.length - 1; i >= 0; i -= 1) {
      const t = this.tracers[i];
      t.life -= dt;
      t.material.opacity = Math.max(0, t.life / t.maxLife) * 0.95;
      if (t.life <= 0) {
        this.group.remove(t);
        t.geometry.dispose();
        t.material.dispose();
        this.tracers.splice(i, 1);
      }
    }

    for (let i = this.booms.length - 1; i >= 0; i -= 1) {
      const b = this.booms[i];
      b.life -= dt;
      const attr = b.points.geometry.getAttribute('position');
      for (let p = 0; p < b.vel.length; p += 1) {
        attr.setXYZ(p, attr.getX(p) + b.vel[p].x * dt, attr.getY(p) + b.vel[p].y * dt, attr.getZ(p) + b.vel[p].z * dt);
        b.vel[p].y -= 22 * dt;
      }
      attr.needsUpdate = true;
      b.points.material.opacity = Math.max(0, b.life / b.maxLife);
      b.points.material.size = 6 + (1 - b.life / b.maxLife) * 16;
      if (b.life <= 0) {
        this.group.remove(b.points);
        b.points.geometry.dispose();
        b.points.material.dispose();
        this.booms.splice(i, 1);
      }
    }
  }

  _addTracer(from, to, colour = 0xffe08a, life = 0.1) {
    const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
    const mat = new THREE.LineBasicMaterial({
      color: colour, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const line = new THREE.Line(geo, mat);
    line.life = life;
    line.maxLife = life;
    this.group.add(line);
    this.tracers.push(line);
  }

  _explode(at) {
    const count = 26;
    const positions = new Float32Array(count * 3);
    const vel = [];
    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = at.x;
      positions[i * 3 + 1] = at.y;
      positions[i * 3 + 2] = at.z;
      const dir = new THREE.Vector3(
        Math.random() - 0.5, Math.random() - 0.35, Math.random() - 0.5,
      ).normalize().multiplyScalar(12 + Math.random() * 26);
      vel.push(dir);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffa042, size: 8, transparent: true, opacity: 1,
      blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
    });
    const points = new THREE.Points(geo, mat);
    this.group.add(points);
    this.booms.push({ points, vel, life: 1.1, maxLife: 1.1 });
  }

  /* -------------------------------------------------------------- hud --- */

  mission(timerText) {
    const total = ENEMY_COUNT;
    return {
      title: 'Combat patrol',
      timerText,
      progressText: `Targets ${this.kills} / ${total}`,
      nextText: `AMMO ${this.ammo} · HULL ${Math.round(this.health)}%`,
      progressPct: (this.kills / total) * 100,
      combat: true,
      hurt: this.health < 45,
    };
  }
}
