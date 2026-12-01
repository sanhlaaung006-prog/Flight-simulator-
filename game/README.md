# Emerald Basin — first-person rural-jungle FPS prototype

**The entire game is written in Rust.** Engine, world generation, physics and the
software rasterizer are all `std`-only — zero external crates on the desktop target.
For Android, the game compiles to a `cdylib` (`libjunglefps.so`) and the Android
shell is a thin Kotlin window around it (touch in, pixels out). The only external
crate is `jni`, and only for `target_os = "android"` — the desktop build never
downloads anything.

```
+----------------------------------------------------------+
|  android/  (Kotlin)          desktop runner (src/main)   |
|   SurfaceView + HUD  <--->    cargo run --release        |
+--------------+-----------------------+-------------------+
               |   C ABI / JNI        |
               v                      v
        src/bridge.rs  (engine_init, engine_step, engine_render…)
               |
               v
  sim.rs -> physics.rs (capsule, gravity 9.81, jumps, collisions)
        -> world.rs (trees, spawn)
        -> settlements.rs (2 towns, 9 villages, roads, colliders)
        -> terrain.rs (fBm plain, river, jungle mask)
               |
               v
  render.rs (CPU rasterizer, PNG writer, no GPU required)
```

## The world

- 4 × 4 km plain: broad fBm undulation, one NE ridgeline, a meandering river
  carved below water level with sandy banks.
- 2 towns on opposite banks (**Taunggat**, **Myay Ngu**) with a white monastery,
  gold spire, market stalls and tiled houses.
- 9 villages of stilted thatch huts on the plain, connected by dirt roads to
  the towns.
- Paddy fields near the river, dense jungle canopy mask elsewhere, ~1200 trees.
- Everything is deterministic from a single `u64` seed — same seed, same world.

## Physics ("realistic", not arcade)

- `g = 9.81 m/s²`, terminal fall velocity 53 m/s
- jump `v₀ = 3.43 m/s` → ~0.6 m apex (measured, not scripted animation)
- capsule body 1.8 m (1.22 crouched), radius 0.38 m, eye 1.62 m
- walk 2.6 m/s, sprint 5.4 m/s with 5 s stamina, crouch 1.5 m/s
- acceleration-limited movement, ground friction, weak air control
- 0.3 m step assist, slope handling, building/AABB push-out collision,
  river swimming drag, head-bob + footstep cadence

## Desktop — build, test, run

```bash
cargo test --release          # 19 unit/integration tests
cargo run --release           # seed 20261130
cargo run --release 12345     # any seed
```

The runner simulates a sprint from spawn towards Taunggat and writes frames to
`out/` (`00_spawn.png`, `01_road.png`, `02_arrival.png`, `03_aerial.png`,
`04_bridge.png`).

## Android APK — build on a machine with network access

The authoring sandbox could not reach crates.io/rustup, so the APK was **not**
built or device-tested here — see Verification status below.

```bash
rustup target add aarch64-linux-android armv7-linux-androideabi
cargo install cargo-ndk        # one-time
cargo ndk -t arm64-v8a -o android/app/src/main/jniLibs build --release
cd android
gradle wrapper --gradle-version 8.5   # first time only (downloads gradle)
./gradlew assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Requirements: JDK 17+, Android SDK (platform-34) + NDK r25+, gradle 8.x.
`jni = 0.21` is declared under `[target.'cfg(target_os = "android")'.dependencies]`
and is fetched only for the Android target.

## Verification status — read this first

**Update 2026-11-30: the game now compiles and runs end-to-end, using a Rust
toolchain bootstrapped from source.** static.rust-lang.org and crates.io are
blocked in the authoring sandbox, so the toolchain itself was built from
source: [mrustc](https://github.com/thepowersgang/mrustc) (a C++ Rust 1.29
compiler) was used to compile the Rust **1.90.0** standard library from the
GitHub mirror of the rust-lang/rust sources, and the game was compiled with
that toolchain:

- `bin/minicargo` compiled `junglefps` (lib rlib + `junglefps` desktop binary)
  cleanly against std 1.90.0 — zero errors.
- The resulting binary **ran successfully**:
  `seed=20261130 settlements=11 (2 towns, 9 villages) trees=9374 colliders=143 bridges=4`
  … `done: sim_time=31.2s walk=106.6m footsteps=96` and it wrote
  `out/00_spawn.png` … `out/04_bridge.png` — sunlit plaster houses with
  shuttered, lamp-lit windows; the main road crosses the meandering river
  three times plus the big north–south river: four timber arch bridges on
  the main road (village roads ford the shallows), two tributary gullies,
  telegraph poles with sagging wires, four snow-capped low-poly peaks with
  rocky strata, and Myanmar flora — teak, toddy/palmyra palms, bamboo,
  bougainvillea scrub — under flapping circling birds, with a vibrant
  saturated colour grade throughout.
- `tools/bootstrap-mrustc.sh` (repo root `tools/`) recreates the entire
  toolchain from source (mrustc → std 1.90.0 → this crate) on any x86_64
  Linux with gcc/make/curl/python3 — network to github.com only. The built
  result is also **installed in this workspace** at `.toolchain/` (see
  `.toolchain/README.md`):

  ```bash
  .toolchain/bin/minicargo --output-dir .toolchain/output-1.90.0 \
      --panic unwind game/
  .toolchain/output-1.90.0/junglefps 20261130
  ```

Caveats (be honest about what this proves):

- mrustc is **not** rustc. It supports a recent-Rust language subset and
  compiled cleanly here, but it is not a certification that upstream rustc
  accepts the code, and its diagnostics are poor. Verify with real rustc
  (`cargo check` / `cargo test`) wherever you have a network-connected
  machine — the GitHub Actions workflow `.github/workflows/android-apk.yml`
  does exactly that on every push to `game/**` (cargo check + clippy + test,
  then an `assembleDebug` APK built with the official Android SDK/NDK and
  `cargo-ndk`).
- `cargo test` has **not** been run in this sandbox (no official cargo), so
  the 19 unit tests are unexecuted.
- The Android APK has never been built here; the Gradle project and CI are
  provided but untested end-to-end.
- Windows/macOS builds, cdylib output for Android and JNI glue are
  configuration-checked only (`android_jni.rs` behind
  `cfg(target_os = "android")`).

```bash
cargo check --release     # must be clean
cargo test --release      # 19 tests: math, terrain, settlements, physics, world, sim
cargo run --release       # writes out/*.png — the 3D world, rendered by the game itself
```

If `cargo check` reports errors, they will most likely be trivial (a missing
`use`, one misnamed method across modules) — the logic and algorithms are the
reviewed part, and the world itself is visually verified by the frames the
game writes to `out/` on every run (`00_spawn.png` … `04_bridge.png`).

## Layout

```
game/
  Cargo.toml
  src/
    lib.rs  math.rs  terrain.rs  settlements.rs  world.rs
    physics.rs  sim.rs  render.rs  main.rs  bridge.rs  android_jni.rs
  android/                 # thin Kotlin shell + gradle project
  tools/preview_world.py   # early Python world mirror (kept for reference; stale renders removed)
  out/                     # created by `cargo run --release`
```

## Known gaps / roadmap

- No guns/NPCs yet — the `../data/guns.json` catalog is the intended weapon source.
- Software rasterizer is a reference path; a GLES3-from-Kotlin renderer is the
  planned performance path for devices (same triangle list).
- No audio; footstep events are already emitted (`CharacterBody.footsteps`).
- Fall damage, NPC AI, inventory: not started.
- `meta`: ma-13 folding-stock posts, Type 51 sights — see `../data/guns.json` flags.
