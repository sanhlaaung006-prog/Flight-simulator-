/**
 * Lofted jet airframe.
 *
 *
 * Everything here is lofted: the fuselage is swept superellipse rings, the wings
 * and tails are real airfoil sections (NACA-style thickness distribution) lofted
 * out to the tip, and the canopy is a blended shell. That gives curved surfaces,
 * rounded leading edges and a thin trailing edge — the difference between a
 * modelled airframe and an assembled one.
 *
 * Dimensions are the real aircraft's (Su-30SME: 21.9 m long, 14.7 m span, 7.5 m
 * root chord, 42° sweep). Materials are created here as a neutral PBR palette;
 * src/render/airStyles.js re-skins them for the ink and hologram looks.
 */
import * as THREE from 'three';

export const SPECS = {
  su30: {
    id: 'su30', name: 'Su-30SME',
    length: 21.9, span: 14.7, paint: 0x9aa6b4,
    fusRadius: 1.30, rootChord: 7.5, tipChord: 1.9, sweepDeg: 42,
    wingZ: 0.9, wingY: -0.42, dihedral: -0.18,
    stabZ: 7.6, finZ: 5.0, finRoot: 4.5, finTip: 1.6, finHeight: 3.9,
    twinTail: true, cant: 0.30, ventral: true, nozzle: 0.52,
  },
  mig29: {
    id: 'mig29', name: 'MiG-29',
    length: 17.3, span: 11.4, paint: 0xa2aeba,
    fusRadius: 1.18, rootChord: 5.6, tipChord: 1.5, sweepDeg: 40,
    wingZ: 0.4, wingY: -0.34, dihedral: -0.10,
    stabZ: 6.1, finZ: 3.9, finRoot: 3.6, finTip: 1.3, finHeight: 3.2,
    twinTail: true, cant: 0.26, ventral: true, nozzle: 0.46,
  },
  yak130: {
    id: 'yak130', name: 'Yak-130',
    length: 11.5, span: 10.4, paint: 0x8d99a6,
    fusRadius: 0.92, rootChord: 2.7, tipChord: 0.9, sweepDeg: 30,
    wingZ: 0.6, wingY: -0.24, dihedral: 0.05,
    stabZ: 4.0, finZ: 2.9, finRoot: 2.4, finTip: 0.9, finHeight: 2.3,
    twinTail: false, cant: 0, ventral: false, nozzle: 0.50,
  },
};

/* ------------------------------------------------------------- geometry ---- */

/** Closed cosine-spaced airfoil loop, LE → TE over the top, TE → LE below. */
export function airfoil(n = 16, thickness = 0.12, camber = 0.015) {
  const th = (x) => 5 * thickness * (
    0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4
  );
  const pts = [];
  const xAt = (i) => 0.5 * (1 - Math.cos((Math.PI * i) / n));
  for (let i = 0; i <= n; i += 1) {
    const x = xAt(i);
    pts.push([x, camber * 4 * x * (1 - x) + th(x)]);
  }
  for (let i = n - 1; i >= 1; i -= 1) {
    const x = xAt(i);
    pts.push([x, camber * 4 * x * (1 - x) - th(x)]);
  }
  return pts;
}

/**
 * Skin a stack of rings. Rings are equal-length arrays of Vector3; pass
 * `closedRing: false` for open shells (canopies, half-fuselages).
 */
export function loft(rings, { closedRing = true, capStart = false, capEnd = false } = {}) {
  const N = rings.length;
  const M = rings[0].length;
  const pos = [];
  const uv = [];
  const idx = [];

  for (let i = 0; i < N; i += 1) {
    for (let j = 0; j < M; j += 1) {
      const p = rings[i][j];
      pos.push(p.x, p.y, p.z);
      uv.push(j / M, i / Math.max(1, N - 1));
    }
  }

  const jMax = closedRing ? M : M - 1;
  for (let i = 0; i < N - 1; i += 1) {
    for (let j = 0; j < jMax; j += 1) {
      const j2 = (j + 1) % M;
      const a = i * M + j;
      const b = i * M + j2;
      const c = (i + 1) * M + j;
      const d = (i + 1) * M + j2;
      idx.push(a, c, b, b, c, d);
    }
  }

  const cap = (ring, base, flip) => {
    const centre = ring.reduce((acc, p) => acc.add(p), new THREE.Vector3()).divideScalar(ring.length);
    const ci = pos.length / 3;
    pos.push(centre.x, centre.y, centre.z);
    uv.push(0.5, 0.5);
    for (let j = 0; j < ring.length; j += 1) {
      const a = base + j;
      const b = base + ((j + 1) % ring.length);
      if (flip) idx.push(ci, b, a); else idx.push(ci, a, b);
    }
  };
  if (capStart) cap(rings[0], 0, false);
  if (capEnd) cap(rings[N - 1], (N - 1) * M, true);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);

  // Winding sanity: a loft can come out inside-out depending on which way the
  // rings were described. Measure the signed volume and flip if it is negative,
  // otherwise every normal points into the aircraft and it lights up black.
  if (closedRing) {
    const p = geo.attributes.position;
    let vol = 0;
    const arr = geo.index.array;
    const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
    for (let i = 0; i < arr.length; i += 3) {
      A.fromBufferAttribute(p, arr[i]);
      B.fromBufferAttribute(p, arr[i + 1]);
      C.fromBufferAttribute(p, arr[i + 2]);
      vol += A.dot(B.clone().cross(C));
    }
    if (vol < 0) {
      for (let i = 0; i < arr.length; i += 3) {
        const t = arr[i + 1];
        arr[i + 1] = arr[i + 2];
        arr[i + 2] = t;
      }
      geo.index.needsUpdate = true;
    }
  }
  geo.computeVertexNormals();
  return geo;
}

/** Superellipse ring: slightly squared section, flattened underside. */
function sectionRing(rx, ry, steps = 28, exponent = 2.5, flatBottom = 0.88) {
  const ring = [];
  for (let i = 0; i < steps; i += 1) {
    const a = (i / steps) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const x = rx * Math.sign(c) * Math.abs(c) ** (2 / exponent);
    let y = ry * Math.sign(s) * Math.abs(s) ** (2 / exponent);
    if (y < 0) y *= flatBottom;
    ring.push(new THREE.Vector3(x, y, 0));
  }
  return ring;
}

const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;

/** Radius profile of the fuselage, t = 0 at the nose tip, 1 at the tail. */
const PROFILE = [
  [0.00, 0.04], [0.015, 0.30], [0.04, 0.60], [0.08, 0.84],
  [0.13, 0.96], [0.20, 1.00], [0.34, 1.02], [0.52, 1.05],
  [0.68, 1.06], [0.82, 1.01], [0.93, 0.93], [1.00, 0.84],
];

function radiusAt(t) {
  for (let i = 1; i < PROFILE.length; i += 1) {
    if (t <= PROFILE[i][0]) {
      const [t0, r0] = PROFILE[i - 1];
      const [t1, r1] = PROFILE[i];
      return lerp(r0, r1, smooth((t - t0) / (t1 - t0)));
    }
  }
  return PROFILE[PROFILE.length - 1][1];
}

function tag(mesh, name) {
  mesh.userData.tag = name;
  return mesh;
}

/**
 * Build the airframe. Meshes are tagged so a style can assign materials:
 * hull, panel (control surfaces), canopy, frame, metal, nozzle, dark.
 */
/**
 * Build the airframe. Meshes are tagged so a style can assign materials:
 * hull, panel, canopy, frame, metal, nozzle, dark, plume, glow, light.
 *
 * Dimensions are metres taken from the real aircraft (Su-30SME: 21.9 m long,
 * 14.7 m span, 7.5 m wing root chord, 42 degrees of leading-edge sweep), with
 * the other types derived from their own length and span. Modelling to a real
 * three-view is what stops a jet reading as a dart.
 */
let _paintTex = null;

/** One shared panel-line texture for every airframe. */
function paintTexture() {
  if (!_paintTex) {
    const tex = panelTexture({ base: '#c8d1da' });
    if (!tex) return null;
    tex.repeat.set(2.2, 1.1);
    _paintTex = tex;
  }
  return _paintTex;
}

/** Neutral PBR palette by tag; the ink and hologram styles re-skin from here. */
export function airframeMaterials(S) {
  const paint = new THREE.Color(S.paint);
  return {
    hull: new THREE.MeshStandardMaterial({
      color: paint.clone(), map: paintTexture(), roughness: 0.5, metalness: 0.18,
    }),
    panel: new THREE.MeshStandardMaterial({
      color: paint.clone().multiplyScalar(0.84), roughness: 0.55, metalness: 0.16,
    }),
    canopy: new THREE.MeshStandardMaterial({
      color: 0x2c4459, roughness: 0.08, metalness: 0.25, transparent: true, opacity: 0.94,
    }),
    frame: new THREE.MeshStandardMaterial({ color: 0x6f7a86, roughness: 0.4, metalness: 0.7 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x9aa4ae, roughness: 0.35, metalness: 0.85 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1d2228, roughness: 0.85, metalness: 0.25 }),
    nozzle: new THREE.MeshStandardMaterial({ color: 0x3a4048, roughness: 0.4, metalness: 0.9 }),
    glow: new THREE.MeshBasicMaterial({ color: 0xff8a3c, transparent: true, opacity: 0.5 }),
    plume: new THREE.MeshBasicMaterial({
      color: 0xcddbea, transparent: true, opacity: 0.30,
      depthWrite: false, side: THREE.DoubleSide,
    }),
    light: new THREE.MeshBasicMaterial({ color: 0xffffff }),
  };
}

export function buildAirframe(aircraftSpec) {
  // Geometry comes from the three-view table; the physics spec only supplies id.
  const S = SPECS[aircraftSpec?.id] || SPECS.su30;
  const spec = aircraftSpec || S;
  const L = S.length;
  const halfSpan = S.span * 0.5;
  const k = L / 21.9;                       // everything scales off length
  const R = S.fusRadius * k;

  const root = new THREE.Group();
  const zNose = -L * 0.5;
  const zTail = L * 0.5;

  /* ---- fuselage: swept rings, flat underside, wide lifting mid-body ---- */
  const stations = 54;
  const fusRings = [];
  for (let i = 0; i < stations; i += 1) {
    const t = i / (stations - 1);
    const z = zNose + t * L;
    // radius profile from the three-view: radome, cockpit, wide mid, tail cone
    let r = radiusAt(t) * R;
    // the Su-27 family carries a broad flat centre body between the engines
    const flat = 1 + 0.30 * Math.exp(-((t - 0.55) ** 2) / 0.045);
    const ring = sectionRing(r * flat * 1.05, r * 0.92, 32, 2.35, 0.80);
    const droop = -R * 0.30 * Math.max(0, 1 - t / 0.30) ** 1.6;
    for (const p of ring) { p.z = z; p.y += droop; }
    fusRings.push(ring);
  }
  const fuselage = new THREE.Mesh(loft(fusRings, { capStart: true, capEnd: true }), null);
  root.add(tag(fuselage, 'hull'));

  // radome collar + pitot
  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(R * 0.44, R * 0.50, L * 0.012, 28, 1, true), null,
  );
  collar.rotation.x = Math.PI / 2;
  collar.position.z = zNose + L * 0.155;
  root.add(tag(collar, 'frame'));

  const pitot = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.028, R * 0.042, L * 0.06, 8), null);
  pitot.rotation.x = Math.PI / 2;
  pitot.position.z = zNose - L * 0.03;
  root.add(tag(pitot, 'metal'));

  /* ---- canopy: blended bubble on the spine ---- */
  const canFront = zNose + L * 0.215;
  const canBack = zNose + L * 0.44;
  const canRings = [];
  const canSteps = 22;
  for (let i = 0; i < canSteps; i += 1) {
    const t = i / (canSteps - 1);
    const z = lerp(canFront, canBack, t);
    const s = Math.sin(Math.PI * Math.min(1, t * 1.04)) ** 0.62;
    const width = R * (0.42 + 0.30 * s);
    const height = R * (0.20 + 0.52 * s);
    const ring = [];
    const steps = 15;
    for (let j = 0; j < steps; j += 1) {
      const a = Math.PI * (j / (steps - 1));
      ring.push(new THREE.Vector3(
        Math.cos(a) * width,
        R * 0.52 + Math.sin(a) * height,
        z,
      ));
    }
    canRings.push(ring);
  }
  const canopy = new THREE.Mesh(loft(canRings, { closedRing: false }), null);
  root.add(tag(canopy, 'canopy'));

  const bow = new THREE.Mesh(new THREE.TorusGeometry(R * 0.50, 0.04, 6, 20, Math.PI), null);
  bow.position.set(0, R * 0.52, canFront + L * 0.004);
  root.add(tag(bow, 'frame'));

  /* ---- lifting surfaces, lofted from root to tip ---- */
  function wingGeometry({ rootX, tipX, rootChord, tipChord, sweepDeg, y, z, dihedral, thickness, camber = 0.012 }) {
    const rings = [];
    const n = 18;
    const sweep = Math.tan((sweepDeg * Math.PI) / 180);
    for (let i = 0; i < n; i += 1) {
      const s = i / (n - 1);
      const x = lerp(rootX, tipX, s);
      const c = lerp(rootChord, tipChord, s ** 0.85);
      const leZ = z + (x - rootX) * sweep;
      const yy = y + s * dihedral;
      const foil = airfoil(14, thickness * (1 - 0.30 * s), camber);
      rings.push(foil.map(([xa, ya]) => new THREE.Vector3(x, yy + ya * c, leZ + xa * c)));
    }
    return loft(rings, { capStart: true, capEnd: true });
  }

  for (const dir of [1, -1]) {
    const geo = wingGeometry({
      rootX: R * 0.55, tipX: halfSpan,
      rootChord: S.rootChord, tipChord: S.tipChord,
      sweepDeg: S.sweepDeg, y: S.wingY, z: S.wingZ,
      dihedral: S.dihedral, thickness: 0.072,
    });
    const mesh = new THREE.Mesh(geo);
    if (dir < 0) mesh.scale.x = -1;
    root.add(tag(mesh, 'hull'));
  }

  /* ---- dorsal spine: the Flanker's raised back, blended into the fuselage ---- */
  {
    const spineRings = [];
    const n = 16;
    for (let i = 0; i < n; i += 1) {
      const t = i / (n - 1);
      const z = lerp(canBack - L * 0.01, zTail - L * 0.02, t);
      const w = R * (0.40 - 0.30 * t);
      const h = R * (0.30 - 0.26 * t);
      const ring = [];
      for (let j = 0; j < 10; j += 1) {
        const a = Math.PI * (j / 9);
        ring.push(new THREE.Vector3(Math.cos(a) * w, R * 0.52 + Math.sin(a) * h, z));
      }
      spineRings.push(ring);
    }
    root.add(tag(new THREE.Mesh(loft(spineRings, { closedRing: false }), null), 'hull'));
  }

  /* ---- stabilators ---- */
  for (const dir of [1, -1]) {
    const geo = wingGeometry({
      rootX: R * 0.42, tipX: S.span * 0.19,
      rootChord: S.rootChord * 0.46, tipChord: S.tipChord * 0.62,
      sweepDeg: S.sweepDeg - 3, y: 0, z: S.stabZ,
      dihedral: 0, thickness: 0.06, camber: 0,
    });
    const mesh = new THREE.Mesh(geo);
    if (dir < 0) mesh.scale.x = -1;
    root.add(tag(mesh, 'hull'));
  }

  /* ---- vertical tails ---- */
  function finGeometry({ rootChord, tipChord, height, sweep, thickness }) {
    const rings = [];
    const n = 14;
    for (let i = 0; i < n; i += 1) {
      const s = i / (n - 1);
      const y = s * height;
      const c = lerp(rootChord, tipChord, s ** 0.8);
      const zLe = -sweep * s;
      const foil = airfoil(12, thickness * (1 - 0.35 * s), 0);
      rings.push(foil.map(([xa, ya]) => new THREE.Vector3(ya * c, y, zLe + xa * c)));
    }
    return loft(rings, { capStart: true, capEnd: true });
  }

  const fins = [];
  const finCount = S.twinTail ? 2 : 1;
  for (let i = 0; i < finCount; i += 1) {
    const sgn = finCount === 2 ? (i ? 1 : -1) : 1;
    const m = new THREE.Mesh(finGeometry({
      rootChord: S.finRoot, tipChord: S.finTip, height: S.finHeight,
      sweep: S.finRoot * 0.85, thickness: 0.055,
    }), null);
    m.position.set(finCount === 2 ? sgn * R * 0.34 : 0, R * 0.62, S.finZ);
    if (finCount === 2) m.rotation.z = -sgn * S.cant;
    root.add(tag(m, 'hull'));
    fins.push(m);
  }

  if (S.ventral) {
    for (const sgn of [1, -1]) {
      const m = new THREE.Mesh(finGeometry({
        rootChord: S.finRoot * 0.42, tipChord: S.finTip * 0.45, height: L * 0.055,
        sweep: S.finRoot * 0.22, thickness: 0.05,
      }), null);
      m.position.set(sgn * R * 0.40, -R * 0.62, S.finZ + L * 0.01);
      m.rotation.z = Math.PI - sgn * 0.18;
      root.add(tag(m, 'hull'));
    }
  }

  /* ---- intakes: flat-sided ducts tucked under the wing root ---- */
  for (const sgn of [1, -1]) {
    const lipY = -R * 0.42;
    const lipZ = S.wingZ - L * 0.13;
    const duct = new THREE.Mesh(new THREE.BoxGeometry(R * 0.46, R * 0.52, L * 0.14), null);
    duct.position.set(sgn * R * 0.60, lipY, lipZ + L * 0.03);
    root.add(tag(duct, 'metal'));

    const face = new THREE.Mesh(new THREE.PlaneGeometry(R * 0.40, R * 0.46), null);
    face.position.set(sgn * R * 0.60, lipY, lipZ - L * 0.041);
    face.rotation.y = Math.PI;
    root.add(tag(face, 'dark'));
  }

  /* ---- nozzles, spaced like the real thing ---- */
  const nozzleX = S.twinTail ? R * 0.52 : 0;
  const nozzleCount = S.twinTail ? 2 : 1;
  const afterburners = [];
  for (let i = 0; i < nozzleCount; i += 1) {
    const sgn = nozzleCount === 2 ? (i ? 1 : -1) : 1;
    const x = nozzleCount === 2 ? sgn * nozzleX : 0;
    const z = zTail - L * 0.045;

    const nozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(R * S.nozzle * 0.82, R * S.nozzle * 0.66, L * 0.085, 26, 1, true), null,
    );
    nozzle.rotation.x = Math.PI / 2;
    nozzle.position.set(x, -R * 0.16, z);
    root.add(tag(nozzle, 'nozzle'));

    const glow = new THREE.Mesh(new THREE.CircleGeometry(R * S.nozzle * 0.62, 22), null);
    glow.position.set(x, -R * 0.16, z + L * 0.004);
    root.add(tag(glow, 'glow'));

    const plume = new THREE.Mesh(
      new THREE.ConeGeometry(R * S.nozzle * 0.58, L * 0.16, 22, 1, true), null,
    );
    plume.rotation.x = Math.PI / 2;
    plume.position.set(x, -R * 0.16, z + L * 0.085);
    root.add(tag(plume, 'plume'));
    afterburners.push(plume);
  }

  /* ---- control surfaces on the trailing edges ---- */
  const chordAt = (x) => {
    const s = Math.min(1, Math.max(0, (Math.abs(x) - R * 0.55) / (halfSpan - R * 0.55)));
    return lerp(S.rootChord, S.tipChord, s ** 0.85);
  };
  const sweepTan = Math.tan((S.sweepDeg * Math.PI) / 180);
  const surfaceAt = (x, frac, width, depth, y) => {
    const c = chordAt(x);
    const leZ = S.wingZ + (Math.abs(x) - R * 0.55) * sweepTan;
    const m = new THREE.Mesh(new THREE.BoxGeometry(width, 0.055, depth), null);
    m.position.set(x, y, leZ + c * frac);
    root.add(tag(m, 'panel'));
    return m;
  };
  const aileronR = surfaceAt(halfSpan * 0.82, 0.93, halfSpan * 0.20, chordAt(halfSpan * 0.82) * 0.16, S.wingY);
  const aileronL = surfaceAt(-halfSpan * 0.82, 0.93, halfSpan * 0.20, chordAt(halfSpan * 0.82) * 0.16, S.wingY);
  const flapR = surfaceAt(halfSpan * 0.55, 0.94, halfSpan * 0.22, chordAt(halfSpan * 0.55) * 0.18, S.wingY);
  const flapL = surfaceAt(-halfSpan * 0.55, 0.94, halfSpan * 0.22, chordAt(halfSpan * 0.55) * 0.18, S.wingY);

  // elevators hinge together as a pair on the stabilators
  const elevator = new THREE.Group();
  elevator.position.set(0, 0, S.stabZ + S.rootChord * 0.38);
  for (const sgn of [1, -1]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 0.34, 0.05, S.rootChord * 0.11), null);
    m.position.x = sgn * halfSpan * 0.26;
    tag(m, 'panel');
    elevator.add(m);
  }
  root.add(elevator);

  // rudder rides the first fin so it canters with it
  const rudder = new THREE.Mesh(new THREE.BoxGeometry(0.07, S.finHeight * 0.42, S.finRoot * 0.20), null);
  rudder.position.set(0.02, S.finHeight * 0.34, S.finRoot * 0.55);
  tag(rudder, 'panel');
  fins[0].add(rudder);

  /* ---- nav lights ---- */
  const light = (colorHex, x, y, z) => {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 8, 8),
      new THREE.MeshBasicMaterial({ color: colorHex }),
    );
    m.position.set(x, y, z);
    root.add(tag(m, 'light'));
    return m;
  };
  const tipZ = S.wingZ + (halfSpan - R * 0.55) * sweepTan + S.tipChord * 0.45;
  const navL = light(0xff3b30, -halfSpan * 0.99, S.wingY, tipZ);
  const navR = light(0x2ecc71, halfSpan * 0.99, S.wingY, tipZ);
  const strobe = light(0xffffff, 0, R * 0.62 + S.finHeight + 0.05, S.finZ);

  /* ---- skin by tag ---- */
  const mats = airframeMaterials(S);
  root.traverse((o) => {
    if (!o.isMesh || o.material) return;
    o.material = mats[o.userData.tag] || mats.hull;
  });

  /* ---- contact shadow, same trick as the trainer ---- */
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(halfSpan * 0.85, 28),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.2, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.02;

  // `body` is what gets hidden in the nose camera, exactly as before
  const body = new THREE.Group();
  root.add(body);
  // Everything except the body itself moves under it, so the cockpit camera can
  // hide the airframe exactly as it does for the trainer.
  for (const child of [...root.children]) {
    if (child !== body) body.add(child);
  }

  return {
    group: root,
    body,
    fins,
    afterburners,
    prop: null,
    propDisc: null,
    aileronL, aileronR, flapL, flapR, elevator, rudder,
    navL, navR, strobe, shadow,
    spec,
    dimensions: { L, R, span: S.span },
  };
}



/* --------------------------------------------------------- detail maps ----- */

/** Procedural panel lines, rivets and grime — the cheapest realism win. */
export function panelTexture({ size = 1024, base = '#c2cad4' } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  // Headless DOMs (and locked-down browsers) hand back a stub or nothing at
  // all: the airframe still builds, it just loses its panel lines.
  if (!g || typeof g.beginPath !== 'function') return null;
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);

  // mottled paint
  for (let i = 0; i < 260; i += 1) {
    const r = 20 + Math.random() * 90;
    const x = Math.random() * size;
    const y = Math.random() * size;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    const shade = Math.random() < 0.5 ? 255 : 150;
    grad.addColorStop(0, `rgba(${shade},${shade},${shade},0.05)`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // panel grid: recursive subdivision, so panels vary in size like real skin
  const lines = [];
  const split = (x, y, w, h, depth) => {
    if (depth <= 0 || (w < size * 0.14 && h < size * 0.14)) return;
    const vertical = w > h;
    const at = 0.35 + Math.random() * 0.3;
    if (vertical) {
      const cx = x + w * at;
      lines.push([cx, y, cx, y + h]);
      split(x, y, w * at, h, depth - 1);
      split(cx, y, w * (1 - at), h, depth - 1);
    } else {
      const cy = y + h * at;
      lines.push([x, cy, x + w, cy]);
      split(x, y, w, h * at, depth - 1);
      split(x, cy, w, h * (1 - at), depth - 1);
    }
  };
  split(0, 0, size, size, 5);

  g.lineCap = 'round';
  for (const [x1, y1, x2, y2] of lines) {
    g.strokeStyle = 'rgba(58,70,84,0.34)';
    g.lineWidth = 1.6;
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    // rivets
    const len = Math.hypot(x2 - x1, y2 - y1);
    const n = Math.floor(len / 18);
    for (let i = 1; i < n; i += 1) {
      const t = i / n;
      g.fillStyle = 'rgba(70,82,96,0.28)';
      g.beginPath();
      g.arc(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, 1.1, 0, Math.PI * 2);
      g.fill();
    }
  }

  // streaks and exhaust staining
  for (let i = 0; i < 90; i += 1) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const len = 60 + Math.random() * 240;
    const grad = g.createLinearGradient(x, y, x, y + len);
    grad.addColorStop(0, 'rgba(40,48,58,0.10)');
    grad.addColorStop(1, 'rgba(40,48,58,0)');
    g.fillStyle = grad;
    g.fillRect(x, y, 1.6 + Math.random() * 3, len);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/** A tiny procedural sky, used as an environment map so metal has something
 *  to reflect (this is why the game's jets look flat — no envMap at all). */
export function skyEnvironment(renderer, { top = 0x2e6fb8, horizon = 0xd9e6f2, ground = 0x4c5a3f } = {}) {
  const scene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(60, 32, 16);
  const cols = [];
  const pos = geo.attributes.position;
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i += 1) {
    const y = pos.getY(i) / 60;
    if (y >= 0) c.set(top).lerp(new THREE.Color(horizon), 1 - Math.min(1, y * 1.4));
    else c.set(ground).lerp(new THREE.Color(horizon), Math.min(1, -y * 2.2) * 0.6);
    cols.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  scene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));

  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(3.2, 12, 12),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff4e0).multiplyScalar(5) }),
  );
  sun.position.set(26, 30, -14);
  scene.add(sun);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const target = pmrem.fromScene(scene, 0.04);
  pmrem.dispose();
  return target.texture;
}
