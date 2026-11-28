# Flight & Drone Simulator (Mobile-First Three.js + Rapier3D)

A high-performance 3D Flight & Drone Simulator targeting **60 FPS on low-end Android devices** (Android 10+, Mali-G52, 3GB RAM) using **Three.js (`WebGPURenderer` with WebGL2 fallback)**, **Rapier3D WASM** in a Web Worker, **Vite**, and **CapacitorJS**.

## Current Progress
- **Phase 1 (Core Engine):** `src/core/Engine.js` with `WebGPURenderer`, `DRACOLoader` + `KTX2Loader`, `ACESFilmicToneMapping`, Dynamic Resolution Scaling (`0.5`–`2.0` pixel ratio), zero-GC pre-allocated math objects, and `.dispose()` cleanup.
- **Phase 2 (Physics & Scene):**
  - `src/physics/physics.worker.js` & `src/physics/PhysicsBridge.js`: 60Hz Rapier3D physics in a Web Worker supporting both **Aircraft** and **Drone** flight models via `SharedArrayBuffer` (with `Transferable Float32Array` fallback).
  - `src/core/SceneManager.js`: Procedural valley/mountain terrain, airfield runway with instanced markings, instanced hangars, instanced clouds, 1 low-res directional shadow, `.glb` model import, and **Chase Cam / Cockpit View**.
- **Phase 3 (Controls & UI):** `index.html`, `src/ui/TouchControls.js`, and `src/main.js` with multi-touch **Dual Virtual Joysticks**, **Tilt + Throttle** (`deviceorientation`), desktop keyboard controls, and a Settings modal.
- **Phase 4 (Capacitor Config):** `capacitor.config.json` added (Android APK build deferred until core game polish is complete).

## Next Session Focus
- Core game polish: HUD attitude/horizon indicator, Web Audio engine/propeller sound, and flight physics tuning.
