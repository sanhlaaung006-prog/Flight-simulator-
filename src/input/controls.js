import { clamp } from '../core/noise.js';

/**
 * Unified control source: keyboard, mouse-wheel throttle, and touch.
 * Produces a command object consumed by the flight model each frame.
 */
export class Controls {
  constructor(options = {}) {
    this.settings = options.settings;
    this.onAction = options.onAction || (() => {});
    this.enabled = false;

    this.elevator = 0;
    this.aileron = 0;
    this.rudder = 0;
    this.throttle = 0;
    this.brake = 0;

    this.keys = new Set();
    this.pitchAxis = 0;
    this.rollAxis = 0;
    this.yawAxis = 0;

    this.touchStick = { x: 0, y: 0, active: false };
    this.touchThrottle = null; // null = not dragging
    this.touchRudder = 0;
    this.touchBrake = false;

    this._bindKeyboard();
    this._bindTouch();
  }

  _bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      const code = e.code;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(code);

      if (!this.enabled) return;
      switch (code) {
        case 'KeyC':
          this.onAction('camera');
          break;
        case 'KeyF':
          this.onAction('flaps');
          break;
        case 'KeyP':
        case 'Escape':
          this.onAction('pause');
          break;
        case 'KeyR':
          this.onAction('restart');
          break;
        case 'KeyM':
          this.onAction('mute');
          break;
        case 'KeyH':
          this.onAction('help');
          break;
        case 'KeyG':
          this.onAction('gear');
          break;
        case 'KeyV':
          this.onAction('view-toggle');
          break;
        default:
          break;
      }
    });

    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.pitchAxis = this.rollAxis = this.yawAxis = 0;
    });

    window.addEventListener(
      'wheel',
      (e) => {
        if (!this.enabled) return;
        this.onAction('throttle-delta', -Math.sign(e.deltaY) * 0.05);
      },
      { passive: true }
    );
  }

  _bindTouch() {
    const stick = document.getElementById('stick-base');
    const knob = document.getElementById('stick-knob');
    const throttleTrack = document.getElementById('throttle-track');
    const throttleKnob = document.getElementById('throttle-knob');
    const rudderL = document.getElementById('rudder-left');
    const rudderR = document.getElementById('rudder-right');
    const brakeBtn = document.getElementById('brake-btn');

    if (!stick) return;

    let stickId = null;
    let throttleId = null;

    // Pointer capture is a nicety, not a requirement: some browsers throw on
    // synthetic or already-released pointers, and dragging still works without it.
    const capture = (el, id) => {
      try {
        el.setPointerCapture(id);
      } catch {
        /* ignore */
      }
    };

    const radius = () => stick.clientWidth * 0.42;

    const onStickMove = (e) => {
      const rect = stick.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = (e.clientX - cx) / radius();
      let dy = (e.clientY - cy) / radius();
      const len = Math.hypot(dx, dy);
      if (len > 1) {
        dx /= len;
        dy /= len;
      }
      this.touchStick.x = dx;
      this.touchStick.y = dy;
      knob.style.transform = `translate(${dx * radius()}px, ${dy * radius()}px)`;
    };

    stick.addEventListener('pointerdown', (e) => {
      stickId = e.pointerId;
      this.touchStick.active = true;
      capture(stick, e.pointerId);
      onStickMove(e);
      stick.classList.add('active');
    });
    stick.addEventListener('pointermove', (e) => {
      if (e.pointerId !== stickId) return;
      onStickMove(e);
    });
    const endStick = (e) => {
      if (e.pointerId !== stickId) return;
      stickId = null;
      this.touchStick.x = 0;
      this.touchStick.y = 0;
      this.touchStick.active = false;
      knob.style.transform = 'translate(0px, 0px)';
      stick.classList.remove('active');
    };
    stick.addEventListener('pointerup', endStick);
    stick.addEventListener('pointercancel', endStick);

    // Throttle slider.
    const setThrottleFromPointer = (e) => {
      const rect = throttleTrack.getBoundingClientRect();
      const t = 1 - clamp((e.clientY - rect.top) / rect.height, 0, 1);
      this.touchThrottle = t;
      this.setThrottle(t); // drives the actual power setting, not just the knob
    };
    throttleTrack.addEventListener('pointerdown', (e) => {
      throttleId = e.pointerId;
      capture(throttleTrack, e.pointerId);
      setThrottleFromPointer(e);
    });
    throttleTrack.addEventListener('pointermove', (e) => {
      if (e.pointerId !== throttleId) return;
      setThrottleFromPointer(e);
    });
    const endThrottle = (e) => {
      if (e.pointerId !== throttleId) return;
      throttleId = null;
    };
    throttleTrack.addEventListener('pointerup', endThrottle);
    throttleTrack.addEventListener('pointercancel', endThrottle);

    const holdButton = (el, onDown, onUp) => {
      if (!el) return;
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        capture(el, e.pointerId);
        el.classList.add('pressed');
        onDown();
      });
      const up = () => {
        el.classList.remove('pressed');
        onUp();
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('pointerleave', up);
    };

    holdButton(rudderL, () => (this.touchRudder = -1), () => (this.touchRudder = 0));
    holdButton(rudderR, () => (this.touchRudder = 1), () => (this.touchRudder = 0));
    holdButton(brakeBtn, () => (this.touchBrake = true), () => (this.touchBrake = false));
    holdButton(document.getElementById('fire-btn'),
      () => (this.touchFire = true), () => (this.touchFire = false));

    // Action buttons in the touch layer.
    document.querySelectorAll('[data-action]').forEach((el) => {
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.onAction(el.dataset.action);
      });
    });
  }

  /** Recompute the command object. Called once per frame. */
  poll() {
    const keys = this.keys;
    const invert = this.settings?.invertPitch ? -1 : 1;

    // Keyboard axes (intuitive: forward key climbs).
    let pitch = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) pitch += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) pitch -= 1;

    let roll = 0;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) roll -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) roll += 1;

    let yaw = 0;
    if (keys.has('KeyQ')) yaw -= 1;
    if (keys.has('KeyE')) yaw += 1;

    // Touch stick: drag up = climb, drag right = roll right.
    if (this.touchStick.active) {
      pitch = -this.touchStick.y;
      roll = this.touchStick.x;
    }
    if (this.touchRudder !== 0) yaw = this.touchRudder;

    this.pitchAxis = pitch * invert;
    this.rollAxis = roll;
    this.yawAxis = yaw;

    const sensitivity = this.settings?.sensitivity ?? 1;
    this.elevator = clamp(this.pitchAxis * sensitivity, -1, 1);
    this.aileron = clamp(this.rollAxis * sensitivity, -1, 1);
    this.rudder = clamp(this.yawAxis, -1, 1);

    let brake = this.touchBrake || keys.has('KeyB') ? 1 : 0;
    if (keys.has('Space')) brake = 1;
    this.brake = brake;

    return {
      elevator: this.elevator,
      aileron: this.aileron,
      rudder: this.rudder,
      throttle: this.throttle,
      brake: this.brake,
      firing: Boolean(this.touchFire) || keys.has('KeyJ'),
    };
  }

  adjustThrottle(delta) {
    this.throttle = clamp(this.throttle + delta, 0, 1);
    const knob = document.getElementById('throttle-knob');
    if (knob) knob.style.bottom = `${this.throttle * 100}%`;
  }

  setThrottle(v) {
    this.throttle = clamp(v, 0, 1);
    const knob = document.getElementById('throttle-knob');
    if (knob) knob.style.bottom = `${this.throttle * 100}%`;
  }

  keyboardThrottle(dt) {
    if (!this.enabled) return;
    const up = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('Equal');
    const down = this.keys.has('ControlLeft') || this.keys.has('ControlRight') || this.keys.has('Minus');
    if (up) this.adjustThrottle(dt * 0.7);
    if (down) this.adjustThrottle(-dt * 0.7);
  }
}
