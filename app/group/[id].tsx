// A group collects loads to compare side by side: a powder test, a match
// lineup. Opening one shows the comparison; Edit changes what is in it.
import { useCallback, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, Alert, ActivityIndicator } from 'react-native';
import { useLocalSearchParams, useRouter, Stack, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { db, Group, Load, Rifle, uid, parseLoadIds } from '../../lib/supabase';
import { cachedList, cachedGet } from '../../lib/cache';
import { C, F, Type, commonStyles, statusColor } from '../../lib/theme';
import { Button, EmptyState, HeaderButton, headerBack, InputItem, NotesInput, SearchBox, Section } from '../../components/Form';
import { Page } from '../../components/Screen';
import { LoadRow } from '../../components/LoadRow';
import { toast } from '../../components/Toast';
import { BarList } from '../../components/Chart';
import { rifleOf } from '../../lib/loadIds';
import { loadMoa, recipe } from '../../lib/metrics';
import { num } from '../../lib/ballisticProfile';
import { tick } from '../../lib/feedback';

const emptyGroup = (): Partial<Group> => ({
  id: uid(), name: '', load_ids: '[]', notes: '',
});

export default function GroupDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router  = useRouter();
  const isNew   = id === 'new';
  const [group,    setGroup]    = useState<Group | null>(null);
  const [form,     setForm]     = useState<Partial<Group>>(emptyGroup);
  const [loads,    setLoads]    = useState<Load[]>([]);
  const [rifles,   setRifles]   = useState<Rifle[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing,  setEditing]  = useState(isNew);
  const [loading,  setLoading]  = useState(true);
  const [saving,   setSaving]   = useState(false);
  const [filter,   setFilter]   = useState('');
  const page = useRef<ScrollView>(null);

  const refresh = useCallback(async () => {
    const [ls, rs] = await Promise.all([
      cachedList<Load>('loads', db.loads.getAll()),
      cachedList<Rifle>('rifles', db.rifles.getAll()),
    ]);
    setLoads(ls);
    setRifles(rs);
    if (!isNew) setGroup(await cachedGet<Group>('groups', db.groups.get(id), id));
    setLoading(false);
  }, [id, isNew]);

  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));

  const startEdit = () => {
    if (group) { setForm(group); setSelected(new Set(parseLoadIds(group.load_ids))); }
    setFilter('');
    setEditing(true);
  };

  const toggle = (loadId: string) => {
    tick();
    setSelected(prev => {
      const next = new Set(prev);
      next.has(loadId) ? next.delete(loadId) : next.add(loadId);
      return next;
    });
  };

  const save = async () => {
    if (!form.name?.trim()) { toast('Give the group a name first', 'warn'); page.current?.scrollTo({ y: 0, animated: true }); return; }
    setSaving(true);
    const now = new Date().toISOString();
    const { error } = await db.groups.upsert({
      ...form,
      load_ids: JSON.stringify([...selected]),
      updated_at: now, created_at: form.created_at || now,
    });
    setSaving(false);
    if (error) { Alert.alert('Save failed', error.message); return; }
    toast(isNew ? 'Group saved' : 'Changes saved');
    if (isNew) router.replace(`/group/${form.id}` as any);
    else { setEditing(false); refresh(); }
  };

  const del = () => Alert.alert('Delete this group?', 'Only the group is removed. The loads in it stay.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => { await db.groups.delete(form.id!); toast('Group deleted', 'info'); router.back(); } },
  ]);

  const members = useMemo(() => {
    const ids = new Set(parseLoadIds(group?.load_ids));
    return loads.filter(l => ids.has(l.id));
  }, [group, loads]);

  if (loading) return <View style={commonStyles.center}><ActivityIndicator color={C.accent} size="large" /></View>;

  // ── editing ────────────────────────────────────────────────────────────────
  if (editing) {
    const q = filter.trim().toLowerCase();
    const filtered = loads.filter(l => !q || [l.load_id, l.rifle, l.bullet, l.powder, l.lot_number].some(v => v?.toLowerCase().includes(q)));
    return (
      <>
        <Stack.Screen options={{
          title: isNew ? 'New group' : 'Edit group',
          headerLeft: isNew ? headerBack : () => <HeaderButton label="Cancel" onPress={() => setEditing(false)} />,
          headerRight: () => <HeaderButton label="Save" disabled={saving} onPress={save} />,
        }} />
        <Page ref={page} footer={
          <Button label={isNew ? 'Save group' : 'Save changes'} onPress={save} loading={saving} style={{ marginTop: 0 }} />
        }>
          <Section title="Group" style={{ marginTop: 4 }}>
            <InputItem label="Name" value={form.name || ''} onChange={v => setForm(p => ({ ...p, name: v }))}
              placeholder="Match loads" keyboard="default" autoCapitalize="sentences" autoFocus={isNew} />
            <NotesInput value={form.notes || ''} onChange={v => setForm(p => ({ ...p, notes: v }))} placeholder="What this group is for" />
          </Section>

          <Section title={`Loads in this group (${selected.size})`}
            header={loads.length > 8 ? <SearchBox value={filter} onChange={setFilter} placeholder="Search loads" style={{ marginBottom: 10 }} /> : undefined}>
            {filtered.map(l => {
              const on = selected.has(l.id);
              return (
                <TouchableOpacity key={l.id} style={st.pick} activeOpacity={0.6} onPress={() => toggle(l.id)}
                  accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={l.load_id || 'Load'}>
                  <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={26} color={on ? C.accent : C.muted} />
                  <View style={st.pickMain}>
                    <Text style={[st.pickId, on && { color: C.accent }]} numberOfLines={1}>{l.load_id || 'No ID yet'}</Text>
                    <Text style={st.pickSub} numberOfLines={2}>{[rifleOf(l, rifles)?.name ?? l.rifle, recipe(l)].filter(Boolean).join(' · ')}</Text>
                  </View>
                  <Text style={[st.pickStatus, { color: statusColor(l.status) }]}>{l.status || 'testing'}</Text>
                </TouchableOpacity>
              );
            })}
          </Section>
          {filtered.length === 0 ? (
            <Text style={st.none}>{loads.length ? 'No load matches that search.' : 'No loads yet. Add loads first, then group them.'}</Text>
          ) : null}

          {!isNew && <Button label="Delete group" kind="danger" onPress={del} style={{ marginTop: 28 }} />}
        </Page>
      </>
    );
  }

  // ── the comparison ─────────────────────────────────────────────────────────
  if (!group) return <EmptyState icon="alert-circle-outline" title="Group not found" body="It may have been deleted, or it hasn't synced to this phone yet." />;

  const go = (path: string) => router.push(path as any);
  const label = (l: Load) => l.load_id || l.bullet || 'Load';
  const byGroup = members.map(l => ({ l, moa: loadMoa(l) }))
    .filter((x): x is { l: Load; moa: number } => x.moa != null).sort((a, b) => a.moa - b.moa);
  const bySd = members.map(l => ({ l, sd: num(l.sd) }))
    .filter((x): x is { l: Load; sd: number } => x.sd != null && x.sd > 0).sort((a, b) => a.sd - b.sd);
  const byVel = members.map(l => ({ l, v: num(l.velocity) }))
    .filter((x): x is { l: Load; v: number } => x.v != null && x.v > 0).sort((a, b) => b.v - a.v);

  return (
    <>
      <Stack.Screen options={{ title: group.name || 'Group', headerLeft: headerBack, headerRight: () => <HeaderButton label="Edit" onPress={startEdit} /> }} />
      <Page>
        {group.notes ? <Text style={[Type.body, st.notes]}>{group.notes}</Text> : null}

        {members.length === 0 ? (
          <EmptyState compact icon="folder-open-outline" title="No loads in this group yet"
            body="Add the loads you want to compare side by side." action="Choose loads" onAction={startEdit} />
        ) : (
          <>
            {byGroup.length >= 2 && (
              <Section title="Group size" plain style={{ marginTop: 8 }} footer="In MOA, smallest first. Tap a bar to open the load.">
                <BarList items={byGroup.map(({ l, moa }) => ({ key: l.id, label: label(l), value: moa, color: statusColor(l.status), onPress: () => go(`/load/${l.id}`) }))}
                  format={v => `${v.toFixed(2)} MOA`} />
              </Section>
            )}
            {bySd.length >= 2 && (
              <Section title="Velocity SD" plain footer="Lower is better. Trust SDs from 20 or more shots.">
                <BarList items={bySd.map(({ l, sd }) => ({ key: l.id, label: label(l), value: sd, color: statusColor(l.status), onPress: () => go(`/load/${l.id}`) }))}
                  format={v => `${v.toFixed(1)} fps`} />
              </Section>
            )}
            {byVel.length >= 2 && (
              <Section title="Velocity" plain>
                <BarList items={byVel.map(({ l, v }) => ({ key: l.id, label: label(l), value: v, color: statusColor(l.status), onPress: () => go(`/load/${l.id}`) }))}
                  format={v => `${Math.round(v)} fps`} />
              </Section>
            )}
            <Section title={`Loads (${members.length})`} action="Change" onAction={startEdit}>
              {members.map(l => (
                <LoadRow key={l.id} load={l} prefix={rifleOf(l, rifles)?.name ?? (l.rifle || undefined)} onPress={() => go(`/load/${l.id}`)} />
              ))}
            </Section>
          </>
        )}
      </Page>
    </>
  );
}

const st = StyleSheet.create({
  notes:      { marginHorizontal: 4, marginTop: 4, marginBottom: 4, color: C.textSoft },
  pick:       { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 11, minHeight: 60 },
  pickMain:   { flex: 1, minWidth: 0, marginLeft: 12 },
  pickId:     { fontFamily: F.numMedium, fontSize: 17, color: C.text, fontVariant: ['tabular-nums'] },
  pickSub:    { fontFamily: F.regular, fontSize: 14, color: C.textSoft, marginTop: 2, lineHeight: 19 },
  pickStatus: { fontFamily: F.medium, fontSize: 12, marginLeft: 10, textTransform: 'capitalize' },
  none:       { fontFamily: F.regular, fontSize: 15, color: C.textSoft, textAlign: 'center', paddingVertical: 24 },
});
