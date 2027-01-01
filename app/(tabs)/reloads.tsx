import { useState, useCallback, useMemo } from 'react';
import { View, Text, ScrollView, TouchableOpacity, RefreshControl, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter, useFocusEffect, Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { db, Load, Rifle, Group, parseLoadIds } from '../../lib/supabase';
import { cachedList } from '../../lib/cache';
import { C, commonStyles, F, R, alpha } from '../../lib/theme';
import { Chips, EmptyState, HeaderButton, Item, SearchBox, Section, Segment } from '../../components/Form';
import { LoadRow } from '../../components/LoadRow';
import { allIds, assignCodes, belongsTo, parseLoadId, planUpgrade, rifleOf } from '../../lib/loadIds';

type Mode = 'loads' | 'groups';

const newestFirst = (a: Load, b: Load) => (parseLoadId(b.load_id)?.seq ?? 0) - (parseLoadId(a.load_id)?.seq ?? 0);

export default function Reloads() {
  const router = useRouter();
  const [mode,     setMode]     = useState<Mode>('loads');
  const [loads,    setLoads]    = useState<Load[]>([]);
  const [rifles,   setRifles]   = useState<Rifle[]>([]);
  const [groups,   setGroups]   = useState<Group[]>([]);
  const [loading,  setLoading]  = useState(true);
  const [refresh,  setRefresh]  = useState(false);
  const [filter,   setFilter]   = useState('');
  const [rifleSel, setRifleSel] = useState('');

  const fetch = async () => {
    const [l, r, g] = await Promise.all([
      cachedList<Load>('loads', db.loads.getAll()),
      cachedList<Rifle>('rifles', db.rifles.getAll()),
      cachedList<Group>('groups', db.groups.getAll()),
    ]);
    setLoads(l);
    setRifles(r);
    setGroups(g);
    setLoading(false);
    setRefresh(false);
  };

  useFocusEffect(useCallback(() => { fetch(); }, []));

  const plan = useMemo(() => planUpgrade(rifles, loads, assignCodes(rifles)), [rifles, loads]);
  const sel = rifles.find(r => r.id === rifleSel);
  const q = filter.trim().toLowerCase();

  const filteredLoads = useMemo(() => loads
    .filter(l => !sel || belongsTo(l, sel))
    .filter(l => !q || [...allIds(l), l.rifle, l.bullet, l.powder, l.status, l.maker, l.product, l.kind === 'factory' ? 'factory' : ''].some(v => (v || '').toLowerCase().includes(q))),
  [loads, sel, q]);

  // one section per rifle, newest load first; loads without a rifle come last
  const sections = useMemo(() => {
    const out: { key: string; rifle?: Rifle; title: string; loads: Load[] }[] = [];
    const taken = new Set<string>();
    for (const r of rifles) {
      const mine = filteredLoads.filter(l => belongsTo(l, r) && !taken.has(l.id));
      mine.forEach(l => taken.add(l.id));
      if (mine.length) out.push({ key: r.id, rifle: r, title: r.name, loads: mine.sort(newestFirst) });
    }
    const rest = filteredLoads.filter(l => !taken.has(l.id));
    if (rest.length) out.push({ key: 'none', title: 'No rifle', loads: rest });
    return out;
  }, [rifles, filteredLoads]);
  const filteredGroups = groups.filter(g => !q || (g.name || '').toLowerCase().includes(q));

  if (loading) return <View style={commonStyles.center}><ActivityIndicator color={C.accent} size="large" /></View>;

  const go = (path: string) => router.push(path as any);
  const newPath = mode === 'groups' ? '/group/new' : sel ? `/load/new?rifle=${sel.id}` : '/load/new';
  const pending = [
    plan.pending ? `${plan.pending} to renumber` : '',
    plan.unlinked.length ? `${plan.unlinked.length} without a rifle` : '',
  ].filter(Boolean).join(', ');

  return (
    <View style={commonStyles.screen}>
      <Tabs.Screen options={{ headerRight: () => <HeaderButton icon="add" inset onPress={() => go(newPath)} /> }} />
      <View style={st.top}>
        <Segment
          options={[{ value: 'loads', label: `Loads ${loads.length}` }, { value: 'groups', label: `Groups ${groups.length}` }]}
          value={mode} onChange={setMode}
        />
        <SearchBox value={filter} onChange={setFilter} style={{ marginBottom: 12 }}
          placeholder={mode === 'loads' ? 'Search IDs, bullets, powders' : 'Search groups'} />
        {mode === 'loads' && rifles.length > 1 && (
          <Chips
            items={[{ key: '', label: 'All rifles' }, ...rifles.map(r => ({ key: r.id, label: r.name }))]}
            selected={rifleSel} onSelect={k => setRifleSel(k === rifleSel ? '' : k)}
          />
        )}
      </View>

      <ScrollView
        contentContainerStyle={[commonStyles.content, { paddingTop: 4 }]}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        refreshControl={<RefreshControl refreshing={refresh} onRefresh={() => { setRefresh(true); fetch(); }} tintColor={C.accent} />}
      >
        {mode === 'loads' ? (
          <>
            {pending !== '' && (
              <TouchableOpacity style={st.banner} onPress={() => go('/load-ids')} activeOpacity={0.7}>
                <Ionicons name="pricetags-outline" size={20} color={C.orange} />
                <View style={{ flex: 1 }}>
                  <Text style={st.bannerTitle}>Switch to per-rifle load IDs</Text>
                  <Text style={st.bannerText}>{pending}. Old IDs stay attached.</Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={C.muted} />
              </TouchableOpacity>
            )}
            {filteredLoads.length === 0 ? (
              <EmptyState
                icon="layers-outline"
                title={filter ? 'No matches' : sel ? `No loads for ${sel.name} yet` : 'No loads yet'}
                body={filter ? 'Search covers current and old IDs, bullets, powders, ammo makers and status.' : 'Each load gets an ID from its rifle, like 25CM-001.'}
                action={filter ? undefined : 'New load'} onAction={() => go(newPath)}
              />
            ) : sections.map((sec, i) => (
              <Section key={sec.key} title={sel ? undefined : sec.title} style={i === 0 ? { marginTop: sel ? 0 : 6 } : undefined}
                action={sec.rifle && !sel ? 'New load' : undefined} onAction={() => go(`/load/new?rifle=${sec.rifle?.id ?? ''}`)}>
                {sec.loads.map(l => (
                  <LoadRow key={l.id} load={l} prefix={sec.rifle ? undefined : (l.rifle || undefined)} onPress={() => go(`/load/${l.id}`)} />
                ))}
              </Section>
            ))}
            {!filter ? (
              <Section>
                <Item icon="book-outline" tint={C.purple} label="Published load data" sub="Start and max charges from the makers, for range checks"
                  onPress={() => go('/load-data')} />
              </Section>
            ) : null}
          </>
        ) : filteredGroups.length === 0 ? (
          <EmptyState
            icon="folder-open-outline"
            title={filter ? 'No matches' : 'No groups yet'}
            body="Groups collect loads across rifles, like a powder test or a match lineup."
            action={filter ? undefined : 'New group'} onAction={() => go('/group/new')}
          />
        ) : (
          <Section style={{ marginTop: 0 }}>
            {filteredGroups.map(g => {
              const ids = new Set(parseLoadIds(g.load_ids));
              const names = [...new Set(loads.filter(l => ids.has(l.id)).map(m => rifleOf(m, rifles)?.name ?? m.rifle).filter(Boolean))];
              return (
                <Item
                  key={g.id}
                  icon="folder-open-outline" tint={C.accent}
                  label={g.name || 'Untitled group'}
                  sub={g.notes || names.slice(0, 3).join(', ') || undefined}
                  value={`${ids.size} load${ids.size === 1 ? '' : 's'}`}
                  onPress={() => go(`/group/${g.id}`)}
                />
              );
            })}
          </Section>
        )}
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  top:         { paddingHorizontal: 16, paddingTop: 8 },
  banner:      { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: alpha(C.orange, 0.12), borderRadius: R.lg, padding: 14, marginBottom: 8 },
  bannerTitle: { color: C.text, fontFamily: F.bold, fontSize: 16 },
  bannerText:  { fontFamily: F.regular, color: C.textSoft, fontSize: 14, marginTop: 2 },
});
