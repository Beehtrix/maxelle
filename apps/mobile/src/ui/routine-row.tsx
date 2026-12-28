import { useRouter } from 'expo-router';
import { useState } from 'react';
import { dayKey } from '../logic/views';
import type { Offer } from '../logic/routines';
import { useServices } from '../services/context';
import { Button } from './controls';
import { HomeRow } from './home-row';
import { Icon } from './icon';
import { Sheet, useSheet } from './sheet';
import { T } from './text';
import { useVisits } from './use-visits';

/** The next day of the routine, today included while its time is ahead. */
function nextDay(weekday: number, time: string, now = new Date()): string {
  const day = new Date(now);
  const two = (value: number) => String(value).padStart(2, '0');
  const passed = time <= `${two(day.getHours())}:${two(day.getMinutes())}`;
  if (day.getDay() === weekday && passed) day.setDate(day.getDate() + 1);
  while (day.getDay() !== weekday) day.setDate(day.getDate() + 1);
  return dayKey(day);
}

/** A routine found in the visits. Only ever shown here, inside the app. */
export function RoutineRow() {
  const { offer } = useVisits();
  const [open, setOpen] = useState(false);
  if (!offer) return null;
  return (
    <>
      <HomeRow
        leading={<Icon name="pin" />}
        title={offer.title}
        note="From places you visit"
        label={`Suggestion: ${offer.title}`}
        onPress={() => setOpen(true)}
      />
      {open ? <Suggestion offer={offer} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function Suggestion({ offer, onClose }: { offer: Offer; onClose(): void }) {
  const { visits } = useServices();
  const { ref, close } = useSheet(onClose);
  const router = useRouter();
  const answer = (response: 'later' | 'dismissed') => {
    void visits.answerOffer(response).catch(() => {});
    close();
  };
  return (
    <Sheet ref={ref} onClose={onClose}>
      <T kind="heading" accessibilityRole="header">
        {offer.title}
      </T>
      <T kind="note">{offer.why.what}</T>
      <Button
        label="Add as a task"
        onPress={() => {
          const { place, weekday, time } = offer.routine!;
          void visits.answerOffer('accepted').catch(() => {});
          close();
          // Nothing is written until the person saves the form.
          router.push({
            pathname: '/add',
            params: { kind: 'task', title: place, date: nextDay(weekday, time), time },
          });
        }}
      />
      <Button label="Later" kind="secondary" onPress={() => answer('later')} />
      <Button label="Don't suggest this" kind="ghost" onPress={() => answer('dismissed')} />
    </Sheet>
  );
}
