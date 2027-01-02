// Measure a group from a photo of a 1" grid target. The grid gives the scale
// (and corrects for a phone held at an angle); holes are found automatically
// and can be corrected with a tap. Saved like a plotted group. With
// ?for=session the result goes back to a field log session instead, and the
// load (id may be 'none') only keeps a copy if the user wants.
import { useEffect, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, Alert, ActivityIndicator, TouchableOpacity, Image, Pressable,
  GestureResponderEvent, useWindowDimensions, ActionSheetIOS, Platform,
} from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { db, Load, Rifle, uid } from '../../lib/supabase';
import { cachedGet, cachedList } from '../../lib/cache';
import { C, F, R, Type, alpha, commonStyles } from '../../lib/theme';
import { Button, Chips, EmptyState, HeaderButton, InputItem, Item, Note, Section, StatStrip, ToggleItem } from '../../components/Form';
import { Line } from '../../components/Visuals';
import { Page } from '../../components/Screen';
import { toast } from '../../components/Toast';
import { todayYmd } from '../../lib/dates';
import { success, tick } from '../../lib/feedback';
import { rifleOf } from '../../lib/loadIds';
import { bulletDiameter, num, scopeUnit } from '../../lib/ballisticProfile';
import { fromMil } from '../../lib/ballistics/truing';
import { PlottedGroup, Shot, groupStats, inchesToMoa, sampleNote } from '../../lib/groups';
import { NEEDS_BUILD, PhotoSource, pickPhoto, photosAvailable } from '../../lib/photos';
import { Measured, PhotoSession, measureGroup, startPhoto } from '../../lib/vision/run';
import { failed, holesToInches, resultWarnings } from '../../lib/vision/target';
import { gridSegments, toInches, toPixels } from '../../lib/vision/grid';
import { Pt, snapToHole } from '../../lib/vision/holes';
import { sendGroupMeasured } from '../../lib/groupHandoff';
import { migrationHint } from '../../lib/migrationHint';

type Phase = 'setup' | 'working' | 'result' | 'error';

const ERRORS: Record<string, { title: string; body: string }> = {
  grid: {
    title: 'Couldn’t find the 1" grid',
    body: 'Hold the phone square to the target, let the grid fill most of the photo, and make sure the lines are sharp and evenly lit.',
  },
  holes: {
    title: 'No bullet holes found',
    body: 'The grid was found, but no holes stood out. Check the bullet diameter, and put something dark behind the target so the holes show dark against the paper.',
  },
};

export default function MeasureScreen() {
  const { id, for: forWhat, rifle: rifleId, distance: distParam } =
    useLocalSearchParams<{ id: string; for?: string; rifle?: string; distance?: string }>();
  const noLoad = id === 'none';
  const forSession = forWhat === 'session';
  const router = useRouter();
  const { width: winW } = useWindowDimensions();
  const [load,      setLoad]      = useState<Load | null>(null);
  const [rifles,    setRifles]    = useState<Rifle[]>([]);
  const [loading,   setLoading]   = useState(true);
  const [shots,     setShots]     = useState('5');
  const [distance,  setDistance]  = useState('100');
  const [dia,       setDia]       = useState('');
  const [phase,     setPhase]     = useState<Phase>('setup');
  const [step,      setStep]      = useState('');
  const [error,     setError]     = useState<{ title: string; body: string } | null>(null);
  const [session,   setSession]   = useState<PhotoSession | null>(null);
  const [measured,  setMeasured]  = useState<Measured | null>(null);
  const [holes,     setHoles]     = useState<Pt[]>([]);
  const [history,   setHistory]   = useState<Pt[][]>([]);
  const [aim,       setAim]       = useState<Pt | null>(null);
  const [aimMode,   setAimMode]   = useState(false);
  const [setResult, setSetResult] = useState(!forSession);
  const [keep,      setKeep]      = useState(true);
  const [saving,    setSaving]    = useState(false);

  useEffect(() => {
    (async () => {
      const [l, rs] = await Promise.all([
        noLoad ? Promise.resolve(null) : cachedGet<Load>('loads', db.loads.get(id), id),
        cachedList<Rifle>('rifles', db.rifles.getAll()),
      ]);
      setLoad(l);
      setRifles(rs);
      if (distParam) setDistance(distParam);
      else if (l?.distance) setDistance(l.distance);
      const rifle = l ? rifleOf(l, rs) : rs.find(r => r.id === rifleId);
      const d = bulletDiameter(l ?? {}, rifle);
      setDia(d ? String(d) : ''); // unknown: ask rather than guess
      setLoading(false);
    })();
  }, [id, noLoad, rifleId, distParam]);

  const grid = measured?.result.grid ?? null;
  const segments = useMemo(() => (measured ? gridSegments(measured.result.grid, measured.crop.width, measured.crop.height) : []), [measured]);

  if (loading) return <View style={commonStyles.center}><ActivityIndicator color={C.accent} size="large" /></View>;
  if (!load && !noLoad) return <EmptyState icon="alert-circle-outline" title="Load not found" />;

  const nShots = Math.max(1, Math.min(30, Math.round(num(shots) ?? 5)));
  const diaNum = num(dia);
  // .172 to .510 covers every rifle bullet; a wrong guess makes holes get missed
  const diaOk = diaNum != null && diaNum >= 0.17 && diaNum <= 0.51;
  const holeDia = diaOk ? diaNum : 0.264;
  const dist = num(distance) ?? 100;
  const unit = scopeUnit(load ? rifleOf(load, rifles) : rifles.find(r => r.id === rifleId));
  const saveToLoad = !!load && (!forSession || keep);
  const available = photosAvailable();

  const fail = (e: unknown) => {
    const key = failed(e) ? e.error : '';
    setError(ERRORS[key] ?? { title: 'Couldn’t read that photo', body: e instanceof Error ? e.message : 'Try another photo.' });
    setPhase('error');
  };

  const show = (m: Measured) => {
    setMeasured(m);
    setHoles(m.result.holes);
    setHistory([]);
    setAim(null);
    setAimMode(false);
    setPhase('result');
  };

  const run = async (source: PhotoSource) => {
    const uri = await pickPhoto(source);
    if (!uri) return;
    setPhase('working');
    try {
      const s = await startPhoto(uri, nShots, holeDia, setStep);
      if (failed(s)) { fail(s); return; }
      setSession(s);
      const m = await measureGroup(s, Math.max(0, s.overview.primary), setStep);
      if (failed(m)) { fail(m); return; }
      show(m);
    } catch (e) { fail(e); }
  };

  const pickGroup = async (gi: number, force = false) => {
    if (!session || (!force && gi === measured?.group)) return;
    setPhase('working');
    try {
      const m = await measureGroup(session, gi, setStep);
      if (failed(m)) { fail(m); return; }
      show(m);
    } catch (e) { fail(e); }
  };

  // ── editing ────────────────────────────────────────────────────────────────
  const commit = (next: Pt[]) => { tick(); setHistory(h => [...h, holes]); setHoles(next); };
  const undo = () => {
    if (!history.length) return;
    setHoles(history[history.length - 1]);
    setHistory(history.slice(0, -1));
  };

  const holeMenu = (i: number) => {
    const remove = () => commit(holes.filter((_, j) => j !== i));
    const twice = () => commit([...holes, { x: holes[i].x + 0.01, y: holes[i].y + 0.01 }]);
    const labels = ['Remove this hole', 'Two shots went through it', 'Cancel'];
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions({ options: labels, cancelButtonIndex: 2, destructiveButtonIndex: 0 },
        k => { if (k === 0) remove(); else if (k === 1) twice(); });
    } else {
      Alert.alert(`Hole ${i + 1}`, undefined, [
        { text: labels[0], style: 'destructive', onPress: remove },
        { text: labels[1], onPress: twice },
        { text: 'Cancel', style: 'cancel' },
      ]);
    }
  };

  // ── result geometry ────────────────────────────────────────────────────────
  const dispW = winW - 32;
  const k = measured ? dispW / measured.crop.width : 1;
  const dispH = measured ? measured.crop.height * k : 0;

  const onTap = (e: GestureResponderEvent) => {
    if (!measured || !grid) return;
    const x = e.nativeEvent.locationX / k, y = e.nativeEvent.locationY / k;
    if (aimMode) {
      // aim points sit on grid crossings: snap when the tap is close to one
      const q = toInches(grid, x, y), qx = Math.round(q.x), qy = Math.round(q.y);
      setAim(Math.hypot(q.x - qx, q.y - qy) < 0.2 ? toPixels(grid, qx, qy) : { x, y });
      setAimMode(false);
      return;
    }
    const r = measured.result.rPx;
    let hit = -1, hd = Infinity;
    holes.forEach((h, i) => { const d = Math.hypot(h.x - x, h.y - y); if (d < hd) { hd = d; hit = i; } });
    if (hit >= 0 && hd <= Math.max(r * 1.15, 14 / k)) { holeMenu(hit); return; }
    commit([...holes, snapToHole(measured.result.rel, x, y, r)]);
  };

  // shots in inches (+ right, + up): from the aim point when marked, else
  // from the group's own center
  const inch = grid ? holesToInches(grid, holes) : [];
  const ref = grid && aim ? toInches(grid, aim.x, aim.y) : null;
  const mean = inch.length ? { x: inch.reduce((a, p) => a + p.x, 0) / inch.length, y: inch.reduce((a, p) => a + p.y, 0) / inch.length } : { x: 0, y: 0 };
  const origin = ref ?? mean;
  const shotsIn: Shot[] = inch.map(p => ({ x: Math.round((p.x - origin.x) * 1000) / 1000, y: Math.round((p.y - origin.y) * 1000) / 1000 }));
  const stats = groupStats(shotsIn);
  const moa = (inches: number) => inchesToMoa(inches, dist);
  const corr = (inches: number) => fromMil(-inches / (dist * 0.036), unit);
  const u = unit === 'mil' ? 'mil' : 'MOA';
  const dialText = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(unit === 'mil' ? 1 : 2)} ${u} ${v >= 0 ? pos : neg}`;
  const warnings = measured ? resultWarnings({ ...measured.result, holes }, nShots, holeDia) : [];
  const note = sampleNote(holes.length);

  const save = async () => {
    if (!stats || stats.n < 2) return;
    if (forSession) sendGroupMeasured({ es: stats.es, mr: stats.mr, distanceYd: dist, n: stats.n });
    if (!load || !saveToLoad) { success(); toast('Group size added to your session'); router.back(); return; }
    setSaving(true);
    let raw: Record<string, unknown> = {};
    try { raw = load.ballistics ? JSON.parse(load.ballistics) : {}; } catch { raw = {}; }
    const group: PlottedGroup = {
      id: uid(), date: todayYmd(), distanceYd: dist, shots: shotsIn,
      note: aim ? 'Measured from photo' : 'Measured from photo (no aim point)',
    };
    const groups = Array.isArray(raw.groups) ? (raw.groups as PlottedGroup[]) : [];
    const patch: Partial<Load> = { ballistics: JSON.stringify({ ...raw, groups: [...groups, group] }) };
    if (setResult) { patch.group_size = stats.es.toFixed(2); patch.distance = String(dist); }
    const { error: err } = await db.loads.update(load.id, patch);
    setSaving(false);
    if (err) {
      Alert.alert('Save failed', err.message + migrationHint(err.message));
      return;
    }
    success();
    toast(forSession ? 'Group size added to your session' : `Group saved to ${load.load_id || 'the load'}`);
    router.back();
  };

  const restart = () => { setPhase('setup'); setSession(null); setMeasured(null); setHoles([]); setAim(null); };

  // ── screens ────────────────────────────────────────────────────────────────
  const header = (
    <Stack.Screen options={{
      title: 'Measure from photo',
      headerRight: phase === 'result'
        ? () => <HeaderButton label="Save" disabled={saving || !stats || stats.n < 2} onPress={save} />
        : undefined,
    }} />
  );

  if (phase === 'working') {
    return (
      <>
        {header}
        <View style={commonStyles.center}>
          <ActivityIndicator color={C.accent} size="large" />
          <Text style={[Type.headline, { marginTop: 18 }]}>{step || 'Working'}</Text>
          <Text style={[Type.caption, { marginTop: 6 }]}>This takes a few seconds.</Text>
        </View>
      </>
    );
  }

  if (phase === 'error' && error) {
    return (
      <>
        {header}
        <Page>
          <EmptyState icon="scan-outline" title={error.title} body={error.body} action="Try another photo" onAction={restart} />
          {session && session.overview.groups.length > 1 && (
            <Section title="Or measure another group on this photo" plain>
              <Chips items={session.overview.groups.map((_, i) => ({ key: String(i), label: `Group ${i + 1}` }))}
                selected={measured ? String(measured.group) : null} onSelect={key => pickGroup(Number(key), true)} />
            </Section>
          )}
        </Page>
      </>
    );
  }

  if (phase === 'result' && measured && grid) {
    const r = measured.result;
    const rr = r.rPx * k;
    const groups = session?.overview.groups ?? [];
    const cpx = holes.length ? { x: holes.reduce((a, h) => a + h.x, 0) / holes.length, y: holes.reduce((a, h) => a + h.y, 0) / holes.length } : null;
    return (
      <>
        {header}
        <Page footer={<Button label={forSession ? 'Use for this session' : 'Save group'} onPress={save} loading={saving} disabled={!stats || stats.n < 2} style={{ marginTop: 0 }} />}>
          {groups.length > 1 && (
            <>
              <Text style={[Type.caption, { marginBottom: 8 }]}>{`${groups.length} groups on this target, numbered left to right, top to bottom.`}</Text>
              <Chips
                items={groups.map((g, i) => ({ key: String(i), label: `Group ${i + 1}` }))}
                selected={String(measured.group)} onSelect={key => pickGroup(Number(key))}
              />
            </>
          )}

          <Pressable onPress={onTap} style={[st.photo, { width: dispW, height: dispH }]}>
            <Image source={{ uri: measured.crop.uri }} style={{ width: dispW, height: dispH }} />
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              {segments.map((g, i) => (
                <Line key={`g${i}`} x1={g.x1 * k} y1={g.y1 * k} x2={g.x2 * k} y2={g.y2 * k} color={alpha(C.teal, 0.45)} th={1} />
              ))}
              {stats && stats.n >= 2 && cpx && (
                <View style={[st.mrRing, {
                  left: cpx.x * k - stats.mr * r.pxPerIn * k, top: cpx.y * k - stats.mr * r.pxPerIn * k,
                  width: 2 * stats.mr * r.pxPerIn * k, height: 2 * stats.mr * r.pxPerIn * k, borderRadius: stats.mr * r.pxPerIn * k,
                }]} />
              )}
              {stats?.esPair && holes[stats.esPair[0]] && holes[stats.esPair[1]] && (
                <Line x1={holes[stats.esPair[0]].x * k} y1={holes[stats.esPair[0]].y * k}
                  x2={holes[stats.esPair[1]].x * k} y2={holes[stats.esPair[1]].y * k} color={C.red} th={2} />
              )}
              {holes.map((h, i) => (
                <View key={`h${i}`}>
                  <View style={[st.ring, { left: h.x * k - rr, top: h.y * k - rr, width: 2 * rr, height: 2 * rr, borderRadius: rr }]} />
                  <View style={[st.tag, { left: h.x * k + rr * 0.6, top: h.y * k - rr * 0.6 - 16 }]}>
                    <Text style={st.tagText}>{i + 1}</Text>
                  </View>
                </View>
              ))}
              {cpx && holes.length >= 2 && (
                <>
                  <View style={[st.center, { left: cpx.x * k - 8, top: cpx.y * k - 1, width: 16, height: 2 }]} />
                  <View style={[st.center, { left: cpx.x * k - 1, top: cpx.y * k - 8, width: 2, height: 16 }]} />
                </>
              )}
              {aim && (
                <>
                  <View style={[st.aim, { left: aim.x * k - 14, top: aim.y * k - 1.5, width: 28, height: 3 }]} />
                  <View style={[st.aim, { left: aim.x * k - 1.5, top: aim.y * k - 14, width: 3, height: 28 }]} />
                </>
              )}
            </View>
            {aimMode && (
              <View pointerEvents="none" style={st.banner}><Text style={st.bannerText}>Tap your aim point</Text></View>
            )}
          </Pressable>
          <Text style={[Type.caption, { marginTop: 6 }]}>
            {`Grid ${r.grid.xLines.length}×${r.grid.yLines.length} lines, fit within ${Math.max(0.1, r.grid.rms).toFixed(1)} px${r.grid.perspective ? ', perspective corrected' : ''}.`}
          </Text>

          <View style={st.tools}>
            <Tool icon="arrow-undo-outline" label="Undo" disabled={!history.length} onPress={undo} />
            <Tool icon="locate-outline" label={aim ? 'Move aim' : 'Aim point'} active={aimMode} onPress={() => setAimMode(m => !m)} />
            {aim ? <Tool icon="close-circle-outline" label="Clear aim" onPress={() => setAim(null)} /> : null}
            <Text style={[st.count, holes.length !== nShots && { color: C.orange }]}>{`${holes.length} of ${nShots}`}</Text>
          </View>
          <Text style={[Type.caption, { marginBottom: 10 }]}>Tap a missed hole to add it. Tap a marked hole to remove it, or to count two shots through it.</Text>

          {warnings.map(w => <Note key={w} tone="warn">{w}</Note>)}

          {stats && stats.n >= 2 && (
            <>
              <StatStrip items={[
                { label: 'Group (ES)', value: moa(stats.es).toFixed(2), sub: `MOA · ${stats.es.toFixed(3)}"` },
                { label: 'Mean radius', value: moa(stats.mr).toFixed(2), sub: `MOA · ${stats.mr.toFixed(3)}"` },
                { label: 'ES ÷ MR', value: (stats.es / Math.max(stats.mr, 1e-6)).toFixed(1), sub: 'about 2.7 is typical' },
              ]} />
              <Section title="Shape and center" footer={aim ? undefined : 'Mark your aim point to see where the group landed and the correction to center it.'}>
                <Item label="Vertical spread (SD)" value={`${stats.sdy.toFixed(3)}" · ${moa(stats.sdy).toFixed(2)} MOA`} />
                <Item label="Horizontal spread (SD)" value={`${stats.sdx.toFixed(3)}" · ${moa(stats.sdx).toFixed(2)} MOA`} />
                {aim ? <Item label="Center vs aim" value={`${Math.abs(stats.cy).toFixed(2)}" ${stats.cy >= 0 ? 'high' : 'low'}, ${Math.abs(stats.cx).toFixed(2)}" ${stats.cx >= 0 ? 'right' : 'left'}`} /> : null}
                {aim ? <Item label="To center it, dial" value={`${dialText(corr(stats.cy), 'up', 'down')}, ${dialText(corr(stats.cx), 'right', 'left')}`} /> : null}
              </Section>
            </>
          )}

          <View style={{ marginTop: 14 }}><Note tone={note.tone}>{note.text}</Note></View>

          <Section title="Group">
            <InputItem label="Distance" value={distance} onChange={setDistance} unit="yd" keyboard="number-pad" />
            {load && forSession ? <ToggleItem label="Also save to this load's groups" value={keep} onChange={setKeep} /> : null}
            {saveToLoad ? <ToggleItem label="Use as this load's group result" value={setResult} onChange={setSetResult} /> : null}
          </Section>

          <Button kind="secondary" icon="camera-outline" label="Measure another photo" onPress={restart} />
        </Page>
      </>
    );
  }

  // setup
  return (
    <>
      {header}
      <Page>
        <View style={st.hero}>
          <View style={st.heroIcon}><Ionicons name="scan-outline" size={26} color={C.accent} /></View>
          <Text style={[Type.headline, { marginTop: 12 }]}>{`${load?.load_id || (forSession ? 'Session' : 'Load')}: measure a group`}</Text>
          <Text style={[Type.sub, { marginTop: 6, textAlign: 'center' }]}>
            Photograph the target and every hole is found and measured against the 1" grid. Tilted photos are corrected.
          </Text>
        </View>

        {!available && <Note tone="warn">{NEEDS_BUILD}</Note>}

        <Section title="Group" footer={diaOk ? 'The bullet diameter sets the hole size to look for.' : 'Enter the bullet diameter in inches, such as 0.284 for 7mm. It sets the hole size to look for.'}>
          <InputItem label="Shots fired" value={shots} onChange={setShots} keyboard="number-pad" />
          <InputItem label="Distance" value={distance} onChange={setDistance} unit="yd" keyboard="number-pad" />
          <InputItem label="Bullet diameter" value={dia} onChange={setDia} unit="in" placeholder="0.284" />
        </Section>

        <Button icon="camera" label="Take a photo" onPress={() => run('camera')} disabled={!available || !diaOk} />
        <Button kind="secondary" icon="images-outline" label="Choose from your photos" onPress={() => run('library')} disabled={!available || !diaOk} />

        <Section title="For the best result" plain>
          <Tip icon="phone-portrait-outline" text="Hold the phone square to the target, with the grid filling most of the frame." />
          <Tip icon="contrast-outline" text="A dark backer behind the paper makes holes stand out." />
          <Tip icon="sunny-outline" text="Even light, no shadow across the paper, lines in focus." />
          <Tip icon="apps-outline" text="Several groups on one target are fine; you’ll pick which to measure." />
        </Section>
      </Page>
    </>
  );
}

function Tool({ icon, label, onPress, disabled, active }: {
  icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void; disabled?: boolean; active?: boolean;
}) {
  const color = disabled ? C.muted : active ? C.onAccent : C.accent;
  return (
    <TouchableOpacity style={[st.tool, active && st.toolOn, disabled && { opacity: 0.5 }]} disabled={disabled} onPress={() => { tick(); onPress(); }}
      hitSlop={{ top: 4, bottom: 4 }} accessibilityRole="button" accessibilityState={{ selected: !!active, disabled: !!disabled }}>
      <Ionicons name={icon} size={18} color={color} />
      <Text style={[st.toolText, { color }]}>{label}</Text>
    </TouchableOpacity>
  );
}

function Tip({ icon, text }: { icon: React.ComponentProps<typeof Ionicons>['name']; text: string }) {
  return (
    <View style={st.tip}>
      <Ionicons name={icon} size={18} color={C.textSoft} style={{ marginTop: 1 }} />
      <Text style={[Type.sub, { flex: 1 }]}>{text}</Text>
    </View>
  );
}

const st = StyleSheet.create({
  hero:       { alignItems: 'center', backgroundColor: C.card, borderRadius: R.lg, padding: 20, marginTop: 4, marginBottom: 6 },
  heroIcon:   { width: 52, height: 52, borderRadius: 26, backgroundColor: alpha(C.accent, 0.14), alignItems: 'center', justifyContent: 'center' },
  photo:      { borderRadius: R.md, overflow: 'hidden', backgroundColor: '#111', marginTop: 4 },
  ring:       { position: 'absolute', borderWidth: 2, borderColor: C.accent },
  tag:        { position: 'absolute', minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  tagText:    { fontFamily: F.numBold, fontSize: 11, color: C.onAccent },
  mrRing:     { position: 'absolute', borderWidth: 1.5, borderColor: C.accent, borderStyle: 'dashed' },
  center:     { position: 'absolute', backgroundColor: C.accent },
  aim:        { position: 'absolute', backgroundColor: '#FF9F0A' },
  banner:     { position: 'absolute', top: 10, alignSelf: 'center', backgroundColor: '#000000b0', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 6 },
  bannerText: { fontFamily: F.semibold, color: '#fff', fontSize: 14 },
  tools:      { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, marginBottom: 6 },
  tool:       { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 13, minHeight: 40, borderRadius: 20, backgroundColor: C.surface },
  toolOn:     { backgroundColor: C.accent },
  toolText:   { fontFamily: F.semibold, fontSize: 15 },
  count:      { fontFamily: F.numMedium, marginLeft: 'auto', color: C.textSoft, fontSize: 15, fontVariant: ['tabular-nums'] },
  tip:        { flexDirection: 'row', gap: 10, paddingVertical: 5 },
});
