import { signedIn, withDatabase } from '../server/http.ts';
import { visits } from '../server/visits.ts';

// The worker is told no by name, rather than taken for a stranger.
export const POST = signedIn(
  (user, body, byWorker) => withDatabase((sql) => visits(sql, user, body, byWorker)),
  { worker: true },
);
