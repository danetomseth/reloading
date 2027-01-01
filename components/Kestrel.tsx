// Kestrel helpers for the conditions forms: a one-tap fill from the live
// reading, or a link to connect.
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { C, F } from '../lib/theme';
import { isFresh, useKestrel } from '../lib/kestrel';
import { QUANTITIES, Quantity } from '../lib/kestrelDecode';

export const fmtKestrel = (q: Quantity, v: number) => {
  const spec = QUANTITIES.find(x => x.key === q)!;
  return `${v.toFixed(spec.digits)}${spec.unit === '°F' || spec.unit === '%' ? '' : ' '}${spec.unit}`;
};

// text values for the forms
export const kestrelText = (q: Quantity, v: number) => v.toFixed(QUANTITIES.find(x => x.key === q)!.digits);

export function KestrelFill({ fields, onFill, label = 'Fill' }: {
  fields: Quantity[]; onFill: (v: Partial<Record<Quantity, number>>) => void; label?: string;
}) {
  const router = useRouter();
  const k = useKestrel();
  const have = fields.filter(q => k.values[q] != null);
  if (k.status === 'connecting') {
    return (
      <View style={st.row}>
        <ActivityIndicator size="small" color={C.accent} />
        <Text style={st.text}>{k.message ?? 'Connecting to Kestrel…'}</Text>
      </View>
    );
  }
  if (isFresh(k) && have.length) {
    const vals: Partial<Record<Quantity, number>> = {};
    have.forEach(q => { vals[q] = k.values[q]; });
    return (
      <TouchableOpacity style={st.row} activeOpacity={0.7} onPress={() => onFill(vals)}>
        <Ionicons name="bluetooth" size={16} color={C.accent} />
        <Text style={st.text} numberOfLines={1}>{have.map(q => fmtKestrel(q, k.values[q]!)).join(' · ')}</Text>
        <Text style={st.action}>{label}</Text>
      </TouchableOpacity>
    );
  }
  return (
    <TouchableOpacity style={st.row} activeOpacity={0.7} onPress={() => router.push('/kestrel' as any)}>
      <Ionicons name="bluetooth-outline" size={16} color={C.accent} />
      <Text style={st.text} numberOfLines={1}>
        {k.status === 'connected' ? 'Kestrel connected. Match its readings to use them.' : 'Read conditions from your Kestrel'}
      </Text>
      <Ionicons name="chevron-forward" size={15} color={C.muted} />
    </TouchableOpacity>
  );
}

const st = StyleSheet.create({
  row:    { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.card, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11, marginTop: 10 },
  text:   { flex: 1, fontFamily: F.medium, fontSize: 15, color: C.text },
  action: { fontFamily: F.semibold, fontSize: 15, color: C.accent },
});
