import * as THREE from 'three';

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

export function createAircraft() {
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

  const spin = flight.rpm < 0.05 ? 0.6 : 4 + flight.rpm * 120;
  parts.prop.rotation.z += dt * spin;
  parts.propDisc.material.opacity = Math.max(0, (flight.rpm - 0.25) * 0.5);

  // The nose cam has no interior modelled, so hide the airframe for that view
  // rather than clipping the camera through the fuselage.
  parts.body.visible = viewMode !== 'cockpit';
}
