import { connect } from './db.js';
import { planSchema, verifySchema } from './migrations.js';

const args = process.argv.slice(2);
const mode = args[0] ?? '--dry-run';
if (args.length > 1 || !['--dry-run','--apply','--verify'].includes(mode)) throw new Error('Use --dry-run, --apply or --verify');
const pool = connect({ migration: mode === '--apply' });
let db;
let locked = false;
let readOnly = false;
try {
  db = await pool.getConnection();
  if (mode !== '--apply') {
    await db.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    readOnly = true;
  }
  if (mode === '--verify') {
    await verifySchema(db);
    console.log('Schema and ownership verified');
  } else {
    if (mode === '--apply') {
      const [[lock]] = await db.query("SELECT GET_LOCK(SHA2(CONCAT(DATABASE(), ':schema'), 256), 20) AS acquired");
      if (Number(lock.acquired) !== 1) throw new Error('Another migration is running');
      locked = true;
    }
    const plan = await planSchema(db);
    if (mode === '--dry-run') {
      console.log(plan.length ? plan.join(';\n\n') : 'No pending schema changes');
    } else {
      for (const statement of plan) await db.query(statement);
      await verifySchema(db);
      console.log('MySQL schema ready; applied ' + plan.length + ' statements');
    }
  }
} finally {
  try {
    if (readOnly) await db.rollback();
    if (locked) await db.query("DO RELEASE_LOCK(SHA2(CONCAT(DATABASE(), ':schema'), 256))");
  } finally {
    db?.release();
    await pool.end();
  }
}
