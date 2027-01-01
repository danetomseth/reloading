import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, TextInput, TouchableOpacity, StyleSheet, Alert, ActivityIndicator } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { db, Session, Rifle, Load, uid } from '../../lib/supabase';
import { cachedList, cachedGet, readCache } from '../../lib/cache';
import { C, Type, commonStyles, F, HIT, R, statusColor } from '../../lib/theme';
import { LAST_RIFLE_KEY, belongsTo, rifleOf } from '../../lib/loadIds';
import { atmoFromText, buildInput, num, readProfile, scopeUnit } from '../../lib/ballisticProfile';
import { densityAltitude } from '../../lib/ballistics/atmosphere';
import { solve } from '../../lib/ballistics/solver';
import { fromMil } from '../../lib/ballistics/truing';
import { Button, Chips, Disclosure, HeaderButton, InputItem, Item, Note, NotesInput, Row, Section, useDebounced } from '../../components/Form';
import { DateItem, PickerItem, Sheet, ValueItem } from '../../components/Sheet';
import { Page } from '../../components/Screen';
import { toast } from '../../components/Toast';
import { loadTitle } from '../../components/RifleLoadSheet';
import { WindDial } from '../../components/Visuals';
import { LineChart } from '../../components/Chart';
import { KestrelFill, kestrelText } from '../../components/Kestrel';
import { RANK, headline, recipe, shortDate } from '../../lib/metrics';
import { todayYmd } from '../../lib/dates';
import { onGroupMeasured } from '../../lib/groupHandoff';

type RangeRow = { id: string; range: string; calc_drop: string; obs_drop: string; wind: string; windage_hold: string };
type Prefill = {
  rifle?: string; load?: string; distance?: string; temp?: string; pressure?: string; humidity?: string;
  altitude?: string; wind?: string; windDir?: string; up?: string;
};
type Start = { form: Partial<Session>; ranges: RangeRow[]; hint: string };

const MIGRATION_HINT = '\n\nRun supabase-migration-ids-ballistics.sql in the Supabase SQL editor, then try again.';
const withCommas = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const DISTANCES = ['100', '200', '300', '400', '500', '600', '800', '1000'];

// A new session that is not saved yet is kept on the phone, so switching to
// the camera or the chronograph app at the range never loses what was typed.
const DRAFT_KEY = 'lrs.draft.session';
const DRAFT_MAX_AGE = 12 * 60 * 60 * 1000;
type Draft = { at: number; data: { form: Partial<Session>; ranges: RangeRow[] } };
async function readDraft(): Promise<Draft | null> {
  try {
    const v = await AsyncStorage.getItem(DRAFT_KEY);
    const d = v ? (JSON.parse(v) as Draft) : null;
    return d?.data?.form && Date.now() - d.at < DRAFT_MAX_AGE ? d : null;
  } catch { return null; }
}
const clearDraft = () => { AsyncStorage.removeItem(DRAFT_KEY).catch(() => {}); };

const emptySession = (): Partial<Session> => ({
  id: uid(), date: todayYmd(), rifle: '', rifle_id: '', load_id: '',
  location: '', distance: '', temp: '', humidity: '', pressure: '', density_alt: '',
  wind_speed: '', wind_dir: '', altitude: '', scope_adj: '', clicks_up: '',
  clicks_right: '', group_size: '', rounds_fired: '', ranges: '', notes: '',
});

const newestFirst = (a: Session, b: Session) =>
  (b.date || '').localeCompare(a.date || '') || (b.created_at || '').localeCompare(a.created_at || '');

// the load this rifle shot most recently, or its only load
function usualLoad(rifle: Rifle, loads: Load[], past: Session[]): string {
  const mine = loads.filter(l => belongsTo(l, rifle));
  const last = past.find(s => belongsTo(s, rifle) && mine.some(l => l.id === s.load_id));
  return last?.load_id ?? (mine.length === 1 ? mine[0].id : '');
}

// Where a new session starts: whatever the screen that opened it already
// knows, then the rifle and load from the last session.
function startingPoint(p: Prefill, rifles: Rifle[], loads: Load[], past: Session[], lastRifleId: string | null): Start {
  const form = emptySession();
  const load = loads.find(l => l.id === p.load);
  let rifle = rifles.find(r => r.id === p.rifle) ?? (load ? rifleOf(load, rifles) : undefined);
  let loadId = load?.id ?? '';
  let hint = '';
  if (!rifle) {
    const last = past.find(s => rifles.some(r => belongsTo(s, r)));
    rifle = last ? rifles.find(r => belongsTo(last, r)) : undefined;
    if (rifle) hint = 'Same rifle as your last session.';
    else rifle = rifles.find(r => r.id === lastRifleId) ?? (rifles.length === 1 ? rifles[0] : undefined);
  }
  if (rifle && !loadId) {
    loadId = usualLoad(rifle, loads, past);
    if (loadId) hint = hint ? 'Same rifle and load as your last session.' : 'Picked the load this rifle shot last.';
  }
  if (p.distance || p.temp || p.pressure || p.wind || p.up) hint = 'Filled in from the Range screen. Check the numbers, then save.';
  form.rifle = rifle?.name ?? '';
  form.rifle_id = rifle?.id ?? '';
  form.load_id = loadId;
  if (p.distance) form.distance = p.distance;
  if (p.temp) form.temp = p.temp;
  if (p.pressure) form.pressure = p.pressure;
  if (p.humidity) form.humidity = p.humidity;
  if (p.altitude) form.altitude = p.altitude;
  if (p.wind) form.wind_speed = p.wind;
  if (p.windDir) form.wind_dir = p.windDir;
  const ranges: RangeRow[] = p.distance && p.up
    ? [{ id: uid(), range: p.distance, calc_drop: p.up, obs_drop: '', wind: p.wind ?? '', windage_hold: '' }]
    : [];
  return { form, ranges, hint };
}

export default function SessionScreen() {
  const params = useLocalSearchParams<{ id: string } & Prefill>();
  const id = params.id;
  const isNew = id === 'new';
  const router = useRouter();
  const [form,     setForm]     = useState<Partial<Session>>(emptySession);
  const [rifles,   setRifles]   = useState<Rifle[]>([]);
  const [loads,    setLoads]    = useState<Load[]>([]);
  const [ranges,   setRanges]   = useState<RangeRow[]>([]);
  const [loading,  setLoading]  = useState(true);
  const [saving,   setSaving]   = useState(false);
  const [hint,     setHint]     = useState('');
  const [restored, setRestored] = useState(false);
  const [places,   setPlaces]   = useState<string[]>([]);
  const [windOpen, setWindOpen] = useState(false);
  const page = useRef<ScrollView>(null);
  const past = useRef<Session[]>([]);
  const lastRifle = useRef<string | null>(null);
  const baseline = useRef('');
  const latest = useRef('');
  const done = useRef(false);

  const f = (k: keyof Session) => (v: string) => setForm(p => ({ ...p, [k]: v }));

  const prefill: Prefill = {
    rifle: params.rifle, load: params.load, distance: params.distance, temp: params.temp, pressure: params.pressure,
    humidity: params.humidity, altitude: params.altitude, wind: params.wind, windDir: params.windDir, up: params.up,
  };
  const prefillKey = JSON.stringify(prefill);

  const begin = (s: Start) => {
    baseline.current = JSON.stringify({ form: s.form, ranges: s.ranges });
    setForm(s.form);
    setRanges(s.ranges);
    setHint(s.hint);
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      const [rs, ls, seen, lastId] = await Promise.all([
        cachedList<Rifle>('rifles', db.rifles.getAll()),
        cachedList<Load>('loads', db.loads.getAll()),
        readCache<Session>('sessions'),
        AsyncStorage.getItem(LAST_RIFLE_KEY).catch(() => null),
      ]);
      if (!alive) return;
      setRifles(rs);
      setLoads(ls);
      past.current = [...seen].sort(newestFirst);
      lastRifle.current = lastId;
      const names: string[] = [];
      for (const s of past.current) {
        const place = (s.location || '').trim();
        if (place && !names.some(n => n.toLowerCase() === place.toLowerCase())) names.push(place);
        if (names.length === 4) break;
      }
      setPlaces(names);

      if (isNew) {
        const p = JSON.parse(prefillKey) as Prefill;
        const draft = Object.values(p).some(Boolean) ? null : await readDraft();
        if (!alive) return;
        if (draft) {
          begin({ form: draft.data.form, ranges: draft.data.ranges ?? [], hint: '' });
          setRestored(true);
        } else {
          begin(startingPoint(p, rs, ls, past.current, lastId));
        }
      } else {
        const data = await cachedGet<Session>('sessions', db.sessions.get(id), id);
        if (data && alive) {
          // A saved density altitude that matches what the conditions give was
          // calculated, so clear it and keep it live; anything else (Kestrel
          // or typed) stays as entered.
          const saved = num(data.density_alt ?? '');
          const calc = (data.temp || data.pressure || data.altitude)
            ? densityAltitude(atmoFromText({ temp: data.temp, pressure: data.pressure, humidity: data.humidity, altitude: data.altitude }).atmo)
            : null;
          setForm(saved != null && calc != null && Math.abs(saved - calc) <= 5 ? { ...data, density_alt: '' } : data);
          try { setRanges(data.ranges ? JSON.parse(data.ranges) : []); } catch { /* keep empty */ }
        }
      }
      if (alive) setLoading(false);
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, isNew, prefillKey]);

  // keep the unsaved new session on the phone
  const snapshot = useMemo(() => JSON.stringify({ form, ranges }), [form, ranges]);
  const settled = useDebounced(snapshot, 500);
  latest.current = snapshot;
  const keepDraft = (snap: string) => {
    if (!isNew || done.current || !baseline.current || snap === baseline.current) return;
    AsyncStorage.setItem(DRAFT_KEY, `{"at":${Date.now()},"data":${snap}}`).catch(() => {});
  };
  useEffect(() => { if (!loading) keepDraft(settled); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [settled, loading]);
  useEffect(() => () => keepDraft(latest.current), []);   // eslint-disable-line react-hooks/exhaustive-deps

  const startOver = () => {
    clearDraft();
    setRestored(false);
    begin(startingPoint({}, rifles, loads, past.current, lastRifle.current));
  };

  // a group measured from here fills Group size (and Distance, if empty)
  useEffect(() => onGroupMeasured(g => setForm(p => ({
    ...p,
    group_size: g.es.toFixed(2),
    distance: p.distance || String(g.distanceYd),
  }))), []);

  const curRifle = rifles.find(r => r.id === form.rifle_id) ?? rifleOf(form, rifles);
  const rifleLoads = useMemo(
    () => (curRifle ? loads.filter(l => belongsTo(l, curRifle)).sort((a, b) => (RANK[b.status] ?? 1) - (RANK[a.status] ?? 1)) : []),
    [curRifle, loads],
  );
  const curLoad = loads.find(l => l.id === form.load_id);
  const unit = scopeUnit(curRifle);

  const air = useMemo(() => (form.temp || form.pressure || form.altitude)
    ? atmoFromText({ temp: form.temp, pressure: form.pressure, humidity: form.humidity, altitude: form.altitude })
    : null, [form.temp, form.pressure, form.humidity, form.altitude]);
  const calcDa = air ? Math.round(densityAltitude(air.atmo)) : null;
  // an entered (or Kestrel) density altitude wins over the calculated one
  const enteredDa = num((form.density_alt || '').replace(/,/g, ''));
  const da = enteredDa != null ? Math.round(enteredDa) : calcDa;

  const addRange = () => setRanges(p => [...p, { id: uid(), range: '', calc_drop: '', obs_drop: '', wind: '', windage_hold: '' }]);
  const updRange = (rid: string, k: keyof RangeRow, v: string) => setRanges(p => p.map(r => r.id === rid ? { ...r, [k]: v } : r));
  const delRange = (rid: string) => setRanges(p => p.filter(r => r.id !== rid));

  // fill each range's calculated elevation from the load's ballistic profile
  const fillCalc = () => {
    const load = loads.find(l => l.id === form.load_id);
    if (!load) { Alert.alert('Pick a load', "Calculated elevations come from the load's bullet data."); return; }
    const prof = readProfile(load, curRifle);
    if (!(prof.mv > 0 && prof.bc > 0)) {
      Alert.alert('Missing bullet data', 'This load needs a muzzle velocity and a BC first. Add them on the load, then come back.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Open the load', onPress: () => router.push(`/load/${load.id}` as any) },
      ]);
      return;
    }
    if (ranges.length === 0) { Alert.alert('Add a range', 'Add the distances you shot, then fill in the calculated elevations.'); return; }
    const { atmo } = atmoFromText({ temp: form.temp, pressure: form.pressure, humidity: form.humidity, altitude: form.altitude });
    const rows = solve(buildInput(prof, curRifle, { atmo }), ranges.map(r => num(r.range) ?? 0).filter(x => x > 0)).rows;
    setRanges(p => p.map(r => {
      const row = rows.find(x => x.rangeYd === num(r.range));
      return row ? { ...r, calc_drop: fromMil(row.elevMil, unit).toFixed(unit === 'mil' ? 2 : 1) } : r;
    }));
    toast('Calculated elevations filled in');
  };

  const save = async () => {
    if (rifles.length > 0 && !curRifle && !form.rifle) {
      toast('Pick a rifle first', 'warn');
      page.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    setSaving(true);
    const now = new Date().toISOString();
    const { error } = await db.sessions.upsert({
      ...form,
      density_alt: da != null ? String(da) : form.density_alt || '',
      ranges: JSON.stringify(ranges),
      updated_at: now, created_at: form.created_at || now,
    });
    setSaving(false);
    if (error) { Alert.alert('Save failed', error.message + (/column/i.test(error.message) ? MIGRATION_HINT : '')); return; }
    done.current = true;
    if (isNew) clearDraft();
    toast(isNew ? 'Session saved' : 'Changes saved');
    router.back();
  };

  // measure screens work without a load; with one picked they also keep the
  // group in that load's history
  const measure = (screen: 'measure' | 'target') => {
    const dist = num(form.distance ?? '');
    const q = ['for=session', curRifle ? `rifle=${encodeURIComponent(curRifle.id)}` : '', dist != null ? `distance=${dist}` : '']
      .filter(Boolean).join('&');
    router.push(`/${screen}/${form.load_id || 'none'}?${q}` as any);
  };

  const del = () => Alert.alert('Delete this session?', 'The session and its dope are removed for good.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => { await db.sessions.delete(form.id!); toast('Session deleted', 'info'); router.back(); } },
  ]);

  if (loading) return <View style={commonStyles.center}><ActivityIndicator color={C.accent} size="large" /></View>;

  const unitLabel = unit === 'mil' ? 'MIL' : 'MOA';
  const both = ranges
    .map(r => ({ x: num(r.range), calc: num(r.calc_drop), obs: num(r.obs_drop) }))
    .filter((p): p is { x: number; calc: number; obs: number } => p.x != null && p.calc != null && p.obs != null);
  const condFooter = enteredDa != null
    ? (calcDa != null && Math.abs(calcDa - enteredDa) > 100
      ? `Density altitude entered. These conditions calculate to ${withCommas(calcDa)} ft.`
      : 'Density altitude entered. Clear it to use the calculated value.')
    : calcDa != null
      ? `Density altitude calculated from the conditions above. Altitude is only needed without a station pressure.${air?.note ? ` ${air.note}` : ''}`
      : 'Use station pressure (the Kestrel "station" reading), not barometric. Density altitude fills in from the conditions, or enter it.';

  const windHour = (() => {
    const m = /^\s*(\d{1,2})\b/.exec(form.wind_dir || '');
    const h = m ? Number(m[1]) : NaN;
    return h >= 1 && h <= 12 ? h : null;
  })();
  const scopeUsed = !!(form.clicks_up || form.clicks_right || form.scope_adj);
  const loadSub = curLoad ? recipe(curLoad) : '';

  return (
    <>
      <Stack.Screen options={{
        title: isNew ? 'New session' : (shortDate(form.date) || 'Session'),
        headerRight: () => <HeaderButton label="Save" disabled={saving} onPress={save} />,
      }} />
      <Page ref={page} footer={
        <Button label={isNew ? 'Save session' : 'Save changes'} onPress={save} loading={saving} style={{ marginTop: 0 }} />
      }>
        {restored ? (
          <Note icon="time-outline" action="Start over" onAction={startOver}>
            Picked up the session you had not saved yet.
          </Note>
        ) : null}
        {rifles.length === 0 ? (
          <Note action="Add a rifle" onAction={() => router.push('/rifle/new' as any)}>
            Add a rifle first, so sessions and their dope stay with it.
          </Note>
        ) : null}

        <Section style={{ marginTop: restored || rifles.length === 0 ? 12 : 4 }} footer={hint || undefined}>
          <PickerItem label="Rifle" value={curRifle?.name ?? (form.rifle || '')} title="Rifle"
            empty="No rifles yet. Add one from the Rifles tab."
            options={rifles.map(r => {
              const n = loads.filter(l => belongsTo(l, r)).length;
              return { key: r.id, label: r.name, sub: [r.caliber, `${n} load${n === 1 ? '' : 's'}`].filter(Boolean).join(' · ') };
            })}
            selected={curRifle?.id ?? null}
            onSelect={rid => {
              const r = rifles.find(x => x.id === rid);
              if (!r) return;
              setHint('');
              setForm(p => ({ ...p, rifle: r.name, rifle_id: r.id, load_id: p.rifle_id === r.id ? p.load_id : usualLoad(r, loads, past.current) }));
            }} />
          {curRifle ? (
            <PickerItem label="Load" title={`Load for ${curRifle.name}`}
              value={curLoad ? loadTitle(curLoad) : ''} placeholder={rifleLoads.length ? 'None' : 'No loads yet'}
              sub={loadSub || undefined} dot={curLoad ? statusColor(curLoad.status) : undefined}
              empty="This rifle has no loads yet. Add one from the Loads tab."
              options={rifleLoads.length ? [
                { key: 'none', label: 'No load', sub: 'Log the session against the rifle only' },
                ...rifleLoads.map(l => ({ key: l.id, label: loadTitle(l), sub: recipe(l) || l.status, dot: statusColor(l.status), right: headline(l) })),
              ] : []}
              selected={form.load_id || 'none'}
              onSelect={lid => { setHint(''); setForm(p => ({ ...p, load_id: lid === 'none' ? '' : lid })); }} />
          ) : null}
        </Section>

        <Section title="Session">
          <DateItem value={form.date || ''} onChange={f('date')} />
          <View>
            <InputItem label="Location" value={form.location || ''} onChange={f('location')} keyboard="default" autoCapitalize="words" placeholder="Where you shot" />
            {places.length > 0 ? (
              <Chips style={st.inCard} items={places.map(p => ({ key: p, label: p }))}
                selected={places.find(p => p.toLowerCase() === (form.location || '').trim().toLowerCase()) ?? null}
                onSelect={p => setForm(x => ({ ...x, location: p }))} />
            ) : null}
          </View>
          <View>
            <InputItem label="Distance" value={form.distance || ''} onChange={f('distance')} unit="yd" keyboard="number-pad" />
            <Chips style={st.inCard} items={DISTANCES.map(d => ({ key: d, label: d }))}
              selected={DISTANCES.includes((form.distance || '').trim()) ? (form.distance || '').trim() : null}
              onSelect={d => setForm(x => ({ ...x, distance: d }))} />
          </View>
          <InputItem label="Rounds fired" value={form.rounds_fired || ''} onChange={f('rounds_fired')} keyboard="number-pad" />
        </Section>

        <Section title="Conditions" footer={condFooter} header={
          <View style={{ marginBottom: 10 }}>
            <KestrelFill flush fields={['temp', 'pressure', 'humidity', 'wind', 'da']} onFill={v => setForm(p => ({
              ...p,
              ...(v.temp != null ? { temp: kestrelText('temp', v.temp) } : {}),
              ...(v.pressure != null ? { pressure: kestrelText('pressure', v.pressure) } : {}),
              ...(v.humidity != null ? { humidity: kestrelText('humidity', v.humidity) } : {}),
              ...(v.wind != null ? { wind_speed: kestrelText('wind', v.wind) } : {}),
              ...(v.da != null ? { density_alt: kestrelText('da', v.da) } : {}),
            }))} />
          </View>
        }>
          <InputItem label="Temperature" value={form.temp || ''} onChange={f('temp')} unit="°F" keyboard="numbers-and-punctuation" />
          <InputItem label="Humidity" value={form.humidity || ''} onChange={f('humidity')} unit="%" keyboard="number-pad" />
          <InputItem label="Station pressure" value={form.pressure || ''} onChange={f('pressure')} unit="inHg" />
          <InputItem label="Density altitude" value={form.density_alt || ''} onChange={f('density_alt')} unit="ft"
            placeholder={calcDa != null ? withCommas(calcDa) : '—'} keyboard="numbers-and-punctuation" />
          <InputItem label="Wind" value={form.wind_speed || ''} onChange={f('wind_speed')} unit="mph" keyboard="numbers-and-punctuation" />
          <ValueItem label="Wind from" value={form.wind_dir || ''} placeholder="Choose" icon="compass-outline" onPress={() => setWindOpen(true)} />
          <InputItem label="Altitude" value={form.altitude || ''} onChange={f('altitude')} unit="ft" placeholder="optional" keyboard="number-pad" />
        </Section>

        <Disclosure title="Scope" summary={scopeUsed ? undefined : 'Clicks and notes'} initiallyOpen={scopeUsed}>
          <InputItem label="Elevation" value={form.clicks_up || ''} onChange={f('clicks_up')} unit="clicks" keyboard="numbers-and-punctuation" />
          <InputItem label="Windage" value={form.clicks_right || ''} onChange={f('clicks_right')} unit="clicks R" keyboard="numbers-and-punctuation" />
          <InputItem label="Scope notes" value={form.scope_adj || ''} onChange={f('scope_adj')} keyboard="default" />
        </Disclosure>

        <Section title="Dope by range" plain
          actions={[{ label: 'Fill calculated', onPress: fillCalc }, { label: 'Add range', onPress: addRange }]}
          footer={`Calculated is the elevation the solver predicts for this load in these conditions (${unitLabel}). Observed is what actually centered your shots.`}>
          {both.length >= 2 && (
            <View style={{ marginBottom: 12 }}>
              <LineChart series={[
                { points: both.map(p => ({ x: p.x, y: p.calc })), color: C.accent, dots: false },
                { points: both.map(p => ({ x: p.x, y: p.obs })), color: C.orange },
              ]} yFormat={v => (Math.abs(v) < 10 && v % 1 !== 0 ? v.toFixed(1) : v.toFixed(0))} />
              <Text style={st.legend}>Blue line is calculated, orange dots are observed. A gap that grows with distance means it's time to true.</Text>
            </View>
          )}
          {ranges.length === 0
            ? (
              <TouchableOpacity style={st.addFirst} activeOpacity={0.6} onPress={addRange} accessibilityRole="button">
                <Ionicons name="add-circle-outline" size={22} color={C.accent} />
                <Text style={st.addFirstText}>Add each distance you shot to compare calculated and observed dope.</Text>
              </TouchableOpacity>
            )
            : ranges.map((r, i) => (
              <View key={r.id} style={[st.rangeCard, i > 0 && { marginTop: 10 }]}>
                <View style={st.rangeHead}>
                  <Text style={st.rangeTitle}>{r.range ? `${r.range} yd` : `Range ${i + 1}`}</Text>
                  <TouchableOpacity onPress={() => delRange(r.id)} hitSlop={HIT} accessibilityRole="button" accessibilityLabel="Remove this range">
                    <Ionicons name="close-circle" size={22} color={C.muted} />
                  </TouchableOpacity>
                </View>
                <Row>
                  <Mini label="Range yd" value={r.range} onChange={v => updRange(r.id, 'range', v)} />
                  <Mini label={`Calc ${unitLabel}`} value={r.calc_drop} onChange={v => updRange(r.id, 'calc_drop', v)} />
                  <Mini label="Observed" value={r.obs_drop} onChange={v => updRange(r.id, 'obs_drop', v)} />
                </Row>
                <Row>
                  <Mini label="Wind mph" value={r.wind} onChange={v => updRange(r.id, 'wind', v)} />
                  <Mini label="Windage hold" value={r.windage_hold} onChange={v => updRange(r.id, 'windage_hold', v)} />
                </Row>
              </View>
            ))}
        </Section>

        <Section title="Results" footer={form.load_id
          ? 'A measured group fills Group size (extreme spread) and is also saved to this load\'s groups.'
          : 'A measured group fills Group size (extreme spread). Pick a load above to also keep it with that load.'}>
          <InputItem label="Group size" value={form.group_size || ''} onChange={f('group_size')} unit="in" />
          <Item icon="scan-outline" tint={C.accent} label="Measure a target photo" onPress={() => measure('measure')} />
          <Item icon="locate-outline" tint={C.orange} label="Plot a group by hand" onPress={() => measure('target')} />
        </Section>

        <Section title="Notes">
          <NotesInput value={form.notes || ''} onChange={f('notes')} placeholder="What you saw, what to change next time" />
        </Section>

        {!isNew && <Button label="Delete session" kind="danger" onPress={del} style={{ marginTop: 28 }} />}
      </Page>

      <Sheet visible={windOpen} onClose={() => setWindOpen(false)} title="Wind from"
        subtitle="12 o'clock is the target. Tap where the wind is coming from.">
        <View style={st.dialWrap}>
          <WindDial size={252} clock={windHour} onChange={h => setForm(p => ({ ...p, wind_dir: `${h} o'clock` }))} />
        </View>
        <View style={st.windRow}>
          <TextInput style={st.windInput} value={form.wind_dir || ''} onChangeText={f('wind_dir')}
            placeholder="Or describe it: switching, quartering…" placeholderTextColor={C.muted}
            autoCapitalize="none" returnKeyType="done" />
          {form.wind_dir ? (
            <TouchableOpacity onPress={() => f('wind_dir')('')} hitSlop={HIT} accessibilityRole="button" accessibilityLabel="Clear wind direction">
              <Ionicons name="close-circle" size={20} color={C.muted} />
            </TouchableOpacity>
          ) : null}
        </View>
      </Sheet>
    </>
  );
}

function Mini({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={st.miniLabel} numberOfLines={1}>{label}</Text>
      <TextInput style={st.miniInput} value={value} onChangeText={onChange} placeholder="—" placeholderTextColor={C.muted}
        keyboardType="numbers-and-punctuation" returnKeyType="done" selectTextOnFocus />
    </View>
  );
}

const st = StyleSheet.create({
  inCard:     { marginBottom: 12, marginTop: -2, paddingLeft: 16 },
  rangeCard:  { backgroundColor: C.surface, borderRadius: R.md, padding: 12 },
  rangeHead:  { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 },
  rangeTitle: { color: C.text, fontSize: 16, fontFamily: F.bold },
  legend:     { fontFamily: F.regular, color: C.muted, fontSize: 12, lineHeight: 17, marginTop: 4 },
  miniLabel:  { fontFamily: F.regular, color: C.textSoft, fontSize: 12, marginBottom: 4, marginTop: 6 },
  miniInput:  { fontFamily: F.numMedium, backgroundColor: C.bg, borderRadius: R.sm, color: C.text, fontSize: 17, paddingVertical: 9, paddingHorizontal: 10, minHeight: 42, fontVariant: ['tabular-nums'] },
  addFirst:   { flexDirection: 'row', alignItems: 'center', gap: 10 },
  addFirstText: { ...Type.sub, flex: 1 },
  dialWrap:   { alignItems: 'center', paddingVertical: 8 },
  windRow:    { flexDirection: 'row', alignItems: 'center', backgroundColor: C.sheetCard, borderRadius: R.md, paddingHorizontal: 14, marginTop: 12, minHeight: 48 },
  windInput:  { flex: 1, fontFamily: F.regular, fontSize: 16, color: C.text, paddingVertical: 10 },
});
