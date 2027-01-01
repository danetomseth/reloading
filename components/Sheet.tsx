// Bottom sheets: a panel that slides up over the page for a quick choice,
// then gets out of the way. Used for picking a rifle, a load, a date.
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity,
  View, useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, F, HIT, R, alpha } from '../lib/theme';
import { tick } from '../lib/feedback';
import { IconName, SearchBox } from './Form';
import { friendlyDate, fromYmd, toYmd, todayYmd } from '../lib/metrics';

export function Sheet({ visible, onClose, title, subtitle, children, action = 'Done', onAction, scroll = true, header }: {
  visible: boolean; onClose: () => void; title: string; subtitle?: string; children?: ReactNode;
  action?: string | null; onAction?: () => void; scroll?: boolean; header?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const y = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) return;
    y.setValue(48);
    Animated.spring(y, { toValue: 0, useNativeDriver: true, damping: 24, stiffness: 260, mass: 0.9 }).start();
  }, [visible, y]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      {/* the top padding keeps the panel below the status bar when the keyboard squeezes it */}
      <KeyboardAvoidingView style={[st.root, { paddingTop: insets.top + 12 }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={st.scrim} onPress={onClose} accessibilityLabel="Close" accessibilityRole="button" />
        <Animated.View style={[st.panel, { maxHeight: height * 0.88, paddingBottom: Math.max(insets.bottom, 14), transform: [{ translateY: y }] }]}>
          <View style={st.grabber} />
          <View style={st.head}>
            <View style={{ flex: 1 }}>
              <Text style={st.title} numberOfLines={1}>{title}</Text>
              {subtitle ? <Text style={st.subtitle} numberOfLines={2}>{subtitle}</Text> : null}
            </View>
            {action ? (
              <TouchableOpacity onPress={onAction ?? onClose} hitSlop={HIT} accessibilityRole="button">
                <Text style={st.done}>{action}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          {header}
          {scroll ? (
            <ScrollView style={st.scroll} contentContainerStyle={st.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {children}
            </ScrollView>
          ) : <View style={st.body}>{children}</View>}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ── rows inside a sheet ──────────────────────────────────────────────────────

export const SheetGroup = ({ children }: { children?: ReactNode }) => <View style={st.group}>{children}</View>;

export function SheetRow({ label, sub, right, dot, icon, on, first, onPress, subLines = 2 }: {
  label: string; sub?: string; right?: string; dot?: string; icon?: IconName; on?: boolean; first?: boolean;
  onPress: () => void; subLines?: number;
}) {
  return (
    <TouchableOpacity activeOpacity={0.6} onPress={() => { tick(); onPress(); }} accessibilityRole="button" accessibilityState={{ selected: !!on }}>
      {!first ? <View style={st.sep} /> : null}
      <View style={st.option}>
        {dot ? <View style={[st.dot, { backgroundColor: dot }]} /> : null}
        {icon ? <Ionicons name={icon} size={20} color={C.accent} style={{ marginRight: 12 }} /> : null}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[st.optLabel, on && { color: C.accent }]} numberOfLines={1}>{label}</Text>
          {sub ? <Text style={st.optSub} numberOfLines={subLines}>{sub}</Text> : null}
        </View>
        {right ? <Text style={st.optRight} numberOfLines={1}>{right}</Text> : null}
        {on ? <Ionicons name="checkmark" size={20} color={C.accent} style={{ marginLeft: 8 }} /> : null}
      </View>
    </TouchableOpacity>
  );
}

// ── pick one from a list ─────────────────────────────────────────────────────

export type Option = { key: string; label: string; sub?: string; dot?: string; right?: string; icon?: IconName };

export function OptionSheet({ visible, onClose, title, subtitle, options, selected, onSelect, searchable, searchPlaceholder, empty, footer, onCustom }: {
  visible: boolean; onClose: () => void; title: string; subtitle?: string; options: Option[];
  selected?: string | null; onSelect: (key: string) => void;
  searchable?: boolean; searchPlaceholder?: string; empty?: string; footer?: ReactNode;
  onCustom?: (text: string) => void;   // the list is only a suggestion: typed text can be used as it is
}) {
  const [q, setQ] = useState('');
  useEffect(() => { if (!visible) setQ(''); }, [visible]);
  const showSearch = searchable ?? (!!onCustom || options.length > 8);
  const typed = q.trim();
  const shown = useMemo(() => {
    const needle = typed.toLowerCase();
    if (!needle) return options;
    return options.filter(o => `${o.label} ${o.sub ?? ''} ${o.right ?? ''}`.toLowerCase().includes(needle));
  }, [typed, options]);
  const custom = !!onCustom && !!typed && !options.some(o => o.label.toLowerCase() === typed.toLowerCase());

  return (
    <Sheet visible={visible} onClose={onClose} title={title} subtitle={subtitle}
      header={showSearch ? <SearchBox value={q} onChange={setQ} placeholder={searchPlaceholder ?? 'Search'} style={st.search} /> : null}>
      {shown.length === 0 && !custom ? (
        <Text style={st.empty}>{typed ? 'Nothing matches that search.' : (empty ?? 'Nothing to choose from yet.')}</Text>
      ) : (
        <SheetGroup>
          {custom ? <SheetRow first icon="create-outline" label={`Use "${typed}"`} onPress={() => { onCustom!(typed); onClose(); }} /> : null}
          {shown.map((o, i) => (
            <SheetRow key={o.key} first={i === 0 && !custom} label={o.label} sub={o.sub} dot={o.dot} icon={o.icon} right={o.right}
              on={selected === o.key} onPress={() => { onSelect(o.key); onClose(); }} />
          ))}
        </SheetGroup>
      )}
      {footer}
    </Sheet>
  );
}

// A form row that shows a value and opens something (a sheet) when tapped.
export function ValueItem({ label, value, placeholder = 'Choose', onPress, icon = 'chevron-expand', sub, dot }: {
  label: string; value?: string; placeholder?: string; onPress: () => void; icon?: IconName; sub?: string; dot?: string;
}) {
  return (
    <TouchableOpacity activeOpacity={0.6} onPress={onPress} accessibilityRole="button"
      accessibilityLabel={`${label}: ${value || placeholder}`}>
      <View style={st.pickRow}>
        <Text style={st.pickLabel}>{label}</Text>
        <View style={st.pickValueWrap}>
          <View style={st.pickValueLine}>
            {dot ? <View style={[st.dot, { backgroundColor: dot, marginRight: 8 }]} /> : null}
            <Text style={[st.pickValue, !value && { color: C.muted }]} numberOfLines={1}>{value || placeholder}</Text>
          </View>
          {sub ? <Text style={st.pickSub} numberOfLines={1}>{sub}</Text> : null}
        </View>
        <Ionicons name={icon} size={17} color={C.muted} style={{ marginLeft: 6 }} />
      </View>
    </TouchableOpacity>
  );
}

// A form row that shows the current choice and opens an OptionSheet.
export function PickerItem({ label, value, placeholder = 'Choose', options, selected, onSelect, title, subtitle, searchable, searchPlaceholder, empty, footer, sub, dot, onCustom }: {
  label: string; value?: string; placeholder?: string; options: Option[]; selected?: string | null;
  onSelect: (key: string) => void; title?: string; subtitle?: string; searchable?: boolean; searchPlaceholder?: string;
  empty?: string; footer?: ReactNode; sub?: string; dot?: string; onCustom?: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ValueItem label={label} value={value} placeholder={placeholder} sub={sub} dot={dot} onPress={() => setOpen(true)} />
      <OptionSheet visible={open} onClose={() => setOpen(false)} title={title ?? label} subtitle={subtitle}
        options={options} selected={selected} onSelect={onSelect} searchable={searchable} searchPlaceholder={searchPlaceholder}
        empty={empty} footer={footer} onCustom={onCustom} />
    </>
  );
}

// ── pick a date ──────────────────────────────────────────────────────────────

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export function DateSheet({ visible, onClose, value, onChange, title = 'Date' }: {
  visible: boolean; onClose: () => void; value: string; onChange: (ymd: string) => void; title?: string;
}) {
  const today = todayYmd();
  const start = fromYmd(value) ?? fromYmd(today)!;
  const [cursor, setCursor] = useState({ y: start.getFullYear(), m: start.getMonth() });
  useEffect(() => {
    if (!visible) return;
    const d = fromYmd(value) ?? new Date();
    setCursor({ y: d.getFullYear(), m: d.getMonth() });
  }, [visible, value]);

  const cells = useMemo(() => {
    const first = new Date(cursor.y, cursor.m, 1);
    const days = new Date(cursor.y, cursor.m + 1, 0).getDate();
    const out: (string | null)[] = Array(first.getDay()).fill(null);
    for (let d = 1; d <= days; d++) out.push(toYmd(new Date(cursor.y, cursor.m, d)));
    while (out.length % 7) out.push(null);
    return out;
  }, [cursor]);

  const move = (by: number) => {
    tick();
    setCursor(c => { const d = new Date(c.y, c.m + by, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  };
  const pick = (ymd: string) => { tick(); onChange(ymd); onClose(); };
  const yesterday = (() => { const d = new Date(); d.setDate(d.getDate() - 1); return toYmd(d); })();

  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <View style={st.quick}>
        {[['Today', today], ['Yesterday', yesterday]].map(([label, ymd]) => (
          <TouchableOpacity key={label} style={[st.quickChip, value === ymd && st.quickChipOn]} onPress={() => pick(ymd)} activeOpacity={0.7}>
            <Text style={[st.quickText, value === ymd && { color: C.accent }]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <View style={st.cal}>
        <View style={st.calHead}>
          <TouchableOpacity onPress={() => move(-1)} hitSlop={HIT} accessibilityLabel="Previous month" style={st.calNav}>
            <Ionicons name="chevron-back" size={20} color={C.accent} />
          </TouchableOpacity>
          <Text style={st.calTitle}>{MONTHS[cursor.m]} {cursor.y}</Text>
          <TouchableOpacity onPress={() => move(1)} hitSlop={HIT} accessibilityLabel="Next month" style={st.calNav}>
            <Ionicons name="chevron-forward" size={20} color={C.accent} />
          </TouchableOpacity>
        </View>
        <View style={st.week}>
          {DOW.map((d, i) => <Text key={i} style={st.dow}>{d}</Text>)}
        </View>
        {Array.from({ length: cells.length / 7 }, (_, w) => (
          <View key={w} style={st.week}>
            {cells.slice(w * 7, w * 7 + 7).map((ymd, i) => {
              if (!ymd) return <View key={i} style={st.day} />;
              const on = ymd === value, isToday = ymd === today;
              return (
                <TouchableOpacity key={i} style={st.day} onPress={() => pick(ymd)} activeOpacity={0.6}
                  accessibilityRole="button" accessibilityLabel={ymd} accessibilityState={{ selected: on }}>
                  <View style={[st.dayDot, on && st.dayOn, !on && isToday && st.dayToday]}>
                    <Text style={[st.dayText, on && st.dayTextOn, !on && isToday && { color: C.accent }]}>{Number(ymd.slice(8))}</Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        ))}
      </View>
    </Sheet>
  );
}

// A form row that shows the date in words and opens the calendar.
export function DateItem({ label = 'Date', value, onChange }: { label?: string; value: string; onChange: (ymd: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ValueItem label={label} value={friendlyDate(value)} icon="calendar-outline" onPress={() => setOpen(true)} />
      <DateSheet visible={open} onClose={() => setOpen(false)} value={value} onChange={onChange} title={label} />
    </>
  );
}

// A date in a small labelled box (for compact forms) that opens the calendar.
export function DateBox({ label, value, onChange, fill = C.surface }: {
  label: string; value: string; onChange: (ymd: string) => void; fill?: string;
}) {
  const [open, setOpen] = useState(false);
  const text = friendlyDate(value);
  return (
    <View style={{ flex: 1 }}>
      <Text style={st.boxLabel} numberOfLines={1}>{label}</Text>
      <TouchableOpacity style={[st.box, { backgroundColor: fill }]} activeOpacity={0.6} onPress={() => setOpen(true)}
        accessibilityRole="button" accessibilityLabel={`${label}: ${text || 'not set'}`}>
        <Text style={[st.boxText, !text && { color: C.muted }]} numberOfLines={1}>{text || 'Choose'}</Text>
        <Ionicons name="calendar-outline" size={16} color={C.muted} />
      </TouchableOpacity>
      <DateSheet visible={open} onClose={() => setOpen(false)} value={value} onChange={onChange} title={label} />
    </View>
  );
}

const st = StyleSheet.create({
  boxLabel:  { fontFamily: F.regular, color: C.textSoft, fontSize: 12, marginBottom: 4, marginTop: 6 },
  box:       { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, borderRadius: R.sm, paddingHorizontal: 10, minHeight: 42 },
  boxText:   { fontFamily: F.numMedium, fontSize: 16, color: C.text, flexShrink: 1 },
  root:      { flex: 1, justifyContent: 'flex-end' },
  scrim:     { ...StyleSheet.absoluteFillObject, backgroundColor: C.scrim },
  panel:     { backgroundColor: C.sheet, borderTopLeftRadius: 22, borderTopRightRadius: 22, overflow: 'hidden', flexShrink: 1 },
  grabber:   { alignSelf: 'center', width: 38, height: 5, borderRadius: 3, backgroundColor: C.borderHi, marginTop: 8 },
  head:      { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: 12, paddingBottom: 12, gap: 12 },
  title:     { fontFamily: F.bold, fontSize: 21, color: C.text },
  subtitle:  { fontFamily: F.regular, fontSize: 14, color: C.textSoft, marginTop: 2, lineHeight: 19 },
  done:      { fontFamily: F.semibold, fontSize: 17, color: C.accent },
  search:    { marginHorizontal: 16, marginBottom: 10 },
  scroll:    { flexGrow: 0, flexShrink: 1 },
  body:      { paddingHorizontal: 16, paddingBottom: 8 },
  group:     { backgroundColor: C.sheetCard, borderRadius: R.lg, overflow: 'hidden' },
  sep:       { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: 16 },
  option:    { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, minHeight: 54 },
  dot:       { width: 9, height: 9, borderRadius: 5, marginRight: 12 },
  optLabel:  { fontFamily: F.medium, fontSize: 17, color: C.text },
  optSub:    { fontFamily: F.regular, fontSize: 14, color: C.textSoft, marginTop: 2, lineHeight: 19 },
  optRight:  { fontFamily: F.numMedium, fontSize: 16, color: C.textSoft, marginLeft: 10, fontVariant: ['tabular-nums'] },
  empty:     { fontFamily: F.regular, fontSize: 15, color: C.textSoft, textAlign: 'center', paddingVertical: 28, lineHeight: 21 },
  pickRow:   { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, minHeight: 52 },
  pickLabel: { fontFamily: F.medium, fontSize: 17, color: C.text, marginRight: 12 },
  pickValueWrap: { flex: 1, minWidth: 0, alignItems: 'flex-end' },
  pickValueLine: { flexDirection: 'row', alignItems: 'center', maxWidth: '100%' },
  pickValue: { fontFamily: F.medium, fontSize: 17, color: C.accent, flexShrink: 1 },
  pickSub:   { fontFamily: F.regular, fontSize: 13, color: C.textSoft, marginTop: 1, maxWidth: '100%' },
  quick:     { flexDirection: 'row', gap: 8, marginBottom: 12 },
  quickChip: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 20, backgroundColor: C.sheetCard },
  quickChipOn: { backgroundColor: alpha(C.accent, 0.2) },
  quickText: { fontFamily: F.semibold, fontSize: 15, color: C.text },
  cal:       { backgroundColor: C.sheetCard, borderRadius: R.lg, paddingHorizontal: 8, paddingTop: 10, paddingBottom: 8 },
  calHead:   { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 6, marginBottom: 6 },
  calNav:    { width: 40, height: 36, alignItems: 'center', justifyContent: 'center' },
  calTitle:  { fontFamily: F.semibold, fontSize: 17, color: C.text },
  week:      { flexDirection: 'row' },
  dow:       { flex: 1, textAlign: 'center', fontFamily: F.semibold, fontSize: 12, color: C.muted, paddingVertical: 4 },
  day:       { flex: 1, alignItems: 'center', justifyContent: 'center', height: 44 },
  dayDot:    { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  dayOn:     { backgroundColor: C.accent },
  dayToday:  { borderWidth: 1.5, borderColor: C.accent },
  dayText:   { fontFamily: F.numMedium, fontSize: 17, color: C.text, fontVariant: ['tabular-nums'] },
  dayTextOn: { color: C.onAccent, fontFamily: F.numBold },
});
