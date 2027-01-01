// Bluetooth LE access (react-native-ble-plx). The native module arrives with
// a new app build, so it is looked up lazily: on an older build the
// Bluetooth screens explain that instead of crashing.
import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import type * as Plx from 'react-native-ble-plx';

export const bleAvailable = (): boolean => !!NativeModules.BlePlx;

export const BLE_NEEDS_BUILD =
  'Bluetooth needs the newest version of the app. Install the latest build (it adds Bluetooth access), then this will work.';

let manager: Plx.BleManager | null = null;
export function bleManager(): Plx.BleManager | null {
  if (!bleAvailable()) return null;
  if (!manager) {
    const { BleManager } = require('react-native-ble-plx') as typeof Plx;
    manager = new BleManager();
  }
  return manager;
}

// Wait for Bluetooth to be on and allowed. Returns a message when it isn't.
export async function bleReady(): Promise<string | null> {
  const m = bleManager();
  if (!m) return BLE_NEEDS_BUILD;
  if (Platform.OS === 'android' && Platform.Version >= 31) {
    const r = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    ]);
    if (Object.values(r).some(v => v !== PermissionsAndroid.RESULTS.GRANTED)) return 'Allow Bluetooth for LRS Tracker in Settings.';
  }
  let state = await m.state();
  if (state === 'Unknown' || state === 'Resetting') {
    state = await new Promise(resolve => {
      const timer = setTimeout(() => { sub.remove(); resolve(state); }, 3000);
      const sub = m.onStateChange(s => {
        if (s !== 'Unknown' && s !== 'Resetting') { clearTimeout(timer); sub.remove(); resolve(s); }
      }, true);
    });
  }
  if (state === 'PoweredOn') return null;
  if (state === 'Unauthorized') return 'Allow Bluetooth for LRS Tracker in Settings → Privacy & Security → Bluetooth.';
  if (state === 'PoweredOff') return 'Turn on Bluetooth to connect.';
  if (state === 'Unsupported') return 'This device doesn’t support Bluetooth LE.';
  return 'Bluetooth isn’t ready yet. Try again in a moment.';
}

// ── bytes ───────────────────────────────────────────────────────────────────
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const LOOKUP = (() => { const t = new Int16Array(128).fill(-1); for (let i = 0; i < 64; i++) t[B64.charCodeAt(i)] = i; return t; })();

export function fromBase64(s: string | null | undefined): Uint8Array {
  if (!s) return new Uint8Array(0);
  const clean = s.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0, acc = 0, j = 0;
  for (let i = 0; i < clean.length; i++) {
    acc = (acc << 6) | LOOKUP[clean.charCodeAt(i)];
    bits += 6;
    if (bits >= 8) { bits -= 8; out[j++] = (acc >> bits) & 0xff; }
  }
  return out.subarray(0, j);
}

export function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < b.length ? B64[n & 63] : '=');
  }
  return s;
}

export const hex = (b: Uint8Array) => Array.from(b, v => v.toString(16).padStart(2, '0')).join(' ');
export const ascii = (b: Uint8Array) => Array.from(b, v => (v >= 32 && v < 127 ? String.fromCharCode(v) : '·')).join('');

// ── names ───────────────────────────────────────────────────────────────────
const SIG = /^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/i;
export const shortUuid = (u: string) => { const m = u.match(SIG); return m ? m[1].toUpperCase() : u.slice(0, 8).toUpperCase(); };

const NAMES: Record<string, string> = {
  '1800': 'Generic Access', '1801': 'Generic Attribute', '180A': 'Device Information', '180F': 'Battery',
  '181A': 'Environmental Sensing', '2A00': 'Device name', '2A01': 'Appearance', '2A19': 'Battery level',
  '2A24': 'Model number', '2A25': 'Serial number', '2A26': 'Firmware', '2A27': 'Hardware', '2A28': 'Software',
  '2A29': 'Manufacturer', '2A6E': 'Temperature', '2A6F': 'Humidity', '2A6D': 'Pressure', '2A72': 'Wind speed',
  '2A73': 'Wind direction', '2A05': 'Service changed',
};
export const uuidName = (u: string): string | undefined => NAMES[shortUuid(u)];

// standard services that carry no measurements
export const isHousekeeping = (serviceUuid: string) => ['1800', '1801', '180A', '180F'].includes(shortUuid(serviceUuid));

// ── scanning ────────────────────────────────────────────────────────────────
export type Seen = { id: string; name: string | null; rssi: number | null; services: string[]; mfg: string | null; connected?: boolean };

// A device that is already connected to the phone (through iOS Settings or
// another app, such as Kestrel LiNK) usually stops advertising, so a scan
// can't see it. iOS only lists such devices by the services they offer, so
// ask for the common ones most devices have as well as any given.
const SYSTEM_SERVICES = ['0000180a-0000-1000-8000-00805f9b34fb', '0000180f-0000-1000-8000-00805f9b34fb', '00001800-0000-1000-8000-00805f9b34fb'];
export async function systemConnected(extra: string[] = []): Promise<Seen[]> {
  const m = bleManager();
  if (!m) return [];
  const found = new Map<string, Seen>();
  for (const services of [[...extra, ...SYSTEM_SERVICES], ...extra.map(e => [e]), ...SYSTEM_SERVICES.map(e => [e])]) {
    try {
      for (const d of await m.connectedDevices(services)) {
        if (!found.has(d.id)) found.set(d.id, { id: d.id, name: d.name ?? d.localName ?? null, rssi: null, services: d.serviceUUIDs ?? [], mfg: null, connected: true });
      }
    } catch { /* not supported or Bluetooth off */ }
  }
  return [...found.values()];
}

// Report nearby devices until the returned stop function is called.
export function scanDevices(onSeen: (d: Seen) => void, onError: (msg: string) => void): () => void {
  const m = bleManager();
  if (!m) { onError(BLE_NEEDS_BUILD); return () => undefined; }
  let stopped = false;
  m.startDeviceScan(null, { allowDuplicates: false }, (err, d) => {
    if (stopped) return;
    if (err) { onError(err.message); return; }
    if (d) onSeen({ id: d.id, name: d.name ?? d.localName ?? null, rssi: d.rssi, services: d.serviceUUIDs ?? [], mfg: d.manufacturerData ? hex(fromBase64(d.manufacturerData)) : null });
  }).catch(e => onError(e instanceof Error ? e.message : String(e)));
  return () => { stopped = true; m.stopDeviceScan().catch(() => undefined); };
}
