import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef, useState } from 'react';
import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Field, Notice } from './controls';
import { KeyboardRoom } from './keyboard-room';
import { T } from './text';
import { colors } from './theme';
import { useRun } from './use-run';

/** A code can also be typed here, in place of scanning it. */
export interface Typing {
  label: string;
  /** Rejects with the reason a code is wrong. */
  enter: (code: string) => Promise<unknown>;
  /** For a long code of letters, which nobody types without seeing it. */
  shown?: boolean;
}

/** Opens the camera for one kind of code. Without a camera the code is typed. */
export function ScanButton({
  label,
  kind,
  where,
  typing,
  read,
  run,
}: {
  label: string;
  kind: 'primary' | 'secondary';
  where: string;
  typing: Typing;
  read: (data: string) => string | undefined;
  run: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const [scan, setScan] = useState<{ blocked: string }>();
  const [, allowCamera] = useCameraPermissions();
  return (
    <>
      <Button
        label={label}
        kind={kind}
        onPress={() =>
          void run(async () => {
            const { granted } = await allowCamera();
            setScan({ blocked: granted ? '' : 'Maxelle may not use the camera.' });
          })
        }
      />
      {scan ? (
        <Scanner
          title={label}
          where={where}
          blocked={scan.blocked}
          typing={typing}
          read={read}
          onClose={() => setScan(undefined)}
          onCode={(scanned) => {
            setScan(undefined);
            void run(() => typing.enter(scanned));
          }}
        />
      ) : null}
    </>
  );
}

/** The camera over the whole screen, until it sees the code it waits for. */
function Scanner({
  onCode,
  onClose,
  read,
  title,
  where,
  typing,
  blocked,
}: {
  /** Picks the code this scan is for and ignores any other. */
  read: (data: string) => string | undefined;
  title: string;
  where: string;
  onCode: (code: string) => void;
  onClose: () => void;
  typing: Typing;
  /** Why there is no camera. Only typing is left then. */
  blocked: string;
}) {
  const insets = useSafeAreaInsets();
  // The camera reports the same code many times a second.
  const done = useRef(false);
  const [problem, setProblem] = useState(blocked);
  const [typed, setTyped] = useState(!!blocked);
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      {typed ? (
        <KeyboardRoom style={styles.typed}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[
              styles.form,
              { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 },
            ]}
          >
            <T kind="heading" accessibilityRole="header" numberOfLines={1}>
              {title}
            </T>
            {problem ? <T kind="note">{problem}</T> : null}
            <Code
              typing={typing}
              onDone={onClose}
              onCamera={problem ? undefined : () => setTyped(false)}
            />
          </ScrollView>
        </KeyboardRoom>
      ) : (
        <View style={styles.screen}>
          <CameraView
            testID="camera"
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onMountError={() => {
              setProblem('The camera did not start.');
              setTyped(true);
            }}
            onBarcodeScanned={({ data }) => {
              const code = read(data);
              if (!code || done.current) return;
              done.current = true;
              onCode(code);
            }}
          />
          <View style={[styles.bar, { paddingTop: insets.top + 16 }]}>
            <T kind="heading" accessibilityRole="header">
              {title}
            </T>
            <T kind="note" style={{ color: colors.ink }}>
              {where}
            </T>
          </View>
          <View pointerEvents="none" style={styles.frame} />
          <View style={[styles.bar, { paddingBottom: insets.bottom + 16 }]}>
            <Button label="Type it instead" kind="secondary" onPress={() => setTyped(true)} />
            <Button label="Cancel" kind="ghost" onPress={onClose} />
          </View>
        </View>
      )}
    </Modal>
  );
}

function Code({
  typing,
  onDone,
  onCamera,
}: {
  typing: Typing;
  onDone: () => void;
  onCamera: (() => void) | undefined;
}) {
  const [code, setCode] = useState('');
  const { error, run } = useRun();
  const use = () => {
    if (!code.trim()) return;
    void run(async () => {
      await typing.enter(code);
      onDone();
    });
  };
  return (
    <>
      <Field
        label={typing.label}
        value={code}
        onChangeText={setCode}
        onSubmitEditing={use}
        autoCapitalize={typing.shown ? 'characters' : 'none'}
        autoCorrect={false}
        autoComplete="off"
        secureTextEntry={!typing.shown}
        returnKeyType="done"
      />
      <Notice text={error} />
      <Button label="Use this code" disabled={!code.trim()} onPress={use} />
      {onCamera ? <Button label="Use the camera" kind="secondary" onPress={onCamera} /> : null}
      <Button label="Cancel" kind="ghost" onPress={onDone} />
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: 'space-between', backgroundColor: colors.background },
  typed: { flex: 1, backgroundColor: colors.background },
  form: { padding: 20, gap: 12 },
  bar: { padding: 20, gap: 6, backgroundColor: 'rgba(17, 17, 17, 0.82)' },
  frame: {
    width: 240,
    height: 240,
    alignSelf: 'center',
    borderRadius: 28,
    borderWidth: 2,
    borderColor: colors.solid,
  },
});
