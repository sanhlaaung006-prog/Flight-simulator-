/**
 * Aircraft render styles.
 *
 * One airframe, three looks, chosen in Settings:
 *
 *   realistic — the PBR palette the airframes are built with, plus an
 *               environment map so metal and canopy actually reflect a sky
 *   ink       — stepped toon bands over the same colours, with ink outlines
 *   hologram  — dark hull, glowing edge lines, hot nozzles
 *
 * The style is applied to the model's meshes in place: originals are cached so
 * switching back costs nothing, and shapes/liveries are preserved because the
 * toon and hologram materials take their base colour from the material they
 * replace.
 */
import * as THREE from 'three';
import { skyEnvironment } from '../aircraft/airframe.js';

export const AIR_STYLES = ['realistic', 'ink', 'hologram'];

export const AIR_STYLE_LABELS = {
  realistic: 'Realistic',
  ink: 'Ink',
  hologram: 'Hologram',
};

const SKIP_TAGS = new Set(['light', 'plume', 'glow']);

let envTexture = null;
let toonRampTexture = null;

const TOON_VERT = `
varying vec3 vWorldNormal;
void main() {
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const TOON_FRAG = `
uniform vec3 uSunDir;
uniform vec3 uBase;
uniform vec3 uShade;
varying vec3 vWorldNormal;
void main() {
  vec3 n = normalize(vWorldNormal);
  float d = dot(n, normalize(uSunDir));
  vec3 c = d > 0.42 ? uBase : (d > -0.02 ? mix(uShade, uBase, 0.45) : uShade);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

// Cel shading that ignores the scene's light intensity: using MeshToonMaterial
// here just clips to white under the game's sun.
function celMaterial(base, sunDir) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: sunDir.clone() },
      uBase: { value: base.clone().lerp(new THREE.Color(0xffffff), 0.10) },
      uShade: { value: base.clone().multiplyScalar(0.52) },
    },
    vertexShader: TOON_VERT,
    fragmentShader: TOON_FRAG,
    side: THREE.FrontSide,
  });
}

/** Direction towards the scene's sun, so cel bands agree with the terrain. */
function sunDirection(scene) {
  if (!scene) return new THREE.Vector3(0.4, 0.8, 0.2).normalize();
  let sun = null;
  scene.traverse((o) => { if (!sun && o.isDirectionalLight) sun = o; });
  if (!sun) return new THREE.Vector3(0.4, 0.8, 0.2).normalize();
  const dir = new THREE.Vector3().subVectors(sun.position, sun.target?.position || new THREE.Vector3());
  return dir.lengthSq() ? dir.normalize() : new THREE.Vector3(0.4, 0.8, 0.2).normalize();
}

function ramp() {
  if (toonRampTexture) return toonRampTexture;
  const steps = [0.56, 0.72, 0.86, 0.96];
  const data = new Uint8Array(steps.length * 4);
  steps.forEach((v, i) => {
    const c = Math.round(v * 255);
    data.set([c, c, c, 255], i * 4);
  });
  const tex = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  toonRampTexture = tex;
  return tex;
}

/** Sky environment for reflections; built once per renderer. */
function environment(renderer) {
  if (!renderer) return null;
  if (!envTexture) envTexture = skyEnvironment(renderer, {
    top: 0x2f6fb4, horizon: 0xdfe9f3, ground: 0x59653f,
  });
  return envTexture;
}

/** Transform of `mesh` relative to the aircraft root, parents included. */
function relativeMatrix(model, mesh) {
  model.group.updateWorldMatrix(true, false);
  mesh.updateWorldMatrix(true, false);
  const inv = model.group.matrixWorld.clone().invert();
  return inv.multiply(mesh.matrixWorld);
}

function addOverlay(model, mesh, object) {
  object.matrixAutoUpdate = false;
  object.matrix.copy(relativeMatrix(model, mesh));
  object.matrixWorldNeedsUpdate = true;
  model.group.add(object);
}

function outlineFor(mesh, thickness) {
  const geo = mesh.geometry.clone();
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
  geo.computeVertexNormals();
  const mat = new THREE.MeshBasicMaterial({ color: 0x18222c, side: THREE.BackSide });
  return new THREE.Mesh(geo, mat);
}

function edgeLinesFor(mesh, material) {
  const geo = new THREE.EdgesGeometry(mesh.geometry, 26);
  return new THREE.LineSegments(geo, material);
}

/**
 * Parts whose own transform changes every frame (prop, control surfaces). Their
 * materials can be swapped, but a baked outline would stay behind while they
 * move, so they get no overlay.
 */
function animatedSet(model) {
  const set = new Set();
  for (const key of ['prop', 'propDisc', 'aileronL', 'aileronR', 'flapL', 'flapR', 'elevator', 'rudder']) {
    const part = model[key];
    if (!part) continue;
    part.traverse ? part.traverse((o) => set.add(o)) : set.add(part);
    set.add(part);
  }
  return set;
}

function baseColour(mesh) {
  const c = mesh.material?.color;
  return c ? c.clone() : new THREE.Color(0x9aa6b4);
}

/** Undo any previous style, restoring the materials the airframe shipped with. */
export function restoreAirStyle(model) {
  const state = model?.group?.userData?.airStyleState;
  if (!state) return;
  for (const [mesh, material] of state.materials) mesh.material = material;
  for (const item of state.specials || []) {
    item.mat.color.setHex(item.color);
    item.mat.opacity = item.opacity;
    item.mat.blending = item.blending;
  }
  if (state.overlay) {
    model.group.remove(state.overlay);
    state.overlay.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  }
  model.group.userData.airStyleState = null;
}

export function applyAirStyle(model, style = 'realistic', { renderer, scene } = {}) {
  if (!model?.group) return;
  restoreAirStyle(model);

  if (style === 'realistic') {
    // Reflections are the whole point of this look: without an environment the
    // metals and canopy read as flat grey.
    const env = environment(renderer);
    if (env && scene) scene.environment = env;
    model.group.userData.airStyle = style;
    return;
  }

  const scale = (model.dimensions?.L || 12) / 21.9;
  const overlay = new THREE.Group();
  overlay.name = 'style-overlay';
  const materials = new Map();
  const restore = new Map();
  const specials = [];                       // plume/glow/light materials we tint
  const meshes = [...allMeshes(model)];
  const animated = animatedSet(model);
  const sun = sunDirection(scene);

  const cacheKey = (mesh) => `${mesh.material?.uuid || 'none'}|${mesh.material?.color?.getHexString?.() || ''}`;

  for (const mesh of meshes) {
    if (SKIP_TAGS.has(mesh.userData.tag)) continue;
    const key = cacheKey(mesh);
    let replacement = materials.get(key);

    if (style === 'ink') {
      if (!replacement) {
        const tag = mesh.userData.tag;
        replacement = celMaterial(baseColour(mesh), sun);
        if (tag === 'canopy') {
          replacement.uniforms.uBase.value.setHex(0x2f4f68);
          replacement.uniforms.uShade.value.setHex(0x1b3040);
        }
        materials.set(key, replacement);
      }
      restore.set(mesh, mesh.material);
      mesh.material = replacement;
      if (!animated.has(mesh) && mesh.userData.tag !== 'panel') {
        addOverlay(model, mesh, outlineFor(mesh, 0.09 * scale));
      }
    } else if (style === 'hologram') {
      if (!replacement) {
        const tag = mesh.userData.tag;
        const emissive = tag === 'nozzle' ? 0xff6a2a : tag === 'canopy' ? 0x1d5f7d : 0x061520;
        replacement = new THREE.MeshStandardMaterial({
          color: tag === 'dark' ? 0x05090f : 0x14212f,
          roughness: tag === 'canopy' ? 0.08 : 0.34,
          metalness: 0.85,
          emissive: new THREE.Color(emissive),
          emissiveIntensity: tag === 'nozzle' ? 1.6 : 0.9,
        });
        materials.set(key, replacement);
      }
      restore.set(mesh, mesh.material);
      mesh.material = replacement;
      if (!animated.has(mesh)) {
        const lineMat = new THREE.LineBasicMaterial({
          color: 0x49e2ff, transparent: true, opacity: 0.5,
        });
        addOverlay(model, mesh, edgeLinesFor(mesh, lineMat));
      }
    }
  }

  if (style === 'hologram') {
    for (const mesh of meshes) {
      const tag = mesh.userData.tag;
      if (tag !== 'glow' && tag !== 'plume') continue;
      const mat = mesh.material;
      specials.push({
        mat,
        color: mat.color.getHex(),
        opacity: mat.opacity,
        blending: mat.blending,
      });
      mat.color.setHex(0x5ad9ff);
      if (tag === 'plume') {
        mat.blending = THREE.AdditiveBlending;
        mat.opacity = Math.max(0.4, mat.opacity);
      }
    }
  }

  model.group.add(overlay);
  model.group.userData.airStyleState = { materials: restore, overlay, specials };
  model.group.userData.airStyle = style;
}

function* allMeshes(model) {
  const stack = [model.group];
  while (stack.length) {
    const node = stack.pop();
    if (node.isMesh) yield node;
    for (const child of node.children) stack.push(child);
  }
}
