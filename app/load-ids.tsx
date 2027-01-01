// One-time switch to per-rifle load IDs. Shows every change before applying,
// keeps old IDs and lot numbers on each load, and links loads to rifles by ID.
import { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Alert, ActivityIndicator } from 'react-native';
import { Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { db, Load, Rifle } from '../lib/supabase';
import { cachedList } from '../lib/cache';
import { C, commonStyles, F } from '../lib/theme';
import { Button, Card, Chips, EmptyState, IconTile, InputItem, Note, Section } from '../components/Form';
import { Page } from '../components/Screen';
import { toast } from '../components/Toast';
import { allIds, assignCodes, cleanCode, planUpgrade } from '../lib/loadIds';

export default function LoadIdUpgrade() {
  const [rifles,  setRifles]  = useState<Rifle[]>([]);
  const [loads,   setLoads]   = useState<Load[]>([]);
  const [codes,   setCodes]   = useState<Record<string, string>>({});
  const [assign,  setAssign]  = useState<Record<string, string>>({}); // load.id → rifle.id for unlinked loads
  const [loading, setLoading] = useState(true);
  const [busy,    setBusy]    = useState(false);
  const [done,    setDone]    = useState<string | null>(null);

  const fetchAll = async () => {
    const [rs, ls] = await Promise.all([
      cachedList<Rifle>('rifles', db.rifles.getAll()),
      cachedList<Load>('loads', db.loads.getAll()),
    ]);
    setRifles(rs);
    setLoads(ls);
    setCodes(assignCodes(rs));
    setAssign({});
    setLoading(false);
  };
  useEffect(() => { fetchAll(); }, []);

  const effective = useMemo(() => loads.map(l => {
    const r = assign[l.id] ? rifles.find(x => x.id === assign[l.id]) : undefined;
    return r ? { ...l, rifle: r.name, rifle_id: r.id } : l;
  }), [loads, assign, rifles]);
  const plan = useMemo(() => planUpgrade(rifles, effective, codes), [rifles, effective, codes]);

  const dupCodes = useMemo(() => {
    const seen = new Map<string, number>();
    for (const g of plan.groups) seen.set(g.code, (seen.get(g.code) ?? 0) + 1);
    return [...seen.entries()].filter(([, n]) => n > 1).map(([c]) => c);
  }, [plan]);

  const linkCount = plan.groups.reduce((n, g) => n + g.items.filter(it => {
    const orig = loads.find(l => l.id === it.load.id);
    return orig && orig.rifle_id !== g.rifle.id;
  }).length, 0);

  const apply = async () => {
    if (dupCodes.length) { toast(`${dupCodes.join(', ')} is used by more than one rifle`, 'warn'); return; }
    setBusy(true);
    let renumbered = 0, linked = 0, failed = 0;
    let firstError = '';
    const fail = (msg: string) => { failed++; if (!firstError) firstError = msg; };

    for (const r of rifles) {
      const code = cleanCode(codes[r.id] || '');
      if (code && code !== cleanCode(r.code || '')) {
        const { error } = await db.rifles.update(r.id, { code });
        if (error) fail(error.message);
      }
    }
    for (const g of plan.groups) {
      for (const it of g.items) {
        const orig = loads.find(l => l.id === it.load.id);
        const patch: Partial<Load> = {};
        if (!it.keep) { patch.load_id = it.newId; patch.legacy_ids = JSON.stringify(it.oldIds); }
        if (!orig || orig.rifle_id !== g.rifle.id || orig.rifle !== g.rifle.name) { patch.rifle_id = g.rifle.id; patch.rifle = g.rifle.name; }
        if (Object.keys(patch).length === 0) continue;
        const { error } = await db.loads.update(it.load.id, patch);
        if (error) fail(error.message);
        else if (!it.keep) renumbered++;
        else linked++;
      }
    }
    setBusy(false);
    if (failed) {
      const hint = /column/i.test(firstError) ? '\n\nRun supabase-migration-ids-ballistics.sql in the Supabase SQL editor first.' : '';
      Alert.alert(`${failed} update${failed > 1 ? 's' : ''} failed`, firstError + hint);
    }
    setDone(`${renumbered} load${renumbered === 1 ? '' : 's'} renumbered${linked ? `, ${linked} linked to their rifle` : ''}.`);
    if (!failed) toast('Load IDs updated');
    fetchAll();
  };

  if (loading) return <View style={commonStyles.center}><ActivityIndicator color={C.accent} size="large" /></View>;

  const nothing = plan.pending === 0 && linkCount === 0;

  return (
    <>
      <Stack.Screen options={{ title: 'Load IDs' }} />
      <Page footer={
        <Button onPress={apply} loading={busy} disabled={nothing} style={{ marginTop: 0 }}
          label={plan.pending ? `Apply ${plan.pending} new ID${plan.pending > 1 ? 's' : ''}` : linkCount ? 'Link loads to their rifles' : 'Everything is up to date'} />
      }>
        <Card style={{ marginTop: 4 }}>
          <View style={styles.introHead}>
            <IconTile icon="pricetags-outline" size={40} color={C.orange} />
            <Text style={styles.introTitle}>One short code per rifle</Text>
          </View>
          <Text style={styles.intro}>
            Each rifle gets a short code, and its loads are numbered in date order: 25CM-001, 25CM-002 and so on.
            Old IDs and lot numbers stay on each load and still work in search and in Garmin imports.
          </Text>
        </Card>

        {done ? <Note tone="good">{done}</Note> : null}
        {!done && nothing && plan.groups.length > 0 ? <Note tone="good">Every load already has its ID. You can still change a rifle's code below.</Note> : null}
        {dupCodes.length > 0 ? <Note tone="warn">{`${dupCodes.join(', ')} is used by more than one rifle. Give each rifle its own code.`}</Note> : null}

        {plan.unlinked.length > 0 && (
          <Section title="Loads without a rifle" plain footer="Pick the rifle each one belongs to, or leave it for later.">
            {plan.unlinked.map((l, i) => (
              <View key={l.id} style={i > 0 ? styles.unlinkedNext : undefined}>
                <Text style={styles.unlinkedId}>{allIds(l)[0] || l.bullet || 'Unnamed load'}</Text>
                <Text style={styles.sub}>{[l.rifle && `rifle "${l.rifle}"`, l.bullet, l.powder].filter(Boolean).join(' · ')}</Text>
                <Chips style={{ marginTop: 8, marginBottom: 0 }} items={rifles.map(r => ({ key: r.id, label: r.name }))}
                  selected={assign[l.id] ?? null} onSelect={rid => setAssign(p => ({ ...p, [l.id]: rid }))} />
              </View>
            ))}
          </Section>
        )}

        {plan.groups.map(g => {
          const changes = g.items.filter(it => !it.keep);
          const kept = g.items.length - changes.length;
          return (
            <Section key={g.rifle.id} title={g.rifle.name}
              footer={changes.length === 0
                ? `${kept} load${kept === 1 ? '' : 's'}, all numbered already.`
                : kept ? `${kept} other load${kept === 1 ? ' keeps its ID' : 's keep their IDs'}.` : undefined}>
              <InputItem label="Code" value={codes[g.rifle.id] ?? g.code} keyboard="default" autoCapitalize="characters" maxLength={8}
                onChange={v => setCodes(p => ({ ...p, [g.rifle.id]: cleanCode(v) }))} />
              {changes.map(it => (
                <View key={it.load.id} style={styles.itemRow}>
                  <Text style={styles.oldId} numberOfLines={1}>{it.oldIds.join(', ') || 'No ID'}</Text>
                  <Ionicons name="arrow-forward" size={16} color={C.muted} />
                  <Text style={styles.newId}>{it.newId}</Text>
                </View>
              ))}
            </Section>
          );
        })}

        {plan.groups.length === 0 && plan.unlinked.length === 0 ? (
          <EmptyState compact icon="layers-outline" title="No loads yet" body="Loads get their ID from their rifle as you add them." />
        ) : null}
      </Page>
    </>
  );
}

const styles = StyleSheet.create({
  introHead:    { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 8 },
  introTitle:   { fontFamily: F.bold, fontSize: 18, color: C.text, flex: 1 },
  intro:        { fontFamily: F.regular, color: C.textSoft, fontSize: 15, lineHeight: 21 },
  sub:          { fontFamily: F.regular, color: C.textSoft, fontSize: 14, marginTop: 2 },
  unlinkedNext: { marginTop: 14, paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  unlinkedId:   { fontFamily: F.numMedium, color: C.text, fontSize: 17 },
  itemRow:      { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12, minHeight: 48 },
  oldId:        { fontFamily: F.numMedium, flex: 1, color: C.textSoft, fontSize: 16 },
  newId:        { color: C.text, fontSize: 17, fontFamily: F.numBold, minWidth: 96, textAlign: 'right', fontVariant: ['tabular-nums'] },
});
