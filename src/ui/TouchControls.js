export class TouchControls {
  constructor() {
    this.mode = 'joysticks'; // 'joysticks' | 'tilt'
    this.throttle = 0;
    this.pitch = 0;
    this.roll = 0;
    this.yaw = 0;

    this.leftZone = document.getElementById('stick-left');
    this.rightZone = document.getElementById('stick-right');
    this.leftKnob = document.getElementById('knob-left');
    this.rightKnob = document.getElementById('knob-right');
    this.tiltWrap = document.getElementById('tilt-throttle-wrap');
    this.tiltThrottle = document.getElementById('tilt-throttle');

    this.leftPointerId = null;
    this.rightPointerId = null;
    this.maxRadius = 42;
    this.keys = {};

    this._bindEvents();
  }

  setControlMode(mode) {
    this.mode = mode === 'tilt' ? 'tilt' : 'joysticks';
    if (this.mode === 'tilt') {
      this.leftZone.style.display = 'none';
      this.rightZone.style.display = 'none';
      this.tiltWrap.style.display = 'block';
    } else {
      this.leftZone.style.display = 'block';
      this.rightZone.style.display = 'block';
      this.tiltWrap.style.display = 'none';
    }
  }

  _bindEvents() {
    const handleStick = (zone, knob, isLeft, e) => {
      const rect = zone.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      let dx = e.clientX - cx;
      let dy = e.clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > this.maxRadius) {
        dx = (dx / dist) * this.maxRadius;
        dy = (dy / dist) * this.maxRadius;
      }
      knob.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;

      const nx = dx / this.maxRadius;
      const ny = -dy / this.maxRadius; // up is positive

      if (isLeft) {
        this.throttle = Math.max(0, (ny + 1) * 0.5);
        this.yaw = -nx;
      } else {
        this.pitch = ny;
        this.roll = nx;
      }
    };

    this.leftZone.addEventListener('pointerdown', (e) => {
      this.leftPointerId = e.pointerId;
      this.leftZone.setPointerCapture(e.pointerId);
      handleStick(this.leftZone, this.leftKnob, true, e);
    });

    this.leftZone.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.leftPointerId) {
        handleStick(this.leftZone, this.leftKnob, true, e);
      }
    });

    const resetLeft = (e) => {
      if (e.pointerId !== this.leftPointerId) return;
      this.leftPointerId = null;
      this.leftKnob.style.transform = 'translate3d(0, 0, 0)';
      this.yaw = 0;
    };
    this.leftZone.addEventListener('pointerup', resetLeft);
    this.leftZone.addEventListener('pointercancel', resetLeft);

    this.rightZone.addEventListener('pointerdown', (e) => {
      this.rightPointerId = e.pointerId;
      this.rightZone.setPointerCapture(e.pointerId);
      handleStick(this.rightZone, this.rightKnob, false, e);
    });

    this.rightZone.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.rightPointerId) {
        handleStick(this.rightZone, this.rightKnob, false, e);
      }
    });

    const resetRight = (e) => {
      if (e.pointerId !== this.rightPointerId) return;
      this.rightPointerId = null;
      this.rightKnob.style.transform = 'translate3d(0, 0, 0)';
      this.pitch = 0;
      this.roll = 0;
    };
    this.rightZone.addEventListener('pointerup', resetRight);
    this.rightZone.addEventListener('pointercancel', resetRight);

    this.tiltThrottle.addEventListener('input', (e) => {
      this.throttle = parseFloat(e.target.value) || 0;
    });

    window.addEventListener('deviceorientation', (e) => {
      if (this.mode !== 'tilt') return;
      const beta = e.beta ?? 0;   // front-back tilt
      const gamma = e.gamma ?? 0; // left-right tilt
      this.pitch = Math.max(-1, Math.min(1, beta / 45));
      this.roll = Math.max(-1, Math.min(1, gamma / 45));
    });

    // Keyboard support for desktop testing
    window.addEventListener('keydown', (e) => {
      this.keys[e.code] = true;
      this._updateKeyboard();
    });
    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
      this._updateKeyboard();
    });
  }

  _updateKeyboard() {
    if (this.keys['KeyW']) this.throttle = Math.min(1, this.throttle + 0.1);
    if (this.keys['KeyS']) this.throttle = Math.max(0, this.throttle - 0.1);
    this.pitch = (this.keys['ArrowDown'] ? 1 : 0) - (this.keys['ArrowUp'] ? 1 : 0);
    this.roll = (this.keys['ArrowRight'] ? 1 : 0) - (this.keys['ArrowLeft'] ? 1 : 0);
    this.yaw = (this.keys['KeyA'] ? 1 : 0) - (this.keys['KeyD'] ? 1 : 0);
  }
}
