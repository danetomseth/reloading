// Page scaffolding: a scrolling page that behaves well with the keyboard, and
// an optional bar pinned to the bottom for the page's main action, so "Save"
// is always one tap away instead of at the end of a long form.
import { ReactNode, forwardRef } from 'react';
import { Platform, RefreshControl, ScrollView, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C } from '../lib/theme';

type Props = {
  children?: ReactNode;
  footer?: ReactNode;                  // pinned under the scrolling content
  contentStyle?: StyleProp<ViewStyle>;
  refreshing?: boolean;
  onRefresh?: () => void;
  bottomInset?: boolean;               // add the home-indicator inset (screens without a tab bar)
};

export const Page = forwardRef<ScrollView, Props>(function Page(
  { children, footer, contentStyle, refreshing, onRefresh, bottomInset = true }, ref,
) {
  const insets = useSafeAreaInsets();
  const pad = footer ? 24 : 32 + (bottomInset ? insets.bottom : 0);
  return (
    <View style={st.screen}>
      <ScrollView
        ref={ref}
        style={st.screen}
        contentContainerStyle={[st.content, { paddingBottom: pad }, contentStyle]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        automaticallyAdjustKeyboardInsets
        showsVerticalScrollIndicator={false}
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={C.accent} /> : undefined}
      >
        {children}
      </ScrollView>
      {footer ? (
        <View style={[st.bar, { paddingBottom: Math.max(bottomInset ? insets.bottom : 0, 12) }]}>{footer}</View>
      ) : null}
    </View>
  );
});

const st = StyleSheet.create({
  screen:  { flex: 1, backgroundColor: C.bg },
  content: { paddingHorizontal: 16, paddingTop: 8 },
  bar: {
    paddingHorizontal: 16, paddingTop: 10, backgroundColor: C.bg,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line,
  },
});
