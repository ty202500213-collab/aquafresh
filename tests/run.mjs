// Runs the AquaFresh test suites against a separate test database.
//
//   node tests/run.mjs            all suites (about 30 minutes)
//   node tests/run.mjs api pages  only the ones named
//
// Suites: api (420 server checks), pages (every page for every account), flows (click-through of
// a full day), buttons (presses every safe button), paging (pagination).
//
// Your real `water_station` database is never touched: the tests use `water_station_test`, which is
// wiped and refilled with the sample data before each group of suites. Needs XAMPP MySQL running,
// PHP at C:\xampp\php, Node 22+ and Google Chrome.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = path.join(HERE, 'output');
const TEST_DB = 'water_station_test';
const MYSQL = process.env.MYSQL || 'C:/xampp/mysql/bin/mysql.exe';
const PHP = process.env.PHP || 'C:/xampp/php/php.exe';
const DB_PORT = process.env.DB_PORT || '3306';
// API2: a second PHP server on the same test database, so the api suite can send two requests that
// really run at the same time (one PHP built-in server handles one request at a time).
const API_PORT = 8099, API2_PORT = 8098, SITE_PORT = 5199;
const SMS_LOG_DIR = path.join(OUT, 'sms'); // texts are written here instead of being sent
const UPLOAD_DIR = path.join(OUT, 'uploads'); // photos the tests upload
const env = {
  ...process.env,
  API: `http://127.0.0.1:${API_PORT}`,
  API2: `http://127.0.0.1:${API2_PORT}`,
  SITE: `http://127.0.0.1:${SITE_PORT}`,
  SMS_LOG_DIR,
  UPLOAD_DIR,
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- test database ---------------------------------------------------------------------------
// schema.sql creates `water_station`; rename it so the import can only ever create the test DB.
function resetTestDb() {
  const sql = fs.readFileSync(path.join(ROOT, 'database/schema.sql'), 'utf8').replace(/\bwater_station\b/g, TEST_DB);
  if (/\bwater_station\b(?!_test)/.test(sql) || !sql.includes(`DROP DATABASE IF EXISTS ${TEST_DB};`)) {
    throw new Error('Safety stop: could not point schema.sql at the test database.');
  }
  const r = spawnSync(MYSQL, ['-uroot', '-h127.0.0.1', `-P${DB_PORT}`], { input: sql, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('Could not load the test database. Is MySQL running in XAMPP?\n' + (r.stderr || r.error));
}

// ---- servers -----------------------------------------------------------------------------------
const procs = [];
function start(cmd, args, opts) {
  const p = spawn(cmd, args, { stdio: 'ignore', windowsHide: true, ...opts });
  procs.push(p);
  return p;
}
async function waitFor(url, what) {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(url)).ok) return; } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error(`${what} did not start (${url}). Is port ${new URL(url).port} already in use?`);
}
function stopAll() {
  for (const p of procs) {
    if (p.exitCode !== null) continue;
    if (process.platform === 'win32') spawnSync('taskkill', ['/T', '/F', '/PID', String(p.pid)], { stdio: 'ignore' });
    else p.kill();
  }
}
process.on('SIGINT', () => { stopAll(); process.exit(130); });

// ---- suites ------------------------------------------------------------------------------------
function run(file, args = []) {
  console.log(`\n▶ ${file} ${args.join(' ')}`);
  const r = spawnSync(process.execPath, [path.join(HERE, file), ...args], { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const out = (r.stdout || '') + (r.stderr || '');
  fs.writeFileSync(path.join(OUT, file.replace('.test.mjs', '.log')), out);
  return out;
}
const results = [];
function report(name, out, passed) {
  const summary = out.split('\n').filter((l) => /====|passed|PROBLEMS|No problems|FAILED|FAIL |^ - |Pages|CRASH/.test(l)).slice(0, 25).join('\n');
  console.log(summary || out.slice(-1500));
  results.push({ name, passed });
}

const wanted = process.argv.slice(2);
const want = (s) => !wanted.length || wanted.includes(s);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

try {
  resetTestDb();
  console.log(`Test database ${TEST_DB} ready.`);
  for (const port of [API_PORT, API2_PORT]) {
    start(PHP, ['-S', `127.0.0.1:${port}`, '-t', 'backend/public', 'backend/public/index.php'], {
      cwd: ROOT,
      env: { ...process.env, DB_NAME: TEST_DB, DB_PORT, UPLOAD_DIR, SMS_LOG_DIR, SMS_DRIVER: 'log' },
    });
  }
  start(`npx vite --port ${SITE_PORT} --strictPort`, [], {
    cwd: path.join(ROOT, 'frontend'), env: { ...process.env, API_URL: env.API }, shell: true,
  });
  await waitFor(`${env.API}/api/health`, 'The PHP API');
  await waitFor(`${env.API2}/api/health`, 'The second PHP API');
  await waitFor(env.SITE, 'The Vite site');
  console.log('Servers up.');

  // Group 1: server checks, then every page (pages reuses the data the api suite created).
  if (want('api') || want('pages')) {
    resetTestDb();
    const out = run('api.test.mjs');
    report('api', out, /==== \d+ passed, 0 failed/.test(out));
    if (want('pages')) {
      const [, email, pw] = out.match(/APPLICANT (\S+) (\S+)/) || [];
      const pages = run('pages.test.mjs', [path.join(OUT, 'pages'), email || '', pw || '']);
      report('pages', pages, /No problems found/.test(pages));
    }
  }
  // Group 2: click-through of a whole day, then every button (buttons reuses that day's data).
  if (want('flows') || want('buttons')) {
    resetTestDb();
    const out = run('flows.test.mjs', [path.join(OUT, 'flows')]);
    report('flows', out, /==== \d+ steps passed, 0 problems/.test(out));
    if (want('buttons')) {
      const customer = (out.match(/log in again with the new password → (\S+)/) || [])[1] || '';
      const btn = run('buttons.test.mjs', [path.join(OUT, 'buttons'), customer]);
      report('buttons', btn, /No problems found/.test(btn));
    }
  }
  if (want('paging')) {
    resetTestDb();
    const out = run('paging.test.mjs', [path.join(OUT, 'paging')]);
    report('paging', out, /ALL PASSED/.test(out));
  }
} catch (e) {
  console.error('\n' + e.message);
  results.push({ name: 'setup', passed: false });
} finally {
  stopAll();
}

console.log('\n================ RESULT ================');
for (const r of results) console.log(`${r.passed ? 'PASS' : 'FAIL'}  ${r.name}`);
console.log(`Logs and screenshots: ${OUT}`);
process.exit(results.every((r) => r.passed) ? 0 : 1);
