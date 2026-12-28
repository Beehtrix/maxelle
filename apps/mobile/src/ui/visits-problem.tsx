import { useState } from 'react';
import { Linking, View } from 'react-native';
import { useServices } from '../services/context';
import { Button } from './controls';
import { PlaceAsk } from './place-ask';
import { T } from './text';
import { colors } from './theme';
import { useVisits } from './use-visits';

const missing = {
  whenInUse:
    'iPhone lets Maxelle use your location only while you use it, so visits are not noticed. Set Location to Always in your phone’s settings.',
  denied:
    'Location is off for Maxelle, so visits are not noticed. Set Location to Always in your phone’s settings.',
  notDetermined: 'Visits are not noticed yet. iPhone has not asked about your location.',
};

/** Says plainly why visits are not noticed, or only roughly, with the way to mend it. */
export function VisitsProblem() {
  const { visits } = useServices();
  const { on, access, precise } = useVisits();
  const [asking, setAsking] = useState(false);
  if (!on || !access || (access === 'always' && precise)) return null;
  return (
    <View style={{ alignItems: 'flex-start', gap: 2 }}>
      <T kind="small" accessibilityLiveRegion="polite" style={{ color: colors.ink }}>
        {access === 'always'
          ? 'Precise Location is off, so visits are rough and may not match your places.'
          : missing[access]}
      </T>
      {access === 'notDetermined' ? (
        <Button label="Ask iPhone" kind="ghost" onPress={() => setAsking(true)} />
      ) : (
        <Button
          label="Open settings"
          name="Open settings for Places I visit"
          kind="ghost"
          onPress={() => void Linking.openSettings()}
        />
      )}
      {asking ? (
        <PlaceAsk
          about="visits"
          onContinue={() => {
            setAsking(false);
            void visits.allow().catch(() => {});
          }}
        />
      ) : null}
    </View>
  );
}
