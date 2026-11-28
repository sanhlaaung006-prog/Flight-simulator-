/**
 * Three candidate looks for the same airframe. Nothing here is imported by the
 * game; this is a comparison harness.
 *
 *   sculpted — PBR with an environment map, panel-line textures, soft sun shadow
 *   cel      — flat toon bands with ink outlines, poster-flat background
 *   neon     — dark holographic: glowing edge lines, grid floor, bloom
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { panelTexture, skyEnvironment } from './airframe.js';

const lerp = (a, b, t) => a + (b - a) * t;

/** Vertical gradient as a screen-space background. */
function gradientBackground(top, bottom) {
  const c = document.createElement('canvas');
  c.width = 8; c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, top);
  grad.addColorStop(1, bottom);
  g.fillStyle = grad;
  g.fillRect(0, 0, 8, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function assignMaterials(model, table) {
  model.group.traverse((o) => {
    if (!o.isMesh) return;
    const tag = o.userData.tag;
    if (table[tag]) o.material = table[tag];
  });
}

/** Steps of toon shading, as a 1D texture. */
function toonRamp(steps = [0.35, 0.62, 1.0]) {
  const data = new Uint8Array(steps.length * 4);
  steps.forEach((v, i) => {
    const c = Math.round(v * 255);
    data.set([c, c, c, 255], i * 4);
  });
  const tex = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Inverted-hull outline: the same geometry pushed out along its normals. */
function outlineFor(geometry, thickness, color, opacity = 1) {
  const geo = geometry.clone();
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  for (let i = 0; i < pos.count; i += 1) {
    pos.setXYZ(
      i,
      pos.getX(i) + nrm.getX(i) * thickness,
      pos.getY(i) + nrm.getY(i) * thickness,
      pos.getZ(i) + nrm.getZ(i) * thickness,
    );
  }
  pos.needsUpdate = true;
  const mat = new THREE.MeshBasicMaterial({
    color, side: THREE.BackSide, transparent: opacity < 1, opacity,
  });
  return new THREE.Mesh(geo, mat);
}

function softShadowTexture() {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(s / 2, s / 2, 4, s / 2, s / 2, s / 2);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0.22)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ================================================================ sculpted == */

function sculpted({ renderer, scene, camera, model, spec }) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const env = skyEnvironment(renderer);
  scene.environment = env;
  scene.background = gradientBackground('#7fb3e0', '#dfe9f2');
  scene.fog = new THREE.Fog(0xcfdcea, 120, 420);

  const sun = new THREE.DirectionalLight(0xfff6e8, 3.1);
  sun.position.set(30, 40, -26);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const d = 22;
  Object.assign(sun.shadow.camera, { left: -d, right: d, top: d, bottom: -d, near: 1, far: 160 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.045;
  scene.add(sun);

  scene.add(new THREE.HemisphereLight(0xbcd8f2, 0x4a5540, 0.85));
  const rim = new THREE.DirectionalLight(0x9dc4ff, 0.7);
  rim.position.set(-26, 12, 22);
  scene.add(rim);

  // ground well below, so the shadow reads as altitude
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(300, 64),
    new THREE.MeshStandardMaterial({ color: 0x5b6b48, roughness: 0.95, metalness: 0 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -26;
  ground.receiveShadow = true;
  scene.add(ground);

  const tex = panelTexture({ base: '#c3ccd6' });
  tex.repeat.set(2.2, 1.1);

  const paint = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(spec.paint).lerp(new THREE.Color(0xffffff), 0.35),
    map: tex,
    roughness: 0.42,
    metalness: 0.28,
    clearcoat: 0.55,
    clearcoatRoughness: 0.32,
    envMapIntensity: 1.15,
  });
  const panel = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(spec.paint).multiplyScalar(0.78),
    roughness: 0.5, metalness: 0.22, clearcoat: 0.3, envMapIntensity: 0.9,
  });
  const canopy = new THREE.MeshPhysicalMaterial({
    color: 0x2a4257, roughness: 0.06, metalness: 0.15,
    clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.9,
    transparent: true, opacity: 0.92,
  });
  const metal = new THREE.MeshStandardMaterial({
    color: 0x9aa4ae, roughness: 0.34, metalness: 0.92, envMapIntensity: 1.2,
  });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1b2026, roughness: 0.8, metalness: 0.3 });
  const nozzle = new THREE.MeshStandardMaterial({
    color: 0x3a4048, roughness: 0.42, metalness: 0.95, envMapIntensity: 1.4,
  });

  assignMaterials(model, { hull: paint, panel, canopy, frame: metal, metal, dark, nozzle });

  model.group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });

  // tarmac shadow: a real one from the sun, plus a faint blob for lift
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(spec.span * 1.5, spec.span * 1.5),
    new THREE.MeshBasicMaterial({ map: softShadowTexture(), transparent: true, opacity: 0.5, depthWrite: false }),
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = -25.8;
  scene.add(blob);

  let t = 0;
  return {
    update(dt) {
      t += dt;
      // slow, cinematic yaw so the silhouette reads
      model.group.rotation.y = Math.sin(t * 0.18) * 0.55 + 0.45;
    },
  };
}

/* ===================================================================== cel == */

function cel({ renderer, scene, camera, model, spec }) {
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = false;

  scene.background = new THREE.Color(0xe4eef7);
  scene.fog = null;

  const sun = new THREE.DirectionalLight(0xffffff, 2.6);
  sun.position.set(26, 36, -20);
  scene.add(sun);
  scene.add(new THREE.AmbientLight(0xffffff, 0.22));
  scene.add(new THREE.HemisphereLight(0xffffff, 0xa8bccc, 0.55));
  const fill = new THREE.DirectionalLight(0xdfeaf6, 0.9);
  fill.position.set(-24, 6, 18);
  scene.add(fill);

  const ramp = toonRamp([0.74, 0.87, 0.96, 1.0]);
  const base = new THREE.Color(spec.paint);
  const body = new THREE.MeshToonMaterial({ color: base.clone().lerp(new THREE.Color(0xffffff), 0.12), gradientMap: ramp });
  const panel = new THREE.MeshToonMaterial({ color: base.clone().multiplyScalar(0.8), gradientMap: ramp });
  const canopy = new THREE.MeshToonMaterial({ color: 0x33556e, gradientMap: ramp });
  const metal = new THREE.MeshToonMaterial({ color: 0xb9c3cd, gradientMap: ramp });
  const dark = new THREE.MeshToonMaterial({ color: 0x20262e, gradientMap: ramp });
  const nozzle = new THREE.MeshToonMaterial({ color: 0x4b535c, gradientMap: ramp });

  assignMaterials(model, { hull: body, panel, canopy, frame: metal, metal, dark, nozzle });

  // ink outlines, built from the same geometry
  const ink = 0x16202b;
  const outlines = new THREE.Group();
  model.group.traverse((o) => {
    if (!o.isMesh) return;
    const tag = o.userData.tag;
    if (tag === 'plume' || tag === 'light' || tag === 'glow') return;
    const thick = tag === 'canopy' ? 0.018 : 0.028;
    const shell = outlineFor(o.geometry, thick, ink);
    shell.position.copy(o.position);
    shell.rotation.copy(o.rotation);
    shell.scale.copy(o.scale);
    outlines.add(shell);
  });
  model.group.add(outlines);

  // poster shadow: one flat ellipse, no lighting required
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(spec.span * 1.35, spec.span * 0.9),
    new THREE.MeshBasicMaterial({ map: softShadowTexture(), transparent: true, opacity: 0.32, depthWrite: false, color: 0x2b3a49 }),
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.set(0, -1.6, 1.0);
  scene.add(blob);

  let t = 0;
  return {
    update(dt) {
      t += dt;
      model.group.rotation.y = Math.sin(t * 0.18) * 0.55 + 0.45;
    },
  };
}

/* ==================================================================== neon == */

function neon({ renderer, scene, camera, model, spec }) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = false;

  scene.background = new THREE.Color(0x050b14);
  scene.fog = new THREE.Fog(0x050b14, 40, 150);

  const env = skyEnvironment(renderer, { top: 0x061020, horizon: 0x123a55, ground: 0x02060c });
  scene.environment = env;

  scene.add(new THREE.HemisphereLight(0x2b7fa8, 0x03070c, 1.1));
  const key = new THREE.DirectionalLight(0x7fd8ff, 2.2);
  key.position.set(20, 26, 14);
  scene.add(key);
  const accent = new THREE.PointLight(0xff7a3c, 26, 40);
  accent.position.set(0, 1.2, 12);
  scene.add(accent);
  const rimBack = new THREE.DirectionalLight(0x49e2ff, 1.6);
  rimBack.position.set(-18, 14, 22);
  scene.add(rimBack);

  // grid floor
  const grid = new THREE.GridHelper(320, 64, 0x1f6f8f, 0x0e3446);
  grid.position.y = -14;
  grid.material.transparent = true;
  grid.material.opacity = 0.55;
  scene.add(grid);

  const hull = new THREE.MeshStandardMaterial({
    color: 0x14212f, roughness: 0.32, metalness: 0.85,
    emissive: 0x061520, envMapIntensity: 1.4,
  });
  const panel = new THREE.MeshStandardMaterial({
    color: 0x0a1420, roughness: 0.4, metalness: 0.8, emissive: 0x05121c,
  });
  const canopy = new THREE.MeshStandardMaterial({
    color: 0x0a2436, roughness: 0.08, metalness: 0.4,
    emissive: 0x1d5f7d, emissiveIntensity: 0.9,
  });
  const metal = new THREE.MeshStandardMaterial({
    color: 0x16323f, roughness: 0.3, metalness: 0.95,
    emissive: 0x1d6a86, emissiveIntensity: 0.55,
  });
  const dark = new THREE.MeshStandardMaterial({ color: 0x04080d, roughness: 0.9, metalness: 0.4 });
  const nozzle = new THREE.MeshStandardMaterial({
    color: 0x0d1a22, roughness: 0.35, metalness: 0.9,
    emissive: 0xff6a2a, emissiveIntensity: 1.6,
  });

  assignMaterials(model, { hull, panel, canopy, frame: metal, metal, dark, nozzle });

  // glowing wireframe over every surface: the signature of this look
  const lineMat = new THREE.LineBasicMaterial({
    color: 0x49e2ff, transparent: true, opacity: 0.5,
  });
  const edges = new THREE.Group();
  model.group.traverse((o) => {
    if (!o.isMesh) return;
    const tag = o.userData.tag;
    if (!['hull', 'panel', 'canopy', 'frame', 'metal', 'nozzle'].includes(tag)) return;
    const eg = new THREE.EdgesGeometry(o.geometry, 24);
    const lines = new THREE.LineSegments(eg, lineMat);
    lines.position.copy(o.position);
    lines.rotation.copy(o.rotation);
    lines.scale.copy(o.scale);
    edges.add(lines);
  });
  model.group.add(edges);

  // plume and cans get brighter in this look
  model.group.traverse((o) => {
    if (o.userData.tag === 'plume') { o.material.opacity = 0.55; o.material.color.setHex(0x5ad9ff); }
    if (o.userData.tag === 'glow') { o.material.color.setHex(0x5ad9ff); o.material.opacity = 0.85; }
  });

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(
    new THREE.Vector2(renderer.domElement.width, renderer.domElement.height),
    0.85, 0.7, 0.55,
  );
  composer.addPass(bloom);
  composer.setSize(renderer.domElement.width, renderer.domElement.height);

  let t = 0;
  return {
    post: composer,
    update(dt) {
      t += dt;
      model.group.rotation.y = Math.sin(t * 0.18) * 0.55 + 0.45;
      bloom.strength = 0.8 + Math.sin(t * 1.7) * 0.08;
    },
    resize(w, h) { composer.setSize(w, h); bloom.resolution.set(w, h); },
  };
}

export const STYLES = {
  sculpted: {
    name: 'Sculpted',
    tagline: 'PBR, environment reflections, panel lines, sun shadows',
    build: sculpted,
  },
  cel: {
    name: 'Ink',
    tagline: 'Toon bands, ink outlines, flat poster background',
    build: cel,
  },
  neon: {
    name: 'Hologram',
    tagline: 'Dark hull, glowing edges, grid floor, bloom',
    build: neon,
  },
};
