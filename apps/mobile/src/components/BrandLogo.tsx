import React from 'react';
import { View } from 'react-native';

const YELLOW = '#FFC20E';
const NAVY = '#0B1F3A';

/** The Andlay mark (same as the website and admin): a front-view bus on a yellow square. */
export function BrandLogo({ size = 28 }: { size?: number }) {
  const k = size / 40;
  const box = (x: number, y: number, w: number, h: number, r: number, color: string) => (
    <View
      style={{
        position: 'absolute',
        left: x * k,
        top: y * k,
        width: w * k,
        height: h * k,
        borderRadius: r * k,
        backgroundColor: color,
      }}
    />
  );
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel="Andlay"
      style={{ width: size, height: size, borderRadius: 9 * k, backgroundColor: YELLOW, overflow: 'hidden' }}
    >
      {box(7, 8, 26, 22, 5, NAVY)}
      {box(10.5, 11.5, 19, 9, 2.5, YELLOW)}
      {box(11.3, 22.8, 4.4, 4.4, 2.2, YELLOW)}
      {box(24.3, 22.8, 4.4, 4.4, 2.2, YELLOW)}
      {box(10, 29, 5, 5, 1.5, NAVY)}
      {box(25, 29, 5, 5, 1.5, NAVY)}
    </View>
  );
}
