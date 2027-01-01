// Touch feedback and keeping the screen on.
//
// Both lean on native modules. Haptics (expo-haptics) only exists in builds
// made after it was added, so it is loaded defensively: on an older build the
// calls simply do nothing instead of crashing an over-the-air update.
import { useEffect } from 'react';
import { Platform } from 'react-native';

type HapticsModule = typeof import('expo-haptics');
type KeepAwakeModule = typeof import('expo-keep-awake');

let Haptics: HapticsModule | null = null;
let KeepAwake: KeepAwakeModule | null = null;
if (Platform.OS !== 'web') {
  try { Haptics = require('expo-haptics') as HapticsModule; } catch { Haptics = null; }
  try { KeepAwake = require('expo-keep-awake') as KeepAwakeModule; } catch { KeepAwake = null; }
}

export const hapticsAvailable = !!Haptics;

const quiet = (p: Promise<unknown> | undefined) => { p?.catch(() => {}); };

// a light tick: changing a segment, a chip, a stepper
export function tick() {
  try { quiet(Haptics?.selectionAsync()); } catch { /* not in this build */ }
}
// a firmer tap: primary buttons
export function thud() {
  try { quiet(Haptics?.impactAsync(Haptics.ImpactFeedbackStyle.Medium)); } catch { /* not in this build */ }
}
export function success() {
  try { quiet(Haptics?.notificationAsync(Haptics.NotificationFeedbackType.Success)); } catch { /* not in this build */ }
}
export function warning() {
  try { quiet(Haptics?.notificationAsync(Haptics.NotificationFeedbackType.Warning)); } catch { /* not in this build */ }
}

// Keep the screen from dimming while `on` is true (the range screen, on the gun).
export function useStayAwake(on: boolean, tag = 'lrs') {
  useEffect(() => {
    if (!on || !KeepAwake) return;
    let active = true;
    try { quiet(KeepAwake.activateKeepAwakeAsync(tag)); } catch { /* not supported here */ }
    return () => {
      if (!active) return;
      active = false;
      try { quiet(KeepAwake?.deactivateKeepAwake(tag)); } catch { /* not supported here */ }
    };
  }, [on, tag]);
}
