// src/db/pool.ts
// Creates a single shared PostgreSQL connection pool for the whole app.
//
// WHY A POOL?
// Opening a new TCP connection to PostgreSQL for every query is expensive
// (~50-100ms). A pool maintains a set of already-connected clients and
// reuses them. `pg.Pool` handles this automatically.
//
// WHY A SINGLETON?
// If you imported `new Pool(...)` in multiple files, you'd create multiple
// pools competing for connections. One module export ensures one pool.

import { Pool } from 'pg';
import { config } from '../config';

export const pool = new Pool({
  host:     config.db.host,
  port:     config.db.port,
  database: config.db.name,
  user:     config.db.user,
  password: config.db.password,
  // max: 10 clients in the pool (default). Fine for a dev/learning project.
  // In production, tune based on DB server capacity and app concurrency.
  max: 10,
  // Kill idle clients after 30s to free DB server resources
  idleTimeoutMillis: 30_000,
  // Fail a connection attempt after 2s rather than hanging
  connectionTimeoutMillis: 2_000,
});

// Convenience wrapper: run a query and return rows
// This is the only way the rest of the app should talk to the DB.
export async function query<T extends object>(
  sql: string,
  params?: unknown[]
): Promise<T[]> {
  const result = await pool.query<T>(sql, params);
  return result.rows;
}
