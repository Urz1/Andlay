import React, { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import {
  detectCountryFromCoords,
  getCountryInfoByCode,
  listKnownCountries,
  type AccessibilityProfile,
} from '@inclusive-mobility/shared';
import { useAccessibility } from '../context/AccessibilityContext';
import {
  deleteRiderAccount,
  loginRider,
  registerRider,
  restoreRiderSession,
  saveRiderNeeds,
  signOutRider,
  type RiderAccountInfo,
} from '../services/TransitApiClient';
import { BrandLogo } from './BrandLogo';
import { uiString, type UiKey } from '@inclusive-mobility/shared';
import { COLORS, RADIUS, SPACE } from '../theme/tokens';

/** Optional rider account: a personal, verified profile that keeps your access needs on every phone. */
export function RiderAccountCard() {
  const { profiles, toggleProfile, userCoords, cityPack, language } = useAccessibility();
  const u = (key: UiKey) => uiString(key, language);
  const [rider, setRider] = useState<RiderAccountInfo | null>(null);
  const [mode, setMode] = useState<'closed' | 'signin' | 'register'>('closed');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [countryCode, setCountryCode] = useState('');
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [countryQuery, setCountryQuery] = useState('');

  useEffect(() => {
    void restoreRiderSession().then(setRider);
  }, []);

  // Suggest the country from the phone's location (or the active city); the rider can correct it.
  const suggestedCountry = (
    userCoords
      ? detectCountryFromCoords(userCoords.lat, userCoords.lon).countryCode
      : (cityPack.city.countryCode ?? '')
  ).toUpperCase();
  useEffect(() => {
    if (!countryCode && suggestedCountry) setCountryCode(suggestedCountry);
  }, [suggestedCountry, countryCode]);
  const countryName = getCountryInfoByCode(countryCode)?.countryName;

  // The photo is optional and stays on this phone; it is never uploaded.
  useEffect(() => {
    if (!rider) {
      setPhotoUri(null);
      return;
    }
    void AsyncStorage.getItem(`im_rider_photo_${rider.riderId}`).then(setPhotoUri);
  }, [rider]);

  const pickPhoto = async () => {
    if (!rider) return;
    let picked: ImagePicker.ImagePickerResult | null = null;
    const open = () =>
      ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.5,
      });
    for (let attempt = 0; attempt < 2 && !picked; attempt++) {
      try {
        picked = await open();
      } catch (e) {
        const text = e instanceof Error ? e.message : '';
        // The native picker registers itself a moment after a screen change; one retry covers it.
        if (attempt === 0 && /unregistered ActivityResultLauncher/i.test(text)) {
          await new Promise((r) => setTimeout(r, 700));
          continue;
        }
        setMessage({
          ok: false,
          text: /unregistered ActivityResultLauncher/i.test(text)
            ? 'The photo picker is not ready. Close Andlay completely and open it again, then try once more.'
            : `Could not open your photos: ${text || 'unknown error'}`,
        });
        return;
      }
    }
    if (!picked) return;
    if (picked.canceled || !picked.assets[0]) return;
    const dest = `${FileSystem.documentDirectory}rider-${rider.riderId}.jpg`;
    try {
      await FileSystem.copyAsync({ from: picked.assets[0].uri, to: dest });
      await AsyncStorage.setItem(`im_rider_photo_${rider.riderId}`, dest);
      setPhotoUri(`${dest}?t=${Date.now()}`);
      setMessage({ ok: true, text: 'Photo added. It stays on this phone.' });
    } catch {
      setMessage({ ok: false, text: 'Could not save the photo.' });
    }
  };

  const submit = async () => {
    setBusy(true);
    setMessage(null);
    const r =
      mode === 'register'
        ? await registerRider(name, phone, password, countryCode)
        : await loginRider(phone, password);
    setBusy(false);
    if (r.ok && r.rider) {
      setRider(r.rider);
      setMode('closed');
      setPassword('');
      // Bring this account's saved needs to this phone.
      (r.rider.profiles as AccessibilityProfile[]).forEach((p) => {
        if (!profiles.includes(p)) toggleProfile(p);
      });
    } else {
      setMessage({ ok: false, text: r.error ?? 'Could not sign in.' });
    }
  };

  if (rider) {
    return (
      <View style={styles.card}>
        <View style={styles.row}>
          <Pressable
            style={styles.avatar}
            onPress={() => void pickPhoto()}
            accessibilityRole="button"
            accessibilityLabel={photoUri ? 'Change your profile photo' : 'Add a profile photo (optional)'}
          >
            {photoUri ? (
              <Image source={{ uri: photoUri }} style={styles.photo} accessibilityIgnoresInvertColors />
            ) : (
              <Ionicons name="camera" size={26} color={COLORS.white} />
            )}
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>{rider.name}</Text>
            <Text style={styles.sub}>
              {rider.riderId} · {rider.phone}
              {rider.countryCode && rider.countryCode !== 'XX' ? ` · ${rider.countryCode}` : ''}
            </Text>
            {!photoUri && <Text style={styles.sub}>Tap the circle to add a photo (optional).</Text>}
          </View>
        </View>
        {message && (
          <Text style={[styles.sub, { color: message.ok ? '#166534' : '#B91C1C' }]} accessibilityLiveRegion="polite">
            {message.text}
          </Text>
        )}
        <Pressable
          style={styles.primary}
          accessibilityRole="button"
          onPress={async () => {
            const r = await saveRiderNeeds(profiles);
            setMessage(
              r.ok
                ? { ok: true, text: 'Your access needs are saved to your account.' }
                : { ok: false, text: r.error ?? 'Could not save.' },
            );
          }}
        >
          <Text style={styles.primaryText}>Save my access needs</Text>
        </Pressable>
        <Pressable
          style={styles.secondary}
          accessibilityRole="button"
          onPress={async () => {
            await signOutRider();
            setRider(null);
            setMessage(null);
          }}
        >
          <Text style={styles.secondaryText}>Sign out</Text>
        </Pressable>
        {!deleting ? (
          <Pressable
            style={styles.linkBtn}
            accessibilityRole="button"
            accessibilityHint="Opens a password check before anything is deleted"
            onPress={() => setDeleting(true)}
          >
            <Text style={styles.dangerText}>{u('account.delete')}</Text>
          </Pressable>
        ) : (
          <View style={{ gap: SPACE.sm }}>
            <Text style={styles.sub}>
              This removes your name, phone number, country and saved needs from our servers. It cannot be undone.
            </Text>
            <TextInput
              style={styles.input}
              value={deletePassword}
              onChangeText={setDeletePassword}
              placeholder="Your password"
              placeholderTextColor={COLORS.textMuted}
              secureTextEntry
              accessibilityLabel="Password to confirm deletion"
            />
            <Pressable
              style={[styles.primary, { backgroundColor: '#B91C1C' }]}
              accessibilityRole="button"
              onPress={async () => {
                const r = await deleteRiderAccount(deletePassword);
                if (r.ok) {
                  setRider(null);
                  setDeleting(false);
                  setDeletePassword('');
                  setMessage({ ok: true, text: 'Your account was deleted.' });
                } else {
                  setMessage({ ok: false, text: r.error ?? 'Could not delete.' });
                }
              }}
            >
              <Text style={styles.primaryText}>Delete for good</Text>
            </Pressable>
            <Pressable style={styles.secondary} accessibilityRole="button" onPress={() => { setDeleting(false); setDeletePassword(''); }}>
              <Text style={styles.secondaryText}>Keep my account</Text>
            </Pressable>
          </View>
        )}
      </View>
    );
  }

  if (mode === 'closed') {
    return (
      <View style={styles.card}>
        <BrandLogo size={48} />
        <Text style={styles.title}>{u('account.title')}</Text>
        <Text style={styles.sub}>{u('account.optional')}</Text>
        <View style={styles.row}>
          <Pressable style={[styles.primary, { flex: 1 }]} accessibilityRole="button" onPress={() => setMode('signin')}>
            <Text style={styles.primaryText}>{u('account.signIn')}</Text>
          </Pressable>
          <Pressable style={[styles.secondary, { flex: 1 }]} accessibilityRole="button" onPress={() => setMode('register')}>
            <Text style={styles.secondaryText}>{u('account.create')}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.card}>
      <BrandLogo size={48} />
      <Text style={styles.title}>{mode === 'register' ? u('account.createTitle') : u('account.signIn')}</Text>
      {mode === 'register' && (
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          placeholder="Your name"
          placeholderTextColor={COLORS.textMuted}
          accessibilityLabel="Your name"
          autoCapitalize="words"
        />
      )}
      {mode === 'register' && (
        <>
          <Pressable
            style={[styles.input, styles.pickerRow]}
            accessibilityRole="button"
            accessibilityLabel={`Country: ${countryName ?? 'not chosen'}. Tap to change.`}
            onPress={() => setPickerOpen((o) => !o)}
          >
            <Text style={{ fontSize: 18, color: countryName ? COLORS.text : COLORS.textMuted, flex: 1 }}>
              {countryName ?? u('account.country')}
            </Text>
            <Ionicons name={pickerOpen ? 'chevron-up' : 'chevron-down'} size={22} color={COLORS.textSecondary} />
          </Pressable>
          {pickerOpen && (
            <View style={{ gap: 4 }}>
              <TextInput
                style={styles.input}
                value={countryQuery}
                onChangeText={setCountryQuery}
                placeholder={u('account.searchCountry')}
                placeholderTextColor={COLORS.textMuted}
                accessibilityLabel={u('account.searchCountry')}
              />
              {listKnownCountries()
                .filter((c) => c.countryName.toLowerCase().includes(countryQuery.trim().toLowerCase()))
                .slice(0, 8)
                .map((c) => (
                  <Pressable
                    key={c.countryCode}
                    style={styles.countryItem}
                    accessibilityRole="button"
                    onPress={() => {
                      setCountryCode(c.countryCode);
                      setPickerOpen(false);
                      setCountryQuery('');
                    }}
                  >
                    <Text style={{ fontSize: 18, color: COLORS.text }}>
                      {c.countryName} ({c.countryCode})
                    </Text>
                  </Pressable>
                ))}
              <TextInput
                style={styles.input}
                value=""
                onChangeText={(t) => {
                  const cc = t.replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 2);
                  if (cc.length === 2) {
                    setCountryCode(cc);
                    setPickerOpen(false);
                  }
                }}
                placeholder="Not listed? Type 2-letter code"
                placeholderTextColor={COLORS.textMuted}
                autoCapitalize="characters"
                maxLength={2}
                accessibilityLabel="Country code if not listed"
              />
            </View>
          )}
          <Text style={styles.sub}>
            {countryName
              ? 'Suggested from your location. Change it any time.'
              : `Country code ${countryCode || 'not set'}.`}
          </Text>
        </>
      )}
      <TextInput
        style={styles.input}
        value={phone}
        onChangeText={setPhone}
        placeholder="Phone number"
        placeholderTextColor={COLORS.textMuted}
        keyboardType="phone-pad"
        accessibilityLabel="Phone number"
      />
      <TextInput
        style={styles.input}
        value={password}
        onChangeText={setPassword}
        placeholder="Password (6 or more characters)"
        placeholderTextColor={COLORS.textMuted}
        secureTextEntry
        accessibilityLabel="Password"
      />
      {message && (
        <Text style={[styles.sub, { color: '#B91C1C' }]} accessibilityLiveRegion="polite">
          {message.text}
        </Text>
      )}
      <Pressable style={styles.primary} accessibilityRole="button" onPress={() => void submit()} disabled={busy}>
        <Text style={styles.primaryText}>
          {busy ? u('account.wait') : mode === 'register' ? u('account.create') : u('account.signIn')}
        </Text>
      </Pressable>
      <Pressable
        style={styles.secondary}
        accessibilityRole="button"
        onPress={() => {
          setMode('closed');
          setMessage(null);
        }}
      >
        <Text style={styles.secondaryText}>Cancel</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#FFFFFF', borderRadius: 24, padding: 20, gap: SPACE.md, boxShadow: '0 2px 12px rgba(11,31,58,0.08)' },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  photo: { width: 64, height: 64, borderRadius: 32 },
  avatar: { width: 64, height: 64, borderRadius: 32, overflow: 'hidden', backgroundColor: COLORS.primary, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 26, fontWeight: '800', color: '#0B1F3A', letterSpacing: -0.5 },
  sub: { fontSize: 16, color: COLORS.textSecondary },
  input: { minHeight: 58, borderRadius: 14, borderWidth: 0, backgroundColor: '#F1F4F9', paddingHorizontal: SPACE.md, fontSize: 18, color: COLORS.text },
  primary: { minHeight: 58, borderRadius: 14, backgroundColor: '#0B1F3A', alignItems: 'center', justifyContent: 'center', paddingHorizontal: SPACE.md },
  primaryText: { fontSize: 18, fontWeight: '800', color: COLORS.white },
  secondary: { minHeight: 56, borderRadius: 14, borderWidth: 1, borderColor: COLORS.border, alignItems: 'center', justifyContent: 'center', paddingHorizontal: SPACE.md },
  pickerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  countryItem: { minHeight: 48, justifyContent: 'center', paddingHorizontal: SPACE.md },
  linkBtn: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  dangerText: { fontSize: 16, fontWeight: '700', color: '#B91C1C', textDecorationLine: 'underline' },
  secondaryText: { fontSize: 18, fontWeight: '700', color: COLORS.text },
});
