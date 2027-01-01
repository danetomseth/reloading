// Visual instruments: scope reticle with the aim point, a tap-to-set wind
// clock, and a tap-to-plot target for group analysis. Plain Views only, so
// they ship over the air.
import { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Pressable, GestureResponderEvent } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, F } from '../lib/theme';
import { tick } from '../lib/feedback';
import { Shot, groupStats } from '../lib/groups';

export function Line({ x1, y1, x2, y2, color, th = 1.5 }: { x1: number; y1: number; x2: number; y2: number; color: string; th?: number }) {
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
  if (len < 0.5) return null;
  return (
    <View style={{
      position: 'absolute', left: (x1 + x2) / 2 - len / 2, top: (y1 + y2) / 2 - th / 2, width: len, height: th,
      backgroundColor: color, transform: [{ rotate: `${Math.atan2(dy, dx)}rad` }],
    }} />
  );
}

// ── reticle ─────────────────────────────────────────────────────────────────
// elev / wind are the corrections to dial (+ up, + right). The red dot is where
// the target goes: hold both, or dial elevation and hold wind on the stadia.
export function Reticle({ unit, elev, wind, mode, size = 280 }: {
  unit: 'mil' | 'moa'; elev: number; wind: number; mode: 'hold' | 'dial'; size?: number;
}) {
  const holdX = -wind;
  const holdY = mode === 'hold' ? -elev : 0;
  const step = unit === 'mil' ? 1 : 2;
  const labelEvery = unit === 'mil' ? 2 : 4;
  const base = unit === 'mil' ? 5 : 16;
  const reach = Math.max(Math.abs(holdX), Math.abs(holdY));
  const span = Math.max(base, Math.ceil(reach / step) * step + step);
  const c = size / 2;
  const px = (c * 0.86) / span;
  const marks: React.ReactElement[] = [];
  for (let v = step; v <= span + 1e-9; v += step) {
    const major = Math.round(v / step) % Math.round(labelEvery / step) === 0;
    const len = major ? 12 : 7;
    for (const s of [1, -1]) {
      marks.push(<View key={`x${s}${v}`} style={[st.tick, { left: c + s * v * px - 0.75, top: c - len / 2, width: 1.5, height: len }]} />);
      marks.push(<View key={`y${s}${v}`} style={[st.tick, { top: c + s * v * px - 0.75, left: c - len / 2, height: 1.5, width: len }]} />);
      if (major) marks.push(<Text key={`lx${s}${v}`} style={[st.rLabel, { left: c + s * v * px - 14, top: c + 8 }]}>{v}</Text>);
    }
    if (major) marks.push(<Text key={`ly${v}`} style={[st.rLabel, { left: c + 8, top: c + v * px - 7, textAlign: 'left' }]}>{v}</Text>);
  }
  const mx = c + holdX * px, my = c - holdY * px;
  return (
    <View style={{ width: size, height: size, alignSelf: 'center' }}>
      <View style={[st.lens, { width: size, height: size, borderRadius: c }]} />
      <View style={[st.tick, { top: c - 0.75, left: size * 0.04, width: size * 0.92, height: 1.5 }]} />
      <View style={[st.tick, { left: c - 0.75, top: size * 0.04, height: size * 0.92, width: 1.5 }]} />
      {marks}
      <View style={[st.holdRing, { left: mx - 13, top: my - 13 }]} />
      <View style={[st.holdDot, { left: mx - 5, top: my - 5 }]} />
    </View>
  );
}

// ── wind clock ──────────────────────────────────────────────────────────────
// 12 is the target. `clock` may be null when no direction has been chosen.
export function WindDial({ clock, onChange, size = 168 }: { clock: number | null; onChange: (h: number) => void; size?: number }) {
  const c = size / 2, hr = Math.max(30, Math.round(size * 0.2)), r = c - hr / 2 - 2;
  const sel = clock == null ? -1 : ((Math.round(clock) % 12) + 12) % 12;
  const mid = Math.round(size * 0.3);
  return (
    <View style={{ width: size, height: size }}>
      <View style={[st.dialRing, { left: hr / 2 + 2, top: hr / 2 + 2, width: size - hr - 4, height: size - hr - 4, borderRadius: (size - hr - 4) / 2 }]} />
      {[12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(h => {
        const a = ((h % 12) * 30 * Math.PI) / 180;
        const on = sel === h % 12;
        return (
          <TouchableOpacity key={h} onPress={() => { tick(); onChange(h); }} hitSlop={5} activeOpacity={0.6}
            accessibilityRole="button" accessibilityLabel={`Wind from ${h} o'clock`} accessibilityState={{ selected: on }}
            style={[st.hour, on && st.hourOn, { width: hr, height: hr, borderRadius: hr / 2, left: c + r * Math.sin(a) - hr / 2, top: c - r * Math.cos(a) - hr / 2 }]}>
            <Text style={[st.hourText, on && st.hourTextOn]}>{h}</Text>
          </TouchableOpacity>
        );
      })}
      <View style={[st.dialCenter, { width: mid, height: mid, borderRadius: mid / 2, left: c - mid / 2, top: c - mid / 2 }]}>
        {sel >= 0
          ? <Ionicons name="arrow-up" size={Math.round(mid * 0.54)} color={C.accent} style={{ transform: [{ rotate: `${sel * 30 + 180}deg` }] }} />
          : <Ionicons name="help" size={Math.round(mid * 0.46)} color={C.muted} />}
      </View>
    </View>
  );
}

// ── target plot ─────────────────────────────────────────────────────────────
// Tap to add a shot. Coordinates are inches from the aim point (+ right, + up).
// Tapping a plotted hole calls onToggle, which marks it out of the stats.
export function TargetPlot({ shots, halfIn, onAdd, onToggle }: {
  shots: Shot[]; halfIn: number; onAdd?: (s: Shot) => void; onToggle?: (index: number) => void;
}) {
  const [w, setW] = useState(0);
  const stats = groupStats(shots);
  const scale = w > 0 ? w / (2 * halfIn) : 1;
  const X = (x: number) => w / 2 + x * scale;
  const Y = (y: number) => w / 2 - y * scale;
  const grid = halfIn <= 1 ? 0.25 : halfIn <= 2 ? 0.5 : halfIn <= 4 ? 1 : 2;
  const lines: number[] = [];
  for (let v = grid; v < halfIn - 1e-9; v += grid) lines.push(v);
  const onPress = (e: GestureResponderEvent) => {
    if (!onAdd || !w) return;
    const { locationX, locationY } = e.nativeEvent;
    onAdd({ x: Math.round(((locationX - w / 2) / scale) * 1000) / 1000, y: Math.round(((w / 2 - locationY) / scale) * 1000) / 1000 });
  };
  return (
    <Pressable onPress={onPress} onLayout={e => setW(e.nativeEvent.layout.width)} style={st.paper}>
      {w > 0 && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {lines.map(v => (
            <View key={`g${v}`}>
              {[1, -1].map(s => (
                <View key={s}>
                  <View style={[st.grid, { left: X(s * v), top: 0, width: StyleSheet.hairlineWidth, height: w }]} />
                  <View style={[st.grid, { top: Y(s * v), left: 0, height: StyleSheet.hairlineWidth, width: w }]} />
                </View>
              ))}
            </View>
          ))}
          <View style={[st.aim, { left: w / 2 - 0.75, top: w / 2 - 12, width: 1.5, height: 24 }]} />
          <View style={[st.aim, { top: w / 2 - 0.75, left: w / 2 - 12, height: 1.5, width: 24 }]} />
          {stats && stats.n >= 2 && (
            <View style={[st.mrRing, {
              left: X(stats.cx) - stats.mr * scale, top: Y(stats.cy) - stats.mr * scale,
              width: 2 * stats.mr * scale, height: 2 * stats.mr * scale, borderRadius: stats.mr * scale,
            }]} />
          )}
          {stats?.esPair && (
            <Line x1={X(shots[stats.esPair[0]].x)} y1={Y(shots[stats.esPair[0]].y)} x2={X(shots[stats.esPair[1]].x)} y2={Y(shots[stats.esPair[1]].y)} color={C.red + 'aa'} th={1.5} />
          )}
          {stats && stats.n >= 2 && (
            <>
              <View style={[st.center, { left: X(stats.cx) - 7, top: Y(stats.cy) - 0.75, width: 14, height: 1.5 }]} />
              <View style={[st.center, { left: X(stats.cx) - 0.75, top: Y(stats.cy) - 7, width: 1.5, height: 14 }]} />
            </>
          )}
          <Text style={st.scaleText}>{`${grid}" grid`}</Text>
        </View>
      )}
      {w > 0 && shots.map((s, i) => (
        <Pressable key={i} disabled={!onToggle} onPress={() => onToggle?.(i)} hitSlop={6}
          style={[st.hole, s.out && st.holeOut, { left: X(s.x) - 8, top: Y(s.y) - 8 }]}>
          <Text style={[st.holeText, s.out && st.holeTextOut]}>{i + 1}</Text>
          {s.out && <View pointerEvents="none" style={st.holeSlash} />}
        </Pressable>
      ))}
    </Pressable>
  );
}

const st = StyleSheet.create({
  lens:       { position: 'absolute', backgroundColor: '#e9edf2', borderWidth: 6, borderColor: '#05070b' },
  tick:       { position: 'absolute', backgroundColor: '#161b24' },
  rLabel: { fontFamily: F.numMedium, position: 'absolute', width: 28, textAlign: 'center', fontSize: 11, color: '#3b4556', fontVariant: ['tabular-nums'] },
  holdRing:   { position: 'absolute', width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: '#e5484d' },
  holdDot:    { position: 'absolute', width: 10, height: 10, borderRadius: 5, backgroundColor: '#e5484d' },
  dialRing:   { position: 'absolute', borderWidth: 1, borderColor: C.border },
  hour:       { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  hourOn:     { backgroundColor: C.accent },
  hourText:   { fontFamily: F.numMedium, color: C.textSoft, fontSize: 16, fontVariant: ['tabular-nums'] },
  hourTextOn: { color: C.onAccent, fontFamily: F.numBold },
  dialCenter: { position: 'absolute', backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  paper:      { width: '100%', aspectRatio: 1, backgroundColor: '#f2efe8', borderRadius: 14, overflow: 'hidden' },
  grid:       { position: 'absolute', backgroundColor: '#c9c3b5' },
  aim:        { position: 'absolute', backgroundColor: C.orange },
  mrRing:     { position: 'absolute', borderWidth: 1.5, borderColor: C.accent, borderStyle: 'dashed' },
  hole:       { position: 'absolute', width: 16, height: 16, borderRadius: 8, backgroundColor: '#1b1f27', alignItems: 'center', justifyContent: 'center' },
  holeText: { fontFamily: F.numBold, color: '#fff', fontSize: 10 },
  holeOut:    { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: '#9a9384', borderStyle: 'dashed' },
  holeTextOut: { color: '#9a9384' },
  holeSlash:  { position: 'absolute', width: 20, height: 1.5, backgroundColor: C.red, transform: [{ rotate: '-45deg' }] },
  center:     { position: 'absolute', backgroundColor: C.accent },
  scaleText:  { fontFamily: F.regular, position: 'absolute', right: 8, bottom: 6, fontSize: 11, color: '#7b7466' },
});
