import { getRandomBytes } from 'expo-crypto';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { deleteDatabaseAsync, openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import { Platform as System } from 'react-native';
import type { VisitsPlatform } from '../logic/visit-keeper';
import { secrets } from './secrets';

const native = requireOptionalNativeModule<VisitsPlatform['recorder']>('MaxelleVisits');

/** Its own file and key, which opens only on an unlocked phone. */
const file = 'visits.db';
let database: Promise<SQLiteDatabase> | undefined;
async function open(): Promise<SQLiteDatabase> {
  let key = await secrets.get('visits.database');
  if (!key) {
    key = Array.from(getRandomBytes(32), (byte) => byte.toString(16).padStart(2, '0')).join('');
    await secrets.set('visits.database', key);
  }
  const db = await openDatabaseAsync(file);
  await db.execAsync(`PRAGMA key = "x'${key}'"`);
  // What the person deletes is overwritten, not only unlinked.
  await db.execAsync('PRAGMA secure_delete = ON');
  await db.execAsync('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  return db;
}
const connect = () =>
  (database ??= open().catch((error: unknown) => {
    database = undefined;
    throw error;
  }));

export const visits: VisitsPlatform | undefined =
  System.OS === 'ios' && native
    ? {
        recorder: native,
        vault: {
          async read() {
            const row = await (
              await connect()
            ).getFirstAsync<{ value: string }>("SELECT value FROM kv WHERE key = 'visits'");
            return row?.value ?? null;
          },
          async write(value) {
            await (
              await connect()
            ).runAsync("INSERT OR REPLACE INTO kv (key, value) VALUES ('visits', ?)", value);
          },
          async erase() {
            // Never made when there was nothing to keep.
            await connect();
            await (await database!).closeAsync();
            database = undefined;
            await deleteDatabaseAsync(file);
            await secrets.delete('visits.database');
          },
        },
      }
    : undefined;
