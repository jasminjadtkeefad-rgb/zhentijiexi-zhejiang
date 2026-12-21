import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import { connect } from './db.js';
import { auth } from './auth.js';
import { practiceRouter } from './practice.js';
import { settingsRouter } from './settings.js';
import { wordbook } from './wordbook.js';
import { wordMarksRouter } from './word-marks.js';
import { schemaInfo, userIdType, wordColumns } from './schema.js';
import { HttpError } from './errors.js';

const secret = process.env.JWT_SECRET;
if (Buffer.byteLength(secret ?? '') < 32) throw new Error('JWT_SECRET must be at least 32 bytes');
const secureCookies = process.env.NODE_ENV === 'production';
const proxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
if (!Number.isInteger(proxyHops) || proxyHops < 0) throw new Error('Invalid TRUST_PROXY_HOPS');

const pool = connect();
const { users, words } = await schemaInfo(pool);
userIdType(users);
const columns = wordColumns(words);
await pool.query('SELECT 1 FROM wordbook_imports LIMIT 0');
await pool.query('SELECT 1 FROM sessions LIMIT 0');
await pool.query('SELECT user_id FROM d1_accounts LIMIT 0');
await pool.query('SELECT revision FROM user_settings LIMIT 0');
await pool.query('SELECT revision, sheet FROM practice_sheets LIMIT 0');
await pool.query('SELECT user_id, word, color FROM word_marks LIMIT 0');
await pool.query('SELECT bucket FROM auth_throttle LIMIT 0');
const cleanup = setInterval(async () => {
  try {
    await pool.query('DELETE FROM auth_throttle WHERE window_start < UTC_TIMESTAMP()-INTERVAL 1 DAY');
    await pool.query('DELETE FROM sessions WHERE expires_at < UTC_TIMESTAMP()');
  } catch (error) { console.error('Session cleanup failed', error.code); }
}, 3600000);
cleanup.unref();
const app = express();
const allowedOrigins = new Set((process.env.APP_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean));
const isAllowed = (origin, req) =>
  allowedOrigins.has(origin) || origin === req.protocol + '://' + req.get('host');

app.set('trust proxy', proxyHops || false);
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'script-src': ["'self'", 'https://static.cloudflareinsights.com'],
      'connect-src': ["'self'", 'https://cloudflareinsights.com', ...allowedOrigins],
      'media-src': ["'self'", 'https://dict.youdao.com'],
      'upgrade-insecure-requests': secureCookies ? [] : null
    }
  },
  strictTransportSecurity: secureCookies
}));
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const origin = req.get('origin');
  if (origin && !isAllowed(origin, req)) {
    return next(new HttpError(403, 'ORIGIN_DENIED', '此来源无权访问接口。'));
  }
  if (req.get('sec-fetch-site') === 'cross-site' && !allowedOrigins.has(origin)) {
    return next(new HttpError(403, 'ORIGIN_DENIED', '此来源无权访问接口。'));
  }
  if (req.method === 'POST' && !origin && !req.is('application/json') && req.get('X-Zhejiang-Request') !== '1') {
    return next(new HttpError(403, 'ORIGIN_REQUIRED', '此请求缺少来源校验。'));
  }
  next();
});
app.use('/api', cors((req, callback) => callback(null, {
  origin: req.get('origin') ? isAllowed(req.get('origin'), req) : false,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
})));
app.use('/api', rateLimit({
  windowMs: 60_000, limit: 180, standardHeaders: 'draft-8', legacyHeaders: false,
  handler: (_req, _res, next) => next(new HttpError(429, 'RATE_LIMIT', '请求过于频繁，请稍后重试。'))
}));
const { router, requireUser } = auth(pool, {
  secret, secureCookies, usernameKey: users.has('username_key'),
  updatedAt: users.has('updated_at') && !/(?:VIRTUAL|STORED) GENERATED/i.test(users.get('updated_at').extra)
});
app.get('/api/health', async (_req, res) => {
  const [[row]] = await pool.query('SELECT DATABASE() AS db');
  const isolatedTest = process.env.NODE_ENV === 'test' && row.db === 'zhejiang_exam_test';
  res.json({ status: 'ok', database: 'connected', ...(isolatedTest && { isolatedTest: true }) });
});
app.use('/api/auth', express.json({ limit: '8kb' }), router);
app.use(['/api/wordbook', '/api/word-marks', '/api/settings', '/api/practice'], requireUser, (req, _res, next) => {
  const expected = req.get('X-Wordbook-Account');
  if (expected && expected !== req.user.id) {
    return next(new HttpError(409, 'ACCOUNT_CHANGED', '当前登录账号已变更，请重试。'));
  }
  next();
});
app.use('/api/wordbook', wordbook(pool, columns));
app.use('/api/word-marks', wordMarksRouter(pool));
app.use('/api/settings', settingsRouter(pool));
app.use('/api/practice', practiceRouter(pool));
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'NOT_FOUND', '接口不存在。')));
app.use(express.static(fileURLToPath(new URL('../dist/', import.meta.url))));
app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError) {
    return res.status(error.status).json({ error: { code: error.code, message: error.message } });
  }
  if (['entity.parse.failed', 'entity.too.large', 'charset.unsupported', 'encoding.unsupported',
    'request.size.invalid', 'request.aborted'].includes(error.type)) {
    return res.status(error.status).json({ error: { code: 'INVALID_BODY', message: '请求数据无效或过大。' } });
  }
  if (['ER_DATA_TOO_LONG', 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD'].includes(error.code)) {
    return res.status(400).json({ error: {code: 'INVALID_INPUT', message: '字段内容超过数据库限制。'} });
  }
  const unavailable = /^(PROTOCOL_|ECONN|ETIMEDOUT|ENOTFOUND|ER_LOCK_|ER_CON_COUNT_ERROR)/.test(error.code ?? '')
    || /timeout|connection|queue limit/i.test(error.message ?? '');
  console.error('Request failed', error.code ?? error.name);
  res.status(unavailable ? 503 : 500).json({
    error: { code: unavailable ? 'UNAVAILABLE' : 'SERVER_ERROR', message: '服务暂时不可用，请稍后重试。' }
  });
});

const port = Number(process.env.PORT ?? 3000);
const server = app.listen(port, process.env.HOST || '127.0.0.1', () => {
  console.log('Site listening on port ' + server.address().port);
});
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => server.close(() => pool.end()));
}
