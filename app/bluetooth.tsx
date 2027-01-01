// Bluetooth explorer: connect to any nearby device, see what it offers, and
// record everything it sends. Used to capture gear whose data format isn't
// published (a SIG Kilo rangefinder, for one) so a reader can be added.
import { useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, ActivityIndicator, TouchableOpacity, Share, Alert, Switch } from 'react-native';
import { Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import type { Subscription } from 'react-native-ble-plx';
import { C, F, Type, commonStyles } from '../lib/theme';
import { Item, Note, Section } from '../components/Form';
import { BLE_NEEDS_BUILD, Seen, ascii, bleAvailable, bleManager, bleReady, fromBase64, hex, scanDevices, shortUuid, uuidName } from '../lib/ble';

type Char = { service: string; uuid: string; props: string; readable: boolean; notifiable: boolean; value?: Uint8Array; at?: number; count: number };
type Conn = { id: string; name: string };

const stamp = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}.${String(d.getMilliseconds()).padStart(3, '0')}`;
};
const MAX_LOG = 3000;

export default function BluetoothScreen() {
  const [scanning, setScanning] = useState(false);
  const [devices, setDevices] = useState<Seen[]>([]);
  const [unnamed, setUnnamed] = useState(false);
  const [conn, setConn] = useState<Conn | null>(null);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [chars, setChars] = useState<Char[]>([]);
  const [watching, setWatching] = useState<Record<string, boolean>>({});
  const [lines, setLines] = useState(0);
  const log = useRef<string[]>([]);
  const subs = useRef<Record<string, Subscription>>({});
  const stop = useRef<(() => void) | null>(null);
  const disc = useRef<Subscription | null>(null);
  const available = bleAvailable();

  const write = (s: string, render = true) => {
    log.current.push(`${stamp()} ${s}`);
    if (log.current.length > MAX_LOG) log.current.splice(0, log.current.length - MAX_LOG);
    if (render) setLines(log.current.length);
  };

  const cleanup = () => {
    Object.values(subs.current).forEach(s => { try { s.remove(); } catch { /* gone */ } });
    subs.current = {};
    disc.current?.remove();
    disc.current = null;
  };

  // leaving the screen ends the scan and the connection
  const connRef = useRef<Conn | null>(null);
  useEffect(() => { connRef.current = conn; }, [conn]);
  useEffect(() => () => {
    stop.current?.();
    cleanup();
    const m = bleManager();
    if (connRef.current && m) m.cancelDeviceConnection(connRef.current.id).catch(() => undefined);
  }, []);

  const scan = async () => {
    const err = await bleReady();
    if (err) { Alert.alert('Bluetooth', err); return; }
    stop.current?.();
    setDevices([]);
    setScanning(true);
    // collect what the scan sees and show it twice a second: a busy place
    // has hundreds of devices, and a render for each one locks up the app
    const seen = new Map<string, Seen>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const show = () => { timer = null; setDevices([...seen.values()].sort((a, b) => (b.rssi ?? -999) - (a.rssi ?? -999)).slice(0, 100)); };
    const stopScan = scanDevices(
      d => {
        if (seen.has(d.id)) return;
        seen.set(d.id, d);
        write(`seen ${d.name ?? '(unnamed)'} ${d.id} rssi ${d.rssi ?? '?'}${d.services.length ? ` services ${d.services.map(shortUuid).join(',')}` : ''}${d.mfg ? ` mfg ${d.mfg}` : ''}`, false);
        if (!timer) timer = setTimeout(show, 500);
      },
      msg => { write(`scan error: ${msg}`); Alert.alert('Bluetooth', msg); },
    );
    stop.current = () => { stopScan(); if (timer) clearTimeout(timer); show(); setLines(log.current.length); };
    setTimeout(() => { stop.current?.(); stop.current = null; setScanning(false); }, 20000);
  };

  const onValue = (c: { service: string; uuid: string }, b64: string | null, how: string) => {
    const bytes = fromBase64(b64);
    write(`${how} ${shortUuid(c.uuid)} [${bytes.length}] ${hex(bytes)} | ${ascii(bytes)}`);
    setChars(p => p.map(x => (x.uuid === c.uuid && x.service === c.service ? { ...x, value: bytes, at: Date.now(), count: x.count + 1 } : x)));
  };

  const connect = async (d: Seen) => {
    const m = bleManager();
    if (!m) return;
    stop.current?.();
    stop.current = null;
    setScanning(false);
    setConnecting(d.id);
    write(`connecting to ${d.name ?? d.id}`);
    try {
      const dev = await m.connectToDevice(d.id, { timeout: 12000 });
      await dev.discoverAllServicesAndCharacteristics();
      const list: Char[] = [];
      for (const s of await dev.services()) {
        write(`service ${s.uuid}${uuidName(s.uuid) ? ` (${uuidName(s.uuid)})` : ''}`);
        for (const c of await s.characteristics()) {
          const props = [c.isReadable && 'read', c.isWritableWithResponse && 'write', c.isWritableWithoutResponse && 'write-no-resp', c.isNotifiable && 'notify', c.isIndicatable && 'indicate'].filter(Boolean).join(' ');
          write(`  char ${c.uuid}${uuidName(c.uuid) ? ` (${uuidName(c.uuid)})` : ''} [${props}]`);
          list.push({ service: s.uuid, uuid: c.uuid, props, readable: c.isReadable, notifiable: c.isNotifiable || c.isIndicatable, count: 0 });
        }
      }
      setChars(list);
      setWatching({});
      setConn({ id: dev.id, name: dev.name ?? dev.localName ?? d.name ?? 'Device' });
      disc.current = m.onDeviceDisconnected(dev.id, (e) => {
        write(`disconnected${e ? `: ${e.message}` : ''}`);
        cleanup();
        setConn(null);
        setWatching({});
      });
      // read everything readable once, so the log starts complete
      for (const c of list) {
        if (!c.readable) continue;
        try { const r = await m.readCharacteristicForDevice(dev.id, c.service, c.uuid); onValue(c, r.value, 'read'); }
        catch (e) { write(`read ${shortUuid(c.uuid)} failed: ${e instanceof Error ? e.message : e}`); }
      }
    } catch (e) {
      write(`connect failed: ${e instanceof Error ? e.message : e}`);
      Alert.alert('Couldn’t connect', e instanceof Error ? e.message : 'Try again closer to the device.');
    } finally {
      setConnecting(null);
    }
  };

  const disconnect = async () => {
    if (!conn) return;
    cleanup();
    await bleManager()?.cancelDeviceConnection(conn.id).catch(() => undefined);
    write('disconnected by you');
    setConn(null);
    setWatching({});
  };

  const read = async (c: Char) => {
    const m = bleManager();
    if (!m || !conn) return;
    try { const r = await m.readCharacteristicForDevice(conn.id, c.service, c.uuid); onValue(c, r.value, 'read'); }
    catch (e) { write(`read ${shortUuid(c.uuid)} failed: ${e instanceof Error ? e.message : e}`); }
  };

  const toggle = (c: Char) => {
    const m = bleManager();
    if (!m || !conn) return;
    const key = `${c.service}/${c.uuid}`;
    if (subs.current[key]) {
      subs.current[key].remove();
      delete subs.current[key];
      setWatching(p => ({ ...p, [key]: false }));
      write(`stop ${shortUuid(c.uuid)}`);
      return;
    }
    subs.current[key] = m.monitorCharacteristicForDevice(conn.id, c.service, c.uuid, (e, ch) => {
      if (e) { write(`notify ${shortUuid(c.uuid)} error: ${e.message}`); return; }
      if (ch) onValue(c, ch.value, 'notify');
    });
    setWatching(p => ({ ...p, [key]: true }));
    write(`watch ${shortUuid(c.uuid)}`);
  };

  const watchAll = () => chars.filter(c => c.notifiable && !watching[`${c.service}/${c.uuid}`]).forEach(toggle);

  const share = () => {
    const head = `LRS Tracker Bluetooth log · ${new Date().toISOString()}${conn ? ` · ${conn.name} (${conn.id})` : ''}`;
    Share.share({ message: [head, ...log.current].join('\n') }).catch(() => undefined);
  };

  const shown = devices.filter(d => unnamed || d.name);

  return (
    <>
      <Stack.Screen options={{ title: 'Bluetooth devices' }} />
      <ScrollView style={commonStyles.screen} contentContainerStyle={commonStyles.content}>
        {!available && <Note tone="warn">{BLE_NEEDS_BUILD}</Note>}
        <Note>
          Capturing a SIG Kilo: put it in Bluetooth pairing mode from its BDX menu, connect to it here (if it shows a PIN in the eyepiece, enter it when the phone asks), tap Watch all, then range a few targets. Share the log so a reader for it can be added.
        </Note>

        {conn ? (
          <>
            <View style={st.card}>
              <View style={[st.dot, { backgroundColor: C.green }]} />
              <View style={{ flex: 1 }}>
                <Text style={Type.headline}>{conn.name}</Text>
                <Text style={Type.caption}>{`${chars.length} channels · ${lines} log lines`}</Text>
              </View>
              <TouchableOpacity style={st.btnQuiet} onPress={disconnect}><Text style={st.btnQuietText}>Disconnect</Text></TouchableOpacity>
            </View>
            <Section title="Channels" actions={[{ label: 'Watch all', onPress: watchAll }, { label: 'Share log', onPress: share }]}>
              {chars.map(c => {
                const key = `${c.service}/${c.uuid}`;
                return (
                  <View key={key} style={st.char}>
                    <View style={st.charHead}>
                      <Text style={st.charName} numberOfLines={1}>{uuidName(c.uuid) ?? shortUuid(c.uuid)}</Text>
                      <Text style={st.props}>{c.props}</Text>
                    </View>
                    <Text style={st.uuid} numberOfLines={1}>{c.uuid}</Text>
                    {c.value ? (
                      <>
                        <Text style={st.hex} selectable>{hex(c.value) || '(empty)'}</Text>
                        <Text style={st.ascii} numberOfLines={1}>{ascii(c.value)}</Text>
                        <Text style={Type.caption}>{`${c.count} message${c.count === 1 ? '' : 's'}`}</Text>
                      </>
                    ) : null}
                    <View style={st.charBtns}>
                      {c.readable && <Small label="Read" onPress={() => read(c)} />}
                      {c.notifiable && <Small label={watching[key] ? 'Stop' : 'Watch'} on={watching[key]} onPress={() => toggle(c)} />}
                    </View>
                  </View>
                );
              })}
            </Section>
          </>
        ) : (
          <Section title="Nearby" actions={[{ label: scanning ? 'Scanning…' : 'Scan', onPress: () => { if (!scanning) scan(); } }]}
            footer={lines ? `${lines} log lines.` : 'Scan, then tap a device to connect.'}>
            <View style={st.toggleRow}>
              <Text style={[Type.body, { flex: 1 }]}>Show unnamed devices</Text>
              <Switch value={unnamed} onValueChange={setUnnamed} trackColor={{ true: C.accent, false: C.border }} thumbColor={C.white} />
            </View>
            {shown.length === 0
              ? <Item label={scanning ? 'Looking…' : 'No devices yet'} />
              : shown.map(d => (
                <Item key={d.id} label={d.name ?? 'Unnamed'} sub={d.services.length ? d.services.map(shortUuid).join(', ') : undefined}
                  value={connecting === d.id ? 'Connecting…' : d.rssi != null ? `${d.rssi} dBm` : ''}
                  onPress={() => { if (!connecting) connect(d); }} />
              ))}
          </Section>
        )}
        {!conn && lines > 0 && (
          <TouchableOpacity style={st.shareRow} onPress={share}>
            <Ionicons name="share-outline" size={18} color={C.accent} />
            <Text style={st.shareText}>Share log</Text>
          </TouchableOpacity>
        )}
        {connecting && <ActivityIndicator color={C.accent} style={{ marginTop: 16 }} />}
      </ScrollView>
    </>
  );
}

function Small({ label, onPress, on }: { label: string; onPress: () => void; on?: boolean }) {
  return (
    <TouchableOpacity style={[st.small, on && st.smallOn]} onPress={onPress}>
      <Text style={[st.smallText, on && { color: C.onAccent }]}>{label}</Text>
    </TouchableOpacity>
  );
}

const st = StyleSheet.create({
  card:         { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.card, borderRadius: 14, padding: 16, marginTop: 6 },
  dot:          { width: 10, height: 10, borderRadius: 5 },
  btnQuiet:     { backgroundColor: C.surface, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8 },
  btnQuietText: { fontFamily: F.semibold, fontSize: 15, color: C.accent },
  char:         { paddingHorizontal: 16, paddingVertical: 12 },
  charHead:     { flexDirection: 'row', alignItems: 'center', gap: 8 },
  charName:     { flex: 1, fontFamily: F.semibold, fontSize: 16, color: C.text },
  props:        { fontFamily: F.regular, fontSize: 12, color: C.muted },
  uuid:         { fontFamily: F.regular, fontSize: 11, color: C.muted, marginTop: 2 },
  hex:          { fontFamily: F.numMedium, fontSize: 14, color: C.text, marginTop: 6 },
  ascii:        { fontFamily: F.regular, fontSize: 12, color: C.textSoft, marginTop: 2 },
  charBtns:     { flexDirection: 'row', gap: 8, marginTop: 8 },
  small:        { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, backgroundColor: C.surface },
  smallOn:      { backgroundColor: C.accent },
  smallText:    { fontFamily: F.semibold, fontSize: 14, color: C.accent },
  toggleRow:    { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10 },
  shareRow:     { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'center', marginTop: 16 },
  shareText:    { fontFamily: F.semibold, fontSize: 16, color: C.accent },
});
