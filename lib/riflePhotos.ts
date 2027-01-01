// Rifle photos: kept in a private Supabase Storage bucket, in a folder per
// user, and cached on the phone so they show offline and load once.
// rifles.photo holds the storage path of the full image; a small thumbnail
// sits beside it (same name, "-thumb").
import { useEffect, useState } from 'react';
import { Directory, File, Paths } from 'expo-file-system';
import { db, supabase, Rifle } from './supabase';
import { preparePhoto, readBytes } from './photos';

const BUCKET = 'rifle-photos';
const MIGRATION = '\n\nRun supabase-migration-photos.sql in the Supabase SQL editor, then try again.';

export type PhotoKind = 'full' | 'thumb';
export const thumbOf = (path: string) => path.replace(/\.jpg$/i, '-thumb.jpg');
const keyFor = (path: string, kind: PhotoKind) => (kind === 'thumb' ? thumbOf(path) : path);

function cacheDir(): Directory {
  const d = new Directory(Paths.document, 'rifle-photos');
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return d;
}
const cacheFile = (path: string) => new File(cacheDir(), path.replace(/[^A-Za-z0-9._-]/g, '_'));

const known = new Map<string, string>();                    // storage path → local uri
const pending = new Map<string, Promise<string | null>>();

// Local copy of a stored photo, downloading it the first time.
export function localPhoto(path: string): Promise<string | null> {
  const hit = known.get(path);
  if (hit) return Promise.resolve(hit);
  let p = pending.get(path);
  if (p) return p;
  p = (async () => {
    const f = cacheFile(path);
    if (!f.exists) {
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 600);
      if (error || !data?.signedUrl) return null;
      await File.downloadFileAsync(data.signedUrl, f, { idempotent: true });
    }
    known.set(path, f.uri);
    return f.uri;
  })().catch(() => null).finally(() => { pending.delete(path); });
  pending.set(path, p);
  return p;
}

export function useRiflePhoto(path: string | null | undefined, kind: PhotoKind): string | null {
  const key = path ? keyFor(path, kind) : null;
  const [uri, setUri] = useState<string | null>(key ? known.get(key) ?? null : null);
  useEffect(() => {
    if (!key) { setUri(null); return; }
    const hit = known.get(key);
    if (hit) { setUri(hit); return; }
    let live = true;
    setUri(null);
    localPhoto(key).then(u => { if (live) setUri(u); });
    return () => { live = false; };
  }, [key]);
  return uri;
}

const explain = (msg: string) =>
  /bucket not found|not found|column|schema cache|row-level security|violates|policy/i.test(msg) ? msg + MIGRATION : msg;

function forget(path: string) {
  for (const p of [path, thumbOf(path)]) {
    known.delete(p);
    try { const f = cacheFile(p); if (f.exists) f.delete(); } catch { /* already gone */ }
  }
  supabase.storage.from(BUCKET).remove([path, thumbOf(path)]).catch(() => undefined);
}

function keepLocal(path: string, uri: string) {
  try {
    const dest = cacheFile(path);
    if (dest.exists) dest.delete();
    new File(uri).copy(dest);
    known.set(path, dest.uri);
  } catch { /* it will download instead */ }
}

// Store a new photo for the rifle (replacing any old one). Returns an error
// message, or null when saved.
export async function setRiflePhoto(rifle: Rifle, uri: string): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession();
  const userId = session?.user?.id;
  if (!userId) return 'Sign in again to add photos.';
  try {
    const full = await preparePhoto(uri, 1600, 0.82);
    const thumb = await preparePhoto(full.uri, 360, 0.8);
    const path = `${userId}/${rifle.id}-${Date.now().toString(36)}.jpg`;
    for (const [p, file] of [[path, full], [thumbOf(path), thumb]] as const) {
      const bytes = await readBytes(file.uri);
      const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const { error } = await supabase.storage.from(BUCKET).upload(p, body, { contentType: 'image/jpeg', upsert: true });
      if (error) return explain(error.message);
    }
    const { error } = await db.rifles.update(rifle.id, { photo: path });
    if (error) {
      supabase.storage.from(BUCKET).remove([path, thumbOf(path)]).catch(() => undefined);
      return explain(error.message);
    }
    keepLocal(path, full.uri);
    keepLocal(thumbOf(path), thumb.uri);
    if (rifle.photo && rifle.photo !== path) forget(rifle.photo);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : 'The photo could not be saved.';
  }
}

export async function clearRiflePhoto(rifle: Rifle): Promise<string | null> {
  if (!rifle.photo) return null;
  const { error } = await db.rifles.update(rifle.id, { photo: null });
  if (error) return explain(error.message);
  forget(rifle.photo);
  return null;
}

// when a rifle is deleted
export function dropRiflePhoto(path?: string | null) {
  if (path) forget(path);
}
