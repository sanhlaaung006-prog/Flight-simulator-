# Shipping this as an Android app

The web build is already shaped for a native shell. This is what is done, what is
not, and the exact commands to produce an APK or an AAB.

## Already done in the web code

| Concern | Where |
|---|---|
| Native shell scaffold (Capacitor 8, `com.skyward.flightsim`) | `capacitor.config.json`, `android/` |
| Landscape lock, both at runtime and in the manifest | `src/platform.js`, `android/app/src/main/AndroidManifest.xml` |
| Hardware back → pause, then menu; only the menu closes the app | `Game.onBackButton` |
| Pause on background, resume on return (audio and physics stop) | `Game.onAppPause/onAppResume` |
| Screen kept awake while flying (Wake Lock API) | `src/platform.js` |
| Status bar hidden | `src/platform.js` |
| Notch and gesture bar avoided | `env(safe-area-inset-*)` in `src/styles.css` |
| Render scale capped at 1.5 on native (2 on web) | `pixelRatioCap` in `src/platform.js` |
| Relative asset URLs so the bundle loads from `https://localhost` or `file://` | `base: './'` in `vite.config.js` |
| Portrait phones told to rotate, mouse devices unaffected | `#rotate-hint` in `src/styles.css` |

Every native call is guarded, so the same bundle runs unchanged in a browser — the
web build is not a second codebase.

## Not done, and needs a machine with the Android SDK

Nothing here can be built in a sandbox without a JDK and the SDK. On your machine:

```bash
# 1. Toolchain: JDK 21 (Capacitor 8 requires it), Android SDK platform 36.
java -version            # must be 21

# 2. Web bundle + sync into the Android project
npm install
npm run cap:sync         # vite build && cap sync android

# 3. Debug APK, no signing setup needed
cd android && ./gradlew assembleDebug
# -> android/app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

For the store you want an **AAB**, signed with your own keystore:

```bash
keytool -genkey -v -keystore skyward-release.jks -keyalg RSA \
  -keysize 2048 -validity 10000 -alias skyward

cd android && ./gradlew bundleRelease
# -> android/app/build/outputs/bundle/release/app-release.aab
```

Signing is configured in `android/app/build.gradle`. Keep the keystore and its
passwords out of git — `.gitignore` already excludes `*.jks` and `*.keystore`, and
losing that file means you can never update the app on Play.

## Before the first upload

- **Icons and splash.** `android/app/src/main/res/mipmap-*` are the Capacitor
  default. Replace them all, and add an adaptive icon (foreground + background) at
  `mipmap-anydpi-v26`. Play also wants a 512×512 PNG.
- **Package name.** `com.skyward.flightsim` is permanent once published.
- **64-bit only.** The WebView shell is architecture-neutral for our code, but Play
  requires the 64-bit native libs the plugins bring; the default Gradle config
  already produces them. Do not add `abiFilters` that strip `arm64-v8a`.
- **min SDK 24, target 36** — set in `android/variables.gradle`.
- **Test on a real phone.** Emulators lie about GPU fill rate in particular.

## Performance notes

- The sim is fill-rate bound, not triangle bound: a mid-range phone renders at
  1440×720 with the 1.5 cap and holds 60 fps, but a 2× DPR flag would halve that.
  If a device struggles, `Settings → Quality → Low` drops the terrain segment
  count and the pixel ratio together.
- The WebView is Chromium. Anything older than Chrome 100 is not worth supporting;
  `minSdkVersion 24` devices that have never been updated may fall below that, so
  the app ships a WebGL check and a readable failure screen rather than a black
  rectangle.
- `android:hardwareAccelerated` is on by default in the generated manifest. Leave
  it on: without it, WebGL falls back to software and the sim becomes a slideshow.

## If WebGPU ever matters

Android WebView shipped WebGPU behind a flag, not on by default. The app renders
through WebGL2 today, which every Android WebView supports. Moving to WebGPU would
mean `three`'s `WebGPURenderer` and a TSL rewrite of the one raw GLSL material (the
sky dome); nothing else in the codebase would change. That is a rendering upgrade,
not a packaging requirement — do not block the APK on it.
