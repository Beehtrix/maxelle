import { placeNameLimit } from '@maxelle/core';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { directions } from '../logic/places';
import { dayLabel } from '../logic/views';
import type { ListedVisit } from '../logic/visit-keeper';
import { spotRadius } from '../logic/visit-keeper';
import { useServices } from '../services/context';
import { Confirm } from '../ui/confirm';
import { Button, Empty, Field, Line, Notice, Row } from '../ui/controls';
import { Icon } from '../ui/icon';
import { Screen } from '../ui/screen';
import { Sheet, useSheet } from '../ui/sheet';
import { T } from '../ui/text';
import { colors } from '../ui/theme';
import { useNow } from '../ui/use-now';
import { useRun } from '../ui/use-run';
import { useVisits } from '../ui/use-visits';
import { VisitsProblem } from '../ui/visits-problem';

const unnamed = 'Unnamed place';

function times({ from, to }: ListedVisit, now: Date): string {
  const start = from.slice(11);
  if (!to) return `From ${start}`;
  const next = to.slice(0, 10) === from.slice(0, 10) ? '' : `${dayLabel(to.slice(0, 10), now)}, `;
  return `${start} to ${next}${to.slice(11)}`;
}

export default function Visits() {
  const { visits } = useServices();
  const { on, visits: list, left } = useVisits();
  const router = useRouter();
  const now = useNow();
  const [open, setOpen] = useState('');
  const [erasing, setErasing] = useState(false);
  const chosen = list.find((visit) => visit.id === open);
  const days = [...new Set(list.map((visit) => visit.from.slice(0, 10)))];

  if (!on)
    return (
      <Screen back title="Places you visit">
        <Empty title="Places I visit is off" text="Nothing is noticed and nothing is kept.">
          <Button label="Settings" kind="secondary" onPress={() => router.push('/settings')} />
        </Empty>
      </Screen>
    );
  return (
    <Screen back title="Places you visit">
      <View accessible style={styles.sign}>
        <View style={styles.dot} />
        <T kind="item">Recording is on</T>
      </View>
      <VisitsProblem />
      {days.map((day) => (
        <View key={day}>
          <T kind="label" accessibilityRole="header">
            {dayLabel(day, now)}
          </T>
          {list
            .filter((visit) => visit.from.startsWith(day))
            .map((visit, index) => (
              <View key={visit.id}>
                {index ? <Line /> : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${visit.name ?? unnamed}, ${times(visit, now)}`}
                  onPress={() => setOpen(visit.id)}
                  style={styles.row}
                >
                  <Icon name="pin" />
                  <View style={{ flex: 1 }}>
                    <T kind="item">{visit.name ?? unnamed}</T>
                    <T kind="small">{times(visit, now)}</T>
                  </View>
                  <Icon name="right" size={16} color={colors.dim} />
                </Pressable>
              </View>
            ))}
        </View>
      ))}
      {list.length ? null : (
        <Empty title="No visits yet" text="They show here after your phone notices one." />
      )}
      {left.length ? (
        <View>
          <T kind="label" accessibilityRole="header">
            Not noticed
          </T>
          {left.map((place, index) => (
            <View key={index}>
              {index ? <Line /> : null}
              <Row title={place.name ?? unnamed}>
                <Button
                  label="Notice again"
                  name={`Notice again, ${place.name ?? unnamed}`}
                  kind="ghost"
                  onPress={() => void visits.noticeAgain(index)}
                />
              </Row>
            </View>
          ))}
        </View>
      ) : null}
      {list.length || left.length ? (
        <Button label="Delete all visits" kind="ghost" onPress={() => setErasing(true)} />
      ) : null}
      {chosen ? <Details key={chosen.id} visit={chosen} onClose={() => setOpen('')} /> : null}
      {erasing ? (
        <Confirm
          title="Delete all visits?"
          text="Every visit and every place you left out. Recording stays on."
          action="Yes, delete all"
          keep="Keep them"
          onAction={() => void visits.deleteAll()}
          onClose={() => setErasing(false)}
        />
      ) : null}
    </Screen>
  );
}

function Details({ visit, onClose }: { visit: ListedVisit; onClose(): void }) {
  const { visits, places } = useServices();
  const { ref, close } = useSheet(onClose);
  const { error, run } = useRun();
  const now = useNow();
  const [name, setName] = useState('');
  const { at } = visit;
  return (
    <Sheet ref={ref} onClose={onClose}>
      <T kind="heading" accessibilityRole="header">
        {visit.name ?? unnamed}
      </T>
      <T kind="note">{`${dayLabel(visit.from.slice(0, 10), now)}, ${times(visit, now)}`}</T>
      {at ? (
        <>
          <Button
            label="Check it on the map"
            kind="ghost"
            onPress={() =>
              void places.platform.open(
                directions('apple', { latitude: at[0], longitude: at[1], radius: spotRadius }),
              )
            }
          />
          <Field
            label="Name of the place"
            value={name}
            onChangeText={setName}
            maxLength={placeNameLimit}
          />
          <T kind="small">The name syncs like the names of your other places.</T>
          <Button
            label="Save name"
            kind="secondary"
            disabled={!name.trim()}
            onPress={() => void run(() => visits.name(visit.id, name))}
          />
        </>
      ) : null}
      <Notice text={error} />
      <Button
        label="Delete this visit"
        kind="secondary"
        onPress={() => {
          void visits.deleteVisit(visit.id);
          close();
        }}
      />
      <Button
        label="Don't notice this place"
        kind="secondary"
        onPress={() => {
          void visits.leaveOut(visit.id);
          close();
        }}
      />
      <Button label="Close" kind="ghost" onPress={close} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  sign: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.solid },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingVertical: 8 },
});
