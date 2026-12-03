import React, { useState } from 'react';
import { Pressable, SafeAreaView, StyleSheet, Text, View } from 'react-native';
import {
  AccessibilityProvider,
  useAccessibility,
} from './src/context/AccessibilityContext';
import { OnboardTrackerScreen } from './src/screens/OnboardTrackerScreen';
import { RoutesScreen } from './src/screens/RoutesScreen';
import { SafetyAndProfileScreen } from './src/screens/SafetyAndProfileScreen';
import { VoiceAssistantScreen } from './src/screens/VoiceAssistantScreen';

type TabKey = 'voice' | 'routes' | 'onboard' | 'safety';

function MainShell() {
  const [activeTab, setActiveTab] = useState<TabKey>('voice');
  const { t, cityPack } = useAccessibility();

  const tabs: { key: TabKey; label: string; hint: string }[] = [
    { key: 'voice', label: t.tabs.voice, hint: 'Conversational transit assistant' },
    { key: 'routes', label: t.tabs.routes, hint: 'Bus routes and stop accessibility' },
    { key: 'onboard', label: t.tabs.onboard, hint: 'Next-stop audio and haptic alerts' },
    { key: 'safety', label: t.tabs.safety, hint: 'Profiles, 50+ languages, and SOS' },
  ];

  return (
    <SafeAreaView style={styles.root}>
      {cityPack.city.demo && (
        <View
          style={styles.demoBanner}
          accessible
          accessibilityRole="alert"
          accessibilityLabel="Demo data active: routes, stops, and ETAs are simulated sample data."
        >
          <Text style={styles.demoBannerText}>
            Demo data — simulated routes, stops &amp; ETAs (no live agency feed)
          </Text>
        </View>
      )}
      <View style={styles.content}>
        {activeTab === 'voice' && <VoiceAssistantScreen />}
        {activeTab === 'routes' && (
          <RoutesScreen onNavigateToOnboard={() => setActiveTab('onboard')} />
        )}
        {activeTab === 'onboard' && <OnboardTrackerScreen />}
        {activeTab === 'safety' && <SafetyAndProfileScreen />}
      </View>

      <View style={styles.tabBar} accessibilityRole="tablist">
        {tabs.map((tab) => {
          const selected = activeTab === tab.key;
          return (
            <Pressable
              key={tab.key}
              style={[styles.tabButton, selected && styles.tabSelected]}
              onPress={() => setActiveTab(tab.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={tab.label}
              accessibilityHint={tab.hint}
            >
              <Text style={selected ? styles.tabSelectedText : styles.tabText}>
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <AccessibilityProvider>
      <MainShell />
    </AccessibilityProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F1F5F9' },
  demoBanner: {
    backgroundColor: '#FEF3C7',
    borderBottomWidth: 1,
    borderBottomColor: '#F59E0B',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  demoBannerText: {
    color: '#92400E',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  content: { flex: 1 },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#CBD5E1',
  },
  tabButton: {
    flex: 1,
    paddingVertical: 14,
    alignItems: 'center',
  },
  tabSelected: {
    backgroundColor: '#0F766E',
  },
  tabText: { color: '#0F172A', fontWeight: '600', fontSize: 14 },
  tabSelectedText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
});
