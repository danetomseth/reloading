// Published load data you've copied from the makers, by cartridge, plus the
// combinations your loads use that don't have data yet.
import { useCallback, useMemo, useState } from 'react';
import { View, Text, ScrollView, ActivityIndicator, Linking, RefreshControl } from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { db, Load, PublishedLoad, Rifle } from '../../lib/supabase';
import { cachedList } from '../../lib/cache';
import { C, Type, commonStyles } from '../../lib/theme';
import { EmptyState, HeaderButton, Item, Note, Section } from '../../components/Form';
import { rifleOf } from '../../lib/loadIds';
import { MIGRATION_LOAD_DATA, SOURCES, bulletKey, cartKey, findPublished, isMissingTable, loadCartridge, powderKey } from '../../lib/loadData';
import { parseCartridge } from '../../lib/calibers';


export default function LoadDataScreen() {
  const router = useRouter();
  const [rows,    setRows]    = useState<PublishedLoad[]>([]);
  const [rifles,  setRifles]  = useState<Rifle[]>([]);
  const [loads,   setLoads]   = useState<Load[]>([]);
  const [missing, setMissing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(false);

  const fetch = useCallback(async () => {
    try {
      const { error } = await db.loadData.getAll();
      setMissing(!!error && isMissingTable(error.message));
    } catch { /* offline: use the cache */ }
    const [d, rs, ls] = await Promise.all([
      cachedList<PublishedLoad>('load_data', db.loadData.getAll()),
      cachedList<Rifle>('rifles', db.rifles.getAll()),
      cachedList<Load>('loads', db.loads.getAll()),
    ]);
    setRows(d); setRifles(rs); setLoads(ls);
    setLoading(false); setRefresh(false);
  }, []);
  useFocusEffect(useCallback(() => { fetch(); }, [fetch]));

  const byCart = useMemo(() => {
    const m = new Map<string, { label: string; rows: PublishedLoad[] }>();
    for (const r of rows) {
      const k = cartKey(r.cartridge) || 'other';
      if (!m.has(k)) m.set(k, { label: parseCartridge(r.cartridge)?.label ?? (r.cartridge || 'Other'), rows: [] });
      m.get(k)!.rows.push(r);
    }
    for (const g of m.values()) g.rows.sort((a, b) => (Number(a.bullet_wt) || 0) - (Number(b.bullet_wt) || 0) || a.powder.localeCompare(b.powder));
    return [...m.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [rows]);

  // the bullet + powder combinations your loads use with no published data yet
  const gaps = useMemo(() => {
    const byKey = new Map<string, { cartridge: string; bullet: string; bullet_wt: string; powder: string; ids: string[] }>();
    for (const l of loads) {
      if (l.status === 'retired' || !l.powder || !l.bullet || !l.bullet_wt) continue;
      const rifle = rifleOf(l, rifles);
      if (findPublished(l, rifle, rows).length) continue;
      const cartridge = loadCartridge(l, rifle);
      const b = bulletKey(l.bullet);
      const key = [cartKey(cartridge), b.maker, b.model, l.bullet_wt, powderKey(l.powder)].join('|');
      const hit = byKey.get(key);
      if (hit) { if (l.load_id) hit.ids.push(l.load_id); continue; }
      byKey.set(key, { cartridge, bullet: l.bullet, bullet_wt: l.bullet_wt, powder: l.powder, ids: l.load_id ? [l.load_id] : [] });
    }
    return [...byKey.values()].slice(0, 10);
  }, [loads, rifles, rows]);

  const usedBy = (r: PublishedLoad) => loads.filter(l => findPublished(l, rifleOf(l, rifles), [r]).length > 0).length;
  const add = (q: Record<string, string> = {}) =>
    router.push({ pathname: '/load-data/[id]', params: { id: 'new', ...q } } as any);

  if (loading) return <View style={commonStyles.center}><ActivityIndicator color={C.accent} size="large" /></View>;

  return (
    <>
      <Stack.Screen options={{ title: 'Load data', headerRight: () => <HeaderButton icon="add" onPress={() => add()} /> }} />
      <ScrollView style={commonStyles.screen} contentContainerStyle={commonStyles.content}
        refreshControl={<RefreshControl refreshing={refresh} onRefresh={() => { setRefresh(true); fetch(); }} tintColor={C.accent} />}>
        {missing && <Note tone="warn">{`Load data isn't set up in your database yet. ${MIGRATION_LOAD_DATA}`}</Note>}
        <Text style={Type.sub}>
          Start and max charges, velocities and COAL from the powder and bullet makers, entered from their current data. Your loads use them to show where a charge sits, plan ladders and warn when something is over max.
        </Text>

        {rows.length === 0 && gaps.length === 0 && (
          <EmptyState icon="book-outline" title="No load data yet" body="Add the published start and max for a cartridge, bullet and powder you load." action="Add data" onAction={() => add()} />
        )}

        {gaps.length > 0 && (
          <Section title="Your loads without published data" footer="Tap one to add its data, pre-filled from the load.">
            {gaps.map(g => (
              <Item key={`${g.cartridge}${g.bullet}${g.bullet_wt}${g.powder}`} icon="add-circle-outline"
                label={`${g.bullet_wt} gr ${g.bullet}`} sub={`${g.cartridge} · ${g.powder}${g.ids.length ? ` · ${g.ids.slice(0, 3).join(', ')}` : ''}`}
                onPress={() => add({ cartridge: g.cartridge, bullet: g.bullet, bullet_wt: g.bullet_wt, powder: g.powder })} />
            ))}
          </Section>
        )}

        {byCart.map(g => (
          <Section key={g.label} title={g.label}>
            {g.rows.map(r => {
              const n = usedBy(r);
              return (
                <Item key={r.id} label={`${r.bullet_wt} gr ${r.bullet}`}
                  sub={[r.powder, [r.start_gr, r.max_gr].filter(Boolean).join('–') + ' gr', r.coal && `COAL ${r.coal}`, n > 0 && `${n} load${n === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}
                  value={r.source} onPress={() => router.push(`/load-data/${r.id}` as any)} />
              );
            })}
          </Section>
        ))}

        <Section title="Where to find it" footer="Always load from the maker's current data, start at the starting charge, and work up while watching for pressure signs.">
          {SOURCES.map(s => (
            <Item key={s.key} icon="open-outline" label={s.label} sub={s.sub} onPress={() => Linking.openURL(s.url)} />
          ))}
        </Section>
      </ScrollView>
    </>
  );
}
