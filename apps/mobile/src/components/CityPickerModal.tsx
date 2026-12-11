import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { searchWorldCityDirectory, type CityConfig } from '@inclusive-mobility/shared';
import { COLORS, RADIUS, SHADOW } from '../theme/tokens';

interface CityPickerModalProps {
  visible: boolean;
  cities: CityConfig[];
  selectedCityId: string;
  onSelect: (cityId: string) => void;
  onDetectLocation?: () => Promise<void>;
  onSearchGlobalCity?: (query: string) => Promise<boolean>;
  onClose: () => void;
}

export function CityPickerModal({
  visible,
  cities,
  selectedCityId,
  onSelect,
  onDetectLocation,
  onSearchGlobalCity,
  onClose,
}: CityPickerModalProps) {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);

  const filteredCities = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return cities;
    return cities.filter(
      (c) => c.name.toLowerCase().includes(q) || c.country.toLowerCase().includes(q),
    );
  }, [cities, query]);

  const worldSuggestions = useMemo(() => {
    const existingNames = new Set(cities.map((c) => c.name.toLowerCase()));
    return searchWorldCityDirectory(query).filter(
      (w) => !existingNames.has(w.name.toLowerCase()),
    );
  }, [cities, query]);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.grabHandle} />
          <View style={styles.header}>
            <View style={styles.titleRow}>
              <Ionicons name="globe-outline" size={20} color={COLORS.primary} />
              <Text style={styles.title}>Select Transit City</Text>
            </View>
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Close city selector"
            >
              <Ionicons name="close" size={20} color={COLORS.textSecondary} />
            </Pressable>
          </View>
          <Text style={styles.subtitle}>
            Each city pack caches independently, or detect your country &amp; local map anywhere in the world via GPS.
          </Text>
          {onDetectLocation && (
            <Pressable
              style={[
                styles.cityItem,
                { backgroundColor: COLORS.primaryLight, borderColor: COLORS.primary, marginBottom: 10 },
              ]}
              onPress={() => {
                void onDetectLocation().then(() => onClose());
              }}
              accessibilityRole="button"
              accessibilityLabel="Detect my country and location via GPS"
            >
              <Ionicons name="locate" size={20} color={COLORS.primaryDark} />
              <View style={styles.cityInfo}>
                <Text style={[styles.cityName, { color: COLORS.primaryDark }]}>
                  Detect My Country &amp; Location (GPS)
                </Text>
                <Text style={styles.cityMeta}>
                  Works anywhere in the world · auto-sets km/miles &amp; currency
                </Text>
              </View>
            </Pressable>
          )}
          {onSearchGlobalCity && (
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search any city or country worldwide..."
                placeholderTextColor={COLORS.textMuted}
                style={{
                  flex: 1,
                  minHeight: 48,
                  borderWidth: 1.5,
                  borderColor: COLORS.border,
                  borderRadius: RADIUS.md,
                  paddingHorizontal: 12,
                  color: COLORS.text,
                  backgroundColor: COLORS.surface,
                }}
                accessibilityLabel="Search any city or country worldwide"
              />
              {query.trim().length > 0 && (
                <Pressable
                  style={{
                    minHeight: 48,
                    paddingHorizontal: 14,
                    borderRadius: RADIUS.md,
                    backgroundColor: COLORS.primary,
                    justifyContent: 'center',
                    alignItems: 'center',
                  }}
                  onPress={() => {
                    setSearching(true);
                    void onSearchGlobalCity(query.trim()).then((ok) => {
                      setSearching(false);
                      if (ok) onClose();
                    });
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Load ${query} on map`}
                >
                  <Text style={{ color: COLORS.white, fontWeight: '700', fontSize: 13 }}>
                    {searching ? '...' : 'Go'}
                  </Text>
                </Pressable>
              )}
            </View>
          )}
          <ScrollView contentContainerStyle={styles.list}>
            {filteredCities.map((city) => {
              const selected = city.id === selectedCityId;
              return (
                <Pressable
                  key={city.id}
                  style={[styles.cityItem, selected && styles.cityItemSelected]}
                  onPress={() => {
                    onSelect(city.id);
                    onClose();
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`Select ${city.name}`}
                >
                  <View style={styles.cityInfo}>
                    <Text style={[styles.cityName, selected && styles.cityNameSelected]}>
                      {city.name}
                    </Text>
                    <Text style={styles.cityMeta}>
                      {city.country} · {city.currency} · {city.distanceUnit ?? 'km'}
                      {city.demo ? ' · Simulated Demo' : ''}
                    </Text>
                  </View>
                  {selected ? (
                    <Ionicons name="checkmark-circle" size={22} color={COLORS.primary} />
                  ) : (
                    <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
                  )}
                </Pressable>
              );
            })}
            {onSearchGlobalCity &&
              worldSuggestions.map((w) => (
                <Pressable
                  key={`world-${w.name}-${w.country}`}
                  style={styles.cityItem}
                  onPress={() => {
                    void onSearchGlobalCity(w.name).then(() => onClose());
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Select ${w.name}, ${w.country}`}
                >
                  <View style={styles.cityInfo}>
                    <Text style={styles.cityName}>{w.name}</Text>
                    <Text style={styles.cityMeta}>{w.country} · Global Yandex Map</Text>
                  </View>
                  <Ionicons name="globe-outline" size={18} color={COLORS.primary} />
                </Pressable>
              ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  sheet: {
    width: '100%',
    maxWidth: 480,
    maxHeight: '78%',
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 18,
    gap: 10,
    ...SHADOW.card,
  },
  grabHandle: {
    width: 40,
    height: 4,
    borderRadius: 999,
    backgroundColor: COLORS.borderStrong,
    alignSelf: 'center',
    marginBottom: 4,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 18, fontWeight: '700', color: COLORS.text },
  closeBtn: {
    width: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceMuted,
  },
  subtitle: { fontSize: 13, color: COLORS.textSecondary },
  list: { gap: 8, paddingVertical: 6 },
  cityItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  cityItemSelected: {
    backgroundColor: COLORS.primaryLight,
    borderColor: COLORS.primary,
  },
  cityInfo: { flex: 1, paddingRight: 10, gap: 2 },
  cityName: { fontSize: 15, fontWeight: '700', color: COLORS.text },
  cityNameSelected: { color: COLORS.primaryDark },
  cityMeta: { fontSize: 13, color: COLORS.textSecondary },
});
