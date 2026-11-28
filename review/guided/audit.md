# guided review: model.gguf

Target `src/aircraft/flightModel.js`. Two passes: propose, then self-audit against the listing. Only claims it could re-quote survive.

## What survived (0)

_nothing_

## Pass B: the audit

```
1. `flightModel.js:234`
   ```javascript
   if (speed > 0.5) {
   ```
   The condition `speed > 0.5` is too restrictive. The aircraft should be able to handle lower speeds for accurate aerodynamic calculations.
   ```javascript
   if (speed > 0.1) {
   ```
   **DROP** - The code does not say `speed > 0.1`.

2. `flightModel.js:247`
   ```javascript
   const rawLift = q * WING_AREA * cl;
   ```
   The raw lift calculation should be clamped to the +/-g limits before applying it to the force vector.
   ```javascript
   const liftMag = clamp(rawLift, -1.5 * MASS * G, 3.8 * MASS * G);
   _force.addScaledVector(_lift, liftMag);
   ```
   **SURVIVES** - The code clamps the raw lift to the +/-g limits before applying it to the force vector.

3. `flightModel.js:379`
   ```javascript
   const rollCorrection = -this.bankAngle * Math.min(1, dt * 7);
   ```
   The roll correction should be applied to the angular velocity in the body frame, not the world frame.
   ```javascript
   this.angularVelocity.z += rollCorrection;
   ```
   **SURVIVES** - The code applies the roll correction to the angular velocity in the body frame.

4. `flightModel.js:380`
   ```javascript
   if (speed < 40) {
   ```
   The nosewheel steering should be applied to the angular velocity in the body frame, not the world frame.
   ```javascript
   this.angularVelocity.y = -this.rudder * 0.45 * clamp(speed / 8, 0, 1);
   ```
   **SURVIVES** - The code applies the nosewheel steering to the angular velocity in the body frame.

5. `flightModel.js:395`
   ```javascript
   if (planar < 0.6 && this.throttle < 0.02) {
   ```
   The ground handling should be more aggressive to ensure the aircraft stops quickly on the runway.
   ```javascript
   if (planar < 0.3 && this.throttle < 0.02) {
   ```
   **DROP** - The code does not say `planar < 0.3`.

**SURVIVORS**
- `flightModel.js:247 - The raw lift calculation should be clamped to the +/-g limits before applying it to the force vector.`
- `flightModel.js:379 - The roll correction should be applied to the angular velocity in the body frame, not the world frame.`
- `flightModel.js:380 - The nosewheel steering should be applied to the angular velocity in the body frame, not the world frame.`
```

## Pass A: the original proposal

```
1. `flightModel.js:234`
   ```javascript
   if (speed > 0.5) {
   ```
   The condition `speed > 0.5` is too restrictive. The aircraft should be able to handle lower speeds for accurate aerodynamic calculations.
   ```javascript
   if (speed > 0.1) {
   ```

2. `flightModel.js:247`
   ```javascript
   const rawLift = q * WING_AREA * cl;
   ```
   The raw lift calculation should be clamped to the +/-g limits before applying it to the force vector.
   ```javascript
   const liftMag = clamp(rawLift, -1.5 * MASS * G, 3.8 * MASS * G);
   _force.addScaledVector(_lift, liftMag);
   ```

3. `flightModel.js:379`
   ```javascript
   const rollCorrection = -this.bankAngle * Math.min(1, dt * 7);
   ```
   The roll correction should be applied to the angular velocity in the body frame, not the world frame.
   ```javascript
   this.angularVelocity.z += rollCorrection;
   ```

4. `flightModel.js:380`
   ```javascript
   if (speed < 40) {
   ```
   The nosewheel steering should be applied to the angular velocity in the body frame, not the world frame.
   ```javascript
   this.angularVelocity.y = -this.rudder * 0.45 * clamp(speed / 8, 0, 1);
   ```

5. `flightModel.js:395`
   ```javascript
   if (planar < 0.6 && this.throttle < 0.02) {
   ```
   The ground handling should be more aggressive to ensure the aircraft stops quickly on the runway.
   ```javascript
   if (planar < 0.3 && this.throttle < 0.02) {
   ```
```
