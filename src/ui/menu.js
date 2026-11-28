const $ = (id) => document.getElementById(id);

export const STORAGE_KEY = 'skyward.settings.v1';

export function loadSettings() {
  const defaults = {
    aircraft: 'c172',
    airStyle: 'realistic',
    quality: 'high',
    touch: 'auto',
    invertPitch: false,
    wind: true,
    sound: true,
    sensitivity: 1,
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* private mode — settings just won't persist */
  }
}

export class MenuUI {
  constructor({ settings, onStart, onResume, onRestart, onMenu, onSettingsChange, onSoundToggle }) {
    this.settings = settings;
    this.onStart = onStart;
    this.onResume = onResume;
    this.onRestart = onRestart;
    this.onMenu = onMenu;
    this.onSettingsChange = onSettingsChange;
    this.onSoundToggle = onSoundToggle;

    this.$menu = $('menu');
    this.$pause = $('pause');
    this.$result = $('result');
    this.$settings = $('settings');
    this.$help = $('help');
    this.$loading = $('loading');

    this.settingsReturn = 'menu';

    this.bind();
    this.sync();
  }

  bind() {
    $('btn-free').addEventListener('click', () => this.onStart('free'));
    $('btn-rings').addEventListener('click', () => this.onStart('rings'));
    $('btn-combat').addEventListener('click', () => this.onStart('combat'));

    $('btn-help').addEventListener('click', () => this.openHelp('menu'));
    $('btn-help-close').addEventListener('click', () => this.closeHelp());

    $('btn-settings').addEventListener('click', () => this.openSettings('menu'));
    $('btn-pause-settings').addEventListener('click', () => this.openSettings('pause'));
    $('btn-settings-close').addEventListener('click', () => this.closeSettings());

    $('btn-resume').addEventListener('click', () => this.onResume());
    $('btn-restart').addEventListener('click', () => this.onRestart());
    $('btn-menu').addEventListener('click', () => this.onMenu());
    $('btn-again').addEventListener('click', () => this.onRestart());
    $('btn-result-menu').addEventListener('click', () => this.onMenu());

    document.querySelectorAll('.segmented').forEach((group) => {
      group.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-value]');
        if (!btn) return;
        const key = group.dataset.setting;
        const raw = btn.dataset.value;
        const value = raw === 'on' ? true : raw === 'off' ? false : raw === 'auto' ? 'auto' : raw;
        this.settings[key] = value;
        saveSettings(this.settings);
        this.sync();
        this.onSettingsChange(key, value);
      });
    });

    const slider = $('sensitivity');
    slider.addEventListener('input', () => {
      this.settings.sensitivity = parseFloat(slider.value);
      $('sensitivity-value').textContent = this.settings.sensitivity.toFixed(2).replace(/0$/, '');
      saveSettings(this.settings);
      this.onSettingsChange('sensitivity', this.settings.sensitivity);
    });

    // Esc closes the topmost dialog.
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Escape') return;
      if (!this.$settings.classList.contains('hidden')) {
        this.closeSettings();
      } else if (!this.$help.classList.contains('hidden')) {
        this.closeHelp();
      }
    });
  }

  sync() {
    document.querySelectorAll('.segmented').forEach((group) => {
      const key = group.dataset.setting;
      const value = this.settings[key];
      group.querySelectorAll('button').forEach((btn) => {
        const v = btn.dataset.value;
        const match =
          v === String(value) || (value === true && v === 'on') || (value === false && v === 'off');
        btn.classList.toggle('active', match);
      });
    });

    const slider = $('sensitivity');
    if (slider) {
      slider.value = String(this.settings.sensitivity);
      $('sensitivity-value').textContent = this.settings.sensitivity.toFixed(2).replace(/0$/, '');
    }
  }

  show(id) {
    for (const key of ['menu', 'pause', 'result', 'settings', 'help']) {
      const node = { menu: this.$menu, pause: this.$pause, result: this.$result, settings: this.$settings, help: this.$help }[key];
      node.classList.toggle('hidden', key !== id);
    }
  }

  showMenu() {
    this.show('menu');
  }

  hideAll() {
    for (const node of [this.$menu, this.$pause, this.$result, this.$settings, this.$help]) {
      node.classList.add('hidden');
    }
  }

  showPause() {
    this.show('pause');
  }

  openSettings(returnTo) {
    this.settingsReturn = returnTo;
    this.show('settings');
  }

  closeSettings() {
    this.sync();
    this.show(this.settingsReturn);
  }

  openHelp(returnTo) {
    this.settingsReturn = returnTo;
    this.show('help');
  }

  closeHelp() {
    this.show(this.settingsReturn);
  }

  hideLoading() {
    this.$loading.classList.add('hidden');
  }

  setLoadingProgress(pct, text) {
    const fill = $('loader-fill');
    if (fill) fill.style.width = `${Math.round(pct * 100)}%`;
    if (text) $('loader-status').textContent = text;
  }

  showResult({ success, icon, title, sub, stats = [] }) {
    const badge = $('result-badge');
    badge.textContent = icon || (success ? '✓' : '!');
    badge.classList.toggle('bad', !success);
    $('result-title').textContent = title;
    $('result-sub').textContent = sub;

    const statsEl = $('result-stats');
    statsEl.innerHTML = stats
      .map(
        (s) => `
        <div class="result-stat">
          <div class="result-stat-label">${s.label}</div>
          <div class="result-stat-value">${s.value}</div>
        </div>`
      )
      .join('');
    statsEl.classList.toggle('hidden', stats.length === 0);

    this.show('result');
  }

  setBestTime(text) {
    const el = $('best-time');
    if (el) el.textContent = text;
  }
}
