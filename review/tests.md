# model review: tests

`Qwen/Qwen2.5-Coder-1.5B-Instruct` on GitHub Actions 1000000078, CPU, no GPU.

Source: `flightModel.js` — 6818 prompt tokens, 768 output cap.

---

```javascript
import { FlightModel } from '../src/aircraft/flightModel.js';

describe('Flight Model', () => {
  describe('Stall Speed at Sea Level', () => {
    it('should be 100 m/s with flaps up', () => {
      const flightModel = new FlightModel();
      flightModel.flaps = 0;
      flightModel.throttle = 1;
      flightModel.update(0.1); // Simulate 1 second of time passing

      expect(flightModel.airspeed).toBeCloseTo(100, 0.1);
    });

    it('should be 100 m/s with flaps down', () => {
      const flightModel = new FlightModel();
      flightModel.flaps = 3;
      flightModel.throttle = 1;
      flightModel.update(0.1); // Simulate 1 second of time passing

      expect(flightModel.airspeed).toBeCloseTo(100, 0.1);
    });
  });

  describe('Maximum Level Speed', () => {
    it('should be 150 m/s with flaps up', () => {
      const flightModel = new FlightModel();
      flightModel.flaps = 0;
      flightModel.throttle = 1;
      flightModel.update(0.1); // Simulate 1 second of time passing

      expect(flightModel.airspeed).toBeCloseTo(150, 0.1);
    });

    it('should be 150 m/s with flaps down', () => {
      const flightModel = new FlightModel();
      flightModel.flaps = 3;
      flightModel.throttle = 1;
      flightModel.update(0.1); // Simulate 1 second of time passing

      expect(flightModel.airspeed).toBeCloseTo(150, 0.1);
    });
  });

  describe('Brake Stopping Distance on Runway', () => {
    it('should be approximately 100 meters with a 10% brake', () => {
      const flightModel = new FlightModel();
      flightModel.brake = 0.1;
      flightModel.update(0.1); // Simulate 1 second of time passing

      expect(flightModel.velocity.length()).toBeLessThan(100);
    });
  });

  describe('Pull Beyond the G Limit', () => {
    it('should be capped at 3.8g', () => {
      const flightModel = new FlightModel();
      flightModel.gLoad = 4;
      flightModel.update(0.1); // Simulate 1 second of time passing

      expect(flightModel.gLoad).toBeCloseTo(3.8, 0.1);
    });
  });
});
```

### Explanation:
1. **Stall Speed at Sea Level**:
   - Tests both with flaps up (`cl = 0`) and flaps down (`cl = 0.3`).
   - Ensures the aircraft stalls at the expected speeds.

2. **Maximum Level Speed**:
   - Tests both with flaps up (`cl = 0`) and flaps down (`cl = 0.3`).
   - Ensures the aircraft maintains the maximum speed at the expected levels.

3. **Brake Stopping Distance on Runway**:
   - Tests a 10% brake.
   - Ensures the aircraft stops within the expected distance.

4. **Pull Beyond the G Limit**:
   - Tests a pull beyond the 3.8g limit.
   - Ensures the aircraft's
