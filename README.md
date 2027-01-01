# LRS Tracker Mobile

## Setup (exact steps)

```bash
# 1. Install dependencies
npm install

# 2. Start
npx expo start --clear
```

Then open **Expo Go** on your iPhone and scan the QR code.

## Notes
- Native modules (camera/photos, image resizing, Bluetooth) need an EAS build:
  `eas build --profile preview --platform ios`. Expo Go can't run them.
- Older builds keep working: photo and Bluetooth screens say an update is needed.
- Data syncs via Supabase

## Load IDs and ballistics (October 2026 update)
1. In Supabase → SQL Editor, run `supabase-migration-ids-ballistics.sql` once (adds columns, backs up current IDs, links loads to rifles).
2. Open **Reloads** → tap **Switch to per-rifle load IDs** → check the preview → **Apply**. Old IDs and lot numbers stay on each load.
3. Name Garmin Xero sessions with the load ID (e.g. `25CM-007`) and imports land on that load.

No new native modules: works with the existing dev build and Expo Go.

Ballistics engine: `lib/ballistics/` (point-mass RK4, G1/G7, truing). After changing it, run
`npx tsx scripts/validate-ballistics.ts` — it checks against reference trajectories and truing round trips.

## Photos, group measuring and Bluetooth (October 2026 update)
1. In Supabase → SQL Editor, run `supabase-migration-photos.sql` once (adds `rifles.photo` and a private `rifle-photos` storage bucket with per-user access).
2. `npm install`, then build: `eas build --profile preview --platform ios` and install the build.

- **Measure a group from a photo** (load → *Measure a target photo*): finds the 1" grid, corrects perspective with a
  homography fitted to every grid line, finds holes (touching holes split by circle fitting), and lets you tap to add or
  remove holes and mark the aim point. Code: `lib/vision/`. Check it with `scripts/vision` (synthetic targets with known holes).
- **Rifle photos**: rifle page → *Add a photo*. Stored in Supabase Storage, cached on the phone for offline use.
- **Kestrel**: Home → Devices → Kestrel. Connect, then *Match to your Kestrel* once (type what its screen shows) so the
  app learns where each value sits in the LiNK data (`lib/kestrelDecode.ts`). Conditions screens then offer a one-tap fill.
- **Bluetooth devices**: an explorer that logs everything a device sends (for adding a SIG Kilo reader).

## Published load data (October 2026 update)
Run `supabase-migration-load-data.sql` once in the Supabase SQL editor. Then Home → *Published load data* (or the book
icon on Reloads) lists your published data by cartridge and the bullet/powder combinations your loads use that have none.

- Rows are copied by hand from the maker's current data (Hodgdon, Alliant, Vihtavuori, Sierra, Hornady…, linked from the
  screen) with source, page and the date checked. Nothing is bundled: Hornady's data is paid and Sierra's sheets say
  "do not redistribute", and charge weights should never come from anywhere but the current source.
- On a load: where its charge sits between start and max, a ladder planned from start to max (never past it), the
  book's COAL and trim length, and warnings when a charge is over max or the measured velocity is well above the book
  for that charge (allowing ~25 fps per inch of barrel difference). Logic: `lib/loadData.ts`.
