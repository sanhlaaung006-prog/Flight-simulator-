import * as THREE from 'three';
import { createWorld } from '../world/world.js';
import { surfaceHeight, RUNWAY_ELEVATION } from '../world/terrain.js';
import { createAircraft, animateAircraft } from '../aircraft/aircraftMesh.js';
import { FlightModel, WHEEL_HEIGHT } from '../aircraft/flightModel.js';
import { getAircraft, analyse, DEFAULT_AIRCRAFT } from '../aircraft/specs.js';
import { applyAirStyle } from '../render/airStyles.js';
import { CameraRig } from '../cameraRig.js';
import { HUD, KT, FT, FPM } from '../ui/hud.js';
import { AudioEngine } from '../audio/audio.js';
import { RingCourse } from './rings.js';
import { Combat } from '../combat/combat.js';
import { MenuUI, loadSettings, saveSettings } from '../ui/menu.js';
import { Controls } from '../input/controls.js';
import { clamp } from '../core/noise.js';
import { pixelRatioCap } from '../platform.js';

const DEG = Math.PI / 180;

const nextFrame = () =>
  new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

const fmtTime = (seconds) => {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.settings = loadSettings();
    this.state = 'loading';
    this.mode = 'free';
    this.paused = false;

    this.elapsed = 0;
    this.timerRunning = false;
    this.landingHandled = false;
    this.crashHandled = false;
    this.wasOnGround = true;
    this.airborneAnnounced = false;
    this.hudVisible = false;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.settings.quality !== 'low',
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1,
        this.settings.quality === 'low' ? Math.min(1.5, pixelRatioCap()) : pixelRatioCap())
    );
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      60,
      window.innerWidth / window.innerHeight,
      0.6,
      20000
    );

    this.rig = new CameraRig(this.camera);
    const startSpec = getAircraft(this.settings.aircraft || DEFAULT_AIRCRAFT);
    this.flight = new FlightModel(startSpec);
    this.flight.reset('runway');
    this.flight.windEnabled = this.settings.wind;

    this.hud = new HUD(document.getElementById('hud'));
    this.audio = new AudioEngine();

    this.controls = new Controls({
      settings: this.settings,
      onAction: (action, payload) => this.handleAction(action, payload),
    });

    this.menu = new MenuUI({
      settings: this.settings,
      onStart: (mode) => this.startFlight(mode),
      onResume: () => this.resume(),
      onRestart: () => this.restart(),
      onMenu: () => this.toMenu(),
      onSettingsChange: (key, value) => this.applySetting(key, value),
      onSoundToggle: (on) => this.audio.setMuted(!on),
    });

    this.clock = new THREE.Clock();
    this._tmpVec = new THREE.Vector3();

    this.bindGlobalEvents();
  }

  bindGlobalEvents() {
    window.addEventListener('resize', () => this.onResize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'flying') this.pause();
    });
  }

  onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.updateTouchVisibility();
  }

  async init() {
    const menu = this.menu;

    menu.setLoadingProgress(0.06, 'Starting engines…');
    await nextFrame();

    menu.setLoadingProgress(0.2, 'Raising terrain…');
    await nextFrame();

    this.world = createWorld(this.scene, this.settings.quality);

    menu.setLoadingProgress(0.62, 'Hanging the airframe…');
    await nextFrame();

    this.aircraft = createAircraft(this.flight.p);
    this.scene.add(this.aircraft.group);

    this.shadowGroup = new THREE.Group();
    this.shadowGroup.add(this.aircraft.shadow);
    this.scene.add(this.shadowGroup);

    menu.setLoadingProgress(0.82, 'Laying out the course…');
    await nextFrame();

    // Aircraft picker: the menu is the only place a type is chosen, and the swap
    // is immediate so the menu scene shows what you are about to fly.
    document.querySelectorAll('[data-aircraft]').forEach((btn) => {
      btn.addEventListener('click', () => this.selectAircraft(btn.dataset.aircraft));
    });
    this.markAircraftChips();
    this.refreshAircraftCopy();

    this.applyAirStyle();

    this.rings = new RingCourse(this.scene);
    this.rings.setVisible(false);

    this.combat = new Combat(this.scene, this.hud, this.audio);
    this.combat.setActive(false);

    this.aircraft.group.position.copy(this.flight.position);
    this.aircraft.group.quaternion.copy(this.flight.quaternion);

    menu.setLoadingProgress(1, 'Ready');
    await nextFrame();

    this.updateTouchVisibility();
    menu.hideLoading();
    this.toMenu(true);
    this.updateBestTimeLabel();

    this.state = 'menu';
    this.renderer.setAnimationLoop(() => this.tick());
  }

  /* ------------------------------------------------------------- states -- */
  toMenu(silent = false) {
    this.state = 'menu';
    document.body.classList.remove('combat');
    this.mode = 'free';
    this.controls.enabled = false;
    this.hud.setVisible(false);
    this.hudVisible = false;
    this.rings.setVisible(false);
    this.menu.showMenu();
    document.getElementById('touch-ui').classList.add('hidden');
    this.audio.setEngineIdle?.();
    this.flight.reset('runway');
    this.flight.windEnabled = this.settings.wind;
    this.aircraft.group.position.copy(this.flight.position);
    this.aircraft.group.quaternion.copy(this.flight.quaternion);
    this.rig.setMode('chase');
    if (!silent) this.audio.playClick();
  }

  /** Swap airframe + flight model, and rebuild the mesh to match. */
  applyAircraft(spec) {
    if (this.flight.p?.id === spec.id) return;
    this.flight = new FlightModel(spec);
    this.flight.windEnabled = this.settings.wind;

    if (this.aircraft) {
      this.scene.remove(this.aircraft.group);
      if (this.shadowGroup) this.shadowGroup.remove(this.aircraft.shadow);
    }
    this.aircraft = createAircraft(spec);
    this.scene.add(this.aircraft.group);
    if (this.shadowGroup && this.aircraft.shadow) this.shadowGroup.add(this.aircraft.shadow);

    this.hud.setAircraft(spec);
    this.applyAirStyle();
    this.flight.reset('runway');
    this.aircraft.group.position.copy(this.flight.position);
    this.aircraft.group.quaternion.copy(this.flight.quaternion);
  }

  /** Re-skin the current airframe for the chosen look (Realistic / Ink / Holo). */
  applyAirStyle() {
    if (!this.aircraft) return;
    applyAirStyle(this.aircraft, this.settings.airStyle || 'realistic', {
      renderer: this.renderer,
      scene: this.scene,
    });
  }

  selectAircraft(id) {
    const spec = getAircraft(id);
    this.settings.aircraft = spec.id;
    saveSettings(this.settings);
    this.applyAircraft(spec);
    this.markAircraftChips();
    this.refreshAircraftCopy(spec);
    this.hud.showBanner(`${spec.name} — ${spec.role}`, 'info', 1800);
  }

  /** The menu blurb and ATIS read the airframe, not a hardcoded Cessna. */
  refreshAircraftCopy(spec = getAircraft(this.settings.aircraft || DEFAULT_AIRCRAFT)) {
    const perf = analyse(spec);
    const stall = Math.round(perf.stallKt);
    const mass = spec.mass.toLocaleString('en-US');
    const blurb = document.getElementById('menu-blurb');
    if (blurb) {
      const kind = spec.engine === 'jet'
        ? `${mass} kg ${spec.role.split(' / ')[0].toLowerCase()}`
        : `${mass} kg light aircraft`;
      const tail = spec.engine === 'jet'
        ? `Stall at ${stall} kt, ${Math.round(perf.vmaxKt)} kt flat out — plan the turn
           well before the ridge.`
        : 'Take off, fly the course, and put it back down in one piece.';
      blurb.textContent = `A ${kind}, a 9 km stretch of procedural coast and mountain, and a
        flight model that cares about angle of attack. ${tail}`;
    }
    const atis = document.getElementById('atis-text');
    if (atis) {
      const tail = spec.engine === 'jet'
        ? `she stalls at ${stall} knots — keep the pattern under 300.`
        : `she stalls around ${stall} knots.`;
      atis.textContent = `Runway 18, wind light and variable. Terrain to the north rises to
        1,300 m. Watch your angle of attack on climb-out — ${tail}`;
    }
  }

  markAircraftChips() {
    const active = this.settings.aircraft || DEFAULT_AIRCRAFT;
    document.querySelectorAll('[data-aircraft]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.aircraft === active);
    });
  }

  startFlight(mode) {
    this.mode = mode;
    this.applyAircraft(getAircraft(this.settings.aircraft || DEFAULT_AIRCRAFT));
    this.state = 'flying';
    this.paused = false;
    this.elapsed = 0;
    this.timerRunning = false;
    this.landingHandled = false;
    this.crashHandled = false;
    this.wasOnGround = true;
    this.airborneAnnounced = false;

    this.flight.reset('runway');
    this.flight.windEnabled = this.settings.wind;
    this.controls.enabled = true;
    this.controls.setThrottle(0);
    this.controls.touchStick.x = 0;
    this.controls.touchStick.y = 0;

    this.aircraft.group.position.copy(this.flight.position);
    this.aircraft.group.quaternion.copy(this.flight.quaternion);
    this.rig.setMode('chase');
    this.rig.snap();

    this.rings.setVisible(mode === 'rings');
    if (mode === 'rings') this.rings.reset();

    const combatMode = mode === 'combat';
    if (this.combat) {
      this.combat.setActive(combatMode);
      if (combatMode) this.combat.reset(this.flight.position);
    }
    this.hud.root.classList.toggle('combat', combatMode);
    document.body.classList.toggle('combat', combatMode);
    this.controls.touchFire = false;

    this.menu.hideAll();
    this.hud.setVisible(true);
    this.hudVisible = true;
    this.updateTouchVisibility();

    this.audio.init();
    this.audio.setMuted(!this.settings.sound);
    this.audio.start();

    const banner = mode === 'combat'
      ? 'Six bandits airborne — hold J or FIRE to shoot'
      : mode === 'rings'
        ? 'Full throttle — ease back at 55 kt'
        : 'Full power, rotate at 55 kt';
    this.hud.showBanner(banner, 'info', 4200);
  }

  restart() {
    const mode = this.mode;
    this.startFlight(mode);
    this.menu.hideAll();
  }

  /* ------------------------------------------------------ native shell -- */

  /** Called when the app leaves the foreground or the tab is hidden. */
  onAppPause() {
    if (this.state === 'flying' && !this.paused) this.pause();
    this.audio?.suspend?.();
  }

  onAppResume() {
    this.audio?.resume?.();
  }

  /**
   * Android hardware back. Returns true when the game consumed it, false to let
   * the platform close the app (only from the menu).
   */
  onBackButton() {
    if (this.state === 'menu') return false;
    if (this.state === 'flying') {
      if (this.paused) this.toMenu();
      else this.pause();
      return true;
    }
    this.toMenu();
    return true;
  }

  pause() {
    if (this.state !== 'flying') return;
    this.state = 'paused';
    this.controls.enabled = false;
    this.menu.showPause();
    this.audio.setMasterVolume(0.18);
    this.updateTouchVisibility();
  }

  resume() {
    if (this.state !== 'paused') return;
    this.state = 'flying';
    this.controls.enabled = true;
    this.menu.hideAll();
    this.audio.setMasterVolume(0.62);
    this.updateTouchVisibility();
  }

  handleAction(action, payload) {
    switch (action) {
      case 'camera': {
        if (this.state !== 'flying') return;
        const mode = this.rig.cycle();
        this.audio.playClick();
        this.hud.showBanner(`Camera: ${mode.toUpperCase()}`, 'info', 1400);
        break;
      }
      case 'flaps': {
        if (this.state !== 'flying') return;
        this.flight.flaps = (this.flight.flaps + 1) % this.flight.p.flaps.length;
        this.audio.playClick();
        this.hud.showBanner(`Flaps ${this.flight.flapLabel}`, 'info', 1500);
        break;
      }
      case 'pause':
        if (this.state === 'flying') this.pause();
        else if (this.state === 'paused') this.resume();
        break;
      case 'restart':
        if (this.state === 'flying' || this.state === 'paused' || this.state === 'crashed') this.restart();
        break;
      case 'mute':
        this.settings.sound = !this.settings.sound;
        saveSettings(this.settings);
        this.audio.setMuted(!this.settings.sound);
        this.menu.sync();
        this.hud.showBanner(this.settings.sound ? 'Sound on' : 'Sound muted', 'info', 1200);
        break;
      case 'throttle-delta':
        if (this.state === 'flying') this.controls.adjustThrottle(payload);
        break;
      case 'help':
        if (this.state === 'flying') this.pause();
        this.menu.openHelp(this.state === 'paused' ? 'pause' : 'menu');
        break;
      default:
        break;
    }
  }

  applySetting(key, value) {
    if (key === 'sound') {
      this.audio.setMuted(!value);
      if (value) this.audio.init();
    }
    if (key === 'wind') {
      this.flight.windEnabled = value;
    }
    if (key === 'quality') {
      this.renderer.setPixelRatio(
        Math.min(window.devicePixelRatio || 1, value === 'low' ? Math.min(1.5, pixelRatioCap()) : pixelRatioCap())
      );
      this.onResize();
    }
    if (key === 'airStyle') this.applyAirStyle();
    if (key === 'touch') this.updateTouchVisibility();
    if (key === 'sensitivity') this.controls.settings = this.settings;
  }

  updateTouchVisibility() {
    const touchMode = this.settings.touch;
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const show = touchMode === 'on' || (touchMode === 'auto' && coarse);
    const active = show && this.state === 'flying';
    document.getElementById('touch-ui').classList.toggle('hidden', !active);
    document.getElementById('app').classList.toggle('touch', show);
  }

  updateBestTimeLabel() {
    const best = parseFloat(localStorage.getItem('skyward.bestRingTime') || '0');
    this.menu.setBestTime(
      best > 0 ? `Best course: ${fmtTime(best)}` : 'No course recorded yet'
    );
  }

  /* -------------------------------------------------------------- frame -- */
  tick() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const time = this.clock.elapsedTime;

    if (this.world) this.world.update(time);

    if (this.state === 'menu') {
      this.updateMenuScene(dt);
    } else if (this.state === 'flying') {
      this.updateFlight(dt, time);
    } else if (this.state === 'paused') {
      this.renderHud();
    }

    this.updateAircraftVisual(dt);
    this.renderer.render(this.scene, this.camera);
  }

  updateMenuScene(dt) {
    this.rig.updateMenu(dt, this._tmpVec.set(0, RUNWAY_ELEVATION + 55, 0), 720);
    // Idle propeller (jets have none — their nozzles glow once throttled up).
    if (this.aircraft.prop) this.aircraft.prop.rotation.z += dt * 1.2;
    this.updateShadow();
  }

  updateFlight(dt, time) {
    this.controls.keyboardThrottle(dt);
    const command = this.controls.poll();

    const prevPos = this.flight.position.clone();
    this.flight.update(dt, command, this.settings.quality === 'low' ? 0.5 : 1);

    // Timer starts when the wheels leave the runway.
    if (this.wasOnGround && !this.flight.onGround) {
      this.timerRunning = true;
      if (!this.airborneAnnounced) {
        this.airborneAnnounced = true;
        this.hud.showBanner('Airborne', 'success', 1800);
      }
    }
    // Re-arm the touchdown report whenever the wheels leave the ground.
    if (!this.flight.onGround) this.landingHandled = false;
    this.wasOnGround = this.flight.onGround;
    if (this.timerRunning) this.elapsed += dt;

    // Gates.
    if (this.mode === 'rings') {
      const result = this.rings.update(dt, this.flight.position, time);
      if (result >= 0) {
        this.audio.playRing();
        this.hud.showBanner(`Gate ${this.rings.passed} / ${this.rings.rings.length}`, 'success', 1600);
        this.rig.addShake(0.25);
        if (this.rings.completed) {
          this.hud.showBanner('Course complete — land at the aerodrome', 'success', 4200);
        }
      } else if (result === -2) {
        this.hud.showBanner('Gate missed', 'warn', 1600);
      }
    }

    // Guns, bandits, damage.
    if (this.mode === 'combat' && this.combat) {
      const total = this.combat.enemies.length;
      const ev = this.combat.update(dt, this.flight, { firing: command.firing, time });
      if (ev.fired) this.rig.addShake(0.05);
      if (ev.hitsTaken) this.rig.addShake(0.4);
      if (ev.kills) {
        this.rig.addShake(0.55);
        this.hud.showBanner(`Bandit down — ${this.combat.kills} / ${total}`, 'success', 1500);
      }
      if (ev.destroyed) this.flight.crash('Shot down');
      if (ev.won) this.onCombatWin();
    }

    // Camera, audio, HUD.
    this.rig.update(dt, this.flight);
    if (this.flight.stallSeverity > 0.15) this.rig.addShake(this.flight.stallSeverity * dt * 2.2);

    this.audio.update(
      this.flight.rpm,
      this.flight.throttle,
      this.flight.airspeed,
      this.flight.stalled,
      this.flight.onGround
    );

    this.renderHud(dt);
    this.updateShadow();

    // Events.
    if (this.flight.landingQuality && !this.landingHandled) {
      this.landingHandled = true;
      this.onTouchdown();
    }
    if (this.flight.crashed && !this.crashHandled) {
      this.crashHandled = true;
      this.onCrash();
    }
  }

  renderHud(dt = 0.016) {
    const f = this.flight;
    const ground = surfaceHeight(f.position.x, f.position.z);
    const agl = Math.max(0, f.position.y - ground - WHEEL_HEIGHT);
    const vsiFpm = f.velocity.y * FPM;
    const groundSpeed = Math.hypot(f.velocity.x, f.velocity.z);

    const mission = this.buildMission(f);
    const pullUp = !f.onGround && agl < 45 && f.velocity.y < -3 && !f.crashed;

    this.hud.update({
      airspeedKt: f.airspeed * KT,
      altitudeFt: f.position.y * FT,
      vsiFpm,
      pitchDeg: f.pitchAngle / DEG,
      bankDeg: f.bankAngle / DEG,
      heading: f.heading,
      throttle: f.throttle,
      flapsLabel: f.flapLabel,
      gLoad: f.gLoad,
      aglFt: agl * FT,
      stalled: f.stalled,
      pullUp,
      overspeed: f.airspeed * KT > f.vneKt,
      onGround: f.onGround,
      groundSpeedKt: groundSpeed * KT,
      braking: f.brake > 0.05,
      viewLabel: `CAM ${this.rig.mode.toUpperCase()}`,
      windLabel: `WIND ${Math.round(f.wind.length() * KT)} kt`,
      mission,
    }, dt);
  }

  buildMission(f) {
    if (this.mode === 'combat' && this.combat) return this.combat.mission(fmtTime(this.elapsed));
    if (this.mode !== 'rings') return null;

    const total = this.rings.rings.length;
    const status = this.rings.getStatus(f.position);
    let nextText;
    if (status.complete) {
      const dist = Math.hypot(f.position.x, f.position.z) / 1000;
      nextText = `Field · ${dist.toFixed(1)} km`;
    } else {
      const rel = ((status.bearing - f.heading + 540) % 360) - 180;
      nextText = `<span class="mission-arrow" style="transform:rotate(${rel}deg)">▲</span> ${(status.distance / 1000).toFixed(1)} km`;
    }

    return {
      title: this.rings.completed ? 'Return to field' : 'Ring course',
      timerText: fmtTime(this.elapsed),
      progressText: `Gate ${Math.min(this.rings.passed, total)} / ${total}`,
      nextText,
      progressPct: (this.rings.passed / total) * 100,
    };
  }

  updateAircraftVisual(dt) {
    if (!this.aircraft) return;
    this.aircraft.group.position.copy(this.flight.position);
    this.aircraft.group.quaternion.copy(this.flight.quaternion);
    animateAircraft(this.aircraft, this.flight, dt, this.rig.mode);

    // Nav lights blink slowly; strobe flashes.
    const t = this.clock.elapsedTime;
    this.aircraft.strobe.visible = t % 1.2 < 0.08;
  }

  updateShadow() {
    if (!this.shadowGroup) return;
    const p = this.flight.position;
    const ground = surfaceHeight(p.x, p.z);
    const agl = Math.max(0, p.y - ground);
    this.shadowGroup.position.set(p.x, ground + 0.15, p.z);
    this.shadowGroup.rotation.y = -this.flight.heading * DEG;

    const scale = clamp(1 + agl / 220, 1, 2.4);
    this.aircraft.shadow.scale.set(scale, scale, 1);
    this.aircraft.shadow.material.opacity = clamp(0.5 - agl / 900, 0.03, 0.5);
  }

  onTouchdown() {
    const q = this.flight.landingQuality;
    const smooth = q.vs > -1.6;
    this.audio.playTouchdown(smooth);
    this.rig.addShake(smooth ? 0.35 : 0.8);

    if (this.mode === 'rings' && this.rings.completed) {
      this.completeCourse(q);
      return;
    }

    if (this.mode === 'rings' && !this.rings.completed) {
      this.hud.showBanner(
        `Touchdown · ${this.rings.passed}/${this.rings.rings.length} gates — back to the air`,
        'warn',
        2600
      );
    } else {
      this.hud.showBanner(
        `${q.text} · ${Math.round(q.speedKt)} kt · ${Math.round(-q.vs * FPM)} fpm`,
        'success',
        3200
      );
    }
  }

  completeCourse(q) {
    this.state = 'landed';
    this.controls.enabled = false;
    this.audio.playSuccess();
    document.getElementById('touch-ui').classList.add('hidden');

    const timeBonus = Math.max(0, 300 - Math.floor(this.elapsed) * 2);
    const score = this.rings.rings.length * 100 + timeBonus;

    const best = parseFloat(localStorage.getItem('skyward.bestRingTime') || '0');
    const isBest = !best || this.elapsed < best;
    if (isBest) localStorage.setItem('skyward.bestRingTime', String(this.elapsed));
    this.updateBestTimeLabel();

    this.menu.showResult({
      success: true,
      icon: '★',
      title: 'Course complete',
      sub: isBest
        ? 'New personal best — all gates cleared and a landing to finish.'
        : 'All gates cleared and back on the ground in one piece.',
      stats: [
        { label: 'Flight time', value: fmtTime(this.elapsed) },
        { label: 'Gates', value: `${this.rings.rings.length} / ${this.rings.rings.length}` },
        { label: 'Landing', value: `${Math.round(-q.vs * FPM)} fpm` },
        { label: 'Score', value: String(score) },
      ],
    });
  }

  onCombatWin() {
    this.state = 'landed';
    this.controls.enabled = false;
    this.audio.playSuccess();
    document.getElementById('touch-ui').classList.add('hidden');

    const hull = Math.round(this.combat.health);
    this.menu.showResult({
      success: true,
      icon: '★',
      title: 'Patrol complete',
      sub: `All six bandits down with ${hull}% of the airframe still attached.`,
      stats: [
        { label: 'Flight time', value: fmtTime(this.elapsed) },
        { label: 'Bandits', value: `${this.combat.kills} / ${this.combat.enemies.length}` },
        { label: 'Hull', value: `${hull}%` },
        { label: 'Ammo left', value: String(this.combat.ammo) },
      ],
    });
  }

  onCrash() {
    this.state = 'crashed';
    this.controls.enabled = false;
    this.audio.playCrash();
    this.rig.addShake(1.6);
    document.getElementById('touch-ui').classList.add('hidden');

    const f = this.flight;
    const stats = [
      { label: 'Reason', value: f.crashReason || 'Impact' },
      { label: 'Airspeed', value: `${Math.round((f.impactAirspeed || f.airspeed) * KT)} kt` },
      { label: 'Impact rate', value: `${Math.round((f.impactSpeed || 0) * FPM)} fpm` },
    ];
    if (this.mode === 'rings') stats.push({ label: 'Gates', value: `${this.rings.passed} / ${this.rings.rings.length}` });
    if (this.mode === 'combat' && this.combat) {
      stats.push({ label: 'Bandits down', value: `${this.combat.kills} / ${this.combat.enemies.length}` });
    }

    setTimeout(() => {
      if (this.state !== 'crashed') return;
      this.menu.showResult({
        success: false,
        icon: '✕',
        title: 'Crash',
        sub: "The airframe didn't survive that one. Watch your sink rate on approach — anything past 500 ft/min is going to hurt.",
        stats,
      });
    }, 750);
  }

  /* --------------------------------------------------------- flight data -- */
  get telemetry() {
    const f = this.flight;
    return {
      altitudeFt: f.position.y * FT,
      airspeedKt: f.airspeed * KT,
      heading: f.heading,
    };
  }
}
