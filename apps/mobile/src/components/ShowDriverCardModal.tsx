import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { AccessibilityProfile } from '@inclusive-mobility/shared';
import { useScreenBrightnessBoost } from '../hooks/useScreenBrightnessBoost';
import { triggerHapticPattern } from '../services/SpeechService';

interface Props {
  visible: boolean;
  onClose: () => void;
  destinationName: string;
  routeCode?: string;
  profiles: AccessibilityProfile[];
}

/**
 * Full-screen high-contrast Driver Communication Card for Deaf/HoH and
 * wheelchair riders with automatic screen-brightness boost and large
 * boarding/alighting toggle.
 */
export function ShowDriverCardModal({
  visible,
  onClose,
  destinationName,
  routeCode,
  profiles,
}: Props) {
  const { boosted } = useScreenBrightnessBoost(visible);
  const [stopRequested, setStopRequested] = useState(true);
  const isStepFree = profiles.includes('step_free');

  const handleToggleRequest = () => {
    setStopRequested((prev) => !prev);
    void triggerHapticPattern('alight_now');
  };

  return (
    <Modal visible={visible} animationType="fade" transparent={false} onRequestClose={onClose}>
      <View style={styles.container}>
        <View style={styles.topRow}>
          <Text style={styles.kicker}>DRIVER COMMUNICATION CARD</Text>
          {boosted && (
            <View style={styles.boostBadge}>
              <Ionicons name="sunny" size={14} color="#000000" />
              <Text style={styles.boostText}>MAX BRIGHTNESS</Text>
            </View>
          )}
        </View>

        <View style={styles.destinationBanner} accessibilityRole="header">
          <Text style={styles.bannerLabel}>
            {routeCode ? `ROUTE ${routeCode} · DESTINATION` : 'DESTINATION STOP'}
          </Text>
          <Text style={styles.destinationText}>{destinationName}</Text>
        </View>

        <Pressable
          onPress={handleToggleRequest}
          style={[styles.stopToggleBtn, stopRequested ? styles.stopToggleActive : styles.stopToggleBoard]}
          accessibilityRole="switch"
          accessibilityState={{ checked: stopRequested }}
          accessibilityLabel={
            stopRequested
              ? 'PLEASE STOP AT NEXT STOP, active'
              : 'PLEASE STOP TO BOARD, tap to switch to next stop request'
          }
          accessibilityHint="Toggles between alighting at next stop and boarding request"
        >
          <Ionicons
            name={stopRequested ? 'hand-left' : 'bus'}
            size={32}
            color="#000000"
          />
          <Text style={styles.stopToggleTitle}>
            {stopRequested ? 'PLEASE STOP AT NEXT STOP' : 'PLEASE STOP TO BOARD'}
          </Text>
          <Text style={styles.stopToggleSub}>
            {stopRequested
              ? 'Tap to switch to Boarding Request'
              : 'Tap to switch to Alighting Request'}
          </Text>
        </Pressable>

        <View style={styles.infoCard}>
          <Text style={styles.infoText}>
            {[
              isStepFree && 'Wheelchair rider. I need the ramp. Please kneel the bus if you can.',
              profiles.includes('visual_haptic') && 'I am Deaf or hard of hearing. Please signal or point.',
              profiles.includes('voice_first') && 'I am blind or have low vision. Please call out the stop.',
              (profiles.includes('simplified') || profiles.includes('cognitive')) &&
                'Please be patient. I need a little extra time.',
            ]
              .filter(Boolean)
              .join(' ') || 'Please stop at the stop I have chosen.'}
          </Text>
        </View>

        <Pressable
          onPress={onClose}
          style={styles.closeBtn}
          accessibilityRole="button"
          accessibilityLabel="Close Driver Card"
          accessibilityHint="Closes the full-screen driver card and restores screen brightness"
        >
          <Text style={styles.closeBtnText}>Close Driver Card</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
    padding: 24,
    justifyContent: 'center',
    gap: 18,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  kicker: {
    color: '#38BDF8',
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 1,
  },
  boostBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FACC15',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  boostText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  destinationBanner: {
    backgroundColor: '#FACC15',
    borderRadius: 16,
    padding: 20,
    borderWidth: 3,
    borderColor: '#FFFFFF',
  },
  bannerLabel: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  destinationText: {
    color: '#000000',
    fontSize: 30,
    fontWeight: '900',
    lineHeight: 36,
    marginTop: 6,
  },
  stopToggleBtn: {
    borderRadius: 18,
    paddingVertical: 22,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 88,
    gap: 6,
    borderWidth: 3,
    borderColor: '#FFFFFF',
  },
  stopToggleActive: {
    backgroundColor: '#22C55E',
  },
  stopToggleBoard: {
    backgroundColor: '#38BDF8',
  },
  stopToggleTitle: {
    color: '#000000',
    fontSize: 22,
    fontWeight: '900',
    textAlign: 'center',
  },
  stopToggleSub: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
    textAlign: 'center',
  },
  infoCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 16,
  },
  infoText: {
    color: '#0F172A',
    fontSize: 17,
    fontWeight: '700',
    lineHeight: 24,
  },
  closeBtn: {
    backgroundColor: '#0F766E',
    paddingVertical: 18,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 56,
  },
  closeBtnText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
});
