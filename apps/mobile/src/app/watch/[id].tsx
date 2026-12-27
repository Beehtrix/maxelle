import type { LiveScope } from '@maxelle/core';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  AppState,
  Image,
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
} from 'react-native';
import { createTouch, whole } from '../../logic/touch-surface';
import { createWatchView } from '../../logic/watch';
import { useComputers, useServices } from '../../services/context';
import { Button, Notice } from '../../ui/controls';
import { Icon } from '../../ui/icon';
import { RemoteHands } from '../../ui/remote-hands';
import { Screen } from '../../ui/screen';
import { ScreenVideo } from '../../ui/screen-video';
import { T } from '../../ui/text';
import { colors, target } from '../../ui/theme';

/** Pixels asked for. Enough to read a line after zooming in. */
const width = 1280;
const scopes: [scope: LiveScope, label: string][] = [
  ['screen', 'Whole screen'],
  ['window', 'Browser'],
];

/** The screen of one of the person's computers, as it is now, to look at and to use. */
export default function Watch() {
  const { id, see } = useLocalSearchParams<{ id: string; see?: string }>();
  const { watch } = useServices();
  const computer = useComputers().list.find((entry) => entry.id === id);
  const [view] = useState(() => createWatchView(watch));
  const state = useSyncExternalStore(view.subscribe, () => view.state);
  const [scope, setScope] = useState<LiveScope>(see === 'browser' ? 'window' : 'screen');
  const [zoom, setZoom] = useState(whole);
  const [taps, setTaps] = useState(0);
  const { phase, picture, video, note, mine, may, ask, told } = state;
  const shown = video ?? picture;
  const frame = useRef({ width: 1, height: 1, full: width });
  if (shown) frame.current.full = shown.width;
  const [touch] = useState(() =>
    createTouch({
      hands: view,
      size: () => frame.current,
      mine: () => view.state.mine,
      zoomed: setZoom,
    }),
  );

  const open = (next: LiveScope) => {
    setScope(next);
    touch.reset();
    void view.open(id, next, width);
  };
  useEffect(() => {
    open(scope);
    // Also when the phone locks or the app goes behind another one.
    const left = AppState.addEventListener('change', (next) => {
      if (next === 'background') view.close();
    });
    return () => {
      left.remove();
      view.close();
    };
  }, [view]);

  const laid = {
    transformOrigin: 'top left',
    transform: [{ translateX: zoom.x }, { translateY: zoom.y }, { scale: zoom.scale }],
  };
  const fingers = ({ nativeEvent }: GestureResponderEvent) =>
    nativeEvent.touches.map(({ locationX, locationY }) => ({ x: locationX, y: locationY }));

  return (
    <Screen back title={computer?.name ?? 'Your computer'}>
      <View style={styles.pair} accessibilityRole="radiogroup" accessibilityLabel="What to see">
        {scopes.map(([value, label]) => (
          <Pressable
            key={value}
            accessibilityRole="radio"
            accessibilityState={{ checked: scope === value }}
            aria-checked={scope === value}
            onPress={() => open(value)}
            style={[styles.choice, scope === value && styles.chosen]}
          >
            <T kind="label" style={{ color: scope === value ? colors.inverse : colors.ink }}>
              {label}
            </T>
          </Pressable>
        ))}
      </View>
      <View
        onLayout={({ nativeEvent }) => {
          const { width, height } = nativeEvent.layout;
          Object.assign(frame.current, { width, height });
        }}
        onTouchStart={() => view.touched()}
        style={[styles.screen, { aspectRatio: shown ? shown.width / shown.height : 16 / 10 }]}
      >
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[StyleSheet.absoluteFill, laid, !video && styles.hidden]}
        >
          <ScreenVideo view={view} />
        </View>
        {picture ? (
          <Image
            source={{ uri: picture.uri }}
            style={[StyleSheet.absoluteFill, laid]}
            fadeDuration={0}
          />
        ) : null}
        {shown ? (
          <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={
              scope === 'screen' ? 'Screen of your computer' : 'Browser of your computer'
            }
            accessibilityHint={mine ? 'Touch to click there' : undefined}
            onStartShouldSetResponder={() => true}
            onResponderTerminationRequest={() => false}
            onResponderStart={(event) => touch.down(fingers(event))}
            onResponderMove={(event) => touch.move(fingers(event))}
            onResponderRelease={() => {
              touch.up();
              // What is typed next goes to another place.
              setTaps((count) => count + 1);
            }}
            onResponderTerminate={touch.lost}
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <View style={styles.empty}>
            <Icon name="computer" size={28} />
            {phase === 'closed' ? null : (
              <T kind="note" accessibilityLiveRegion="polite">
                {note ? '' : phase === 'opening' ? 'Connecting' : 'Waiting for the picture'}
              </T>
            )}
          </View>
        )}
      </View>
      <Notice text={note} />
      {phase === 'closed' ? (
        <Button label={note ? 'Try again' : 'Watch'} onPress={() => open(scope)} />
      ) : (
        <>
          <Notice text={told} />
          <RemoteHands ask={ask} mine={mine} hands={view} spot={taps} />
          {may ? (
            <Button
              label={mine ? 'Give back' : 'Take over'}
              onPress={() => (mine ? view.give() : view.take())}
            />
          ) : null}
          <T kind="small">
            {mine
              ? 'Tap to click, drag to scroll, use two fingers to zoom. Hold for a right click, or hold and drag to move something. Using the mouse there takes control back.'
              : may
                ? 'Your computer shows that you are watching.'
                : 'To use it from here, turn on Control of this computer there, next to this phone.'}
          </T>
          <Button label="Stop watching" kind="secondary" onPress={() => view.close()} />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', gap: 8 },
  choice: {
    flex: 1,
    minHeight: target,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.edge,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chosen: { backgroundColor: colors.solid },
  screen: { borderRadius: 14, overflow: 'hidden', backgroundColor: colors.soft },
  hidden: { opacity: 0 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
});
