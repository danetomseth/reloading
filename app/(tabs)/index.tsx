import { useState, useCallback, useMemo } from 'react';
import { View, Text, ScrollView, TouchableOpacity, RefreshControl, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { db, Rifle, Load, Session } from '../../lib/supabase';
import { cachedList, syncNow } from '../../lib/cache';
import { SyncStatus } from '../../components/SyncStatus';
import { C, Type, commonStyles, statusColor, F, R, HIT, alpha } from '../../lib/theme';
import { Item, QuickActions, Section } from '../../components/Form';
import { assignCodes, belongsTo, planUpgrade, rifleOf } from '../../lib/loadIds';
import { headline, monthlyTotals, pickBest, recipe, shortDate } from '../../lib/metrics';
import { num } from '../../lib/ballisticProfile';
import { ColumnChart } from '../../components/Chart';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export default function Home() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [rifles,   setRifles]   = useState<Rifle[]>([]);
  const [loads,    setLoads]    = useState<Load[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading,  setLoading]  = useState(true);
  const [refresh,  setRefresh]  = useState(false);

  const fetchAll = useCallback(async () => {
    const [r, l, s] = await Promise.all([
      cachedList<Rifle>('rifles', db.rifles.getAll()),
      cachedList<Load>('loads', db.loads.getAll()),
      cachedList<Session>('sessions', db.sessions.getAll()),
    ]);
    setRifles(r);
    setLoads(l);
    setSessions(s);
    setLoading(false);
    setRefresh(false);
  }, []);

  useFocusEffect(useCallback(() => { fetchAll(); }, [fetchAll]));

  const plan = useMemo(() => planUpgrade(rifles, loads, assignCodes(rifles)), [rifles, loads]);
  const best = useMemo(() => rifles.map(r => {
    const mine = loads.filter(l => belongsTo(l, r));
    return { rifle: r, count: mine.length, load: pickBest(mine) };
  }), [rifles, loads]);
  const activity = useMemo(() => {
    const rounds = monthlyTotals(sessions, s => s.date, s => num(s.rounds_fired) ?? 0);
    const anyRounds = rounds.some(m => m.value > 0);
    return { anyRounds, months: anyRounds ? rounds : monthlyTotals(sessions, s => s.date, () => 1) };
  }, [sessions]);
  const recent = useMemo(() => [...sessions].sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 4), [sessions]);

  if (loading) return <View style={commonStyles.center}><ActivityIndicator color={C.accent} size="large" /></View>;

  const pending = plan.pending + plan.unlinked.length;
  const go = (path: string) => router.push(path as any);
  const fresh = rifles.length === 0 && loads.length === 0 && sessions.length === 0;

  return (
    <ScrollView
      style={commonStyles.screen}
      contentContainerStyle={[st.content, { paddingTop: insets.top + 12 }]}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refresh} onRefresh={async () => { setRefresh(true); await syncNow(); fetchAll(); }} tintColor={C.accent} />}
    >
      <View style={st.titleRow}>
        <View style={{ flex: 1 }}>
          <Text style={Type.display}>LRS Tracker</Text>
          <Text style={[Type.sub, { marginTop: 2 }]}>
            {fresh ? 'Your rifles, loads and range days in one place.' : `${plural(rifles.length, 'rifle')} · ${plural(loads.length, 'load')} · ${plural(sessions.length, 'session')}`}
          </Text>
        </View>
        <TouchableOpacity style={st.gear} onPress={() => go('/settings')} hitSlop={HIT} accessibilityRole="button" accessibilityLabel="Settings">
          <Ionicons name="settings-outline" size={23} color={C.accent} />
        </TouchableOpacity>
      </View>
      <SyncStatus style={{ marginTop: 12 }} />

      <QuickActions style={{ marginTop: 20 }} actions={[
        { icon: 'clipboard', label: 'Log session', onPress: () => go('/session/new') },
        { icon: 'add-circle', label: 'New load', onPress: () => go('/load/new') },
        { icon: 'cloud-download', label: 'Import chrono', onPress: () => go('/import') },
      ]} />

      {pending > 0 && (
        <TouchableOpacity style={st.banner} onPress={() => go('/load-ids')} activeOpacity={0.7}>
          <Ionicons name="pricetags-outline" size={20} color={C.orange} />
          <View style={{ flex: 1 }}>
            <Text style={st.bannerTitle}>Switch to per-rifle load IDs</Text>
            <Text style={st.bannerText}>{plural(pending, 'load')} to update. Old IDs stay attached.</Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={C.muted} />
        </TouchableOpacity>
      )}

      {fresh ? (
        <Section large title="Get started">
          <Item icon="locate" tint={C.accent} label="Add your first rifle" sub="Caliber, barrel and scope. Everything else hangs off it." onPress={() => go('/rifle/new')} />
          <Item icon="layers" tint={C.teal} label="Then add a load" sub="Bullet, powder and charge, with velocity when you have it." onPress={() => go('/load/new')} />
          <Item icon="speedometer" tint={C.green} label="Get dope on the Range tab" sub="Elevation and wind for the rifle in your hands." onPress={() => go('/range')} />
        </Section>
      ) : (
        <Section large title="Best load per rifle" action={rifles.length ? 'All rifles' : undefined} onAction={() => go('/(tabs)/rifles')}>
          {best.length === 0
            ? <Item icon="add" tone="accent" label="Add your first rifle" onPress={() => go('/rifle/new')} />
            : best.map(({ rifle, count, load }) => (
              <Item
                key={rifle.id}
                dot={load ? statusColor(load.status) : C.border}
                label={rifle.name}
                sub={load ? `${load.load_id || 'No ID'} · ${recipe(load) || load.status}` : count ? plural(count, 'load') : 'No loads yet'}
                value={load ? headline(load) : ''}
                onPress={() => go(load ? `/load/${load.id}` : `/rifle/${rifle.id}`)}
              />
            ))}
        </Section>
      )}

      {sessions.length > 0 && activity.months.some(m => m.value > 0) && (
        <Section large title={activity.anyRounds ? 'Rounds fired' : 'Range sessions'} plain footer="Last six months, from your field log.">
          <ColumnChart items={activity.months} />
        </Section>
      )}

      {recent.length > 0 && (
        <Section large title="Recent sessions" action="Field log" onAction={() => go('/(tabs)/fieldlog')}>
          {recent.map(s => {
            const load = loads.find(l => l.id === s.load_id);
            return (
              <Item
                key={s.id}
                label={`${shortDate(s.date)} · ${rifleOf(s, rifles)?.name ?? s.rifle ?? 'Session'}`}
                sub={[load?.load_id, s.location, s.distance ? `${s.distance} yd` : ''].filter(Boolean).join(' · ') || undefined}
                value={s.group_size ? `${s.group_size}"` : ''}
                onPress={() => go(`/session/${s.id}`)}
              />
            );
          })}
        </Section>
      )}

      <Section large title="Tools">
        <Item icon="options" tint={C.accent} label="Ballistic solver" sub="Dope tables, range cards and hit odds" onPress={() => go('/solver')} />
        <Item icon="book" tint={C.teal} label="Published load data" sub="Start and max charges from the makers" onPress={() => go('/load-data')} />
        <Item icon="cloud-download" tint={C.green} label="Import Garmin chronograph files" onPress={() => go('/import')} />
        <Item icon="settings-sharp" tint={C.textSoft} label="Settings" sub="Appearance, Kestrel, account and app version" onPress={() => go('/settings')} />
      </Section>
    </ScrollView>
  );
}

const st = StyleSheet.create({
  content:     { paddingHorizontal: 16, paddingBottom: 40 },
  titleRow:    { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  gear:        { width: 44, height: 44, borderRadius: 22, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  banner:      { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: alpha(C.orange, 0.12), borderRadius: R.lg, padding: 14, marginTop: 18 },
  bannerTitle: { color: C.text, fontFamily: F.bold, fontSize: 16 },
  bannerText:  { fontFamily: F.regular, color: C.textSoft, fontSize: 14, marginTop: 2 },
});
