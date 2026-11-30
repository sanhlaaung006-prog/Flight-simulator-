import * as THREE from 'three';
import { Engine } from './core/Engine.js';
import { SceneManager } from './core/SceneManager.js';
import { PhysicsBridge } from './physics/PhysicsBridge.js';
import { TouchControls } from './ui/TouchControls.js';
import { MYANMAR_WEAPONS } from './data/myanmarWeapons.js';

// Pre-allocated state objects (zero GC in requestAnimationFrame)
const _vehiclePos = new THREE.Vector3(0, 2, 0);
const _vehicleQuat = new THREE.Quaternion();
const _telemetry = { airspeed: 0, altitude: 0, verticalSpeed: 0 };

async function bootstrap() {
  const container = document.getElementById('app');
  const engine = new Engine(container);
  await engine.init();

  const sceneManager = new SceneManager(engine);
  sceneManager.initEnvironment();

  const physics = new PhysicsBridge();
  await physics.init();

  const controls = new TouchControls();

  const hudSpd = document.getElementById('hud-spd');
  const hudAlt = document.getElementById('hud-alt');
  const hudVs = document.getElementById('hud-vs');
  let hudTimer = 0;

  engine.onUpdate = (dt) => {
    physics.setInputs(
      controls.throttle,
      controls.pitch,
      controls.roll,
      controls.yaw
    );
    physics.sync(_vehiclePos, _vehicleQuat, _telemetry);
    sceneManager.updateCameraAndShadow(_vehiclePos, _vehicleQuat);

    // Update DOM HUD at 10Hz to avoid layout thrashing
    hudTimer += dt;
    if (hudTimer >= 0.1) {
      hudTimer = 0;
      hudSpd.textContent = _telemetry.airspeed.toFixed(1);
      hudAlt.textContent = _telemetry.altitude.toFixed(1);
      hudVs.textContent = _telemetry.verticalSpeed.toFixed(1);
    }
  };

  // Settings Modal Wiring
  const modal = document.getElementById('settings-modal');
  document.getElementById('settings-btn').addEventListener('click', () => {
    modal.classList.add('open');
  });
  document.getElementById('btn-close').addEventListener('click', () => {
    modal.classList.remove('open');
  });
  document.getElementById('btn-reset').addEventListener('click', () => {
    physics.reset();
    modal.classList.remove('open');
  });

  document.getElementById('opt-vehicle').addEventListener('change', (e) => {
    const mode = e.target.value;
    physics.setMode(mode);
    sceneManager.createPlaceholderVehicle(mode);
  });

  document.getElementById('opt-camera').addEventListener('change', (e) => {
    sceneManager.setCameraMode(e.target.value);
  });

  document.getElementById('opt-controls').addEventListener('change', (e) => {
    controls.setControlMode(e.target.value);
  });

  document.getElementById('opt-glb').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) {
      await sceneManager.loadGLBFromFile(file);
      modal.classList.remove('open');
    }
  });

  // Populate 30 Myanmar Weapons Armory
  const weaponSelect = document.getElementById('opt-weapon');
  for (const w of MYANMAR_WEAPONS) {
    const opt = document.createElement('option');
    opt.value = w.id;
    opt.textContent = `${w.name} (${w.caliber})`;
    weaponSelect.appendChild(opt);
  }
  weaponSelect.addEventListener('change', (e) => {
    const w = MYANMAR_WEAPONS.find((item) => item.id === e.target.value);
    if (w) {
      sceneManager.showWeaponPreview(w);
      modal.classList.remove('open');
    } else {
      sceneManager.createPlaceholderVehicle(document.getElementById('opt-vehicle').value);
    }
  });

  // In-app 3D Angle PNG Capture
  document.getElementById('btn-capture').addEventListener('click', () => {
    engine.renderer.render(engine.scene, engine.camera);
    const dataUrl = engine.renderer.domElement.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `flight-sim-3d-${Date.now()}.png`;
    a.click();
  });
}

bootstrap();
