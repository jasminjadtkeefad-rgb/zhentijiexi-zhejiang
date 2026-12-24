import { Router, json } from 'express';
import { transaction } from './db.js';
import { HttpError, invalid } from './errors.js';
import { nextReview, ratings, validReview } from '../review.js';

const missing = () => new HttpError(404, 'WORD_NOT_FOUND', '该单词不在你的单词本中。');
const duplicate = () => new HttpError(409, 'WORD_EXISTS', '该单词已收藏。');
const canonical = word => word.trim().toLowerCase().replaceAll('’', "'");

export function parseWord(input, limits) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('单词格式不正确。');
  const record = {};
  for (const [key, limit] of Object.entries(limits)) {
    const value = input[key] ?? (key === 'label' ? input.word : '');
    if (typeof value !== 'string' || value.length > limit || value.includes('\0')) {
      throw invalid('单词字段格式不正确：' + key);
    }
    record[key] = value.trim();
  }
  record.word = canonical(record.word);
  if (!record.word || !record.label || record.word.length > limits.word) {
    throw invalid('单词和显示名称不能为空，且须符合字段长度。');
  }
  return record;
}

function parseEntry(input, limits) {
  const entry = parseWord(input, limits);
  const { sourceSentence, sourceOffset } = input;
  if (sourceSentence == null && sourceOffset == null) return entry;
  if (typeof sourceSentence !== 'string' || sourceSentence.length > 4096 || sourceSentence.includes('\0') ||
      !Number.isInteger(sourceOffset) || sourceOffset < 0 ||
      sourceSentence.slice(sourceOffset, sourceOffset + entry.label.length).toLowerCase() !== entry.label.toLowerCase()) {
    throw invalid('原句或单词位置不正确。');
  }
  return { ...entry, sourceSentence, sourceOffset };
}

function importEntry(input, limits) {
  const entry = parseEntry(input, limits);
  entry.starred = input.starred === true;
  if (validReview(input)) {
    const due = new Date(input.nextReviewAt);
    if (due.getUTCFullYear() >= 1000 && due.getTime() <= Date.now() + 31 * 86400000) {
      Object.assign(entry, {
        rating: input.rating, reviewCount: input.reviewCount, reviewStage: input.reviewStage, nextReviewAt: due
      });
    }
  }
  return entry;
}

function idFrom(req) {
  const id = req.params.id;
  if (!/^[1-9][0-9]{0,19}$/.test(id) || BigInt(id) > 18446744073709551615n) {
    throw invalid('单词记录编号无效。');
  }
  return id;
}

export async function insertWords(db, userId, words, { definition, partOfSpeech }, createdAt = new Date()) {
  const columns = `user_id, word, label, lemma, ${partOfSpeech}, ${definition}, zh_context, created_at,
    source_sentence, source_offset, starred, review_rating, review_stage, review_count, next_review_at`;
  const rows = words.map(w => [
    userId, w.word, w.label, w.lemma, w.pos, w.gloss, w.zhContext, createdAt,
    w.sourceSentence ?? null, w.sourceOffset ?? null, w.starred ? 1 : 0, w.rating ?? null,
    w.reviewStage ?? 0, w.reviewCount ?? 0, w.nextReviewAt ?? null
  ]);
  const placeholders = rows.map(row => '(' + row.map(() => '?').join(', ') + ')').join(', ');
  const values = rows.flat();
  await db.execute(`INSERT INTO wordbook_items(${columns}) VALUES ${placeholders}`, values);
}

export function wordbook(pool, { definition, partOfSpeech, limits }) {
  const router = Router();
  const projection = `CAST(id AS CHAR) AS id, word, COALESCE(NULLIF(label, ''), word) AS label,
    lemma, COALESCE(${partOfSpeech}, '') AS pos, COALESCE(${definition}, '') AS gloss,
    COALESCE(zh_context, '') AS zhContext, created_at AS createdAt,
    source_sentence AS sourceSentence, source_offset AS sourceOffset, starred,
    review_rating AS rating, review_stage AS reviewStage, review_count AS reviewCount, next_review_at AS nextReviewAt`;
  const scope = 'id=CAST(? AS UNSIGNED) AND user_id=CAST(? AS UNSIGNED)';
  const format = item => ({ ...item, word: canonical(item.word), starred: Boolean(item.starred) });
  async function readItem(db, id, userId) {
    const [[item]] = await db.execute(`SELECT ${projection} FROM wordbook_items WHERE ${scope}`, [id, userId]);
    if (!item) throw missing();
    return format(item);
  }
  const columns = { definition, partOfSpeech };
  const sameWord = "CAST(LOWER(REPLACE(TRIM(word), '’', CHAR(39))) AS BINARY) = CAST(? AS BINARY)";

  // Serializes writes for each account, including on older schemas without a vocabulary uniqueness index.
  function mutate(userId, action) {
    return transaction(pool, async db => {
      const [[owner]] = await db.execute('SELECT id FROM users WHERE id = CAST(? AS UNSIGNED) FOR UPDATE', [userId]);
      if (!owner) throw new HttpError(401, 'AUTH_REQUIRED', '请先登录。');
      return action(db);
    });
  }

  async function findWord(db, userId, word) {
    const [[item]] = await db.execute(
      `SELECT ${projection} FROM wordbook_items WHERE user_id=CAST(? AS UNSIGNED)
       AND ${sameWord} ORDER BY id DESC LIMIT 1`, [userId, word]);
    return item && format(item);
  }


  router.get('/', async (req, res) => {
    const [items] = await pool.execute(
      `SELECT ${projection} FROM wordbook_items WHERE user_id=CAST(? AS UNSIGNED) ORDER BY id DESC`, [req.user.id]);
    res.json({ items: items.map(format) });
  });

  router.post('/', json({ limit: '400kb' }), async (req, res) => {
    const word = parseEntry(req.body, limits);
    const userId = req.user.id;
    try {
      const result = await mutate(userId, async db => {
        const existing = await findWord(db, userId, word.word);
        if (existing) return { item: existing, status: 200 };
        await insertWords(db, userId, [word], columns);
        const [[item]] = await db.query(`SELECT ${projection} FROM wordbook_items WHERE id=LAST_INSERT_ID()`);
        return { item: format(item), status: 201 };
      });
      res.status(result.status).json({ item: result.item });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') throw duplicate();
      throw error;
    }
  });

  router.post('/import', json({ limit: '8mb' }), async (req, res) => {
    const { importId, items } = req.body ?? {};
    if (typeof importId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(importId)
        || !Array.isArray(items) || !items.length || items.length > 50000) {
      throw invalid('导入编号或单词列表格式不正确。');
    }
    const records = items.map(item => importEntry(item, limits));
    const userId = req.user.id;
    try {
      const result = await mutate(userId, async db => {
        const [[receipt]] = await db.execute(
          'SELECT added FROM wordbook_imports WHERE user_id=CAST(? AS UNSIGNED) AND import_id=?', [userId, importId]);
        if (receipt) return { added: receipt.added, alreadyImported: true };

        const [existing] = await db.execute('SELECT word FROM wordbook_items WHERE user_id=CAST(? AS UNSIGNED)', [userId]);
        const seen = new Set(existing.map(row => canonical(row.word)));
        const pending = [];
        for (const record of records) {
          if (seen.has(record.word)) continue;
          seen.add(record.word);
          pending.push(record);
        }
        pending.reverse();
        for (let offset = 0; offset < pending.length; offset += 100) {
          await insertWords(db, userId, pending.slice(offset, offset + 100), columns);
        }
        await db.execute('INSERT INTO wordbook_imports(user_id, import_id, added) VALUES (?, ?, ?)',
          [userId, importId, pending.length]);
        return { added: pending.length, alreadyImported: false };
      });
      res.json(result);
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') throw duplicate();
      throw error;
    }
  });

  router.patch('/:id', json({ limit: '2kb' }), async (req, res) => {
    const id = idFrom(req);
    const userId = req.user.id;
    const { rating, reviewCount, word, starred } = req.body ?? {};
    const marking = typeof starred === 'boolean' && rating === undefined;
    const grading = starred === undefined && typeof rating === 'string' && Object.hasOwn(ratings, rating);
    if ((!marking && !grading) || typeof word !== 'string' || !Number.isSafeInteger(reviewCount) || reviewCount < 0) {
      throw invalid('请提供单词、当前学习次数和有效的学习标记。');
    }
    const item = await mutate(userId, async db => {
      const current = await readItem(db, id, userId);
      if (current.reviewCount !== reviewCount || current.word !== word) {
        throw new HttpError(409, 'REVIEW_CHANGED', '这张词卡已更新，请同步后继续学习。');
      }
      if (marking) {
        await db.execute(`UPDATE wordbook_items SET starred=? WHERE ${scope}`, [starred, id, userId]);
      } else {
        const next = nextReview(current, rating);
        await db.execute(
          `UPDATE wordbook_items SET review_rating=?, review_stage=?, review_count=?, next_review_at=?
           WHERE ${scope}`, [rating, next.reviewStage, next.reviewCount, new Date(next.nextReviewAt), id, userId]);
      }
      return readItem(db, id, userId);
    });
    res.json({ item });
  });

  router.put('/:id', json({ limit: '400kb' }), async (req, res) => {
    const id = idFrom(req);
    const word = parseEntry(req.body, limits);
    const userId = req.user.id;
    try {
      const item = await mutate(userId, async db => {
        const own = await readItem(db, id, userId);
        const existing = await findWord(db, userId, word.word);
        if (existing && existing.id !== id) throw duplicate();
        const renamed = own.word !== word.word;
        const keepSource = !renamed && word.label === own.label && !word.sourceSentence;
        const reset = renamed ? ', starred=0, review_rating=NULL, review_stage=0, review_count=0, next_review_at=NULL' : '';
        await db.execute(
          `UPDATE wordbook_items SET word=?, label=?, lemma=?, ${partOfSpeech}=?, ${definition}=?, zh_context=?,
           source_sentence=?, source_offset=?${reset} WHERE ${scope}`,
          [word.word, word.label, word.lemma, word.pos, word.gloss, word.zhContext,
            keepSource ? own.sourceSentence : word.sourceSentence ?? null,
            keepSource ? own.sourceOffset : word.sourceOffset ?? null, id, userId]);
        return readItem(db, id, userId);
      });
      res.json({ item });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') throw duplicate();
      throw error;
    }
  });

  router.delete('/:id', async (req, res) => {
    const id = idFrom(req);
    const userId = req.user.id;
    await mutate(userId, async db => {
      const [result] = await db.execute(
        'DELETE FROM wordbook_items WHERE id=CAST(? AS UNSIGNED) AND user_id=CAST(? AS UNSIGNED)', [id, userId]);
      if (!result.affectedRows) throw missing();
    });
    res.sendStatus(204);
  });
  return router;
}
