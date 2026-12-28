import type { Proposal, ProactiveState, SignalInput } from '@maxelle/emotion';

/** What goes to the page that runs the engine, and what comes back. */
export type RoutineState = ProactiveState;
export type Offer = Proposal;
export type Response = 'accepted' | 'dismissed' | 'later';
export type RoutineRequest = { now: string; state: RoutineState | null } & (
  | { op: 'offer'; signals: SignalInput[] }
  | { op: 'answer'; offer: Offer; response: Response }
);
export interface RoutineReply {
  state: RoutineState;
  offer?: Offer;
}
