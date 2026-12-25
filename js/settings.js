export const FINGER_NAMES = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
export const FINGER_SHORT = ['THM', 'IDX', 'MID', 'RNG', 'PNK'];

export const PROTOCOL_MIN = 30;
export const PROTOCOL_MAX = 120;

const STORAGE_KEY = 'robohand_settings_v2';
const LEGACY_CAL_KEY = 'cal';

export const PRESETS = {
  open: { label: 'Open', curls: [0, 0, 0, 0, 0] },
  fist: { label: 'Fist', curls: [1, 1, 1, 1, 1] },
  peace: { label: 'Peace', curls: [0.85, 0, 0, 1, 1] },
  thumbs_up: { label: 'Thumbs Up', curls: [0, 1, 1, 1, 1] },
  wave: { label: 'Wave', animated: true },
};

export function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

export function createDefaultSettings() {
  return {
    cal: {
      open: [1.6, 1.9, 2.0, 1.9, 1.8],
      fist: [1.1, 0.9, 0.9, 0.9, 0.9],
    },
    fingers: FINGER_NAMES.map(() => ({
      reverse: false,
      min: PROTOCOL_MIN,
      max: PROTOCOL_MAX,
    })),
    smoothing: 0.35,
    deadband: 2,
    facingMode: 'user',
    idleOpenDelayMs: 2000,
  };
}

function sanitizeArray(arr, fallback, minVal, maxVal) {
  if (!Array.isArray(arr) || arr.length !== 5) return [...fallback];
  return arr.map((v, i) => {
    const n = Number(v);
    return Number.isFinite(n) ? clamp(n, minVal, maxVal) : fallback[i];
  });
}

export function loadSettings() {
  const defaults = createDefaultSettings();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        cal: {
          open: sanitizeArray(parsed?.cal?.open, defaults.cal.open, 0.1, 10),
          fist: sanitizeArray(parsed?.cal?.fist, defaults.cal.fist, 0.1, 10),
        },
        fingers: defaults.fingers.map((def, i) => {
          const f = parsed?.fingers?.[i];
          const min = clamp(Math.round(Number(f?.min ?? def.min)), PROTOCOL_MIN, PROTOCOL_MAX);
          const max = clamp(Math.round(Number(f?.max ?? def.max)), PROTOCOL_MIN, PROTOCOL_MAX);
          return {
            reverse: Boolean(f?.reverse),
            min: Math.min(min, max),
            max: Math.max(min, max),
          };
        }),
        smoothing: clamp(Number(parsed?.smoothing ?? defaults.smoothing), 0.05, 1),
        deadband: clamp(Math.round(Number(parsed?.deadband ?? defaults.deadband)), 0, 10),
        facingMode: parsed?.facingMode === 'environment' ? 'environment' : 'user',
        idleOpenDelayMs: defaults.idleOpenDelayMs,
      };
    }

    // Migrate legacy calibration if present
    const legacyRaw = localStorage.getItem(LEGACY_CAL_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw);
      defaults.cal.open = sanitizeArray(legacy?.open, defaults.cal.open, 0.1, 10);
      defaults.cal.fist = sanitizeArray(legacy?.fist, defaults.cal.fist, 0.1, 10);
    }
  } catch {
    // Ignore storage errors and return defaults
  }
  return defaults;
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota or private-mode errors
  }
}

export function curlToAngles(curls, settings) {
  return curls.map((c, i) => {
    const f = settings.fingers[i];
    const lo = clamp(Math.min(f.min, f.max), PROTOCOL_MIN, PROTOCOL_MAX);
    const hi = clamp(Math.max(f.min, f.max), PROTOCOL_MIN, PROTOCOL_MAX);
    const norm = clamp(c, 0, 1);
    const effective = f.reverse ? 1 - norm : norm;
    return Math.round(lo + effective * (hi - lo));
  });
}

export function getWaveCurls(elapsedSec) {
  // Smooth sequential wave across the 5 fingers
  return [0, 1, 2, 3, 4].map((i) => {
    const phase = elapsedSec * 4.2 - i * 0.7;
    return 0.5 - 0.5 * Math.cos(phase);
  });
}
