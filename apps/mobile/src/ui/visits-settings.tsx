import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useServices } from '../services/context';
import { Confirm } from './confirm';
import { Button, Card, Line, SwitchRow } from './controls';
import { T } from './text';
import { useVisits } from './use-visits';
import { SendConsent, VisitsConsent } from './visits-consent';
import { VisitsProblem } from './visits-problem';

/** The switches of visited places. Nothing where the phone cannot notice visits. */
export function VisitsSettings() {
  const { visits } = useServices();
  const { available, on, computers } = useVisits();
  const router = useRouter();
  const [agreeing, setAgreeing] = useState(false);
  const [ending, setEnding] = useState(false);
  const [sending, setSending] = useState<{ id: string; name: string }>();
  if (!available) return null;
  return (
    <Card>
      <SwitchRow
        title="Places I visit"
        hint={
          on
            ? 'On. Your phone notes where you go.'
            : 'Off. Your phone can note where you go and suggest routines.'
        }
        value={on}
        onChange={(next) => (next ? setAgreeing(true) : setEnding(true))}
      />
      {on ? (
        <>
          <VisitsProblem />
          <Button
            label="Log of your visits"
            kind="secondary"
            onPress={() => router.push('/visits')}
          />
          {computers
            .map((computer) => (
              <SwitchRow
                key={computer.id}
                title="Send visits to my computer"
                name={`Send visits to my computer, ${computer.name}`}
                hint={
                  computer.sending
                    ? 'On. Your computer can also use your log.'
                    : 'Off. Your computer can also use your log.'
                }
                value={computer.sending}
                onChange={(next) =>
                  next ? setSending(computer) : void visits.setSending(computer.id, false)
                }
              >
                <T kind="small">{computer.name}</T>
              </SwitchRow>
            ))
            .flatMap((row) => [<Line key={`line-${row.key}`} />, row])}
        </>
      ) : null}
      {agreeing ? <VisitsConsent onClose={() => setAgreeing(false)} /> : null}
      {sending ? <SendConsent computer={sending} onClose={() => setSending(undefined)} /> : null}
      {ending ? (
        <Confirm
          title="Turn off Places I visit?"
          text="That deletes all visits."
          action="Turn off and delete"
          onAction={() => void visits.turnOff()}
          onClose={() => setEnding(false)}
        />
      ) : null}
    </Card>
  );
}
