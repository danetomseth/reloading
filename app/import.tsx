import { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, TextInput, StyleSheet } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { Ionicons } from '@expo/vector-icons';
import { db, Rifle, Load, uid } from '../lib/supabase';
import { cachedList } from '../lib/cache';
import { C, F, HIT, R, alpha } from '../lib/theme';
import { Button, Card, Chips, IconTile, Note } from '../components/Form';
import { Page } from '../components/Screen';
import { longDate } from '../lib/metrics';
import {
  parseShotView, ParsedXero, matchRifle, matchLoad, alreadyImported,
  buildNewLoad, mergeIntoLoad, MATCH_THRESHOLD,
} from '../lib/importXero';
import { allIds, assignCodes, findLoadByRef, nextLoadId, normId, parseLoadId, rifleOf } from '../lib/loadIds';
import { success } from '../lib/feedback';

const NEW = '__new__';

type Item = {
  key: string;
  fileName: string;
  parsed: ParsedXero;
  rifleChoice: string;    // existing rifle name, or NEW
  newRifleName: string;   // used when rifleChoice === NEW
  merge: Load | null;     // existing load matched by lot
  dup: boolean;           // already imported into that load
};

export default function Import() {
  const router = useRouter();
  const [rifles, setRifles] = useState<Rifle[]>([]);
  const [loads,  setLoads]  = useState<Load[]>([]);
  const [ready,  setReady]  = useState(false);
  const [items,  setItems]  = useState<Item[]>([]);
  const [busy,   setBusy]   = useState(false);
  const [result, setResult] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      cachedList<Rifle>('rifles', db.rifles.getAll()),
      cachedList<Load>('loads', db.loads.getAll()),
    ]).then(([r, l]) => {
      setRifles(r);
      setLoads(l);
      setReady(true);
    });
  }, []);

  const buildItem = (fileName: string, parsed: ParsedXero, rs: Rifle[], ls: Load[]): Item => {
    // a session named with a load ID (current or old) goes straight to that load and its rifle
    const direct = findLoadByRef(parsed.name, ls);
    const directRifle = direct ? rifleOf(direct, rs) : undefined;
    const m = matchRifle(parsed.riflePart, rs);
    const rifleChoice = directRifle ? directRifle.name : (m.rifle && m.score >= MATCH_THRESHOLD ? m.rifle.name : NEW);
    const effName = rifleChoice === NEW ? parsed.riflePart : rifleChoice;
    const merge = direct ?? matchLoad(parsed, effName, ls, rs);
    return {
      key: fileName + ':' + parsed.name + ':' + uid(),
      fileName, parsed, rifleChoice, newRifleName: parsed.riflePart,
      merge, dup: merge ? alreadyImported(merge, parsed) : false,
    };
  };

  const pick = async () => {
    setResult(null);
    const res = await DocumentPicker.getDocumentAsync({
      multiple: true, copyToCacheDirectory: true,
      type: ['text/csv', 'text/comma-separated-values', 'public.comma-separated-values', '*/*'],
    });
    if (res.canceled) return;
    const next: Item[] = [];
    for (const asset of res.assets) {
      try {
        const text = await new File(asset.uri).text();
        const parsed = parseShotView(text);
        if (!parsed.shots.length && !parsed.avg) continue; // not a ShotView CSV
        next.push(buildItem(asset.name || 'file.csv', parsed, rifles, loads));
      } catch (e) {
        // skip unreadable files silently; others still import
      }
    }
    if (next.length === 0) setResult('Nothing to import: none of those files looked like a Garmin ShotView CSV.');
    setItems(prev => [...prev, ...next]);
  };

  const setRifleChoice = (key: string, choice: string) =>
    setItems(prev => prev.map(it => {
      if (it.key !== key) return it;
      const effName = choice === NEW ? it.newRifleName : choice;
      const merge = matchLoad(it.parsed, effName, loads, rifles);
      return { ...it, rifleChoice: choice, merge, dup: merge ? alreadyImported(merge, it.parsed) : false };
    }));

  const setNewName = (key: string, name: string) =>
    setItems(prev => prev.map(it => it.key === key ? { ...it, newRifleName: name } : it));

  const remove = (key: string) => setItems(prev => prev.filter(it => it.key !== key));

  const runImport = async () => {
    setBusy(true);
    // local working copies so multiple files can resolve against just-created rows
    const workRifles = [...rifles];
    const workLoads  = [...loads];
    let created = 0, merged = 0, skipped = 0, rifleAdds = 0, failed = 0;

    for (const it of items) {
      try {
        // 1) resolve rifle
        let rifleName: string;
        if (it.rifleChoice === NEW) {
          rifleName = (it.newRifleName || it.parsed.riflePart).trim() || 'Unnamed';
          const exists = workRifles.find(r => r.name.trim().toLowerCase() === rifleName.toLowerCase());
          if (!exists) {
            const newRifle: Partial<Rifle> = {
              id: uid(), name: rifleName, caliber: '', barrel_len: '', twist: '',
              scope_model: '', scope_height: '', scope_unit: 'moa', muzzle_device: '', notes: '',
            };
            newRifle.code = assignCodes([...workRifles, newRifle as Rifle])[newRifle.id!];
            const { error } = await db.rifles.upsert(newRifle);
            if (error) throw error;
            workRifles.push(newRifle as Rifle);
            rifleAdds++;
          }
        } else {
          rifleName = it.rifleChoice;
        }

        // 2) resolve load (merge into matching lot, else create)
        const merge = findLoadByRef(it.parsed.name, workLoads) ?? matchLoad(it.parsed, rifleName, workLoads, workRifles);
        if (merge) {
          if (alreadyImported(merge, it.parsed)) { skipped++; continue; }
          const updated = mergeIntoLoad(merge, it.parsed);
          const { error } = await db.loads.upsert(updated);
          if (error) throw error;
          const idx = workLoads.findIndex(l => l.id === merge.id);
          if (idx >= 0) workLoads[idx] = updated as Load;
          merged++;
        } else {
          // new loads get the next ID for their rifle — or the session's name if it's an unused ID for that rifle
          const rifleObj = workRifles.find(r => r.name.trim().toLowerCase() === rifleName.toLowerCase());
          const code = rifleObj ? assignCodes(workRifles)[rifleObj.id] : '';
          const want = parseLoadId(it.parsed.name);
          const taken = workLoads.some(l => allIds(l).some(x => normId(x) === normId(it.parsed.name)));
          const loadId = !code ? '' : (want && want.code === code && !taken ? normId(it.parsed.name) : nextLoadId(code, workLoads));
          const load = buildNewLoad(it.parsed, rifleName, { rifle_id: rifleObj?.id, load_id: loadId });
          const now = new Date().toISOString();
          const { error } = await db.loads.upsert({ ...load, created_at: now, updated_at: now });
          if (error) throw error;
          workLoads.push(load as Load);
          created++;
        }
      } catch (e) {
        failed++;
      }
    }

    setBusy(false);
    const parts = [
      created ? `${created} new load${created > 1 ? 's' : ''}` : '',
      merged ? `${merged} added to existing loads` : '',
      rifleAdds ? `${rifleAdds} new rifle${rifleAdds > 1 ? 's' : ''}` : '',
      skipped ? `${skipped} skipped (already imported)` : '',
      failed ? `${failed} failed` : '',
    ].filter(Boolean);
    setResult(parts.length ? parts.join(', ') : 'Nothing to import');
    if (created || merged) success();
    setItems([]);
  };

  const goodResult = !!result && result !== 'Nothing to import' && !/failed/.test(result);

  return (
    <>
      <Stack.Screen options={{ title: 'Import chronograph files' }} />
      <Page footer={items.length > 0 ? (
        <Button label={`Import ${items.length} session${items.length > 1 ? 's' : ''}`} onPress={runImport} loading={busy} style={{ marginTop: 0 }} />
      ) : result ? (
        <Button label="Done" onPress={() => router.back()} style={{ marginTop: 0 }} />
      ) : undefined}>
        <Card style={{ marginTop: 4 }}>
          <View style={styles.introHead}>
            <IconTile icon="cloud-download-outline" size={40} />
            <Text style={styles.introTitle}>Garmin Xero and ShotView</Text>
          </View>
          {[
            'In the ShotView app, export a session as a CSV file.',
            'Choose the files here. Each one adds its velocity, SD and ES to a load as a chrono session.',
            'Name the session with the load ID, like 25CM-007, and it lands on that load by itself.',
          ].map((t, i) => (
            <View key={i} style={styles.step}>
              <Text style={styles.stepNum}>{i + 1}</Text>
              <Text style={styles.stepText}>{t}</Text>
            </View>
          ))}
        </Card>

        <Button label={ready ? (items.length ? 'Add more files' : 'Choose CSV files') : 'Loading…'} icon="folder-open-outline"
          kind={items.length ? 'tinted' : 'primary'} onPress={pick} disabled={!ready || busy} />

        {result ? (
          <Note tone={goodResult ? 'good' : 'warn'}>{result}</Note>
        ) : null}

        {items.map(it => {
          const p = it.parsed;
          return (
            <Card key={it.key} style={{ marginTop: 14 }}>
              <View style={styles.cardHead}>
                <Text style={styles.cardTitle} numberOfLines={2}>{p.name || it.fileName}</Text>
                <TouchableOpacity onPress={() => remove(it.key)} hitSlop={HIT} accessibilityRole="button" accessibilityLabel="Leave this file out">
                  <Ionicons name="close-circle" size={22} color={C.muted} />
                </TouchableOpacity>
              </View>
              <Text style={styles.date}>{[longDate(p.isoDate), p.lotPart ? `lot ${p.lotPart}` : ''].filter(Boolean).join(' · ')}</Text>

              <View style={styles.stats}>
                <Stat label="Average" value={p.avg ? `${p.avg} fps` : ''} />
                <Stat label="SD" value={p.sd} />
                <Stat label="ES" value={p.es} />
                <Stat label="Shots" value={String(p.count)} />
              </View>

              <Text style={styles.miniLabel}>Rifle</Text>
              <Chips
                items={[
                  { key: NEW, label: `New: ${it.rifleChoice === NEW ? (it.newRifleName || p.riflePart) : p.riflePart}` },
                  ...rifles.map(r => ({ key: r.name, label: r.name.trim() })),
                ]}
                selected={it.rifleChoice} onSelect={k => setRifleChoice(it.key, k)} style={{ marginBottom: 8 }}
              />
              {it.rifleChoice === NEW && (
                <TextInput
                  style={styles.nameInput}
                  value={it.newRifleName}
                  onChangeText={t => setNewName(it.key, t)}
                  placeholder="New rifle name"
                  placeholderTextColor={C.muted}
                  autoCapitalize="words" returnKeyType="done"
                />
              )}

              <View style={styles.destRow}>
                <Ionicons
                  name={it.dup ? 'alert-circle' : it.merge ? 'git-merge-outline' : 'add-circle'}
                  size={18}
                  color={it.dup ? C.orange : it.merge ? C.purple : C.green}
                />
                <Text style={styles.destText}>
                  {it.dup
                    ? 'Already imported into this load. It will be skipped.'
                    : it.merge
                      ? `Adds to ${it.merge.load_id || `lot ${it.merge.lot_number}`}`
                      : 'Creates a new load'}
                </Text>
              </View>
            </Card>
          );
        })}
      </Page>
    </>
  );
}

const Stat = ({ label, value }: { label: string; value: string }) => (
  <View style={styles.stat}>
    <Text style={styles.statValue} numberOfLines={1}>{value || '—'}</Text>
    <Text style={styles.statLabel}>{label}</Text>
  </View>
);

const styles = StyleSheet.create({
  introHead:  { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 10 },
  introTitle: { fontFamily: F.bold, fontSize: 18, color: C.text, flex: 1 },
  step:       { flexDirection: 'row', gap: 10, marginTop: 8 },
  stepNum:    { width: 22, height: 22, borderRadius: 11, overflow: 'hidden', backgroundColor: alpha(C.accent, 0.18), color: C.accent, fontFamily: F.numBold, fontSize: 13, textAlign: 'center', lineHeight: 22 },
  stepText:   { flex: 1, fontFamily: F.regular, color: C.textSoft, fontSize: 15, lineHeight: 21 },
  cardHead:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
  cardTitle:  { color: C.text, fontSize: 18, fontFamily: F.bold, flex: 1 },
  date:       { fontFamily: F.regular, color: C.textSoft, fontSize: 14, marginTop: 2 },
  stats:      { flexDirection: 'row', backgroundColor: C.surface, borderRadius: R.md, paddingVertical: 10, marginTop: 12, marginBottom: 14 },
  stat:       { flex: 1, alignItems: 'center', paddingHorizontal: 2 },
  statValue:  { color: C.text, fontSize: 17, fontFamily: F.numBold, fontVariant: ['tabular-nums'] },
  statLabel:  { color: C.textSoft, fontSize: 12, fontFamily: F.medium, marginTop: 1 },
  miniLabel:  { color: C.textSoft, fontSize: 13, fontFamily: F.semibold, marginBottom: 8 },
  nameInput:  { fontFamily: F.regular, backgroundColor: C.surface, borderRadius: R.md, color: C.text, fontSize: 16, paddingHorizontal: 12, paddingVertical: 11, minHeight: 46, marginBottom: 10 },
  destRow:    { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  destText:   { fontFamily: F.medium, color: C.textSoft, fontSize: 14, flex: 1, lineHeight: 19 },
});
