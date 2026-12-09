import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, open, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import mysql from 'mysql2/promise';

async function unusedPort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

function mysqlBin(env) {
  const candidates = [env.MYSQL_BIN, join(env.ProgramFiles, 'MySQL','MySQL Server 8.4','bin'),
    ...(env.Path || env.PATH || '').split(';')].filter(Boolean);
  for (const bin of candidates) {
    const executable = join(bin, 'mysqld.exe');
    if (existsSync(executable) && /Ver 8\.4\./.test(execFileSync(executable,['--no-defaults','--version'],{encoding:'utf8'}))) return executable;
  }
  throw new Error('Set MYSQL_BIN to the bin directory of your existing MySQL Server 8.4 installation.');
}

async function checkNormalStart(config, env) {
  const launcher = spawn('powershell.exe',['-NoProfile','-ExecutionPolicy','RemoteSigned','-File',
    'scripts/windows.ps1','start','-ConfigFile',config], {env,stdio:['ignore','pipe','inherit']});
  const exit = once(launcher,'exit');
  try {
    const port = await Promise.race([
      (async () => {
        let output = '';
        for await (const chunk of launcher.stdout) {
          output = (output + chunk).slice(-1024);
          const match = /Site listening on port (\d+)\r?\n/.exec(output);
          if (match) return match[1];
        }
        throw new Error('Local start exited before readiness.');
      })(),
      delay(60000, null, {ref:false}).then(() => { throw new Error('Local start timed out.'); })
    ]);
    const url = 'http://127.0.0.1:' + port;
    const response = await fetch(url + '/api/health',{signal:AbortSignal.timeout(5000)});
    const health = await response.json();
    if (!response.ok || health.database !== 'connected' || health.isolatedTest || !(await fetch(url)).ok) {
      throw new Error('Normal Windows startup failed the homepage or health check.');
    }
  } finally {
    if (launcher.exitCode === null) {
      execFileSync('taskkill.exe',['/PID',String(launcher.pid),'/T','/F'],{stdio:'ignore'});
    }
    await exit;
  }
}

async function waitForDatabase(child, options, publicKey) {
  let reason = 'starting';
  for (let i = 0; i < 120 && child.exitCode === null; i++) {
    try {
      const conn = await mysql.createConnection({...options, serverPublicKey:await readFile(publicKey), connectTimeout:1000});
      try {
        const [[row]] = await conn.query('SELECT DATABASE() AS db, VERSION() AS version');
        if (row.db === 'zhejiang_exam_test' && row.version.startsWith('8.4.')) return;
      } finally { await conn.end(); }
    } catch (error) { reason = error.code || error.name; }
    await delay(500);
  }
  throw new Error('Temporary MySQL did not become ready (' + reason + ', process status ' + child.exitCode + ').');
}

export async function acceptance(run, env) {
  const mysqld = mysqlBin(env);
  const chrome = [env.CHROMIUM_PATH,
    join(env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
    join(env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
    join(env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe')].find(path => path && existsSync(path));
  if (!chrome) throw new Error('Set CHROMIUM_PATH to an installed Edge or Chrome executable.');
  const dir = await mkdtemp(join(tmpdir(), 'zhejiang-exam-test-'));
  const data = join(dir, 'data');
  const init = join(dir, 'init.sql');
  const key = join(data, 'public_key.pem');
  const secret = () => randomBytes(30).toString('hex');
  const rootPassword = secret(), appPassword = secret(), migrationPassword = secret();
  const port = await unusedPort();
  const options = {host:'127.0.0.1', port, database:'zhejiang_exam_test'};
  const runtime = {...env, DB_HOST:options.host, DB_PORT:String(port), DB_NAME:options.database,
    DB_USER:'exam_app', DB_PASSWORD:appPassword, DB_SERVER_PUBLIC_KEY_FILE:key, JWT_SECRET:secret(), NODE_ENV:'test', HOST:options.host};
  const admin = {...runtime, MIGRATION_DB_USER:'exam_migrator', MIGRATION_DB_PASSWORD:migrationPassword};
  const flags = ['--no-defaults', '--basedir=' + dirname(dirname(mysqld)), '--datadir=' + data, '--console'];
  let database, app, databaseExit, appExit, log;
  try {
    const sid = execFileSync('whoami.exe',['/user','/fo','csv','/nh'],{encoding:'utf8'}).match(/S-1-[0-9-]+/i)?.[0];
    if (!sid) throw new Error('Cannot identify the current Windows user.');
    await run('icacls.exe',[dir, '/inheritance:r', '/grant:r', '*' + sid + ':(OI)(CI)F'],env);
    log = await open(join(dir,'mysql.log'),'wx');
    const redirected = {env, stdio:['ignore',log.fd,log.fd], windowsHide:true};
    const initialize = spawn(mysqld,[...flags,'--initialize'],redirected);
    if ((await once(initialize,'exit'))[0] !== 0) throw new Error('Cannot initialize the temporary MySQL data directory.');
    await writeFile(init, [
      "ALTER USER 'root'@'localhost' IDENTIFIED BY '" + rootPassword + "';",
      'CREATE DATABASE zhejiang_exam_test CHARACTER SET utf8mb4;',
      "CREATE USER 'exam_app'@'127.0.0.1' IDENTIFIED BY '" + appPassword + "';",
      "CREATE USER 'exam_migrator'@'127.0.0.1' IDENTIFIED BY '" + migrationPassword + "';",
      "GRANT SELECT, INSERT, UPDATE, DELETE ON zhejiang_exam_test.* TO 'exam_app'@'127.0.0.1';",
      "GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES ON zhejiang_exam_test.* TO 'exam_migrator'@'127.0.0.1';"
    ].join('\n') + '\n', {flag:'wx'});
    database = spawn(mysqld,[...flags,'--bind-address=127.0.0.1','--port='+port,'--mysqlx=OFF','--skip-log-bin','--init-file='+init],redirected);
    databaseExit = once(database,'exit');
    await waitForDatabase(database,{...options,user:'exam_app',password:appPassword},key);
    await unlink(init);
    console.log('Acceptance uses a separate MySQL 8.4 process on port ' + port + ' and zhejiang_exam_test.');
    await run(process.execPath, ['scripts/check.mjs'], env);
    await run(process.execPath, ['scripts/build-site.mjs'], env);
    await run(process.execPath, ['server/migrate.js','--dry-run'], runtime);
    await run(process.execPath, ['server/migrate.js','--apply'], admin);
    await run(process.execPath, ['server/migrate.js','--verify'], runtime);
    const config = join(dir,'local.env');
    await writeFile(config, ['PORT=0','DB_HOST=127.0.0.1','DB_PORT='+port,'DB_NAME=zhejiang_exam_test','DB_USER=exam_app',
      'DB_PASSWORD='+appPassword,'DB_SERVER_PUBLIC_KEY_FILE="'+key+'"'].join('\n'),{flag:'wx'});
    const check = () => run('powershell.exe',['-NoProfile','-ExecutionPolicy','RemoteSigned','-File',
      'scripts/windows.ps1','check','-ConfigFile',config],{...env,LOCALAPPDATA:dir});
    await check();
    const profiles = join(dir,'ZhejiangExam');
    const jwtFile = join(profiles,(await readdir(profiles))[0],'jwt.dpapi');
    const encrypted = await readFile(jwtFile,'utf8');
    await check();
    if (!encrypted || await readFile(jwtFile,'utf8') !== encrypted) throw new Error('Local session key changed.');
    await checkNormalStart(config,{...env,LOCALAPPDATA:dir});
    await run(process.execPath, ['--test','tests/api.test.js'], runtime);
    app = spawn(process.execPath, ['server/index.js'], {env:{...runtime, PORT:'0'},stdio:['ignore','pipe','inherit']});
    appExit = once(app,'exit');
    const line = await Promise.race([once(app.stdout,'data').then(([data]) => String(data)),
      appExit.then(() => { throw new Error('The test server exited before startup.'); })]);
    const assigned = line.match(/listening on port (\d+)/)?.[1];
    if (!assigned) throw new Error('Missing test server port.');
    await run(process.execPath,['tests/browser.mjs'],{...env,TEST_URL:'http://127.0.0.1:'+assigned,CHROMIUM_PATH:chrome});
  } finally {
    if (app && app.exitCode === null) { app.kill(); await appExit; }
    if (database && database.exitCode === null) {
      try {
        const conn = await mysql.createConnection({...options, user:'root',password:rootPassword,serverPublicKey:await readFile(key),connectTimeout:2000});
        try { await conn.query('SHUTDOWN'); } finally { conn.destroy(); }
      } catch {}
      if (!await Promise.race([databaseExit.then(()=>true),delay(5000,false,{ref:false})])) database.kill();
      await databaseExit;
    }
    await log?.close();
    await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:300});
  }
}
