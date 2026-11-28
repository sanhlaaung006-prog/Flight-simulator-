import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';

// Pre-allocated math objects to guarantee zero GC allocations inside requestAnimationFrame
const _tmpVec3 = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpMat4 = new THREE.Matrix4();

export class Engine {
  constructor(container) {
    this.container = container;
    this.renderer = null;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      60,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.5,
      8000
    );

    // Loaders
    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath('./draco/');

    this.ktx2Loader = new KTX2Loader();
    this.ktx2Loader.setTranscoderPath('./basis/');

    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.setDRACOLoader(this.dracoLoader);

    // Dynamic Resolution Scaling (DRS) state
    this.maxPixelRatio = Math.min(window.devicePixelRatio || 1, 2.0);
    this.minPixelRatio = 0.5;
    this.currentPixelRatio = this.maxPixelRatio;
    this.frameCount = 0;
    this.fpsAccumulator = 0;
    this.lastTime = performance.now();
    this.drsCooldown = 0;

    // Loop & lifecycle
    this.rafId = null;
    this.isDisposed = false;
    this.onUpdate = null; // Callback(dt, elapsed)

    this._onResizeBound = this._onResize.bind(this);
    this._onContextLostBound = this._onContextLost.bind(this);
    this._loopBound = this._loop.bind(this);
  }

  async init() {
    // WebGPURenderer automatically falls back to WebGL2 on older Android WebViews
    this.renderer = new WebGPURenderer({
      antialias: false, // Disabled for mobile fill-rate; rely on DRS + ACESFilmic
      powerPreference: 'high-performance',
      alpha: false
    });

    this.renderer.setPixelRatio(this.currentPixelRatio);
    this.renderer.setSize(
      this.container.clientWidth,
      this.container.clientHeight,
      false
    );

    // Realism without heavy post-processing
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    // Shadow budget: single directional light, low-res PCFSoft
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    await this.renderer.init();

    // Detect GPU/WebGPU limits for KTX2Loader
    this.ktx2Loader.detectSupport(this.renderer);
    this.gltfLoader.setKTX2Loader(this.ktx2Loader);

    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.touchAction = 'none'; // Prevent Android pull-to-refresh / pinch-zoom
    this.container.appendChild(this.renderer.domElement);

    window.addEventListener('resize', this._onResizeBound, { passive: true });
    window.addEventListener('orientationchange', this._onResizeBound, { passive: true });
    this.renderer.domElement.addEventListener('webglcontextlost', this._onContextLostBound, false);

    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this._loopBound);
  }

  _onResize() {
    if (!this.renderer || this.isDisposed) return;
    const width = this.container.clientWidth;
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  _onContextLost(event) {
    event.preventDefault();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  _updateDRS(dt) {
    this.frameCount++;
    this.fpsAccumulator += dt;
    if (this.drsCooldown > 0) this.drsCooldown -= dt;

    // Evaluate FPS every 0.5 seconds
    if (this.fpsAccumulator >= 0.5) {
      const fps = this.frameCount / this.fpsAccumulator;
      this.frameCount = 0;
      this.fpsAccumulator = 0;

      if (this.drsCooldown <= 0) {
        if (fps < 50 && this.currentPixelRatio > this.minPixelRatio) {
          this.currentPixelRatio = Math.max(
            this.minPixelRatio,
            +(this.currentPixelRatio - 0.15).toFixed(2)
          );
          this.renderer.setPixelRatio(this.currentPixelRatio);
          this.drsCooldown = 1.5;
        } else if (fps >= 58 && this.currentPixelRatio < this.maxPixelRatio) {
          this.currentPixelRatio = Math.min(
            this.maxPixelRatio,
            +(this.currentPixelRatio + 0.1).toFixed(2)
          );
          this.renderer.setPixelRatio(this.currentPixelRatio);
          this.drsCooldown = 3.0;
        }
      }
    }
  }

  _loop(now) {
    if (this.isDisposed) return;
    this.rafId = requestAnimationFrame(this._loopBound);

    const dt = Math.min((now - this.lastTime) * 0.001, 0.05); // Clamp dt to prevent physics spikes
    this.lastTime = now;

    this._updateDRS(dt);

    if (this.onUpdate) {
      this.onUpdate(dt, now * 0.001, _tmpVec3, _tmpQuat, _tmpMat4);
    }

    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.isDisposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    window.removeEventListener('resize', this._onResizeBound);
    window.removeEventListener('orientationchange', this._onResizeBound);

    this.scene.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (let i = 0; i < mats.length; i++) {
          const mat = mats[i];
          for (const key in mat) {
            const val = mat[key];
            if (val && typeof val.dispose === 'function' && val.isTexture) {
              val.dispose();
            }
          }
          mat.dispose();
        }
      }
    });

    this.dracoLoader.dispose();
    this.ktx2Loader.dispose();

    if (this.renderer) {
      this.renderer.domElement.removeEventListener('webglcontextlost', this._onContextLostBound);
      this.renderer.dispose();
      if (this.renderer.domElement.parentNode) {
        this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
      }
    }
  }
}
