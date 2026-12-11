import type { PropsWithChildren } from 'react';
import { View } from 'react-native';

import { cn } from '@/lib/cn';

export function Card({ children, className }: PropsWithChildren<{ className?: string }>) {
  return <View className={cn('rounded-3xl border border-line bg-surface p-5', className)}>{children}</View>;
}
