// Add or edit one row of published load data. Numbers come from the maker's
// current data; saving needs the "checked against the source" switch, which
// turns off again whenever a number changes.
import { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, ActivityIndicator, Alert, Linking, StyleSheet } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { db, PublishedLoad, Rifle, uid } from '../../lib/supabase';
import { cachedList } from '../../lib/cache';
import { C, F, Type, commonStyles } from '../../lib/theme';
import { Button, Chips, EmptyState, HeaderButton, InputItem, Item, NotesInput, Section, ToggleItem } from '../../components/Form';
import { BulletLibrary, PowderInput } from '../../components/ReloadPickers';
import { cartridgeOf, parseCartridge } from '../../lib/calibers';
import { num } from '../../lib/ballisticProfile';
import { shortDate } from '../../lib/metrics';
import { MIGRATION_LOAD_DATA, isMissingTable, lookupLinks } from '../../lib/loadData';

const SOURCE_CHIPS = ['Hodgdon', 'Hornady Handbook', 'Alliant', 'Vihtavuori', 'Sierra', 'Berger', 'Nosler', 'Western', 'Other'];
const NUMBERS: (keyof PublishedLoad)[] = ['bullet_wt', 'start_gr', 'start_fps', 'max_gr', 'max_fps', 'coal', 'trim_to', 'barrel_in'];
const today = () => new Date().toISOString().slice(0, 10);

const blank = (p: Record<string, string | undefined>): PublishedLoad => ({
  id: uid(), cartridge: p.cartridge ?? '', bullet: p.bullet ?? '', bullet_wt: p.bullet_wt ?? '', powder: p.powder ?? '',
  start_gr: '', start_fps: '', max_gr: '', max_fps: '', compressed: false, coal: '', trim_to: '', barrel_in: '',
  primer: '', brass: '', source: '', page: '', checked_on: '', notes: '',
});

export default function LoadDataEditor() {
  const p = useLocalSearchParams<{ id: string; cartridge?: string; bullet?: string; bullet_wt?: string; powder?: string }>();
  const isNew = p.id === 'new';
  const router = useRouter();
  const [rifles,  setRifles]  = useState<Rifle[]>([]);
  const [form,    setForm]    = useState<PublishedLoad | null>(null);
  const [checked, setChecked] = useState(false);
  const [saving,  setSaving]  = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      const rs = await cachedList<Rifle>('rifles', db.rifles.getAll());
      setRifles(rs);
      if (isNew) setForm(blank(p));
      else {
        const rows = await cachedList<PublishedLoad>('load_data', db.loadData.getAll());
        const row = rows.find(r => r.id === p.id) ?? null;
        setForm(row);
        setChecked(!!row?.checked_on);
      }
      setLoading(false);
    })();
  }, [p.id]);

  const carts = useMemo(() => [...new Set(rifles.map(cartridgeOf).filter(c => c !== 'Other'))].sort(), [rifles]);

  if (loading) return <View style={commonStyles.center}><ActivityIndicator color={C.accent} size="large" /></View>;
  if (!form) return <EmptyState icon="alert-circle-outline" title="Not found" body="This data may have been deleted." />;

  const set = (k: keyof PublishedLoad, v: string | boolean) => {
    setForm(f => (f ? { ...f, [k]: v } : f));
    if (NUMBERS.includes(k)) setChecked(false);
  };
  const t = (k: keyof PublishedLoad) => (v: string) => set(k, v);
  const links = lookupLinks(form.powder, form.bullet, form.cartridge).slice(0, 3);

  const problems = (): string[] => {
    const out: string[] = [];
    const max = num(form.max_gr), start = num(form.start_gr), sv = num(form.start_fps), mv = num(form.max_fps);
    if (!form.cartridge.trim()) out.push('the cartridge');
    if (!form.bullet.trim() || num(form.bullet_wt) == null) out.push('the bullet and its weight');
    if (!form.powder.trim()) out.push('the powder');
    if (max == null || max <= 0 || max > 250) out.push('a max charge');
    if (start != null && max != null && start >= max) out.push('a start charge below max');
    if (sv != null && mv != null && sv >= mv) out.push('a start velocity below the max velocity');
    return out;
  };

  const save = async () => {
    const missing = problems();
    if (missing.length) { Alert.alert('Check the data', `Enter ${missing.join(', ')}.`); return; }
    if (!checked) {
      Alert.alert('Checked against the source?', 'Compare every number with the maker’s current data, then turn on “Checked against the source”. A typo in a max charge can overload a case.');
      return;
    }
    const max = num(form.max_gr)!, start = num(form.start_gr);
    const go = async () => {
      setSaving(true);
      const now = new Date().toISOString();
      const row: PublishedLoad = {
        ...form,
        cartridge: parseCartridge(form.cartridge)?.label ?? form.cartridge.trim(),
        checked_on: form.checked_on || today(),
        updated_at: now, created_at: form.created_at || now,
      };
      const { error } = await db.loadData.upsert(row);
      setSaving(false);
      if (error) { Alert.alert('Save failed', `${error.message}${isMissingTable(error.message) ? `\n\n${MIGRATION_LOAD_DATA}` : ''}`); return; }
      router.back();
    };
    // published starts are usually 85–95% of max; much lower is often a typo
    if (start != null && start < 0.75 * max) {
      Alert.alert('Unusual range', `The start (${start} gr) is less than 75% of max (${max} gr). Is that what the source says?`, [
        { text: 'Fix it', style: 'cancel' }, { text: 'It’s right', onPress: go },
      ]);
      return;
    }
    go();
  };

  const del = () => Alert.alert('Delete this data?', `${form.bullet_wt} gr ${form.bullet} with ${form.powder}.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => {
      const { error } = await db.loadData.delete(form.id);
      if (error) { Alert.alert('Delete failed', error.message); return; }
      router.back();
    } },
  ]);

  return (
    <>
      <Stack.Screen options={{ title: isNew ? 'Add load data' : 'Load data', headerRight: () => <HeaderButton label="Save" disabled={saving} onPress={save} /> }} />
      <ScrollView style={commonStyles.screen} contentContainerStyle={commonStyles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <Text style={commonStyles.sectionTitle}>Cartridge</Text>
        {carts.length > 0 && <Chips items={carts.map(c => ({ key: c, label: c }))} selected={parseCartridge(form.cartridge)?.label ?? form.cartridge} onSelect={c => set('cartridge', c)} />}
        <Section style={{ marginTop: 0 }}>
          <InputItem label="Cartridge" value={form.cartridge} onChange={t('cartridge')} placeholder="6.5 Creedmoor" keyboard="default" autoCapitalize="words" />
        </Section>

        <Text style={commonStyles.sectionTitle}>Bullet</Text>
        <BulletLibrary caliber={form.cartridge} onPick={b => setForm(f => (f ? { ...f, bullet: `${b.mfr} ${b.model}`, bullet_wt: String(b.weight) } : f))} />
        <Section style={{ marginTop: 0 }}>
          <InputItem label="Bullet" value={form.bullet} onChange={t('bullet')} placeholder="Hornady ELD-M" keyboard="default" autoCapitalize="words" />
          <InputItem label="Weight" value={form.bullet_wt} onChange={t('bullet_wt')} unit="gr" />
        </Section>

        <View style={{ marginTop: 18 }}><PowderInput value={form.powder} onChange={t('powder')} /></View>

        {links.length > 0 && (
          <Section title="Look it up" style={{ marginTop: 4 }}>
            {links.map(l => <Item key={l.url} icon="open-outline" label={l.label} sub={l.sub} onPress={() => Linking.openURL(l.url)} />)}
          </Section>
        )}

        <Section title="Charges" footer="As printed. Leave a velocity blank if the source doesn't give one.">
          <InputItem label="Start charge" value={form.start_gr} onChange={t('start_gr')} unit="gr" />
          <InputItem label="Start velocity" value={form.start_fps} onChange={t('start_fps')} unit="fps" keyboard="number-pad" />
          <InputItem label="Max charge" value={form.max_gr} onChange={t('max_gr')} unit="gr" />
          <InputItem label="Max velocity" value={form.max_fps} onChange={t('max_fps')} unit="fps" keyboard="number-pad" />
          <ToggleItem label="Max is compressed" value={form.compressed} onChange={v => set('compressed', v)} />
        </Section>

        <Section title="Test setup" footer="COAL and barrel length the data was tested with, and the trim length the source gives.">
          <InputItem label="COAL" value={form.coal} onChange={t('coal')} unit="in" />
          <InputItem label="Test barrel" value={form.barrel_in} onChange={t('barrel_in')} unit="in" />
          <InputItem label="Trim to" value={form.trim_to} onChange={t('trim_to')} unit="in" />
          <InputItem label="Primer" value={form.primer} onChange={t('primer')} keyboard="default" autoCapitalize="words" />
          <InputItem label="Case" value={form.brass} onChange={t('brass')} keyboard="default" autoCapitalize="words" />
        </Section>

        <Text style={commonStyles.sectionTitle}>Source</Text>
        <Chips items={SOURCE_CHIPS.map(c => ({ key: c, label: c }))} selected={SOURCE_CHIPS.includes(form.source) ? form.source : form.source ? 'Other' : null}
          onSelect={c => set('source', c === 'Other' ? '' : c)} />
        <Section style={{ marginTop: 0 }}>
          <InputItem label="Source" value={form.source} onChange={t('source')} placeholder="Hodgdon" keyboard="default" autoCapitalize="words" />
          <InputItem label="Edition, page" value={form.page} onChange={t('page')} placeholder="2026 manual, p. 212" keyboard="default" />
          <ToggleItem label="Checked against the source" value={checked} onChange={v => { setChecked(v); if (v) set('checked_on', today()); }} />
        </Section>
        <Text style={st.footer}>
          {checked
            ? `Checked ${shortDate(form.checked_on || today())}. Changing any number turns this off until you check again.`
            : 'Compare every number with the maker’s current data before turning this on.'}
        </Text>

        <Section title="Notes">
          <NotesInput value={form.notes} onChange={t('notes')} placeholder="Anything the source notes (e.g. case used, lot)" />
        </Section>

        <Button label={saving ? 'Saving…' : isNew ? 'Add data' : 'Save changes'} onPress={save} disabled={saving} />
        {!isNew && <Button label="Delete" kind="danger" onPress={del} />}
        <Text style={[Type.caption, { marginTop: 14, textAlign: 'center' }]}>
          Start at the starting charge and work up, watching for pressure signs. Your rifle may reach pressure before the published max.
        </Text>
      </ScrollView>
    </>
  );
}

const st = StyleSheet.create({
  footer: { fontFamily: F.regular, fontSize: 12, color: C.muted, marginTop: 6, marginHorizontal: 4, lineHeight: 17 },
});
