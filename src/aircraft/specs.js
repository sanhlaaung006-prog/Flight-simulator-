/**
 * Aircraft specifications.
 *
 * Every number here is a game-tuning value, not a performance chart. They are
 * ordered roughly after real aircraft so that the jets feel like jets — much
 * faster, much heavier, much higher stall speeds, far more thrust per kilo —
 * but nothing here is accurate enough to be used for anything except flying
 * around a browser.
 *
 * The trainer entry is the original flight model and is deliberately unchanged:
 * `c172` reproduces the constants that `flightModel.js` shipped with, so the
 * physics tests keep their meaning.
 */

export const AIRCRAFT = {
  c172: {
    id: 'c172',
    name: 'Cessna 172S',
    role: 'Trainer',
    engine: 'prop',
    mass: 1043,
    wingArea: 16.2,
    span: 11.0,
    maxThrust: 2850,
    thrustLapse: 0.42,        // props lose a lot of thrust with airspeed
    thrustRhoExp: 0.8,
    cl0: 0.28,
    clAlpha: 4.9,
    alphaStall: 0.27,
    cd0: 0.033,
    inducedK: 0.045,
    gearDrag: 0.012,
    sideForce: 0.9,
    gPos: 3.8,
    gNeg: -1.5,
    brakeCoef: 0.35,
    vneKt: 163,
    wheelHeight: 1.47,
    viewScale: 1,
    // Instruments are sized to the airframe: the trainer's 200 kt dial would pin
    // the needle at 10 o'clock for anything with a jet in it.
    gauges: {
      speedMax: 200, speedMajor: 40, speedMinor: 10, redline: 160, white: [48, 129],
      altMax: 12000, altMajor: 2000, altMinor: 500, vsiMax: 2000,
    },
    flaps: [
      { label: 'UP', cl: 0, cd: 0, alphaTrim: 0.02 },
      { label: '10', cl: 0.14, cd: 0.013, alphaTrim: 0.0 },
      { label: '20', cl: 0.3, cd: 0.032, alphaTrim: -0.02 },
      { label: '30', cl: 0.46, cd: 0.06, alphaTrim: -0.045 },
    ],
  },

  yak130: {
    id: 'yak130',
    name: 'Yak-130',
    role: 'Lead-in fighter / strike',
    engine: 'jet',
    mass: 7500,
    wingArea: 31.8,
    span: 10.4,
    maxThrust: 49000,
    thrustLapse: 0.06,        // a jet keeps nearly all its thrust with speed
    thrustRhoExp: 0.85,
    cl0: 0.12,
    clAlpha: 3.6,
    alphaStall: 0.34,
    cd0: 0.032,
    inducedK: 0.11,
    gearDrag: 0.02,
    sideForce: 1.1,
    gPos: 8,
    gNeg: -3,
    brakeCoef: 0.45,
    vneKt: 500,
    wheelHeight: 1.9,
    viewScale: 1.25,
    gauges: {
      speedMax: 600, speedMajor: 100, speedMinor: 20, redline: 500, white: null,
      altMax: 40000, altMajor: 5000, altMinor: 1000, vsiMax: 10000,
    },
    flaps: [
      { label: 'UP', cl: 0, cd: 0, alphaTrim: 0.01 },
      { label: '15', cl: 0.12, cd: 0.022, alphaTrim: -0.01 },
      { label: '25', cl: 0.24, cd: 0.045, alphaTrim: -0.025 },
      { label: '35', cl: 0.36, cd: 0.08, alphaTrim: -0.04 },
    ],
  },

  mig29: {
    id: 'mig29',
    name: 'MiG-29',
    role: 'Air superiority fighter',
    engine: 'jet',
    mass: 14000,
    wingArea: 38.0,
    span: 11.36,
    maxThrust: 163000,
    thrustLapse: 0.05,
    thrustRhoExp: 0.85,
    cl0: 0.06,
    clAlpha: 3.7,
    alphaStall: 0.38,
    cd0: 0.036,
    inducedK: 0.13,
    gearDrag: 0.024,
    sideForce: 1.2,
    gPos: 9,
    gNeg: -3,
    brakeCoef: 0.5,
    vneKt: 700,
    wheelHeight: 2.0,
    viewScale: 1.45,
    gauges: {
      speedMax: 800, speedMajor: 100, speedMinor: 20, redline: 700, white: null,
      altMax: 60000, altMajor: 10000, altMinor: 2000, vsiMax: 20000,
    },
    flaps: [
      { label: 'UP', cl: 0, cd: 0, alphaTrim: 0.01 },
      { label: '15', cl: 0.14, cd: 0.026, alphaTrim: -0.01 },
      { label: '25', cl: 0.28, cd: 0.052, alphaTrim: -0.025 },
      { label: '35', cl: 0.42, cd: 0.09, alphaTrim: -0.04 },
    ],
  },

  su30: {
    id: 'su30',
    name: 'Su-30SME',
    role: 'Heavy multirole',
    engine: 'jet',
    mass: 24000,
    wingArea: 62.0,
    span: 14.7,
    maxThrust: 250000,
    thrustLapse: 0.04,
    thrustRhoExp: 0.85,
    cl0: 0.05,
    clAlpha: 3.6,
    alphaStall: 0.45,
    cd0: 0.038,
    inducedK: 0.1,
    gearDrag: 0.026,
    sideForce: 1.2,
    gPos: 9,
    gNeg: -3,
    brakeCoef: 0.5,
    vneKt: 750,
    wheelHeight: 2.3,
    viewScale: 1.55,
    gauges: {
      speedMax: 800, speedMajor: 100, speedMinor: 20, redline: 750, white: null,
      altMax: 60000, altMajor: 10000, altMinor: 2000, vsiMax: 20000,
    },
    flaps: [
      { label: 'UP', cl: 0, cd: 0, alphaTrim: 0.01 },
      { label: '15', cl: 0.16, cd: 0.028, alphaTrim: -0.01 },
      { label: '25', cl: 0.32, cd: 0.056, alphaTrim: -0.025 },
      { label: '35', cl: 0.48, cd: 0.095, alphaTrim: -0.04 },
    ],
  },
};

export const AIRCRAFT_IDS = Object.keys(AIRCRAFT);

/** Instrument ranges for the default airframe; HUD starts here. */
export const DEFAULT_GAUGES = AIRCRAFT.c172.gauges;

/** The airframe the game starts with. */
export const DEFAULT_AIRCRAFT = 'c172';

export const getAircraft = (id) => AIRCRAFT[id] || AIRCRAFT[DEFAULT_AIRCRAFT];

/**
 * Cheap performance summary straight from the spec, for menus and tests.
 * Same equations the notebook uses, so the two cannot drift.
 */
export function analyse(spec, { rho = 1.225, g = 9.80665 } = {}) {
  const weight = spec.mass * g;
  const clMax = spec.cl0 + spec.clAlpha * spec.alphaStall;
  const stallSpeed = Math.sqrt((2 * weight) / (rho * spec.wingArea * clMax)) * 1.94384;

  // maximum level speed: last airspeed where thrust still exceeds drag
  let vmax = 0;
  for (let v = 20; v <= 900; v += 1) {
    const q = 0.5 * rho * v * v;
    const cl = weight / (q * spec.wingArea);
    const cd = spec.cd0 + spec.inducedK * cl * cl + spec.gearDrag;
    const drag = q * spec.wingArea * cd;
    const thrust = spec.maxThrust * (1 - spec.thrustLapse * Math.min(v / 95, 1));
    if (thrust > drag) vmax = v;
  }

  const wingLoading = weight / spec.wingArea;
  return {
    stallKt: stallSpeed,
    vmaxKt: vmax * 1.94384,
    wingLoading,
    thrustToWeight: spec.maxThrust / weight,
    clMax,
  };
}
