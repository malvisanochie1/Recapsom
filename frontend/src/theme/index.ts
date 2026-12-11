import { Easing } from 'react-native-reanimated';

import tokens from './tokens';

export const palette = tokens.palette as Record<string, string>;

export const motion = {
  easeOut: Easing.bezier(0.22, 1, 0.36, 1),
  easeInOut: Easing.bezier(0.65, 0, 0.35, 1),
  appear: 700,
  stagger: 90,
  pressIn: 200,
  release: 440,
} as const;

export const fonts = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const;
