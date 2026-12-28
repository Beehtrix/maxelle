import { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { useServices } from '../services/context';
import { Button } from './controls';
import { Icon } from './icon';
import { privacyPage } from './permission-list';
import { PlaceAsk } from './place-ask';
import { Sheet, useSheet } from './sheet';
import { T } from './text';
import { colors, target } from './theme';
import { useRun } from './use-run';

const Points = ({ list }: { list: readonly string[] }) => (
  <View style={{ gap: 6 }}>
    {list.map((point) => (
      <View key={point} accessible style={styles.point}>
        <T kind="note">•</T>
        <T kind="note" style={{ flex: 1 }}>
          {point}
        </T>
      </View>
    ))}
  </View>
);

/** Consent to noticing visits. The system is asked from a screen of its own afterwards. */
export function VisitsConsent({ onClose }: { onClose(): void }) {
  const { visits } = useServices();
  const { ref, close } = useSheet(onClose);
  const { error, run } = useRun();
  const [adult, setAdult] = useState(false);
  const [asking, setAsking] = useState(false);
  const turnOn = () =>
    void run(async () => {
      await visits.turnOn();
      await visits.tick();
      if (visits.snapshot().access === 'always') close();
      else setAsking(true);
    });
  // The screen before the question of iOS stands alone, with one button.
  if (asking)
    return (
      <PlaceAsk
        about="visits"
        onContinue={() => {
          void visits.allow().catch(() => {});
          onClose();
        }}
      />
    );
  return (
    <Sheet ref={ref} onClose={onClose}>
      <T kind="heading" accessibilityRole="header">
        Notice the places you visit
      </T>
      <T kind="note">
        Your phone notes when you arrive somewhere and when you leave, also when the app is closed.
      </T>
      <Points
        list={[
          'It is used to show you a log and suggest routines.',
          'Visits are deleted after 56 days.',
          'They stay on this phone unless you choose to send them to your computer.',
          'Places can reveal things like health or religion. You can leave any place out.',
          'You can turn this off at any time. That deletes all visits.',
        ]}
      />
      <T kind="small">MoxxyLabs sp. z o.o. is responsible for this feature.</T>
      <Button
        label="Privacy policy"
        kind="ghost"
        onPress={() => void Linking.openURL(privacyPage)}
      />
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel="I am 16 or older."
        accessibilityState={{ checked: adult }}
        onPress={() => setAdult(!adult)}
        style={styles.check}
      >
        <View style={styles.box}>{adult ? <Icon name="check" size={16} /> : null}</View>
        <T kind="item">I am 16 or older.</T>
      </Pressable>
      {error ? <T kind="note">{error}</T> : null}
      <Button label="Turn on Places I visit" disabled={!adult} onPress={turnOn} />
      <Button label="Not now" kind="secondary" onPress={close} />
    </Sheet>
  );
}

/** Consent to sending the log to one computer. */
export function SendConsent({
  computer,
  onClose,
}: {
  computer: { id: string; name: string };
  onClose(): void;
}) {
  const { visits } = useServices();
  const { ref, close } = useSheet(onClose);
  return (
    <Sheet ref={ref} onClose={onClose}>
      <T kind="heading" accessibilityRole="header">
        {`Send visits to ${computer.name}?`}
      </T>
      <T kind="note">
        Once a day, this phone sends the names of places you named and the times you were there,
        rounded to 5 minutes.
      </T>
      <Points
        list={[
          'No addresses or coordinates are added, and places without a name are never sent.',
          'They are encrypted. We cannot read them, and Maxelle in the cloud cannot either.',
          `Anyone who uses ${computer.name} with your account there may see them.`,
          'They are deleted after 56 days.',
          `Turning this off deletes them from our service now, and from ${computer.name} the next time it connects.`,
        ]}
      />
      <Button
        label="Send visits"
        onPress={() => {
          void visits.setSending(computer.id, true).catch(() => {});
          close();
        }}
      />
      <Button label="Keep them on this phone" kind="secondary" onPress={close} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  point: { flexDirection: 'row', gap: 8 },
  check: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: target },
  box: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: colors.edge,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
