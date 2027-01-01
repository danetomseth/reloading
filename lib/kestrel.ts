// Kestrel weather meter over Bluetooth: one shared connection for the app.
// Screens read live values with useKestrel(); the field layout is learned
// from the meter (lib/kestrelDecode.ts) and remembered on the phone.
import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Characteristic, Device, Subscription } from 'react-native-ble-plx';
import { bleManager, bleReady, fromBase64, hex, isHousekeeping, systemConnected } from './ble';
import { FieldMap, History, QUANTITIES, Quantity, decode, learn } from './kestrelDecode';

export const KESTREL_SERVICE = '03290000-eab4-dea1-b24e-44ec023874db';
const DEVICE_KEY = 'lrs.kestrel.device';
const MAP_KEY = 'lrs.kestrel.map';
const KEEP = 12;            // recent messages kept per characteristic
const POLL_MS = 4000;

export const looksLikeKestrel = (name: string | null, services: string[] = []) =>
  /kestrel|^k\s?5\d{3}|^nk[\s_-]?\d/i.test(name ?? '') || services.some(s => s.toLowerCase() === KESTREL_SERVICE);

export type KestrelStatus = 'idle' | 'connecting' | 'connected' | 'error';
export type KestrelState = {
  status: KestrelStatus;
  message?: string;
  device?: { id: string; name: string };
  values: Partial<Record<Quantity, number>>;   // decoded, app units
  updated?: number;                             // ms timestamp of the last message
  map: FieldMap;
  chars: { uuid: string; service: string; hex: string; at: number; props: string }[];
};

let state: KestrelState = { status: 'idle', values: {}, map: {}, chars: [] };
const listeners = new Set<() => void>();
const history: History = {};
let prior: Partial<Record<Quantity, string[]>> = {};
let subs: Subscription[] = [];
let poll: ReturnType<typeof setInterval> | null = null;
let loaded = false;

function set(patch: Partial<KestrelState>) {
  state = { ...state, ...patch };
  listeners.forEach(l => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const kestrelState = () => state;
export function useKestrel(): KestrelState {
  return useSyncExternalStore(subscribe, kestrelState, kestrelState);
}
// Just the connection line, for screens that don't show live values: they
// re-render only when it changes, not on every Bluetooth message.
const statusLine = () => `${state.status}|${state.device?.name ?? ''}`;
export function useKestrelStatus(): { status: KestrelStatus; name: string } {
  const [status, name] = useSyncExternalStore(subscribe, statusLine, statusLine).split('|');
  return { status: status as KestrelStatus, name };
}

async function loadMap() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await AsyncStorage.getItem(MAP_KEY);
    if (raw) { const v = JSON.parse(raw); set({ map: v.map ?? {} }); prior = v.prior ?? {}; }
  } catch { /* start fresh */ }
}
loadMap();

function recompute() {
  const values: Partial<Record<Quantity, number>> = {};
  for (const q of QUANTITIES) {
    const f = state.map[q.key];
    const snaps = f ? history[f.char] : undefined;
    if (!f || !snaps?.length) continue;
    const v = decode(f, q.key, snaps[snaps.length - 1].bytes);
    if (v != null) values[q.key] = v;
  }
  return values;
}

function onData(c: Characteristic) {
  if (!c.value) return;
  const bytes = fromBase64(c.value);
  const now = Date.now();
  const h = (history[c.uuid] = history[c.uuid] ?? []);
  h.push({ bytes, at: now });
  if (h.length > KEEP) h.splice(0, h.length - KEEP);
  pending.add(c.uuid);
  // a meter can send many messages a second: tell the screens at most
  // twice a second so the app stays responsive
  if (!flush) flush = setTimeout(flushData, 500);
}

let flush: ReturnType<typeof setTimeout> | null = null;
const pending = new Set<string>();
function flushData() {
  flush = null;
  const now = Date.now();
  const chars = state.chars.map(x => {
    const h = pending.has(x.uuid) ? history[x.uuid] : undefined;
    return h?.length ? { ...x, hex: hex(h[h.length - 1].bytes), at: h[h.length - 1].at } : x;
  });
  pending.clear();
  state = { ...state, chars, updated: now };
  set({ values: recompute() });
}

function cleanup() {
  if (flush) clearTimeout(flush);
  flush = null;
  pending.clear();
  subs.forEach(s => { try { s.remove(); } catch { /* gone */ } });
  subs = [];
  if (poll) clearInterval(poll);
  poll = null;
}

async function findKestrel(ms: number): Promise<string | null> {
  const m = bleManager()!;
  // already connected to the phone (iOS Settings or the Kestrel LiNK app): it won't advertise
  const linked = (await systemConnected([KESTREL_SERVICE])).filter(d => looksLikeKestrel(d.name, d.services));
  if (linked.length) return linked[0].id;
  return new Promise(resolve => {
    let done = false;
    const finish = (id: string | null) => { if (done) return; done = true; clearTimeout(t); m.stopDeviceScan().catch(() => undefined); resolve(id); };
    const t = setTimeout(() => finish(null), ms);
    m.startDeviceScan(null, { allowDuplicates: false }, (err, d) => {
      if (err) { finish(null); return; }
      if (d && looksLikeKestrel(d.name ?? d.localName, d.serviceUUIDs ?? [])) finish(d.id);
    }).catch(() => finish(null));
  });
}

// Connect to the Kestrel: the one used last time, else the first nearby, or
// a specific device picked from a scan.
export async function connectKestrel(deviceId?: string): Promise<void> {
  if (state.status === 'connecting' || state.status === 'connected') return;
  set({ status: 'connecting', message: 'Looking for your Kestrel…' });
  const err = await bleReady();
  if (err) { set({ status: 'error', message: err }); return; }
  const m = bleManager()!;
  await loadMap();
  let device: Device | null = null;
  try {
    const remembered = deviceId ?? (await AsyncStorage.getItem(DEVICE_KEY));
    if (remembered) {
      try { device = await m.connectToDevice(remembered, { timeout: 8000 }); } catch { device = null; }
    }
    if (!device && !deviceId) {
      const id = await findKestrel(15000);
      if (!id) {
        set({ status: 'error', message: 'No Kestrel found. Turn its Bluetooth on (Menu → Connections → Bluetooth), keep it close, or pick it from nearby devices.' });
        return;
      }
      set({ message: 'Connecting…' });
      device = await m.connectToDevice(id, { timeout: 10000 });
    }
    if (!device) { set({ status: 'error', message: 'Couldn’t connect. Make sure the Kestrel is on and close by.' }); return; }
    set({ message: 'Reading its data…' });
    await device.discoverAllServicesAndCharacteristics();
    AsyncStorage.setItem(DEVICE_KEY, device.id).catch(() => undefined);
    cleanup();
    const chars: KestrelState['chars'] = [];
    const readable: Characteristic[] = [];
    for (const s of await device.services()) {
      if (isHousekeeping(s.uuid)) continue;
      for (const c of await s.characteristics()) {
        const props = [c.isReadable && 'read', c.isNotifiable && 'notify', c.isIndicatable && 'indicate', (c.isWritableWithResponse || c.isWritableWithoutResponse) && 'write'].filter(Boolean).join(' ');
        chars.push({ uuid: c.uuid, service: s.uuid, hex: '', at: 0, props });
        if (c.isNotifiable || c.isIndicatable) subs.push(c.monitor((e, ch) => { if (!e && ch) onData(ch); }));
        else if (c.isReadable) readable.push(c);
      }
    }
    const readAll = () => readable.forEach(c => { c.read().then(onData).catch(() => undefined); });
    readAll();
    if (readable.length) poll = setInterval(readAll, POLL_MS);
    subs.push(m.onDeviceDisconnected(device.id, () => {
      cleanup();
      set({ status: 'idle', message: 'Kestrel disconnected.' });
    }));
    set({ status: 'connected', message: undefined, device: { id: device.id, name: device.name ?? device.localName ?? 'Kestrel' }, chars });
  } catch (e) {
    cleanup();
    set({ status: 'error', message: e instanceof Error ? e.message : 'Couldn’t connect to the Kestrel.' });
  }
}

export async function disconnectKestrel() {
  const id = state.device?.id;
  cleanup();
  set({ status: 'idle', message: undefined });
  if (id) await bleManager()?.cancelDeviceConnection(id).catch(() => undefined);
}

export async function forgetKestrel() {
  await disconnectKestrel();
  prior = {};
  set({ map: {}, values: {}, device: undefined, chars: [] });
  await AsyncStorage.multiRemove([DEVICE_KEY, MAP_KEY]).catch(() => undefined);
}

// Match what the Kestrel's screen shows to its Bluetooth data.
export async function teachKestrel(entries: Partial<Record<Quantity, number>>): Promise<{ learned: Quantity[]; failed: Quantity[] }> {
  const r = learn(entries, history, state.map, { preferChar: u => u.toLowerCase().startsWith('0329'), prior });
  prior = r.prior;
  set({ map: r.map });
  set({ values: recompute() });
  await AsyncStorage.setItem(MAP_KEY, JSON.stringify({ map: r.map, prior })).catch(() => undefined);
  return { learned: r.learned, failed: r.failed };
}

// A reading is fresh for half a minute after the last message.
export const isFresh = (s: KestrelState) => s.status === 'connected' && !!s.updated && Date.now() - s.updated < 30000;
