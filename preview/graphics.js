/**
 * Comparison harness: renders the same airframe through any of the candidate
 * looks, side by side, without touching the game.
 *
 *   ?style=sculpted            one look
 *   ?styles=sculpted,cel,neon  side by side
 *   &aircraft=su30|mig29|yak130
 *   &shot=1                    freeze the pose (for screenshots)
 */
import * as THREE from 'three';
import { SPECS, buildAirframe } from './airframe.js';
import { STYLES } from './styles.js';

const params = new URLSearchParams(location.search);
const ids = (params.get('styles') || params.get('style') || 'sculpted,cel,neon')
  .split(',').map((s) => s.trim()).filter((s) => STYLES[s]);
const spec = SPECS[params.get('aircraft') || 'su30'] || SPECS.su30;
const frozen = params.get('shot') === '1';

const stage = document.getElementById('stage');
stage.dataset.count = String(ids.length);
stage.style.gridTemplateColumns = `repeat(${ids.length}, 1fr)`;

const tiles = [];
for (const id of ids) {
  const style = STYLES[id];
  const tile = document.createElement('div');
  tile.className = 'tile';

  const canvas = document.createElement('canvas');
  tile.appendChild(canvas);

  const label = document.createElement('div');
  label.className = 'label';
  label.innerHTML = `<b>${style.name}</b><span>${style.tagline}</span>`;
  tile.appendChild(label);

  stage.appendChild(tile);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.5, 2000);
  const model = buildAirframe(spec);
  scene.add(model.group);

  const L = model.L;
  // Narrow tiles need a little more room, or the wingtips leave the frame.
  const d = ids.length > 1 ? 1.35 : 1.0;
  camera.position.set(L * 0.86 * d, L * 0.34 * d, -L * 1.18 * d);
  camera.lookAt(0, L * 0.01, 0);

  const api = style.build({ renderer, scene, camera, model, spec });
  if (frozen) {
    model.group.rotation.y = 0.52;
    model.group.rotation.z = -0.26;   // a bank reads better than wings-level
    model.group.rotation.x = 0.05;
    api.update = () => {};
  }

  tiles.push({ renderer, scene, camera, model, api, canvas, tile });
}

function resize() {
  for (const t of tiles) {
    const w = t.tile.clientWidth;
    const h = t.tile.clientHeight;
    if (!w || !h) continue;
    t.renderer.setSize(w, h, false);
    t.camera.aspect = w / h;
    t.camera.updateProjectionMatrix();
    t.api.resize?.(w, h);
  }
}
window.addEventListener('resize', resize);
resize();

const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  for (const t of tiles) {
    t.api.update(dt);
    if (t.api.post) t.api.post.render(dt);
    else t.renderer.render(t.scene, t.camera);
  }
  if (!frozen) requestAnimationFrame(frame);
  else window.__previewReady = true;
}
frame();
