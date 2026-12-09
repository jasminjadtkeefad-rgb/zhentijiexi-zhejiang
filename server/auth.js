import { randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { HttpError, invalid } from './errors.js';

const ttlSeconds = 7 * 24 * 60 * 60;
const jwtOptions = { issuer: 'zhejiang-exams', audience: 'zhejiang-web' };
const wrongCredentials = () => new HttpError(401, 'INVALID_CREDENTIALS', '用户名或密码错误。');
const loginRequired = () => new HttpError(401, 'AUTH_REQUIRED', '请先登录。');

function credentials(body) {
  const { username, password } = body ?? {};
  if (typeof username !== 'string' || !/^[A-Za-z0-9_-]{3,32}$/.test(username)) {
    throw invalid('用户名须为 3–32 位字母、数字、下划线或连字符。');
  }
  if (typeof password !== 'string' || [...password].length < 8 || Buffer.byteLength(password) > 72) {
    throw invalid('密码至少 8 个字符，且 UTF-8 编码最多 72 字节。');
  }
  return { username, password };
}

export function auth(pool, { secret, secureCookies }) {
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
    const { rows: [user] } = await pool.query(
      `SELECT u.id, u.username, u.created_at AS "createdAt" FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.id = $1 AND u.id = $2 AND s.expires_at > now()`,
      [claims.jti, claims.sub]
    );
    if (!user) throw loginRequired();
    req.user = user;
    req.sessionId = claims.jti;
    next();
  }

  async function openSession(db, user) {
    const id = randomUUID();
    const token = jwt.sign({}, secret, {
      ...jwtOptions, algorithm: 'HS256', subject: user.id, jwtid: id, expiresIn: ttlSeconds
    });
    await db.query('INSERT INTO sessions(id, user_id, expires_at) VALUES ($1, $2, $3)',
      [id, user.id, new Date(Date.now() + ttlSeconds * 1000)]);
    return token;
  }

  function respond(res, user, token, status) {
    res.cookie(cookieName, token, { ...cookieOptions, maxAge: ttlSeconds * 1000 });
    res.status(status).json({ user });
  }

  router.post('/register', authLimit, async (req, res) => {
    const { username, password } = credentials(req.body);
    const hash = await bcrypt.hash(password, 12);
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const { rows: [user] } = await db.query(
        `INSERT INTO users(id, username, password_hash) VALUES ($1, $2, $3)
         ON CONFLICT (username_key) DO NOTHING RETURNING id, username, created_at AS "createdAt"`,
        [randomUUID(), username, hash]
      );
      if (!user) throw new HttpError(409, 'USERNAME_TAKEN', '此用户名已被注册。');
      const token = await openSession(db, user);
      await db.query('COMMIT');
      respond(res, user, token, 201);
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  });

  router.post('/login', authLimit, async (req, res) => {
    const { username, password } = credentials(req.body);
    const { rows: [record] } = await pool.query(
      `SELECT id, username, created_at AS "createdAt", password_hash
       FROM users WHERE username_key = $1`, [username.toLowerCase()]
    );
    const { password_hash: hash, ...user } = record ?? {};
    const matches = await bcrypt.compare(password, hash ?? await dummyHash);
    if (!record || !matches) throw wrongCredentials();
    respond(res, user, await openSession(pool, user), 200);
  });

  router.get('/me', requireUser, (req, res) => res.json({ user: req.user }));
  router.post('/logout', async (req, res) => {
    try {
      const claims = jwt.verify(cookieToken(req), secret, { ...jwtOptions, algorithms: ['HS256'] });
      await pool.query('DELETE FROM sessions WHERE id = $1 AND user_id = $2', [claims.jti, claims.sub]);
    } catch (error) {
      if (!(error instanceof jwt.JsonWebTokenError)) throw error;
    }
    res.clearCookie(cookieName, cookieOptions).sendStatus(204);
  });
  return { router, requireUser };
}
