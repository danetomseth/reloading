// One load in a list: its ID, what it is made of, its best number and where
// it stands. Used wherever loads are listed so they always read the same way.
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, F, statusColor } from '../lib/theme';
import type { Load } from '../lib/supabase';
import { headline, recipe } from '../lib/metrics';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function LoadRow({ load, prefix, onPress, right }: {
  load: Load; prefix?: string; onPress?: () => void;
  right?: string;   // replaces the load's own headline number
}) {
  const status = load.status || 'testing';
  const color = statusColor(status);
  const sub = [prefix, recipe(load)].filter(Boolean).join(' · ');
  const value = right ?? headline(load);
  const body = (
    <View style={st.row}>
      <View style={[st.dot, { backgroundColor: color }]} />
      <View style={st.main}>
        <Text style={st.id} numberOfLines={1}>{load.load_id || 'No ID yet'}</Text>
        {sub ? <Text style={st.sub} numberOfLines={2}>{sub}</Text> : null}
      </View>
      <View style={st.side}>
        {value ? <Text style={st.value} numberOfLines={1}>{value}</Text> : null}
        <Text style={[st.status, { color }]} numberOfLines={1}>{cap(status)}</Text>
      </View>
      {onPress ? <Ionicons name="chevron-forward" size={16} color={C.muted} style={{ marginLeft: 6 }} /> : null}
    </View>
  );
  return onPress
    ? <TouchableOpacity activeOpacity={0.6} onPress={onPress} accessibilityRole="button"
        accessibilityLabel={`${load.load_id || 'Load'}, ${status}${value ? `, ${value}` : ''}`}>{body}</TouchableOpacity>
    : body;
}

const st = StyleSheet.create({
  row:    { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, minHeight: 60 },
  dot:    { width: 10, height: 10, borderRadius: 5, marginRight: 12 },
  main:   { flex: 1, minWidth: 0 },
  id:     { fontFamily: F.numMedium, fontSize: 17, color: C.text, fontVariant: ['tabular-nums'] },
  sub:    { fontFamily: F.regular, fontSize: 14, color: C.textSoft, marginTop: 2, lineHeight: 19 },
  side:   { alignItems: 'flex-end', marginLeft: 12 },
  value:  { fontFamily: F.numMedium, fontSize: 16, color: C.text, fontVariant: ['tabular-nums'] },
  status: { fontFamily: F.medium, fontSize: 12, marginTop: 2 },
});
