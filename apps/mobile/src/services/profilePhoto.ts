import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';

/** Profile photos stay on this phone (never uploaded). One store feeds every avatar in the app. */
const listeners = new Set<() => void>();
const cache = new Map<string, string | null>();
let activeRiderId: string | null = null;

const storageKey = (key: string) => (key.startsWith('rider:') ? `im_rider_photo_${key.slice(6)}` : `im_photo_${key}`);
const notify = () => listeners.forEach((l) => l());

export async function loadProfilePhoto(key: string): Promise<string | null> {
  if (cache.has(key)) return cache.get(key) ?? null;
  const uri = await AsyncStorage.getItem(storageKey(key)).catch(() => null);
  cache.set(key, uri);
  notify();
  return uri;
}

export function setActiveRider(riderId: string | null) {
  activeRiderId = riderId;
  if (riderId) void loadProfilePhoto(`rider:${riderId}`);
  notify();
}

/** The photo for a key such as `rider:RDR-1` or `driver:DRV-105`, kept current across screens. */
export function useProfilePhoto(key: string | null): string | null {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    if (key) void loadProfilePhoto(key);
    return () => {
      listeners.delete(l);
    };
  }, [key]);
  return key ? (cache.get(key) ?? null) : null;
}

/** The photo of whoever is signed in as a rider (for the header). */
export function useActiveRiderPhoto(): string | null {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return activeRiderId ? (cache.get(`rider:${activeRiderId}`) ?? null) : null;
}

export async function pickAndSaveProfilePhoto(key: string): Promise<{ ok: boolean; message?: string }> {
  let picked: ImagePicker.ImagePickerResult | null = null;
  const open = () =>
    ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.5 });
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
      return {
        ok: false,
        message: /unregistered ActivityResultLauncher/i.test(text)
          ? 'The photo picker is not ready. Close Andlay completely and open it again, then try once more.'
          : `Could not open your photos: ${text || 'unknown error'}`,
      };
    }
  }
  if (!picked || picked.canceled || !picked.assets[0]) return { ok: true };
  const dest = `${FileSystem.documentDirectory}${key.replace(/[^A-Za-z0-9_-]/g, '-')}.jpg`;
  try {
    await FileSystem.copyAsync({ from: picked.assets[0].uri, to: dest });
    const uri = `${dest}?t=${Date.now()}`;
    await AsyncStorage.setItem(storageKey(key), uri);
    cache.set(key, uri);
    notify();
    return { ok: true, message: 'Photo added. It stays on this phone.' };
  } catch {
    return { ok: false, message: 'Could not save the photo.' };
  }
}
