import React from 'react';
import { View } from 'react-native';

const YELLOW = '#FFC20E';
const NAVY = '#0B1F3A';

/** The Andlay mark (same as the website and admin): a rider figure on a yellow square. */
export function BrandLogo({ size = 28 }: { size?: number }) {
  const k = size / 40;
  const bar = (x1: number, y1: number, x2: number, y2: number) => {
    const len = Math.hypot(x2 - x1, y2 - y1) * k;
    const cx = ((x1 + x2) / 2) * k;
    const cy = ((y1 + y2) / 2) * k;
    const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
    return {
      position: 'absolute' as const,
      width: len + 3 * k,
      height: 3 * k,
      borderRadius: 1.5 * k,
      backgroundColor: NAVY,
      left: cx - (len + 3 * k) / 2,
      top: cy - 1.5 * k,
      transform: [{ rotate: `${angle}deg` }],
    };
  };
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel="Andlay"
      style={{ width: size, height: size, borderRadius: 9 * k, backgroundColor: YELLOW, overflow: 'hidden' }}
    >
      <View
        style={{
          position: 'absolute',
          width: 7 * k,
          height: 7 * k,
          borderRadius: 3.5 * k,
          backgroundColor: NAVY,
          left: 16.5 * k,
          top: 5.5 * k,
        }}
      />
      <View style={bar(20, 14, 20, 23)} />
      <View style={bar(20, 23, 15, 32)} />
      <View style={bar(20, 23, 26, 32)} />
      <View style={bar(12, 18, 28, 18)} />
    </View>
  );
}
