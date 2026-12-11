import pg from 'pg';
import type { OperationalStateSnapshot } from './store.js';

/**
 * Postgres persistence for the operational snapshot. The API keeps its working state in memory
 * and writes the whole snapshot behind each change (debounced), so request handling stays synchronous.
 * Rider accounts also get a real table so the data can be queried per country.
 */
export interface PgStore {
  load(): Promise<OperationalStateSnapshot | undefined>;
  save(snapshot: OperationalStateSnapshot): void;
  flush(): Promise<void>;
  close(): Promise<void>;
}

export function pgUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const raw = (env.DB_URL ?? env.DATABASE_URL ?? '').trim();
  if (!raw) return undefined;
  // node-postgres does not implement channel binding; TLS is still enforced by sslmode.
  return raw.replace(/([?&])channel_binding=[^&]*&?/, '$1').replace(/[?&]$/, '');
}

export async function createPgStore(url: string): Promise<PgStore> {
  const pool = new pg.Pool({ connectionString: url, max: 4, ssl: { rejectUnauthorized: true } });
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_state (
      id text PRIMARY KEY,
      snapshot jsonb NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS riders (
      rider_id text PRIMARY KEY,
      name text NOT NULL,
      phone text NOT NULL UNIQUE,
      country_code char(2) NOT NULL,
      profiles jsonb NOT NULL DEFAULT '[]',
      created_at timestamptz NOT NULL
    );
    CREATE INDEX IF NOT EXISTS riders_country_idx ON riders (country_code);
  `);

  let pending: OperationalStateSnapshot | undefined;
  let timer: NodeJS.Timeout | undefined;
  let inflight: Promise<void> = Promise.resolve();

  const write = async (snap: OperationalStateSnapshot): Promise<void> => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO app_state (id, snapshot, updated_at) VALUES ('main', $1, now())
         ON CONFLICT (id) DO UPDATE SET snapshot = EXCLUDED.snapshot, updated_at = now()`,
        [JSON.stringify(snap)],
      );
      for (const r of snap.riders ?? []) {
        await client.query(
          `INSERT INTO riders (rider_id, name, phone, country_code, profiles, created_at)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (rider_id) DO UPDATE SET name = EXCLUDED.name, country_code = EXCLUDED.country_code, profiles = EXCLUDED.profiles`,
          [r.riderId, r.name, r.phone, (r.countryCode ?? 'XX').slice(0, 2), JSON.stringify(r.profiles ?? []), r.createdAtIso],
        );
      }
      // Deleted accounts must leave the database too.
      await client.query('DELETE FROM riders WHERE NOT (rider_id = ANY($1::text[]))', [(snap.riders ?? []).map((r) => r.riderId)]);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      console.error('Postgres save failed:', e instanceof Error ? e.message : e);
    } finally {
      client.release();
    }
  };

  const flush = async (): Promise<void> => {
    if (timer) clearTimeout(timer);
    timer = undefined;
    const snap = pending;
    pending = undefined;
    if (snap) inflight = inflight.then(() => write(snap));
    await inflight;
  };

  return {
    async load() {
      const res = await pool.query('SELECT snapshot FROM app_state WHERE id = $1', ['main']);
      return res.rows[0]?.snapshot as OperationalStateSnapshot | undefined;
    },
    save(snapshot) {
      pending = snapshot;
      timer ??= setTimeout(() => void flush(), 500);
    },
    flush,
    async close() {
      await flush();
      await pool.end();
    },
  };
}
