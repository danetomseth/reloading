// Kestrel connection: live weather, and a one-time match to the meter's
// screen so the app knows where each value sits in its Bluetooth data.
import { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, TouchableOpacity, Share, Alert } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { C, F, HIT, R, Type } from '../lib/theme';
import { Button, Disclosure, InputItem, Item, Note, Section } from '../components/Form';
import { Page } from '../components/Screen';
import { toast } from '../components/Toast';
import { success } from '../lib/feedback';
import { BLE_NEEDS_BUILD, Seen, bleAvailable, bleReady, scanDevices, shortUuid, systemConnected } from '../lib/ble';
import { KESTREL_SERVICE, connectKestrel, disconnectKestrel, forgetKestrel, isFresh, looksLikeKestrel, teachKestrel, useKestrel } from '../lib/kestrel';
import { QUANTITIES, Quantity, describeField } from '../lib/kestrelDecode';
import { num } from '../lib/ballisticProfile';
import { fmtKestrel } from '../components/Kestrel';

const ago = (t?: number) => {
  if (!t) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 2 ? 'just now' : s < 60 ? `${s}s ago` : `${Math.round(s / 60)} min ago`;
};

export default function KestrelScreen() {
  const router = useRouter();
  const k = useKestrel();
  const [entries, setEntries] = useState<Record<Quantity, string>>({ temp: '', humidity: '', pressure: '', wind: '', da: '' });
  const [result, setResult] = useState<{ tone: 'good' | 'warn'; text: string } | null>(null);
  const [picking, setPicking] = useState(false);
  const [nearby, setNearby] = useState<Seen[]>([]);
  const [, tick] = useState(0);
  const stopScan = useRef<(() => void) | null>(null);
  const available = bleAvailable();

  // keep "updated …" fresh
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t); }, []);
  useEffect(() => () => { stopScan.current?.(); }, []);

  const pick = async () => {
    const err = await bleReady();
    if (err) { Alert.alert('Bluetooth', err); return; }
    setPicking(true);
    stopScan.current?.();
    // devices already connected to the phone don't show up in a scan
    const linked = await systemConnected([KESTREL_SERVICE]);
    setNearby(linked.map(d => ({ ...d, name: d.name ?? 'Connected device' })));
    // batch what the scan sees so a busy place doesn't lock up the screen
    const seen = new Map<string, Seen>(linked.map(d => [d.id, { ...d, name: d.name ?? 'Connected device' }]));
    let timer: ReturnType<typeof setTimeout> | null = null;
    const show = () => { timer = null; setNearby([...seen.values()].sort((a, b) => Number(!!b.connected) - Number(!!a.connected) || (b.rssi ?? -999) - (a.rssi ?? -999)).slice(0, 60)); };
    const stop = scanDevices(
      d => { if (!d.name || seen.has(d.id)) return; seen.set(d.id, d); if (!timer) timer = setTimeout(show, 500); },
      msg => Alert.alert('Bluetooth', msg),
    );
    stopScan.current = () => { stop(); if (timer) clearTimeout(timer); };
    setTimeout(() => { stopScan.current?.(); stopScan.current = null; setPicking(false); }, 15000);
  };

  const choose = (d: Seen) => {
    stopScan.current?.();
    stopScan.current = null;
    setPicking(false);
    connectKestrel(d.id);
  };

  const match = async () => {
    const vals: Partial<Record<Quantity, number>> = {};
    for (const q of QUANTITIES) { const v = num(entries[q.key]); if (v != null) vals[q.key] = v; }
    if (!Object.keys(vals).length) { setResult({ tone: 'warn', text: 'Type at least one value from the Kestrel’s screen.' }); return; }
    const r = await teachKestrel(vals);
    const name = (q: Quantity) => QUANTITIES.find(x => x.key === q)!.label.toLowerCase();
    const parts: string[] = [];
    if (r.learned.length) parts.push(`Matched ${r.learned.map(name).join(', ')}. Check the live values against the Kestrel.`);
    if (r.failed.length) parts.push(`Couldn’t find ${r.failed.map(name).join(', ')} in its data. Check the value and units, and try again.`);
    setResult({ tone: r.failed.length ? 'warn' : 'good', text: parts.join(' ') });
    if (r.learned.length && !r.failed.length) { success(); toast('Matched to your Kestrel'); }
    setEntries({ temp: '', humidity: '', pressure: '', wind: '', da: '' });
  };

  const shareLog = () => {
    const lines = [
      `Kestrel Bluetooth data · ${new Date().toISOString()}`,
      `Device: ${k.device?.name ?? '?'} (${k.device?.id ?? '?'})`,
      ...k.chars.map(c => `${c.service} / ${c.uuid} [${c.props}] ${c.hex || '(no data yet)'}`),
      'Learned fields:',
      ...QUANTITIES.map(q => `  ${q.label}: ${k.map[q.key] ? `${shortUuid(k.map[q.key]!.char)} ${describeField(k.map[q.key]!)}` : '—'}`),
    ];
    Share.share({ message: lines.join('\n') }).catch(() => undefined);
  };

  const connected = k.status === 'connected';
  const fresh = isFresh(k);
  const learnedAny = QUANTITIES.some(q => k.map[q.key]);

  return (
    <>
      <Stack.Screen options={{ title: 'Kestrel' }} />
      <Page>
        {!available && <Note tone="warn">{BLE_NEEDS_BUILD}</Note>}

        <View style={[st.card, { marginTop: 4 }]}>
          <View style={[st.dot, { backgroundColor: connected ? C.green : k.status === 'connecting' ? C.orange : C.muted }]} />
          <View style={{ flex: 1 }}>
            <Text style={Type.headline}>{connected ? k.device?.name ?? 'Kestrel' : k.status === 'connecting' ? 'Connecting' : 'Not connected'}</Text>
            <Text style={Type.caption}>
              {connected ? (k.updated ? `Updated ${ago(k.updated)}` : 'Waiting for data…') : k.message ?? 'Turn on the Kestrel’s Bluetooth, then connect.'}
            </Text>
          </View>
          {k.status === 'connecting'
            ? <ActivityIndicator color={C.accent} />
            : (
              <TouchableOpacity style={[st.btn, connected && st.btnQuiet, !available && { opacity: 0.4 }]} disabled={!available} hitSlop={HIT} accessibilityRole="button"
                onPress={() => (connected ? disconnectKestrel() : connectKestrel())}>
                <Text style={[st.btnText, connected && { color: C.accent }]}>{connected ? 'Disconnect' : 'Connect'}</Text>
              </TouchableOpacity>
            )}
        </View>
        {k.status === 'error' && k.message ? <View style={{ marginTop: 10 }}><Note tone="warn">{k.message}</Note></View> : null}

        {!connected && available && (
          <Section title="Pick it from nearby devices" action={picking ? undefined : 'Scan'} onAction={pick}
            footer={picking ? 'Scanning for 15 seconds…' : 'If it isn’t found automatically, scan and tap your Kestrel. Devices already connected to this phone are listed first.'}>
            {nearby.length === 0
              ? <Item label={picking ? 'Looking…' : 'Tap Scan to list nearby Bluetooth devices'} />
              : nearby.map(d => (
                <Item key={d.id} label={d.name ?? 'Unnamed'}
                  sub={[looksLikeKestrel(d.name, d.services) && 'Looks like a Kestrel', d.connected && 'Connected to this phone'].filter(Boolean).join(' · ') || undefined}
                  value={d.rssi != null ? `${d.rssi} dBm` : ''} onPress={() => choose(d)} />
              ))}
          </Section>
        )}

        <Section title="Live readings" footer={learnedAny ? 'Values come from the fields matched below. If one disagrees with the Kestrel, match it again.' : 'Match the Kestrel below so the app knows where each value is in its data.'}>
          {QUANTITIES.map(q => {
            const v = k.values[q.key];
            return (
              <Item key={q.key} label={q.label}
                sub={k.map[q.key] ? undefined : 'Not matched yet'}
                value={v != null && fresh ? fmtKestrel(q.key, v) : '—'} />
            );
          })}
        </Section>

        <Section title="Match to your Kestrel" footer="Type what the Kestrel’s screen shows right now (any you have), then tap Match. Do it once; matching again later, at a different temperature or wind, makes it certain.">
          {QUANTITIES.map(q => (
            <InputItem key={q.key} label={q.label} value={entries[q.key]} unit={q.unit}
              onChange={v => setEntries(p => ({ ...p, [q.key]: v }))}
              keyboard={q.key === 'temp' ? 'numbers-and-punctuation' : 'decimal-pad'} />
          ))}
        </Section>
        {result && <View style={{ marginTop: 10 }}><Note tone={result.tone}>{result.text}</Note></View>}
        <Button label="Match" onPress={match} disabled={!connected || !k.updated} />
        {connected && !k.updated && <Text style={[Type.caption, { textAlign: 'center', marginTop: 8 }]}>Waiting for the Kestrel to send data. If nothing arrives, turn its Bluetooth off and on.</Text>}

        <Disclosure title="Bluetooth data" summary={k.chars.length ? `${k.chars.length} channels` : undefined}>
          {k.chars.length === 0
            ? <Item label="Connect to see the raw data" />
            : k.chars.map(c => (
              <Item key={c.uuid} label={shortUuid(c.uuid)} sub={c.hex || 'no data yet'} value={c.at ? ago(c.at) : c.props} />
            ))}
          <Item icon="share-outline" label="Share data" onPress={shareLog} />
        </Disclosure>

        <Section>
          <Item icon="bluetooth-outline" label="Other Bluetooth devices" sub="Rangefinders and other gear" onPress={() => router.push('/bluetooth' as any)} />
          {(learnedAny || k.device) ? <Item icon="trash-outline" tone="danger" label="Forget this Kestrel" chevron={false}
            onPress={() => Alert.alert('Forget this Kestrel?', 'The connection and matched fields are cleared.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Forget', style: 'destructive', onPress: () => { forgetKestrel(); setResult(null); } },
            ])} /> : null}
        </Section>
      </Page>
    </>
  );
}

const st = StyleSheet.create({
  card:      { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.card, borderRadius: R.lg, padding: 16 },
  dot:       { width: 10, height: 10, borderRadius: 5 },
  btn:       { backgroundColor: C.accent, borderRadius: 20, paddingHorizontal: 16, minHeight: 40, justifyContent: 'center' },
  btnQuiet:  { backgroundColor: C.surface },
  btnText:   { fontFamily: F.semibold, fontSize: 15, color: C.onAccent },
});
