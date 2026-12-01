# Bevy migration plan — Emerald Basin (war game)

**Status:** architecture committed 2026-12-01 (Bevy full stack, all-Rust).
**Parent:** repo root `.github/workflows/android-apk.yml` (official stable Rust → cargo check/clippy/test → gradle APK).
**Preceding decisions:** all-Rust wgpu evaluation → Godot+GDExtension evaluation → Bevy full stack (chosen). Software rasterizer is kept as the headless verification path only.

No Bevy code exists yet — this document is the agreed plan. Nothing in this
plan compiles in the authoring sandbox (mrustc cannot build Bevy's proc-macro
tree; crates.io is unreachable). Every stage is verified by CI (`game/**`
triggers) or by a networked dev machine.

---

## 1. Target architecture

```
Flight-simulator-/                  (repo root — workspace)
├─ Cargo.toml                       (NEW: workspace; members: game, bevy-app)
├─ game/                            (junglefps rlib — UNCHANGED semantics)
│   └─ src/                         math, terrain, settlements, world,
│       physics, sim        → pure Rust, zero deps, wasm/Android-safe
│   └─ src/render.rs        → KEPT as headless capture reference renderer
│   └─ src/bridge.rs        → KEPT (JNI path documented as legacy fallback)
├─ bevy-app/                        (NEW binary crate — the actual game)
│   ├─ Cargo.toml                   (bevy + stack, path-dep on junglefps)
│   └─ src/
│       main.rs                     App::new, plugins, window config
│       camera.rs                   first-person controller + head-bob
│       world_render.rs             terrain chunks, settlements, trees→meshes
│       material.rs                 grass/dirt/sand WGSL-ish ShaderMaterial,
│                                     re-implements albedo_detail() tuning
│       capture.rs                  render-to-image → PNG (CI verifier)
│       combat.rs                   M4A1 hitscan, tracers, muzzle flash
│       ai.rs                       soldier FSM (patrol/engage/fallback)
│       vehicle.rs                  rapier raycast vehicle (P4)
│       hud.rs                      egui HUD (P3+) / bevy_ui later
├─ assets/myanmar/*.glb             15 models (task 3) — native loading
│                                     via bevy_gltf; ZERO conversion work
├─ assets/textures/                 generated albedo/normal maps
│                                     (game/tools/make_textures.py exists)
└─ .github/workflows/android-apk.yml (EXTENDED: workspace check; APK via bevy android tooling)
```

**Golden rule:** `junglefps` (game/) stays engine-agnostic. Bevy depends on it,
never the reverse. `render.rs` is never called by the game — it exists so CI
and this sandbox can still emit deterministic `out/*.png` for regression
comparison after the port.

## 2. Stack pinned at scaffold time (official cargo only)

Resolve latest stable at P0; expected shape:

| Crate | Role | Notes |
|---|---|---|
| `bevy` | engine (wgpu, winit, ECS, PBR, `bevy_gltf`, `bevy_animation`, cascaded shadows) | default-features trimmed: drop `bevy_pbr`? NO — keep PBR. Drop `jpeg`, keep `png/webp` |
| `bevy_rapier3d` | rigid bodies, capsule CC, vehicles | vehicle via `RayCastVehicleController` |
| `bevy_hanabi` | GPU particles (muzzle, smoke, tracers, debris) | writer = current `sim.rs` event bus |
| `bevy_egui` | HUD + debug inspector | behind `--features dev-hud`; release builds strip it |
| `bevy_inspector_egui` | runtime tuning | dev-only |
| `bevy_atmosphere` | sky/sun/fog alternative | or hand-rolled gradient WGSL (matches current `fill_sky` exactly) |
| `noise` (optional) | only if re-tuning worldgen; `terrain.rs` vnoise already works | avoid new dep; reuse `vnoise` |

**Do not** let Bevy into `game/`'s `Cargo.toml`. `bevy-app` path-depends on it.
`Cargo.lock` must be committed at P0 (reproducible CI on 4 crates).

## 3. Phase plan (each phase = one PR from a feature branch; no APK until P4)

**P0 — Workspace + CI (1 day)**
- Root `Cargo.toml` workspace; `cargo check/clippy/test` run from root on CI;
  `paths:` filter extended to `bevy-app/**` and `Cargo.lock`.
- Empty `bevy-app` with window + clear color; `golden-capture` job uploads
  `out/*.png` artifacts on every PR (keep software path for diff images).
- Gate: CI green from a cold clone.

**P1 — World you can stand in, headless-verified (2–3 days)**
- Heightmap → chunked meshes (64 m chunks, 2 LOD rings) from `terrain.rs`.
- Grass/dirt/sand/road shading: port `albedo_detail` constants to a WGSL
  `ShaderMaterial` (macro clumps, straw swathes, two-tone hue drift, distance
  fade — same math, GPU cost trivial).
- Sky: gradient pipeline identical to `fill_sky`; ACES is already Bevy's
  default tonemapper (`TonyMcMapface`→ configurable to `AcesFitted`).
  Vignette: fullscreen post pass.
- `capture.rs`: `bevy_render` render-to-image → PNG at 1280×720 seeded exactly
  like `render.rs` → byte-comparable captures vs `captures/`.
- Gate: `out/01_road.png` from Bevy ≈ software capture (±3 % pixel delta);
  CI artifact uploaded.

**P2 — World dressing from existing data (2 days)**
- `settlements.rs` → spawn houses/temple/wells with **existing Myanmar GLBs**
  (`stilt_house`, `taxi`, `tractor`…); roads from `add_road_ribbon` as flat
  strips + rut texture; telegraph poles/wires as prefabs.
- Trees: ~9 400 instances — spawn as `InstancedMesh3d` (custom pipeline or
  `bevy::render::mesh::InstancedMesh`) or 4 instanced draws (teak/palmyra/
  bamboo/scrub). Never 9 400 entities.
- Bridges/fords: from `settlements::Bridge` records.
- Gate: aerial capture shows all 11 settlements, 4 bridges, roads intact.

**P3 — War-game core (3–5 days)**
- Rapier character controller: capsule 0.38 r / 1.8 h, 9.81 g, 53 m/s terminal,
  jump v₀ 3.43, crouch/stand, step assist 0.3 m — semantics lifted from
  `physics.rs` (port the tests to rapier-based integration tests).
- M4A1: hitscan + tracer ribbons (small Hanabi puffs), muzzle flash, impact
  decals; attachment HUD via egui (iron sight, dot).
- Soldier FSM: patrol waypoints along roads → spot (raycast LOS on terrain)
  → engage (rapier `KinematicCharacterController` + navmask or direct steer)
  → fallback. Weapons: single shot / burst. Casualties: ragdoll via rapier
  joints (`BallJoint`).
- Win/lose: mission template "defend Taunggat".
- Gate: 30+ armed NPCs @ 30 fps on 2-core CPU in headless bench (CI job with
  Lavapipe, best effort).

**P4 — Android APK (2–3 days + device time)**
- `bevy-app` built for `aarch64-linux-android` — official android-activity /
  cargo-ndk path; shaders via `bevy_render` naga (no extra toolchain).
- Gradle shell: `game/android/app` re-pointed: Activity → `GameActivity`
  (android-activity) — or keep `SurfaceView` shell with `ANativeWindow` handed
  to wgpu surface. Prefer the android-activity template (less custom code).
- Performance budget (armeabi-v7a excluded — arm64 only):
  720p / 30 fps, ≤ 250 draw calls, shadow map 1024, terrain LOD aggressive
  beyond 250 m, Hanabi emitter budget ≤ 6 simultaneous, NPC skinned anim
  ≤ 60 bones via SSBO palette (wgpu backend does this — the uniform-palette
  wall that ruled out ES 3.0 does not apply).
- Export verification: CI `assembleDebug` artifact; real-device smoke list:
  Mali-G52 (mid), Adreno 618, PowerVR (legacy ref).
- Gate: APK installs, 30 fps scene renders, no driver-specific panic
  (naga/wgpu validation on — catches bad shaders at boot).

**P5 — Content & polish (ongoing)**
- Vehicles (tractor patrol, technical pick-up truck): rapier raycast vehicle,
  AWD, 12 m turning circle, 30 km/h.
- Audio: `bevy_audio` (or `bevy_kira_audio`) — footsteps, gunshots, roosters,
  temple bells; distances-attenuated from `sim.rs` bus.
- Save/mission scripting: RON files in `assets/missions/`.
- Multiplayer evaluation deferred (lightyear) — explicitly out of P1–P4.

## 4. Hard constraints & budgets

| Item | Budget |
|---|---|
| APK size | < 45 MB (arm64-only, GLB compressed via `gltf-transform` meshop |
| Frame | 720p@30 mid-range; 1080p@60 high-end; never 60 on Mali-G31 |
| Shaders | WGSL only; no runtime naga errors in CI logs |
| Rust in `game/` | remains std-only — do not add deps, enforce via `cargo check` on both crates |
| Captures | `out/*.png` CI artifacts, compared against `captures/` baseline |
| Android | arm64-v8a only; API 24+ (Vulkan) |

## 5. Risk register

| Risk | Likelihood | Mitigation |
|---|---|---|
| Bevy API churn (0.x) | high | pin minor version; commit Cargo.lock; one upgrade PR per milestone |
| Android driver bugs (Mali/PowerVR) | medium | shadow 1024, no MSAA on low tier, fallback `bevy_pbr::ShadowMap` off flag |
| Instanced trees perf on Mali | medium | 4 batches + alpha-tested cutout; drop to billboard LOD > 180 m |
| Skinned NPC throughput | low-med | SSBO palettes, ≤ 60 bones, update anim on CPU @ 30 Hz not 60 |
| Scope creep into "full open world" | high | P3 ships one mission; open-world streaming is P6+, not this plan |
| Verification gap (no GPU here) | certain | CI Lavapipe job + dev-machine smoke runs; never claim a perf win without a device number |

## 6. Verification reality check (this sandbox)

- `minicargo`/mrustc cannot build Bevy/rapier/hanabi — **do not attempt**.
- The software rasterizer still runs (`junglefps-render*` processes) and
  produces `captures/*.png` — use it as the visual baseline for P1 diffs.
- Everything P0–P4 compiles on CI via `.github/workflows/android-apk.yml`
  (rustup stable) — that workflow is the project's source of truth, not this
  sandbox.

## 7. Immediate next actions (in order, on approval)

1. Root workspace split + `bevy-app` skeleton + extended CI (needs new pushes;
   user approval to push).
2. P1 capture parity work — the single highest-value de-risk.
3. Wire task-3 GLBs only after P2 begins.

---
*Decision log: wgpu→Godot→Bevy; see conversation or commit messages. P0 skeleton is deliberately boring; the risk lives in P1's capture parity and P3's NPC perf — schedule those earliest.*
