# Skyward — Flight Simulator

A semi-realistic flight simulator that runs in the browser. Four airframes — a light trainer and
three jets of the Myanmar Air Force — over a procedural coastline and mountain range, with a flight
model that cares about angle of attack and controls that work with a keyboard or a pair of thumbs.

Built with [Three.js](https://threejs.org/) and [Vite](https://vite.dev/). No downloaded art or
audio assets — terrain, aircraft, textures and every sound effect are generated at runtime.

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # production bundle in dist/
```

---

## Screenshots

| | |
|---|---|
| ![Main menu](screenshots/01-menu.png) | ![Rotation on runway 18](screenshots/02-takeoff.png) |
| **Main menu** — live 3D orbit behind the panel | **Rotation** — 57 kt on runway 18, mountains ahead |
| ![En route](screenshots/03-enroute.png) | ![Ring course](screenshots/04-gates.png) |
| **En route** — 109 kt in a bank over the valley | **Ring course** — gate 2 ahead, guidance beam |
| ![Nose cam](screenshots/05-nosecam.png) | ![Mobile](screenshots/06-mobile.png) |
| **Nose cam** — pilot's-eye view | **Mobile** — thumb stick, throttle lever, rudder, brakes |
| ![Su-30SME](screenshots/08-su30.png) | ![Fleet picker](screenshots/09-fleet.png) |
| **Su-30SME** — 546 kt, cans lit, 800 kt ASI and a 60,000 ft altimeter | **Fleet** — pick an airframe before you pick a mode |
| ![MiG-29 on mobile](screenshots/10-mig29-mobile.png) | ![Su-30 realism](screenshots/11-style-realistic.png) |
| **MiG-29 on a phone** — same HUD, rescaled instruments | **Realistic** — the default aircraft look |
| ![Ink](screenshots/12-style-ink.png) | ![Hologram](screenshots/13-style-holo.png) |
| **Ink** — cel bands and ink outlines | **Hologram** — dark hull, glowing edges |

Captured in headless Chromium with SwiftShader (software WebGL), so antialiasing and
frame timing are worse than on real hardware.

---

## Flying it

You start parked at the south end of runway 18 facing north.

| Action | Keyboard | Touch |
| --- | --- | --- |
| Pitch (climb / dive) | `W` / `S` or `↑` / `↓` | drag the stick up / down |
| Roll | `A` / `D` or `←` / `→` | drag the stick left / right |
| Rudder (steering on the ground) | `Q` / `E` | `↰` / `↱` |
| Throttle | hold `Shift` / `Ctrl` (or mouse wheel) | slide the `THR` lever |
| Flaps | `F` (cycles UP → 10 → 20 → 30) | `FLAP` button |
| Wheel brakes | `Space` (or `B`) | hold `BRK` |
| Camera | `C` (chase → cockpit → wing) | `VIEW` button |
| Pause | `P` or `Esc` | `❚❚` |
| Restart | `R` | — |
| Mute | `M` | — |

**Takeoff (trainer):** full power, keep straight with the rudder, ease back at ~55 kt. She stalls
around 50 kt — the horn is not decorative.

**Landing (trainer):** throttle back, 20° of flap, hold 65 kt, and cross the threshold at less than
500 ft/min with the wings level. Anything harder than −900 ft/min is going to bend something.

Jet numbers are on the aircraft chips and on the ATIS panel — the trainer's 65 kt approach would
have a MiG-29 falling out of the sky.

Two modes:

- **Free flight** — take off and go wherever. Landings are scored but don't end the flight.
- **Ring course** — eight gates laid out over the terrain, then a landing back at the aerodrome
  to finish. Your best time is stored locally.
- **Combat patrol** — six bandits over the bay. Guns are hitscan with visible tracers, bandits
  patrol until you come inside 900 m and then turn in, every hit you take shakes the camera and
  shows in the hull readout, and there is one life. Clear all six to win.

![Combat patrol](screenshots/07-combat.png)

---

## The fleet

Pick an airframe on the main menu before choosing a mode; the choice is remembered. Every aircraft
is a full specification — mass, wing area, thrust, drag, flap schedule, g-limits, instrument ranges
and camera stations — and one flight model is driven by all of them, so they handle differently
rather than just wearing different paint.

| Aircraft | Role | Mass | Stall | Vmax | T/W | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Cessna 172S | Trainer | 1,043 kg | 49 kt | 126 kt | 0.28 | The original model, unchanged. 200 kt ASI, 12,000 ft altimeter |
| Yak-130 | Lead-in fighter / strike | 7,500 kg | 103 kt | 410 kt | 0.67 | Single fin, single engine; 600 kt ASI |
| MiG-29 | Air superiority | 14,000 kg | 123 kt | 643 kt | 1.19 | Twin canted tails, twin nacelles; best thrust-to-weight in the game |
| Su-30SME | Heavy multirole | 24,000 kg | 118 kt | 608 kt | 1.06 | Longest airframe, 750 kt redline, 60,000 ft altimeter |

Computed by `analyse()` in `src/aircraft/specs.js`; the trainer column reproduces the numbers the
notebook derives independently (49 kt stall, 127 kt Vmax).

**On "bombers".** The Myanmar Air Force has no true bomber in service. Its strike work falls to the
Su-30SME and the Yak-130, with the K-8 for lighter work, so those are the two ground-attack
airframes modelled here — inventing a bomber type would have been fiction. If you want the bomber
*feel*, the next honest step is stores: iron bombs and rocket pods on the Su-30/Yak-130 with a
CCIP-style sight, not a new aircraft.

Each jet airframe is lofted rather than assembled from boxes: the fuselage is swept
superellipse rings with a drooped nose and flat underside, wings and tails are real
airfoil sections lofted station by station, and the canopy is its own shell. Dimensions
come from the three-view (Su-30SME: 21.9 m long, 14.7 m span, 7.5 m root chord, 42° of
leading-edge sweep). It is a stylised model, not a faithful replica — see the note below.

Jets get an afterburner plume above ~85 % throttle, no propeller, and an instrument cluster scaled
to the airframe (an 800 kt ASI, a 60,000 ft altimeter, a ±20,000 ft/min VSI). The chase camera
stays where it is so a fighter fills more of the frame; the nose and wing cameras scale with the
airframe so the eye sits behind the canopy rather than inside the radome.

### Aircraft look

Settings → **Aircraft look** shades the airframe three ways without changing how it
flies. Only the aircraft is affected; the world, the HUD and the physics stay put.

| Setting | What it does |
| --- | --- |
| **Realistic** | The PBR palette the airframes ship with, plus a generated sky environment so metal and canopy reflect something. Default. |
| **Ink** | A cel shader (two bands, own shader — not `MeshToonMaterial`, which clips to white under the game's sun) over the same colours, with inverted-hull ink outlines. |
| **Holo** | Dark metallic hull, glowing edge lines on every static surface, lit nozzles, cyan plumes. |

Switching is live, in flight or from the pause menu, and persists in settings. Outlines
and glow lines are baked relative to the airframe, so they move with it; parts that move
themselves (propeller, control surfaces) keep their materials but get no baked overlay.

The three looks were compared side by side before any of this went in — that harness is
still in `preview/` (`preview/graphics.html`) and is independent of the game.

**On model fidelity.** This is a stylised airframe, not a faithful Flanker: no landing
gear, no stores, no panel-level surface detail. Importing a real model was investigated
and is not possible from this environment — no CC-licensed Su-30/MiG-29 glTF exists in
reachable sources (GitHub code search returns zero results for `extension:glb su27` and
`extension:gltf mig-29`; the only hits are sci-fi fighters with unclear provenance).
Fidelity beyond this means authoring a proper model, not scraping one.

---

## The flight model

There is a companion Kaggle notebook, [`notebooks/skyward_flight_envelope.ipynb`](notebooks/skyward_flight_envelope.ipynb),
that analyses this model: lift curve, drag polar, stall speeds, Vmax, climb and ceiling, takeoff
and landing distances, the V-n envelope, and a comparison against a real Cessna 172. It is how
two bugs below were found — an unbounded service ceiling and brakes that stopped the aircraft in
twelve metres.

[`notebooks/kaggle_open_model_review.ipynb`](notebooks/kaggle_open_model_review.ipynb) is the
other half: it loads a real open-weights coder (Qwen2.5-Coder, 4-bit, on a free Kaggle GPU), points
it at `flightModel.js` with absolute line numbers in the margin, and writes a line-cited audit,
JSDoc pass and test proposals as downloadable markdown. The model cannot execute anything, so the
line numbers exist to make every claim checkable before it is believed.

`src/aircraft/flightModel.js` is the interesting part. It is not a scripted arcade feel, and it is
not a full 6-DOF blade-element model either — it sits in between, where the numbers that matter
are real:

- **Air density** falls off exponentially with altitude, so climb performance degrades with height.
- **Lift** comes from a real lift curve: `CL = CL0 + CLα·α`, with a post-stall droop past 15.5°
  and an accompanying drag rise. AoA is computed from the air-relative velocity in the body frame.
- **Drag** is `CD0 + k·CL²` plus flap and gear drag.
- **Flaps** add lift and drag, and shift the trimmed angle of attack.
- **Thrust** is 2.85 kN at sea level, tapering with airspeed as prop efficiency drops and with
  air density as the propeller loses bite in thin air, which is what gives the aircraft a real
  service ceiling (about 27,000 ft) instead of an unlimited one.
- **Stall** is emergent, not scripted: pitch up enough and the wing stops flying, the nose drops,
  and the buffet shakes the airframe. Recovery is the real one — unload, add power, then pull.
- **Structural limit** of +3.8 g / −1.5 g on the wing.
- **Ground handling** includes rolling friction, brakes (0.35 g with the pedals through the
  floor, so a landing roll is a few hundred feet and not a few yards), nosewheel steering, and touchdown
  detection that distinguishes a smooth landing from a wingtip strike.
- **Wind and gusts** drift the air mass, so the aircraft is always flying through slowly moving air.

Pitch is commanded as an angle of attack rather than a raw moment. A real elevator works by
changing the tail's angle of attack, and flying that way keeps the handling predictable while
still letting full back-stick reach the stall.

## The world

`src/world/terrain.js` defines the terrain as a pure function of `(x, z)` — value-noise fBm for the
landmass, ridged noise masked into a northern mountain band, a bay to the west, and a sea that
takes over to the south-east. Because the mesh and the collision sampler call the same function,
the aircraft always touches down exactly where the ground is drawn.

The aerodrome sits on a flattened corridor blended into the hills, with a procedurally drawn
asphalt texture (piano keys, centreline dashes, 18/36 designators) sized in real-world metres.

Around it: ~12,000 instanced trees placed by slope and forest density, cloud billboards, a
gradient sky dome with a sun disc, and fog tuned to the sky's horizon colour so the far edge of the
heightmap dissolves rather than ending on a hard line.

## Project layout

```
index.html                 markup: menu, HUD shell, touch layer, dialogs
src/main.js                bootstrap + WebGL capability check
src/styles.css             all UI styling and the responsive HUD layout
src/core/noise.js          value noise, fBm, ridged multifractal
src/world/terrain.js       height field, normals, colours, runway geometry constants
src/world/world.js         sky dome, terrain mesh, water, aerodrome, forest, clouds
src/aircraft/specs.js      the four airframes: mass, wing, thrust, flaps, gauges + analyse()
src/aircraft/flightModel.js aerodynamics, rotation, ground contact, crash detection
src/aircraft/aircraftMesh.js trainer airframe + animated control surfaces, dispatcher
src/aircraft/airframe.js   lofted jet airframes: fuselage rings, airfoil sections, canopy
src/render/airStyles.js    realistic / ink / hologram shading for any aircraft
preview/                   graphics comparison harness (not imported by the game)
src/cameraRig.js           chase / cockpit / wing cameras with smoothing
src/input/controls.js      keyboard + touch + wheel into one command object
src/ui/hud.js              SVG instruments: ASI, attitude, altimeter, compass, VSI
src/ui/menu.js             menu, settings (localStorage), results, help
notebooks/                 flight-envelope analysis + a Kaggle notebook that runs an
                           open-weights coding model over this source
src/audio/audio.js         synthesised engine, wind, stall horn, touchdown, crash
src/game/rings.js          gate course, crossing detection, guidance beam
src/game/game.js           state machine and the frame loop
```

## Notes

- Settings (including the aircraft look) persist in `localStorage` under
  `skyward.settings.v1`; the best course time under
  `skyward.bestRingTime`.
- Graphics quality only changes render resolution — geometry is fixed at load.
- All four airframes take off inside the 1,300 m runway (ground roll 345 m for the trainer,
  560–685 m for the jets at full fuel); nothing needs a longer strip.
- WebGL2 (or WebGL1) is required; the app shows a clear message if the browser can't provide it.
- Verified without a GPU by simulating the flight model numerically and building the world in
  Node (see the test notes in the commit history).
