import { useSyncExternalStore } from 'react';
import { useServices } from '../services/context';

export function useVisits() {
  const { visits } = useServices();
  return useSyncExternalStore(visits.subscribe, visits.snapshot, visits.snapshot);
}
