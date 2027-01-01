# LRS Tracker Mobile

## Setup (exact steps)

```bash
# 1. Install dependencies
npm install

# 2. Start
npx expo start --clear
```

Then open **Expo Go** on your iPhone and scan the QR code.

## Preview on your computer (no phone deploy)

Edits show up instantly (live reload) in every option below. Run `npm install` first after pulling.

### Option 1: Web browser (fastest, nothing else to install)
```bash
npm run web
```
Opens the app at http://localhost:8081. Press `Cmd+Option+I` and use the device toolbar (iPhone size) so it looks like a phone.

Works differently on web:
- Pop-up confirms (`Alert.alert`) don't show, so sign out, delete and "apply" confirms do nothing. Test those on a simulator or phone.
- CSV / Xero import and file export use native file access and may not work.
- Appearance setting is iOS-only; web follows your Mac's light/dark mode.
- Offline cache lives in the browser's local storage, separate from the phone's. To test offline: DevTools → Network → set throttling to **Offline**, then reload a screen. Cached lists should still show; saves will fail, same as on the phone.

### Option 2: iOS Simulator (closest to the real app)
Needs Xcode from the Mac App Store (open it once to finish setup).
```bash
npm run ios
```
The first run builds the dev client into the Simulator (several minutes). After that, just run `npx expo start` and press `i`. Simulate no signal by turning off your Mac's Wi-Fi.

### Option 3: Your phone, without a new deploy
If the dev build is already installed on your phone, `npx expo start`, then open the LRS Tracker dev app on the phone (same Wi-Fi) and pick the server. JS changes reload live. You only need a new EAS build when native modules change.

## Notes
- Native modules (Bluetooth, camera/photos, image resizing) need a new dev build
  (`eas build --profile development --platform ios`). Expo Go, the browser and the Simulator can't use Bluetooth or the camera;
  older builds keep working and the photo and Bluetooth screens say an update is needed.
- Data syncs via Supabase

## How the app is laid out (January 2027 redesign)
Five tabs: **Home** (what's next, recent sessions, shortcuts), **Rifles**, **Loads**, **Range** and **Field log**.

- **Range** is the screen for the firing line: pick the rifle and load once, set the distance and wind, and read the
  dial-up in large type. It keeps the screen awake, works with no signal and hands the shot straight to a new field log
  session. The app reopens on Range if that's where you left it. It replaces the old Field mode.
- **Solver** (Home → *Ballistic solver*, or from a load or the Range tab) has the full dope table, range card and hit odds.
- **Settings** (the gear on Home) holds the Kestrel and other Bluetooth devices, appearance, data tools, sign out and an
  **About** section showing the app version, build and which `eas update` is running.
- Forms keep their main action pinned to the bottom, choices open in a sheet instead of long chip rows, and a new
  session starts from the rifle and load you shot last. An unsaved new session is kept as a draft if you leave it.

The shared building blocks are in `components/Form.tsx`, `components/Sheet.tsx`, `components/Screen.tsx` and
`components/Toast.tsx`. Haptics (`expo-haptics`) need a build that includes the module; on an older build they are
skipped and everything else works (`lib/feedback.ts`).

## Load IDs and ballistics (October 2026 update)
1. In Supabase → SQL Editor, run `supabase-migration-ids-ballistics.sql` once (adds columns, backs up current IDs, links loads to rifles).
2. Open **Settings** (the gear on Home) → **Load IDs** → check the preview → **Apply**. Old IDs and lot numbers stay on each load.
3. Name Garmin Xero sessions with the load ID (e.g. `25CM-007`) and imports land on that load.

No new native modules: works with the existing dev build and Expo Go.

Ballistics engine: `lib/ballistics/` (point-mass RK4, G1/G7, truing). After changing it, run
`npx tsx scripts/validate-ballistics.ts` — it checks against reference trajectories and truing round trips.

## Offline use
All data (rifles, loads, sessions, groups) is kept on the phone and refreshed on every launch, foreground and pull-to-refresh, so everything is viewable with no signal.
Edits made offline are saved on the phone straight away and synced in order when the connection returns; Home and the Range tab show a banner while changes are waiting.
The data layer is `lib/cache.ts` (reads: `cachedList` / `cachedGet`; writes go through `db.*` → `offlineWrite`). Signing out clears the offline copy.

## Manual load data
Published load tables live in `lib/manualData.ts` (currently Hornady 12th Edition, 300 Norma Mag: 220 ELD-X and 250 A-Tip Match).
When a load's caliber or rifle name matches a cartridge there and the bullet weight matches, the load form shows the published
start-to-max charges for the chosen powder, can plan a ladder from start toward max, and can fill primer, brass, trim length and Hornady COAL.
Charges above the published max are flagged. To add more, send screenshots of the manual pages and copy a table block in that file.

## Kestrel weather (January 2027 update)
Settings (the gear on Home) → **Kestrel**. Turn the Kestrel's Bluetooth on (Menu → Connections → Bluetooth), tap Connect, then
**Match to your Kestrel** once: type what its screen shows (temperature, humidity, station pressure, wind) and the app
learns where each value sits in the LiNK data (`lib/kestrelDecode.ts`), remembered on the phone. Kestrel doesn't
publish that format, so it's learned rather than hard-coded.

After that, the Range tab, the solver and the session form show the live reading with a one-tap **Fill** for
temperature, station pressure, humidity and wind. Connection code: `lib/kestrel.ts` and `lib/ble.ts`.
**Settings → Bluetooth devices** logs everything a device sends, for debugging or adding other gear.

## Photos and group measuring
1. In Supabase → SQL Editor, run `supabase-migration-photos.sql` once (adds `rifles.photo` and a private `rifle-photos` storage bucket with per-user access).
2. `npm install`, then build: `eas build --profile preview --platform ios` and install the build.

- **Measure a group from a photo** (load → *Measure a target photo*): finds the 1" grid, corrects perspective with a
  homography fitted to every grid line, finds holes (touching holes split by circle fitting), and lets you tap to add or
  remove holes and mark the aim point. Code: `lib/vision/`. Check it with `scripts/vision` (synthetic targets with known holes).
- **Rifle photos**: rifle page → *Add a photo*. Stored in Supabase Storage, cached on the phone for offline use.

## Factory ammo on a rifle
Run `supabase-migration-factory-ammo.sql` once in the Supabase SQL editor (adds `kind`, `maker` and `product` to `loads`).
Then rifle page → *Factory ammo* (quick action or the *Factory ammo* section), or pick *Factory ammo* under *Ammo type*
on any new load. Factory ammo is a row in `loads` with `kind = 'factory'`, numbered like a load (25CM-008), so range
sessions, plotted groups, chrono imports, the Range tab, Truing and the solver all work with it. Its form asks for maker,
product, bullet, weight, BC, velocity (box number until chronographed), caliber and lot number, and skips powder,
seating, case prep, published data and ladders. Handloads still save without the migration.

## Your own published load data (Supabase)
Run `supabase-migration-load-data.sql` once in the Supabase SQL editor. Then Home → *Published load data* (also at the
bottom of the Loads tab) lists your published data by cartridge and the bullet/powder combinations your loads use that have none.

- Rows are copied by hand from the maker's current data (Hodgdon, Alliant, Vihtavuori, Sierra, Hornady…, linked from the
  screen) with source, page and the date checked. Nothing is bundled: Hornady's data is paid and Sierra's sheets say
  "do not redistribute", and charge weights should never come from anywhere but the current source.
- On a load: where its charge sits between start and max, a ladder planned from start to max (never past it), the
  book's COAL and trim length, and warnings when a charge is over max or the measured velocity is well above the book
  for that charge (allowing ~25 fps per inch of barrel difference). Logic: `lib/loadData.ts`.
