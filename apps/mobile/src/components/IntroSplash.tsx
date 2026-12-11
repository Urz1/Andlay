import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { BrandLogo } from './BrandLogo';

/** One-time entrance on every launch: the bus mark drives in, the name appears, then it fades away. */
export function IntroSplash({ onDone }: { onDone?: () => void }) {
  const [visible, setVisible] = useState(true);
  const road = useRef(new Animated.Value(0)).current; // bus slides in from the left
  const pop = useRef(new Animated.Value(0)).current; // logo settles
  const text = useRef(new Animated.Value(0)).current; // wordmark + tagline
  const out = useRef(new Animated.Value(1)).current; // whole overlay

  useEffect(() => {
    let cancelled = false;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (cancelled) return;
      const finish = Animated.timing(out, { toValue: 0, duration: 350, delay: reduce ? 700 : 550, useNativeDriver: true });
      const done = () => {
        if (cancelled) return;
        setVisible(false);
        onDone?.();
      };
      if (reduce) {
        road.setValue(1);
        pop.setValue(1);
        text.setValue(1);
        finish.start(done);
        return;
      }
      Animated.sequence([
        Animated.parallel([
          Animated.timing(road, { toValue: 1, duration: 700, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
          Animated.timing(pop, { toValue: 1, duration: 700, easing: Easing.out(Easing.back(1.6)), useNativeDriver: true }),
        ]),
        Animated.timing(text, { toValue: 1, duration: 450, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        finish,
      ]).start(done);
    });
    return () => {
      cancelled = true;
    };
  }, [out, pop, road, text, onDone]);

  if (!visible) return null;

  return (
    <Animated.View style={[styles.overlay, { opacity: out }]} pointerEvents="auto" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Animated.View
        style={{
          opacity: pop,
          transform: [
            { translateX: road.interpolate({ inputRange: [0, 1], outputRange: [-160, 0] }) },
            { scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) },
          ],
        }}
      >
        <BrandLogo size={112} />
      </Animated.View>
      <Animated.View
        style={{
          alignItems: 'center',
          opacity: text,
          transform: [{ translateY: text.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }],
        }}
      >
        <Text style={styles.name}>Andlay</Text>
        <Text style={styles.tag}>Say where you're going.</Text>
      </Animated.View>
      <View style={styles.road} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 1000,
    elevation: 1000,
    backgroundColor: '#FFC20E',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 20,
  },
  name: { fontSize: 44, fontWeight: '800', color: '#0B1F3A', letterSpacing: -1 },
  tag: { fontSize: 18, color: '#0B1F3A', marginTop: 4 },
  road: { position: 'absolute', bottom: 120, left: 48, right: 48, height: 6, borderRadius: 3, backgroundColor: '#0B1F3A', opacity: 0.12 },
});
