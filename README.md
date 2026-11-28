# Skyward — Flight Simulator

A semi-realistic flight simulator that runs in the browser. One light aircraft, a procedural
coastline and mountain range, a flight model that cares about angle of attack, and controls that
work with a keyboard or a pair of thumbs.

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

**Takeoff:** full power, keep straight with the rudder, ease back at ~55 kt. She stalls around
50 kt — the horn is not decorative.

**Landing:** throttle back, 20° of flap, hold 65 kt, and cross the threshold at less than
500 ft/min with the wings level. Anything harder than −900 ft/min is going to bend something.

Two modes:

- **Free flight** — take off and go wherever. Landings are scored but don't end the flight.
- **Ring course** — eight gates laid out over the terrain, then a landing back at the aerodrome
  to finish. Your best time is stored locally.
- **Combat patrol** — six bandits over the bay. Guns are hitscan with visible tracers, bandits
  patrol until you come inside 900 m and then turn in, every hit you take shakes the camera and
  shows in the hull readout, and there is one life. Clear all six to win.

![Combat patrol](screenshots/07-combat.png)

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
src/aircraft/flightModel.js  aerodynamics, rotation, ground contact, crash detection
src/aircraft/aircraftMesh.js low-poly airframe + animated control surfaces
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

- Settings persist in `localStorage` under `skyward.settings.v1`; the best course time under
  `skyward.bestRingTime`.
- Graphics quality only changes render resolution — geometry is fixed at load.
- WebGL2 (or WebGL1) is required; the app shows a clear message if the browser can't provide it.
- Verified without a GPU by simulating the flight model numerically and building the world in
  Node (see the test notes in the commit history).
