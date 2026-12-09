import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import { connect } from './db.js';
import { auth } from './auth.js';
import { wordbook } from './wordbook.js';
import { HttpError } from './errors.js';

const secret = process.env.JWT_SECRET;
if (Buffer.byteLength(secret ?? '') < 32) throw new Error('JWT_SECRET must be at least 32 bytes');
const secureCookies = process.env.NODE_ENV === 'production';
const proxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
if (!Number.isInteger(proxyHops) || proxyHops < 0) throw new Error('Invalid TRUST_PROXY_HOPS');

const pool = connect();
await pool.query('SELECT 1 FROM wordbook_imports LIMIT 0');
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
app.get('/api/health', async (_req, res) => {
  await pool.query('SELECT 1 FROM wordbook_imports LIMIT 0');
  res.set('Cache-Control', 'no-store').json({ status: 'ok' });
});
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const origin = req.get('origin');
  if (origin && !isAllowed(origin, req)) {
    return next(new HttpError(403, 'ORIGIN_DENIED', '此来源无权访问接口。'));
  }
  if (req.get('sec-fetch-site') === 'cross-site' && !allowedOrigins.has(origin)) {
    return next(new HttpError(403, 'ORIGIN_DENIED', '此来源无权访问接口。'));
  }
  next();
});
app.use('/api', cors((req, callback) => callback(null, {
  origin: req.get('origin') ? isAllowed(req.get('origin'), req) : false,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']
})));
app.use('/api', rateLimit({
  windowMs: 60_000, limit: 180, standardHeaders: 'draft-8', legacyHeaders: false,
  handler: (_req, _res, next) => next(new HttpError(429, 'RATE_LIMIT', '请求过于频繁，请稍后重试。'))
}));
app.post('/api/wordbook/import', express.json({ limit: '8mb' }));
app.use('/api', express.json({ limit: '128kb' }));
const { router, requireUser } = auth(pool, { secret, secureCookies });
app.use('/api/auth', router);
app.use('/api/wordbook', requireUser, (req, _res, next) => {
  const expected = req.get('X-Wordbook-Account');
  if (expected && expected !== req.user.id) {
    return next(new HttpError(409, 'ACCOUNT_CHANGED', '当前登录账号已变更，请重试。'));
  }
  next();
}, wordbook(pool));
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'NOT_FOUND', '接口不存在。')));
app.use(express.static(fileURLToPath(new URL('../dist/', import.meta.url))));
app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError) {
    return res.status(error.status).json({ error: { code: error.code, message: error.message } });
  }
  if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
    return res.status(error.status).json({ error: { code: 'INVALID_BODY', message: '请求数据无效或过大。' } });
  }
  const unavailable = /^(08|53|57)/.test(error.code ?? '') || /timeout|connection/i.test(error.message ?? '');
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
