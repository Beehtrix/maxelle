import { CameraView } from 'expo-camera';
import { useRef, useState } from 'react';
import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { pairCode } from '../../../../packages/sync/pair';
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
}

/** The camera over the whole screen, until it sees a sync code. */
export function Scanner({
  onCode,
  onClose,
  onError,
  read = pairCode,
  title = 'Scan the code',
  where = 'On your computer, open Settings, Account and sync, and choose Show code.',
  typing,
  blocked = '',
}: {
  /** Picks the code this scan is for and ignores any other. */
  read?: (data: string) => string | undefined;
  title?: string;
  where?: string;
  onCode: (code: string) => void;
  onClose: () => void;
  /** Called when the camera does not start and nothing can be typed here. */
  onError?: () => void;
  typing?: Typing;
  /** Why there is no camera. Only typing is left then. */
  blocked?: string;
}) {
  const insets = useSafeAreaInsets();
  // The camera reports the same code many times a second.
  const done = useRef(false);
  const [problem, setProblem] = useState(blocked);
  const [typed, setTyped] = useState(!!blocked);
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      {typing && typed ? (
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
              if (!typing) return onError?.();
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
            <Button
              label="Type it instead"
              kind="secondary"
              onPress={typing ? () => setTyped(true) : onClose}
            />
            {typing ? <Button label="Cancel" kind="ghost" onPress={onClose} /> : null}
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
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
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
