# Graphics comparison — preview only

> **Status:** all three looks now ship in the game under Settings → *Aircraft look*
> (see `src/render/airStyles.js`). This folder stays as the side-by-side comparison
> harness and as the place to try a look before wiring it up.

Three candidate looks for the aircraft, rendered on a rebuilt airframe. **Nothing in
`src/` or `index.html` was modified for this**: the preview imports nothing from the
game and the game imports nothing from the preview. Delete this folder and the
simulator is exactly as it shipped.

```
/preview/graphics.html?styles=sculpted,cel,neon&aircraft=su30   all three, side by side
/preview/graphics.html?style=sculpted&aircraft=su30             one look
/preview/graphics.html?style=neon&aircraft=mig29                other airframes
```

With `npm run dev` already running, open `http://localhost:5174/preview/graphics.html`.

## What the three look like

| Option | Look | How it is built |
| --- | --- | --- |
| **A — Sculpted** (`shots/a-sculpted.png`) | Photo-ish plastic model against a sky | PBR + environment map, procedural panel lines and rivets, clearcoat, soft sun shadow |
| **B — Ink** (`shots/b-ink.png`) | Clean illustrated poster | Stepped toon bands with inverted-hull ink outlines, flat background, blob shadow |
| **C — Hologram** (`shots/c-hologram.png`) | Sci-fi / night HUD | Dark metal hull with an environment map, glowing edge lines on every surface, rim light, bloom |

`shots/compare.png` lines all three up from the same camera.

## Shared airframe work

The geometry is the same in all three (only shading differs), and it is a rebuild of
what the game ships:

- fuselage lofted from 54 swept superellipse rings with a drooped nose, flat underside
  and a blended dorsal spine, closed at both ends
- wings, stabilators and fins lofted from real NACA-style airfoil sections at each span
  station, so leading edges are rounded and trailing edges are thin
- canopy lofted as its own bubble with a windscreen bow, instead of a buried sphere
- intakes, nozzle rings, afterburner glow and plumes, nav lights
- a signed-volume check flips any skin that lofts inside-out (this was the bug that made
  every option light up black at first)

Dimensions come from the real aircraft — Su-30SME 21.9 m long, 14.7 m span, 7.5 m root
chord, 42° leading-edge sweep — with the MiG-29 and Yak-130 derived from their own
length and span.

It is a stylised model, not a faithful Flanker: no gear, no stores, no surface detail
beyond panelling. If photo-fidelity is the goal, the honest route is a licensed glTF
model loaded with `GLTFLoader` rather than more hand-lofting.
