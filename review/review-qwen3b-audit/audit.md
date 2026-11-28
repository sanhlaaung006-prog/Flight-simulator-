# model review: audit

`Qwen/Qwen2.5-Coder-3B-Instruct` on GitHub Actions 1000000081, CPU, no GPU.

Source: `flightModel.js` — 6826 prompt tokens, 640 output cap.

---

### Defects in the Flight Model

#### Line 225
**Offending Line:**
```javascript
const thrust = this.throttle * MAX_THRUST
  * Math.pow(rho / RHO0, THRUST_RHO_EXP)
  * (1 - 0.42 * clamp(speed / 95, 0, 1));
```

**What is Wrong:**
The thrust calculation assumes that the propeller efficiency decreases linearly with airspeed. However, the actual propeller efficiency typically follows a more complex curve, often modeled by a polynomial or a piecewise function. This can lead to inaccuracies in the thrust calculation, especially at high speeds.

**Smallest Correct Fix:**
Replace the linear decrease with a more accurate model of propeller efficiency. A common approach is to use a polynomial or a lookup table based on experimental data.

#### Line 234
**Offending Line:**
```javascript
if (speed > 0.5) {
```

**What is Wrong:**
The condition `speed > 0.5` is too restrictive. In reality, the aircraft should be able to generate lift even at lower speeds, especially when the wings are flared or the aircraft is in a steep dive. This condition can lead to incorrect aerodynamic behavior.

**Smallest Correct Fix:**
Remove the condition and always calculate lift and forces regardless of the speed.

#### Line 247
**Offending Line:**
```javascript
const liftMag = clamp(rawLift, -1.5 * MASS * G, 3.8 * MASS * G);
```

**What is Wrong:**
The lift magnitude is clamped to a range that is too narrow for the aircraft's capabilities. The maximum lift coefficient (`clMax`) is 4.9, which corresponds to a stall angle of approximately 15.5 degrees. The maximum lift should be adjusted based on the aircraft's design and the available thrust.

**Smallest Correct Fix:**
Increase the maximum lift magnitude to a value that is consistent with the aircraft's design and the available thrust. For example, set `liftMag` to a value like `3.8 * MASS * G` or higher.

#### Line 252
**Offending Line:**
```javascript
const dragMag = q * WING_AREA * cd;
```

**What is Wrong:**
The drag calculation assumes that the drag coefficient (`cd`) is constant. However, the drag coefficient can vary significantly with airspeed and angle of attack. A more accurate model would include a drag coefficient that depends on these factors.

**Smallest Correct Fix:**
Use a more sophisticated drag model, such as a polynomial or a lookup table based on experimental data.

#### Line 257
**Offending Line:**
```javascript
_force.x -= q * WING_AREA * SIDE_FORCE * clamp(this.beta, -0.6, 0.6) * 0.35;
```

**What is Wrong:**
The side force calculation assumes that the side force coefficient (`SIDE_FORCE`) is
