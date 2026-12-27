import { approvalKey, type Device } from '@maxelle/core';
import { useCameraPermissions } from 'expo-camera';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useCloud, usePhone, useServices } from '../services/context';
import { Button, Notice, Row } from './controls';
import { Scanner } from './scanner';
import { Sheet, useSheet } from './sheet';
import { T } from './text';
import { useRun } from './use-run';

/** Which computers let this phone answer what waits there. */
export function ApprovalPanel() {
  const { addApproval, removeApproval } = useServices();
  const { approvers } = usePhone();
  const { state } = useCloud();
  const { error, run } = useRun();
  const [removing, setRemoving] = useState<Device>();
  const sheet = useSheet(() => setRemoving(undefined));
  const [scan, setScan] = useState<{ blocked: string }>();
  const [, allowCamera] = useCameraPermissions();
  return (
    <>
      {approvers.map((computer) => (
        <View key={computer.id} style={styles.computer}>
          <T kind="item" numberOfLines={1} style={{ flex: 1 }}>
            {computer.name}
          </T>
          <Button
            label="Remove"
            name={`Remove ${computer.name}`}
            kind="ghost"
            onPress={() => setRemoving(computer)}
          />
        </View>
      ))}
      {state === 'on' ? (
        <>
          {approvers.length ? null : <T kind="note">No computers yet.</T>}
          <Button
            label="Scan to approve"
            kind="secondary"
            onPress={() =>
              void run(async () => {
                const { granted } = await allowCamera();
                setScan({ blocked: granted ? '' : 'Maxelle may not use the camera.' });
              })
            }
          />
        </>
      ) : (
        <Row
          title="Sync comes first"
          hint={
            state === 'code'
              ? 'Enter the sync code of your computer above. Then this phone can answer what waits there.'
              : 'Sign in above, with the same account as on your computer. Then this phone can answer what waits there.'
          }
        />
      )}
      <Notice text={error} />
      {scan ? (
        <Scanner
          title="Scan to approve"
          where="On your computer, open Settings, Account and sync, and choose Add a phone."
          blocked={scan.blocked}
          typing={{ label: 'Code from your computer', enter: addApproval }}
          read={(data) => (approvalKey(data) ? data : undefined)}
          onClose={() => setScan(undefined)}
          onCode={(scanned) => {
            setScan(undefined);
            void run(() => addApproval(scanned));
          }}
        />
      ) : null}
      {removing ? (
        <Sheet ref={sheet.ref} onClose={() => setRemoving(undefined)}>
          <T kind="heading" accessibilityRole="header" numberOfLines={1}>
            Remove this computer?
          </T>
          <T kind="note">This phone can no longer approve for {removing.name}.</T>
          <Button
            label="Remove computer"
            onPress={() => {
              sheet.close();
              void run(() => removeApproval(removing.id));
            }}
          />
          <Button label="Keep it" kind="ghost" onPress={sheet.close} />
        </Sheet>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  computer: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
});
