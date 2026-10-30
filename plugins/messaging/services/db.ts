/**
 * Database access for the Messaging plugin.
 *
 * Core imports this plugin's services directly (both audio bridges, agent-routes) and the
 * plugin is compiled file by file, so it cannot import core modules such as server/db
 * (they only exist inside dist/index.js in production). It keeps its own small pool.
 */
import pg from "pg";

let pool: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (!pool) {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL must be set");
    pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: 5,
      idleTimeoutMillis: 30000,
      // Startup work can stall the event loop for several seconds.
      connectionTimeoutMillis: 30000,
    });
  }
  return pool;
}

export async function query<T = any>(text: string, params: unknown[] = []): Promise<T[]> {
  const { rows } = await getPool().query(text, params);
  return rows as T[];
}

export async function queryOne<T = any>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}
