import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.js';

export type Database = NodePgDatabase<typeof schema>;

// Lazy on purpose: the pg Pool only opens connections on the first query, and
// no test or tool imports this module at rest. Constructing it at import time
// would make every consumer (including vitest) depend on DATABASE_URL existing.
let pool: Pool | null = null;
let database: Database | null = null;

export function getDb(): Database {
  if (!database) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString || !connectionString.trim()) {
      throw new Error(
        'DATABASE_URL is not set. Since P1a the server requires a PostgreSQL (Neon) ' +
          'database for sessions, projects, shares and submissions. Add DATABASE_URL to .env.',
      );
    }
    pool = new Pool({ connectionString });
    database = drizzle(pool, { schema });
  }
  return database;
}

export async function closeDb(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
    database = null;
  }
}