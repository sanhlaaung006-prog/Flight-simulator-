import * as THREE from 'three';
import {
  terrainHeight,
  terrainColor,
  terrainNormal,
  surfaceHeight,
  onRunway,
  WORLD_SIZE,
  WATER_LEVEL,
  RUNWAY_ELEVATION,
  RUNWAY_LENGTH,
  RUNWAY_WIDTH,
} from './terrain.js';
import { valueNoise, clamp, smoothstep } from '../core/noise.js';

const SUN_DIR = new THREE.Vector3(-0.42, 0.55, 0.72).normalize();

export function createWorld(scene, quality = 'high') {
  const isLow = quality === 'low';

  const sun = new THREE.DirectionalLight(0xfff3dd, 3.3);
  sun.position.copy(SUN_DIR).multiplyScalar(4000);
  sun.castShadow = false;
  scene.add(sun);

  const hemi = new THREE.HemisphereLight(0xbcd8ff, 0x4a4636, 1.15);
  scene.add(hemi);

  const ambient = new THREE.AmbientLight(0xffffff, 0.14);
  scene.add(ambient);

  // Fog colour is tuned to match the sky's horizon haze so the far edge of the
  // terrain dissolves into the sky instead of ending on a hard line.
  scene.fog = new THREE.Fog(0x9fbcd6, 3500, 11000);

  const sky = createSky(SUN_DIR);
  scene.add(sky);

  const terrain = createTerrain(isLow ? 170 : 280);
  scene.add(terrain);

  const water = createWater();
  scene.add(water);

  const aerodrome = createAerodrome();
  scene.add(aerodrome);

  const forest = createForest(isLow ? 2200 : 6200, isLow);
  scene.add(forest);

  const clouds = createClouds(isLow ? 26 : 54);
  scene.add(clouds);

  return {
    sun,
    hemi,
    sky,
    terrain,
    water,
    aerodrome,
    forest,
    clouds,
    sunDirection: SUN_DIR.clone(),
    heightAt: surfaceHeight,
    update(time) {
      // Gentle water shimmer via vertex-less normal offset is too costly;
      // instead drift the water's colour slightly with the sun angle.
      water.material.opacity = 0.88 + Math.sin(time * 0.35) * 0.02;
      clouds.position.x = Math.sin(time * 0.004) * 180;
      clouds.position.z = Math.cos(time * 0.003) * 150;
    },
  };
}

/* ------------------------------------------------------------------ sky --- */
function createSky(sunDir) {
  const uniforms = {
    topColor: { value: new THREE.Color(0x1d5aa8) },
    midColor: { value: new THREE.Color(0x5f9bd6) },
    bottomColor: { value: new THREE.Color(0xa6c6e2) },
    sunDir: { value: sunDir.clone() },
    sunColor: { value: new THREE.Color(0xfff4d6) },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vDir = normalize(world.xyz - cameraPosition);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 bottomColor;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      varying vec3 vDir;

      void main() {
        vec3 dir = normalize(vDir);
        float h = clamp(dir.y, -0.2, 1.0);

        vec3 col = mix(bottomColor, midColor, smoothstep(0.0, 0.22, h));
        col = mix(col, topColor, smoothstep(0.18, 0.85, h));

        // Horizon haze
        col = mix(col, vec3(0.62, 0.74, 0.85), pow(1.0 - clamp(h, 0.0, 1.0), 10.0) * 0.55);

        float sd = max(dot(dir, normalize(sunDir)), 0.0);
        col += sunColor * pow(sd, 1800.0) * 12.0;  // sun disc
        col += sunColor * pow(sd, 22.0) * 0.22;    // inner glow
        col += sunColor * pow(sd, 4.0) * 0.06;     // wide glow

        // Below the horizon fades into haze so the dome never shows a hard edge.
        col = mix(vec3(0.60, 0.72, 0.83), col, smoothstep(-0.10, 0.03, dir.y));

        gl_FragColor = vec4(col, 1.0);

        // ShaderMaterial bypasses the renderer's output pipeline, so run the
        // colour through the same tone map + sRGB encode as every other material.
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(14000, 32, 20), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.name = 'sky';
  return mesh;
}

/* -------------------------------------------------------------- terrain --- */
function createTerrain(segments) {
  const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, segments, segments);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const rgb = [0, 0, 0];

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = terrainHeight(x, z);
    pos.setY(i, h);

    const [, ny] = terrainNormal(x, z, 14);
    const slope = Math.acos(clamp(ny, -1, 1));
    terrainColor(x, z, h, slope, rgb);
    colors[i * 3] = rgb[0];
    colors[i * 3 + 1] = rgb[1];
    colors[i * 3 + 2] = rgb[2];
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  // A second, subtle layer of shading breaks up the flat vertex-colour look.
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.0,
    flatShading: false,
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';

  // Conform fog to distance.
  mesh.frustumCulled = false;
  return mesh;
}

/* ---------------------------------------------------------------- water --- */
function createWater() {
  const geo = new THREE.PlaneGeometry(WORLD_SIZE * 3, WORLD_SIZE * 3, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x1d4f70,
    roughness: 0.12,
    metalness: 0.45,
    transparent: true,
    opacity: 0.9,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = WATER_LEVEL - 0.15;
  mesh.name = 'water';
  mesh.receiveShadow = true;
  return mesh;
}

/* ------------------------------------------------------------ aerodrome --- */
function runwayTexture() {
  // 3.2 px per metre, so the markings come out at their real-world size when
  // the texture is mapped onto the 40 m x 1300 m strip.
  const PX = 3.2;
  const w = Math.round(40 * PX);   // 128
  const h = Math.round(1300 * PX); // 4160
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');

  g.fillStyle = '#2b2f36';
  g.fillRect(0, 0, w, h);

  // Asphalt grain.
  for (let i = 0; i < 14000; i++) {
    const v = 30 + Math.random() * 28;
    g.fillStyle = `rgba(${v},${v + 2},${v + 5},0.45)`;
    g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
  }

  // Edge lines: 1 m wide, 2 m in from the pavement edge.
  g.fillStyle = '#e9edf2';
  const edgeInset = 2 * PX;
  const edgeW = 1 * PX;
  g.fillRect(edgeInset, 0, edgeW, h);
  g.fillRect(w - edgeInset - edgeW, 0, edgeW, h);

  // Centreline: 30 m dashes with 20 m gaps.
  const dash = 30 * PX;
  const gap = 20 * PX;
  for (let y = 60 * PX; y < h - 60 * PX; y += dash + gap) {
    g.fillRect(w / 2 - 1.5, y, 3, dash);
  }

  // Threshold piano keys: six 1.8 m bars, 30 m long, either end.
  const barW = 1.8 * PX;
  const barGap = 1.8 * PX;
  const barLen = 30 * PX;
  for (const top of [true, false]) {
    const y0 = top ? 6 * PX : h - 6 * PX - barLen;
    for (let i = 0; i < 6; i++) {
      const x = 4 * PX + i * (barW + barGap);
      g.fillRect(x, y0, barW, barLen);
      g.fillRect(w - 4 * PX - barW - i * (barW + barGap), y0, barW, barLen);
    }
  }

  // AIM-style touchdown zone bars.
  for (const y of [150 * PX, 450 * PX, 750 * PX, h - 150 * PX - 9 * PX, h - 450 * PX - 9 * PX, h - 750 * PX - 9 * PX]) {
    for (const x of [7 * PX, 11 * PX, w - 8 * PX - 1.2 * PX, w - 12 * PX - 1.2 * PX]) {
      g.fillRect(x, y, 1.2 * PX, 9 * PX);
    }
  }

  // Runway designators: 18 m tall, one at each end, upright when read on final.
  const drawNumber = (text, cy, flipped) => {
    g.save();
    g.fillStyle = '#eef2f7';
    g.font = `bold ${Math.round(11 * PX)}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.translate(w / 2, cy);
    if (flipped) g.rotate(Math.PI);
    g.fillText(text, 0, 0);
    g.restore();
  };
  drawNumber('36', 30 * PX + 9 * PX, false);
  drawNumber('18', h - 30 * PX - 9 * PX, true);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function createAerodrome() {
  const group = new THREE.Group();
  group.name = 'aerodrome';

  const runway = new THREE.Mesh(
    new THREE.PlaneGeometry(RUNWAY_WIDTH + 6, RUNWAY_LENGTH),
    new THREE.MeshStandardMaterial({
      map: runwayTexture(),
      roughness: 0.85,
      metalness: 0.02,
    })
  );
  runway.rotation.x = -Math.PI / 2;
  runway.position.set(0, RUNWAY_ELEVATION + 0.06, 0);
  runway.receiveShadow = true;
  group.add(runway);

  // Shoulder / grass blend strip so the asphalt does not float on a seam.
  const apron = new THREE.Mesh(
    new THREE.PlaneGeometry(190, 210),
    new THREE.MeshStandardMaterial({ color: 0x5b5f63, roughness: 0.95 })
  );
  apron.rotation.x = -Math.PI / 2;
  apron.position.set(0, RUNWAY_ELEVATION + 0.03, RUNWAY_LENGTH / 2 - 40);
  group.add(apron);

  // Hangars.
  for (const [i, x] of [70, -70].entries()) {
    const hangar = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(46, 13, 34),
      new THREE.MeshStandardMaterial({ color: 0x8d949c, roughness: 0.75, metalness: 0.25 })
    );
    body.position.y = 6.5;
    hangar.add(body);

    const roof = new THREE.Mesh(
      new THREE.CylinderGeometry(17, 17, 46, 14, 1, false, 0, Math.PI),
      new THREE.MeshStandardMaterial({ color: 0x6f767e, roughness: 0.7, metalness: 0.3 })
    );
    roof.rotation.z = Math.PI / 2;
    roof.position.y = 13;
    roof.scale.set(1, 1, 0.42);
    hangar.add(roof);

    const door = new THREE.Mesh(
      new THREE.BoxGeometry(30, 11, 0.6),
      new THREE.MeshStandardMaterial({ color: 0x3c434b, roughness: 0.6, metalness: 0.4 })
    );
    door.position.set(0, 5.5, 17.2);
    hangar.add(door);

    hangar.position.set(x, RUNWAY_ELEVATION, RUNWAY_LENGTH / 2 - 20 + i * 8);
    group.add(hangar);
  }

  // Control tower.
  const tower = new THREE.Group();
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(4.2, 5.4, 20, 12),
    new THREE.MeshStandardMaterial({ color: 0xcfd4d9, roughness: 0.8 })
  );
  shaft.position.y = 10;
  tower.add(shaft);
  const cab = new THREE.Mesh(
    new THREE.CylinderGeometry(6.4, 5.6, 5.4, 12),
    new THREE.MeshStandardMaterial({ color: 0x2b3d4f, roughness: 0.2, metalness: 0.55 })
  );
  cab.position.y = 22;
  tower.add(cab);
  const cabTop = new THREE.Mesh(
    new THREE.CylinderGeometry(6.8, 6.8, 0.8, 12),
    new THREE.MeshStandardMaterial({ color: 0xe4e8ec, roughness: 0.7 })
  );
  cabTop.position.y = 25.2;
  tower.add(cabTop);
  tower.position.set(-120, RUNWAY_ELEVATION, RUNWAY_LENGTH / 2 - 90);
  group.add(tower);

  // Windsock.
  const sockPole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.14, 9, 6),
    new THREE.MeshStandardMaterial({ color: 0xd0d5da, roughness: 0.6, metalness: 0.4 })
  );
  sockPole.position.set(46, RUNWAY_ELEVATION + 4.5, RUNWAY_LENGTH / 2 - 60);
  group.add(sockPole);
  const sock = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 1.0, 4.2, 10, 1, true),
    new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.85, side: THREE.DoubleSide })
  );
  sock.rotation.z = Math.PI / 2;
  sock.position.set(48.4, RUNWAY_ELEVATION + 8.9, RUNWAY_LENGTH / 2 - 60);
  group.add(sock);
  group.userData.windsock = sock;

  return group;
}

/* --------------------------------------------------------------- forest --- */
function createForest(count, isLow) {
  const group = new THREE.Group();
  group.name = 'forest';

  const geo = new THREE.ConeGeometry(1, 1, 6, 1);
  geo.translate(0, 0.5, 0);

  const matA = new THREE.MeshStandardMaterial({ color: 0x2b4a2e, roughness: 0.95, flatShading: true });
  const matB = new THREE.MeshStandardMaterial({ color: 0x34563a, roughness: 0.95, flatShading: true });
  const matC = new THREE.MeshStandardMaterial({ color: 0x223c26, roughness: 0.95, flatShading: true });

  const meshes = [
    new THREE.InstancedMesh(geo, matA, count),
    new THREE.InstancedMesh(geo, matB, Math.floor(count * 0.6)),
    new THREE.InstancedMesh(geo, matC, Math.floor(count * 0.4)),
  ];
  meshes.forEach((m) => {
    m.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    m.frustumCulled = false;
  });

  const counters = [0, 0, 0];
  const dummy = new THREE.Object3D();
  const span = 3300; // trees live around the aerodrome, not at the map edge
  let attempts = 0;
  const maxAttempts = count * 14;

  while (counters[0] + counters[1] + counters[2] < count * 2 && attempts < maxAttempts) {
    attempts++;
    const angle = Math.random() * Math.PI * 2;
    const radius = Math.sqrt(Math.random()) * span;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    if (Math.hypot(x, z) < 620) continue;              // keep the aerodrome clear
    if (onRunway(x, z, 120)) continue;

    const h = terrainHeight(x, z);
    if (h < 4 || h > 900) continue;

    const [, ny] = terrainNormal(x, z, 18);
    if (ny < 0.72) continue;                            // too steep

    // Patchy forest: not a uniform carpet.
    const density = valueNoise(x * 0.0012 + 40, z * 0.0012 - 20);
    if (density < 0.42 && Math.random() > 0.22) continue;

    const bucket = Math.random() < 0.5 ? 0 : Math.random() < 0.6 ? 1 : 2;
    if (counters[bucket] >= meshes[bucket].count) continue;

    const height = isLow ? 6 + Math.random() * 6 : 5 + Math.random() * 9;
    const width = height * (0.24 + Math.random() * 0.1);
    dummy.position.set(x, h - 0.6, z);
    dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
    dummy.scale.set(width, height, width);
    dummy.updateMatrix();
    meshes[bucket].setMatrixAt(counters[bucket]++, dummy.matrix);
  }

  meshes.forEach((m, i) => {
    m.count = counters[i];
    m.instanceMatrix.needsUpdate = true;
    if (m.count > 0) group.add(m);
  });

  return group;
}

/* --------------------------------------------------------------- clouds --- */
function cloudTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.clearRect(0, 0, size, size);

  for (let i = 0; i < 26; i++) {
    const r = 22 + Math.random() * 46;
    const x = 40 + Math.random() * (size - 80);
    const y = 70 + Math.random() * (size - 140);
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,0.55)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.24)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }

  // Fade the whole sprite to zero at the texture border so no square shows.
  g.globalCompositeOperation = 'destination-in';
  const fade = g.createRadialGradient(size / 2, size / 2, size * 0.16, size / 2, size / 2, size * 0.5);
  fade.addColorStop(0, 'rgba(255,255,255,1)');
  fade.addColorStop(0.7, 'rgba(255,255,255,0.85)');
  fade.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = fade;
  g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createClouds(count) {
  const group = new THREE.Group();
  group.name = 'clouds';
  const tex = cloudTexture();
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
    fog: true,
  });

  for (let i = 0; i < count; i++) {
    const sprite = new THREE.Sprite(mat);
    const angle = Math.random() * Math.PI * 2;
    const radius = 2200 + Math.random() * 6500;
    sprite.position.set(
      Math.cos(angle) * radius,
      900 + Math.random() * 1700,
      Math.sin(angle) * radius
    );
    const s = 500 + Math.random() * 1200;
    sprite.scale.set(s, s * (0.42 + Math.random() * 0.22), 1);
    group.add(sprite);
  }
  return group;
}

export { SUN_DIR };
