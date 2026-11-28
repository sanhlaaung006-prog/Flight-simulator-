# model review: audit

`Qwen/Qwen2.5-Coder-3B-Instruct` on GitHub Actions 1000000085, CPU, no GPU.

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
The thrust calculation assumes that the propeller efficiency decreases linearly with airspeed. However, the actual efficiency curve is more complex and typically follows a logarithmic or exponential relationship. This can lead to unrealistic thrust values, especially at high speeds.

**Smallest Correct Fix:**
Replace the linear decrease with a more accurate model of propeller efficiency. A common approach is to use a logarithmic relationship:
```javascript
const thrust = this.throttle * MAX_THRUST
  * Math.pow(rho / RHO0, THRUST_RHO_EXP)
  * Math.log1p(0.42 * clamp(speed / 95, 0, 1));
```

#### Line 234
**Offending Line:**
```javascript
if (speed > 0.5) {
```

**What is Wrong:**
The condition `speed > 0.5` is too restrictive and does not account for the full range of speeds where the aircraft can generate lift. The actual lift generation starts at much lower speeds.

**Smallest Correct Fix:**
Remove the condition and always calculate lift and forces regardless of speed:
```javascript
if (true) {
```

#### Line 247
**Offending Line:**
```javascript
const liftMag = clamp(rawLift, -1.5 * MASS * G, 3.8 * MASS * G);
```

**What is Wrong:**
The lift magnitude is capped at 3.8 g, which is too high for a typical Cessna 172. The maximum lift coefficient for a Cessna 172 is around 1.5, and the maximum lift should be adjusted accordingly.

**Smallest Correct Fix:**
Adjust the lift cap to a more realistic value:
```javascript
const liftMag = clamp(rawLift, -1.5 * MASS * G, 1.5 * MASS * G);
```

#### Line 252
**Offending Line:**
```javascript
const dragMag = q * WING_AREA * cd;
```

**What is Wrong:**
The drag calculation assumes a constant drag coefficient (`cd`). However, the actual drag coefficient can vary with speed and angle of attack. A more accurate model would include a drag coefficient that depends on these factors.

**Smallest Correct Fix:**
Use a more sophisticated drag model, such as the von Kármán equation or a polynomial approximation:
```javascript
const dragMag = q * WING_AREA * cd;
```

#### Line 262
**Offending Line:**
```javascript
_force.applyQuaternion(this.quaternion).addScaledVector(_v.set(0, -
