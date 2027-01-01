// Camera and photo-library access. These native modules arrive with a new app
// build, so they're looked up lazily: on an older build the photo features
// explain that instead of crashing, and over-the-air updates stay safe.
import { ActionSheetIOS, Alert, Linking, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { File } from 'expo-file-system';
import type * as PickerModule from 'expo-image-picker';
import type * as ManipulatorModule from 'expo-image-manipulator';

export const photosAvailable = (): boolean =>
  !!requireOptionalNativeModule('ExponentImagePicker') && !!requireOptionalNativeModule('ExpoImageManipulator');

export const NEEDS_BUILD =
  'Photos need the newest version of the app. Install the latest build (it adds camera and photo access), then this will work.';

const picker = (): typeof PickerModule => require('expo-image-picker');
const manipulator = (): typeof ManipulatorModule => require('expo-image-manipulator');

export type PhotoSource = 'camera' | 'library';
export type Photo = { uri: string; width: number; height: number };

// Ask where the photo comes from (native action sheet on iPhone).
export function chooseSource(extra?: { label: string; destructive?: boolean; onPress: () => void }): Promise<PhotoSource | null> {
  return new Promise(resolve => {
    const labels = ['Take photo', 'Choose from library', ...(extra ? [extra.label] : []), 'Cancel'];
    const handle = (i: number) => {
      if (i === 0) resolve('camera');
      else if (i === 1) resolve('library');
      else {
        if (extra && i === 2) extra.onPress();
        resolve(null);
      }
    };
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { options: labels, cancelButtonIndex: labels.length - 1, destructiveButtonIndex: extra?.destructive ? 2 : undefined },
        handle,
      );
    } else {
      Alert.alert('Photo', undefined, labels.map((label, i) => ({
        text: label, style: i === labels.length - 1 ? 'cancel' as const : extra?.destructive && i === 2 ? 'destructive' as const : 'default' as const,
        onPress: () => handle(i),
      })));
    }
  });
}

export async function pickPhoto(source: PhotoSource): Promise<string | null> {
  if (!photosAvailable()) { Alert.alert('Update the app', NEEDS_BUILD); return null; }
  const P = picker();
  if (source === 'camera') {
    const perm = await P.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera access is off', 'Allow camera access for LRS Tracker in Settings to take photos.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Open Settings', onPress: () => Linking.openSettings() },
      ]);
      return null;
    }
  }
  const options: PickerModule.ImagePickerOptions = { mediaTypes: ['images'], quality: 1, allowsEditing: false, exif: false };
  const res = source === 'camera' ? await P.launchCameraAsync(options) : await P.launchImageLibraryAsync(options);
  if (res.canceled || !res.assets?.length) return null;
  return res.assets[0].uri;
}

// Re-encode as an upright JPEG whose long side is at most `maxSide` pixels.
// Always redrawn, so EXIF rotation is baked into the pixels: the analysis and
// the on-screen image then agree.
export async function preparePhoto(uri: string, maxSide: number, compress = 0.9): Promise<Photo> {
  const M = manipulator();
  const ctx = M.ImageManipulator.manipulate(uri);
  const full = await ctx.renderAsync();
  const scale = Math.min(1, maxSide / Math.max(full.width, full.height));
  ctx.reset();
  ctx.resize({ width: Math.max(1, Math.round(full.width * scale)), height: Math.max(1, Math.round(full.height * scale)) });
  const ref = await ctx.renderAsync();
  const out = await ref.saveAsync({ format: M.SaveFormat.JPEG, compress });
  return { uri: out.uri, width: out.width, height: out.height };
}

// Cut a rectangle (whole pixels) out of a photo and scale it to `outWidth`.
export async function cropPhoto(uri: string, rect: { x: number; y: number; width: number; height: number }, outWidth: number, compress = 0.92): Promise<Photo> {
  const M = manipulator();
  const ctx = M.ImageManipulator.manipulate(uri);
  ctx.crop({ originX: rect.x, originY: rect.y, width: rect.width, height: rect.height });
  const w = Math.max(1, Math.min(rect.width, Math.round(outWidth)));
  if (w !== rect.width) ctx.resize({ width: w, height: Math.max(1, Math.round((rect.height * w) / rect.width)) });
  const ref = await ctx.renderAsync();
  const out = await ref.saveAsync({ format: M.SaveFormat.JPEG, compress });
  return { uri: out.uri, width: out.width, height: out.height };
}

export const readBytes = (uri: string): Promise<Uint8Array> => new File(uri).bytes();
