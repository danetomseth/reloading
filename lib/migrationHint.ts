// Turns a Supabase "missing column" error into the SQL file that adds it.
// PostgREST says: Could not find the 'ranges' column of 'sessions' in the schema cache
const FILES: Record<string, string> = {
  'sessions.ranges': 'supabase-migration-sessions.sql',
  'sessions.rifle_id': 'supabase-migration-ids-ballistics.sql',
  'rifles.code': 'supabase-migration-ids-ballistics.sql',
  'rifles.zero_range': 'supabase-migration-ids-ballistics.sql',
  'rifles.photo': 'supabase-migration-photos.sql',
  'loads.legacy_ids': 'supabase-migration-ids-ballistics.sql',
  'loads.rifle_id': 'supabase-migration-ids-ballistics.sql',
  'loads.ballistics': 'supabase-migration-ids-ballistics.sql',
  'loads.load_id': 'supabase-migration-loads.sql',
  'loads.ladder': 'supabase-migration-loads.sql',
  'loads.kind': 'supabase-migration-factory-ammo.sql',
  'loads.maker': 'supabase-migration-factory-ammo.sql',
  'loads.product': 'supabase-migration-factory-ammo.sql',
};

/** Extra text to add to a save error, or '' when it isn't a missing-column error. */
export function migrationHint(message: string): string {
  if (!/column/i.test(message)) return '';
  const m = message.match(/'([^']+)' column of '([^']+)'/);
  if (m) {
    const [, col, table] = m;
    const file = FILES[`${table}.${col}`];
    if (file) return `\n\nRun ${file} in the Supabase SQL editor, then try again.`;
    return `\n\nAdd it in the Supabase SQL editor:\nalter table public.${table} add column if not exists ${col} text;\nnotify pgrst, 'reload schema';`;
  }
  return '\n\nA database column is missing. Run the supabase-migration-*.sql files in the Supabase SQL editor, then try again.';
}
