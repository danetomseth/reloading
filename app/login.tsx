import { useRef, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, Image,
  KeyboardAvoidingView, Platform, ActivityIndicator, ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import { C, F, HIT, R, alpha } from '../lib/theme';

export default function Login() {
  const [mode,     setMode]     = useState<'signin' | 'signup'>('signin');
  const [email,    setEmail]    = useState('');
  const [password, setPassword] = useState('');
  const [busy,     setBusy]     = useState(false);
  const [msg,      setMsg]      = useState<string | null>(null);
  const [err,      setErr]      = useState<string | null>(null);
  const [show,     setShow]     = useState(false);
  const passwordRef = useRef<TextInput>(null);

  const submit = async () => {
    setErr(null); setMsg(null);
    const em = email.trim();
    if (!em || !password) { setErr('Enter your email and password.'); return; }
    if (mode === 'signup' && password.length < 6) { setErr('Password must be at least 6 characters.'); return; }
    setBusy(true);
    try {
      if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({ email: em, password });
        if (error) { setErr(error.message); }
        else if (!data.session) {
          // email confirmation is enabled on the project
          setMode('signin');
          setMsg('Account created. Check your email to confirm, then sign in.');
        }
        // if data.session exists, the root layout redirects into the app automatically
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: em, password });
        if (error) setErr(error.message);
      }
    } catch (e: any) {
      setErr(e?.message || 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const swap = () => { setMode(m => m === 'signin' ? 'signup' : 'signin'); setErr(null); setMsg(null); };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.inner} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Image source={require('../assets/splash-icon.png')} style={styles.logo} resizeMode="contain" />
        <Text style={styles.title}>LRS Tracker</Text>
        <Text style={styles.subtitle}>
          {mode === 'signin' ? 'Sign in to see your rifles, loads and range sessions.' : 'Create an account to keep your data backed up and on every device.'}
        </Text>

        <View style={styles.group}>
          <View style={styles.row}>
            <Ionicons name="mail-outline" size={19} color={C.muted} />
            <TextInput
              style={styles.input} value={email} onChangeText={setEmail}
              placeholder="Email" placeholderTextColor={C.muted}
              autoCapitalize="none" autoCorrect={false} keyboardType="email-address"
              textContentType="emailAddress" autoComplete="email"
              returnKeyType="next" onSubmitEditing={() => passwordRef.current?.focus()} blurOnSubmit={false}
            />
          </View>
          <View style={styles.line} />
          <View style={styles.row}>
            <Ionicons name="lock-closed-outline" size={19} color={C.muted} />
            <TextInput
              ref={passwordRef}
              style={styles.input} value={password} onChangeText={setPassword}
              placeholder={mode === 'signin' ? 'Password' : 'Password (6 characters or more)'} placeholderTextColor={C.muted}
              secureTextEntry={!show} autoCapitalize="none" autoCorrect={false}
              textContentType={mode === 'signin' ? 'password' : 'newPassword'}
              returnKeyType="go" onSubmitEditing={submit}
            />
            <TouchableOpacity onPress={() => setShow(v => !v)} hitSlop={HIT}
              accessibilityRole="button" accessibilityLabel={show ? 'Hide password' : 'Show password'}>
              <Ionicons name={show ? 'eye-off-outline' : 'eye-outline'} size={21} color={C.muted} />
            </TouchableOpacity>
          </View>
        </View>

        {err && (
          <View style={[styles.banner, { backgroundColor: alpha(C.red, 0.12) }]}>
            <Ionicons name="alert-circle" size={18} color={C.red} />
            <Text style={styles.bannerText}>{err}</Text>
          </View>
        )}
        {msg && (
          <View style={[styles.banner, { backgroundColor: alpha(C.green, 0.12) }]}>
            <Ionicons name="checkmark-circle" size={18} color={C.green} />
            <Text style={styles.bannerText}>{msg}</Text>
          </View>
        )}

        <TouchableOpacity style={[styles.btn, busy && { opacity: 0.7 }]} onPress={submit} disabled={busy} activeOpacity={0.8} accessibilityRole="button">
          {busy
            ? <ActivityIndicator color={C.onAccent} />
            : <Text style={styles.btnText}>{mode === 'signin' ? 'Sign in' : 'Create account'}</Text>}
        </TouchableOpacity>

        <TouchableOpacity onPress={swap} hitSlop={HIT} style={styles.switchBtn} accessibilityRole="button">
          <Text style={styles.switch}>
            {mode === 'signin' ? 'New here? ' : 'Already have an account? '}
            <Text style={styles.switchStrong}>{mode === 'signin' ? 'Create an account' : 'Sign in'}</Text>
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen:   { flex: 1, backgroundColor: C.bg },
  inner:    { flexGrow: 1, justifyContent: 'center', padding: 24, width: '100%', maxWidth: 460, alignSelf: 'center' },
  logo:     { width: 92, height: 92, alignSelf: 'center', marginBottom: 14 },
  title:    { color: C.text, fontSize: 30, fontFamily: F.bold, textAlign: 'center' },
  subtitle: { fontFamily: F.regular, color: C.textSoft, fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 6, marginBottom: 26, paddingHorizontal: 12 },
  group:    { backgroundColor: C.card, borderRadius: R.lg, overflow: 'hidden' },
  row:      { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, minHeight: 54 },
  line:     { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: 47 },
  input:    { flex: 1, fontFamily: F.regular, color: C.text, fontSize: 17, paddingVertical: 14 },
  banner:   { flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderRadius: R.md, padding: 12, marginTop: 12 },
  bannerText: { flex: 1, fontFamily: F.regular, color: C.text, fontSize: 14, lineHeight: 20 },
  btn:      { backgroundColor: C.accent, borderRadius: R.md, minHeight: 52, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  btnText:  { color: C.onAccent, fontFamily: F.bold, fontSize: 17 },
  switchBtn:{ marginTop: 20, alignSelf: 'center' },
  switch:   { fontFamily: F.regular, color: C.textSoft, fontSize: 15, textAlign: 'center' },
  switchStrong: { fontFamily: F.semibold, color: C.accent },
});
