import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import { planNames, type Plan } from '../../../../packages/sync/plan';
import { useCloud } from '../services/context';
import { Icon } from './icon';
import { T } from './text';
import { colors } from './theme';

/** The one place that knows where the plan of the account comes from. */
export const usePlan = (): Plan => useCloud().plan;

const ink = '#141414';

/** A breath of the plan's colour for glass. Nothing on Basic. */
export const planTint: Partial<Record<Plan, string>> = {
  premium: '255, 178, 138',
  ultimate: '178, 176, 255',
};

/** Premium is the one coloured thing in the app. Basic stays grey. */
export function PlanBadge({ plan }: { plan: Plan }) {
  const label = (
    <T kind="label" style={[styles.name, plan !== 'basic' && { color: ink }]}>
      {planNames[plan]}
    </T>
  );
  if (plan === 'basic') return <View style={[styles.badge, styles.basic]}>{label}</View>;
  return (
    <LinearGradient
      colors={plan === 'ultimate' ? ['#CFC2FF', '#9DB8FF'] : ['#FFD39A', '#FF9E80']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 0 }}
      style={styles.badge}
    >
      <Icon name="activity" size={13} color={ink} />
      {label}
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 11,
  },
  basic: { backgroundColor: colors.soft, borderWidth: 1, borderColor: colors.line },
  name: { fontSize: 12, lineHeight: 16 },
});
