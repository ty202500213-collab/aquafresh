// Opens every page for every role in headless Chrome (via the DevTools protocol) and records problems.
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const SITE = process.env.SITE || 'http://127.0.0.1:5199';
const API = process.env.API || 'http://127.0.0.1:8099';
const OUT = process.argv[2];
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
fs.mkdirSync(OUT + '/shots', { recursive: true });

const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=9333', `--user-data-dir=${OUT}/profile`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ver;
for (let i = 0; i < 50 && !ver; i++) { try { ver = await (await fetch('http://127.0.0.1:9333/json/version')).json(); } catch { await sleep(200); } }

const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let seq = 0; const pending = new Map(); const listeners = new Set();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); }
  else for (const l of listeners) l(m);
});
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, sessionId })); });

// ---- API helper to set up extra trips (planned + on the way) so every driver view has data
async function apiLogin(login) {
  const r = await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login, password: 'password123' }) });
  const c = r.headers.getSetCookie()[0].split(';')[0];
  return (m, p, b) => fetch(API + p, { method: m, headers: { cookie: c, 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }).then((x) => x.json());
}
const a1 = await apiLogin('admin1@aquafresh.test');
const today = (await (await fetch(API + '/api/health')).json()).time.slice(0, 10);
const planned = await a1('POST', '/api/admin/trips', { branch_id: 1, trip_date: today, truck_name: 'UI-PLANNED', gallons_capacity: 50, driver_id: 4, helper_ids: [5], order_ids: [1] });
const moving = await a1('POST', '/api/admin/trips', { branch_id: 1, trip_date: today, truck_name: 'UI-MOVING', gallons_capacity: 50, driver_id: 4, order_ids: [2] });
await a1('POST', `/api/admin/trips/${moving.trip.id}/start`);
const tP = planned.trip.id, tM = moving.trip.id;

// Records the api suite made: looked up, not guessed from how many rows it happened to create.
const listOf = async (login, path, key) => ((await (await apiLogin(login))('GET', path))[key] || []).map((x) => x.id);
const mOrders = await listOf('admin2@aquafresh.test', '/api/admin/orders', 'orders');    // Manicahan orders, newest first
const mTrips = await listOf('admin2@aquafresh.test', '/api/admin/trips', 'trips');       // Manicahan trips
const d1Trips = await listOf('driver1@aquafresh.test', '/api/driver/trips', 'trips');
const d2Trips = await listOf('driver2@aquafresh.test', '/api/driver/trips', 'trips');
const benOrders = await listOf('ben@example.test', '/api/orders', 'orders');
const carlaOrders = await listOf('carla@example.test', '/api/orders', 'orders');
console.log('looked-up ids', JSON.stringify({ mOrders: mOrders.slice(0, 2), mTrips: mTrips.slice(0, 2), d1Trips, d2Trips, benOrders: benOrders.slice(0, 2), carlaOrders: carlaOrders.slice(0, 2) }));
for (const [what, ids] of Object.entries({ mOrders, mTrips, d1Trips, d2Trips, benOrders, carlaOrders })) {
  if (!ids.length) throw new Error(`No ${what} found: the api suite must run first`);
}
const mOrder = mOrders[0], mTrip = mTrips[0];
const d1Other = d1Trips.find((id) => id !== tP && id !== tM) ?? d1Trips[0];

const adminPages = ['', 'orders', 'orders/6', 'orders/12', 'orders/13', 'new-order', 'pos', 'trips', 'trips/3', `trips/${tP}`, `trips/${tM}`, 'remittances',
  'dispatch', 'cash-closing', 'audit', 'applications', 'inventory', 'customers', 'staff', 'reports', 'feedback', 'branches', 'products', 'account'];
const roles = [
  { login: 'owner@aquafresh.test', pages: adminPages },
  { login: 'admin1@aquafresh.test', pages: adminPages },
  { login: 'cashier1@aquafresh.test', pages: adminPages },
  { login: 'admin2@aquafresh.test', pages: adminPages.map((p) => p.replace(/^trips\/\d+$/, `trips/${mTrip}`).replace(/^orders\/\d+$/, `orders/${mOrder}`)) },
  { login: 'cashier2@aquafresh.test', pages: ['', 'orders', 'orders/3', 'trips', `trips/${mTrip}`, 'dispatch', 'inventory', 'reports', 'account'] },
  { login: 'driver1@aquafresh.test', pages: ['', 'trip/3', `trip/${tP}`, `trip/${tM}`, `trip/${d1Other}`] },
  { login: 'driver2@aquafresh.test', pages: ['', `trip/${d2Trips[0]}`] },
  { login: 'qa-applicant', pages: [''] }, // approved applicant (delivery staff) — filled below
  { login: 'rosa@example.test', pages: ['', 'checkout', 'orders', 'orders/1', 'orders/5', 'addresses', 'account', 'notifications'] },
  { login: 'ben@example.test', pages: ['', 'checkout', 'orders', ...benOrders.slice(0, 2).map((id) => `orders/${id}`), 'addresses', 'account', 'notifications'] },
  { login: 'carla@example.test', pages: ['', 'checkout', 'orders', 'orders/3', `orders/${carlaOrders[0]}`, 'addresses', 'account', 'notifications'] },
  { login: null, pages: ['', 'login', 'signup'] },
];
const applicant = process.argv[3];
const applicantPw = process.argv[4] || 'password123';
const pwFor = (login) => (login === applicant ? applicantPw : 'password123');
roles.find((r) => r.login === 'qa-applicant').login = applicant;

const problems = [];
let pagesChecked = 0;

for (const role of roles) {
  const { browserContextId } = await send('Target.createBrowserContext');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  let cur = []; // events for the current page
  const onEvt = (m) => {
    if (m.sessionId !== sessionId) return;
    if (m.method === 'Runtime.exceptionThrown') cur.push('JS exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0]);
    if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) cur.push(`console.${m.params.type}: ` + m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200));
    if (m.method === 'Network.responseReceived' && m.params.response.url.includes('/api/') && m.params.response.status >= 400) cur.push(`API ${m.params.response.status} ${m.params.response.url.replace(SITE, '')}`);
    if (m.method === 'Network.loadingFailed' && !m.params.canceled) cur.push('network failed: ' + m.params.errorText);
  };
  listeners.add(onEvt);
  await S('Runtime.enable'); await S('Network.enable'); await S('Page.enable');
  const evalJs = async (expr) => (await S('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
  const who = role.login || 'guest';

  await S('Page.navigate', { url: SITE + '/#/' }); await sleep(1500);
  if (role.login) {
    if (role.login === 'rosa@example.test' || role.login === 'admin1@aquafresh.test' || role.login === 'driver1@aquafresh.test') {
      // Log in through the real form
      await S('Page.navigate', { url: SITE + '/#/login' }); await sleep(1200);
      await evalJs(`document.querySelector('input[autocomplete="username"]').focus()`);
      await S('Input.insertText', { text: role.login });
      await evalJs(`document.querySelector('input[autocomplete="current-password"]').focus()`);
      await S('Input.insertText', { text: pwFor(role.login) });
      await evalJs(`document.querySelector('form button[type="submit"]').click()`);
      await sleep(2000);
      const ok = await evalJs(`fetch('/api/auth/me').then(r=>r.json()).then(j=>j.user?.email)`);
      if (ok !== role.login) problems.push(`[${who}] login form did not log in (got ${ok})`);
    } else {
      await evalJs(`fetch('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({login:${JSON.stringify(role.login)},password:${JSON.stringify(pwFor(role.login))}})}).then(r=>r.status)`);
    }
  }
  cur = [];

  for (const width of [1280, 375]) {
    await S('Emulation.setDeviceMetricsOverride', { width, height: width === 375 ? 812 : 900, deviceScaleFactor: 1, mobile: width === 375 });
    for (const p of role.pages) {
      cur = [];
      await S('Page.navigate', { url: `${SITE}/?w=${width}#/${p}` });
      await sleep(1800);
      const info = await evalJs(`(() => {
        const root = document.getElementById('root');
        const text = (root?.innerText || '').trim();
        const overflowEls = [...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > window.innerWidth + 2 && getComputedStyle(e).position !== 'fixed' && !e.closest('.leaflet-container, [style*="overflow"], .table-wrap, .scroll-x'); }).slice(0, 3).map(e => (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : e.tagName));
        return { len: text.length, head: text.slice(0, 80).replace(/\\s+/g, ' '), docW: document.documentElement.scrollWidth, win: window.innerWidth, overflowEls,
                 spinner: !!document.querySelector('.spinner, .loading, [aria-busy="true"]'), errBox: (text.match(/(could not|couldn.t|failed to|something went wrong|error)[^\\n]{0,80}/i) || [null])[0] };
      })()`);
      pagesChecked++;
      const tag = `[${who} @${width}px #/${p}]`;
      if (!info || info.len < 20) cur.push(`page blank (text length ${info?.len})`);
      if (info?.docW > info?.win + 2) cur.push(`horizontal overflow: page ${info.docW}px wide on ${info.win}px screen ${JSON.stringify(info.overflowEls)}`);
      if (info?.errBox) cur.push(`error text on page: "${info.errBox}"`);
      for (const c of [...new Set(cur)]) problems.push(`${tag} ${c}`);
      const name = `${who.replace(/[^a-z0-9]/gi, '_')}_${width}_${(p || 'home').replace(/\//g, '-')}`;
      const shot = await S('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      fs.writeFileSync(`${OUT}/shots/${name}.png`, Buffer.from(shot.data, 'base64'));
    }
  }
  listeners.delete(onEvt);
  await send('Target.disposeBrowserContext', { browserContextId });
  console.log(`done ${who}`);
}

console.log(`\nPages checked: ${pagesChecked}`);
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'No problems found.');
ws.close(); chrome.kill();
process.exit(0);
