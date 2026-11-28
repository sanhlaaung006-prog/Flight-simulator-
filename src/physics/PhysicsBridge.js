export class PhysicsBridge {
  constructor() {
    this.worker = new Worker(new URL('./physics.worker.js', import.meta.url), {
      type: 'module'
    });

    this.useShared = typeof SharedArrayBuffer !== 'undefined' && self.crossOriginIsolated;
    this.sharedBuffer = this.useShared ? new SharedArrayBuffer(16 * 4) : null;
    this.stateView = this.useShared
      ? new Float32Array(this.sharedBuffer)
      : new Float32Array(16);

    this.transferPending = false;
    this.isReady = false;

    this.inputs = {
      throttle: 0,
      pitch: 0,
      roll: 0,
      yaw: 0,
      mode: 0, // 0 = aircraft, 1 = drone
      reset: 0
    };

    // Cached latest state for zero-GC reads
    this.latestState = new Float32Array(10);
  }

  init() {
    return new Promise((resolve) => {
      this.worker.onmessage = (e) => {
        const msg = e.data;
        if (msg.type === 'ready') {
          this.isReady = true;
          resolve();
        } else if (msg.type === 'state' && !this.useShared) {
          this.stateView = new Float32Array(msg.buffer);
          this.latestState.set(this.stateView.subarray(0, 10));
          this.transferPending = false;
        }
      };

      this.worker.postMessage({
        type: 'init',
        sharedBuffer: this.sharedBuffer
      });
    });
  }

  setInputs(throttle, pitch, roll, yaw) {
    this.inputs.throttle = throttle;
    this.inputs.pitch = pitch;
    this.inputs.roll = roll;
    this.inputs.yaw = yaw;
  }

  setMode(modeName) {
    this.inputs.mode = modeName === 'drone' ? 1 : 0;
  }

  reset() {
    this.inputs.reset = 1;
  }

  sync(outPos, outQuat, outTelemetry) {
    if (!this.isReady) return;

    if (this.useShared) {
      this.stateView[10] = this.inputs.throttle;
      this.stateView[11] = this.inputs.pitch;
      this.stateView[12] = this.inputs.roll;
      this.stateView[13] = this.inputs.yaw;
      this.stateView[14] = this.inputs.mode;
      if (this.inputs.reset === 1) {
        this.stateView[15] = 1;
        this.inputs.reset = 0;
      }

      outPos.set(this.stateView[0], this.stateView[1], this.stateView[2]);
      outQuat.set(
        this.stateView[3],
        this.stateView[4],
        this.stateView[5],
        this.stateView[6]
      );
      outTelemetry.airspeed = this.stateView[7];
      outTelemetry.altitude = this.stateView[8];
      outTelemetry.verticalSpeed = this.stateView[9];
    } else {
      if (!this.transferPending) {
        this.transferPending = true;
        this.stateView[10] = this.inputs.throttle;
        this.stateView[11] = this.inputs.pitch;
        this.stateView[12] = this.inputs.roll;
        this.stateView[13] = this.inputs.yaw;
        this.stateView[14] = this.inputs.mode;
        if (this.inputs.reset === 1) {
          this.stateView[15] = 1;
          this.inputs.reset = 0;
        }
        this.worker.postMessage(
          { type: 'step', buffer: this.stateView.buffer },
          [this.stateView.buffer]
        );
      }

      outPos.set(this.latestState[0], this.latestState[1], this.latestState[2]);
      outQuat.set(
        this.latestState[3],
        this.latestState[4],
        this.latestState[5],
        this.latestState[6]
      );
      outTelemetry.airspeed = this.latestState[7];
      outTelemetry.altitude = this.latestState[8];
      outTelemetry.verticalSpeed = this.latestState[9];
    }
  }

  dispose() {
    this.worker.terminate();
  }
}
