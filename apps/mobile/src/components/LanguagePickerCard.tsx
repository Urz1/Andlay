import React, { useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SUPPORTED_LANGUAGES } from '@inclusive-mobility/shared';
import { useAccessibility } from '../context/AccessibilityContext';

const NAVY = '#0B1F3A';
const YELLOW = '#FFC20E';

/** One language for the whole app: screens, spoken alerts and voice input follow it.
 *  A single button shows the current language; the full list opens as its own searchable sheet. */
export function LanguagePickerCard({
  compact = false,
  open: openProp,
  onOpenChange,
  hideTrigger = false,
}: {
  compact?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}) {
  const { language, setLanguage } = useAccessibility();
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (v: boolean) => {
    setOpenState(v);
    onOpenChange?.(v);
  };
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  const list = SUPPORTED_LANGUAGES.filter(
    (l) => !query || l.name.toLowerCase().includes(query) || l.nativeName.toLowerCase().includes(query) || l.code === query,
  );
  const current = SUPPORTED_LANGUAGES.find((l) => l.code === language);
  return (
    <>
      {!hideTrigger && (
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`Language: ${current?.name ?? language}. Change language`}
        style={[styles.trigger, compact && styles.triggerCompact]}
      >
        <Text style={styles.triggerLabel}>Language</Text>
        <Text style={styles.triggerValue} numberOfLines={1}>
          {current ? `${current.nativeName} · ${current.name}` : language}
        </Text>
      </Pressable>
      )}
      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={styles.sheet}>
          <View style={styles.head}>
            <Text style={styles.title}>Choose language</Text>
            <Pressable onPress={() => setOpen(false)} accessibilityRole="button" accessibilityLabel="Close" style={styles.close}>
              <Text style={styles.closeText}>Done</Text>
            </Pressable>
          </View>
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="Search languages"
            placeholderTextColor="#5A6B82"
            style={styles.input}
            accessibilityLabel="Search languages"
          />
          <FlatList
            data={list}
            keyExtractor={(l) => l.code}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => {
              const on = item.code === language;
              return (
                <Pressable
                  onPress={() => {
                    setLanguage(item.code as typeof language);
                    setOpen(false);
                    setQ('');
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  style={[styles.row, on && styles.rowOn]}
                >
                  <Text style={styles.rowNative}>{item.nativeName}</Text>
                  <Text style={styles.rowName}>{item.name}</Text>
                </Pressable>
              );
            }}
          />
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: { minHeight: 56, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 16, backgroundColor: '#FFFFFF', gap: 2 },
  triggerCompact: { borderRadius: 24 },
  triggerLabel: { fontSize: 14, fontWeight: '700', color: '#3A4A62' },
  triggerValue: { fontSize: 17, fontWeight: '800', color: NAVY },
  sheet: { flex: 1, backgroundColor: '#FFFFFF', paddingTop: 48, paddingHorizontal: 16, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 24, fontWeight: '900', color: NAVY },
  close: { minHeight: 48, minWidth: 64, alignItems: 'center', justifyContent: 'center', borderRadius: 24, backgroundColor: YELLOW, paddingHorizontal: 16 },
  closeText: { fontSize: 16, fontWeight: '800', color: NAVY },
  input: { minHeight: 52, borderRadius: 14, paddingHorizontal: 14, fontSize: 17, backgroundColor: '#F1F4F8', color: NAVY },
  row: { minHeight: 56, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 14, gap: 1 },
  rowOn: { backgroundColor: YELLOW },
  rowNative: { fontSize: 18, fontWeight: '800', color: NAVY },
  rowName: { fontSize: 14, color: '#3A4A62' },
});
