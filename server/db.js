import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';

export function connect() {
  const { DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD, DB_CA_FILE, DB_SOCKET_PATH, DB_SERVER_PUBLIC_KEY_FILE } = process.env;
  if (!DB_NAME || !DB_USER || !DB_PASSWORD) {
    throw new Error('DB_NAME, DB_USER and DB_PASSWORD are required');
  }
  const port = Number(DB_PORT ?? 3306);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid DB_PORT');
  const ssl = DB_CA_FILE || process.env.DB_TLS === '1'
    ? { rejectUnauthorized: true, verifyIdentity: true, ...(DB_CA_FILE && { ca: readFileSync(DB_CA_FILE, 'utf8') }) }
    : undefined;
  const pool = mysql.createPool({
    host: DB_HOST || '127.0.0.1',
    socketPath: DB_SOCKET_PATH || undefined,
    serverPublicKey: DB_SERVER_PUBLIC_KEY_FILE ? readFileSync(DB_SERVER_PUBLIC_KEY_FILE) : undefined,
    port,
    database: DB_NAME,
    user: DB_USER,
    password: DB_PASSWORD,
    ssl,
    charset: 'utf8mb4',
    timezone: 'Z',
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectTimeout: 5000,
    connectionLimit: 10,
    queueLimit: 50,
    multipleStatements: false
  });
  pool.on('connection', connection => {
    connection.query("SET SESSION time_zone = '+00:00'", error => {
      if (error) connection.destroy();
    });
  });
  return pool;
}

export async function transaction(pool, action) {
  const db = await pool.getConnection();
  try {
    await db.beginTransaction();
    const result = await action(db);
    await db.commit();
    return result;
  } catch (error) {
    await db.rollback();
    throw error;
  } finally {
    db.release();
  }
}
