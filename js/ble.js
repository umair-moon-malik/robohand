import { PROTOCOL_MAX, PROTOCOL_MIN, clamp } from './settings.js';

export const BLE_SERVICE_UUID = '6e1a0001-7b2c-4c8e-9d1f-2a3b4c5d6e7f';
export const BLE_CHAR_UUID = '6e1a0002-7b2c-4c8e-9d1f-2a3b4c5d6e7f';

const MAX_RECONNECT_ATTEMPTS = 8;

export function createBleClient({ onStateChange, onError } = {}) {
  let device = null;
  let characteristic = null;
  let state = 'bluetooth' in navigator ? 'disconnected' : 'unsupported';
  let busy = false;
  let manualDisconnect = false;
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let lastSentAngles = null;

  const setState = (next, detail = '') => {
    state = next;
    onStateChange?.(state, detail);
  };

  const clearReconnectTimer = () => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const connectGatt = async () => {
    if (!device?.gatt) throw new Error('No Bluetooth device selected');
    const gatt = await device.gatt.connect();
    const service = await gatt.getPrimaryService(BLE_SERVICE_UUID);
    characteristic = await service.getCharacteristic(BLE_CHAR_UUID);
    lastSentAngles = null;
    reconnectAttempts = 0;
    setState('connected', device.name || 'ESP32 RoboHand');
  };

  const scheduleReconnect = () => {
    clearReconnectTimer();
    if (manualDisconnect || !device) {
      setState('disconnected');
      return;
    }
    if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      setState('disconnected', 'Reconnect limit reached');
      onError?.('Hand disconnected. Tap Connect to pair again.');
      return;
    }
    const delayMs = 1000 * Math.min(8, 2 ** reconnectAttempts);
    reconnectAttempts += 1;
    setState('reconnecting', `Attempt ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS}`);

    reconnectTimer = setTimeout(async () => {
      reconnectTimer = null;
      if (manualDisconnect || !device) return;
      try {
        await connectGatt();
      } catch {
        scheduleReconnect();
      }
    }, delayMs);
  };

  const handleDisconnected = () => {
    characteristic = null;
    busy = false;
    lastSentAngles = null;
    if (manualDisconnect) {
      setState('disconnected');
    } else {
      scheduleReconnect();
    }
  };

  const connect = async () => {
    if (!('bluetooth' in navigator)) {
      setState('unsupported', 'Web Bluetooth unavailable');
      onError?.('Web Bluetooth is not supported in this browser.');
      return false;
    }

    clearReconnectTimer();
    manualDisconnect = false;
    reconnectAttempts = 0;
    setState('connecting');

    try {
      const selected = await navigator.bluetooth.requestDevice({
        filters: [{ services: [BLE_SERVICE_UUID] }],
      });

      if (device && device !== selected) {
        device.removeEventListener('gattserverdisconnected', handleDisconnected);
      }
      if (device !== selected) {
        selected.addEventListener('gattserverdisconnected', handleDisconnected);
      }
      device = selected;

      await connectGatt();
      return true;
    } catch (err) {
      characteristic = null;
      setState('disconnected');
      if (err?.name !== 'NotFoundError') {
        onError?.(`BLE connect failed: ${err?.message || err}`);
      }
      return false;
    }
  };

  const disconnect = () => {
    manualDisconnect = true;
    clearReconnectTimer();
    characteristic = null;
    lastSentAngles = null;
    if (device?.gatt?.connected) {
      try {
        device.gatt.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
    setState('disconnected');
  };

  const sendAngles = async (angles, deadband = 0, force = false) => {
    if (!characteristic || busy) return false;
    if (!Array.isArray(angles) || angles.length !== 5) return false;

    const payload = angles.map((a) => clamp(Math.round(a), PROTOCOL_MIN, PROTOCOL_MAX));

    if (!force && lastSentAngles) {
      const unchanged = payload.every((val, i) => Math.abs(val - lastSentAngles[i]) <= deadband);
      if (unchanged) return false;
    }

    busy = true;
    try {
      const bytes = new Uint8Array(payload);
      if (typeof characteristic.writeValueWithoutResponse === 'function') {
        await characteristic.writeValueWithoutResponse(bytes);
      } else {
        await characteristic.writeValue(bytes);
      }
      lastSentAngles = payload;
      return true;
    } catch (err) {
      onError?.(`BLE send failed: ${err?.message || err}`);
      return false;
    } finally {
      busy = false;
    }
  };

  return {
    getState: () => state,
    getDeviceName: () => device?.name || '',
    isConnected: () => state === 'connected' && Boolean(characteristic),
    connect,
    disconnect,
    sendAngles,
  };
}
