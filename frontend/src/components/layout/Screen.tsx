import type { PropsWithChildren, ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { cn } from '@/lib/cn';

interface Props {
  header?: ReactNode;
  footer?: ReactNode;
  scroll?: boolean;
  className?: string;
}

/** Page frame: safe areas, a centred column that caps its width on tablets and desktop. */
export function Screen({ header, footer, scroll = true, className, children }: PropsWithChildren<Props>) {
  const body = (
    <View className={cn('w-full max-w-[560px] gap-6 self-center px-[5%] pb-10', className)}>{children}</View>
  );
  return (
    <SafeAreaView className="flex-1 bg-ink" edges={['top', 'left', 'right']}>
      {header}
      {scroll ? (
        <ScrollView contentContainerClassName="pt-2" keyboardShouldPersistTaps="handled">
          {body}
        </ScrollView>
      ) : (
        <View className="flex-1">{body}</View>
      )}
      {footer ? <View className="w-full max-w-[560px] self-center px-[5%] pb-6">{footer}</View> : null}
    </SafeAreaView>
  );
}
