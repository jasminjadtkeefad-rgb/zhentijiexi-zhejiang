import { Router, json } from 'express';
import { invalid } from './errors.js';

const colors = new Set(['yellow', 'green', 'blue', 'purple', 'pink']);

export function wordMarksRouter(pool) {
  const router = Router();
  router.get('/', async (req, res) => {
    const [marks] = await pool.execute(
      'SELECT word, color FROM word_marks WHERE user_id=CAST(? AS UNSIGNED)', [req.user.id]);
    res.json({ marks });
  });

  // Update one spelling only. Two devices marking different words never replace each other's lists.
  router.put('/', json({ limit: '2kb' }), async (req, res) => {
    const { word, color } = req.body ?? {};
    if (typeof word !== 'string' || !/^[a-z](?:[a-z.’'-]{0,78}[a-z])?$/i.test(word) ||
        (color !== null && !colors.has(color))) {
      throw invalid('请提供有效的英文单词和标记颜色。');
    }
    const key = word.toLowerCase().replaceAll('’', "'");
    if (color === null) {
      await pool.execute('DELETE FROM word_marks WHERE user_id=CAST(? AS UNSIGNED) AND word=?',
        [req.user.id, key]);
    } else {
      await pool.execute(
        'INSERT INTO word_marks (user_id,word,color) VALUES (?,?,?) ON DUPLICATE KEY UPDATE color=?',
        [req.user.id, key, color, color]);
    }
    res.status(204).end();
  });
  return router;
}
