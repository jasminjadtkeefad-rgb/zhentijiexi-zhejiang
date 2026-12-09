import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const action = process.argv[2] || 'start';
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || major === 23 || (major === 22 && minor < 13)) throw new Error('Use Node 22.13+ LTS or Node 24+.');
const dbKeys = ['DB_HOST','DB_PORT','DB_NAME','DB_USER','DB_PASSWORD','DB_TLS','DB_CA_FILE','DB_SERVER_PUBLIC_KEY_FILE'];
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(DB_|MIGRATION_DB_|TEST_|JWT_SECRET$|PORT$|HOST$|APP_ORIGINS$|NODE_ENV$|TRUST_PROXY_HOPS$|ZHEJIANG_LOCAL_)/i.test(key)));

async function readOptional(path) {
  try { return await readFile(path, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return ''; }
}

function run(program, args, env = cleanEnv) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, {env, stdio:'inherit', windowsHide:false});
    child.on('error', reject);
    child.on('close', (code, signal) => code === 0 ? resolve() : reject(new Error(program + ' ' + args[0] + ' exited with ' + (code ?? signal))));
  });
}

async function dependencies() {
  const lock = await readFile('package-lock.json');
  const fingerprint = createHash('sha256').update(lock).update(process.platform + process.arch + process.versions.modules).digest('hex');
  const stamp = 'node_modules/.zhejiang-lock';
  if (await readOptional(stamp) === fingerprint) return;
  await run(join(process.env.SystemRoot, 'System32', 'cmd.exe'), ['/d', '/c', 'npm.cmd ci']);
  await writeFile(stamp, fingerprint);
}

async function local() {
  const filename = process.argv[3] || '.env';
  const file = parseEnv(filename === '.env' ? await readOptional(filename) : await readFile(filename,'utf8'));
  const settings = {DB_HOST:'127.0.0.1', DB_PORT:'3306', DB_NAME:'zhejiang_exam', DB_USER:'exam_app'};
  for (const key of [...dbKeys, 'JWT_SECRET', 'PORT']) if (file[key]) settings[key] = file[key];
  if (!['localhost','127.0.0.1','::1'].includes(settings.DB_HOST) || file.DB_SOCKET_PATH) {
    throw new Error('The Windows local launcher requires a loopback MySQL host.');
  }
  if (settings.DB_USER !== 'exam_app') throw new Error('Use the local application account exam_app in the Windows launcher.');
  if (action === 'config') {
    const profile = createHash('sha256').update(JSON.stringify([process.cwd(), settings.DB_HOST, settings.DB_PORT,
      settings.DB_NAME, settings.DB_USER])).digest('hex').slice(0,24);
    console.log(JSON.stringify({profile, database:settings.DB_NAME, user:settings.DB_USER,
      hasPassword:Boolean(settings.DB_PASSWORD), hasSecret:Boolean(settings.JWT_SECRET)}));
    return;
  }
  if (!['check','start'].includes(action)) throw new Error('Use site.cmd start, check or test.');
  settings.DB_PASSWORD ||= process.env.ZHEJIANG_LOCAL_PASSWORD;
  settings.JWT_SECRET ||= process.env.ZHEJIANG_LOCAL_JWT;
  if (!settings.DB_PASSWORD || Buffer.byteLength(settings.JWT_SECRET || '') < 32) {
    throw new Error('Use site.cmd to configure the local database password and session key.');
  }
  if (!settings.DB_SERVER_PUBLIC_KEY_FILE && !settings.DB_CA_FILE && settings.DB_TLS !== '1') {
    const candidate = join(process.env.ProgramData, 'MySQL', 'MySQL Server 8.4', 'Data', 'public_key.pem');
    try { await access(candidate); settings.DB_SERVER_PUBLIC_KEY_FILE = candidate; } catch {}
  }
  await dependencies();
  const env = {...cleanEnv, ...settings, HOST:'127.0.0.1', NODE_ENV:'development'};
  console.log('Read-only database check: ' + settings.DB_NAME + ' @ ' + settings.DB_HOST + ':' + settings.DB_PORT);
  await run(process.execPath, ['server/migrate.js','--dry-run'], env);
  await run(process.execPath, ['server/migrate.js','--verify'], env);
  if (action === 'start') {
    await run(process.execPath, ['scripts/build-site.mjs']);
    console.log('Open http://127.0.0.1:' + (settings.PORT || '3000') + '/ after the server starts.');
    await run(process.execPath, ['server/index.js'], env);
  }
}

try {
  if (action === 'test') {
    await dependencies();
    const { acceptance } = await import('./windows-test.mjs');
    await acceptance(run, cleanEnv);
  } else await local();
} catch (error) {
  console.error(error.message);
  if (process.env.GITHUB_ACTIONS === 'true') console.error('::error title=Windows acceptance::' + error.message.replaceAll('%','%25').replaceAll('\r','%0D').replaceAll('\n','%0A'));
  process.exitCode = 1;
}
