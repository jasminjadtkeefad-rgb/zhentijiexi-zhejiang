import { Router, json } from 'express';
import { invalid } from './errors.js';

export const settingValues = { sidebar: ['collapsed','expanded'], pos: ['on','off'] };

export async function readSettings(db, userId) {
  const [[row]] = await db.execute('SELECT sidebar, pos, revision FROM user_settings WHERE user_id=CAST(? AS UNSIGNED)', [userId]);
  return row ?? { sidebar: null, pos: null, revision: 0 };
}

export function settingsRouter(pool) {
  const router = Router();
  router.get('/', async (req, res) => res.json(await readSettings(pool, req.user.id)));
  // Only the named field is written, so concurrent changes to different preferences compose.
  router.patch('/', json({ limit: '2kb' }), async (req, res) => {
    const { key, value, ifUnset = false } = req.body ?? {};
    if (typeof ifUnset !== 'boolean' || typeof key !== 'string' || !Object.hasOwn(settingValues, key) || !settingValues[key].includes(value)) {
      throw invalid('设置名称或取值无效。');
    }
    const assignment = ifUnset ? `COALESCE(${key},?)` : '?';
    await pool.execute(`INSERT INTO user_settings(user_id, ${key}) VALUES (?, ?)
      ON DUPLICATE KEY UPDATE ${key}=${assignment}, revision=revision+1, updated_at=UTC_TIMESTAMP(3)`, [req.user.id, value, value]);
    res.json(await readSettings(pool, req.user.id));
  });
  return router;
}
