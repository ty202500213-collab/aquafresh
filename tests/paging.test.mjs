// Checks paging on My orders (customer) and Customers (admin) via the API, then screenshots both pages.
import fs from 'node:fs';
import { launch, newTab, sleep } from './lib/cdp.mjs';
const API = (process.env.API || 'http://127.0.0.1:8099') + '/api';
const OUT = process.argv[2];
let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

async function session(login, password) {
  const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login, password }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  return async (method, path, body) => {
    const res = await fetch(API + path, { method, headers: { cookie, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}

// Many signups -> many customers.
for (let i = 0; i < 30; i++) {
  await fetch(API + '/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ first_name: 'Pager', last_name: 'Tester ' + i, email: `pager${Date.now()}${i}@example.test`, phone: '0917' + String(1000000 + Math.floor(Math.random() * 8999999)), password: 'password123', privacy_consent: true }) });
}

const rosa = await session('rosa@example.test', 'password123');
const products = (await rosa('GET', '/products')).body.products;
const pid = products[0].id;
const branches = (await rosa('GET', '/branches')).body.branches;
let placed = 0;
for (let i = 1; i <= 24; i++) {
  const r = await rosa('POST', '/orders', { items: [{ product_id: pid, qty: i }], fulfillment: 'pickup', branch_id: branches[0].id, payment_method: 'cod' });
  if (r.status === 201 || r.status === 200) placed++; else if (i === 1) console.log('place order:', r.status, JSON.stringify(r.body).slice(0, 300));
}
ok(placed === 24, `placed ${placed} pickup orders for rosa`);

const all = await rosa('GET', '/orders');
ok(all.body.page === 1 && all.body.page_size === 10 && all.body.orders.length === 10, `My orders page 1 has 10 (total ${all.body.total}, ${all.body.pages} pages)`);
const act = await rosa('GET', '/orders?status=active&page_size=100');
ok(act.body.orders.every((o) => !['completed', 'cancelled'].includes(o.status)) && act.body.total >= 24, `active filter: ${act.body.total} active, none completed/cancelled`);
const past = await rosa('GET', '/orders?status=past');
ok(past.body.orders.every((o) => ['completed', 'cancelled'].includes(o.status)), `past filter: ${past.body.total} past`);
const p2 = await rosa('GET', '/orders?status=active&page=2');
const p1 = await rosa('GET', '/orders?status=active&page=1');
ok(p2.body.orders.length && !p2.body.orders.some((o) => p1.body.orders.some((x) => x.id === o.id)), 'page 2 has different orders than page 1');
const lastP = await rosa('GET', `/orders?status=active&page=${Math.ceil(act.body.total / 10)}`);
ok(lastP.body.orders.length === act.body.total - (Math.ceil(act.body.total / 10) - 1) * 10, 'last page holds the remainder');

// The owner sees every customer. (A branch manager sees only customers who ordered at their branch, so
// these new sign-ups with no orders are not in their list: that rule is checked in api.test.mjs.)
const admin = await session('owner@aquafresh.test', 'password123');
const c1 = await admin('GET', '/admin/customers');
ok(c1.body.page_size === 25 && c1.body.customers.length === 25 && c1.body.total > 25, `Customers page 1 has 25 of ${c1.body.total}`);
const c2 = await admin('GET', '/admin/customers?page=2');
ok(c2.body.customers.length === c1.body.total - 25 && !c2.body.customers.some((c) => c1.body.customers.some((x) => x.id === c.id)), `Customers page 2 has the other ${c2.body.customers.length}`);
const cs = await admin('GET', '/admin/customers?q=Pager&page_size=10');
ok(cs.body.total === 30 && cs.body.customers.length === 10 && cs.body.pages === 3, `search "Pager": ${cs.body.total} found, 3 pages of 10`);

// Screenshots
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
const b = await launch(OUT + '/profile');
for (const [who, page, mobile] of [['rosa@example.test', 'orders', true], ['owner@aquafresh.test', 'customers', false]]) {
  const t = await newTab(b, { name: who.split('@')[0], mobile, outDir: OUT, site: process.env.SITE || 'http://127.0.0.1:5199' });
  await t.go('');
  await t.js(`fetch('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({login:${JSON.stringify(who)},password:'password123'})}).then(r=>r.status)`);
  await t.go(page, 2500);
  await t.shot(page + "-first"); ok(await t.js(`!!document.querySelector(".pager")`), `${page} page shows the pager`); if (!(await t.js(`!!document.querySelector(".pager")`))) continue;
  const info1 = await t.js(`document.querySelector('.pager-info')?.innerText`);
  await t.js(`[...document.querySelectorAll('.pager-nav button')].find(b=>/Next/.test(b.innerText)).click()`);
  await sleep(1500);
  const info2 = await t.js(`document.querySelector('.pager-info')?.innerText`);
  ok(info1 !== info2, `${page}: Next goes from "${info1}" to "${info2}"`);
  await t.js(`document.querySelector('.pager').scrollIntoView({block:'end'})`);
  await sleep(400);
  await t.shot(page);
  const ev = t.events.filter((e) => !/favicon/.test(e));
  ok(!ev.length, `${page}: no console errors ${ev.join(' | ')}`);
}
b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(0);
