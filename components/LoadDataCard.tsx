// Published load data on a load: where its charge sits between the published
// start and max, the book's velocity and COAL, and warnings when a load is
// over max or faster than the book.
import { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, F } from '../lib/theme';
import type { Load, Rifle } from '../lib/supabase';
import { num } from '../lib/ballisticProfile';
import { shortDate } from '../lib/metrics';
import { Match, TOP_FRACTION, chargesOf, fasterThanBook, isStale, placement } from '../lib/loadData';

const gr = (v: number) => `${v.toFixed(1)} gr`;
// "Oct 10", or "Jan 2, 2023" when it isn't this year
const checkedText = (d?: string) => {
  if (!d) return '';
  const y = d.slice(0, 4);
  return y && y !== String(new Date().getFullYear()) ? `${shortDate(d)}, ${y}` : shortDate(d);
};
const fps = (v: number) => `${Math.round(v).toLocaleString('en-US')} fps`;

// start → max bar with the load's charges marked
export function Band({ start, max, main, ticks }: { start: number | null; max: number; main: number | null; ticks: number[] }) {
  const [w, setW] = useState(0);
  const s = start ?? max * 0.9;
  const pad = 0.035 * max;
  const all = main != null ? [...ticks, main] : ticks;
  const lo = Math.min(s, ...all) - pad, hi = Math.max(max, ...all) + pad;
  const X = (v: number) => ((v - lo) / (hi - lo)) * w;
  const top = TOP_FRACTION * max;
  return (
    <View style={st.band} onLayout={e => setW(e.nativeEvent.layout.width)}>
      {w > 0 && (
        <>
          <View style={[st.track, { left: 0, width: X(s), backgroundColor: C.surface }]} />
          <View style={[st.track, { left: X(s), width: X(top) - X(s), backgroundColor: C.accent + '66' }]} />
          <View style={[st.track, { left: X(top), width: X(max) - X(top), backgroundColor: C.orange + '99' }]} />
          <View style={[st.track, { left: X(max), width: w - X(max), backgroundColor: C.red + '55' }]} />
          {ticks.map((c, i) => (
            <View key={i} style={[st.tick, { left: X(c) - 0.75 }]} />
          ))}
          {main != null && (
            <>
              <View style={[st.marker, { left: X(main) - 1 }]} />
              <Text style={[st.markerText, { left: Math.min(Math.max(0, X(main) - 30), w - 60) }]}>{gr(main)}</Text>
            </>
          )}
          {start != null && <Text style={[st.end, { left: Math.min(Math.max(0, X(s) - 32), w - 64) }]}>{`start ${start.toFixed(1)}`}</Text>}
          <Text style={[st.end, { left: Math.min(Math.max(0, X(max) - 32), w - 64) }]}>{`max ${max.toFixed(1)}`}</Text>
        </>
      )}
    </View>
  );
}

export function PublishedCard({ match, load, rifle, actions = [], onEdit }: {
  match: Match; load: Partial<Load>; rifle?: Rifle | null;
  actions?: { label: string; onPress: () => void }[]; onEdit?: () => void;
}) {
  const e = match.entry;
  const max = num(e.max_gr), start = num(e.start_gr);
  const charges = chargesOf(load);
  const highest = charges.length ? Math.max(...charges) : null;
  // the marker is the load's own charge; ladder steps and range ends are ticks
  const single = /\d\s*[-–]\s*\d/.test(load.charge || '') ? null : num(load.charge);
  const main = single ?? highest;
  const ticks = [...new Set(charges)].filter(c => c !== main);
  const where = highest != null ? placement(e, highest) : null;
  const fast = fasterThanBook(e, load, rifle);
  const warnings: { tone: 'red' | 'orange' | 'muted'; text: string }[] = [];
  if (where?.zone === 'over' && max != null) {
    warnings.push({ tone: 'red', text: `${gr(highest!)} is over the published max of ${gr(max)}. Don't load it.` });
  } else if (where?.zone === 'top') {
    warnings.push({ tone: 'orange', text: `${gr(highest!)} is within 3% of max. Work up in small steps and stop at the first pressure sign.` });
  } else if (where?.zone === 'below') {
    warnings.push({ tone: 'muted', text: 'Below the published start. Some powders burn erratically when reduced too far.' });
  }
  if (fast) {
    warnings.push({ tone: 'orange', text: `Faster than the book: ${fps(fast.measured)} against about ${fps(fast.expected)} for ${gr(fast.charge)}${num(rifle?.barrel_len) && num(e.barrel_in) ? `, allowing for your ${num(rifle?.barrel_len)}" barrel` : ''}. More speed than the book usually means more pressure. Don't go higher.` });
  }
  if (isStale(e)) warnings.push({ tone: 'muted', text: 'This data was checked over two years ago (or never dated). Makers revise data, so check it again.' });

  const facts = [
    start != null && `Start ${gr(start)}${num(e.start_fps) ? ` · ${fps(num(e.start_fps)!)}` : ''}`,
    max != null && `Max ${gr(max)}${e.compressed ? ' (compressed)' : ''}${num(e.max_fps) ? ` · ${fps(num(e.max_fps)!)}` : ''}`,
    [e.coal && `COAL ${e.coal}`, e.barrel_in && `${e.barrel_in}" test barrel`, e.trim_to && `trim to ${e.trim_to}`].filter(Boolean).join(' · '),
    [e.primer, e.brass].filter(Boolean).join(' · '),
  ].filter(Boolean) as string[];

  return (
    <View style={st.card}>
      <View style={st.head}>
        <Ionicons name="book-outline" size={16} color={C.accent} />
        <Text style={st.title}>Published data</Text>
        <Text style={st.source} numberOfLines={1}>{[e.source || 'Source?', checkedText(e.checked_on)].filter(Boolean).join(' · ')}</Text>
      </View>
      {match.quality === 'maker' && <Text style={st.sub}>{`For ${e.bullet_wt} gr ${e.bullet}. Your load names only the maker.`}</Text>}
      {max != null && <Band start={start} max={max} main={main} ticks={ticks} />}
      {facts.map(f => <Text key={f} style={st.fact}>{f}</Text>)}
      {e.page ? <Text style={st.page} numberOfLines={1}>{e.page}</Text> : null}
      {warnings.map(w => (
        <View key={w.text} style={[st.warn, { borderLeftColor: w.tone === 'red' ? C.red : w.tone === 'orange' ? C.orange : C.border }]}>
          <Text style={st.warnText}>{w.text}</Text>
        </View>
      ))}
      {(actions.length > 0 || onEdit) && (
        <View style={st.actions}>
          {actions.map(a => (
            <TouchableOpacity key={a.label} style={st.action} onPress={a.onPress}><Text style={st.actionText}>{a.label}</Text></TouchableOpacity>
          ))}
          {onEdit && <TouchableOpacity style={st.actionQuiet} onPress={onEdit}><Text style={st.actionQuietText}>Edit data</Text></TouchableOpacity>}
        </View>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  card:        { backgroundColor: C.card, borderRadius: 14, padding: 14, marginTop: 14 },
  head:        { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title:       { fontFamily: F.bold, fontSize: 15, color: C.text },
  source:      { flex: 1, textAlign: 'right', fontFamily: F.regular, fontSize: 13, color: C.textSoft },
  sub:         { fontFamily: F.regular, fontSize: 13, color: C.textSoft, marginTop: 4 },
  band:        { height: 52, marginTop: 10, marginBottom: 4 },
  track:       { position: 'absolute', top: 18, height: 10 },
  tick:        { position: 'absolute', top: 15, width: 1.5, height: 16, backgroundColor: C.textSoft },
  marker:      { position: 'absolute', top: 13, width: 2, height: 20, backgroundColor: C.text },
  markerText:  { position: 'absolute', top: -2, width: 60, textAlign: 'center', fontFamily: F.numBold, fontSize: 12, color: C.text },
  end:         { position: 'absolute', top: 33, width: 64, textAlign: 'center', fontFamily: F.numMedium, fontSize: 11, color: C.muted },
  fact:        { fontFamily: F.numMedium, fontSize: 15, color: C.text, marginTop: 3 },
  page:        { fontFamily: F.regular, fontSize: 12, color: C.muted, marginTop: 4 },
  warn:        { borderLeftWidth: 3, paddingLeft: 10, paddingVertical: 4, marginTop: 8 },
  warnText:    { fontFamily: F.regular, fontSize: 14, color: C.text, lineHeight: 19 },
  actions:     { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  action:      { backgroundColor: C.accent + '22', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  actionText:  { fontFamily: F.bold, fontSize: 14, color: C.accent },
  actionQuiet: { backgroundColor: C.surface, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  actionQuietText: { fontFamily: F.semibold, fontSize: 14, color: C.textSoft },
});
