// Android shows one permission dialog at a time; asking for two things at once leaves one request hanging.
// Everything that needs a runtime permission goes through here so the requests run one after another.
import * as Location from 'expo-location';

let locationAsked: Promise<boolean> | null = null;

/** Asks for location once; later callers share the same answer. */
export function ensureLocationPermission(): Promise<boolean> {
  if (!locationAsked) {
    locationAsked = (async () => {
      try {
        const have = await Location.getForegroundPermissionsAsync();
        if (have.status === 'granted') return true;
        const res = await Location.requestForegroundPermissionsAsync();
        return res.status === 'granted';
      } catch {
        return false;
      }
    })();
  }
  return locationAsked;
}
