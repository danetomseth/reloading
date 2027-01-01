// Group analyzer: tap where each shot hit. Mean radius uses every shot, so it
// compares loads with fewer shots than extreme spread; both are shown. Tap a
// hole to leave it out of the stats (a called flier); it stays on the target.
// With ?group=<id> it reopens a saved group for editing. With ?for=session it
// was opened from a field log session: the result goes back to that session,
// and the load (id may be 'none') only keeps a copy if the user wants.
import { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Alert, ActivityIndicator, TouchableOpacity } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { db, Load, Rifle, uid } from '../../lib/supabase';
import { cachedGet, cachedList } from '../../lib/cache';
import { C, Type, commonStyles, F, R } from '../../lib/theme';
import { Button, Chips, EmptyState, HeaderButton, InputItem, Item, Note, Section, StatStrip, ToggleItem } from '../../components/Form';
import { TargetPlot } from '../../components/Visuals';
import { Page } from '../../components/Screen';
import { toast } from '../../components/Toast';
import { todayYmd } from '../../lib/dates';
import { success, tick } from '../../lib/feedback';
import { rifleOf } from '../../lib/loadIds';
import { num, scopeUnit } from '../../lib/ballisticProfile';
import { fromMil } from '../../lib/ballistics/truing';
import { PlottedGroup, Shot, groupStats, inchesToMoa, sampleNote } from '../../lib/groups';
import { sendGroupMeasured } from '../../lib/groupHandoff';

const SCALES = [{ key: '1', label: '2" view' }, { key: '2', label: '4" view' }, { key: '4', label: '8" view' }, { key: '8', label: '16" view' }];

export default function TargetScreen() {
  const { id, group: groupId, for: forWhat, rifle: rifleId, distance: distParam } =
    useLocalSearchParams<{ id: string; group?: string; for?: string; rifle?: string; distance?: string }>();
  const noLoad = id === 'none';
  const forSession = forWhat === 'session';
  const router = useRouter();
  const [load,      setLoad]      = useState<Load | null>(null);
  const [rifles,    setRifles]    = useState<Rifle[]>([]);
  const [loading,   setLoading]   = useState(true);
  const [shots,     setShots]     = useState<Shot[]>([]);
  const [half,      setHalf]      = useState('2');
  const [distance,  setDistance]  = useState('100');
  const [setResult, setSetResult] = useState(!groupId && !forSession);
  const [keep,      setKeep]      = useState(true);
  const [editing,   setEditing]   = useState<PlottedGroup | null>(null);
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
      if (l && groupId) {
        let raw: Record<string, unknown> = {};
        try { raw = l.ballistics ? JSON.parse(l.ballistics) : {}; } catch { raw = {}; }
        const g = (Array.isArray(raw.groups) ? (raw.groups as PlottedGroup[]) : []).find(x => x.id === groupId);
        if (g) {
          setEditing(g);
          setShots(g.shots);
          setDistance(String(g.distanceYd));
          const reach = Math.max(...g.shots.map(s => Math.max(Math.abs(s.x), Math.abs(s.y))), 0);
          setHalf((SCALES.find(c => Number(c.key) > reach) ?? SCALES[SCALES.length - 1]).key);
        }
      }
      setLoading(false);
    })();
  }, [id, groupId, noLoad, distParam]);

  if (loading) return <View style={commonStyles.center}><ActivityIndicator color={C.accent} size="large" /></View>;
  if (!load && !noLoad) return <EmptyState icon="alert-circle-outline" title="Load not found" />;

  const unit = scopeUnit(load ? rifleOf(load, rifles) : rifles.find(r => r.id === rifleId));
  const saveToLoad = !!load && (!forSession || keep);
  const stats = groupStats(shots);
  const dist = num(distance) ?? 100;
  const moa = (inches: number) => inchesToMoa(inches, dist);
  const outCount = shots.filter(s => s.out).length;
  const note = sampleNote(stats?.n ?? 0);
  const toggle = (i: number) => { tick(); setShots(p => p.map((s, j) => (j === i ? { ...s, out: !s.out } : s))); };
  const corr = (inches: number) => fromMil(-inches / (dist * 0.036), unit); // inches at range → dial

  const save = async () => {
    if (!stats || stats.n < 2) return;
    if (forSession) sendGroupMeasured({ es: stats.es, mr: stats.mr, distanceYd: dist, n: stats.n });
    if (!load || !saveToLoad) { success(); toast('Group size added to your session'); router.back(); return; }
    setSaving(true);
    let raw: Record<string, unknown> = {};
    try { raw = load.ballistics ? JSON.parse(load.ballistics) : {}; } catch { raw = {}; }
    const groups = Array.isArray(raw.groups) ? (raw.groups as PlottedGroup[]) : [];
    const group: PlottedGroup = editing
      ? { ...editing, distanceYd: dist, shots }
      : { id: uid(), date: todayYmd(), distanceYd: dist, shots };
    const next = editing && groups.some(g => g.id === editing.id)
      ? groups.map(g => (g.id === editing.id ? group : g))
      : [...groups, group];
    const patch: Partial<Load> = { ballistics: JSON.stringify({ ...raw, groups: next }) };
    if (setResult) { patch.group_size = stats.es.toFixed(2); patch.distance = String(dist); }
    const { error } = await db.loads.update(load.id, patch);
    setSaving(false);
    if (error) {
      Alert.alert('Save failed', error.message + (/column/i.test(error.message) ? '\n\nRun supabase-migration-ids-ballistics.sql first.' : ''));
      return;
    }
    success();
    toast(forSession ? 'Group size added to your session' : editing ? 'Group updated' : `Group saved to ${load.load_id || 'the load'}`);
    router.back();
  };

  const u = unit === 'mil' ? 'mil' : 'MOA';
  const dialText = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(unit === 'mil' ? 1 : 2)} ${u} ${v >= 0 ? pos : neg}`;

  return (
    <>
      <Stack.Screen options={{ title: editing ? 'Edit group' : 'Plot a group', headerRight: () => <HeaderButton label="Save" disabled={saving || !stats || stats.n < 2} onPress={save} /> }} />
      <Page footer={<Button label={editing ? 'Save changes' : forSession ? 'Use for this session' : 'Save group'} onPress={save} loading={saving} disabled={!stats || stats.n < 2} style={{ marginTop: 0 }} />}>
        <TouchableOpacity style={st.photoRow} accessibilityRole="button" activeOpacity={0.7} onPress={() => router.replace(`/measure/${id}${forSession ? `?for=session&distance=${encodeURIComponent(distance)}${rifleId ? `&rifle=${encodeURIComponent(rifleId)}` : ''}` : ''}` as any)}>
          <Ionicons name="scan-outline" size={20} color={C.accent} />
          <View style={{ flex: 1 }}>
            <Text style={st.photoTitle}>Measure from a photo instead</Text>
            <Text style={Type.caption}>Finds every hole on a 1" grid target automatically.</Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={C.muted} />
        </TouchableOpacity>
        <Text style={[Type.sub, { marginBottom: 12 }]}>
          {`${load?.load_id || (forSession ? 'Session' : 'Load')}: tap each bullet hole where it hit. The orange cross is your aim point. Tap a plotted shot to leave it out of the stats, and again to count it.`}
        </Text>
        <Chips items={SCALES} selected={half} onSelect={setHalf} />
        <TargetPlot shots={shots} halfIn={Number(half)} onAdd={s => { tick(); setShots(p => [...p, s]); }} onToggle={toggle} />
        <View style={st.actions}>
          <TouchableOpacity style={st.action} disabled={!shots.length} onPress={() => { tick(); setShots(p => p.slice(0, -1)); }} accessibilityRole="button">
            <Ionicons name="arrow-undo-outline" size={18} color={shots.length ? C.accent : C.muted} />
            <Text style={[st.actionText, !shots.length && { color: C.muted }]}>Undo</Text>
          </TouchableOpacity>
          <TouchableOpacity style={st.action} disabled={!shots.length} accessibilityRole="button"
            onPress={() => (shots.length > 2
              ? Alert.alert('Clear every shot?', undefined, [{ text: 'Cancel', style: 'cancel' }, { text: 'Clear', style: 'destructive', onPress: () => setShots([]) }])
              : setShots([]))}>
            <Ionicons name="trash-outline" size={18} color={shots.length ? C.red : C.muted} />
            <Text style={[st.actionText, { color: shots.length ? C.red : C.muted }]}>Clear</Text>
          </TouchableOpacity>
          <Text style={st.count}>{`${shots.length} shot${shots.length === 1 ? '' : 's'}${outCount ? ` · ${outCount} left out` : ''}`}</Text>
        </View>

        {stats && stats.n >= 2 && (
          <>
            <StatStrip items={[
              { label: 'Mean radius', value: moa(stats.mr).toFixed(2), sub: `MOA · ${stats.mr.toFixed(2)}"` },
              { label: 'Group (ES)', value: moa(stats.es).toFixed(2), sub: `MOA · ${stats.es.toFixed(2)}"` },
              { label: 'ES ÷ MR', value: (stats.es / Math.max(stats.mr, 1e-6)).toFixed(1), sub: 'about 2.7 is typical' },
            ]} />
            <Section title="Shape and center" footer="Dashed circle is the mean radius around the group center (blue cross). Red line joins the two widest shots.">
              {outCount > 0 && <Item label="Counted shots" value={`${stats.n} of ${shots.length}`} />}
              <Item label="Vertical spread (SD)" value={`${stats.sdy.toFixed(2)}" · ${moa(stats.sdy).toFixed(2)} MOA`} />
              <Item label="Horizontal spread (SD)" value={`${stats.sdx.toFixed(2)}" · ${moa(stats.sdx).toFixed(2)} MOA`} />
              <Item label="Center vs aim" value={`${Math.abs(stats.cy).toFixed(2)}" ${stats.cy >= 0 ? 'high' : 'low'}, ${Math.abs(stats.cx).toFixed(2)}" ${stats.cx >= 0 ? 'right' : 'left'}`} />
              <Item label="To center it, dial" value={`${dialText(corr(stats.cy), 'up', 'down')}, ${dialText(corr(stats.cx), 'right', 'left')}`} />
            </Section>
          </>
        )}

        {shots.length >= 2 && <View style={{ marginTop: 14 }}><Note tone={note.tone}>{note.text}</Note></View>}

        <Section title="Group">
          <InputItem label="Distance" value={distance} onChange={setDistance} unit="yd" keyboard="number-pad" />
          {load && forSession ? <ToggleItem label="Also save to this load's groups" value={keep} onChange={setKeep} /> : null}
          {saveToLoad ? <ToggleItem label="Use as this load's group result" value={setResult} onChange={setSetResult} /> : null}
        </Section>

      </Page>
    </>
  );
}

const st = StyleSheet.create({
  actions:    { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, marginBottom: 6 },
  action:     { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 13, minHeight: 40, borderRadius: 20, backgroundColor: C.surface },
  actionText: { color: C.accent, fontSize: 15, fontFamily: F.semibold },
  count:      { fontFamily: F.regular, marginLeft: 'auto', color: C.textSoft, fontSize: 14, fontVariant: ['tabular-nums'] },
  photoRow:   { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.card, borderRadius: R.lg, paddingHorizontal: 16, paddingVertical: 12, marginTop: 4, marginBottom: 14, minHeight: 60 },
  photoTitle: { fontFamily: F.semibold, fontSize: 16, color: C.text },
});
