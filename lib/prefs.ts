// Small things the app remembers on this phone between launches.
import AsyncStorage from '@react-native-async-storage/async-storage';

// The tab that was open last, so the app reopens on the range screen if
// that's where it was left (the old "Field mode" behaviour).
export const LAST_TAB_KEY = 'lrs.lastTab';
const LEGACY_MODE_KEY = 'lrs.mode';   // 'field' | 'full' from before the Range tab existed

export const rememberTab = (name: string) => { AsyncStorage.setItem(LAST_TAB_KEY, name).catch(() => {}); };

export async function shouldOpenOnRange(): Promise<boolean> {
  try {
    const [tab, mode] = await Promise.all([AsyncStorage.getItem(LAST_TAB_KEY), AsyncStorage.getItem(LEGACY_MODE_KEY)]);
    return tab ? tab === 'range' : mode === 'field';
  } catch { return false; }
}
