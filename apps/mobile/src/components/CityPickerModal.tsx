import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { CityConfig } from '@inclusive-mobility/shared';
import { COLORS, RADIUS, SHADOW } from '../theme/tokens';

interface CityPickerModalProps {
  visible: boolean;
  cities: CityConfig[];
  selectedCityId: string;
  onSelect: (cityId: string) => void;
  onClose: () => void;
}

export function CityPickerModal({
  visible,
  cities,
  selectedCityId,
  onSelect,
  onClose,
}: CityPickerModalProps) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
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
            Each city pack caches independently for offline routing and accessibility alerts.
          </Text>
          <ScrollView contentContainerStyle={styles.list}>
            {cities.map((city) => {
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
                      {city.country} · {city.currency}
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
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
    padding: 18,
    gap: 10,
    ...SHADOW.card,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 18, fontWeight: '700', color: COLORS.text },
  closeBtn: {
    padding: 6,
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
  cityMeta: { fontSize: 12, color: COLORS.textSecondary },
});
