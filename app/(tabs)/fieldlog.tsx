import { useState, useCallback, useMemo } from 'react';
import { View, Text, ScrollView, RefreshControl, ActivityIndicator, StyleSheet, TouchableOpacity } from 'react-native';
import { useRouter, useFocusEffect, Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { db, Session, Rifle, Load } from '../../lib/supabase';
import { cachedList } from '../../lib/cache';
import { C, F, R, commonStyles } from '../../lib/theme';
import { Chips, EmptyState, HeaderButton, Section } from '../../components/Form';
import { belongsTo, rifleOf } from '../../lib/loadIds';
import { monthLabel, parseDate } from '../../lib/metrics';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function FieldLog() {
  const router = useRouter();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [rifles,   setRifles]   = useState<Rifle[]>([]);
  const [loads,    setLoads]    = useState<Load[]>([]);
  const [loading,  setLoading]  = useState(true);
  const [refresh,  setRefresh]  = useState(false);
  const [rifleSel, setRifleSel] = useState('');

  const fetch = async () => {
    const [s, r, l] = await Promise.all([
      cachedList<Session>('sessions', db.sessions.getAll()),
      cachedList<Rifle>('rifles', db.rifles.getAll()),
      cachedList<Load>('loads', db.loads.getAll()),
    ]);
    setSessions(s);
    setRifles(r);
    setLoads(l);
    setLoading(false);
    setRefresh(false);
  };

  useFocusEffect(useCallback(() => { fetch(); }, []));

  // only rifles that have sessions are worth a filter chip
  const used = useMemo(() => rifles.filter(r => sessions.some(s => belongsTo(s, r))), [rifles, sessions]);
  const sel = used.find(r => r.id === rifleSel);

  const months = useMemo(() => {
    const sorted = [...sessions]
      .filter(s => !sel || belongsTo(s, sel))
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created_at || '').localeCompare(a.created_at || ''));
    const map = new Map<string, Session[]>();
    for (const s of sorted) {
      const k = monthLabel(s.date);
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(s);
    }
    return [...map.entries()];
  }, [sessions, sel]);

  if (loading) return <View style={commonStyles.center}><ActivityIndicator color={C.accent} size="large" /></View>;

  const add = () => router.push((sel ? `/session/new?rifle=${sel.id}` : '/session/new') as any);

  return (
    <View style={commonStyles.screen}>
      <Tabs.Screen options={{ headerRight: () => <HeaderButton icon="add" inset onPress={add} /> }} />
      {used.length > 1 && (
        <View style={st.top}>
          <Chips
            items={[{ key: '', label: 'All rifles' }, ...used.map(r => ({ key: r.id, label: r.name }))]}
            selected={sel ? sel.id : ''} onSelect={k => setRifleSel(k === rifleSel ? '' : k)}
          />
        </View>
      )}
      <ScrollView
        contentContainerStyle={[commonStyles.content, { paddingTop: 4 }]}
        refreshControl={<RefreshControl refreshing={refresh} onRefresh={() => { setRefresh(true); fetch(); }} tintColor={C.accent} />}
      >
        {sessions.length === 0 ? (
          <EmptyState icon="clipboard-outline" title="No range sessions yet"
            body="Log the conditions, your dope and your groups each time you shoot. The calculated drops fill in from the load."
            action="Log a session" onAction={add} />
        ) : months.map(([month, list], gi) => (
          <Section key={month} title={month} style={gi === 0 ? { marginTop: 6 } : undefined}>
            {list.map(s => {
              const load = loads.find(l => l.id === s.load_id);
              const d = parseDate(s.date);
              const cond = [s.temp ? `${s.temp}°F` : '', s.wind_speed ? `${s.wind_speed} mph` : ''].filter(Boolean).join(', ');
              const name = rifleOf(s, rifles)?.name ?? s.rifle ?? 'Session';
              const sub = [load?.load_id, s.location, cond].filter(Boolean).join(' · ');
              return (
                <TouchableOpacity key={s.id} activeOpacity={0.6} onPress={() => router.push(`/session/${s.id}` as any)}
                  accessibilityRole="button" accessibilityLabel={`${name}, ${s.date}`}>
                  <View style={st.row}>
                    <View style={st.date}>
                      <Text style={st.day}>{d ? d.getDate() : '?'}</Text>
                      <Text style={st.dow}>{d ? WEEKDAYS[d.getDay()] : ''}</Text>
                    </View>
                    <View style={st.main}>
                      <Text style={st.title} numberOfLines={1}>{name}</Text>
                      {sub ? <Text style={st.sub} numberOfLines={2}>{sub}</Text> : null}
                    </View>
                    <View style={st.side}>
                      {s.distance ? <Text style={st.value} numberOfLines={1}>{s.distance} yd</Text> : null}
                      {s.group_size ? <Text style={st.small} numberOfLines={1}>{s.group_size}" group</Text>
                        : s.rounds_fired ? <Text style={st.small} numberOfLines={1}>{s.rounds_fired} rds</Text> : null}
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={C.muted} style={{ marginLeft: 6 }} />
                  </View>
                </TouchableOpacity>
              );
            })}
          </Section>
        ))}
        {sessions.length > 0 && months.length === 0 ? (
          <EmptyState compact icon="clipboard-outline" title={`No sessions for ${sel?.name ?? 'this rifle'} yet`} action="Log a session" onAction={add} />
        ) : null}
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  top:   { paddingHorizontal: 16, paddingTop: 8 },
  row:   { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 11, minHeight: 64 },
  date:  { width: 44, height: 44, borderRadius: R.md, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  day:   { fontFamily: F.numBold, fontSize: 18, color: C.text, lineHeight: 21, fontVariant: ['tabular-nums'] },
  dow:   { fontFamily: F.medium, fontSize: 11, color: C.textSoft, lineHeight: 13 },
  main:  { flex: 1, minWidth: 0 },
  title: { fontFamily: F.medium, fontSize: 17, color: C.text },
  sub:   { fontFamily: F.regular, fontSize: 14, color: C.textSoft, marginTop: 2, lineHeight: 19 },
  side:  { alignItems: 'flex-end', marginLeft: 10 },
  value: { fontFamily: F.numMedium, fontSize: 16, color: C.text, fontVariant: ['tabular-nums'] },
  small: { fontFamily: F.regular, fontSize: 12, color: C.textSoft, marginTop: 2 },
});
