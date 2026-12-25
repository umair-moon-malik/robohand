import { FINGER_NAMES, FINGER_SHORT, PROTOCOL_MAX, PROTOCOL_MIN } from './settings.js';

export function createUI(handlers) {
  const $ = (id) => document.getElementById(id);

  const els = {
    startScreen: $('start-screen'),
    hudStage: $('hud-stage'),
    btnEnterApp: $('btn-enter-app'),
    startModelStatus: $('start-model-status'),
    startOfflineStatus: $('start-offline-status'),
    video: $('cam'),
    canvas: $('skeleton'),
    bleBadge: $('ble-badge'),
    bleText: $('ble-text'),
    camBadge: $('cam-badge'),
    camText: $('cam-text'),
    offlineBadge: $('offline-badge'),
    wakeBadge: $('wake-badge'),
    toast: $('hud-toast'),
    calOverlay: $('cal-overlay'),
    calTitle: $('cal-title'),
    calCount: $('cal-count'),
    calHint: $('cal-hint'),
    calCancel: $('cal-cancel'),
    hudDock: $('hud-dock'),
    btnDockToggle: $('btn-dock-toggle'),
    telemetry: $('telemetry-bars'),
    modeButtons: [...document.querySelectorAll('[data-mode]')],
    trackPanel: $('panel-track'),
    presetsPanel: $('panel-presets'),
    manualPanel: $('panel-manual'),
    presetButtons: [...document.querySelectorAll('[data-preset]')],
    manualSliders: $('manual-sliders'),
    btnBle: $('btn-ble'),
    btnCam: $('btn-cam'),
    btnFlip: $('btn-flip'),
    btnCalibrate: $('btn-calibrate'),
    btnSettings: $('btn-settings'),
    drawer: $('settings-drawer'),
    btnCloseDrawer: $('btn-close-drawer'),
    smoothingInput: $('setting-smoothing'),
    smoothingVal: $('setting-smoothing-val'),
    deadbandInput: $('setting-deadband'),
    deadbandVal: $('setting-deadband-val'),
    fingerSettingsList: $('finger-settings-list'),
    btnCalOpen: $('btn-cal-open'),
    btnCalFist: $('btn-cal-fist'),
    btnResetSettings: $('btn-reset-settings'),
    swUpdateBanner: $('sw-update-banner'),
    btnSwReload: $('btn-sw-reload'),
  };

  let toastTimer = null;

  const showControlScreen = () => {
    els.startScreen.hidden = true;
    els.hudStage.hidden = false;
  };

  const showToast = (msg, type = 'info') => {
    if (!els.toast) return;
    els.toast.textContent = msg;
    els.toast.dataset.type = type;
    els.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove('is-visible');
    }, 3500);
  };

  const setBleStatus = (state, detail = '') => {
    els.bleBadge.dataset.state = state;
    const labels = {
      disconnected: 'BLE: OFF',
      connecting: 'BLE: PAIRING…',
      connected: detail ? `BLE: ${detail}` : 'BLE: LINKED',
      reconnecting: detail ? `BLE: RETRY (${detail})` : 'BLE: RETRY…',
      unsupported: 'BLE: N/A',
    };
    els.bleText.textContent = labels[state] || 'BLE: OFF';

    if (state === 'connected' || state === 'reconnecting') {
      els.btnBle.textContent = 'Disconnect';
      els.btnBle.classList.add('is-active');
    } else {
      els.btnBle.textContent = 'Connect';
      els.btnBle.classList.remove('is-active');
    }
    els.btnBle.disabled = state === 'connecting' || state === 'unsupported';
  };

  const setCamStatus = (state, detail = '') => {
    els.camBadge.dataset.state = state;
    const labels = {
      off: 'CAM: OFF',
      loading: 'MODEL: LOAD…',
      ready: 'CAM: READY',
      starting: 'CAM: START…',
      live: detail ? `CAM: ${detail.toUpperCase()}` : 'CAM: LIVE',
      no_hand: 'NO HAND',
      idle_open: 'IDLE → OPEN',
      error: 'CAM: ERROR',
    };
    els.camText.textContent = labels[state] || 'CAM: OFF';
  };

  const setModelStatus = (ready, text) => {
    if (els.startModelStatus) {
      els.startModelStatus.dataset.ready = ready ? 'true' : 'false';
      els.startModelStatus.textContent = text;
    }
  };

  const setCameraRunning = (running, modelReady) => {
    els.btnCam.disabled = !modelReady && !running;
    els.btnCam.textContent = running ? 'Stop Cam' : 'Start Cam';
    els.btnCam.classList.toggle('is-active', running);
    els.btnFlip.disabled = !running;
  };

  const setOfflineStatus = (ready, text) => {
    const flag = ready ? 'true' : 'false';
    if (els.offlineBadge) {
      els.offlineBadge.dataset.ready = flag;
      els.offlineBadge.textContent = ready ? 'OFFLINE READY' : text;
    }
    if (els.startOfflineStatus) {
      els.startOfflineStatus.dataset.ready = flag;
      els.startOfflineStatus.textContent = text;
    }
  };

  const setWakeLock = (active) => {
    els.wakeBadge.dataset.active = active ? 'true' : 'false';
    els.wakeBadge.textContent = active ? 'WAKE LOCK' : 'SLEEP OK';
  };

  const setMode = (mode) => {
    els.modeButtons.forEach((btn) => {
      const active = btn.dataset.mode === mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    els.trackPanel.hidden = mode !== 'track';
    els.presetsPanel.hidden = mode !== 'presets';
    els.manualPanel.hidden = mode !== 'manual';
  };

  const setActivePreset = (presetKey) => {
    els.presetButtons.forEach((btn) => {
      const active = btn.dataset.preset === presetKey;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  };

  const updateTelemetry = (curls, angles) => {
    const items = els.telemetry.children;
    for (let i = 0; i < 5; i++) {
      const item = items[i];
      if (!item) continue;
      const fill = item.querySelector('.bar-fill');
      const deg = item.querySelector('.bar-deg');
      const pct = Math.round(Math.min(100, Math.max(0, curls[i] * 100)));
      fill.style.height = `${Math.max(6, pct)}%`;
      deg.textContent = `${String(angles[i]).padStart(3, '0')}°`;
    }
  };

  const buildTelemetry = () => {
    els.telemetry.innerHTML = FINGER_SHORT.map(
      (label) => `
      <div class="bar-col">
        <div class="bar-track"><div class="bar-fill" style="height:6%"></div></div>
        <span class="bar-deg">030°</span>
        <span class="bar-lbl">${label}</span>
      </div>`
    ).join('');
  };

  const buildManualSliders = (initialCurls) => {
    els.manualSliders.innerHTML = FINGER_NAMES.map(
      (name, i) => `
      <label class="manual-row">
        <span class="manual-name">${FINGER_SHORT[i]}</span>
        <input type="range" class="manual-range" data-finger="${i}" min="0" max="100" value="${Math.round(initialCurls[i] * 100)}" aria-label="${name} curl">
        <span class="manual-deg" data-finger-deg="${i}">030°</span>
      </label>`
    ).join('');

    els.manualSliders.querySelectorAll('.manual-range').forEach((input) => {
      input.addEventListener('input', () => {
        const idx = Number(input.dataset.finger);
        const curl = Number(input.value) / 100;
        handlers.onManualChange?.(idx, curl);
      });
    });
  };

  const updateManualReadouts = (curls, angles) => {
    for (let i = 0; i < 5; i++) {
      const slider = els.manualSliders.querySelector(`.manual-range[data-finger="${i}"]`);
      const deg = els.manualSliders.querySelector(`[data-finger-deg="${i}"]`);
      if (slider && document.activeElement !== slider) {
        slider.value = String(Math.round(curls[i] * 100));
      }
      if (deg) {
        deg.textContent = `${String(angles[i]).padStart(3, '0')}°`;
      }
    }
  };

  const renderSettings = (settings) => {
    els.smoothingInput.value = String(Math.round(settings.smoothing * 100));
    els.smoothingVal.textContent = settings.smoothing.toFixed(2);
    els.deadbandInput.value = String(settings.deadband);
    els.deadbandVal.textContent = `${settings.deadband}°`;

    els.fingerSettingsList.innerHTML = FINGER_NAMES.map((name, i) => {
      const f = settings.fingers[i];
      return `
        <div class="finger-card" data-finger-card="${i}">
          <div class="finger-card-head">
            <strong>${name}</strong>
            <label class="toggle-chip">
              <input type="checkbox" data-setting="reverse" data-finger="${i}" ${f.reverse ? 'checked' : ''}>
              <span>Reverse</span>
            </label>
          </div>
          <div class="finger-limits">
            <label>
              <span>Min (°)</span>
              <input type="number" inputmode="numeric" data-setting="min" data-finger="${i}" min="${PROTOCOL_MIN}" max="${PROTOCOL_MAX}" value="${f.min}">
            </label>
            <label>
              <span>Max (°)</span>
              <input type="number" inputmode="numeric" data-setting="max" data-finger="${i}" min="${PROTOCOL_MIN}" max="${PROTOCOL_MAX}" value="${f.max}">
            </label>
          </div>
        </div>`;
    }).join('');
  };

  const showCalibrationOverlay = (visible, title = '', count = '', hint = '') => {
    els.calOverlay.hidden = !visible;
    if (visible) {
      els.calTitle.textContent = title;
      els.calCount.textContent = count;
      els.calHint.textContent = hint;
    }
  };

  const showUpdateBanner = (visible) => {
    els.swUpdateBanner.hidden = !visible;
  };

  // Wire static UI events
  buildTelemetry();
  buildManualSliders([0, 0, 0, 0, 0]);

  els.btnEnterApp?.addEventListener('click', () => {
    showControlScreen();
    handlers.onEnterApp?.();
  });

  els.btnDockToggle?.addEventListener('click', () => {
    const collapsed = els.hudDock.classList.toggle('is-collapsed');
    els.btnDockToggle.setAttribute('aria-expanded', String(!collapsed));
    els.btnDockToggle.setAttribute('aria-label', collapsed ? 'Expand controls' : 'Collapse controls');
    els.btnDockToggle.textContent = collapsed ? '▲' : '▼';
  });

  els.btnBle.addEventListener('click', () => handlers.onBleToggle?.());
  els.bleBadge.addEventListener('click', () => handlers.onBleToggle?.());
  els.btnCam.addEventListener('click', () => handlers.onCamToggle?.());
  els.camBadge.addEventListener('click', () => handlers.onCamToggle?.());
  els.btnFlip.addEventListener('click', () => handlers.onCamFlip?.());
  els.btnCalibrate.addEventListener('click', () => handlers.onStartGuidedCalibration?.());
  els.calCancel.addEventListener('click', () => handlers.onCancelCalibration?.());

  els.modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => handlers.onModeChange?.(btn.dataset.mode));
  });

  els.presetButtons.forEach((btn) => {
    btn.addEventListener('click', () => handlers.onPresetSelect?.(btn.dataset.preset));
  });

  els.btnSettings.addEventListener('click', () => {
    if (typeof els.drawer.showModal === 'function') {
      els.drawer.showModal();
    } else {
      els.drawer.setAttribute('open', '');
    }
  });

  els.btnCloseDrawer.addEventListener('click', () => {
    if (typeof els.drawer.close === 'function') {
      els.drawer.close();
    } else {
      els.drawer.removeAttribute('open');
    }
  });

  els.drawer.addEventListener('click', (e) => {
    if (e.target === els.drawer && typeof els.drawer.close === 'function') {
      els.drawer.close();
    }
  });

  els.smoothingInput.addEventListener('input', () => {
    const val = Number(els.smoothingInput.value) / 100;
    els.smoothingVal.textContent = val.toFixed(2);
    handlers.onSmoothingChange?.(val);
  });

  els.deadbandInput.addEventListener('input', () => {
    const val = Number(els.deadbandInput.value);
    els.deadbandVal.textContent = `${val}°`;
    handlers.onDeadbandChange?.(val);
  });

  els.fingerSettingsList.addEventListener('change', (e) => {
    const target = e.target;
    if (!(target instanceof HTMLInputElement)) return;
    const fingerIdx = Number(target.dataset.finger);
    const key = target.dataset.setting;
    if (!Number.isInteger(fingerIdx) || !key) return;

    if (key === 'reverse') {
      handlers.onFingerSettingChange?.(fingerIdx, 'reverse', target.checked);
    } else if (key === 'min' || key === 'max') {
      handlers.onFingerSettingChange?.(fingerIdx, key, Number(target.value));
    }
  });

  els.btnCalOpen.addEventListener('click', () => {
    els.drawer.close?.();
    handlers.onSingleCalibration?.('open');
  });

  els.btnCalFist.addEventListener('click', () => {
    els.drawer.close?.();
    handlers.onSingleCalibration?.('fist');
  });

  els.btnResetSettings.addEventListener('click', () => {
    handlers.onResetSettings?.();
  });

  els.btnSwReload.addEventListener('click', () => {
    handlers.onSwReload?.();
  });

  return {
    videoEl: els.video,
    canvasEl: els.canvas,
    showToast,
    setBleStatus,
    setCamStatus,
    setModelStatus,
    setCameraRunning,
    setOfflineStatus,
    setWakeLock,
    setMode,
    setActivePreset,
    updateTelemetry,
    updateManualReadouts,
    renderSettings,
    showCalibrationOverlay,
    showUpdateBanner,
  };
}
