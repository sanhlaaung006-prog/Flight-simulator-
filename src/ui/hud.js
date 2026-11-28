import { clamp } from '../core/noise.js';
import { DEFAULT_GAUGES } from '../aircraft/specs.js';

const KT = 1.94384;
const FT = 3.28084;
const FPM = 196.85;

const svgNS = 'http://www.w3.org/2000/svg';

function el(tag, cls, html) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html !== undefined) n.innerHTML = html;
  return n;
}

function svg(tag, attrs = {}) {
  const n = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}

function polar(cx, cy, r, deg) {
  const rad = ((deg - 90) * Math.PI) / 180;
  return [cx + Math.cos(rad) * r, cy + Math.sin(rad) * r];
}

export class HUD {
  constructor(root) {
    this.root = root;
    this.gauges = { ...DEFAULT_GAUGES };
    this.aircraftId = 'c172';
    this.root.innerHTML = '';
    this.build();
    this.lastWarn = '';
  }

  /** Re-scale the instruments for a different airframe. No-op if unchanged. */
  setAircraft(spec) {
    if (!spec || spec.id === this.aircraftId) return;
    this.aircraftId = spec.id;
    this.gauges = { ...DEFAULT_GAUGES, ...(spec.gauges || {}) };
    this.build();
  }

  build() {
    const G = this.gauges;
    // Rebuilding replaces the instrument cluster; it must never stack a second
    // copy on top (duplicate compass tapes were exactly what happened first).
    this.root.innerHTML = '';
    // ---- top bar: mission + compass ----
    const top = el('div', 'hud-topbar');
    this.mission = el('div', 'mission-panel hidden');
    top.appendChild(this.mission);

    this.compass = this.buildCompass();
    top.appendChild(this.compass.wrap);

    const right = el('div', 'hud-topright');
    this.wind = el('div', 'chip');
    this.viewChip = el('div', 'chip');
    right.append(this.wind, this.viewChip);
    top.appendChild(right);
    this.root.appendChild(top);

    // ---- warnings ----
    this.warnings = el('div', 'hud-warnings');
    this.root.appendChild(this.warnings);

    // ---- instruments ----
    const instruments = el('div', 'hud-instruments');

    this.airspeed = this.buildRoundGauge({
      label: 'IAS',
      unit: 'kt',
      min: 0,
      max: G.speedMax,
      majorStep: G.speedMajor,
      minorStep: G.speedMinor,
      startAngle: -130,
      endAngle: 130,
      redline: G.redline,
      white: G.white,
    });
    instruments.appendChild(this.airspeed.wrap);

    this.attitude = this.buildAttitude();
    instruments.appendChild(this.attitude.wrap);

    this.altimeter = this.buildRoundGauge({
      label: 'ALT',
      unit: 'ft',
      min: 0,
      max: G.altMax,
      majorStep: G.altMajor,
      minorStep: G.altMinor,
      startAngle: -130,
      endAngle: 130,
      format: (v) => Math.round(v / 10) * 10,
    });
    instruments.appendChild(this.altimeter.wrap);

    this.vsi = this.buildVSI(G.vsiMax);
    instruments.appendChild(this.vsi.wrap);

    this.root.appendChild(instruments);

    // ---- bottom strip ----
    const bottom = el('div', 'hud-bottom');
    this.status = el('div', 'status-strip');
    this.status.innerHTML = `
      <div class="stat"><span class="stat-label">THR</span><span class="stat-value" id="stat-throttle">0%</span></div>
      <div class="stat"><span class="stat-label">FLAP</span><span class="stat-value" id="stat-flaps">UP</span></div>
      <div class="stat"><span class="stat-label">G</span><span class="stat-value" id="stat-g">1.0</span></div>
      <div class="stat"><span class="stat-label">AGL</span><span class="stat-value" id="stat-agl">0</span></div>
    `;
    bottom.appendChild(this.status);
    this.throttleBar = el('div', 'throttle-bar', '<div class="throttle-fill" id="throttle-fill"></div>');
    bottom.appendChild(this.throttleBar);
    this.root.appendChild(bottom);

    this.throttleFill = this.root.querySelector('#throttle-fill');
    this.statThrottle = this.root.querySelector('#stat-throttle');
    this.statFlaps = this.root.querySelector('#stat-flaps');
    this.statG = this.root.querySelector('#stat-g');
    this.statAgl = this.root.querySelector('#stat-agl');

    // canvas-free warning banner
    this.banner = el('div', 'banner hidden');
    this.root.appendChild(this.banner);
  }

  buildCompass() {
    const wrap = el('div', 'compass');
    const width = 420;
    const pxPerDeg = 2.6;
    const s = svg('svg', { viewBox: `0 0 ${width} 56`, class: 'compass-svg' });

    const inner = svg('g');
    const labels = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };

    for (let deg = -360; deg <= 720; deg += 5) {
      const x = width / 2 + deg * pxPerDeg;
      const norm = ((deg % 360) + 360) % 360;
      const major = norm % 30 === 0;
      const line = svg('line', {
        x1: x,
        y1: major ? 30 : 38,
        x2: x,
        y2: 44,
        stroke: major ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.4)',
        'stroke-width': major ? 1.6 : 1,
      });
      inner.appendChild(line);

      if (major) {
        const t = svg('text', {
          x,
          y: 24,
          'text-anchor': 'middle',
          fill: 'rgba(255,255,255,0.95)',
          'font-size': labels[norm] ? 15 : 12,
          'font-weight': labels[norm] ? 700 : 500,
          'font-family': 'inherit',
        });
        t.textContent = labels[norm] ?? String(norm);
        inner.appendChild(t);
      }
    }
    s.appendChild(inner);

    // Centre pointer.
    const pointer = svg('path', { d: `M ${width / 2 - 6} 2 L ${width / 2 + 6} 2 L ${width / 2} 10 Z`, fill: '#ffd166' });
    s.appendChild(pointer);
    wrap.appendChild(s);

    const readout = el('div', 'compass-readout', '000');
    wrap.appendChild(readout);

    return { wrap, inner, readout, width, pxPerDeg };
  }

  buildRoundGauge(cfg) {
    const size = 150;
    const wrap = el('div', 'gauge');
    const s = svg('svg', { viewBox: `0 0 ${size} ${size}`, class: 'gauge-svg' });
    const cx = size / 2;
    const cy = size / 2;
    const r = size / 2 - 4;

    s.appendChild(svg('circle', { cx, cy, r, fill: 'rgba(10,16,24,0.55)', stroke: 'rgba(255,255,255,0.16)', 'stroke-width': 1.5 }));

    const angleFor = (v) =>
      cfg.startAngle + ((v - cfg.min) / (cfg.max - cfg.min)) * (cfg.endAngle - cfg.startAngle);

    // White arc (operating range).
    if (cfg.white) {
      const a1 = angleFor(cfg.white[0]);
      const a2 = angleFor(cfg.white[1]);
      const [x1, y1] = polar(cx, cy, r - 8, a1);
      const [x2, y2] = polar(cx, cy, r - 8, a2);
      s.appendChild(
        svg('path', {
          d: `M ${x1} ${y1} A ${r - 8} ${r - 8} 0 ${a2 - a1 > 180 ? 1 : 0} 1 ${x2} ${y2}`,
          stroke: 'rgba(255,255,255,0.75)',
          'stroke-width': 3,
          fill: 'none',
        })
      );
    }

    for (let v = cfg.min; v <= cfg.max; v += cfg.minorStep) {
      const a = angleFor(v);
      const major = (v - cfg.min) % cfg.majorStep === 0;
      const [x1, y1] = polar(cx, cy, r - (major ? 16 : 8), a);
      const [x2, y2] = polar(cx, cy, r - 3, a);
      s.appendChild(
        svg('line', {
          x1, y1, x2, y2,
          stroke: major ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.45)',
          'stroke-width': major ? 2 : 1,
        })
      );
      // Skip labels in the top and bottom wedges so they never collide with
      // the gauge caption or the digital readout.
      const labelFits = Math.abs(a) > 20 && Math.abs(a) < 102;
      if (major && labelFits) {
        const [tx, ty] = polar(cx, cy, r - 26, a);
        const t = svg('text', {
          x: tx, y: ty + 4,
          'text-anchor': 'middle',
          fill: 'rgba(255,255,255,0.8)',
          'font-size': 10,
          'font-family': 'inherit',
        });
        t.textContent = cfg.minorStep >= 500 ? `${v / 1000}k` : v;
        s.appendChild(t);
      }
    }

    // Redline tick.
    if (cfg.redline) {
      const a = angleFor(cfg.redline);
      const [x1, y1] = polar(cx, cy, r - 16, a);
      const [x2, y2] = polar(cx, cy, r - 3, a);
      s.appendChild(svg('line', { x1, y1, x2, y2, stroke: '#ff5d5d', 'stroke-width': 3 }));
    }

    // Needle.
    const needle = svg('g');
    needle.appendChild(
      svg('path', {
        d: `M ${cx - 3} ${cy + 8} L ${cx} ${cy - r + 14} L ${cx + 3} ${cy + 8} Z`,
        fill: '#ffffff',
        'stroke': 'rgba(0,0,0,0.35)',
        'stroke-width': 0.5,
      })
    );
    s.appendChild(needle);
    s.appendChild(svg('circle', { cx, cy, r: 5, fill: '#d7dee6' }));

    const readout = svg('text', {
      x: cx, y: cy + 34,
      'text-anchor': 'middle',
      fill: '#ffffff',
      'font-size': 17,
      'font-weight': 700,
      'font-family': 'inherit',
      class: 'gauge-readout',
    });
    readout.textContent = '0';
    s.appendChild(readout);

    const label = svg('text', {
      x: cx, y: cy - 30,
      'text-anchor': 'middle',
      fill: 'rgba(160,200,240,0.9)',
      'font-size': 9,
      'letter-spacing': '1.5',
      'font-family': 'inherit',
    });
    label.textContent = cfg.label;
    s.appendChild(label);

    wrap.appendChild(s);
    return { wrap, needle, readout, angleFor, cfg, cx, cy };
  }

  buildAttitude() {
    const wrap = el('div', 'attitude');
    const size = 210;
    const s = svg('svg', { viewBox: `0 0 ${size} ${size}`, class: 'attitude-svg' });

    const defs = svg('defs');
    const clip = svg('clipPath', { id: 'attitude-clip' });
    clip.appendChild(svg('circle', { cx: 105, cy: 105, r: 92 }));
    defs.appendChild(clip);
    s.appendChild(defs);

    s.appendChild(svg('circle', { cx: 105, cy: 105, r: 96, fill: 'rgba(8,14,22,0.6)' }));

    const g = svg('g', { 'clip-path': 'url(#attitude-clip)' });
    const rot = svg('g');

    // Sky and ground halves.
    rot.appendChild(svg('rect', { x: -260, y: -420, width: 520, height: 420, fill: '#2b5c7e' }));
    rot.appendChild(svg('rect', { x: -260, y: 0, width: 520, height: 420, fill: '#57452f' }));
    rot.appendChild(svg('line', { x1: -260, y1: 0, x2: 260, y2: 0, stroke: '#ffffff', 'stroke-width': 2 }));

    // Pitch ladder.
    for (let p = -60; p <= 60; p += 5) {
      if (p === 0) continue;
      const y = -p * 2.4;
      const major = p % 10 === 0;
      const half = major ? 34 : 18;
      rot.appendChild(
        svg('line', {
          x1: -half, y1: y, x2: half, y2: y,
          stroke: `rgba(255,255,255,${major ? 0.85 : 0.4})`,
          'stroke-width': major ? 1.4 : 1,
        })
      );
      if (major) {
        for (const sx of [-1, 1]) {
          const t = svg('text', {
            x: sx * (half + 14), y: y + 4,
            'text-anchor': 'middle',
            fill: 'rgba(255,255,255,0.75)',
            'font-size': 9,
            'font-family': 'inherit',
          });
          t.textContent = Math.abs(p);
          rot.appendChild(t);
        }
      }
    }
    rot.setAttribute('transform', 'translate(105,105)');
    g.appendChild(rot);
    s.appendChild(g);

    // Fixed aircraft symbol.
    s.appendChild(svg('path', { d: 'M 45 105 L 85 105 L 92 114 L 96 114 L 92 105 M 165 105 L 125 105 L 118 114 L 114 114 L 118 105', stroke: '#ffd166', 'stroke-width': 2.6, fill: 'none', 'stroke-linecap': 'round' }));
    s.appendChild(svg('circle', { cx: 105, cy: 105, r: 2.6, fill: '#ffd166' }));

    // Bank scale.
    const bankArc = svg('g');
    for (const b of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
      const rad = ((b - 90) * Math.PI) / 180;
      const r1 = b % 30 === 0 ? 88 : 92;
      const x1 = 105 + Math.cos(rad) * r1;
      const y1 = 105 + Math.sin(rad) * r1;
      const x2 = 105 + Math.cos(rad) * 96;
      const y2 = 105 + Math.sin(rad) * 96;
      bankArc.appendChild(svg('line', { x1, y1, x2, y2, stroke: 'rgba(255,255,255,0.6)', 'stroke-width': b % 30 === 0 ? 2 : 1 }));
    }
    s.appendChild(bankArc);

    const bankPointer = svg('path', { d: 'M 105 9 L 99 20 L 111 20 Z', fill: '#ffd166' });
    s.appendChild(bankPointer);

    wrap.appendChild(s);
    return { wrap, rot, bankPointer };
  }

  buildVSI(scale = 2000) {
    // A slim vertical speed tape, styled like the glass instruments.
    const wrap = el('div', 'vsi');
    const s = svg('svg', { viewBox: '0 0 44 116', class: 'vsi-svg' });
    const cx = 22;
    const top = 14;
    const bottom = 92;
    const mid = (top + bottom) / 2;

    s.appendChild(svg('line', { x1: cx, y1: top, x2: cx, y2: bottom, stroke: 'rgba(255,255,255,0.18)', 'stroke-width': 3, 'stroke-linecap': 'round' }));
    s.appendChild(svg('line', { x1: cx - 7, y1: mid, x2: cx + 7, y2: mid, stroke: 'rgba(255,255,255,0.5)', 'stroke-width': 1.2 }));

    for (const f of [0.25, 0.75]) {
      const y = top + (bottom - top) * f;
      s.appendChild(svg('line', { x1: cx - 4, y1: y, x2: cx + 4, y2: y, stroke: 'rgba(255,255,255,0.28)', 'stroke-width': 1 }));
    }

    const marker = svg('rect', { x: cx - 9, y: mid - 4, width: 18, height: 9, rx: 3, fill: '#7ee0b0' });
    s.appendChild(marker);

    const up = svg('text', { x: cx, y: 9, 'text-anchor': 'middle', fill: 'rgba(255,255,255,0.45)', 'font-size': 7, 'font-family': 'inherit' });
    up.textContent = `+${scale / 1000}`;
    s.appendChild(up);
    const dn = svg('text', { x: cx, y: 107, 'text-anchor': 'middle', fill: 'rgba(255,255,255,0.45)', 'font-size': 7, 'font-family': 'inherit' });
    dn.textContent = `-${scale / 1000}`;
    s.appendChild(dn);

    const label = svg('text', { x: cx, y: 113, 'text-anchor': 'middle', fill: 'rgba(160,200,240,0.75)', 'font-size': 7, 'letter-spacing': '1', 'font-family': 'inherit' });
    label.textContent = 'VSI';
    s.appendChild(label);

    wrap.appendChild(s);
    return { wrap, marker, mid, top, bottom, scale };
  }

  /* --------------------------------------------------------------- frame -- */
  update(t, dt) {
    const kt = t.airspeedKt;
    const altFt = t.altitudeFt;
    const vsiFpm = t.vsiFpm;

    // Airspeed needle (clamped to the dial).
    this.airspeed.needle.setAttribute(
      'transform',
      `rotate(${this.airspeed.angleFor(clamp(kt, 0, this.airspeed.cfg.max))} ${this.airspeed.cx} ${this.airspeed.cy})`
    );
    this.airspeed.readout.textContent = String(Math.round(kt)).padStart(3, '0');

    this.altimeter.needle.setAttribute(
      'transform',
      `rotate(${this.altimeter.angleFor(clamp(altFt, 0, this.altimeter.cfg.max))} ${this.altimeter.cx} ${this.altimeter.cy})`
    );
    this.altimeter.readout.textContent = Math.round(altFt).toLocaleString('en-US');

    // Attitude.
    const pitchPx = clamp(t.pitchDeg, -90, 90) * 2.4;
    const bankDeg = clamp(t.bankDeg, -180, 180);
    this.attitude.rot.setAttribute('transform', `translate(105,${105 + pitchPx}) rotate(${-bankDeg})`);
    this.attitude.bankPointer.setAttribute('transform', `rotate(${bankDeg} 105 105)`);

    // Compass.
    const heading = ((t.heading % 360) + 360) % 360;
    const { width, pxPerDeg } = this.compass;
    this.compass.inner.setAttribute('transform', `translate(${width / 2 - heading * pxPerDeg}, 0)`);
    this.compass.readout.textContent = String(Math.round(heading) % 360).padStart(3, '0') + '°';

    // VSI: map the airframe's climb-rate range onto the tape.
    const { top, bottom } = this.vsi;
    const vsiY = (top + bottom) / 2 - clamp(vsiFpm / this.vsi.scale, -1, 1) * ((bottom - top) / 2);
    this.vsi.marker.setAttribute('y', vsiY - 4.5);

    // Status strip.
    this.statThrottle.textContent = `${Math.round(t.throttle * 100)}%`;
    this.statFlaps.textContent = t.flapsLabel;
    this.statG.textContent = t.gLoad.toFixed(1);
    this.statAgl.textContent = `${Math.max(0, Math.round(t.aglFt))}`;
    this.throttleFill.style.height = `${t.throttle * 100}%`;
    this.throttleFill.classList.toggle('reverse', t.throttle < 0.05 && t.braking);

    this.viewChip.textContent = t.viewLabel;
    this.wind.textContent = t.windLabel;

    this.updateWarnings(t, dt);
    this.updateMission(t);
  }

  updateWarnings(t, dt) {
    const active = [];
    if (t.stalled) active.push({ key: 'stall', text: 'STALL', cls: 'warn-danger' });
    if (t.pullUp) active.push({ key: 'pullup', text: 'TERRAIN — PULL UP', cls: 'warn-danger' });
    if (Math.abs(t.bankDeg) > 55 && !t.onGround) active.push({ key: 'bank', text: 'BANK ANGLE', cls: 'warn-caution' });
    if (t.overspeed) active.push({ key: 'overspeed', text: 'OVERSPEED', cls: 'warn-caution' });
    if (t.onGround && t.groundSpeedKt < 2 && t.throttle > 0.5) active.push({ key: 'parking', text: 'BRAKES ON — RELEASE TO TAXI', cls: 'warn-info' });

    const key = active.map((a) => a.key).join(',');
    if (key !== this.lastWarn) {
      this.warnings.innerHTML = active
        .map((a) => `<div class="warn ${a.cls}">${a.text}</div>`)
        .join('');
      this.lastWarn = key;
    }
    if (t.stalled) this.root.classList.add('shake-mild');
    else this.root.classList.remove('shake-mild');
  }

  updateMission(t) {
    const m = t.mission;
    if (!m) {
      if (this._missionKey !== 'hidden') {
        this.mission.classList.add('hidden');
        this._missionKey = 'hidden';
      }
      return;
    }

    // Rebuilding innerHTML every frame is wasteful; only touch the DOM when a
    // displayed value actually changes.
    const key = `${m.title}|${m.timerText}|${m.progressText}|${m.nextText}|${m.progressPct.toFixed(1)}`;
    if (this._missionKey === key) return;
    this._missionKey = key;

    this.mission.classList.remove('hidden');
    this.mission.innerHTML = `
      <div class="mission-row">
        <span class="mission-title">${m.title}</span>
        <span class="mission-timer">${m.timerText}</span>
      </div>
      <div class="mission-row mission-sub">
        <span>${m.progressText}</span>
        <span class="mission-next">${m.nextText}</span>
      </div>
      <div class="mission-bar"><div class="mission-bar-fill" style="width:${m.progressPct}%"></div></div>
    `;
  }

  showBanner(text, kind = 'info', duration = 2600) {
    this.banner.textContent = text;
    this.banner.className = `banner ${kind}`;
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => {
      this.banner.classList.add('hidden');
    }, duration);
  }

  setVisible(v) {
    this.root.classList.toggle('hidden', !v);
  }
}

export { KT, FT, FPM };
