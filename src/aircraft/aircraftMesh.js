import * as THREE from 'three';
import { buildAirframe } from './airframe.js';

const WHITE = new THREE.MeshStandardMaterial({ color: 0xf2f4f7, roughness: 0.45, metalness: 0.15 });
const BLUE = new THREE.MeshStandardMaterial({ color: 0x1c4c8f, roughness: 0.4, metalness: 0.25 });
const RED = new THREE.MeshStandardMaterial({ color: 0xc0392b, roughness: 0.45, metalness: 0.1 });
const DARK = new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 0.7, metalness: 0.2 });
const GLASS = new THREE.MeshStandardMaterial({
  color: 0x8ec6e8,
  roughness: 0.08,
  metalness: 0.6,
  transparent: true,
  opacity: 0.55,
  side: THREE.DoubleSide,
});
const METAL = new THREE.MeshStandardMaterial({ color: 0x9aa2ab, roughness: 0.35, metalness: 0.8 });

/**
 * Tapered wing panel: extends along +X from the root, chord along Z.
 * Built by hand as an 8-vertex prism so it tapers and sweeps properly.
 */
function wingPanelGeometry(span, rootChord, tipChord, thickness, sweep = 0, dihedralY = 0) {
  const half = thickness / 2;
  const rootLE = -rootChord * 0.38;
  const rootTE = rootChord * 0.62;
  const tipLE = rootLE - sweep;
  const tipTE = tipLE + tipChord;

  const p = [
    // root: TE-top, LE-top, TE-bottom, LE-bottom
    [0, half, rootTE],
    [0, half, rootLE],
    [0, -half, rootTE],
    [0, -half, rootLE],
    // tip
    [span, dihedralY + half * 0.55, tipTE],
    [span, dihedralY + half * 0.55, tipLE],
    [span, dihedralY - half * 0.55, tipTE],
    [span, dihedralY - half * 0.55, tipLE],
  ];

  // Winding chosen so faces point outward; material is double-sided anyway.
  const idx = [
    0, 1, 5, 0, 5, 4, // top
    2, 6, 7, 2, 7, 3, // bottom
    0, 4, 6, 0, 6, 2, // trailing edge
    1, 3, 7, 1, 7, 5, // leading edge
    4, 5, 7, 4, 7, 6, // tip
    0, 2, 3, 0, 3, 1, // root
  ];

  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(p.length * 3);
  p.forEach((v, i) => {
    pos[i * 3] = v[0];
    pos[i * 3 + 1] = v[1];
    pos[i * 3 + 2] = v[2];
  });
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function addMesh(parent, geo, mat, position, rotation) {
  const m = new THREE.Mesh(geo, mat);
  if (position) m.position.set(...position);
  if (rotation) m.rotation.set(...rotation);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function gearLeg(parent, x, z, length, wheelRadius) {
  const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.045, length, 8), METAL);
  leg.position.set(x, -length / 2 + 0.05, z);
  leg.castShadow = true;
  parent.add(leg);

  const wheel = new THREE.Mesh(new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.16, 12), DARK);
  wheel.rotation.z = Math.PI / 2;
  wheel.position.set(x, -length, z);
  wheel.castShadow = true;
  parent.add(wheel);
  return wheel;
}

function createTrainer() {
  const root = new THREE.Group();
  root.name = 'aircraft';

  const body = new THREE.Group();
  root.add(body);

  // --- Fuselage ---
  const fuselage = new THREE.Mesh(new THREE.CapsuleGeometry(0.72, 5.9, 6, 14), WHITE);
  fuselage.rotation.x = Math.PI / 2;
  fuselage.position.set(0, 0, 0.15);
  fuselage.scale.set(1, 1, 0.94);
  fuselage.castShadow = true;
  body.add(fuselage);

  // Tapered tail cone.
  const tailCone = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.26, 2.4, 14), WHITE);
  tailCone.rotation.x = -Math.PI / 2;
  tailCone.position.set(0, 0.02, 3.2);
  tailCone.castShadow = true;
  body.add(tailCone);

  // Blue cheat-line along the fuselage.
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.14, 5.4), BLUE);
  stripe.position.set(0, -0.12, 0.3);
  body.add(stripe);
  const stripe2 = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.1, 1.6), BLUE);
  stripe2.position.set(0, 0.02, 2.5);
  body.add(stripe2);

  // --- Engine / nose ---
  const cowl = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.72, 1.15, 14), WHITE);
  cowl.rotation.x = Math.PI / 2;
  cowl.position.set(0, 0.02, -3.45);
  cowl.castShadow = true;
  body.add(cowl);

  const cowlLip = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.09, 8, 20), DARK);
  cowlLip.position.set(0, 0.02, -3.98);
  body.add(cowlLip);

  const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.75, 12), RED);
  spinner.rotation.x = -Math.PI / 2;
  spinner.position.set(0, 0.02, -4.28);
  body.add(spinner);

  // Propeller (spins with rpm).
  const prop = new THREE.Group();
  prop.position.set(0, 0.02, -4.12);
  body.add(prop);
  const bladeGeo = new THREE.BoxGeometry(0.12, 1.9, 0.04);
  bladeGeo.translate(0, 0, 0);
  const b1 = new THREE.Mesh(bladeGeo, DARK);
  const b2 = new THREE.Mesh(bladeGeo, DARK);
  b2.rotation.z = Math.PI / 2;
  b1.rotation.z = 0.18;
  b2.rotation.z = Math.PI / 2 + 0.18;
  prop.add(b1, b2);

  const propDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.98, 24),
    new THREE.MeshBasicMaterial({ color: 0xdfe6ee, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
  );
  propDisc.position.set(0, 0.02, -4.13);
  body.add(propDisc);

  // --- Canopy ---
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.75, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), GLASS);
  canopy.scale.set(0.92, 0.95, 1.45);
  canopy.position.set(0, 0.42, -0.85);
  body.add(canopy);

  // Cabin frame.
  for (const cz of [-1.75, -0.55, 0.55]) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.035, 6, 16, Math.PI), DARK);
    rib.position.set(0, 0.42, cz);
    rib.scale.set(0.92, 0.95, 1);
    body.add(rib);
  }

  // --- Wings (2° dihedral) ---
  const wingGeo = wingPanelGeometry(5.5, 1.62, 1.06, 0.22, 0.34, 0.2);
  const wingR = new THREE.Mesh(wingGeo, WHITE);
  wingR.position.set(0.62, 0.03, -0.1);
  wingR.castShadow = true;
  body.add(wingR);

  const wingL = new THREE.Mesh(wingGeo, WHITE);
  wingL.position.set(-0.62, 0.03, -0.1);
  wingL.scale.x = -1;
  wingL.castShadow = true;
  body.add(wingL);

  // Wing struts.
  for (const s of [1, -1]) {
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.9, 6), METAL);
    strut.position.set(s * 1.5, -0.55, 0.0);
    strut.rotation.z = s * 0.55;
    strut.rotation.x = 0.12;
    body.add(strut);
  }

  // --- Control surfaces ---
  const aileronGeo = new THREE.BoxGeometry(1.9, 0.07, 0.42);
  const aileronR = new THREE.Mesh(aileronGeo, BLUE);
  aileronR.position.set(3.6, 0.09, 0.62);
  body.add(aileronR);
  const aileronL = new THREE.Mesh(aileronGeo, BLUE);
  aileronL.position.set(-3.6, 0.09, 0.62);
  body.add(aileronL);

  const flapGeo = new THREE.BoxGeometry(1.75, 0.07, 0.44);
  const flapR = new THREE.Mesh(flapGeo, WHITE);
  flapR.position.set(1.6, 0.09, 0.66);
  body.add(flapR);
  const flapL = new THREE.Mesh(flapGeo, WHITE);
  flapL.position.set(-1.6, 0.09, 0.66);
  body.add(flapL);

  // --- Tail ---
  const hStabGeo = wingPanelGeometry(1.85, 0.92, 0.62, 0.12, 0.12, 0);
  const hStabR = new THREE.Mesh(hStabGeo, WHITE);
  hStabR.position.set(0.1, 0.08, 3.55);
  body.add(hStabR);
  const hStabL = new THREE.Mesh(hStabGeo, WHITE);
  hStabL.position.set(-0.1, 0.08, 3.55);
  hStabL.scale.x = -1;
  body.add(hStabL);

  const elevatorGeo = new THREE.BoxGeometry(3.1, 0.06, 0.42);
  const elevator = new THREE.Mesh(elevatorGeo, BLUE);
  elevator.position.set(0, 0.08, 4.42);
  body.add(elevator);

  // Vertical fin: a tapered quad built as a thin box scaled at the top.
  const finGeo = wingPanelGeometry(1.55, 1.35, 0.6, 0.1, 0.42, 0);
  const fin = new THREE.Mesh(finGeo, WHITE);
  fin.rotation.z = Math.PI / 2;
  fin.position.set(0, 0.35, 3.5);
  body.add(fin);

  const rudderGeo = new THREE.BoxGeometry(0.07, 1.25, 0.4);
  const rudder = new THREE.Mesh(rudderGeo, BLUE);
  rudder.position.set(0, 1.0, 4.32);
  body.add(rudder);

  // --- Landing gear ---
  gearLeg(body, 0, -2.85, 1.21, 0.26);
  gearLeg(body, 1.28, 0.55, 1.15, 0.32);
  gearLeg(body, -1.28, 0.55, 1.15, 0.32);

  // --- Lights ---
  const lightGeo = new THREE.SphereGeometry(0.075, 8, 6);
  const navL = new THREE.Mesh(lightGeo, new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
  navL.position.set(-6.02, 0.24, -0.05);
  body.add(navL);
  const navR = new THREE.Mesh(lightGeo, new THREE.MeshBasicMaterial({ color: 0x30d158 }));
  navR.position.set(6.02, 0.24, -0.05);
  body.add(navR);
  const strobe = new THREE.Mesh(
    new THREE.SphereGeometry(0.09, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xffffff })
  );
  strobe.position.set(0, 1.68, 4.3);
  body.add(strobe);

  // Fake contact shadow.
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(11, 9),
    new THREE.MeshBasicMaterial({
      map: makeShadowTexture(),
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      color: 0x000000,
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.02;

  return {
    group: root,
    body,
    prop,
    propDisc,
    aileronL,
    aileronR,
    flapL,
    flapR,
    elevator,
    rudder,
    navL,
    navR,
    strobe,
    shadow,
  };
}

function makeShadowTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Animate control surfaces and the propeller. */
export function animateAircraft(model, flight, dt, viewMode) {
  const parts = model;
  const a = flight.aileron;
  parts.aileronR.rotation.x = a * 0.42;
  parts.aileronL.rotation.x = -a * 0.42;
  parts.elevator.rotation.x = -flight.elevator * 0.42;
  parts.rudder.rotation.y = flight.rudder * 0.45;

  const flapAngle = flight.flaps * 0.22;
  parts.flapL.rotation.x = parts.flapR.rotation.x = flapAngle;

  if (parts.prop) {
    const spin = flight.rpm < 0.05 ? 0.6 : 4 + flight.rpm * 120;
    parts.prop.rotation.z += dt * spin;
    parts.propDisc.material.opacity = Math.max(0, (flight.rpm - 0.25) * 0.5);
  }

  // Jets light the cans above about 85% throttle; props never have them.
  if (parts.afterburners) {
    // Light the cans, but keep them translucent: an opaque cone seen from
    // behind reads as two white blades, not heat.
    const heat = Math.max(0, (flight.throttle - 0.85) / 0.15);
    for (const burn of parts.afterburners) {
      burn.material.opacity = heat * (0.16 + Math.random() * 0.10);
      burn.scale.z = 0.5 + heat * 0.7;
    }
  }

  // The nose cam has no interior modelled, so hide the airframe for that view
  // rather than clipping the camera through the fuselage.
  parts.body.visible = viewMode !== 'cockpit';
}

/* ------------------------------------------------------------ jet airframes -- */

/**
 * Presentation-only data: how each airframe is carved up. Physics is in
 * specs.js, so this table only decides sweep angles, tail arrangement and
 * whether the engines sit in separate nacelles.
 */
const JET_SHAPES = {
  su30: {
    paint: 0x9aa6b4, sweep: 42, twinTail: true, cant: 0.30,
    nacelles: true, nozzle: 0.50, lerx: 1.0, ventral: true,
  },
  mig29: {
    paint: 0xa2aeba, sweep: 40, twinTail: true, cant: 0.26,
    nacelles: true, nozzle: 0.47, lerx: 1.05, ventral: true,
  },
  yak130: {
    paint: 0x8d99a6, sweep: 30, twinTail: false, cant: 0,
    nacelles: false, nozzle: 0.46, lerx: 0.5, ventral: false,
  },
};

// Low metalness matters: there is no environment map in this scene, so a
// metallic paint reads as black in daylight.
const jetPaint = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.08 });
const JET_GLASS = () => new THREE.MeshStandardMaterial({
  color: 0x53687a, roughness: 0.1, metalness: 0.05,
  emissive: 0x0b1218,
});

/** Extrude a flat planform polygon, given as [x, z] points, along Y. */
function planform(points, thickness, material) {
  const shape = new THREE.Shape();
  points.forEach(([x, z], i) => (i === 0 ? shape.moveTo(x, -z) : shape.lineTo(x, -z)));
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
  geo.translate(0, 0, -thickness / 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

/** A vertical fin: chord along Z behind the root, height along Y. */
function verticalFin({ rootChord, tipChord, height, sweep, thickness, material }) {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(-sweep, height);
  s.lineTo(-sweep - tipChord, height);
  s.lineTo(-rootChord, 0);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: thickness, bevelEnabled: false });
  geo.translate(0, 0, -thickness / 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.rotation.y = Math.PI / 2;
  return mesh;
}

/**
 * A fighter/strike airframe, lathed fuselage and all. Proportions come from the
 * spec (span sets length and radius, wing area sets chord) so a Su-30 is longer
 * and heavier-looking than a Yak-130.
 */
function createJet(spec) {
  const root = new THREE.Group();
  root.name = 'aircraft';

  const body = new THREE.Group();
  root.add(body);

  const S = JET_SHAPES[spec.id] || JET_SHAPES.mig29;
  const span = spec.span;
  const L = span * 1.48;
  const R = span * 0.072;
  const chord = spec.wingArea / span;
  const half = span * 0.5;

  const paint = jetPaint(S.paint);
  // Control surfaces a shade down — multiply the colour, never the packed hex
  // integer (that produces garbage hues like neon green).
  const panel = new THREE.MeshStandardMaterial({
    color: new THREE.Color(S.paint).multiplyScalar(0.74),
    roughness: 0.66,
    metalness: 0.06,
  });
  const dark = jetPaint(0x333a42);
  const glass = JET_GLASS();

  // --- fuselage: nose tip at -0.55L, tail at +0.45L ---
  const profile = [
    [0.00, 0.00], [0.28, 0.022], [0.58, 0.07], [0.84, 0.15],
    [1.00, 0.26], [1.02, 0.40], [0.95, 0.56], [1.05, 0.72],
    [1.00, 0.86], [0.84, 1.00],
  ].map(([r, t]) => new THREE.Vector2(r * R, t * L));
  const fuselage = new THREE.Mesh(new THREE.LatheGeometry(profile, 22), paint);
  fuselage.rotation.x = Math.PI / 2;
  fuselage.position.z = -L * 0.55;
  body.add(fuselage);

  // Radome join band + pitot probe.
  const band = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.47, R * 0.5, L * 0.012, 18), dark);
  band.rotation.x = Math.PI / 2;
  band.position.z = -L * 0.395;
  body.add(band);

  const pitot = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.035, R * 0.035, L * 0.07, 6), dark);
  pitot.rotation.x = Math.PI / 2;
  pitot.position.z = -L * 0.575;
  body.add(pitot);

  // --- canopy, sitting just behind the radome ---
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(R * 0.72, 18, 12), glass);
  canopy.scale.set(0.95, 0.62, 2.45);
  canopy.position.set(0, R * 0.72, -L * 0.19);
  body.add(canopy);

  const spine = new THREE.Mesh(new THREE.SphereGeometry(R * 0.62, 12, 8), paint);
  spine.scale.set(0.85, 0.45, 3.6);
  spine.position.set(0, R * 0.42, L * 0.04);
  body.add(spine);

  // --- wings ---
  const wingY = -R * 0.30;
  const leZ = -L * 0.04;
  const tanSweep = Math.tan((S.sweep * Math.PI) / 180);
  const rootX = R * 0.62;
  const tipX = half;
  const tipLead = leZ + (tipX - rootX) * tanSweep;
  const wingPts = [
    [rootX, leZ],
    [tipX, tipLead],
    [tipX, tipLead + chord * 0.30],
    [rootX, leZ + chord * 1.12],
  ];
  // Local chord and leading-edge line of the wing, so control surfaces sit on
  // the swept trailing edge instead of floating behind it at a constant Z.
  const chordAt = (x) => {
    const f = Math.min(1, Math.max(0, (Math.abs(x) - rootX) / (tipX - rootX)));
    return chord * (1.12 * (1 - f) + 0.30 * f);
  };
  const leadAt = (x) => leZ + (Math.abs(x) - rootX) * tanSweep;

  const wing = planform(wingPts, 0.24, paint);
  wing.position.y = wingY;
  body.add(wing);
  const wingL = planform(wingPts.map(([x, z]) => [-x, z]), 0.24, paint);
  wingL.position.y = wingY;
  body.add(wingL);

  // Leading-edge root extensions, from the cockpit back to the wing root.
  const lerxBack = chord * 0.55;
  const lerxPts = [
    [R * 0.42, leZ - L * 0.20 * S.lerx],
    [rootX + (tipX - rootX) * 0.08, leZ + 0.15],
    [rootX + (tipX - rootX) * 0.08, leZ + chord * 0.30],
    [R * 0.40, leZ + lerxBack],
  ];
  for (const sgn of [1, -1]) {
    const lerx = planform(lerxPts.map(([x, z]) => [x * sgn, z]), 0.14, paint);
    lerx.position.y = R * 0.12;
    body.add(lerx);
  }

  // --- horizontal stabilators ---
  const stabRoot = R * 0.5;
  const stabTip = half * 0.44;
  const stabZ = L * 0.30;
  const stabLead = stabZ + (stabTip - stabRoot) * Math.tan((S.sweep * 0.85 * Math.PI) / 180);
  const stabPts = [
    [stabRoot, stabZ],
    [stabTip, stabLead],
    [stabTip, stabLead + chord * 0.16],
    [stabRoot, stabZ + chord * 0.52],
  ];
  for (const sgn of [1, -1]) {
    const stab = planform(stabPts.map(([x, z]) => [x * sgn, z]), 0.16, paint);
    stab.position.y = -R * 0.05;
    body.add(stab);
  }

  // --- vertical tails ---
  const finHeight = L * 0.17;
  const finZ = L * 0.22;
  const fins = [];
  const finCount = S.twinTail ? 2 : 1;
  for (let i = 0; i < finCount; i += 1) {
    const fin = verticalFin({
      rootChord: chord * 0.95,
      tipChord: chord * 0.34,
      height: finHeight,
      sweep: chord * 0.95,
      thickness: 0.14,
      material: paint,
    });
    const sgn = finCount === 2 ? (i ? 1 : -1) : 1;
    fin.position.set(finCount === 2 ? sgn * R * 0.55 : 0, R * 0.55, finZ);
    if (finCount === 2) fin.rotation.z = -sgn * S.cant;
    body.add(fin);
    fins.push(fin);
  }

  // --- ventral fins under the tail (Su-27 family signature) ---
  if (S.ventral) {
    for (const sgn of [1, -1]) {
      const vf = verticalFin({
        rootChord: chord * 0.55,
        tipChord: chord * 0.2,
        height: L * 0.075,
        sweep: chord * 0.3,
        thickness: 0.1,
        material: paint,
      });
      vf.rotation.z = Math.PI;         // point it down
      vf.rotation.y = Math.PI / 2;
      vf.position.set(sgn * R * 0.5, -R * 0.75, L * 0.22);
      vf.rotation.z += sgn * 0.22;
      body.add(vf);
    }
  }

  // --- engine nacelles (twin-engine types keep them outboard) ---
  const nozzles = [];
  const nozzleCount = S.nacelles ? 2 : 1;
  const nacelleX = S.nacelles ? R * 0.62 : 0;
  if (S.nacelles) {
    for (const sgn of [1, -1]) {
      const nac = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.62, R * 0.58, L * 0.42, 14), paint);
      nac.rotation.x = Math.PI / 2;
      nac.position.set(sgn * nacelleX, -R * 0.12, L * 0.19);
      body.add(nac);
    }
  }

  // --- intakes: dark boxes under the LERX ---
  for (const sgn of [1, -1]) {
    const intake = new THREE.Mesh(new THREE.BoxGeometry(R * 0.42, R * 0.5, L * 0.1), dark);
    intake.position.set(sgn * R * 0.72, -R * 0.38, -L * 0.15);
    body.add(intake);
  }

  // --- nozzles and afterburner plumes ---
  const nozzleGeo = new THREE.CylinderGeometry(R * S.nozzle, R * S.nozzle * 0.86, L * 0.10, 14, 1, true);
  const burnGeo = new THREE.ConeGeometry(R * S.nozzle * 0.9, L * 0.17, 16, 1, true);
  const afterburners = [];
  for (let i = 0; i < nozzleCount; i += 1) {
    const sgn = nozzleCount === 2 ? (i ? 1 : -1) : 1;
    const x = nozzleCount === 2 ? sgn * nacelleX : 0;
    const z = nozzleCount === 2 ? L * 0.40 : L * 0.44;

    const nozzle = new THREE.Mesh(nozzleGeo, dark);
    nozzle.rotation.x = Math.PI / 2;
    nozzle.position.set(x, -R * 0.12, z);
    body.add(nozzle);

    const burn = new THREE.Mesh(burnGeo, new THREE.MeshBasicMaterial({
      color: 0x86b8ff, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    burn.rotation.x = Math.PI / 2;   // cone tip points aft, into the slipstream
    burn.position.set(x, -R * 0.12, z + L * 0.085);
    body.add(burn);
    afterburners.push(burn);
  }

  // --- control surfaces, sitting on the trailing edges they belong to ---
  const surfaceAt = (x, frac, width, depth, y) => {
    const c = chordAt(x);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, 0.08, depth), panel);
    mesh.position.set(x, y, leadAt(x) + c * frac);
    return mesh;
  };

  const aileronL = surfaceAt(-half * 0.78, 0.92, span * 0.1, chordAt(half * 0.78) * 0.18, wingY);
  body.add(aileronL);
  const aileronR = surfaceAt(half * 0.78, 0.92, span * 0.1, chordAt(half * 0.78) * 0.18, wingY);
  body.add(aileronR);

  const flapL = surfaceAt(-half * 0.52, 0.94, span * 0.12, chordAt(half * 0.52) * 0.2, wingY);
  body.add(flapL);
  const flapR = surfaceAt(half * 0.52, 0.94, span * 0.12, chordAt(half * 0.52) * 0.2, wingY);
  body.add(flapR);

  const elevator = new THREE.Group();
  elevator.position.set(0, -R * 0.05, stabLead + chord * 0.42);
  for (const sgn of [1, -1]) {
    const half_r = new THREE.Mesh(new THREE.BoxGeometry(half * 0.34, 0.08, chord * 0.16), panel);
    half_r.position.x = sgn * half * 0.28;
    elevator.add(half_r);
  }
  body.add(elevator);

  // The rudder rides on the left fin so it canters with it instead of standing
  // between the two tails like a third one.
  const rudder = new THREE.Mesh(new THREE.BoxGeometry(0.12, finHeight * 0.46, chord * 0.17), panel);
  rudder.position.set(0.02, finHeight * 0.38, chord * 0.95 * 0.38 + chord * 0.62 * 0.62);
  fins[0].add(rudder);

  // --- lights ---
  const lightGeo = new THREE.SphereGeometry(0.11, 6, 6);
  const navL = new THREE.Mesh(lightGeo, new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
  navL.position.set(-half * 0.98, wingY, tipLead + chord * 0.12);
  body.add(navL);
  const navR = new THREE.Mesh(lightGeo, new THREE.MeshBasicMaterial({ color: 0x2ecc71 }));
  navR.position.set(half * 0.98, wingY, tipLead + chord * 0.12);
  body.add(navR);
  const strobe = new THREE.Mesh(lightGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }));
  strobe.position.set(0, R * 0.55 + finHeight + 0.1, finZ);
  body.add(strobe);

  // --- contact shadow, same trick as the trainer ---
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(span * 0.42, 24),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.02;

  return {
    group: root,
    body,
    prop: null,
    propDisc: null,
    aileronL, aileronR, flapL, flapR, elevator, rudder,
    navL, navR, strobe, shadow,
    afterburners,
    fins,
    spec,
  };
}

/** Trainer or jet, chosen by the aircraft spec. */
export function createAircraft(spec = null) {
  return spec && spec.engine === 'jet' ? buildAirframe(spec) : createTrainer();
}
