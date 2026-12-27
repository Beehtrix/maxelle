import { Linking, StyleSheet, View } from 'react-native';
import { useServices } from '../services/context';
import { Button, Card, Notice } from './controls';
import { Icon } from './icon';
import { privacyPage } from './permission-list';
import { T } from './text';
import { useRun } from './use-run';

/** Asks once, before this phone first sends anything to OpenAI or Anthropic. */
export function ConsentCard({ roomId, declined }: { roomId: string; declined?: boolean }) {
  const { allowAi, declineAi, replier } = useServices();
  const { error, run } = useRun();
  if (declined)
    return (
      <View style={{ gap: 8, alignItems: 'flex-start' }}>
        <T kind="note" accessibilityLiveRegion="polite">
          Nothing was sent to OpenAI or Anthropic. Your message is saved.
        </T>
        <Button
          label="Answer on this phone"
          kind="secondary"
          onPress={() => replier.decline(roomId, false)}
        />
      </View>
    );
  return (
    <Card>
      <View style={styles.head}>
        <Icon name="key" size={19} />
        <T kind="item" accessibilityRole="header" style={{ flex: 1 }}>
          Send to OpenAI or Anthropic?
        </T>
      </View>
      <T kind="small" accessibilityLiveRegion="polite">
        To answer on this phone, Maxelle sends your message, recent messages of this chat, attached
        files, the agent’s instructions and your profile. Chats you name with # and calendar events
        can go too, and your position when you ask for places nearby.
      </T>
      <T kind="small" style={{ marginTop: 6 }}>
        It goes through Maxelle’s server and the Vercel AI Gateway.
      </T>
      <Button
        label="Privacy policy"
        kind="ghost"
        style={styles.link}
        onPress={() => void Linking.openURL(privacyPage)}
      />
      <Notice text={error} />
      <View style={styles.foot}>
        <Button label="Not now" kind="ghost" onPress={() => void run(() => declineAi(roomId))} />
        <Button label="Allow" onPress={() => void run(() => allowAi(true))} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 },
  link: { alignSelf: 'flex-start', paddingHorizontal: 4 },
  foot: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 8,
  },
});
