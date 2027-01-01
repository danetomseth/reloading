import { useCallback, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, Alert, ActivityIndicator, Image, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter, Stack, useFocusEffect } from 'expo-router';
import { db, Rifle, Load, Session, uid } from '../../lib/supabase';
import { cachedGet, cachedList } from '../../lib/cache';
import { C, F, R, Type, commonStyles, statusColor } from '../../lib/theme';
import {
  Button, EmptyState, Fact, HeaderButton, headerBack, InputItem, Item, NotesInput, QuickActions, Section, Segment, StatStrip, Table,
} from '../../components/Form';
import { Page } from '../../components/Screen';
import { LoadRow } from '../../components/LoadRow';
import { toast } from '../../components/Toast';
import { BarList, ChartPoint, ColumnChart, LineChart } from '../../components/Chart';
import { assignCodes, belongsTo, cleanCode, parseLoadId } from '../../lib/loadIds';
import { isFactory, loadMoa, monthlyTotals, shortDate } from '../../lib/metrics';
import { num } from '../../lib/ballisticProfile';
import { chooseSource, pickPhoto } from '../../lib/photos';
import { clearRiflePhoto, dropRiflePhoto, setRiflePhoto, useRiflePhoto } from '../../lib/riflePhotos';

const MIGRATION_HINT = '\n\nRun supabase-migration-ids-ballistics.sql in the Supabase SQL editor, then try again.';

const empty = (): Partial<Rifle> => ({
  id: uid(), name: '', caliber: '', barrel_len: '', twist: '',
  scope_model: '', scope_height: '', scope_unit: 'moa', muzzle_device: '', notes: '',
  code: '', zero_range: '100',
});

export default function RifleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const isNew = id === 'new';
  const [rifle,    setRifle]    = useState<Rifle | null>(null);
  const [rifles,   setRifles]   = useState<Rifle[]>([]);
  const [loads,    setLoads]    = useState<Load[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [editing,  setEditing]  = useState(isNew);
  const [loading,  setLoading]  = useState(true);
  const [draft]                 = useState(empty);

  const refresh = useCallback(async () => {
    const [rs, ls, ss] = await Promise.all([
      cachedList<Rifle>('rifles', db.rifles.getAll()),
      cachedList<Load>('loads', db.loads.getAll()),
      cachedList<Session>('sessions', db.sessions.getAll()),
    ]);
    setRifles(rs);
    setLoads(ls);
    setSessions(ss);
    if (!isNew) setRifle(await cachedGet<Rifle>('rifles', db.rifles.get(id), id));
    setLoading(false);
  }, [id, isNew]);

  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));

  if (loading) return <View style={commonStyles.center}><ActivityIndicator color={C.accent} size="large" /></View>;

  if (editing) {
    return (
      <RifleEditor
        initial={isNew ? draft : (rifle ?? draft)} isNew={isNew} rifles={rifles}
        onSaved={rid => { if (isNew) router.replace(`/rifle/${rid}` as any); else { setEditing(false); refresh(); } }}
        onCancel={() => setEditing(false)}
        onDeleted={() => router.back()}
      />
    );
  }
  if (!rifle) return <EmptyState icon="alert-circle-outline" title="Rifle not found" />;
  return <RifleView rifle={rifle} rifles={rifles} loads={loads} sessions={sessions} onEdit={() => setEditing(true)} onChanged={refresh} />;
}

// Photo at the top of the rifle page: tap to change or remove it.
function RiflePhoto({ rifle, onChanged }: { rifle: Rifle; onChanged: () => void }) {
  const uri = useRiflePhoto(rifle.photo, 'full');
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    const err = await clearRiflePhoto(rifle);
    setBusy(false);
    if (err) Alert.alert('Photo not removed', err); else onChanged();
  };
  const change = async () => {
    const source = await chooseSource(rifle.photo ? { label: 'Remove photo', destructive: true, onPress: remove } : undefined);
    if (!source) return;
    const picked = await pickPhoto(source);
    if (!picked) return;
    setBusy(true);
    const err = await setRiflePhoto(rifle, picked);
    setBusy(false);
    if (err) Alert.alert('Photo not saved', err); else onChanged();
  };
  if (!rifle.photo && !busy) {
    return (
      <TouchableOpacity style={st.addPhoto} activeOpacity={0.7} onPress={change}>
        <Ionicons name="camera-outline" size={20} color={C.accent} />
        <Text style={st.addPhotoText}>Add a photo</Text>
      </TouchableOpacity>
    );
  }
  return (
    <TouchableOpacity activeOpacity={0.85} onPress={change} disabled={busy} style={st.hero}>
      {uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
      {(busy || !uri) && <View style={st.heroBusy}><ActivityIndicator color={C.accent} /></View>}
      <View style={st.heroBadge}><Ionicons name="camera" size={15} color="#fff" /></View>
    </TouchableOpacity>
  );
}

function RifleView({ rifle, rifles, loads, sessions, onEdit, onChanged }: {
  rifle: Rifle; rifles: Rifle[]; loads: Load[]; sessions: Session[]; onEdit: () => void; onChanged: () => void;
}) {
  const router = useRouter();
  const go = (path: string) => router.push(path as any);
  const code = assignCodes(rifles)[rifle.id] || cleanCode(rifle.code || '');

  const mine = useMemo(() => loads.filter(l => belongsTo(l, rifle))
    .sort((a, b) => (parseLoadId(b.load_id)?.seq ?? 0) - (parseLoadId(a.load_id)?.seq ?? 0)), [loads, rifle]);
  const handloads = mine.filter(l => !isFactory(l));
  const factoryAmmo = mine.filter(isFactory);
  const addFactory = () => go(`/load/new?rifle=${rifle.id}&kind=factory`);
  const bars = mine.map(l => ({ l, moa: loadMoa(l) }))
    .filter((x): x is { l: Load; moa: number } => x.moa != null)
    .sort((a, b) => a.moa - b.moa).slice(0, 8);
  const mySessions = sessions.filter(s => belongsTo(s, rifle)).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const dope = mySessions
    .filter(s => num(s.distance) != null && (s.clicks_up || s.clicks_right))
    .sort((a, b) => (num(a.distance) ?? 0) - (num(b.distance) ?? 0));
  const dopePts: ChartPoint[] = dope
    .map(s => ({ x: num(s.distance) ?? NaN, y: num(s.clicks_up) ?? NaN }))
    .filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));

  const rounds = mySessions.reduce((a, s) => a + (num(s.rounds_fired) ?? 0), 0);
  const byMonth = monthlyTotals(mySessions, s => s.date, s => num(s.rounds_fired) ?? 0);
  const sdBars = mine
    .map(l => ({ l, sd: num(l.sd) }))
    .filter((x): x is { l: Load; sd: number } => x.sd != null && x.sd > 0)
    .sort((a, b) => a.sd - b.sd).slice(0, 8);

  const twist = rifle.twist ? (rifle.twist.includes(':') ? rifle.twist : `1:${rifle.twist}`) : '';
  const facts: [string, string][] = ([
    ['Caliber', rifle.caliber],
    ['Load ID code', code],
    ['Barrel', rifle.barrel_len ? `${rifle.barrel_len} in` : ''],
    ['Twist', twist],
    ['Muzzle device', rifle.muzzle_device],
    ['Scope', [rifle.scope_model, rifle.scope_unit === 'mrad' ? 'MIL' : rifle.scope_unit ? 'MOA' : ''].filter(Boolean).join(' · ')],
    ['Sight height', rifle.scope_height ? `${rifle.scope_height} in` : ''],
    ['Zero', rifle.zero_range ? `${rifle.zero_range} yd` : ''],
  ] as [string, string | undefined][]).filter((f): f is [string, string] => !!f[1]);

  const withCommas = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

  return (
    <>
      <Stack.Screen options={{ title: rifle.name, headerLeft: headerBack, headerRight: () => <HeaderButton label="Edit" onPress={onEdit} /> }} />
      <Page>
        <RiflePhoto rifle={rifle} onChanged={onChanged} />
        <StatStrip items={[
          { label: mine.length === 1 ? 'Load' : 'Loads', value: String(mine.length) },
          { label: 'Rounds logged', value: rounds > 0 ? withCommas(rounds) : '—' },
          bars.length > 0
            ? { label: 'Best group', value: bars[0].moa.toFixed(2), sub: 'MOA' }
            : { label: 'Best group', value: '—' },
        ]} />

        <QuickActions actions={[
          { icon: 'clipboard', label: 'Log session', onPress: () => go(`/session/new?rifle=${rifle.id}`) },
          { icon: 'add-circle', label: 'New load', onPress: () => go(`/load/new?rifle=${rifle.id}`) },
          { icon: 'cube', label: 'Factory ammo', onPress: addFactory },
          { icon: 'speedometer', label: 'Range', onPress: () => router.navigate(`/range?rifle=${rifle.id}&t=${Date.now()}` as any) },
        ]} />

        <Section title={`Loads (${handloads.length})`} action="New load" onAction={() => go(`/load/new?rifle=${rifle.id}`)}>
          {handloads.length === 0
            ? <Item label="No loads yet" sub={`New loads are numbered ${code}-001, ${code}-002 and so on.`} onPress={() => go(`/load/new?rifle=${rifle.id}`)} />
            : handloads.map(l => <LoadRow key={l.id} load={l} onPress={() => go(`/load/${l.id}`)} />)}
        </Section>

        <Section title={`Factory ammo (${factoryAmmo.length})`} action="Add" onAction={addFactory}
          footer={factoryAmmo.length ? 'Factory ammo works like a load: log sessions, plot groups and use it in the solver.' : undefined}>
          {factoryAmmo.length === 0
            ? <Item icon="cube-outline" tint={C.blue} label="Add factory ammo" sub="Store-bought ammo for this rifle: maker, bullet, BC and box velocity." onPress={addFactory} />
            : factoryAmmo.map(l => <LoadRow key={l.id} load={l} onPress={() => go(`/load/${l.id}`)} />)}
        </Section>

        {dope.length > 0 && (
          <Section title="Dope" plain footer="From your range sessions, as logged (scope clicks).">
            {dopePts.length >= 2 && <LineChart series={[{ points: dopePts }]} height={170} />}
            <Table
              head={['Range', 'Up', 'Right', 'Temp', 'Date']}
              rows={dope.map(s => ({ cells: [`${s.distance} yd`, s.clicks_up || '—', s.clicks_right || '—', s.temp ? `${s.temp}°` : '—', shortDate(s.date)] }))}
              flex={[1.1, 0.8, 0.8, 0.8, 1]}
            />
          </Section>
        )}

        {mySessions.length > 0 && (
          <Section title="Recent range sessions" action="Log session" onAction={() => go(`/session/new?rifle=${rifle.id}`)}>
            {mySessions.slice(0, 5).map(s => (
              <Item key={s.id} label={shortDate(s.date) || 'Undated'}
                sub={[loads.find(l => l.id === s.load_id)?.load_id, s.location].filter(Boolean).join(' · ') || undefined}
                value={[s.distance ? `${s.distance} yd` : '', s.group_size ? `${s.group_size}"` : ''].filter(Boolean).join('  ')}
                onPress={() => go(`/session/${s.id}`)} />
            ))}
          </Section>
        )}

        {bars.length >= 2 && (
          <Section title="Group size by load" plain footer="In MOA, so groups shot at different distances compare. Tap a bar to open the load.">
            <BarList
              items={bars.map(({ l, moa }) => ({ key: l.id, label: l.load_id || l.bullet || 'Load', value: moa, color: statusColor(l.status), onPress: () => go(`/load/${l.id}`) }))}
              format={v => `${v.toFixed(2)} MOA`}
            />
          </Section>
        )}

        {sdBars.length >= 2 && (
          <Section title="Velocity SD by load" plain footer="Lower is better. Trust SDs from 20 or more shots; small strings swing a lot.">
            <BarList
              items={sdBars.map(({ l, sd }) => ({ key: l.id, label: l.load_id || l.bullet || 'Load', value: sd, color: statusColor(l.status), onPress: () => go(`/load/${l.id}`) }))}
              format={v => `${v.toFixed(1)} fps`}
            />
          </Section>
        )}

        {rounds > 0 && (
          <Section title="Rounds by month" plain footer="From rounds fired in your range sessions.">
            <ColumnChart items={byMonth} />
          </Section>
        )}

        {facts.length > 0 && (
          <Section title="Details" action="Edit" onAction={onEdit}>
            {facts.map(([k, v]) => <Fact key={k} label={k} value={v} />)}
          </Section>
        )}

        {rifle.notes ? (
          <Section title="Notes" plain><Text style={Type.body}>{rifle.notes}</Text></Section>
        ) : null}
      </Page>
    </>
  );
}

function RifleEditor({ initial, isNew, rifles, onSaved, onCancel, onDeleted }: {
  initial: Partial<Rifle>; isNew: boolean; rifles: Rifle[];
  onSaved: (id: string) => void; onCancel: () => void; onDeleted: () => void;
}) {
  const [form,   setForm]   = useState<Partial<Rifle>>(initial);
  const [saving, setSaving] = useState(false);
  const page = useRef<ScrollView>(null);
  const f = (k: keyof Rifle) => (v: string) => setForm(p => ({ ...p, [k]: v }));

  const suggested = useMemo(() => {
    const others = rifles.filter(r => r.id !== form.id);
    return assignCodes([...others, { ...(form as Rifle), code: '' }])[form.id!] || 'R';
  }, [rifles, form.id, form.name, form.caliber]);
  const code = cleanCode(form.code || '') || suggested;
  const codeChanged = !isNew && cleanCode(initial.code || '') !== '' && cleanCode(initial.code || '') !== code;

  const save = async () => {
    if (!form.name?.trim()) { toast('Give the rifle a name first', 'warn'); page.current?.scrollTo({ y: 0, animated: true }); return; }
    const clash = rifles.find(r => r.id !== form.id && cleanCode(r.code || '') === code);
    if (clash) { Alert.alert('Code already used', `${clash.name} already uses ${code}. Pick another so load IDs stay unique.`); return; }
    setSaving(true);
    const now = new Date().toISOString();
    const { error } = await db.rifles.upsert({ ...form, code, updated_at: now, created_at: form.created_at || now });
    if (!error && !isNew && initial.id && initial.name && initial.name !== form.name) {
      // keep loads and sessions attached after a rename
      await db.loads.updateWhere('rifle', initial.name, { rifle: form.name, rifle_id: initial.id });
      await db.loads.updateWhere('rifle_id', initial.id, { rifle: form.name });
      await db.sessions.updateWhere('rifle', initial.name, { rifle: form.name, rifle_id: initial.id });
      await db.sessions.updateWhere('rifle_id', initial.id, { rifle: form.name });
    }
    setSaving(false);
    if (error) { Alert.alert('Save failed', error.message + (/column/i.test(error.message) ? MIGRATION_HINT : '')); return; }
    toast(isNew ? 'Rifle added' : 'Changes saved');
    onSaved(form.id!);
  };

  const del = () => Alert.alert('Delete this rifle?', 'Its loads and sessions stay, but they lose their link to a rifle.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => {
      const { error } = await db.rifles.delete(form.id!);
      if (!error) { dropRiflePhoto(initial.photo); toast('Rifle deleted', 'info'); }
      onDeleted();
    } },
  ]);

  return (
    <>
      <Stack.Screen options={{
        title: isNew ? 'New rifle' : 'Edit rifle',
        headerLeft: isNew ? headerBack : () => <HeaderButton label="Cancel" onPress={onCancel} />,
        headerRight: () => <HeaderButton label="Save" disabled={saving} onPress={save} />,
      }} />
      <Page ref={page} footer={
        <Button label={isNew ? 'Add rifle' : 'Save changes'} onPress={save} loading={saving} style={{ marginTop: 0 }} />
      }>
        <Section title="Rifle" style={{ marginTop: 4 }}
          footer={`Loads for this rifle are numbered ${code}-001, ${code}-002 and so on.${codeChanged ? ' Existing loads keep their IDs until you renumber them from Loads.' : ''}`}>
          <InputItem label="Name" value={form.name || ''} onChange={f('name')} placeholder="Required" keyboard="default" autoCapitalize="words" autoFocus={isNew} />
          <InputItem label="Caliber" value={form.caliber || ''} onChange={f('caliber')} placeholder="6.5 Creedmoor" keyboard="default" autoCapitalize="words" />
          <InputItem label="Load ID code" value={form.code || ''} onChange={v => setForm(p => ({ ...p, code: cleanCode(v) }))} placeholder={suggested} keyboard="default" autoCapitalize="characters" />
        </Section>

        <Section title="Barrel" footer="Add LH to the twist for a left-hand barrel.">
          <InputItem label="Barrel length" value={form.barrel_len || ''} onChange={f('barrel_len')} unit="in" />
          <InputItem label="Twist" value={form.twist || ''} onChange={f('twist')} placeholder="1:8" keyboard="numbers-and-punctuation" />
          <InputItem label="Muzzle device" value={form.muzzle_device || ''} onChange={f('muzzle_device')} keyboard="default" autoCapitalize="words" />
        </Section>

        <Section title="Scope" footer="Sight height is the center of the bore to the center of the scope. The turret unit sets how dope is shown everywhere."
          header={
            <Segment
              options={[{ value: 'moa', label: 'MOA turrets' }, { value: 'mrad', label: 'MIL turrets' }]}
              value={form.scope_unit === 'mrad' ? 'mrad' : 'moa'}
              onChange={v => setForm(p => ({ ...p, scope_unit: v }))}
            />
          }>
          <InputItem label="Model" value={form.scope_model || ''} onChange={f('scope_model')} keyboard="default" autoCapitalize="words" />
          <InputItem label="Sight height" value={form.scope_height || ''} onChange={f('scope_height')} unit="in" />
          <InputItem label="Zero" value={form.zero_range || ''} onChange={f('zero_range')} unit="yd" keyboard="number-pad" />
        </Section>

        <Section title="Notes">
          <NotesInput value={form.notes || ''} onChange={f('notes')} placeholder="Barrel maker, round count at install, anything worth remembering" />
        </Section>

        {!isNew && <Button label="Delete rifle" kind="danger" onPress={del} style={{ marginTop: 28 }} />}
      </Page>
    </>
  );
}

const st = StyleSheet.create({
  hero:         { width: '100%', aspectRatio: 16 / 10, borderRadius: R.lg, overflow: 'hidden', backgroundColor: C.card, marginBottom: 12 },
  heroBusy:     { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: '#00000040' },
  heroBadge:    { position: 'absolute', right: 10, bottom: 10, width: 34, height: 34, borderRadius: 17, backgroundColor: '#00000080', alignItems: 'center', justifyContent: 'center' },
  addPhoto:     { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: R.lg, borderWidth: 1, borderColor: C.border, borderStyle: 'dashed', paddingHorizontal: 16, minHeight: 50, marginBottom: 12 },
  addPhotoText: { fontFamily: F.semibold, fontSize: 16, color: C.accent },
});
