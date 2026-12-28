import { useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { AccessibilityInfo, View, type Text } from 'react-native';
import { T } from './text';
import { colors } from './theme';

/** A screen reader starts each step at its title. */
function Title({ children, oneLine }: { children: string; oneLine?: boolean }) {
  const title = useRef<ComponentRef<typeof Text>>(null);
  useEffect(() => {
    if (title.current) AccessibilityInfo.sendAccessibilityEvent?.(title.current, 'focus');
  }, [children]);
  return (
    <T
      kind="title"
      ref={title}
      style={{ textAlign: 'center' }}
      {...(oneLine
        ? {
            numberOfLines: 1,
            adjustsFontSizeToFit: true,
            minimumFontScale: 0.5,
            maxFontSizeMultiplier: 1.25,
          }
        : {})}
    >
      {children}
    </T>
  );
}

/** One question: its drawing, title and fields centred together, the answers at the bottom. */
export function Step({
  art,
  title,
  oneLine,
  top = false,
  lead,
  children,
  actions,
}: {
  art?: ReactNode;
  title: string;
  oneLine?: boolean;
  /** Fields stay in one place while what is under them changes, and clear of the keyboard. */
  top?: boolean;
  lead?: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <>
      <View
        style={[
          { flexGrow: 1, justifyContent: 'center', gap: 14 },
          top && { justifyContent: 'flex-start', paddingTop: 48 },
        ]}
      >
        {art}
        <Title {...(oneLine ? { oneLine } : {})}>{title}</Title>
        {lead ? <T style={{ textAlign: 'center', color: colors.inkSoft }}>{lead}</T> : null}
        {children}
      </View>
      {actions ? <View style={{ gap: 8 }}>{actions}</View> : null}
    </>
  );
}
