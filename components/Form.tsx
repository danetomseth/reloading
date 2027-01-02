// Shared UI kit. Grouped sections with rows (label left, value or input
// right), disclosures for optional detail, stats, buttons, and the form
// helpers every screen uses. Pickers that open a sheet live in Sheet.tsx.
import { Children, Fragment, ReactNode, isValidElement, useEffect, useRef, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView, StyleSheet, KeyboardTypeOptions, Switch, StyleProp, ViewStyle,
  TextStyle, TextInputProps,
  ActivityIndicator, LayoutAnimation, Platform, Pressable,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { C, commonStyles, F, HIT, R, alpha } from '../lib/theme';
import { tick } from '../lib/feedback';

export type IconName = React.ComponentProps<typeof Ionicons>['name'];

export function useDebounced<V>(value: V, ms = 300): V {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function withSeparators(children: ReactNode) {
  return Children.toArray(children).map((k, i) => (
    <Fragment key={isValidElement(k) && k.key != null ? String(k.key) : i}>
      {i > 0 ? <View style={s.sep} /> : null}
      {k}
    </Fragment>
  ));
}

// number pads have no return key: this gives them a Done bar on iOS
const NUMERIC: KeyboardTypeOptions[] = ['decimal-pad', 'number-pad', 'numeric', 'phone-pad', 'numbers-and-punctuation'];
const isNumeric = (k?: KeyboardTypeOptions) => !!k && NUMERIC.includes(k);

type Action = { label: string; onPress: () => void };

export function Section({ title, action, onAction, actions, footer, children, plain, style, large, header }: {
  title?: string; action?: string; onAction?: () => void; actions?: Action[];
  footer?: string; children?: ReactNode; plain?: boolean; style?: StyleProp<ViewStyle>;
  large?: boolean;      // a page heading ("Recent sessions") rather than a form label
  header?: ReactNode;   // sits between the title and the card
}) {
  const acts = actions ?? (action && onAction ? [{ label: action, onPress: onAction }] : []);
  return (
    <View style={[large ? s.sectionLarge : s.section, style]}>
      {(title || acts.length > 0) ? (
        <View style={s.sectionHead}>
          <Text style={large ? s.sectionTitleLarge : s.sectionTitle} numberOfLines={1}>{title ?? ''}</Text>
          <View style={s.actions}>
            {acts.map(a => (
              <TouchableOpacity key={a.label} onPress={a.onPress} hitSlop={HIT}>
                <Text style={s.sectionAction}>{a.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      ) : null}
      {header}
      {Children.toArray(children).length > 0
        ? <View style={[s.group, plain && s.groupPlain]}>{plain ? children : withSeparators(children)}</View>
        : null}
      {footer ? <Text style={s.footer}>{footer}</Text> : null}
    </View>
  );
}

// A plain card for free-form content.
export const Card = ({ children, style }: { children?: ReactNode; style?: StyleProp<ViewStyle> }) => (
  <View style={[s.group, s.groupPlain, style]}>{children}</View>
);

// An icon on a tinted rounded square, as in iOS Settings.
export function IconTile({ icon, color = C.accent, size = 30 }: { icon: IconName; color?: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.27, backgroundColor: alpha(color, 0.18), alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={icon} size={size * 0.6} color={color} />
    </View>
  );
}

export function Item({ label, sub, value, valueColor, onPress, chevron, tone, icon, tint, dot, right, left, subLines = 2, labelLines = 1 }: {
  label: string; sub?: string; value?: string; valueColor?: string; onPress?: () => void; chevron?: boolean;
  tone?: 'danger' | 'accent'; icon?: IconName; tint?: string; dot?: string; right?: ReactNode; left?: ReactNode;
  subLines?: number; labelLines?: number;
}) {
  const showChevron = chevron ?? !!onPress;
  const body = (
    <View style={s.item}>
      {left}
      {dot ? <View style={[s.dot, { backgroundColor: dot }]} /> : null}
      {icon && tint ? <View style={s.itemIcon}><IconTile icon={icon} color={tint} /></View> : null}
      {icon && !tint ? <Ionicons name={icon} size={20} color={tone === 'danger' ? C.red : C.accent} style={s.itemIcon} /> : null}
      <View style={s.itemMain}>
        <Text style={[s.itemLabel, tone === 'danger' && { color: C.red }, tone === 'accent' && { color: C.accent }]} numberOfLines={labelLines}>{label}</Text>
        {sub ? <Text style={s.itemSub} numberOfLines={subLines}>{sub}</Text> : null}
      </View>
      {value ? <Text style={[s.itemValue, valueColor ? { color: valueColor } : null]} numberOfLines={1}>{value}</Text> : null}
      {right}
      {showChevron ? <Ionicons name="chevron-forward" size={16} color={C.muted} style={{ marginLeft: 6 }} /> : null}
    </View>
  );
  return onPress ? <TouchableOpacity activeOpacity={0.6} onPress={onPress}>{body}</TouchableOpacity> : body;
}

// Label left, typed value right. Tapping anywhere on the row starts typing.
// A tap on a short right-aligned number tends to land left of the digits, so
// backspace does nothing and new digits go in front. Number fields therefore
// ignore taps on the text itself: the row (or box) around them takes the tap,
// focuses the field and puts the cursor after the last digit, every time.
function caretToEnd(input: TextInput | null, value: string) {
  if (!input) return;
  const n = value.length;
  const move = () => {
    const el = input as unknown as { setSelection?: (a: number, b: number) => void; setSelectionRange?: (a: number, b: number) => void };
    if (typeof el.setSelection === 'function') el.setSelection(n, n);
    else if (typeof el.setSelectionRange === 'function') el.setSelectionRange(n, n); // browser preview
  };
  // after iOS has finished placing the cursor for the focus
  setTimeout(move, 0);
}

export function useNumberTap(keyboard: KeyboardTypeOptions | undefined, value: string, selectAllOnFocus = false) {
  const ref = useRef<TextInput>(null);
  const numeric = isNumeric(keyboard);
  const tap = () => {
    const input = ref.current;
    if (!input) return;
    if (!input.isFocused()) input.focus();
    if (numeric) caretToEnd(input, value);
  };
  return {
    ref, tap, numeric,
    inputProps: {
      pointerEvents: numeric ? ('none' as const) : undefined,
      onFocus: () => { if (numeric && !selectAllOnFocus) caretToEnd(ref.current, value); },
    },
  };
}

const LAYOUT_KEYS = ['flex', 'flexGrow', 'flexShrink', 'flexBasis', 'width', 'minWidth', 'maxWidth', 'alignSelf', 'margin', 'marginLeft', 'marginRight', 'marginTop', 'marginBottom', 'marginHorizontal', 'marginVertical'] as const;

// A bare number box (table cells, big readouts) with the same tap behaviour as
// InputItem. Drop-in for a numeric TextInput: layout from `style` moves to the
// tap area around it, so it sits exactly where the TextInput did.
export function NumberBox({ style, value = '', keyboardType = 'decimal-pad', selectTextOnFocus, onFocus, ...rest }: TextInputProps) {
  const { ref, tap, inputProps } = useNumberTap(keyboardType, value, selectTextOnFocus);
  const flat = { ...(StyleSheet.flatten(style) || {}) } as Record<string, unknown>;
  const box: Record<string, unknown> = {};
  for (const k of LAYOUT_KEYS) if (k in flat) { box[k] = flat[k]; delete flat[k]; }
  return (
    <Pressable style={box as ViewStyle} onPress={tap} accessible={false}>
      <TextInput
        ref={ref} style={flat as TextStyle} value={value} keyboardType={keyboardType}
        selectTextOnFocus={selectTextOnFocus} autoCorrect={false} {...rest} {...inputProps}
        onFocus={e => { inputProps.onFocus?.(); onFocus?.(e); }}
      />
    </Pressable>
  );
}

export function InputItem({ label, value, onChange, unit, placeholder, keyboard = 'decimal-pad', autoCapitalize = 'sentences', onBlur, autoFocus, maxLength }: {
  label: string; value: string; onChange: (v: string) => void; unit?: string; placeholder?: string;
  keyboard?: KeyboardTypeOptions; autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  onBlur?: () => void; autoFocus?: boolean; maxLength?: number;
}) {
  const { ref, tap, inputProps } = useNumberTap(keyboard, value);
  return (
    <Pressable style={s.item} onPress={tap} accessible={false}>
      <Text style={s.inputLabel} numberOfLines={2}>{label}</Text>
      <TextInput
        ref={ref}
        style={s.inlineInput} value={value} onChangeText={onChange}
        placeholder={placeholder ?? '—'} placeholderTextColor={C.muted}
        keyboardType={keyboard} autoCapitalize={autoCapitalize} textAlign="right"
        returnKeyType="done" onBlur={onBlur} autoFocus={autoFocus} maxLength={maxLength}
        autoCorrect={isNumeric(keyboard) ? false : undefined}
        accessibilityLabel={unit ? `${label}, ${unit}` : label}
        {...inputProps}
      />
      {unit ? <Text style={s.unit}>{unit}</Text> : null}
    </Pressable>
  );
}

export function NotesInput({ value, onChange, placeholder = 'Notes' }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <TextInput
      style={s.notes} value={value} onChangeText={onChange} placeholder={placeholder}
      placeholderTextColor={C.muted} multiline textAlignVertical="top"
    />
  );
}

// the browser preview colors the switch thumb itself unless told otherwise
export const WEB_SWITCH = (Platform.OS === 'web' ? { activeThumbColor: '#FFFFFF' } : {}) as object;

export function ToggleItem({ label, sub, value, onChange }: { label: string; sub?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={s.item}>
      <View style={s.itemMain}>
        <Text style={s.itemLabel}>{label}</Text>
        {sub ? <Text style={s.itemSub}>{sub}</Text> : null}
      </View>
      <Switch value={value} onValueChange={v => { tick(); onChange(v); }} trackColor={{ true: C.accent, false: C.border }} thumbColor={C.white} {...WEB_SWITCH} />
    </View>
  );
}

export function Disclosure({ title, summary, initiallyOpen = false, plain, children }: {
  title: string; summary?: string; initiallyOpen?: boolean; plain?: boolean; children?: ReactNode;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const toggle = () => {
    if (Platform.OS === 'ios') LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    tick();
    setOpen(o => !o);
  };
  return (
    <View style={s.section}>
      <TouchableOpacity style={[s.disclosureHead, !open && s.disclosureClosed]} onPress={toggle} activeOpacity={0.6}
        accessibilityRole="button" accessibilityState={{ expanded: open }}>
        <Text style={[open ? s.sectionTitle : s.disclosureTitle, { flex: 1 }]} numberOfLines={1}>{title}</Text>
        {summary && !open ? <Text style={s.disclosureSummary} numberOfLines={1}>{summary}</Text> : null}
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={17} color={C.textSoft} />
      </TouchableOpacity>
      {open && <View style={[s.group, plain && s.groupPlain]}>{plain ? children : withSeparators(children)}</View>}
    </View>
  );
}

// A row of big one-tap actions ("Log session", "Measure"): the things a screen
// is most often opened for, within thumb reach instead of at the bottom.
export type QuickAction = { icon: IconName; label: string; onPress: () => void; color?: string };
export function QuickActions({ actions, style }: { actions: QuickAction[]; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[s.quickRow, style]}>
      {actions.map(a => (
        <TouchableOpacity key={a.label} style={s.quick} onPress={() => { tick(); a.onPress(); }} activeOpacity={0.7}
          accessibilityRole="button" accessibilityLabel={a.label}>
          <View style={[s.quickIcon, { backgroundColor: alpha(a.color ?? C.accent, 0.16) }]}>
            <Ionicons name={a.icon} size={22} color={a.color ?? C.accent} />
          </View>
          <Text style={[s.quickText, actions.length > 3 && { fontSize: 13 }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>{a.label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

// A read-only fact: name on the left, the whole value on the right (it wraps
// instead of being cut off).
export function Fact({ label, value, lines = 3 }: { label: string; value: string; lines?: number }) {
  return (
    <View style={s.fact}>
      <Text style={s.factLabel}>{label}</Text>
      <Text style={s.factValue} numberOfLines={lines}>{value}</Text>
    </View>
  );
}

export const Badge = ({ label, color }: { label: string; color: string }) => (
  <View style={[s.badge, { backgroundColor: alpha(color, 0.16) }]}>
    <Text style={[s.badgeText, { color }]}>{label}</Text>
  </View>
);

export function StatStrip({ items }: { items: { label: string; value: string; sub?: string; color?: string }[] }) {
  return (
    <View style={s.strip}>
      {items.map((it, i) => (
        <View key={it.label} style={[s.stripCell, i > 0 && s.stripDivider]}>
          <Text style={[s.stripValue, it.color ? { color: it.color } : null]} numberOfLines={1} adjustsFontSizeToFit>{it.value}</Text>
          <Text style={s.stripLabel} numberOfLines={1}>{it.label}</Text>
          {it.sub ? <Text style={s.stripSub} numberOfLines={2}>{it.sub}</Text> : null}
        </View>
      ))}
    </View>
  );
}

export function EmptyState({ icon, title, body, action, onAction, compact }: {
  icon: IconName; title: string; body?: string; action?: string; onAction?: () => void; compact?: boolean;
}) {
  return (
    <View style={[s.empty, compact && { paddingVertical: 28 }]}>
      <View style={s.emptyIcon}><Ionicons name={icon} size={30} color={C.accent} /></View>
      <Text style={s.emptyTitle}>{title}</Text>
      {body ? <Text style={s.emptyBody}>{body}</Text> : null}
      {action && onAction ? (
        <TouchableOpacity style={s.emptyBtn} onPress={onAction} activeOpacity={0.8}><Text style={s.emptyBtnText}>{action}</Text></TouchableOpacity>
      ) : null}
    </View>
  );
}

export function HeaderButton({ label, icon, onPress, disabled, inset }: {
  label?: string; icon?: IconName; onPress: () => void; disabled?: boolean; inset?: boolean;
}) {
  return (
    <TouchableOpacity onPress={onPress} disabled={disabled} hitSlop={HIT} style={[{ paddingHorizontal: 4 }, inset && { marginHorizontal: 12 }]}
      accessibilityRole="button" accessibilityLabel={label}>
      {icon
        ? <Ionicons name={icon} size={26} color={C.accent} style={disabled ? { opacity: 0.4 } : null} />
        : <Text style={[s.headerBtn, disabled && { opacity: 0.4 }]}>{label}</Text>}
    </TouchableOpacity>
  );
}

// Back arrow for every pushed screen, used in place of the system back button.
// iOS 27 can leave the system back button blank and dead after a screen's header
// items change a few times (Apple forums thread 846016), which is what froze
// Load data, New session and the load page. A plain header button isn't affected.
export function HeaderBack() {
  const onPress = () => { if (router.canGoBack()) router.back(); else router.replace('/'); };
  return (
    <TouchableOpacity onPress={onPress} hitSlop={HIT} style={{ paddingRight: 4 }}
      accessibilityRole="button" accessibilityLabel="Back">
      <Ionicons name="chevron-back" size={28} color={C.accent} />
    </TouchableOpacity>
  );
}
export const headerBack = () => <HeaderBack />;

// A search field, used above lists and inside picker sheets.
export function SearchBox({ value, onChange, placeholder = 'Search', autoFocus, style }: {
  value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[s.search, style]}>
      <Ionicons name="search" size={17} color={C.muted} />
      <TextInput
        style={s.searchInput} value={value} onChangeText={onChange} placeholder={placeholder}
        placeholderTextColor={C.muted} autoCapitalize="none" autoCorrect={false} autoFocus={autoFocus}
        clearButtonMode="while-editing" returnKeyType="search"
      />
      {Platform.OS !== 'ios' && value.length > 0 ? (
        <TouchableOpacity onPress={() => onChange('')} hitSlop={HIT}><Ionicons name="close-circle" size={17} color={C.muted} /></TouchableOpacity>
      ) : null}
    </View>
  );
}

// ── form helpers used by the ballistics and truing screens ───────────────────

export function Field({ label, value, onChange, placeholder, keyboard = 'decimal-pad', hint }: {
  label: string; value: string; onChange: (v: string) => void;
  placeholder?: string; keyboard?: KeyboardTypeOptions; hint?: string;
}) {
  const { ref, tap, inputProps } = useNumberTap(keyboard, value);
  return (
    <Pressable style={s.field} onPress={tap} accessible={false}>
      <Text style={commonStyles.label} numberOfLines={1}>{label}</Text>
      <TextInput
        ref={ref}
        style={commonStyles.input} value={value} onChangeText={onChange}
        placeholder={placeholder ?? ''} placeholderTextColor={C.muted} keyboardType={keyboard}
        returnKeyType="done" autoCorrect={isNumeric(keyboard) ? false : undefined}
        accessibilityLabel={label}
        {...inputProps}
      />
      {hint ? <Text style={s.hint}>{hint}</Text> : null}
    </Pressable>
  );
}

export const Row = ({ children }: { children: ReactNode }) => <View style={s.row}>{children}</View>;

export function Segment<V extends string>({ options, value, onChange, style }: {
  options: { value: V; label: string }[]; value: V; onChange: (v: V) => void; style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[s.segment, style]} accessibilityRole="tablist">
      {options.map(o => {
        const on = value === o.value;
        return (
          <TouchableOpacity key={o.value} style={[s.segBtn, on && s.segOn]} activeOpacity={0.7}
            onPress={() => { if (!on) { tick(); onChange(o.value); } }}
            accessibilityRole="tab" accessibilityState={{ selected: on }}>
            <Text style={[s.segText, on && s.segTextOn]} numberOfLines={1}>{o.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export function Chips({ items, selected, onSelect, wrap, style }: {
  items: { key: string; label: string }[]; selected: string | null; onSelect: (key: string) => void;
  wrap?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const chips = items.map(it => {
    const on = selected === it.key;
    return (
      <TouchableOpacity key={it.key} style={[s.chip, on && s.chipOn, wrap && { marginBottom: 8 }]} activeOpacity={0.7}
        onPress={() => { tick(); onSelect(it.key); }} accessibilityRole="button" accessibilityState={{ selected: on }}>
        <Text style={[s.chipText, on && s.chipTextOn]}>{it.label}</Text>
      </TouchableOpacity>
    );
  });
  if (wrap) return <View style={[s.chipWrap, style]}>{chips}</View>;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[s.chipScroll, style]}
      contentContainerStyle={{ paddingRight: 8 }} keyboardShouldPersistTaps="handled">
      {chips}
    </ScrollView>
  );
}

export function Note({ children, tone = 'info', icon, action, onAction }: {
  children: ReactNode; tone?: 'info' | 'warn' | 'good'; icon?: IconName; action?: string; onAction?: () => void;
}) {
  const color = tone === 'warn' ? C.orange : tone === 'good' ? C.green : C.accent;
  const glyph: IconName = icon ?? (tone === 'warn' ? 'alert-circle' : tone === 'good' ? 'checkmark-circle' : 'information-circle');
  return (
    <View style={[s.note, { backgroundColor: alpha(color, 0.12) }]}>
      <Ionicons name={glyph} size={19} color={color} style={{ marginTop: 1 }} />
      <View style={{ flex: 1 }}>
        <Text style={s.noteText}>{children}</Text>
        {action && onAction ? (
          <TouchableOpacity onPress={onAction} hitSlop={HIT} style={{ marginTop: 6, alignSelf: 'flex-start' }}>
            <Text style={[s.noteAction, { color }]}>{action}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

export function Stat({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <View style={s.stat}>
      <Text style={s.statLabel}>{label}</Text>
      <Text style={[s.statValue, color ? { color } : null]}>{value}</Text>
      {sub ? <Text style={s.statSub}>{sub}</Text> : null}
    </View>
  );
}

export type TableRow = { cells: string[]; tone?: 'pick' | 'warn' | 'bad' };

export function Table({ head, rows, flex }: { head: string[]; rows: TableRow[]; flex?: number[] }) {
  const w = (i: number) => ({ flex: flex?.[i] ?? 1 });
  return (
    <View style={s.table}>
      <View style={s.thead}>
        {head.map((h, i) => <Text key={h + i} style={[s.th, w(i)]}>{h}</Text>)}
      </View>
      {rows.map((r, ri) => {
        const color = r.tone === 'pick' ? C.green : r.tone === 'warn' ? C.orange : r.tone === 'bad' ? C.red : C.text;
        return (
          <View key={ri} style={[s.tr, ri > 0 && s.trLine, r.tone === 'pick' && s.trPick]}>
            {r.cells.map((c, ci) => <Text key={ci} style={[s.td, w(ci), { color: ci === 0 ? color : C.text }]}>{c}</Text>)}
          </View>
        );
      })}
    </View>
  );
}

export function Button({ label, onPress, kind = 'primary', disabled, icon, loading, style }: {
  label: string; onPress: () => void; kind?: 'primary' | 'secondary' | 'danger' | 'tinted'; disabled?: boolean;
  icon?: IconName; loading?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const box = kind === 'primary' ? s.btnPrimary : kind === 'danger' ? s.btnDanger : kind === 'tinted' ? s.btnTinted : s.btnSecondary;
  const color = kind === 'primary' ? C.onAccent : kind === 'danger' ? C.red : kind === 'tinted' ? C.accent : C.text;
  return (
    <TouchableOpacity style={[s.btn, box, (disabled || loading) && { opacity: 0.5 }, style]} activeOpacity={0.8}
      onPress={() => { tick(); onPress(); }} disabled={disabled || loading} accessibilityRole="button">
      {loading
        ? <ActivityIndicator color={color} />
        : <>
            {icon ? <Ionicons name={icon} size={19} color={color} /> : null}
            <Text style={[s.btnText, { color }, kind === 'danger' && { fontFamily: F.medium, fontSize: 16 }]} numberOfLines={1}>{label}</Text>
          </>}
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  quickRow:      { flexDirection: 'row', gap: 10, marginTop: 16 },
  quick:         { flex: 1, backgroundColor: C.card, borderRadius: R.lg, paddingVertical: 14, paddingHorizontal: 4, alignItems: 'center', gap: 8 },
  quickIcon:     { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  quickText:     { color: C.text, fontSize: 14, fontFamily: F.semibold },
  fact:          { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 16, paddingVertical: 13, minHeight: 48, gap: 16 },
  factLabel:     { fontFamily: F.medium, fontSize: 16, color: C.textSoft, flexShrink: 0, maxWidth: '45%', lineHeight: 22 },
  factValue:     { fontFamily: F.medium, fontSize: 17, color: C.text, flex: 1, textAlign: 'right', lineHeight: 22 },
  section:       { marginTop: 22 },
  sectionLarge:  { marginTop: 28 },
  sectionHead:   { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 8, marginHorizontal: 4, gap: 12 },
  sectionTitle:  { fontFamily: F.semibold, fontSize: 14, color: C.textSoft, flexShrink: 1 },
  sectionTitleLarge: { fontFamily: F.bold, fontSize: 21, color: C.text, flexShrink: 1 },
  actions:       { flexDirection: 'row', gap: 16 },
  sectionAction: { fontFamily: F.semibold, fontSize: 15, color: C.accent },
  group:         { backgroundColor: C.card, borderRadius: R.lg, overflow: 'hidden' },
  groupPlain:    { padding: 14 },
  sep:           { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: 16 },
  footer:        { fontFamily: F.regular, fontSize: 13, color: C.muted, marginTop: 7, marginHorizontal: 4, lineHeight: 18 },
  item:          { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, minHeight: 52 },
  itemIcon:      { marginRight: 12 },
  dot:           { width: 9, height: 9, borderRadius: 5, marginRight: 12 },
  itemMain:      { flex: 1, minWidth: 0 },
  itemLabel:     { fontFamily: F.medium, fontSize: 17, color: C.text },
  itemSub:       { fontFamily: F.regular, fontSize: 14, color: C.textSoft, marginTop: 2, lineHeight: 19 },
  itemValue:     { fontFamily: F.numMedium, fontSize: 17, color: C.textSoft, marginLeft: 12, fontVariant: ['tabular-nums'], maxWidth: '55%' },
  inputLabel:    { fontFamily: F.medium, fontSize: 17, color: C.text, marginRight: 12, flexShrink: 0, maxWidth: '62%' },
  inlineInput:   { fontFamily: F.numMedium, flex: 1, minWidth: 40, fontSize: 18, color: C.text, paddingVertical: 4, fontVariant: ['tabular-nums'], textAlign: 'right' },
  unit:          { fontFamily: F.regular, fontSize: 15, color: C.muted, marginLeft: 6, minWidth: 18 },
  notes:         { fontFamily: F.regular, color: C.text, fontSize: 16, minHeight: 90, padding: 14, lineHeight: 22 },
  disclosureHead:{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8, marginHorizontal: 4 },
  disclosureClosed: { backgroundColor: C.card, borderRadius: R.lg, marginHorizontal: 0, marginBottom: 0, paddingHorizontal: 16, minHeight: 52 },
  disclosureTitle: { fontFamily: F.medium, fontSize: 17, color: C.text },
  disclosureSummary: { fontFamily: F.regular, fontSize: 14, color: C.textSoft, maxWidth: '50%' },
  badge:         { borderRadius: 7, paddingHorizontal: 8, paddingVertical: 3, alignSelf: 'flex-start' },
  badgeText:     { fontSize: 12.5, fontFamily: F.bold },
  strip:         { flexDirection: 'row', backgroundColor: C.card, borderRadius: R.lg, paddingVertical: 14 },
  stripCell:     { flex: 1, alignItems: 'center', paddingHorizontal: 4 },
  stripDivider:  { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: C.line },
  stripValue:    { fontFamily: F.numBold, fontSize: 26, color: C.text, fontVariant: ['tabular-nums'] },
  stripLabel:    { fontFamily: F.medium, fontSize: 13, color: C.textSoft, marginTop: 1 },
  stripSub:      { fontFamily: F.regular, fontSize: 11, color: C.muted, marginTop: 1, textAlign: 'center' },
  empty:         { alignItems: 'center', paddingVertical: 52, paddingHorizontal: 24 },
  emptyIcon:     { width: 64, height: 64, borderRadius: 32, backgroundColor: alpha(C.accent, 0.14), alignItems: 'center', justifyContent: 'center' },
  emptyTitle:    { fontSize: 19, fontFamily: F.bold, color: C.text, marginTop: 14, textAlign: 'center' },
  emptyBody:     { fontFamily: F.regular, fontSize: 15, color: C.textSoft, marginTop: 6, textAlign: 'center', lineHeight: 21 },
  emptyBtn:      { marginTop: 18, backgroundColor: C.accent, borderRadius: R.md, paddingHorizontal: 20, paddingVertical: 12 },
  emptyBtnText:  { fontFamily: F.semibold, color: C.onAccent, fontSize: 16 },
  headerBtn:     { fontFamily: F.semibold, color: C.accent, fontSize: 17 },
  search:        { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.surface, borderRadius: 11, paddingHorizontal: 11, height: 40 },
  searchInput:   { fontFamily: F.regular, flex: 1, fontSize: 17, color: C.text, paddingVertical: 0 },
  field:         { flex: 1 },
  hint:          { fontFamily: F.regular, color: C.muted, fontSize: 12, marginTop: -6, marginBottom: 10 },
  row:           { flexDirection: 'row', gap: 10 },
  segment:       { flexDirection: 'row', backgroundColor: C.surface, borderRadius: 11, padding: 3, marginBottom: 12 },
  segBtn:        { flex: 1, paddingVertical: 8, paddingHorizontal: 4, borderRadius: 9, alignItems: 'center', justifyContent: 'center', minHeight: 36 },
  segOn:         { backgroundColor: C.thumb, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.12, shadowRadius: 2 },
  segText:       { fontFamily: F.medium, color: C.textSoft, fontSize: 15 },
  segTextOn:     { fontFamily: F.semibold, color: C.text },
  chipScroll:    { marginBottom: 12, flexGrow: 0 },
  chipWrap:      { flexDirection: 'row', flexWrap: 'wrap' },
  chip:          { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: C.surface, marginRight: 8, minHeight: 36, justifyContent: 'center' },
  chipOn:        { backgroundColor: alpha(C.accent, 0.2) },
  chipText:      { fontFamily: F.medium, color: C.textSoft, fontSize: 15 },
  chipTextOn:    { color: C.accent, fontFamily: F.semibold },
  note:          { flexDirection: 'row', gap: 10, borderRadius: R.md, padding: 12, marginBottom: 10 },
  noteText:      { fontFamily: F.regular, color: C.text, fontSize: 15, lineHeight: 21 },
  noteAction:    { fontFamily: F.semibold, fontSize: 15 },
  stat:          { flex: 1, backgroundColor: C.card, borderRadius: R.md, padding: 12 },
  statLabel:     { color: C.textSoft, fontSize: 13, fontFamily: F.semibold },
  statValue:     { fontFamily: F.numBold, color: C.text, fontSize: 22, marginTop: 3, fontVariant: ['tabular-nums'] },
  statSub:       { fontFamily: F.regular, color: C.muted, fontSize: 12, marginTop: 2 },
  table:         { marginBottom: 12, backgroundColor: C.card, borderRadius: R.lg, overflow: 'hidden' },
  thead:         { flexDirection: 'row', paddingVertical: 9, paddingHorizontal: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  th:            { fontSize: 12.5, fontFamily: F.semibold, color: C.textSoft },
  tr:            { flexDirection: 'row', paddingVertical: 9, paddingHorizontal: 12 },
  trLine:        { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  trPick:        { backgroundColor: alpha(C.green, 0.1) },
  td:            { fontFamily: F.numMedium, fontSize: 16, fontVariant: ['tabular-nums'] },
  btn:           { flexDirection: 'row', gap: 8, borderRadius: R.md, minHeight: 50, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  btnPrimary:    { backgroundColor: C.accent },
  btnSecondary:  { backgroundColor: C.card },
  btnTinted:     { backgroundColor: alpha(C.accent, 0.16) },
  btnDanger:     { backgroundColor: 'transparent', marginTop: 6 },
  btnText:       { fontFamily: F.semibold, fontSize: 17 },
});
