/** One sealed parcel of visited places per box, for one computer to take. */
import {
  inTransaction,
  object,
  refuse,
  ServiceError,
  type Sql,
} from '../../../packages/sync/service.ts';
import { visitDays, visitSealedLength } from '../../../packages/sync/visits.ts';

const mostBoxes = 10;

export const sweepVisits = (sql: Sql, now = new Date()) =>
  sql.query('delete from maxelle.visits where until <= $1', [now.toISOString()]);

export async function visits(
  sql: Sql,
  user: string,
  input: unknown,
  byWorker: boolean,
  now = new Date(),
): Promise<object> {
  if (byWorker) throw new ServiceError(403, 'This is not allowed.');
  const { step, box, sealed } = object(input);
  if (typeof box !== 'string' || !/^[\w-]{43}$/.test(box)) return refuse();

  if (step === 'take') {
    const { rows } = await sql.query(
      'select sealed from maxelle.visits where user_id = $1 and box = $2 and until > $3',
      [user, box, now.toISOString()],
    );
    return rows[0] ? { sealed: String(rows[0].sealed) } : { gone: true };
  }
  if (step === 'drop') {
    await sql.query('delete from maxelle.visits where user_id = $1 and box = $2', [user, box]);
    return { ok: true };
  }
  if (
    step !== 'put' ||
    typeof sealed !== 'string' ||
    sealed.length !== visitSealedLength ||
    !/^[\w-]+$/.test(sealed)
  )
    return refuse();
  const until = new Date(now.getTime() + visitDays * 86_400_000).toISOString();
  return inTransaction(sql, async () => {
    const account = await sql.query(
      'select 1 from maxelle.accounts where user_id = $1 for update',
      [user],
    );
    if (!account.rows.length) throw new ServiceError(409, 'Sync this device first.');
    await sweepVisits(sql, now);
    const others = await sql.query(
      'select count(*) as count from maxelle.visits where user_id = $1 and box <> $2',
      [user, box],
    );
    if (Number(others.rows[0]!.count) >= mostBoxes)
      throw new ServiceError(413, 'Too many computers get visits.');
    await sql.query(
      `insert into maxelle.visits (user_id, box, sealed, until) values ($1, $2, $3, $4)
       on conflict (user_id, box) do update set sealed = excluded.sealed, until = excluded.until`,
      [user, box, sealed, until],
    );
    return { ok: true };
  });
}
