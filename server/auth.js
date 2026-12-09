import { createHmac, randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { verifyPassword } from './passwords.js';
import { transaction } from './db.js';
import { HttpError, invalid } from './errors.js';

const ttlSeconds = 7 * 24 * 60 * 60;
const jwtOptions = { issuer: 'zhejiang-exams', audience: 'zhejiang-web' };
const wrongCredentials = () => new HttpError(401, 'INVALID_CREDENTIALS', '用户名或密码错误。');
const loginRequired = () => new HttpError(401, 'AUTH_REQUIRED', '请先登录。');

function credentials(body, login = false) {
  const { username, password } = body ?? {};
  const name = typeof username === 'string' && login ? username.normalize('NFKC').trim() : username;
  const validName = typeof name === 'string' && (login ? /^[\p{L}\p{N}_-]{3,32}$/u : /^[A-Za-z0-9_-]{3,32}$/).test(name);
  if (!validName) {
    throw invalid('用户名须为 3–32 位字母、数字、下划线或连字符。');
  }
  if (login && (typeof password !== 'string' || !password.length || password.length > 128)) throw wrongCredentials();
  if (!login && (typeof password !== 'string' || [...password].length < 8 || Buffer.byteLength(password) > 72)) {
    throw invalid('密码至少 8 个字符，且 UTF-8 编码最多 72 字节。');
  }
  return { username: name, password };
}

export function auth(pool, { secret, secureCookies, usernameKey, updatedAt }) {
  const router = Router();
  const cookieName = secureCookies ? '__Host-zhejiang_session' : 'zhejiang_session';
  const cookieOptions = { httpOnly: true, secure: secureCookies, sameSite: 'lax', path: '/' };
  const dummyHash = bcrypt.hash('unused placeholder password', 12);
  const authLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new HttpError(429, 'RATE_LIMIT', '操作过于频繁，请稍后重试。'))
  });

  async function limitName(req, username) {
    const bucket = createHmac('sha256', secret).update('auth-rate/v1\0').update(ipKeyGenerator(req.ip))
      .update('\0').update(username.toLowerCase()).digest();
    const attempts = await transaction(pool, async db => {
      await db.execute(`INSERT INTO auth_throttle(bucket,window_start,attempts) VALUES (?,UTC_TIMESTAMP(3),1)
        ON DUPLICATE KEY UPDATE attempts=IF(window_start <= UTC_TIMESTAMP(3)-INTERVAL 15 MINUTE,1,attempts+1),
        window_start=IF(window_start <= UTC_TIMESTAMP(3)-INTERVAL 15 MINUTE,UTC_TIMESTAMP(3),window_start)`, [bucket]);
      const [[row]] = await db.execute('SELECT attempts FROM auth_throttle WHERE bucket=?', [bucket]);
      return row.attempts;
    });
    if (attempts > 8) throw new HttpError(429, 'RATE_LIMIT', '此账号的尝试次数过多，请稍后重试。');
  }

  function cookieToken(req) {
    return req.headers.cookie?.split(';').map(pair => pair.trim())
      .find(pair => pair.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  }

  async function requireUser(req, _res, next) {
    let claims;
    try {
      claims = jwt.verify(cookieToken(req), secret, { ...jwtOptions, algorithms: ['HS256'] });
    } catch {
      throw loginRequired();
    }
    const [[user]] = await pool.execute(
      `SELECT CAST(u.id AS CHAR) AS id, COALESCE(d.username,u.username) AS username, u.created_at AS createdAt,
         d.legacy_id AS legacyId
       FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN d1_accounts d ON d.user_id=u.id
       WHERE s.id = ? AND u.id = CAST(? AS UNSIGNED) AND s.expires_at > UTC_TIMESTAMP(3)`,
      [claims.jti, claims.sub]
    );
    if (!user) throw loginRequired();
    req.user = user;
    next();
  }

  async function openSession(db, user) {
    const id = randomUUID();
    const token = jwt.sign({}, secret, {
      ...jwtOptions, algorithm: 'HS256', subject: user.id, jwtid: id, expiresIn: ttlSeconds
    });
    await db.execute('INSERT INTO sessions(id, user_id, expires_at) VALUES (?, ?, ?)',
      [id, user.id, new Date(Date.now() + ttlSeconds * 1000)]);
    return token;
  }

  function respond(res, user, token, status) {
    res.cookie(cookieName, token, { ...cookieOptions, maxAge: ttlSeconds * 1000 });
    res.status(status).json({ user });
  }

  router.post('/register', authLimit, async (req, res) => {
    const { username, password } = credentials(req.body);
    await limitName(req, username);
    const hash = await bcrypt.hash(password, 12);
    let result;
    try {
      result = await transaction(pool, async db => {
        const timestamps = updatedAt ? ', updated_at' : '';
        const timestampValues = updatedAt ? ', UTC_TIMESTAMP()' : '';
        await db.execute(
          `INSERT INTO users(username, password_hash, created_at${timestamps})
           VALUES (?, ?, UTC_TIMESTAMP()${timestampValues})`, [username, hash]);
        const [[user]] = await db.query(
          'SELECT CAST(id AS CHAR) AS id, username, created_at AS createdAt FROM users WHERE id = LAST_INSERT_ID()'
        );
        return { user, token: await openSession(db, user) };
      });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'USERNAME_TAKEN', '此用户名已被注册。');
      throw error;
    }
    respond(res, result.user, result.token, 201);
  });

  router.post('/login', authLimit, async (req, res) => {
    const { username, password } = credentials(req.body, true);
    await limitName(req, username);
    const norm = username.toLowerCase();
    const columns = `CAST(u.id AS CHAR) AS id, COALESCE(d.username,u.username) AS username, u.created_at AS createdAt,
      d.legacy_id AS legacyId, u.password_hash`;
    let [[record]] = await pool.execute(
      `SELECT ${columns} FROM d1_accounts d JOIN users u ON u.id=d.user_id WHERE d.username_norm=?`, [norm]);
    if (!record && /^[A-Za-z0-9_-]+$/.test(username)) {
      const key = usernameKey ? 'username_key' : 'username';
      [[record]] = await pool.execute(
        `SELECT ${columns} FROM users u LEFT JOIN d1_accounts d ON d.user_id=u.id
         WHERE u.${key}=? AND d.user_id IS NULL`, [norm]);
    }
    const { password_hash: hash, ...user } = record ?? {};
    const result = await verifyPassword(password, hash ?? await dummyHash);
    if (!record || !result.valid) throw wrongCredentials();
    const token = await transaction(pool, async db => {
      const [[current]] = await db.execute('SELECT password_hash FROM users WHERE id=CAST(? AS UNSIGNED) FOR UPDATE', [user.id]);
      if (!current) throw wrongCredentials();
      if (current.password_hash !== hash) {
        if (!(await verifyPassword(password, current.password_hash)).valid) throw wrongCredentials();
      } else if (result.upgrade) {
        await db.execute('UPDATE users SET password_hash=? WHERE id=CAST(? AS UNSIGNED)', [result.upgrade, user.id]);
      }
      return openSession(db, user);
    });
    respond(res, user, token, 200);
  });

  router.get('/me', requireUser, (req, res) => res.json({ user: req.user }));
  router.post('/logout', async (req, res) => {
    try {
      const claims = jwt.verify(cookieToken(req), secret, { ...jwtOptions, algorithms: ['HS256'] });
      if (req.get('X-Wordbook-Account') && req.get('X-Wordbook-Account') !== claims.sub) {
        throw new HttpError(409, 'ACCOUNT_CHANGED', '当前登录账号已变更，请重试。');
      }
      await pool.execute('DELETE FROM sessions WHERE id = ? AND user_id = CAST(? AS UNSIGNED)', [claims.jti, claims.sub]);
    } catch (error) {
      if (!(error instanceof jwt.JsonWebTokenError)) throw error;
    }
    res.clearCookie(cookieName, cookieOptions).sendStatus(204);
  });
  return { router, requireUser };
}
