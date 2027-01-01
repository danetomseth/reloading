// A short confirmation that doesn't need a tap: "Saved", "Kestrel read".
// Call toast() from anywhere; ToastHost is mounted once in the root layout.
import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, F, isDark } from '../lib/theme';
import { success, warning } from '../lib/feedback';

type Tone = 'good' | 'info' | 'warn';
type Msg = { id: number; text: string; tone: Tone };

let show: ((m: Msg) => void) | null = null;
let seq = 0;

export function toast(text: string, tone: Tone = 'good') {
  if (tone === 'good') success();
  else if (tone === 'warn') warning();
  show?.({ id: ++seq, text, tone });
}

export function ToastHost() {
  const insets = useSafeAreaInsets();
  const [msg, setMsg] = useState<Msg | null>(null);
  const anim = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    show = (m) => {
      if (timer.current) clearTimeout(timer.current);
      setMsg(m);
      anim.stopAnimation();
      Animated.spring(anim, { toValue: 1, useNativeDriver: true, damping: 18, stiffness: 220 }).start();
      timer.current = setTimeout(() => {
        Animated.timing(anim, { toValue: 0, duration: 220, useNativeDriver: true }).start(({ finished }) => {
          if (finished) setMsg(cur => (cur?.id === m.id ? null : cur));
        });
      }, m.tone === 'warn' ? 3400 : 2000);
    };
    return () => { show = null; if (timer.current) clearTimeout(timer.current); };
  }, [anim]);

  if (!msg) return null;
  const icon = msg.tone === 'good' ? 'checkmark-circle' : msg.tone === 'warn' ? 'alert-circle' : 'information-circle';
  const color = msg.tone === 'good' ? '#30D158' : msg.tone === 'warn' ? '#FF9F0A' : '#D6AE5E';
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      style={[st.wrap, {
        top: insets.top + 8,
        opacity: anim,
        transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [-16, 0] }) }],
      }]}
    >
      <Ionicons name={icon} size={20} color={color} />
      <Text style={st.text} numberOfLines={2}>{msg.text}</Text>
    </Animated.View>
  );
}

const st = StyleSheet.create({
  wrap: {
    position: 'absolute', alignSelf: 'center', maxWidth: '88%', zIndex: 1000,
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: isDark ? '#3A3A3C' : '#1C1C1E',
    borderRadius: 22, paddingVertical: 10, paddingLeft: 12, paddingRight: 16,
    shadowColor: '#000', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.3, shadowRadius: 14, elevation: 10,
  },
  text: { fontFamily: F.semibold, fontSize: 15, color: C.white, flexShrink: 1 },
});
