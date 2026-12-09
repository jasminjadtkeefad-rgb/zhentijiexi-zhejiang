import { readFileSync } from 'node:fs';
import pg from 'pg';

export function connect(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error('DATABASE_URL is required');
  const caFile = process.env.DATABASE_CA_FILE;
  if (caFile && [...new URL(connectionString).searchParams.keys()].some(key => key.startsWith('ssl'))) {
    throw new Error('Remove SSL parameters from DATABASE_URL when DATABASE_CA_FILE is set');
  }
  const pool = new pg.Pool({
    connectionString,
    ...(caFile && { ssl: { ca: readFileSync(caFile, 'utf8'), rejectUnauthorized: true } }),
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000
  });
  pool.on('error', error => console.error('Idle database connection error', error.code));
  return pool;
}
