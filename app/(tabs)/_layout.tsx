import { Tabs } from 'expo-router';
import { Platform, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, F, isDark } from '../../lib/theme';
import { tick } from '../../lib/feedback';
import { rememberTab } from '../../lib/prefs';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

// Bench on the left (rifles, loads), firing line on the right (range, log).
const tabs: { name: string; title: string; icon: IconName; iconOn: IconName; header?: boolean }[] = [
  { name: 'index',    title: 'Home',      icon: 'home-outline',        iconOn: 'home', header: false },
  { name: 'rifles',   title: 'Rifles',    icon: 'locate-outline',      iconOn: 'locate' },
  { name: 'reloads',  title: 'Loads',     icon: 'layers-outline',      iconOn: 'layers' },
  { name: 'range',    title: 'Range',     icon: 'speedometer-outline', iconOn: 'speedometer', header: false },
  { name: 'fieldlog', title: 'Field log', icon: 'clipboard-outline',   iconOn: 'clipboard' },
];

export default function TabLayout() {
  return (
    <Tabs
      screenListeners={({ route }) => ({
        focus: () => { rememberTab(route.name); },
        tabPress: () => { tick(); },
      })}
      screenOptions={{
        tabBarStyle: {
          backgroundColor: isDark ? '#000000' : C.card, borderTopColor: C.line, borderTopWidth: StyleSheet.hairlineWidth,
          // the browser preview has no home-indicator inset, which clips the labels
          ...(Platform.OS === 'web' ? { height: 62, paddingTop: 4 } : null),
        },
        tabBarActiveTintColor: C.accent,
        tabBarInactiveTintColor: C.muted,
        tabBarLabelStyle: { fontFamily: F.medium, fontSize: 11 },
        headerStyle: { backgroundColor: C.bg },
        headerShadowVisible: false,
        headerTintColor: C.text,
        headerTitleAlign: 'left',
        headerTitleStyle: { fontFamily: F.bold, fontSize: 30, color: C.text },
      }}
    >
      {tabs.map(t => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={{
            title: t.title,
            headerShown: t.header !== false,
            tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? t.iconOn : t.icon} size={size} color={color} />,
          }}
        />
      ))}
    </Tabs>
  );
}
