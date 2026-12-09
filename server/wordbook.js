import { Router } from 'express';
import { HttpError, invalid } from './errors.js';

const fields = { word: 256, label: 256, lemma: 256, pos: 64, gloss: 8192, zhContext: 65536 };
const projection = 'id, word, label, lemma, pos, gloss, zh_context AS "zhContext", created_at AS "createdAt"';
const missing = () => new HttpError(404, 'WORD_NOT_FOUND', '该单词不在你的单词本中。');

function parseWord(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('单词格式不正确。');
  const record = {};
  for (const [key, max] of Object.entries(fields)) {
    const value = input[key] ?? (key === 'label' ? input.word : '');
    if (typeof value !== 'string' || value.length > max || value.includes('\0')) {
      throw invalid('单词字段格式不正确：' + key);
    }
    record[key] = value.trim();
  }
  record.word = record.word.toLowerCase().replaceAll('’', "'");
  if (!record.word || !record.label) throw invalid('单词和显示名称不能为空。');
  return record;
}

function idFrom(req) {
  const id = req.params.id;
  if (!/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) {
    throw invalid('单词记录编号无效。');
  }
  return id;
}

async function insert(db, userId, word) {
  const { rows: [item] } = await db.query(
    `INSERT INTO wordbook(user_id, word, label, lemma, pos, gloss, zh_context)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (user_id, word) DO NOTHING RETURNING ${projection}`,
    [userId, ...Object.values(word)]
  );
  return item;
}

export function wordbook(pool) {
  const router = Router();
  router.get('/', async (req, res) => {
    const { rows } = await pool.query(
      `SELECT ${projection} FROM wordbook WHERE user_id = $1 ORDER BY id DESC`, [req.user.id]);
    res.json({ items: rows });
  });
  router.post('/', async (req, res) => {
    const word = parseWord(req.body);
    const item = await insert(pool, req.user.id, word);
    if (item) return res.status(201).json({ item });
    const { rows: [existing] } = await pool.query(
      `SELECT ${projection} FROM wordbook WHERE user_id = $1 AND word = $2`, [req.user.id, word.word]);
    if (!existing) throw new HttpError(409, 'WORD_CHANGED', '单词已在其他设备上变更，请重试。');
    res.json({ item: existing });
  });
  router.post('/import', async (req, res) => {
    const { importId, items } = req.body ?? {};
    if (typeof importId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(importId)
        || !Array.isArray(items) || !items.length || items.length > 50000) {
      throw invalid('导入编号或单词列表格式不正确。');
    }
    const records = items.map(parseWord);
    const userId = req.user.id;
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const claim = await db.query(
        `INSERT INTO wordbook_imports(user_id, import_id, added) VALUES ($1, $2, 0)
         ON CONFLICT DO NOTHING RETURNING import_id`, [userId, importId]);
      let added;
      if (claim.rowCount) {
        const result = await db.query(
          `INSERT INTO wordbook(user_id, word, label, lemma, pos, gloss, zh_context)
           SELECT $1, item->>'word', item->>'label', item->>'lemma', item->>'pos',
             item->>'gloss', item->>'zhContext'
           FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS source(item, position)
           ORDER BY position DESC ON CONFLICT (user_id, word) DO NOTHING`,
          [userId, JSON.stringify(records)]);
        added = result.rowCount;
        await db.query('UPDATE wordbook_imports SET added=$3 WHERE user_id=$1 AND import_id=$2',
          [userId, importId, added]);
      } else {
        const { rows: [receipt] } = await db.query(
          'SELECT added FROM wordbook_imports WHERE user_id=$1 AND import_id=$2', [userId, importId]);
        added = receipt.added;
      }
      await db.query('COMMIT');
      res.json({ added, alreadyImported: !claim.rowCount });
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  });
  router.put('/:id', async (req, res) => {
    const word = parseWord(req.body);
    try {
      const { rows: [item] } = await pool.query(
        `UPDATE wordbook SET word=$1, label=$2, lemma=$3, pos=$4, gloss=$5, zh_context=$6
         WHERE id=$7 AND user_id=$8 RETURNING ${projection}`,
        [...Object.values(word), idFrom(req), req.user.id]
      );
      if (!item) throw missing();
      res.json({ item });
    } catch (error) {
      if (error.code === '23505') throw new HttpError(409, 'WORD_EXISTS', '该单词已收藏。');
      throw error;
    }
  });
  router.delete('/:id', async (req, res) => {
    const result = await pool.query('DELETE FROM wordbook WHERE id=$1 AND user_id=$2',
      [idFrom(req), req.user.id]);
    if (!result.rowCount) throw missing();
    res.sendStatus(204);
  });
  return router;
}
