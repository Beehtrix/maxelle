import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { Hands } from '../logic/live';
import { createTyping } from '../logic/typing';
import { Button, Card, Field } from './controls';
import { T } from './text';

/** Typing, keys and scrolling on a computer this phone took over, and the steps that need a yes. */
export function RemoteHands({
  ask,
  mine,
  hands,
  spot = 0,
}: {
  ask?: { text: string } | undefined;
  mine: boolean;
  hands: Hands & { answer(yes: boolean): void };
  /** Changes when something else on the computer was touched, so typing starts anew there. */
  spot?: number;
}) {
  const [text, setText] = useState('');
  const [typing] = useState(() => createTyping(hands));
  const asking = !!ask;
  useEffect(() => {
    typing.forget();
    setText('');
  }, [typing, spot, mine]);
  useEffect(() => typing.hold(asking), [typing, asking]);
  const enter = () => {
    typing.enter();
    setText('');
  };
  const row = { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } as const;
  return (
    <>
      {ask ? (
        <Card>
          <T accessibilityRole="alert">{ask.text}</T>
          <View style={row}>
            <Button label="Go on" onPress={() => hands.answer(true)} />
            <Button
              label="Cancel"
              kind="secondary"
              onPress={() => {
                typing.forget();
                setText('');
                hands.answer(false);
              }}
            />
          </View>
        </Card>
      ) : null}
      {mine ? (
        <Card>
          <Field
            label="Type on the computer"
            value={text}
            onChangeText={(next) => {
              setText(next);
              typing.write(next);
            }}
            onSubmitEditing={enter}
            submitBehavior="submit"
            returnKeyType="send"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <View style={row}>
            <Button label="Enter" kind="secondary" onPress={enter} />
            <Button label="Delete" kind="secondary" onPress={() => hands.press('Backspace')} />
            <Button label="Scroll up" kind="secondary" onPress={() => hands.scroll(-1)} />
            <Button label="Scroll down" kind="secondary" onPress={() => hands.scroll(1)} />
          </View>
        </Card>
      ) : null}
    </>
  );
}
