/**
 * Native-shell plumbing.
 *
 * Everything here is a no-op on the web: Capacitor ships web implementations of
 * its plugins that resolve harmlessly, and every call is guarded, so a missing
 * plugin can never take the browser build down with it.
 *
 * This module exists so the game does not have to know whether it is running in
 * Chrome or in an Android WebView.
 */
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { StatusBar } from '@capacitor/status-bar';
import { ScreenOrientation } from '@capacitor/screen-orientation';

export const isNative = () => {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
};

/**
 * Devices run on a phone GPU, so the render scale is capped below the web
 * default. Resolution costs fill rate, and fill rate is what a mobile GPU runs
 * out of first.
 */
export const pixelRatioCap = (native = isNative()) => (native ? 1.5 : 2);

const guard = (fn) => {
  try {
    return fn();
  } catch {
    return undefined;
  }
};

/**
 * Wire the shell to the game. Returns what it found, which is useful to log on
 * start-up and to assert in tests.
 */
export async function initPlatform({ onPause, onResume, onBack } = {}) {
  const native = isNative();

  // Keep the screen awake while flying. The WebView will not do this for us, and
  // a flight sim that blanks the screen mid-turn is unusable.
  let wakeLock = null;
  const requestWake = async () => {
    if (!('wakeLock' in navigator)) return;
    guard(() => {
      navigator.wakeLock.request('screen').then(
        (lock) => { wakeLock = lock; },
        () => { wakeLock = null; },
      );
    });
  };
  const releaseWake = () => {
    guard(() => wakeLock?.release());
    wakeLock = null;
  };

  if (native) {
    guard(() => StatusBar.hide());
    guard(() => ScreenOrientation.lock({ orientation: 'landscape' }));
  }

  // Android hardware back: pause first, and only leave the app from the menu, so
  // a thumb slip does not kill a mission.
  guard(() =>
    App.addListener('backButton', ({ canGoBack }) => {
      const handled = onBack?.();
      if (handled === true) return;
      if (canGoBack) window.history.back();
      else guard(() => App.exitApp());
    }),
  );

  // Backgrounding must stop the simulation. A 3D sim rendering and playing audio
  // behind the launcher is the fastest way to a one-star review.
  guard(() =>
    App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        onResume?.();
        requestWake();
      } else {
        onPause?.();
        releaseWake();
      }
    }),
  );

  // The same, for a browser tab that loses focus or a phone that locks.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      onPause?.();
      releaseWake();
    } else {
      onResume?.();
      requestWake();
    }
  });

  requestWake();
  return { native, pixelRatioCap: pixelRatioCap(native) };
}
