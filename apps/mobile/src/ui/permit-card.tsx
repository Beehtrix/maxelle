import { permitNames, type Message } from '@maxelle/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { useServices } from '../services/context';
import { Button, Card, Notice } from './controls';
import { Icon } from './icon';
import { refusedText } from './permission-list';
import { T } from './text';
import { useAccess } from './use-access';
import { useRun } from './use-run';

/** Turns on one permission of this phone, where it was needed. */
export function PermitBox({
  kind,
  onGiven,
  onDecline,
}: {
  kind: string;
  onGiven: () => Promise<void> | void;
  onDecline?: () => Promise<void> | void;
}) {
  const { permissions } = useServices();
  const permission = permissions.find(({ id }) => id === kind);
  const read = useCallback(async () => (await permission?.read()) ?? 'off', [permission]);
  const [access, refresh] = useAccess(read);
  const [refused, setRefused] = useState(false);
  /** The person went to the settings from here, so coming back with a yes goes on by itself. */
  const away = useRef(false);
  const { error, run: attempt } = useRun();
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    await attempt(action);
    setBusy(false);
  };

  useEffect(() => {
    if (access !== 'on' || !away.current) return;
    away.current = false;
    void run(async () => onGiven());
  }, [access]);

  if (!permission || !access) return null;
  const { icon, title, use } = permission;
  const closed = access === 'off' || (access === 'ask' && refused);
  const allow = () =>
    run(async () => {
      const given = access === 'on' || (await permission.ask());
      if (given || (await refresh()) === 'on') return onGiven();
      setRefused(true);
    });
  const settings = () => {
    away.current = true;
    void Linking.openSettings();
  };
  return (
    <Card>
      <View style={styles.head}>
        <Icon name={icon} size={19} />
        <T kind="item" accessibilityRole="header" style={{ flex: 1 }}>
          {access === 'on' ? `${title} is on` : `Turn on ${title.toLowerCase()}?`}
        </T>
      </View>
      {access === 'on' ? null : <T kind="small">{use}</T>}
      {closed ? (
        <T kind="small" accessibilityLiveRegion="polite" style={{ marginTop: 6 }}>
          {refusedText}
        </T>
      ) : null}
      <Notice text={error} />
      <View style={styles.foot}>
        {onDecline ? (
          <Button
            label="Not now"
            kind="ghost"
            disabled={busy}
            onPress={() => void run(async () => onDecline())}
          />
        ) : null}
        <Button
          label={access === 'on' ? 'Continue' : closed ? 'Open settings' : 'Turn on'}
          disabled={busy}
          onPress={closed ? settings : () => void allow()}
        />
      </View>
    </Card>
  );
}

/** Under a reply that needed something this phone or the computer does not allow yet. */
export function PermitCard({ roomId, message }: { roomId: string; message: Message }) {
  const { answerPermit } = useServices();
  const { state, kind, device } = message.permit!;
  const name = permitNames[kind];
  if (state === 'on') return null;
  if (state === 'declined') return <T kind="note">{name} stays off.</T>;
  if (device === 'computer')
    return <T kind="note">“{name}” is off. Turn it on in this chat on your computer.</T>;
  return (
    <PermitBox
      kind={kind}
      onGiven={() => answerPermit(roomId, message.id, true)}
      onDecline={() => answerPermit(roomId, message.id, false)}
    />
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 },
  foot: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 14,
  },
});
