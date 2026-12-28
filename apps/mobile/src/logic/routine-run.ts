import * as engine from '@maxelle/emotion';
import type { RoutineReply, RoutineRequest, RoutineState } from './routines.js';

/** Runs in the hidden page only, because Hermes has no WebAssembly. */
export function runRoutines(request: RoutineRequest): RoutineReply {
  const now = new Date(request.now);
  let state: RoutineState = request.state ?? engine.createProactiveState();
  if (request.op === 'answer') {
    state = engine.respondToOffer(state, request.offer.id, request.response, now);
    return { state: { ...state, signals: [] } };
  }
  if (!engine.isSourceOn(state, 'place'))
    // Consent came before every visit, so the oldest signal still counts.
    state = engine.setSource(state, 'place', true, new Date(0));
  // Learned anew each time, so a deleted visit leaves nothing behind.
  state = engine.recordSignals({ ...state, signals: [] }, request.signals, now);
  const context = {
    tasks: [],
    events: [],
    attention: {
      enabled: true,
      notifications: false,
      energy: 'neutral' as const,
      energyUntil: '',
      focusUntil: '',
      quietStart: '',
      quietEnd: '',
      history: [],
    },
    proactive: state,
  };
  const { next, channel } = engine.planHelp(context, now, { foreground: true });
  if (!next?.routine || channel === 'silence') return { state: { ...state, signals: [] } };
  state = engine.recordOffer(context, next, now, 'card');
  return { state: { ...state, signals: [] }, offer: next };
}
