import { useState, useCallback, useMemo } from 'react';
import { View, Text, ScrollView, RefreshControl, ActivityIndicator, TouchableOpacity, StyleSheet, Image } from 'react-native';
import { useRouter, useFocusEffect, Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { db, Rifle, Load } from '../../lib/supabase';
import { cachedList } from '../../lib/cache';
import { C, F, R, alpha, commonStyles } from '../../lib/theme';
import { EmptyState, HeaderButton, SearchBox } from '../../components/Form';
import { assignCodes, belongsTo } from '../../lib/loadIds';
import { headline, pickBest } from '../../lib/metrics';
import { groupByCaliber } from '../../lib/calibers';
import { useRiflePhoto } from '../../lib/riflePhotos';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function Thumb({ path }: { path?: string | null }) {
  const uri = useRiflePhoto(path, 'thumb');
  return (
    <View style={st.thumb}>
      {uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : <Ionicons name="image-outline" size={20} color={C.muted} />}
    </View>
  );
}

// Every rifle on one list, so each is a single tap away. Rifles in the same
// caliber sit together.
export default function Rifles() {
  const router = useRouter();
  const [rifles,  setRifles]  = useState<Rifle[]>([]);
  const [loads,   setLoads]   = useState<Load[]>([]);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(false);
  const [q,       setQ]       = useState('');

  const fetch = async () => {
    const [r, l] = await Promise.all([
      cachedList<Rifle>('rifles', db.rifles.getAll()),
      cachedList<Load>('loads', db.loads.getAll()),
    ]);
    setRifles(r);
    setLoads(l);
    setLoading(false);
    setRefresh(false);
  };
  useFocusEffect(useCallback(() => { fetch(); }, []));

  const codes = useMemo(() => assignCodes(rifles), [rifles]);
  const anyPhoto = rifles.some(r => !!r.photo);
  const ordered = useMemo(() => groupByCaliber(rifles).flatMap(g => g.rifles.map(r => ({ rifle: r, caliber: g.label }))), [rifles]);

  if (loading) return <View style={commonStyles.center}><ActivityIndicator color={C.accent} size="large" /></View>;

  const needle = q.trim().toLowerCase();
  const shown = needle
    ? ordered.filter(({ rifle: r, caliber }) => `${r.name} ${r.caliber ?? ''} ${caliber} ${codes[r.id] ?? ''}`.toLowerCase().includes(needle))
    : ordered;
  const add = () => router.push('/rifle/new' as any);

  return (
    <View style={commonStyles.screen}>
      <Tabs.Screen options={{ headerRight: () => <HeaderButton icon="add" inset onPress={add} /> }} />
      <ScrollView
        contentContainerStyle={[commonStyles.content, { paddingTop: 8 }]}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        refreshControl={<RefreshControl refreshing={refresh} onRefresh={() => { setRefresh(true); fetch(); }} tintColor={C.accent} />}
      >
        {rifles.length === 0 ? (
          <EmptyState icon="locate-outline" title="No rifles yet" body="Add a rifle and its loads get numbered automatically."
            action="Add a rifle" onAction={add} />
        ) : (
          <>
            {rifles.length > 8 ? <SearchBox value={q} onChange={setQ} placeholder="Search rifles" style={{ marginBottom: 12 }} /> : null}
            <View style={st.list}>
              {shown.map(({ rifle: r, caliber }, i) => {
                const mine = loads.filter(l => belongsTo(l, r));
                const best = pickBest(mine);
                const bestText = best ? headline(best) : '';
                const showCaliber = !!caliber && !r.name.toLowerCase().includes(caliber.toLowerCase());
                return (
                  <TouchableOpacity key={r.id} activeOpacity={0.6} onPress={() => router.push(`/rifle/${r.id}` as any)}
                    accessibilityRole="button" accessibilityLabel={`${r.name}, ${plural(mine.length, 'load')}`}>
                    {i > 0 && <View style={[st.sep, anyPhoto && { marginLeft: 82 }]} />}
                    <View style={st.row}>
                      {anyPhoto && <Thumb path={r.photo} />}
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={st.rowTitle} numberOfLines={1}>{r.name}</Text>
                        <Text style={st.rowSub} numberOfLines={1}>
                          {[showCaliber ? caliber : '', mine.length ? plural(mine.length, 'load') : 'No loads yet', bestText ? `best ${bestText}` : ''].filter(Boolean).join(' · ')}
                        </Text>
                      </View>
                      {codes[r.id] ? <View style={st.code}><Text style={st.codeText}>{codes[r.id]}</Text></View> : null}
                      <Ionicons name="chevron-forward" size={16} color={C.muted} />
                    </View>
                  </TouchableOpacity>
                );
              })}
              {shown.length === 0 ? <Text style={st.none}>No rifle matches that search.</Text> : null}
            </View>
            <TouchableOpacity style={st.add} activeOpacity={0.6} onPress={add} accessibilityRole="button">
              <Ionicons name="add-circle" size={22} color={C.accent} />
              <Text style={st.addText}>Add a rifle</Text>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  list:     { backgroundColor: C.card, borderRadius: R.lg, overflow: 'hidden' },
  sep:      { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: 16 },
  row:      { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 13, minHeight: 68 },
  rowTitle: { fontFamily: F.semibold, fontSize: 18, color: C.text },
  rowSub:   { fontFamily: F.regular, fontSize: 14, color: C.textSoft, marginTop: 3 },
  code:     { backgroundColor: alpha(C.accent, 0.14), borderRadius: 7, paddingHorizontal: 8, paddingVertical: 3 },
  codeText: { fontFamily: F.numMedium, fontSize: 13, color: C.accent, letterSpacing: 0.4 },
  thumb:    { width: 54, height: 54, borderRadius: 11, overflow: 'hidden', backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  none:     { fontFamily: F.regular, fontSize: 15, color: C.textSoft, textAlign: 'center', paddingVertical: 24 },
  add:      { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 50, marginTop: 12 },
  addText:  { fontFamily: F.semibold, fontSize: 16, color: C.accent },
});
