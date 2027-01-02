// Guided truing for one load: 1) muzzle velocity, 2) BC from two
// chronographs, 3) long-range drop. Each step saves into loads.ballistics.
import { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Alert, ActivityIndicator, TextInput, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { db, Load, Rifle, Session, uid } from '../../lib/supabase';
import { C, commonStyles, F, HIT, R, alpha } from '../../lib/theme';
import { cachedGet, cachedList } from '../../lib/cache';
import { Button, Card, Chips, EmptyState, Field, Note, Row, Section, Segment, Stat, Table, TableRow, ToggleItem, useDebounced, NumberBox } from '../../components/Form';
import { Page } from '../../components/Screen';
import { DateBox } from '../../components/Sheet';
import { toast } from '../../components/Toast';
import { todayYmd } from '../../lib/dates';
import { belongsTo, rifleOf } from '../../lib/loadIds';
import {
  AtmoText, BallisticProfile, ChronoRow, TruingLogEntry, appendLog, atmoFromText, bcWarning, buildInput, chronoRows, num,
  profileGaps, readProfile, scopeUnit, tempPoints, writeProfile,
} from '../../lib/ballisticProfile';
import { densityAltitude } from '../../lib/ballistics/atmosphere';
import { Conditions, SolveInput, solveAt } from '../../lib/ballistics/solver';
import {
  AngleUnit, MIN_SHOTS_FOR_SD, bcRangePlan, bcUncertainty, clickMil, dropTruingPlan, fromMil, mvConfidence,
  mvErrorTable, observedElevationMil, shotsNeeded, solveBcFromVelocities, statsFromShots, tempSensitivity, trueFromDrop,
} from '../../lib/ballistics/truing';
import { parseShotView, ParsedXero, XeroShot, toChronoSession } from '../../lib/importXero';
import { shortDate } from '../../lib/metrics';
import { LineChart } from '../../components/Chart';
import { DragModelName } from '../../lib/ballistics/drag';
import { migrationHint } from '../../lib/migrationHint';

type StepKey = 'mv' | 'bc' | 'drop';
type EnvText = AtmoText & { wind: string; clock: string };
type SaveFn = (next: BallisticProfile, step: TruingLogEntry['step'], summary: string, extra?: Partial<Load>) => void;

const signed = (v: number, d = 0) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(d)}`;
const angle = (mil: number, u: AngleUnit) => `${fromMil(mil, u).toFixed(2)} ${u === 'mil' ? 'mil' : 'MOA'}`;
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

// "12:01:58 PM" → seconds since midnight
function toSec(t: string): number | null {
  const m = (t || '').match(/(\d{1,2}):(\d{2}):(\d{2})\s*([AP]M)?/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  if (m[4]) h = (h % 12) + (m[4].toUpperCase() === 'PM' ? 12 : 0);
  return h * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
}

// Pair each muzzle shot with the downrange shot logged within 3 s of it;
// fall back to shot order when the clocks don't line up.
function pairShots(a: XeroShot[], b: XeroShot[]): [number, number][] {
  const bt = b.map(s => toSec(s.time));
  const used = new Set<number>();
  const out: [number, number][] = [];
  for (const sa of a) {
    const ta = toSec(sa.time);
    if (ta == null) continue;
    let best = -1, bestDt = 3;
    bt.forEach((t, i) => {
      if (t == null || used.has(i)) return;
      const dt = Math.abs(t - ta);
      if (dt <= bestDt) { best = i; bestDt = dt; }
    });
    if (best >= 0) { used.add(best); out.push([sa.speed, b[best].speed]); }
  }
  if (out.length < 3 && a.length === b.length) return a.map((s, i) => [s.speed, b[i].speed]);
  return out;
}

export default function Truing() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [load,    setLoad]    = useState<Load | null>(null);
  const [rifle,   setRifle]   = useState<Rifle | null>(null);
  const [profile, setProfile] = useState<BallisticProfile | null>(null);
  const [step,    setStep]    = useState<StepKey>('mv');
  const [env,     setEnv]     = useState<EnvText>({ temp: '', pressure: '', humidity: '', altitude: '', wind: '0', clock: '12' });
  const [loading, setLoading] = useState(true);
  const [saving,  setSaving]  = useState(false);
  const [rangeSessions, setRangeSessions] = useState<Session[]>([]);

  useEffect(() => {
    (async () => {
      const [ld, rs, ss] = await Promise.all([
        cachedGet<Load>('loads', db.loads.get(id), id),
        cachedList<Rifle>('rifles', db.rifles.getAll()),
        cachedList<Session>('sessions', db.sessions.getAll()),
      ]);
      if (ld) {
        const rf = rifleOf(ld, rs) ?? null;
        setLoad(ld);
        setRifle(rf);
        setProfile(readProfile(ld, rf));
        setRangeSessions(ss.filter(x => x.load_id === ld.id || (rf ? belongsTo(x, rf) : false)));
        const recent = ss.find(x => x.load_id === ld.id && (x.temp || x.pressure))
          ?? (rf ? ss.find(x => belongsTo(x, rf) && (x.temp || x.pressure)) : undefined);
        if (recent) {
          setEnv(e => ({ ...e, temp: recent.temp || '', pressure: recent.pressure || '', humidity: recent.humidity || '', altitude: recent.altitude || '' }));
        }
      }
      setLoading(false);
    })();
  }, [id]);

  const unit = scopeUnit(rifle);
  const denv = useDebounced(env, 300);
  const air = useMemo(() => atmoFromText(denv), [denv]);
  const conditions: Conditions = useMemo(() => ({
    atmo: air.atmo, windMph: num(denv.wind) ?? 0, windFromDeg: ((num(denv.clock) ?? 12) % 12) * 30,
  }), [air, denv]);
  const input = useMemo(() => (profile && profile.mv > 0 && profile.bc > 0 ? buildInput(profile, rifle, conditions) : null), [profile, rifle, conditions]);

  const save: SaveFn = async (next, stepName, summary, extra) => {
    if (!load) return;
    setSaving(true);
    const logged = appendLog(next, stepName, summary);
    const patch: Partial<Load> = { ...extra, ballistics: writeProfile(logged) };
    if (stepName === 'mv') {
      patch.velocity = String(Math.round(next.mv));
      if (next.mvSd != null) patch.sd = next.mvSd.toFixed(1);
    }
    const { error } = await db.loads.update(load.id, patch);
    setSaving(false);
    if (error) {
      Alert.alert('Save failed', error.message + migrationHint(error.message));
      return;
    }
    setProfile(logged);
    setLoad(l => (l ? { ...l, ...patch } : l));
    toast(`Saved: ${summary}`);
  };

  const saveSessions = async (rows: ChronoRow[]) => {
    if (!load) return;
    setSaving(true);
    const patch: Partial<Load> = { chrono_sessions: JSON.stringify(rows) };
    const { error } = await db.loads.update(load.id, patch);
    setSaving(false);
    if (error) { Alert.alert('Save failed', error.message); return; }
    setLoad(l => (l ? { ...l, ...patch } : l));
    toast('Chrono sessions saved');
  };

  if (loading) return <View style={commonStyles.center}><ActivityIndicator color={C.accent} size="large" /></View>;
  if (!load || !profile) return <EmptyState icon="alert-circle-outline" title="Load not found" body="It may have been deleted, or it hasn't synced to this phone yet." />;

  const summary = [
    `${profile.model} ${profile.bc ? profile.bc.toFixed(3) : '—'}${profile.bcMeasured ? ' measured' : ''}`,
    profile.mv ? `${profile.mv.toFixed(0)} fps${profile.mvTempF != null ? ` at ${profile.mvTempF}°F` : ''}` : 'no MV yet',
    profile.tempSens ? `${signed(profile.tempSens, 2)} fps/°F` : '',
    profile.mvDelta ? `MV ${signed(profile.mvDelta)} trued` : '',
    profile.dsf?.length ? `${profile.dsf.length} drag point${profile.dsf.length > 1 ? 's' : ''}` : '',
  ].filter(Boolean).join(', ');

  return (
    <>
      <Stack.Screen options={{ title: `True ${load.load_id || 'load'}` }} />
      <Page>
        <Card style={{ marginTop: 4, marginBottom: 12 }}>
          <Text style={styles.profileTitle}>{[load.bullet_wt ? `${load.bullet_wt} gr` : '', load.bullet].filter(Boolean).join(' ') || 'This load'}</Text>
          <Text style={styles.profileRifle}>{rifle?.name ?? load.rifle}</Text>
          <Text style={styles.profileText}>{summary}</Text>
        </Card>

        <Segment
          options={[{ value: 'mv', label: '1 Velocity' }, { value: 'bc', label: '2 BC' }, { value: 'drop', label: '3 Drop' }]}
          value={step} onChange={setStep}
        />

        {!input && step !== 'mv' && (
          <Note tone="warn">{missingNote(profile)}</Note>
        )}
        {!(profile.bc > 0) && step !== 'mv' && (
          <BcEntry profile={profile} weightGr={profile.weightGr} diameterIn={profile.diameterIn} saving={saving} onSave={save} />
        )}

        {step === 'mv' && <MvStep load={load} profile={profile} input={input} unit={unit} saving={saving} onSave={save} onSaveSessions={saveSessions} rangeSessions={rangeSessions} />}
        {step !== 'mv' && (
          <ConditionsCard env={env} setEnv={setEnv} note={air.note} da={densityAltitude(air.atmo)} />
        )}
        {step === 'bc' && input && <BcStep profile={profile} input={input} saving={saving} onSave={save} />}
        {step === 'drop' && input && <DropStep profile={profile} input={input} unit={unit} saving={saving} onSave={save} />}

        {(profile.log?.length ?? 0) > 0 && (
          <Section title="History" plain>
            {[...(profile.log ?? [])].reverse().slice(0, 8).map((e, i) => (
              <View key={i} style={[styles.logRow, i > 0 && styles.logNext]}>
                <Text style={styles.logDate}>{shortDate(e.date) || e.date}</Text>
                <Text style={styles.log}>{e.summary}</Text>
              </View>
            ))}
          </Section>
        )}
      </Page>
    </>
  );
}

function missingNote(p: BallisticProfile): string {
  const gaps = profileGaps(p);
  if (gaps.length === 2) return 'This load needs a muzzle velocity (step 1) and a BC (below) before this step can calculate.';
  if (gaps[0] === 'BC') return 'This load needs a BC before this step can calculate. Enter the published number from the box or the maker\'s site below.';
  return 'This load needs a muzzle velocity (step 1) before this step can calculate.';
}

// Starting BC when the load has none yet: the published G1 or G7 number.
function BcEntry({ profile, weightGr, diameterIn, saving, onSave }: {
  profile: BallisticProfile; weightGr?: number; diameterIn?: number; saving: boolean; onSave: SaveFn;
}) {
  const [bc, setBc] = useState('');
  const [model, setModel] = useState<DragModelName>(profile.model ?? 'G7');
  const v = num(bc);
  const warn = v ? bcWarning(model, v, weightGr, diameterIn) : null;
  return (
    <>
      <Text style={commonStyles.sectionTitle}>Published BC</Text>
      <Segment options={[{ value: 'G7', label: 'G7' }, { value: 'G1', label: 'G1' }]} value={model} onChange={setModel} />
      <Row>
        <Field label={`BC (${model})`} value={bc} onChange={setBc} placeholder={model === 'G7' ? '0.330' : '0.650'} />
      </Row>
      {warn ? <Note tone="warn">{warn}</Note> : null}
      <Button
        label={saving ? 'Saving…' : 'Save BC'}
        disabled={saving || !(v && v > 0 && v < 2)}
        onPress={() => v && onSave({ ...profile, model, bc: v, bcMeasured: false }, 'bc', `${model} BC ${v} entered`)}
      />
    </>
  );
}

function ConditionsCard({ env, setEnv, note, da }: {
  env: EnvText; setEnv: (f: (e: EnvText) => EnvText) => void; note: string | null; da: number;
}) {
  const set = (k: keyof EnvText) => (v: string) => setEnv(e => ({ ...e, [k]: v }));
  return (
    <>
      <Text style={commonStyles.sectionTitle}>Conditions when you shot</Text>
      <Row>
        <Field label="Temp (°F)" value={env.temp ?? ''} onChange={set('temp')} placeholder="59" keyboard="numbers-and-punctuation" />
        <Field label="Station pressure (inHg)" value={env.pressure ?? ''} onChange={set('pressure')} placeholder="29.92" />
      </Row>
      <Row>
        <Field label="Humidity (%)" value={env.humidity ?? ''} onChange={set('humidity')} placeholder="50" keyboard="number-pad" />
        <Field label="Altitude (ft)" value={env.altitude ?? ''} onChange={set('altitude')} placeholder="optional" keyboard="number-pad" />
      </Row>
      <Row>
        <Field label="Wind (mph)" value={env.wind} onChange={set('wind')} />
        <Field label="From (o'clock)" value={env.clock} onChange={set('clock')} hint="12 headwind, 3 from the right" keyboard="number-pad" />
      </Row>
      <Text style={styles.caption}>Density altitude {da.toFixed(0)} ft</Text>
      {note ? <Note tone="warn">{note}</Note> : null}
    </>
  );
}

// ── step 1 ────────────────────────────────────────────────────────────────────
// a range session logged the same day knows the temperature
function withRangeTemps(rows: ChronoRow[], sessions: Session[]): { rows: ChronoRow[]; filled: Set<string> } {
  const filled = new Set<string>();
  const out = rows.map(r => {
    if (num(r.temp) != null || !r.date) return r;
    const match = sessions.find(s => s.date === r.date && num(s.temp) != null);
    if (!match) return r;
    filled.add(r.id);
    return { ...r, temp: match.temp };
  });
  return { rows: out, filled };
}

function MvStep({ load, profile, input, unit, saving, onSave, onSaveSessions, rangeSessions }: {
  load: Load; profile: BallisticProfile; input: SolveInput | null; unit: AngleUnit; saving: boolean;
  onSave: SaveFn; onSaveSessions: (rows: ChronoRow[]) => void; rangeSessions: Session[];
}) {
  const [init] = useState(() => withRangeTemps(chronoRows(load), rangeSessions));
  const [cs,     setCs]     = useState<ChronoRow[]>(init.rows);
  const [filled]            = useState<Set<string>>(init.filled);
  const [fresh,  setFresh]  = useState<Set<string>>(new Set());
  const [src,  setSrc]  = useState('');
  const [avg,  setAvg]  = useState(profile.mv ? String(Math.round(profile.mv * 10) / 10) : '');
  const [sd,   setSd]   = useState(profile.mvSd != null ? String(profile.mvSd) : '');
  const [n,    setN]    = useState(profile.mvShots ? String(profile.mvShots) : '');
  const [temp, setTemp] = useState(profile.mvTempF != null ? String(profile.mvTempF) : '');
  const [garminSd, setGarminSd] = useState(true);
  const [planYd, setPlanYd] = useState('1000');

  const dirty = JSON.stringify(cs) !== JSON.stringify(chronoRows(load));
  const upd = (id: string, k: keyof ChronoRow, v: string) => setCs(p => p.map(r => (r.id === id ? { ...r, [k]: v } : r)));

  const pick = (r: ChronoRow) => {
    setSrc(r.id);
    setAvg(r.velocity); setSd(r.sd || ''); setN(r.n || ''); setTemp(r.temp || '');
  };
  // the temperature of the session in use and the MV temperature are the same thing
  const setTempBoth = (v: string) => { setTemp(v); if (src) upd(src, 'temp', v); };
  const setRowTemp = (r: ChronoRow, v: string) => { upd(r.id, 'temp', v); if (r.id === src) setTemp(v); };

  const addSession = () => {
    const row: ChronoRow = { id: uid(), date: todayYmd(), temp: '', distance: '', velocity: '', sd: '', es: '', group_size: '', n: '' };
    setCs(p => [...p, row]);
    setFresh(f => new Set(f).add(row.id));
  };
  const removeSession = (id: string) => {
    setCs(p => p.filter(r => r.id !== id));
    if (src === id) setSrc('');
  };
  const importCsv = async () => {
    const res = await DocumentPicker.getDocumentAsync({
      multiple: true, copyToCacheDirectory: true,
      type: ['text/csv', 'text/comma-separated-values', 'public.comma-separated-values', '*/*'],
    });
    if (res.canceled) return;
    const added: ChronoRow[] = [];
    for (const asset of res.assets) {
      try {
        const parsed = parseShotView(await new File(asset.uri).text());
        if (parsed.shots.length || parsed.avg) added.push(toChronoSession(parsed));
      } catch { /* not a ShotView CSV */ }
    }
    if (!added.length) { toast('None of those files was a Garmin ShotView CSV', 'warn'); return; }
    const { rows } = withRangeTemps(added, rangeSessions);
    setCs(p => [...p, ...rows]);
  };

  const d = useDebounced({ avg, sd, n, garminSd, planYd }, 300);
  const stats = useMemo(() => {
    const m = num(d.avg), s0 = num(d.sd), count = num(d.n);
    if (!m || s0 == null || !count || count < 2) return null;
    const c = Math.round(count);
    return { n: c, mean: m, sd: d.garminSd ? s0 * Math.sqrt(c / (c - 1)) : s0 };
  }, [d]);
  const conf = stats ? mvConfidence(stats) : null;
  const plan = num(d.planYd) ?? 1000;
  const table = useMemo(() => (stats && input
    ? mvErrorTable(input, stats, [...new Set([300, 600, 800, 1000, plan])].sort((a, b) => a - b))
    : []), [stats, input, plan]);
  const planRow = table.find(r => r.rangeYd === plan);
  const needed = stats && planRow ? shotsNeeded(stats.sd, planRow.milPerFps, clickMil(unit) / 2) : MIN_SHOTS_FOR_SD;

  const dcs = useDebounced(cs, 300);
  const pts = useMemo(() => tempPoints({ chrono_sessions: JSON.stringify(dcs) }), [dcs]);
  const ts = useMemo(() => tempSensitivity(pts), [pts]);
  const temps = pts.map(p => p.tempF);
  const span = temps.length ? Math.max(...temps) - Math.min(...temps) : 0;
  const tempStatus = ts
    ? `Temperature sensitivity ${signed(ts.fpsPerF, 2)} fps per °F, from ${ts.points} sessions spanning ${ts.spanF.toFixed(0)}°F.`
    : pts.length === 0
      ? 'Add the temperature to each session. Two sessions at least 10°F apart measure temperature sensitivity, so the solver can adjust velocity for the day.'
      : pts.length === 1
        ? 'One session has a temperature. Add another session on a day at least 10°F warmer or colder, or add the temperature to an older one.'
        : `Your sessions span ${span.toFixed(0)}°F. Temperature sensitivity needs at least 10°F between the coldest and warmest.`;

  const doSave = () => {
    const extra = dirty ? { chrono_sessions: JSON.stringify(cs) } : undefined;
    if (!stats) { if (dirty) onSaveSessions(cs); return; }
    const t = num(temp);
    const next: BallisticProfile = {
      ...profile,
      mv: Math.round(stats.mean * 10) / 10, mvSd: Math.round(stats.sd * 10) / 10, mvShots: stats.n,
      mvTempF: t ?? profile.mvTempF,
      tempSens: ts ? Math.round(ts.fpsPerF * 100) / 100 : profile.tempSens,
    };
    onSave(next, 'mv', `MV ${stats.mean.toFixed(0)} fps, SD ${stats.sd.toFixed(1)}, ${stats.n} shots${t != null ? ` at ${t}°F` : ''}`, extra);
  };

  const filledNote = cs.some(r => filled.has(r.id)) ? ' Temperatures marked "log" came from your range sessions on the same day.' : '';

  return (
    <>
      <Text style={styles.lead}>
        Shoot a string over the chronograph and enter the result. Ten shots is the minimum: an SD from fewer is mostly noise.
      </Text>

      <Section title="Chrono sessions" style={{ marginTop: 4 }}
        actions={[{ label: 'Import CSV', onPress: importCsv }, { label: 'Add', onPress: addSession }]}
        footer={`Tap a session to use it below. Garmin files don't record temperature, so type it in.${filledNote}`}>
        {cs.length === 0 ? (
          <View style={styles.csEmpty}><Text style={styles.csSub}>No sessions yet. Import a Garmin CSV or add one.</Text></View>
        ) : cs.map(r => fresh.has(r.id) ? (
          <View key={r.id} style={styles.csNew}>
            <View style={styles.csNewHead}>
              <Text style={styles.csDate}>New session</Text>
              <TouchableOpacity onPress={() => removeSession(r.id)} hitSlop={HIT} accessibilityRole="button" accessibilityLabel="Remove this session">
                <Ionicons name="close-circle" size={22} color={C.muted} />
              </TouchableOpacity>
            </View>
            <Row>
              <DateBox label="Date" value={r.date} onChange={v => upd(r.id, 'date', v)} />
              <Mini label="Temp °F" value={r.temp} onChange={v => setRowTemp(r, v)} keyboard="numbers-and-punctuation" />
            </Row>
            <Row>
              <Mini label="Average fps" value={r.velocity} onChange={v => upd(r.id, 'velocity', v)} />
              <Mini label="SD" value={r.sd} onChange={v => upd(r.id, 'sd', v)} />
              <Mini label="Shots" value={r.n || ''} onChange={v => upd(r.id, 'n', v)} keyboard="number-pad" />
            </Row>
          </View>
        ) : (
          <View key={r.id} style={[styles.csRow, src === r.id && styles.csRowOn]}>
            <TouchableOpacity style={{ flex: 1 }} activeOpacity={0.6} onPress={() => pick(r)}>
              <Text style={styles.csDate}>{shortDate(r.date) || 'Undated'}{src === r.id ? '  · in use' : ''}</Text>
              <Text style={styles.csSub} numberOfLines={1}>
                {[r.velocity ? `${r.velocity} fps` : '', r.sd ? `SD ${r.sd}` : '', r.n ? `${r.n} shots` : ''].filter(Boolean).join(' · ') || 'No velocity'}
              </Text>
            </TouchableOpacity>
            <View style={[styles.tempBox, num(r.temp) == null && styles.tempBoxEmpty]}>
              <NumberBox style={styles.tempInput} value={r.temp} onChangeText={v => setRowTemp(r, v)}
                placeholder="Temp" placeholderTextColor={C.muted} keyboardType="numbers-and-punctuation" returnKeyType="done" selectTextOnFocus />
              <Text style={styles.tempUnit}>{filled.has(r.id) && r.temp ? '°F log' : '°F'}</Text>
            </View>
          </View>
        ))}
      </Section>

      <View style={{ height: 12 }} />
      <Note tone={ts ? (Math.abs(ts.fpsPerF) > 3 ? 'warn' : 'good') : 'info'}>
        {tempStatus}
        {ts ? (Math.abs(ts.fpsPerF) > 3 ? ' That is unusually high; check the session temperatures.' : ' It saves with the velocity.') : ''}
      </Note>

      {ts && pts.length >= 2 && (() => {
        const xy = pts.map(p => ({ x: p.tempF, y: p.velocity }));
        const xs = xy.map(p => p.x);
        const fit = [Math.min(...xs), Math.max(...xs)].map(x => ({ x, y: ts.refVelocity + ts.fpsPerF * (x - ts.refTempF) }));
        return (
          <View style={styles.chartCard}>
            <LineChart series={[{ points: xy, color: C.orange, line: false }, { points: fit, color: C.orange + '99', dots: false }]} xFormat={v => `${Math.round(v)}°`} />
            <Text style={styles.caption}>Session average velocity by temperature, with the fitted line.</Text>
          </View>
        );
      })()}

      <Text style={commonStyles.sectionTitle}>Muzzle velocity</Text>
      <Row>
        <Field label="Average (fps)" value={avg} onChange={setAvg} />
        <Field label="SD (fps)" value={sd} onChange={setSd} />
      </Row>
      <Row>
        <Field label="Shots" value={n} onChange={setN} keyboard="number-pad" />
        <Field label="Temp (°F)" value={temp} onChange={setTempBoth} keyboard="numbers-and-punctuation" />
      </Row>
      <Section style={{ marginTop: 4, marginBottom: 12 }}>
        <ToggleItem label="SD came from a Garmin" sub="Garmin divides by n, so it reads a little low. This corrects it." value={garminSd} onChange={setGarminSd} />
      </Section>

      {stats && conf && (
        <>
          <Row>
            <Stat label="Average" value={`${stats.mean.toFixed(0)} fps`} sub={`±${conf.meanPlusMinus90.toFixed(1)} fps, 90% sure`} />
            <Stat label="True SD" value={`${conf.sdLow90.toFixed(1)}–${conf.sdHigh90.toFixed(1)}`} sub={`measured ${stats.sd.toFixed(1)} fps`} />
          </Row>
          <View style={{ height: 10 }} />
          <Text style={commonStyles.label}>Planning distance (yd)</Text>
          <Chips items={['600', '800', '1000', '1200', '1500'].map(k => ({ key: k, label: k }))} selected={planYd} onSelect={setPlanYd} />
          <Note tone={stats.n >= needed ? 'good' : 'warn'}>
            {stats.n >= needed
              ? `${stats.n} shots is enough. ${needed} keep the average's error under half a click at ${plan} yd.`
              : `Shoot ${needed - stats.n} more. ${needed} shots keep the average's error under half a click at ${plan} yd.`}
          </Note>
          {table.length > 0 ? (
            <>
              <Table
                head={['Range', 'Vertical, 1 SD', 'Dope error']}
                rows={table.map(r => ({
                  cells: [`${r.rangeYd} yd`, `${r.vertical1SdIn.toFixed(1)} in`, `±${angle(r.dopeErr90Mil, unit)}`],
                  tone: r.rangeYd === plan ? 'pick' : undefined,
                }))}
                flex={[0.9, 1.1, 1.2]}
              />
              <Text style={styles.caption}>
                Vertical is what velocity spread alone adds to your groups; about 95% of shots land within twice it.
                Dope error is how far off your elevation could be because the true average isn't known exactly.
              </Text>
            </>
          ) : (
            <Note tone="warn">Add a BC to see what this costs at distance.</Note>
          )}
        </>
      )}

      <Button
        label={saving ? 'Saving…' : stats ? 'Save muzzle velocity' : dirty ? 'Save sessions' : 'Save muzzle velocity'}
        onPress={doSave} disabled={saving || (!stats && !dirty)}
      />
    </>
  );
}

function Mini({ label, value, onChange, keyboard = 'decimal-pad' }: {
  label: string; value: string; onChange: (v: string) => void; keyboard?: 'decimal-pad' | 'number-pad' | 'numbers-and-punctuation';
}) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={styles.miniLabel} numberOfLines={1}>{label}</Text>
      <NumberBox style={styles.miniInput} value={value} onChangeText={onChange} placeholder="—" placeholderTextColor={C.muted} keyboardType={keyboard}
        returnKeyType="done" selectTextOnFocus />
    </View>
  );
}

// ── step 2 ────────────────────────────────────────────────────────────────────
function BcStep({ profile, input, saving, onSave }: { profile: BallisticProfile; input: SolveInput; saving: boolean; onSave: SaveFn }) {
  const [dist,   setDist]   = useState('');
  const [v0,     setV0]     = useState('');
  const [v1,     setV1]     = useState('');
  const [n,      setN]      = useState('10');
  const [muzzle, setMuzzle] = useState<ParsedXero | null>(null);
  const [down,   setDown]   = useState<ParsedXero | null>(null);

  const plan = useMemo(() => bcRangePlan(input), [input]);
  const rec = plan.rows.find(r => r.distYd === plan.recommendedYd);
  useEffect(() => { if (!dist && plan.recommendedYd) setDist(String(plan.recommendedYd)); }, [plan.recommendedYd]);

  const pairs = useMemo(() => (muzzle && down ? pairShots(muzzle.shots, down.shots) : []), [muzzle, down]);
  useEffect(() => {
    if (pairs.length < 2) return;
    setN(String(pairs.length));
    setV0(mean(pairs.map(p => p[0])).toFixed(1));
    setV1(mean(pairs.map(p => p[1])).toFixed(1));
  }, [pairs]);

  const pickCsv = async (which: 'muzzle' | 'down') => {
    const res = await DocumentPicker.getDocumentAsync({
      copyToCacheDirectory: true,
      type: ['text/csv', 'text/comma-separated-values', 'public.comma-separated-values', '*/*'],
    });
    if (res.canceled || !res.assets?.length) return;
    try {
      const parsed = parseShotView(await new File(res.assets[0].uri).text());
      if (!parsed.shots.length) { Alert.alert('No shots found', 'Pick a Garmin ShotView CSV export.'); return; }
      const avg = mean(parsed.shots.map(s => s.speed)).toFixed(1);
      if (which === 'muzzle') { setMuzzle(parsed); setV0(avg); } else { setDown(parsed); setV1(avg); }
      setN(String(parsed.shots.length));
    } catch (e) {
      Alert.alert('Could not read file', String(e));
    }
  };

  const d = useDebounced({ dist, v0, v1, n }, 300);
  const result = useMemo(() => {
    const D = num(d.dist), a = num(d.v0), b = num(d.v1);
    if (!D || !a || !b) return null;
    let scatter: number | undefined;
    if (pairs.length >= 3) {
      const bcs = pairs.map(([p0, p1]) => solveBcFromVelocities(input, p0, p1, D)).filter((x): x is number => x != null);
      scatter = statsFromShots(bcs)?.sd;
    }
    const u = bcUncertainty(input, a, b, D, { shots: Math.max(1, Math.round(num(d.n) ?? 1)), bcScatterSd: scatter });
    if (!u) return { error: 'No BC matches these velocities. Check that the downrange velocity is lower and the distance is right.' };
    const mach = solveAt({ ...input, mv: a, projectile: { ...input.projectile, bc: u.bc } }, D)?.mach ?? 0;
    return { u, mach, D, perShot: scatter != null };
  }, [d, input, pairs]);

  const doSave = () => {
    if (!result || !('u' in result) || !result.u) return;
    const { u, D } = result;
    onSave(
      { ...profile, bc: Math.round(u.bc * 10000) / 10000, bcPublished: profile.bcPublished ?? profile.bc, bcMeasured: true },
      'bc', `BC ${profile.model} ${u.bc.toFixed(3)} ±${u.pct.toFixed(1)}% from ${D} yd`,
    );
  };

  return (
    <>
      <Text style={commonStyles.sectionTitle}>Where to put the second Garmin</Text>
      <Text style={styles.lead}>
        One Garmin at the muzzle, one downrange beside the bullet path. The velocity lost between them measures the BC directly.
      </Text>
      <Table
        head={['Distance', 'Lost', 'BC ±', 'Path']}
        rows={plan.rows.filter(r => r.distYd <= 600).map(r => ({
          cells: [`${r.distYd} yd`, `${r.dropFps.toFixed(0)} fps`, `${r.bcErrPct.toFixed(1)}%`, `${r.bulletPathIn.toFixed(0)} in`],
          tone: r.distYd === plan.recommendedYd ? 'pick' : r.mach < 1.2 ? 'warn' : undefined,
        }))}
        flex={[1.1, 1.1, 0.9, 0.9]}
      />
      {rec && (
        <Note tone="good">
          {`Use ${rec.distYd} yd: about ±${rec.bcErrPct.toFixed(1)}% with 10 shots, assuming each Garmin is good to ±0.1% and the distance to ±1 yd. Under 200 yd, chronograph error swamps the velocity loss.`}
        </Note>
      )}
      {rec && (
        <Note tone="warn">
          {`With your zero and nothing dialed, the bullet is ${Math.abs(rec.bulletPathIn).toFixed(0)} in below the line of sight at ${rec.distYd} yd. Set a target just past the unit and dial for it, keep the unit beside the bullet path behind angled steel, and confirm it registers with a test shot. A headwind or tailwind changes the result, so enter wind above.`}
        </Note>
      )}

      <Text style={commonStyles.sectionTitle}>Your data</Text>
      <Row>
        <Button label={muzzle ? `Muzzle: ${muzzle.shots.length} shots` : 'Muzzle CSV'} kind="secondary" onPress={() => pickCsv('muzzle')} />
        <Button label={down ? `Downrange: ${down.shots.length} shots` : 'Downrange CSV'} kind="secondary" onPress={() => pickCsv('down')} />
      </Row>
      {pairs.length > 0 && <Text style={styles.caption}>{pairs.length} shots paired by time. Per-shot BCs give the scatter.</Text>}
      <View style={{ height: 10 }} />
      <Row>
        <Field label="Distance to unit (yd)" value={dist} onChange={setDist} keyboard="number-pad" />
        <Field label="Shots" value={n} onChange={setN} keyboard="number-pad" />
      </Row>
      <Row>
        <Field label="Muzzle avg (fps)" value={v0} onChange={setV0} />
        <Field label="Downrange avg (fps)" value={v1} onChange={setV1} />
      </Row>

      {result && 'error' in result && <Note tone="warn">{result.error}</Note>}
      {result && 'u' in result && result.u && (
        <>
          <Row>
            <Stat label={`${profile.model} BC`} value={result.u.bc.toFixed(3)} sub={`±${result.u.sigma.toFixed(3)} (${result.u.pct.toFixed(1)}%)`} />
            <Stat label="vs current" value={`${signed((result.u.bc / profile.bc - 1) * 100, 1)}%`} sub={`current ${profile.bc.toFixed(3)}`} />
          </Row>
          <View style={{ height: 10 }} />
          <Text style={styles.caption}>
            {`Uncertainty from chronograph accuracy ±${result.u.fromChrono.toFixed(3)}, distance ±${result.u.fromDistance.toFixed(3)}`}
            {result.perShot ? `, shot-to-shot ±${result.u.fromScatter.toFixed(3)}.` : '.'}
          </Text>
          {result.mach < 1.2 && <Note tone="warn">The bullet is transonic at the downrange unit, so this BC mixes in transonic drag. Move the unit closer.</Note>}
        </>
      )}
      <Button label={saving ? 'Saving…' : 'Save BC'} onPress={doSave} disabled={saving || !result || !('u' in result)} />
    </>
  );
}

// ── step 3 ────────────────────────────────────────────────────────────────────
function DropStep({ profile, input, unit, saving, onSave }: {
  profile: BallisticProfile; input: SolveInput; unit: AngleUnit; saving: boolean; onSave: SaveFn;
}) {
  const [range,  setRange]  = useState('');
  const [dialed, setDialed] = useState('');
  const [offset, setOffset] = useState('0');
  const [shots,  setShots]  = useState('5');

  const plan = useMemo(() => dropTruingPlan(input, unit), [input, unit]);
  useEffect(() => { if (!range && plan.mvRangeYd) setRange(String(plan.mvRangeYd)); }, [plan.mvRangeYd]);
  const minUseful = plan.rows.find(r => r.fpsPerClick <= 15)?.rangeYd ?? null;
  const pickRow = plan.mvRangeYd != null ? Math.floor(plan.mvRangeYd / 100) * 100 : null;

  const d = useDebounced({ range, dialed, offset }, 300);
  const result = useMemo(() => {
    const R = num(d.range), dial = num(d.dialed);
    if (!R || dial == null) return null;
    return trueFromDrop(input, R, observedElevationMil(dial, unit, num(d.offset) ?? 0, R));
  }, [d, input, unit]);

  const doSave = () => {
    if (!result) return;
    if (result.kind === 'mv' && result.mvDelta != null) {
      const total = Math.round(((profile.mvDelta ?? 0) + result.mvDelta) * 10) / 10;
      onSave({ ...profile, mvDelta: total }, 'drop', `MV ${signed(result.mvDelta)} fps from ${result.rangeYd} yd (total ${signed(total)})`);
    } else if (result.kind === 'dsf' && result.dsf && result.node) {
      onSave({ ...profile, dsf: result.dsf }, 'drop', `Drag ×${result.node.factor.toFixed(3)} at Mach ${result.node.mach.toFixed(2)} from ${result.rangeYd} yd`);
    }
  };

  const hasCorrections = !!(profile.mvDelta || profile.dsf?.length);
  const tableRows: TableRow[] = plan.rows.map(r => ({
    cells: [`${r.rangeYd} yd`, r.mach.toFixed(2), angle(r.elevMil, unit), Number.isFinite(r.fpsPerClick) ? r.fpsPerClick.toFixed(0) : '—'],
    tone: r.rangeYd === pickRow ? 'pick' : r.mach < 1.0 ? 'bad' : r.mach < 1.2 ? 'warn' : undefined,
  }));

  return (
    <>
      <Text style={commonStyles.sectionTitle}>Where to shoot</Text>
      <Text style={styles.lead}>
        Shoot a group at long range with the predicted dope, then enter what actually centered it.
      </Text>
      <Note tone="good">
        {plan.mvRangeYd != null
          ? `True muzzle velocity at about ${plan.mvRangeYd} yd, the farthest this load stays clearly supersonic.`
          : 'This load goes transonic early; true velocity at the farthest supersonic distance you can shoot.'}
        {minUseful != null ? ` Closer than ${minUseful} yd one click is worth more than 15 fps, so a check there mostly catches scope tracking or zero errors.` : ''}
      </Note>
      {plan.transonicYd != null && (
        <Note>
          {`Transonic from ${plan.transonicYd} yd.${plan.dsfRangeYd != null ? ` After velocity is trued, true drag around ${plan.dsfRangeYd} yd (Mach 1.0).` : ''}`}
        </Note>
      )}
      <Table head={['Range', 'Mach', 'Elevation', 'fps/click']} rows={tableRows} flex={[1, 0.8, 1.3, 0.9]} />

      <Text style={commonStyles.sectionTitle}>What you shot</Text>
      <Row>
        <Field label="Range (yd)" value={range} onChange={setRange} keyboard="number-pad" />
        <Field label={`Dialed (${unit === 'mil' ? 'mil' : 'MOA'})`} value={dialed} onChange={setDialed} />
      </Row>
      <Row>
        <Field label="Group center vs aim (in)" value={offset} onChange={setOffset} hint="+ high, − low" keyboard="numbers-and-punctuation" />
        <Field label="Shots in group" value={shots} onChange={setShots} keyboard="number-pad" />
      </Row>
      {(num(shots) ?? 0) < 3 && <Note tone="warn">Use the center of at least 3 shots; 5 is better.</Note>}

      {result && (
        <>
          <Row>
            <Stat label="Calculated" value={angle(result.predictedMil, unit)} />
            <Stat label="Observed" value={angle(result.observedMil, unit)} sub={`${signed(fromMil(result.residualMil, unit), 2)} difference`} />
          </Row>
          <View style={{ height: 10 }} />
          {result.kind === 'mv' && result.mvDelta != null && (
            <Note>{`Still supersonic here (Mach ${result.mach.toFixed(2)}), so this trues muzzle velocity: ${signed(result.mvDelta)} fps.`}</Note>
          )}
          {result.kind === 'dsf' && result.node && (
            <Note>{`Transonic here (Mach ${result.mach.toFixed(2)}), so this trues drag: ×${result.node.factor.toFixed(3)} at Mach ${result.node.mach.toFixed(2)}.`}</Note>
          )}
          {result.kind === 'dsf' && !profile.mvDelta && plan.mvRangeYd != null && (
            <Note tone="warn">{`True velocity at about ${plan.mvRangeYd} yd first, or the drag factor absorbs velocity error.`}</Note>
          )}
          {result.warnings.map(w => <Note key={w} tone="warn">{w}</Note>)}
        </>
      )}
      <Button label={saving ? 'Saving…' : 'Save correction'} onPress={doSave}
        disabled={saving || !result || (result.kind === 'mv' ? result.mvDelta == null : !result.node)} />

      {hasCorrections && (
        <>
          <Note>
            {`Saved: ${[profile.mvDelta ? `MV ${signed(profile.mvDelta)} fps` : '', ...(profile.dsf ?? []).map(p => `drag ×${p.factor.toFixed(3)} at Mach ${p.mach.toFixed(2)}`)].filter(Boolean).join(', ')}.`}
          </Note>
          <Button label="Clear long-range corrections" kind="danger" disabled={saving}
            onPress={() => onSave({ ...profile, mvDelta: undefined, dsf: undefined }, 'reset', 'Cleared long-range corrections')} />
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  profileTitle: { color: C.text, fontSize: 19, fontFamily: F.bold },
  profileRifle: { color: C.accent, fontSize: 15, fontFamily: F.semibold, marginTop: 2 },
  profileText:  { fontFamily: F.regular, color: C.textSoft, fontSize: 14, marginTop: 6, lineHeight: 20 },
  lead:         { fontFamily: F.regular, color: C.textSoft, fontSize: 15, lineHeight: 21, marginBottom: 10, marginHorizontal: 4 },
  caption:      { fontFamily: F.regular, color: C.muted, fontSize: 13, lineHeight: 18, marginBottom: 10, marginHorizontal: 4 },
  logRow:       { flexDirection: 'row', gap: 12 },
  logNext:      { marginTop: 10, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  logDate:      { fontFamily: F.numMedium, color: C.textSoft, fontSize: 14, width: 58 },
  log:          { fontFamily: F.regular, color: C.text, fontSize: 14, lineHeight: 20, flex: 1 },
  chartCard:    { backgroundColor: C.card, borderRadius: R.lg, padding: 12, marginTop: 12, marginBottom: 4 },
  csEmpty:      { padding: 16 },
  csRow:        { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 11, minHeight: 60 },
  csRowOn:      { backgroundColor: alpha(C.accent, 0.1) },
  csDate:       { fontFamily: F.semibold, fontSize: 17, color: C.text },
  csSub:        { fontFamily: F.numMedium, fontSize: 14, color: C.textSoft, marginTop: 2 },
  csNew:        { padding: 14 },
  csNewHead:    { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  tempBox:      { flexDirection: 'row', alignItems: 'center', backgroundColor: C.surface, borderRadius: R.md, paddingHorizontal: 10, minHeight: 44 },
  tempBoxEmpty: { borderWidth: 1, borderColor: alpha(C.accent, 0.5) },
  tempInput:    { fontFamily: F.numBold, fontSize: 20, color: C.text, width: 54, textAlign: 'right', paddingVertical: 8, paddingHorizontal: 0, fontVariant: ['tabular-nums'] },
  tempUnit:     { fontFamily: F.regular, fontSize: 13, color: C.muted, marginLeft: 4, minWidth: 18 },
  miniLabel:    { fontFamily: F.regular, fontSize: 12, color: C.textSoft, marginBottom: 4, marginTop: 6 },
  miniInput:    { fontFamily: F.numMedium, backgroundColor: C.surface, borderRadius: R.sm, color: C.text, fontSize: 17, paddingVertical: 9, paddingHorizontal: 10, minHeight: 42, fontVariant: ['tabular-nums'] },
});
