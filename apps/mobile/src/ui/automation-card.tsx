import {
  acceptAutomation,
  flowLines,
  offerReady,
  undoAutomation,
  type Message,
} from '@maxelle/core';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { daysText } from '../logic/views';
import { useCloud, useServices, useWorkspace } from '../services/context';
import { Button, Card, Notice } from './controls';
import { Icon } from './icon';
import { T } from './text';
import { colors } from './theme';
import { useRun } from './use-run';

/** A schedule an agent set up, under the reply that did it. */
export function AutomationCard({ roomId, message }: { roomId: string; message: Message }) {
  const workspace = useWorkspace();
  const { store } = useServices();
  const synced = useCloud().state === 'on';
  const router = useRouter();
  const { error, run } = useRun();
  const { offer, id, state } = message.automation!;
  const added = state === 'added';
  const item = workspace.automations?.find((entry) => entry.id === id);
  if (state === 'undone' || (added && !item)) return null;
  const { title, days, time, flow, web, browser } = item ?? offer;
  const when = days.length ? `${daysText(days)} at ${time}` : 'Only when you run it';
  const change = (action: typeof acceptAutomation | typeof undoAutomation) =>
    void run(() => store.update((next) => action(next, roomId, message.id)));
  return (
    <Card>
      <T kind="label" accessibilityRole="header">
        {added ? 'Automation added' : 'Add this automation?'}
      </T>
      <View style={styles.item}>
        <View style={styles.tile}>
          <Icon name="automations" size={19} />
        </View>
        <View style={{ flex: 1 }}>
          <T kind="item">{title}</T>
          <T kind="small">
            {[when, browser ? 'in the browser' : web ? 'uses the web' : '']
              .filter(Boolean)
              .join(', ')}
          </T>
        </View>
      </View>
      {flow
        ? flowLines(flow, { agents: workspace.agents }).map((line) => (
            <T key={line.id} kind="small" style={{ paddingLeft: line.depth * 14 }}>
              {`${line.number}. ${line.branch ? (line.branch === 'yes' ? 'Yes: ' : 'No: ') : ''}${line.text}`}
            </T>
          ))
        : null}
      <T kind="small">
        {!offerReady(workspace, { ...offer, ...(flow ? { flow } : {}) })
          ? 'Some steps are not complete, so it stays off until you finish them on your computer.'
          : item?.runsOn
            ? `Runs on ${item.runsOn.name}.`
            : synced
              ? 'Your computer runs it while Maxelle is open there.'
              : 'Your computer runs it. Turn on syncing in Settings, so it gets there.'}
      </T>
      <Notice text={error} />
      <View style={styles.foot}>
        {added ? (
          <>
            <Button label="Undo" kind="ghost" onPress={() => change(undoAutomation)} />
            <Button
              label="Change"
              kind="secondary"
              onPress={() => router.push({ pathname: '/automation', params: { id } })}
            />
          </>
        ) : (
          <>
            <Button label="Not now" kind="ghost" onPress={() => change(undoAutomation)} />
            <Button label="Add" onPress={() => change(acceptAutomation)} />
          </>
        )}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  tile: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.soft,
  },
  foot: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 8 },
});
