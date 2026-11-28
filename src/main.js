import { Game } from './game/game.js';
import { initPlatform } from './platform.js';

function hasWebGL() {
  try {
    const canvas = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (canvas.getContext('webgl2') || canvas.getContext('webgl')));
  } catch {
    return false;
  }
}

function fail(message) {
  console.error(message);
  document.getElementById('loading')?.classList.add('hidden');
  document.getElementById('fatal')?.classList.remove('hidden');
}

const canvas = document.getElementById('scene');

if (!hasWebGL()) {
  fail('WebGL is not available in this browser.');
} else {
  try {
    const game = new Game(canvas);
    game.init().catch((err) => fail(err));
    // Expose for debugging in the console.
    window.__skyward = game;

    initPlatform({
      onPause: () => game.onAppPause(),
      onResume: () => game.onAppResume(),
      onBack: () => game.onBackButton(),
    }).then((info) => console.info('[skyward] platform', info));
  } catch (err) {
    fail(err);
  }
}

// Stop the page from scrolling/zooming under the simulator.
document.addEventListener('contextmenu', (e) => {
  if (e.target === canvas) e.preventDefault();
});
document.addEventListener(
  'gesturestart',
  (e) => e.preventDefault(),
  { passive: false }
);
