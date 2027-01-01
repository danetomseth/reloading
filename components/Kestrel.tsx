// Kestrel helpers for the conditions forms: one tap reads the Kestrel
// (connecting first if needed) and fills the form.
import { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { C, F, R, alpha } from '../lib/theme';
import { toast } from './Toast';
import { connectKestrel, isFresh, useKestrel } from '../lib/kestrel';
import { QUANTITIES, Quantity } from '../lib/kestrelDecode';

export const fmtKestrel = (q: Quantity, v: number) => {
  const spec = QUANTITIES.find(x => x.key === q)!;
  return `${v.toFixed(spec.digits)}${spec.unit === '°F' || spec.unit === '%' ? '' : ' '}${spec.unit}`;
};

// text values for the forms
export const kestrelText = (q: Quantity, v: number) => v.toFixed(QUANTITIES.find(x => x.key === q)!.digits);

// On a conditions form: one tap connects to the remembered Kestrel if needed,
// waits for a reading and fills it in. Nothing is filled without a tap.
export function KestrelFill({ fields, onFill, label = 'Fill', flush }: {
  fields: Quantity[]; onFill: (v: Partial<Record<Quantity, number>>) => void; label?: string;
  flush?: boolean;   // no space above: it sits right under a section title
}) {
  const router = useRouter();
  const k = useKestrel();
  const [want, setWant] = useState(false);     // tapped: fill as soon as a reading arrives
  const [hint, setHint] = useState<string | null>(null);
  const have = fields.filter(q => k.values[q] != null);
  const fresh = isFresh(k) && have.length > 0;
  const learned = fields.some(q => k.map[q]);
  const tried = useRef(false);                   // the tap's connect attempt has started
  const onFillRef = useRef(onFill);
  onFillRef.current = onFill;

  const current = () => {
    const vals: Partial<Record<Quantity, number>> = {};
    have.forEach(q => { vals[q] = k.values[q]; });
    return vals;
  };

  // the reading the tap was waiting for
  useEffect(() => {
    if (!want) return;
    if (fresh) { setWant(false); setHint(null); onFillRef.current(current()); toast('Filled from your Kestrel'); return; }
    if (k.status === 'connecting' || k.status === 'connected') { tried.current = true; return; }
    if (tried.current) { setWant(false); setHint(k.message ?? 'Couldn’t reach the Kestrel.'); }
  }, [want, fresh, k.status, k.updated]);

  // give up waiting after a while
  useEffect(() => {
    if (!want || k.status !== 'connected') return;
    const t = setTimeout(() => { setWant(false); setHint('No reading from the Kestrel yet. Check it’s on and close by, then tap again.'); }, 15000);
    return () => clearTimeout(t);
  }, [want, k.status]);

  const read = () => {
    setHint(null);
    if (!learned) { router.push('/kestrel' as any); return; }
    tried.current = k.status === 'connected';
    setWant(true);
    if (k.status !== 'connected') connectKestrel();
  };

  if (k.status === 'connecting' || (want && !fresh)) {
    return (
      <View style={[st.row, flush && st.flush]}>
        <ActivityIndicator size="small" color={C.accent} />
        <Text style={st.text} numberOfLines={1}>{k.status === 'connecting' ? (k.message ?? 'Connecting to Kestrel…') : 'Reading the Kestrel…'}</Text>
        <TouchableOpacity onPress={() => setWant(false)} hitSlop={8}><Text style={st.quiet}>Cancel</Text></TouchableOpacity>
      </View>
    );
  }
  if (fresh) {
    return (
      <TouchableOpacity style={[st.row, flush && st.flush]} activeOpacity={0.7} onPress={() => { onFill(current()); toast('Filled from your Kestrel'); }}>
        <Ionicons name="bluetooth" size={18} color={C.accent} />
        <Text style={st.text} numberOfLines={2}>{have.map(q => fmtKestrel(q, k.values[q]!)).join(' · ')}</Text>
        <View style={st.pill}><Text style={st.action}>{label}</Text></View>
      </TouchableOpacity>
    );
  }
  if (k.status === 'connected' && !learned) {
    return (
      <TouchableOpacity style={[st.row, flush && st.flush]} activeOpacity={0.7} onPress={() => router.push('/kestrel' as any)}>
        <Ionicons name="bluetooth" size={16} color={C.accent} />
        <Text style={st.text} numberOfLines={1}>Kestrel connected. Match its readings once to use them.</Text>
        <Ionicons name="chevron-forward" size={15} color={C.muted} />
      </TouchableOpacity>
    );
  }
  return (
    <View>
      <TouchableOpacity style={[st.row, flush && st.flush]} activeOpacity={0.7} onPress={read}>
        <Ionicons name="bluetooth-outline" size={18} color={C.accent} />
        <Text style={st.text} numberOfLines={1}>{learned ? 'Read from your Kestrel' : 'Set up your Kestrel'}</Text>
        {learned
          ? <View style={st.pill}><Text style={st.action}>Read</Text></View>
          : <Ionicons name="chevron-forward" size={15} color={C.muted} />}
      </TouchableOpacity>
      {hint && (
        <TouchableOpacity onPress={() => router.push('/kestrel' as any)} activeOpacity={0.7}>
          <Text style={st.hint}>{hint} <Text style={{ color: C.accent }}>Kestrel settings</Text></Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  row:    { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.card, borderRadius: R.lg, paddingHorizontal: 14, paddingVertical: 9, minHeight: 50, marginTop: 10 },
  flush:  { marginTop: 0 },
  text:   { flex: 1, fontFamily: F.medium, fontSize: 15, color: C.text },
  pill:   { backgroundColor: alpha(C.accent, 0.18), borderRadius: 16, paddingHorizontal: 14, paddingVertical: 6 },
  action: { fontFamily: F.semibold, fontSize: 15, color: C.accent },
  quiet:  { fontFamily: F.medium, fontSize: 15, color: C.muted },
  hint:   { fontFamily: F.regular, fontSize: 13, color: C.textSoft, marginTop: 6, marginHorizontal: 4, lineHeight: 18 },
});
