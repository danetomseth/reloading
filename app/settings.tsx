// Settings: appearance, devices, data and sync, the account, and which
// version of the app is running. Opened from the gear on Home.
import { useCallback, useMemo, useState } from 'react';
import { Alert, DevSettings, Platform, StyleSheet, Text } from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { db, supabase, Load, Rifle } from '../lib/supabase';
import { cachedList, clearOfflineData, getSyncStatus, syncNow } from '../lib/cache';
import { useSyncStatus } from '../components/SyncStatus';
import { Button, Item, Section } from '../components/Form';
import { Page } from '../components/Screen';
import { toast } from '../components/Toast';
import { C, F, ThemeMode, isDark, saveThemeMode, themeMode } from '../lib/theme';
import { hapticsAvailable } from '../lib/feedback';
import { useKestrelStatus } from '../lib/kestrel';
import { assignCodes, planUpgrade } from '../lib/loadIds';

type UpdatesModule = typeof import('expo-updates');
let Updates: UpdatesModule | null = null;
try { Updates = require('expo-updates') as UpdatesModule; } catch { Updates = null; }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dateTime(d?: Date | null): string {
  if (!d || isNaN(d.getTime())) return '';
  const h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0');
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} at ${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
}
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// styles are built at launch, so restart to switch
const applyTheme = async (m: ThemeMode) => {
  saveThemeMode(m);
  try { await Updates!.reloadAsync(); }
  catch {
    try { DevSettings.reload(); }
    catch { Alert.alert('Restart to apply', 'Close and reopen the app to switch appearance.'); }
  }
};

const signOut = () => {
  const { pending } = getSyncStatus();
  Alert.alert('Sign out', pending
    ? `${pending} change${pending === 1 ? " hasn't" : "s haven't"} synced yet and will be lost. Sign out anyway?`
    : 'Sign out of your account? Data saved on this phone for offline use is removed.', [
    { text: 'Cancel', style: 'cancel' },
    // clear the offline copy so the next account doesn't see this one's data
    { text: 'Sign out', style: 'destructive', onPress: async () => { await clearOfflineData(); supabase.auth.signOut(); } },
  ]);
};

const THEMES: { mode: ThemeMode; label: string; sub?: string }[] = [
  { mode: 'system', label: 'Match the phone', sub: 'Follows light or dark mode in iOS Settings' },
  { mode: 'dark', label: 'Dark' },
  { mode: 'light', label: 'Light', sub: 'Easier to read in bright sun' },
];

export default function SettingsScreen() {
  const router = useRouter();
  const sync = useSyncStatus();
  const kestrel = useKestrelStatus();
  const [email, setEmail] = useState('');
  const [rifles, setRifles] = useState<Rifle[]>([]);
  const [loads, setLoads] = useState<Load[]>([]);
  const [checking, setChecking] = useState(false);
  const [updateNote, setUpdateNote] = useState('');

  useFocusEffect(useCallback(() => {
    supabase.auth.getSession().then(({ data }) => setEmail(data.session?.user?.email ?? '')).catch(() => {});
    Promise.all([
      cachedList<Rifle>('rifles', db.rifles.getAll()),
      cachedList<Load>('loads', db.loads.getAll()),
    ]).then(([r, l]) => { setRifles(r); setLoads(l); });
  }, []));

  const idsPending = useMemo(() => {
    const plan = planUpgrade(rifles, loads, assignCodes(rifles));
    return plan.pending + plan.unlinked.length;
  }, [rifles, loads]);

  const go = (path: string) => router.push(path as any);

  // ── what is running ────────────────────────────────────────────────────────
  const version = Constants.expoConfig?.version ?? '';
  const build = Platform.OS === 'ios' ? Constants.platform?.ios?.buildNumber : undefined;
  const updatesOn = !!Updates?.isEnabled;
  const embedded = !updatesOn || !!Updates?.isEmbeddedLaunch || !Updates?.updateId;
  const updateLine = embedded
    ? 'None yet. Running the code that came with this install.'
    : [dateTime(Updates?.createdAt), Updates?.updateId ? `ID ${Updates.updateId.slice(0, 8)}` : ''].filter(Boolean).join(' · ');

  const checkForUpdate = async () => {
    if (!Updates || !updatesOn) { setUpdateNote('Updates are turned off in this build (for example a development build).'); return; }
    setChecking(true);
    setUpdateNote('');
    try {
      const res = await Updates.checkForUpdateAsync();
      if (!res.isAvailable) { setUpdateNote('You have the latest update.'); toast('You have the latest update', 'info'); return; }
      setUpdateNote('Downloading the update…');
      await Updates.fetchUpdateAsync();
      setUpdateNote('Update downloaded. It applies the next time the app restarts.');
      Alert.alert('Update ready', 'Restart the app now to start using it?', [
        { text: 'Later', style: 'cancel' },
        { text: 'Restart now', onPress: () => { Updates?.reloadAsync().catch(() => {}); } },
      ]);
    } catch (e) {
      setUpdateNote(`Couldn't check for updates. ${e instanceof Error ? e.message : ''}`.trim());
    } finally {
      setChecking(false);
    }
  };

  const syncSub = sync.failed.length
    ? `${plural(sync.failed.length, 'change')} couldn't sync. See the banner on Home.`
    : sync.offline
      ? (sync.pending ? `Offline. ${plural(sync.pending, 'change')} will sync when you're back online.` : 'Offline. Showing the data saved on this phone.')
      : sync.syncing ? `Syncing ${plural(sync.pending, 'change')}…`
      : sync.pending ? `${plural(sync.pending, 'change')} waiting to sync`
      : 'Everything is saved to your account';

  const current: ThemeMode = Platform.OS === 'ios' ? themeMode : 'system';

  return (
    <Page>
      <Stack.Screen options={{ title: 'Settings' }} />

      <Section title="Appearance" footer={Platform.OS === 'ios'
        ? `The app restarts to apply a change. It is ${isDark ? 'dark' : 'light'} right now.`
        : 'In the browser the app follows your system setting.'}>
        {THEMES.map(t => {
          const on = current === t.mode;
          return (
            <Item key={t.mode} label={t.label} sub={t.sub} chevron={false}
              right={on ? <Ionicons name="checkmark" size={20} color={C.accent} /> : undefined}
              onPress={() => { if (!on && Platform.OS === 'ios') applyTheme(t.mode); }} />
          );
        })}
      </Section>

      <Section title="Devices">
        <Item icon="thermometer" tint={C.orange} label="Kestrel"
          sub={kestrel.status === 'connected' ? `Connected · ${kestrel.name}` : 'Live weather for the range screen and sessions'}
          onPress={() => go('/kestrel')} />
        <Item icon="bluetooth" tint={C.blue} label="Bluetooth devices" sub="Rangefinders and other gear" onPress={() => go('/bluetooth')} />
      </Section>

      <Section title="Data">
        <Item icon={sync.offline ? 'cloud-offline' : 'cloud-done'} tint={sync.failed.length ? C.red : sync.offline || sync.pending ? C.orange : C.green}
          label="Sync" sub={syncSub} chevron={false}
          right={<Text style={st.link}>Sync now</Text>}
          onPress={() => { syncNow(); toast('Syncing', 'info'); }} />
        <Item icon="book" tint={C.teal} label="Published load data" sub="Start and max charges from the makers" onPress={() => go('/load-data')} />
        <Item icon="cloud-download" tint={C.green} label="Import Garmin chronograph files" onPress={() => go('/import')} />
        {idsPending > 0 ? (
          <Item icon="pricetags" tint={C.orange} label="Switch to per-rifle load IDs" sub={`${plural(idsPending, 'load')} to update. Old IDs stay attached.`} onPress={() => go('/load-ids')} />
        ) : (
          <Item icon="pricetags" tint={C.purple} label="Load IDs" sub="Rifle codes and numbering" onPress={() => go('/load-ids')} />
        )}
      </Section>

      <Section title="Account">
        <Item icon="person" tint={C.textSoft} label={email || 'Signed in'} sub={email ? 'Signed in' : undefined} chevron={false} />
        <Item icon="log-out-outline" tone="danger" label="Sign out" chevron={false} onPress={signOut} />
      </Section>

      <Section title="About this app" footer={updateNote || 'Updates arrive over the air and apply when the app restarts. A new version number means a new install.'}>
        <Item label="Version" value={[version || 'Unknown', build ? `(${build})` : ''].filter(Boolean).join(' ')} chevron={false} />
        <Item label="Update" sub={updateLine} chevron={false} subLines={3} />
        {Updates?.channel ? <Item label="Channel" value={Updates.channel} chevron={false} /> : null}
        {Updates?.runtimeVersion ? <Item label="Runtime" value={Updates.runtimeVersion} chevron={false} /> : null}
        <Item label="Touch feedback" value={Platform.OS === 'web' ? 'Not in the browser' : hapticsAvailable ? 'On' : 'Needs the next build'} chevron={false} />
      </Section>
      <Button label="Check for updates" kind="tinted" icon="refresh" onPress={checkForUpdate} loading={checking} />
    </Page>
  );
}

const st = StyleSheet.create({
  link: { fontFamily: F.semibold, fontSize: 15, color: C.accent },
});
