import { Text as NativeText, type TextProps } from 'react-native';

import { cn } from '@/lib/cn';

const variants = {
  display: 'font-body-bold text-3xl leading-tight text-text',
  title: 'font-body-semibold text-xl text-text',
  body: 'font-body text-base leading-6 text-text',
  muted: 'font-body text-sm leading-5 text-muted',
  label: 'font-body-semibold text-xs uppercase tracking-[2px] text-gold',
} as const;

export function Text({
  variant = 'body',
  className,
  ...rest
}: TextProps & { variant?: keyof typeof variants }) {
  return <NativeText {...rest} className={cn(variants[variant], className)} />;
}
