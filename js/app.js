import { createBleClient } from './ble.js';
import {
  PRESETS,
  PROTOCOL_MAX,
  PROTOCOL_MIN,
  clamp,
  createDefaultSettings,
  curlToAngles,
  getWaveCurls,
  loadSettings,
  saveSettings,
} from './settings.js';
import { createTracker } from './tracking.js';
import { createUI } from './ui.js';

const IDLE_EASE_DURATION_MS = 600;
const LOOP_INTERVAL_MS = 33; // ~30 Hz max loop for low lag

let settings = loadSettings();
let mode = 'track'; // 'track' | 'presets' | 'manual'
let activePreset = 'open';
let manualCurls = [0, 0, 0, 0, 0];
let smoothedCurls = [0, 0, 0, 0, 0];
let latestRatios = null;

let lastLoopMs = 0;
let lastHandSeenMs = 0;
let idleEaseStartMs = null;
let idleEaseStartCurls = null;
let waveStartMs = 0;

let wakeLock = null;
let calAbortController = null;
let waitingSw = null;

const ui = createUI({
  onBleToggle: async () => {
    const st = ble.getState();
    if (st === 'connected' || st === 'reconnecting') {
      ble.disconnect();
    } else {
      await ble.connect();
    }
  },
  onCamToggle: async () => {
    if (tracker.isCameraActive()) {
      tracker.stopCamera();
      ui.setCameraRunning(false, tracker.isReady());
      ui.setCamStatus('off');
      releaseWakeLock();
    } else {
      const ok = await tracker.startCamera(settings.facingMode);
      ui.setCameraRunning(ok, tracker.isReady());
      if (ok) {
        lastHandSeenMs = performance.now();
        idleEaseStartMs = null;
        requestWakeLock();
      }
    }
  },
  onCamFlip: async () => {
    const nextMode = await tracker.switchCamera();
    if (nextMode) {
      settings.facingMode = nextMode;
      saveSettings(settings);
      ui.showToast(`Switched to ${nextMode === 'user' ? 'front' : 'back'} camera`);
    }
  },
  onModeChange: (nextMode) => {
    mode = nextMode;
    ui.setMode(mode);
    if (mode === 'presets') {
      applyPreset(activePreset);
    } else if (mode === 'manual') {
      sendCurls(manualCurls, true);
    } else {
      tracker.clearOverlay();
      lastHandSeenMs = performance.now();
      idleEaseStartMs = null;
    }
  },
  onPresetSelect: (presetKey) => {
    activePreset = presetKey;
    mode = 'presets';
    ui.setMode('presets');
    applyPreset(presetKey);
  },
  onManualChange: (fingerIdx, curlVal) => {
    manualCurls[fingerIdx] = clamp(curlVal, 0, 1);
    if (mode !== 'manual') {
      mode = 'manual';
      ui.setMode('manual');
    }
    sendCurls(manualCurls, false);
  },
  onStartGuidedCalibration: () => runGuidedCalibration(['open', 'fist']),
  onSingleCalibration: (step) => runGuidedCalibration([step]),
  onCancelCalibration: () => {
    calAbortController?.abort();
    ui.showCalibrationOverlay(false);
    ui.showToast('Calibration cancelled');
  },
  onSmoothingChange: (val) => {
    settings.smoothing = clamp(val, 0.05, 1);
    saveSettings(settings);
  },
  onDeadbandChange: (val) => {
    settings.deadband = clamp(Math.round(val), 0, 10);
    saveSettings(settings);
  },
  onFingerSettingChange: (idx, key, val) => {
    const f = settings.fingers[idx];
    if (!f) return;
    if (key === 'reverse') {
      f.reverse = Boolean(val);
    } else if (key === 'min') {
      f.min = clamp(Math.round(val), PROTOCOL_MIN, f.max);
    } else if (key === 'max') {
      f.max = clamp(Math.round(val), f.min, PROTOCOL_MAX);
    }
    saveSettings(settings);
    ui.renderSettings(settings);
    if (mode === 'manual') sendCurls(manualCurls, true);
    if (mode === 'presets' && !PRESETS[activePreset]?.animated) {
      sendCurls(PRESETS[activePreset].curls, true);
    }
  },
  onResetSettings: () => {
    settings = createDefaultSettings();
    saveSettings(settings);
    ui.renderSettings(settings);
    ui.showToast('Settings reset to defaults');
  },
  onSwReload: () => {
    if (waitingSw) {
      waitingSw.postMessage({ type: 'SKIP_WAITING' });
    } else {
      window.location.reload();
    }
  },
});

const ble = createBleClient({
  onStateChange: (state, detail) => {
    ui.setBleStatus(state, detail);
    if (state === 'connected') {
      ui.showToast('RoboHand connected', 'success');
      requestWakeLock();
      // Sync current pose immediately upon connection
      if (mode === 'manual') sendCurls(manualCurls, true);
      if (mode === 'presets' && !PRESETS[activePreset]?.animated) {
        sendCurls(PRESETS[activePreset].curls, true);
      }
    }
  },
  onError: (msg) => ui.showToast(msg, 'error'),
});

const tracker = createTracker({
  videoEl: ui.videoEl,
  canvasEl: ui.canvasEl,
  onStatusChange: (status, detail) => ui.setCamStatus(status, detail),
  onError: (msg) => ui.showToast(msg, 'error'),
});

function sendCurls(curls, force = false) {
  const angles = curlToAngles(curls, settings);
  ui.updateTelemetry(curls, angles);
  if (mode === 'manual') {
    ui.updateManualReadouts(curls, angles);
  }
  ble.sendAngles(angles, settings.deadband, force);
}

function applyPreset(presetKey) {
  const preset = PRESETS[presetKey] || PRESETS.open;
  ui.setActivePreset(presetKey);
  if (preset.animated) {
    waveStartMs = performance.now();
  } else {
    smoothedCurls = [...preset.curls];
    sendCurls(preset.curls, true);
  }
}

async function requestWakeLock() {
  if (!('wakeLock' in navigator) || wakeLock) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    ui.setWakeLock(true);
    wakeLock.addEventListener('release', () => {
      wakeLock = null;
      ui.setWakeLock(false);
    });
  } catch {
    ui.setWakeLock(false);
  }
}

function releaseWakeLock() {
  if (wakeLock && !ble.isConnected() && !tracker.isCameraActive()) {
    wakeLock.release().catch(() => {});
    wakeLock = null;
    ui.setWakeLock(false);
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && (tracker.isCameraActive() || ble.isConnected())) {
    requestWakeLock();
  }
});

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    }, { once: true });
  });
}

async function runGuidedCalibration(steps) {
  if (!tracker.isCameraActive()) {
    const ok = await tracker.startCamera(settings.facingMode);
    ui.setCameraRunning(ok, tracker.isReady());
    if (!ok) return;
    lastHandSeenMs = performance.now();
  }

  calAbortController?.abort();
  calAbortController = new AbortController();
  const { signal } = calAbortController;

  try {
    for (const step of steps) {
      const title = step === 'open' ? 'OPEN PALM' : 'CLOSED FIST';
      const hint = step === 'open'
        ? 'Spread all 5 fingers flat toward the camera'
        : 'Curl all 5 fingers into a tight fist';

      for (let sec = 3; sec >= 1; sec--) {
        ui.showCalibrationOverlay(true, title, String(sec), hint);
        await sleep(1000, signal);
      }

      if (!latestRatios) {
        ui.showCalibrationOverlay(false);
        ui.showToast('No hand detected — try again with hand in frame', 'error');
        return;
      }

      settings.cal[step] = [...latestRatios];
      saveSettings(settings);
      ui.showCalibrationOverlay(true, `${title} SAVED`, '✓', 'Hold steady…');
      await sleep(600, signal);
    }

    ui.showCalibrationOverlay(false);
    ui.showToast('Calibration saved!', 'success');
  } catch (err) {
    if (err?.name !== 'AbortError') {
      ui.showCalibrationOverlay(false);
      ui.showToast('Calibration failed', 'error');
    }
  }
}

function mainLoop(now) {
  requestAnimationFrame(mainLoop);
  if (now - lastLoopMs < LOOP_INTERVAL_MS) return;
  lastLoopMs = now;

  if (mode === 'presets' && PRESETS[activePreset]?.animated) {
    const elapsed = (now - waveStartMs) / 1000;
    const waveCurls = getWaveCurls(elapsed);
    sendCurls(waveCurls, false);
    return;
  }

  if (mode !== 'track' || !tracker.isCameraActive()) {
    return;
  }

  const detected = tracker.detect(now, settings.cal);
  if (detected) {
    latestRatios = detected.ratios;
    lastHandSeenMs = now;
    idleEaseStartMs = null;

    ui.setCamStatus('live', tracker.getFacingMode() === 'user' ? 'Front' : 'Back');

    const alpha = settings.smoothing;
    smoothedCurls = smoothedCurls.map((prev, i) => prev + alpha * (detected.curls[i] - prev));
    sendCurls(smoothedCurls, false);
    return;
  }

  // Hand not detected
  latestRatios = null;
  const lostForMs = now - lastHandSeenMs;

  if (lostForMs >= settings.idleOpenDelayMs) {
    if (idleEaseStartMs === null) {
      idleEaseStartMs = now;
      idleEaseStartCurls = [...smoothedCurls];
    }
    const t = clamp((now - idleEaseStartMs) / IDLE_EASE_DURATION_MS, 0, 1);
    const eased = 1 - (1 - t) * (1 - t); // ease-out quad toward 0 (open)
    smoothedCurls = idleEaseStartCurls.map((start) => start * (1 - eased));
    ui.setCamStatus('idle_open');
    sendCurls(smoothedCurls, false);
  } else {
    ui.setCamStatus('no_hand');
  }
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    ui.setOfflineReady(false);
    return;
  }

  try {
    const reg = await navigator.serviceWorker.register('./sw.js');

    const markReady = () => {
      ui.setOfflineReady(Boolean(navigator.serviceWorker.controller || reg.active));
    };
    markReady();

    if (reg.waiting) {
      waitingSw = reg.waiting;
      ui.showUpdateBanner(true);
    }

    reg.addEventListener('updatefound', () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          waitingSw = installing;
          ui.showUpdateBanner(true);
        } else if (installing.state === 'activated') {
          markReady();
        }
      });
    });

    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      markReady();
      if (!refreshing) {
        refreshing = true;
        window.location.reload();
      }
    });
  } catch {
    ui.setOfflineReady(false);
  }
}

async function init() {
  ui.renderSettings(settings);
  ui.setMode(mode);
  ui.setActivePreset(activePreset);
  ui.setBleStatus(ble.getState());
  ui.setCameraRunning(false, false);
  ui.setWakeLock(false);

  registerServiceWorker();

  const modelOk = await tracker.initModel();
  ui.setCameraRunning(false, modelOk);
  if (modelOk) {
    ui.showToast('Ready — connect hand or start camera');
  }

  requestAnimationFrame(mainLoop);
}

init();
