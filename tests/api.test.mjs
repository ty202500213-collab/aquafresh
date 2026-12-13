// End-to-end API test for AquaFresh. Runs against the throwaway DB only.
import fs from 'node:fs';
const BASE = process.env.API || 'http://127.0.0.1:8099';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

let pass = 0, fail = 0;
const failures = [];
let section = '';
function sec(name) { section = name; console.log(`\n=== ${name}`); }
function ok(cond, label, extra) {
  if (cond) { pass++; console.log(`  ok   ${label}`); }
  else { fail++; failures.push(`[${section}] ${label}${extra ? ' -> ' + extra : ''}`); console.log(`  FAIL ${label}${extra ? ' -> ' + extra : ''}`); }
}

class S {
  constructor(name, base = BASE) { this.name = name; this.cookie = ''; this.base = base; }
  async req(method, path, body, files) {
    const headers = {};
    if (this.cookie) headers.cookie = this.cookie;
    let payload;
    if (files) {
      const fd = new FormData();
      for (const [k, v] of Object.entries(body || {})) fd.append(k, String(v));
      for (const [k, v] of Object.entries(files)) fd.append(k, new Blob([v], { type: 'image/png' }), k + '.png');
      payload = fd;
    } else if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const r = await fetch(this.base + path, { method, headers, body: payload });
    const sc = r.headers.getSetCookie?.() || [];
    for (const c of sc) {
      const m = c.match(/^(PHPSESSID=[^;]+)/i) || c.match(/^([^=]+=[^;]+)/);
      if (m) this.cookie = m[1];
    }
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { }
    return { status: r.status, json, text };
  }
  get(p) { return this.req('GET', p); }
  post(p, b = {}, f) { return this.req('POST', p, b, f); }
  put(p, b = {}) { return this.req('PUT', p, b); }
  del(p) { return this.req('DELETE', p); }
}
async function expect(promise, status, label) {
  const r = await promise;
  ok(r.status === status, `${label} (${status})`, r.status !== status ? `got ${r.status}: ${r.text.slice(0, 300)}` : '');
  return r;
}
async function login(s, l, pw = 'password123') {
  const r = await s.post('/api/auth/login', { login: l, password: pw });
  ok(r.status === 200, `login ${l}`, r.text.slice(0, 200));
  return r.json?.user;
}
const sqlNow = async () => (await new S('x').get('/api/health')).json.time.slice(0, 10);

// The newest 6-digit code texted to a number. In tests texts go to SMS_LOG_DIR/sms-outbox.log
// (set by run.mjs); they are written just after the response, so wait a moment for them.
async function smsCode(phone) {
  if (!process.env.SMS_LOG_DIR) return null;
  const file = process.env.SMS_LOG_DIR + '/sms-outbox.log';
  for (let i = 0; i < 50; i++) {
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const code = text.split('\n\n').filter((b) => b.includes(`to ${phone}`)).at(-1)?.match(/\bis (\d{6})\b/)?.[1];
    if (code) return code;
    await new Promise((res) => setTimeout(res, 100));
  }
  return null;
}

const rnd = Math.floor(Math.random() * 9000000 + 1000000);
const newPhone = (n) => '0927' + String(rnd + n).slice(-7);

(async () => {
  sec('1. Health & public catalogue');
  const anon = new S('anon');
  await expect(anon.get('/api/health'), 200, 'health');
  const today = await sqlNow();
  const prods = await expect(anon.get('/api/products'), 200, 'products');
  ok(Array.isArray(prods.json?.products) && prods.json.products.length >= 2, 'products listed');
  const br = await expect(anon.get('/api/branches'), 200, 'branches');
  ok(br.json?.branches?.length >= 2, 'branches listed');
  await expect(anon.get('/api/auth/me'), 200, 'me as guest');
  await expect(anon.get('/api/orders'), 401, 'orders needs login');
  await expect(anon.get('/api/admin/dashboard'), 401, 'admin needs login');
  await expect(anon.get('/api/nope'), 404, 'unknown route');
  const nc = await expect(anon.get('/api/notifications/count'), 200, 'notif count as guest');
  ok(nc.json?.logged_in === false, 'guest count says logged_in false');
  await expect(anon.req('POST', '/api/auth/login', undefined), 422, 'login with empty body');
  const bad = await anon.req('POST', '/api/auth/login', '{bad'); // sent as JSON string
  ok(bad.status === 422 || bad.status === 400, 'login with bad JSON rejected', String(bad.status));

  sec('2. Sign up (validation, success, duplicates)');
  const cust = new S('cust');
  const email = `qa${rnd}@example.test`;
  const reg = { first_name: 'Quinn', last_name: 'Tester', email, phone: newPhone(1), password: 'password123', privacy_consent: true };
  let r = await expect(cust.post('/api/auth/register', { ...reg, privacy_consent: false }), 422, 'register without consent');
  ok(r.json?.fields?.privacy_consent, 'consent error field');
  r = await expect(cust.post('/api/auth/register', { ...reg, password: 'short' }), 422, 'register short password');
  r = await expect(cust.post('/api/auth/register', { ...reg, phone: '12345' }), 422, 'register bad phone');
  r = await expect(cust.post('/api/auth/register', { ...reg, first_name: '' }), 422, 'register missing first name');
  r = await expect(cust.post('/api/auth/register', { ...reg, email: 'rosa@example.test' }), 422, 'register duplicate email');
  r = await expect(cust.post('/api/auth/register', reg), 201, 'register new customer');
  const me = r.json?.user;
  ok(me?.role === 'customer', 'new user is customer', JSON.stringify(me));
  r = await expect(cust.get('/api/auth/me'), 200, 'me after register');
  ok(r.json?.user?.id === me?.id, 'session holds the new user');

  sec('3. Login / logout / profile / password');
  const tmp = new S('tmp');
  await expect(tmp.post('/api/auth/login', { login: email, password: 'wrongpass1' }), 401, 'wrong password');
  await expect(tmp.post('/api/auth/login', { login: 'nobody@x.test', password: 'wrongpass1' }), 401, 'unknown user');
  await expect(tmp.post('/api/auth/login', { login: reg.phone, password: 'password123' }), 200, 'login by phone');
  await expect(tmp.post('/api/auth/login', { login: email.toUpperCase(), password: 'password123' }), 200, 'login email case-insensitive');
  await expect(tmp.post('/api/auth/logout'), 200, 'logout');
  r = await tmp.get('/api/auth/me');
  ok(r.json?.user === null, 'me null after logout', r.text.slice(0, 100));
  await expect(cust.put('/api/auth/profile', { ...reg, middle_name: 'A', suffix: 'Jr.' }), 200, 'update profile');
  await expect(cust.put('/api/auth/profile', { ...reg, phone: '09175555555' }), 422, 'profile duplicate phone');
  await expect(cust.put('/api/auth/password', { current_password: 'nope', new_password: 'newpass123' }), 422, 'password wrong current');
  await expect(cust.put('/api/auth/password', { current_password: 'password123', new_password: 'newpass123' }), 200, 'password change');
  await expect(tmp.post('/api/auth/login', { login: email, password: 'newpass123' }), 200, 'login with new password');
  // The brake is kept on the server per account, so it gets its own throwaway account (the main test
  // account logs in again later from this same address).
  const bruteEmail = `brute${rnd}@example.test`;
  await expect(new S('b0').post('/api/auth/register', { ...reg, email: bruteEmail, phone: newPhone(9) }), 201, 'register brute-force target');
  const brute = new S('brute');
  for (let i = 0; i < 8; i++) await brute.post('/api/auth/login', { login: bruteEmail, password: 'bad' + i + 'xxxxx' });
  await expect(brute.post('/api/auth/login', { login: bruteEmail, password: 'password123' }), 429, 'brute-force brake after 8 fails');
  await expect(new S('fresh').post('/api/auth/login', { login: bruteEmail, password: 'password123' }), 429, 'brake survives a brand-new session');
  await expect(new S('fresh2').post('/api/auth/login', { login: newPhone(9), password: 'password123' }), 429, 'brake also covers the same account by phone');
  await expect(new S('other').post('/api/auth/login', { login: reg.phone, password: 'newpass123' }), 200, 'other accounts are not locked');

  sec('4. Addresses');
  const addrBase = { label: 'home', recipient_name: 'Quinn Tester', contact_number: reg.phone, province: 'Zamboanga del Sur', city: 'Zamboanga City', barangay: 'Bunguiao', street_house: 'Purok 1, House 7', lat: 7.1060, lng: 122.1960 };
  await expect(cust.post('/api/addresses', { ...addrBase, lat: null }), 422, 'address without pin');
  await expect(cust.post('/api/addresses', { ...addrBase, street_house: '' }), 422, 'address without street');
  r = await expect(cust.post('/api/addresses', addrBase), 201, 'create address (Bunguiao)');
  const addrId = r.json?.id;
  ok(r.json?.addresses?.[0]?.is_default === true, 'first address is default', JSON.stringify(r.json?.addresses?.[0]?.is_default));
  ok(r.json?.addresses?.[0]?.nearest_branch?.id === 1 && r.json.addresses[0].nearest_branch.in_range, 'nearest branch = Main, in range');
  r = await expect(cust.post('/api/addresses', { ...addrBase, label: 'office', barangay: 'Far away', lat: 7.30, lng: 122.40 }), 201, 'create far address');
  const farId = r.json?.id;
  r = await expect(cust.post('/api/addresses', { ...addrBase, label: 'other', street_house: 'Purok 2' }), 201, 'create 3rd address');
  const thirdId = r.json?.id;
  await expect(cust.put(`/api/addresses/${thirdId}`, { ...addrBase, street_house: 'Purok 3 edited' }), 200, 'edit address');
  r = await expect(cust.post(`/api/addresses/${thirdId}/default`), 200, 'set default');
  ok(r.json?.addresses?.find(a => a.id === thirdId)?.is_default, 'default moved');
  r = await expect(cust.del(`/api/addresses/${thirdId}`), 200, 'delete default address');
  ok(r.json?.addresses?.some(a => a.is_default), 'another address became default', JSON.stringify(r.json?.addresses?.map(a => [a.id, a.is_default])));
  await expect(cust.del(`/api/addresses/1`), 404, "cannot delete someone else's address");

  sec('5. Quotes');
  r = await expect(cust.post('/api/orders/quote', { fulfillment: 'delivery', address_id: addrId, items: [{ product_id: 1, qty: 3 }] }), 200, 'delivery quote');
  const q = r.json?.quote;
  ok(q && q.subtotal === 60 && q.delivery_fee === 15 && q.total === 75, 'quote math 3×20 + 3×5 = 75', JSON.stringify(q && { s: q.subtotal, f: q.delivery_fee, t: q.total }));
  ok(q?.schedule_note, 'quote has schedule note');
  await expect(cust.post('/api/orders/quote', { fulfillment: 'delivery', address_id: farId, items: [{ product_id: 1, qty: 3 }] }), 422, 'out-of-range quote');
  await expect(cust.post('/api/orders/quote', { fulfillment: 'delivery', address_id: addrId, items: [] }), 422, 'empty cart');
  await expect(cust.post('/api/orders/quote', { fulfillment: 'delivery', address_id: addrId, items: [{ product_id: 999, qty: 1 }] }), 422, 'unknown product');
  await expect(cust.post('/api/orders/quote', { fulfillment: 'delivery', address_id: addrId, items: [{ product_id: 2, qty: 9999 }] }), 422, 'over stock');
  r = await expect(cust.post('/api/orders/quote', { fulfillment: 'pickup', branch_id: 1, items: [{ product_id: 1, qty: 2 }] }), 200, 'pickup quote');
  ok(r.json?.quote?.delivery_fee === 0 && r.json.quote.total === 40, 'pickup has no delivery fee', JSON.stringify(r.json?.quote?.total));
  r = await expect(cust.post('/api/orders/quote', { fulfillment: 'delivery', address_id: addrId, branch_id: 2, items: [{ product_id: 1, qty: 3 }] }), 200, 'delivery quote naming another branch');
  ok(r.json?.quote?.branch?.id === 1, 'customer cannot override the nearest branch', JSON.stringify(r.json?.quote?.branch?.id));
  r = await expect(cust.post('/api/orders/quote', { fulfillment: 'delivery', address_id: addrId, express: true, items: [{ product_id: 1, qty: 3 }] }), 200, 'express quote');
  ok(r.json?.quote?.express_fee === 50 && r.json.quote.total === 125, 'express adds ₱50', JSON.stringify(r.json?.quote?.total));

  sec('6. Place orders');
  await expect(cust.post('/api/orders', { fulfillment: 'delivery', address_id: addrId, items: [{ product_id: 1, qty: 3 }] }), 422, 'order without payment method');
  r = await expect(cust.post('/api/orders', { fulfillment: 'delivery', address_id: addrId, payment_method: 'cod', items: [{ product_id: 1, qty: 3 }] }), 201, 'COD delivery order (3 refills)');
  const oCod = r.json?.order;
  ok(oCod?.status === 'pending' && oCod.total === 75, 'COD order pending, ₱75', JSON.stringify(oCod && [oCod.status, oCod.total]));
  r = await cust.post('/api/orders', { fulfillment: 'delivery', address_id: addrId, payment_method: 'cod', items: [{ product_id: 1, qty: 3 }] });
  ok(r.json?.order?.id === oCod?.id, 'double-tap returns the same order', `${r.status} ${r.json?.order?.id} vs ${oCod?.id}`);
  r = await expect(cust.post('/api/orders', { fulfillment: 'delivery', address_id: addrId, payment_method: 'gcash', items: [{ product_id: 1, qty: 2 }, { product_id: 2, qty: 1 }] }), 201, 'GCash delivery order (2 refill + 1 new)');
  const oG = r.json?.order;
  r = await expect(cust.post('/api/orders', { fulfillment: 'pickup', branch_id: 1, payment_method: 'cod', items: [{ product_id: 1, qty: 1 }] }), 201, 'pickup order');
  const oPick = r.json?.order;
  ok(oPick?.payment_method === 'cash', 'pickup COD becomes cash', oPick?.payment_method);
  r = await expect(cust.post('/api/orders', { fulfillment: 'delivery', address_id: addrId, payment_method: 'cod', items: [{ product_id: 1, qty: 4 }] }), 201, 'order to cancel');
  const oCancel = r.json?.order;
  r = await expect(cust.post('/api/orders', { fulfillment: 'delivery', address_id: addrId, payment_method: 'cod', express: true, items: [{ product_id: 1, qty: 1 }] }), 201, 'express order (same ₱75 total as COD order)');
  const oExp = r.json?.order;
  ok(oExp?.is_express === true || oExp?.is_express === 1, 'express flag stored', JSON.stringify(oExp?.is_express));
  r = await expect(cust.post('/api/orders', { fulfillment: 'pickup', branch_id: 1, payment_method: 'gcash', items: [{ product_id: 1, qty: 1 }] }), 201, 'same items+total as pickup but GCash → new order');
  const oPickG = r.json?.order;
  ok(oPickG?.id !== oPick?.id, 'different payment not merged');
  await cust.post(`/api/orders/${oPickG.id}/cancel`, {});
  r = await expect(cust.get('/api/orders'), 200, 'my orders');
  ok(r.json?.orders?.length === 6, '6 orders listed', String(r.json?.orders?.length));
  await expect(cust.get(`/api/orders/${oCod.id}`), 200, 'order detail');

  // Two requests at the same moment, from two devices (two sessions) on two PHP processes, so they
  // really run in parallel against the database. API2 is a second API server started by run.mjs.
  if (process.env.API2) {
    const devA = new S('devA'), devB = new S('devB', process.env.API2);
    await login(devA, email, 'newpass123'); await login(devB, email, 'newpass123');
    const same = { fulfillment: 'delivery', address_id: addrId, payment_method: 'cod', items: [{ product_id: 1, qty: 5 }] };
    const [ra, rb] = await Promise.all([devA.post('/api/orders', same), devB.post('/api/orders', same)]);
    ok(ra.json?.order?.id && ra.json.order.id === rb.json?.order?.id, 'simultaneous identical orders → one order', `${ra.status} ${ra.json?.order?.id} / ${rb.status} ${rb.json?.order?.id}`);
    ok([ra.status, rb.status].sort().join() === '200,201', 'one created (201), the other returns it (200)', `${ra.status},${rb.status}`);
    const [rc, rd] = await Promise.all([
      devA.post('/api/orders', { ...same, items: [{ product_id: 1, qty: 6 }] }),
      devB.post('/api/orders', { ...same, items: [{ product_id: 1, qty: 7 }] })]);
    ok(rc.status === 201 && rd.status === 201 && rc.json?.order?.id !== rd.json?.order?.id, 'simultaneous different orders both kept', `${rc.status} ${rd.status}`);
    for (const o of [ra.json?.order, rc.json?.order, rd.json?.order]) if (o) await cust.post(`/api/orders/${o.id}/cancel`, { reason: 'Test cleanup' });
  } else {
    ok(false, 'concurrency check needs API2 (run through tests/run.mjs)');
  }

  sec('7. Cancel & GCash proof');
  r = await expect(cust.post(`/api/orders/${oCancel.id}/cancel`, { reason: 'Changed my mind' }), 200, 'customer cancels pending order');
  ok(r.json?.order?.status === 'cancelled', 'status cancelled');
  await expect(cust.post(`/api/orders/${oCancel.id}/cancel`, {}), 409, 'cancel twice');
  await expect(cust.post(`/api/orders/${oG.id}/gcash`, { gcash_ref_no: '12' }, { screenshot: PNG }), 422, 'gcash bad ref');
  await expect(cust.post(`/api/orders/${oG.id}/gcash`, { gcash_ref_no: '1234567890' }), 422, 'gcash without screenshot');
  await expect(cust.post(`/api/orders/${oG.id}/gcash`, { gcash_ref_no: '1234567890' }, { screenshot: Buffer.from('not an image') }), 422, 'gcash non-image upload');
  r = await expect(cust.post(`/api/orders/${oG.id}/gcash`, { gcash_ref_no: '1234 5678 90' }, { screenshot: PNG }), 200, 'gcash proof uploaded');
  ok(r.json?.order?.payment_status === 'for_verification', 'payment for verification');
  await expect(cust.post(`/api/orders/${oCod.id}/gcash`, { gcash_ref_no: '1234567890' }, { screenshot: PNG }), 409, 'gcash on COD order');
  await expect(cust.post(`/api/orders/${oCod.id}/feedback`, { rating: 5 }), 409, 'feedback before delivery');

  sec('8. Access control between users');
  const rosa = new S('rosa'); await login(rosa, 'rosa@example.test');
  await expect(rosa.get(`/api/orders/${oCod.id}`), 404, "customer can't see another's order");
  await expect(rosa.post(`/api/orders/${oCod.id}/cancel`, {}), 404, "customer can't cancel another's order");
  await expect(rosa.get(`/api/orders/${oCod.id}/messages`), 404, "customer can't read another's chat");
  await expect(cust.get('/api/admin/orders'), 403, 'customer blocked from admin');
  await expect(cust.get('/api/driver/trips'), 403, 'customer blocked from driver app');
  const m2 = new S('admin2'); await login(m2, 'admin2@aquafresh.test');
  r = await m2.get(`/api/admin/orders/${oCod.id}`);
  ok(r.status === 403 || r.status === 404, "Manicahan manager can't open Main order", String(r.status));
  r = await m2.get('/api/admin/orders?status=active');
  ok(!r.json?.orders?.some(o => o.id === oCod.id), "Main order hidden from Manicahan list");

  sec('9. Order chat');
  const a1 = new S('admin1'); await login(a1, 'admin1@aquafresh.test');
  await expect(cust.post(`/api/orders/${oCod.id}/messages`, { body: '   ' }), 422, 'empty message');
  await expect(cust.post(`/api/orders/${oCod.id}/messages`, { body: 'x'.repeat(1001) }), 422, 'too-long message');
  await expect(cust.post(`/api/orders/${oCod.id}/messages`, { body: 'Hi, gate is blue.' }), 201, 'customer sends message');
  r = await expect(a1.get(`/api/admin/orders/${oCod.id}`), 200, 'admin order detail');
  ok(r.json?.order?.unread_messages === 1, 'admin sees 1 unread', String(r.json?.order?.unread_messages));
  r = await expect(a1.get(`/api/orders/${oCod.id}/messages`), 200, 'admin reads chat');
  ok(r.json?.messages?.length === 1, 'one message');
  await expect(a1.post(`/api/orders/${oCod.id}/messages`, { body: 'Noted, thanks!' }), 201, 'admin replies');
  r = await cust.get(`/api/orders/${oCod.id}/messages`);
  ok(r.json?.messages?.length === 2 && r.json.messages[1].side === 'station', 'customer sees reply', JSON.stringify(r.json?.messages?.map(m => m.side)));

  sec('10. Admin: dashboard, lists, GCash verify/reject');
  r = await expect(a1.get('/api/admin/dashboard'), 200, 'dashboard');
  ok(r.json?.kpi?.to_verify >= 1, 'dashboard counts GCash to verify', JSON.stringify(r.json?.kpi));
  for (const qs of ['status=active', 'status=to_verify', 'status=pending', 'source=online', 'fulfillment=pickup', 'payment_method=gcash', `from=${today}&to=${today}`, 'q=Quinn', 'express=1', 'page=2']) {
    r = await a1.get('/api/admin/orders?' + qs);
    ok(r.status === 200 && Array.isArray(r.json?.orders), `orders filter ${qs}`, r.status + ' ' + r.text.slice(0, 200));
  }
  r = await a1.get('/api/admin/orders?express=1');
  ok(r.json?.orders?.every(o => o.is_express), 'express filter only express');
  r = await a1.get('/api/admin/orders?q=Quinn');
  ok(r.json?.orders?.length >= 4, 'search by customer name', String(r.json?.orders?.length));
  await expect(a1.post(`/api/admin/orders/${oCod.id}/payment`, { action: 'verify' }), 409, 'verify with no GCash');
  await expect(a1.post(`/api/admin/orders/${oG.id}/payment`, { action: 'mark_paid' }), 409, 'GCash waiting for verification cannot be marked paid as cash');
  await expect(a1.post(`/api/admin/orders/${oG.id}/payment`, { action: 'reject' }), 200, 'reject GCash');
  r = await cust.get(`/api/orders/${oG.id}`);
  ok(r.json?.order?.payment_status === 'unpaid', 'after reject → unpaid');
  await expect(a1.post(`/api/admin/orders/${oG.id}/payment`, { action: 'mark_paid' }), 409, 'unpaid GCash cannot be marked paid as cash');
  await expect(a1.post(`/api/admin/orders/${oG.id}/payment`, { action: 'verify' }), 422, 'verify unpaid GCash needs the reference number');
  r = await cust.get(`/api/orders/${oG.id}`);
  ok(r.json?.order?.payment_status === 'unpaid', 'still unpaid after refused shortcuts', r.json?.order?.payment_status);
  await expect(cust.post(`/api/orders/${oG.id}/gcash`, { gcash_ref_no: 'ABC1234567' }), 200, 'resubmit GCash (screenshot kept)');
  r = await expect(a1.post(`/api/admin/orders/${oG.id}/payment`, { action: 'verify' }), 200, 'verify GCash');
  ok(r.json?.order?.payment_status === 'paid', 'GCash paid');
  await expect(a1.post(`/api/admin/orders/${oG.id}/payment`, { action: 'verify' }), 409, 'verify twice');
  await expect(a1.post(`/api/admin/orders/${oG.id}/payment`, { action: 'xyz' }), 422, 'unknown payment action');
  r = await cust.get(`/api/orders/${oG.id}`);
  ok(r.json?.order?.gcash_screenshot_url || r.json?.order?.gcash_screenshot, 'screenshot url present', Object.keys(r.json?.order || {}).filter(k => k.includes('gcash')).join(','));
  const shot = r.json?.order?.gcash_screenshot_url;
  if (shot) {
    const path = shot.replace(/^https?:\/\/[^/]+/, '');
    r = await cust.get(path); ok(r.status === 200, 'owner can fetch screenshot', String(r.status));
    r = await anon.get(path); ok(r.status === 401 || r.status === 403 || r.status === 404, 'guest cannot fetch screenshot', String(r.status));
    r = await anon.get('/api/uploads/..%2F..%2Fconfig%2Fconfig.php'); ok(r.status !== 200, 'upload path traversal blocked', String(r.status));
    // Order files follow the order's branch: knowing the file name is not enough.
    await expect(a1.get(path), 200, 'Main manager can fetch Main GCash receipt');
    await expect(m2.get(path), 404, "Manicahan manager can't fetch Main GCash receipt");
    await expect(rosa.get(path), 404, "another customer can't fetch the receipt");
    const ownU = new S('owner-up'); await login(ownU, 'owner@aquafresh.test');
    await expect(ownU.get(path), 200, 'owner can fetch any receipt');
    const d2u = new S('driver2-up'); await login(d2u, 'driver2@aquafresh.test');
    await expect(d2u.get(path), 404, "driver not on the order's trip can't fetch the receipt");
    globalThis.gcashShot = path;
  }

  sec('11. Pick-up flow');
  r = await expect(a1.get(`/api/admin/orders/${oPick.id}`), 200, 'pickup detail');
  ok(JSON.stringify(r.json?.order?.next_statuses) === JSON.stringify(['refilling', 'ready_for_pickup']), 'pickup next statuses', JSON.stringify(r.json?.order?.next_statuses));
  await expect(a1.post(`/api/admin/orders/${oPick.id}/status`, { status: 'completed' }), 409, 'skip to completed blocked');
  await expect(a1.post(`/api/admin/orders/${oPick.id}/status`, { status: 'refilling' }), 200, 'pickup → refilling');
  await expect(a1.post(`/api/admin/orders/${oPick.id}/status`, { status: 'ready_for_pickup' }), 200, 'pickup → ready');
  r = await expect(a1.post(`/api/admin/orders/${oPick.id}/status`, { status: 'completed' }), 200, 'pickup → completed');
  ok(r.json?.order?.status === 'completed' && r.json.order.payment_status === 'paid', 'completed & paid');
  await expect(cust.post(`/api/orders/${oPick.id}/cancel`, {}), 409, 'customer cannot cancel completed');
  await expect(cust.post(`/api/orders/${oPick.id}/feedback`, { rating: 9 }), 422, 'bad rating');
  await expect(cust.post(`/api/orders/${oPick.id}/feedback`, { rating: 4, comment: 'Quick pickup' }), 200, 'feedback saved');
  await expect(cust.post(`/api/orders/${oPick.id}/feedback`, { rating: 5, comment: 'Changed' }), 200, 'feedback updated');

  sec('12. Phone orders & walk-in POS');
  r = await expect(a1.post('/api/admin/orders', { source: 'phone', fulfillment: 'delivery', payment_method: 'cash', items: [{ product_id: 1, qty: 2 }],
    new_customer: { first_name: 'Phone', last_name: 'Caller', phone: newPhone(2) },
    new_address: { ...addrBase, recipient_name: 'Phone Caller', contact_number: newPhone(2), street_house: 'Purok 5' } }), 201, 'phone order with new customer + address');
  const oPhone = r.json?.order;
  ok(oPhone?.payment_method === 'cod' && oPhone.source === 'phone', 'phone delivery cash → cod');
  await expect(a1.post('/api/admin/orders', { source: 'phone', fulfillment: 'delivery', payment_method: 'cod', items: [{ product_id: 1, qty: 1 }] }), 422, 'phone order without customer');
  await expect(a1.post('/api/admin/orders', { source: 'phone', new_customer: { first_name: 'X', last_name: 'Y', phone: 'bad' }, fulfillment: 'pickup', branch_id: 1, payment_method: 'cash', items: [{ product_id: 1, qty: 1 }] }), 422, 'phone order bad new phone');
  r = await expect(a1.post('/api/admin/orders', { source: 'walk_in', branch_id: 1, payment_method: 'cash', amount_tendered: 100, items: [{ product_id: 1, qty: 2 }] }), 201, 'walk-in cash sale');
  ok(r.json?.order?.status === 'completed' && r.json.order.change === 60, 'walk-in completed, change ₱60', JSON.stringify([r.json?.order?.status, r.json?.order?.change, r.json?.order?.total]));
  await expect(a1.post('/api/admin/orders', { source: 'walk_in', branch_id: 1, payment_method: 'cash', amount_tendered: 10, items: [{ product_id: 1, qty: 2 }] }), 422, 'walk-in short tendered');
  await expect(a1.post('/api/admin/orders', { source: 'walk_in', branch_id: 1, payment_method: 'gcash', items: [{ product_id: 1, qty: 1 }] }), 422, 'walk-in gcash no ref');
  r = await expect(a1.post('/api/admin/orders', { source: 'walk_in', branch_id: 1, payment_method: 'gcash', gcash_ref_no: 'WALK123456', items: [{ product_id: 2, qty: 1 }] }), 201, 'walk-in gcash new gallon');
  await expect(a1.post('/api/admin/orders', { source: 'walk_in', branch_id: 2, payment_method: 'cash', items: [{ product_id: 1, qty: 1 }] }), 403, "walk-in at another branch blocked");
  r = await expect(a1.get('/api/admin/customers?q=Phone'), 200, 'customer search');
  const phoneCust = r.json?.customers?.find(c => c.full_name.includes('Phone'));
  ok(phoneCust && !phoneCust.has_login, 'phone customer has no login');
  await expect(a1.put(`/api/admin/customers/${phoneCust?.id}/name`, { first_name: 'Phonella', last_name: 'Caller' }), 200, 'fix customer name');
  await expect(a1.post(`/api/admin/customers/${phoneCust?.id}/addresses`, { ...addrBase, contact_number: newPhone(2), street_house: 'Second place' }), 201, 'add address for customer');
  await expect(a1.post('/api/admin/customers', { first_name: 'Solo', last_name: 'Walker', phone: newPhone(3) }), 200, 'create no-login customer');
  // Claim: phone customer signs up with the same number. Knowing the number is not enough: the
  // account is only claimed with the code texted to it.
  const claimBody = { first_name: 'Phonella', last_name: 'Caller', email: `claim${rnd}@example.test`, phone: newPhone(2), password: 'password123', privacy_consent: true };
  const intruder = new S('intruder');
  r = await expect(intruder.post('/api/auth/register', { ...claimBody, email: `intruder${rnd}@example.test`, password: 'intruder123' }), 202, 'sign-up with a phone-order number asks for a code');
  ok(r.json?.needs_code === true && !r.json?.user, 'no account handed over without the code', r.text.slice(0, 200));
  r = await intruder.get('/api/auth/me');
  ok(r.json?.user === null, 'not logged in after step 1', r.text.slice(0, 100));
  await expect(intruder.post('/api/auth/register', { ...claimBody, email: `intruder${rnd}@example.test`, password: 'intruder123', code: '000000' }), 422, 'wrong code refused');
  await expect(new S('x').post('/api/auth/login', { login: newPhone(2), password: 'intruder123' }), 401, "intruder's password was not set");
  r = await a1.get(`/api/admin/customers/${phoneCust?.id}`);
  ok(r.json?.customer?.email === null, 'phone account unchanged (no email added)', JSON.stringify(r.json?.customer?.email));
  const claim = new S('claim');
  r = await expect(claim.post('/api/auth/register', claimBody), 202, 'real customer asks for a code');
  const code = await smsCode(newPhone(2));
  ok(code, 'code texted to the number', String(code));
  r = await expect(claim.post('/api/auth/register', { ...claimBody, code }), 201, 'phone customer claims account with the code');
  ok(r.json?.user?.id === phoneCust?.id, 'claimed the same user id');
  r = await claim.get('/api/orders');
  ok(r.json?.orders?.some(o => o.id === oPhone?.id), 'claimed account sees phone order');
  await expect(new S('x').post('/api/auth/register', { ...claimBody, email: `late${rnd}@example.test`, code }), 422, 'number now registered: used code cannot claim again');

  // Customer records are scoped by branch: Quinn has orders only at Main.
  r = await expect(m2.get('/api/admin/customers?q=Quinn'), 200, 'Manicahan manager searches customers');
  ok(!r.json?.customers?.some(c => c.id === me.id), "Main-only customer hidden from Manicahan's list", JSON.stringify(r.json?.customers?.map(c => c.id)));
  r = await m2.get('/api/admin/customers?page_size=100');
  ok(r.status === 200 && !r.json?.customers?.some(c => c.id === me.id), 'not in the full Manicahan list either');
  await expect(m2.get(`/api/admin/customers/${me.id}`), 404, "Manicahan manager can't open the customer's addresses");
  await expect(m2.put(`/api/admin/customers/${me.id}/name`, { first_name: 'Hacked', last_name: 'Name' }), 404, "Manicahan manager can't rename the customer");
  await expect(m2.post(`/api/admin/customers/${me.id}/addresses`, { ...addrBase, street_house: 'Planted' }), 404, "Manicahan manager can't add an address");
  await expect(m2.post('/api/admin/orders/quote', { customer_id: me.id, fulfillment: 'pickup', branch_id: 2, items: [{ product_id: 1, qty: 1 }] }), 404, "Manicahan manager can't quote for the customer by id");
  r = await expect(a1.get('/api/admin/customers?q=Quinn'), 200, 'Main manager searches customers');
  ok(r.json?.customers?.some(c => c.id === me.id), 'Main manager sees their customer');
  const ownC = new S('owner-cust'); await login(ownC, 'owner@aquafresh.test');
  r = await expect(ownC.get(`/api/admin/customers/${me.id}`), 200, 'owner opens any customer');
  // A caller gives their number: typing the full number finds them, so a phone order can be taken.
  r = await expect(m2.get(`/api/admin/customers?q=${reg.phone}`), 200, 'Manicahan manager searches the full number');
  ok(r.json?.customers?.length === 1 && r.json.customers[0].id === me.id, 'full number finds the caller', JSON.stringify(r.json?.customers?.map(c => c.id)));
  r = await expect(m2.get(`/api/admin/customers/${me.id}`), 200, 'then the profile opens for the phone order');
  ok(!r.json?.orders?.length, "but the Main orders stay hidden from Manicahan", String(r.json?.orders?.length));

  sec('13. Dispatch queue & trip building');
  r = await expect(a1.get('/api/admin/dispatch'), 200, 'dispatch queue');
  ok(r.json?.branches?.[0]?.groups?.length >= 1, 'has queue groups', JSON.stringify(r.json?.branches?.map(b => b.groups.length)));
  const expGroup = r.json?.branches?.flatMap(b => b.groups).find(g => g.orders?.some?.(o => o.id === oExp?.id));
  ok(!expGroup || expGroup.ready, 'express order makes its batch ready', JSON.stringify(expGroup && { ready: expGroup.ready, reason: expGroup.ready_reason }));
  r = await expect(a1.get('/api/admin/trip-candidates?branch_id=1'), 200, 'trip candidates');
  const cands = r.json?.orders || [];
  for (const o of [oCod, oG, oPhone, oExp]) ok(cands.some(c => c.id === o?.id), `candidate ${o?.order_no}`);
  ok(!cands.some(c => c.id === oCancel?.id || c.id === oPick?.id), 'cancelled/pickup not candidates');
  const cCod = cands.find(c => c.id === oCod?.id);
  ok(cCod?.empties_expected === 3 && cCod.qty === 3, 'COD stop: 3 full, 3 empties', JSON.stringify(cCod && [cCod.qty, cCod.empties_expected]));
  const cG = cands.find(c => c.id === oG?.id);
  ok(cG?.empties_expected === 2 && cG.qty === 3, 'GCash stop: 3 full, 2 empties (new gallon has none)', JSON.stringify(cG && [cG.qty, cG.empties_expected]));
  await expect(a1.get('/api/admin/trip-candidates?branch_id=2'), 403, "candidates for other branch blocked");
  r = await expect(a1.get('/api/admin/crew?branch_id=1'), 200, 'crew options');
  ok(r.json?.crew?.length >= 2, 'crew listed');
  const tripBase = { branch_id: 1, trip_date: today, truck_name: 'QA-TRUCK', gallons_capacity: 50, driver_id: 4, helper_ids: [5] };
  // A GCash delivery goes out only once the branch has verified the payment.
  r = await expect(cust.post('/api/orders', { fulfillment: 'delivery', address_id: addrId, payment_method: 'gcash', items: [{ product_id: 1, qty: 8 }] }), 201, 'unpaid GCash delivery order');
  const oGu = r.json?.order;
  ok(/verifies your GCash/.test(oGu?.eta?.text || ''), 'customer told it waits for GCash verification', oGu?.eta?.text);
  r = await a1.get('/api/admin/trip-candidates?branch_id=1');
  ok(!r.json?.orders?.some(c => c.id === oGu?.id), 'unverified GCash order is not a trip candidate');
  r = await a1.get('/api/admin/dispatch');
  ok(!r.json?.branches?.flatMap(b => b.groups).some(g => g.orders.some(o => o.id === oGu?.id)), 'unverified GCash order is not in the dispatch queue');
  const tripsBefore = (await a1.get('/api/admin/trips')).json?.trips?.length;
  await expect(a1.post('/api/admin/trips', { ...tripBase, order_ids: [oGu.id] }), 409, 'unverified GCash order refused on a trip');
  const tripsAfter = (await a1.get('/api/admin/trips')).json?.trips?.length;
  ok(tripsBefore !== undefined && tripsBefore === tripsAfter, 'refused trip was not half-created', `${tripsBefore} -> ${tripsAfter}`);
  r = await expect(a1.post(`/api/admin/orders/${oGu.id}/payment`, { action: 'verify', gcash_ref_no: '7777 7777 77' }), 200, 'staff record the GCash payment they received (no receipt upload)');
  ok(r.json?.order?.payment_status === 'paid' && r.json.order.gcash_ref_no === '7777777777', 'paid, reference saved', JSON.stringify(r.json?.order && [r.json.order.payment_status, r.json.order.gcash_ref_no]));
  r = await a1.get('/api/admin/trip-candidates?branch_id=1');
  ok(r.json?.orders?.some(c => c.id === oGu?.id), 'verified GCash order becomes a trip candidate');
  await expect(cust.post(`/api/orders/${oGu.id}/cancel`, { reason: 'Test cleanup' }), 200, 'clean up the GCash test order');

  await expect(a1.post('/api/admin/trips', { ...tripBase, trip_date: '2020-01-01' }), 422, 'trip in the past');
  await expect(a1.post('/api/admin/trips', { ...tripBase, driver_id: 5 }), 422, 'driver without login');
  await expect(a1.post('/api/admin/trips', { ...tripBase, driver_id: 8 }), 422, 'driver from other branch');
  await expect(a1.post('/api/admin/trips', { ...tripBase, truck_name: '' }), 422, 'trip without truck');
  r = await expect(a1.post('/api/admin/trips', { ...tripBase, order_ids: [oCod.id, oG.id, oPhone.id] }), 201, 'create trip with 3 orders');
  const trip = r.json?.trip;
  ok(trip?.stops?.length === 3 && trip.pool_qty === 7, 'trip has 3 stops, 7 swap gallons', JSON.stringify(trip && [trip.stops?.length, trip.pool_qty]));
  await expect(a1.post(`/api/admin/trips/${trip.id}/stops`, { order_ids: [oCod.id] }), 409, 'same order twice');
  await expect(a1.post(`/api/admin/trips/${trip.id}/stops`, { order_ids: [oPick.id] }), 409, 'pickup order on trip');
  r = await expect(a1.post(`/api/admin/trips/${trip.id}/stops`, { order_ids: [oExp.id] }), 200, 'add express to trip');
  const expStop = r.json?.trip?.stops?.find(s => s.order.id === oExp.id);
  r = await expect(a1.del(`/api/admin/trips/${trip.id}/stops/${expStop?.id}`), 200, 'remove stop');
  r = await cust.get(`/api/orders/${oExp.id}`);
  ok(r.json?.order?.status === 'pending', 'removed order back to pending', r.json?.order?.status);
  r = await a1.get(`/api/admin/trips/${trip.id}`);
  const ids = r.json?.trip?.stops?.map(s => s.id) || [];
  r = await expect(a1.post(`/api/admin/trips/${trip.id}/reorder`, { stop_ids: [...ids].reverse() }), 200, 'reorder stops');
  ok(r.json?.trip?.stops?.[0]?.id === ids[ids.length - 1], 'reorder applied');
  await expect(a1.put(`/api/admin/trips/${trip.id}`, { ...tripBase, truck_name: 'QA-TRUCK-2', gallons_capacity: 2 }), 200, 'edit trip');
  r = await a1.get(`/api/admin/trips/${trip.id}`);
  ok(r.json?.trip?.over_capacity === true, 'over-capacity warning when capacity 2', JSON.stringify(r.json?.trip?.over_capacity));
  await expect(a1.put(`/api/admin/trips/${trip.id}`, { ...tripBase, truck_name: 'QA-TRUCK-2' }), 200, 'fix capacity');
  ok(trip?.vehicle_type === 'truck', 'new trip defaults to a truck', trip?.vehicle_type);
  await expect(a1.put(`/api/admin/trips/${trip.id}`, { ...tripBase, vehicle_type: 'motorcycle' }), 422, 'unknown vehicle refused');
  r = await expect(a1.put(`/api/admin/trips/${trip.id}`, { ...tripBase, vehicle_type: 'tricycle', truck_name: 'QA-TRIKE', gallons_capacity: 12 }), 200, 'switch trip to a tricycle');
  ok(r.json?.trip?.vehicle_type === 'tricycle' && r.json?.trip?.truck_name === 'QA-TRIKE' && r.json?.trip?.gallons_capacity === 12, 'tricycle saved', JSON.stringify(r.json?.trip && [r.json.trip.vehicle_type, r.json.trip.truck_name, r.json.trip.gallons_capacity]));
  r = await a1.get('/api/admin/trips');
  ok(r.json?.trips?.find(t => t.id === trip.id)?.vehicle_type === 'tricycle', 'trips list shows tricycle');
  await expect(a1.put(`/api/admin/trips/${trip.id}`, { ...tripBase, truck_name: 'QA-TRUCK-2' }), 200, 'back to a truck');
  r = await expect(a1.get('/api/admin/trips'), 200, 'trips list');
  ok(r.json?.trips?.some(t => t.id === trip.id), 'trip in list');
  r = await cust.get(`/api/orders/${oCod.id}`);
  ok(r.json?.order?.status === 'scheduled', 'order is scheduled', r.json?.order?.status);

  // Cancel-trip flow on a second trip
  r = await expect(a1.post('/api/admin/trips', { ...tripBase, order_ids: [oExp.id] }), 201, 'second trip');
  const trip2 = r.json?.trip;
  await expect(a1.post(`/api/admin/trips/${trip2.id}/cancel`), 200, 'cancel planned trip');
  r = await cust.get(`/api/orders/${oExp.id}`);
  ok(r.json?.order?.status === 'pending', 'order back to pending after trip cancel', r.json?.order?.status);

  sec('14. Driver app: start trip, gallon pool');
  const d1 = new S('driver1'); await login(d1, 'driver1@aquafresh.test');
  const d2 = new S('driver2'); await login(d2, 'driver2@aquafresh.test');
  r = await expect(d1.get('/api/driver/trips'), 200, 'driver trips');
  ok(r.json?.trips?.some(t => t.id === trip.id), 'driver sees trip');
  await expect(d2.get(`/api/driver/trips/${trip.id}`), 403, "other branch driver can't open trip");
  await expect(d1.get('/api/admin/orders'), 403, 'driver blocked from admin');
  r = await expect(a1.get('/api/admin/gallons?branch_id=1'), 200, 'gallon pool');
  const poolBefore = JSON.stringify(r.json).match(/"filled":(\d+)/)?.[1];
  await expect(d1.post(`/api/driver/trips/${trip.id}/filled`, { filled: -1 }), 422, 'report filled negative');
  await expect(d1.post(`/api/driver/trips/${trip.id}/filled`, { filled: 65 }), 200, 'report 65 filled');
  r = await a1.get(`/api/admin/trips/${trip.id}`);
  ok(r.json?.trip?.gallon_stock?.filled === 65 && r.json.trip.gallon_stock.empty === 15, 'pool: 65 filled, 15 empty (5 refilled)', JSON.stringify(r.json?.trip?.gallon_stock));
  const stopsBefore = r.json?.trip?.stops;
  await expect(d1.post(`/api/stops/${stopsBefore[0].id}/done`, {}), 409, 'stop before trip start');
  r = await expect(d1.post(`/api/driver/trips/${trip.id}/start`), 200, 'driver starts trip');
  ok(r.json?.trip?.status === 'on_the_way' && r.json.trip.gallon_stock.filled === 58, 'trip on the way, 7 filled loaded', JSON.stringify([r.json?.trip?.status, r.json?.trip?.gallon_stock]));
  await expect(d1.post(`/api/driver/trips/${trip.id}/start`), 409, 'start twice');
  r = await cust.get(`/api/orders/${oCod.id}`);
  ok(r.json?.order?.status === 'out_for_delivery', 'order out for delivery', r.json?.order?.status);
  await expect(d1.post(`/api/driver/trips/${trip.id}/finish`), 409, 'finish with pending stops');
  await expect(a1.post(`/api/admin/trips/${trip.id}/cancel`), 200, 'cancel just-started trip (allowed, no stops recorded)');
  r = await a1.get(`/api/admin/trips/${trip.id}`);
  ok(r.json?.trip?.gallon_stock?.filled === 65, 'cancelled trip returned 7 filled', JSON.stringify(r.json?.trip?.gallon_stock));
  r = await cust.get(`/api/orders/${oCod.id}`);
  ok(r.json?.order?.status === 'pending', 'order back to pending after on-road cancel', r.json?.order?.status);
  // Rebuild trip for the delivery run (today, starting early from tomorrow to test that confirmation)
  const tomorrow = new Date(Date.parse(today + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
  r = await expect(a1.post('/api/admin/trips', { ...tripBase, trip_date: tomorrow, order_ids: [oCod.id, oG.id, oPhone.id] }), 201, 'trip for tomorrow');
  const t3 = r.json?.trip;
  await expect(d1.post(`/api/driver/trips/${t3.id}/start`), 409, 'early start needs confirmation');
  r = await expect(d1.post(`/api/driver/trips/${t3.id}/start`, { start_early: true }), 200, 'early start confirmed');
  ok(r.json?.trip?.trip_date === today, 'trip moved to today', r.json?.trip?.trip_date);
  const stops = Object.fromEntries(r.json.trip.stops.map(s => [s.order.id, s]));
  ok(stops[oCod.id]?.amount_due === 75, 'COD stop amount due 75', String(stops[oCod.id]?.amount_due));
  ok(stops[oG.id]?.amount_due === 0, 'paid GCash stop due 0', String(stops[oG.id]?.amount_due));

  sec('15. Stops: done, short empties, damaged, failed');
  await expect(d1.post(`/api/stops/${stops[oCod.id].id}/done`, { empties_collected: 2 }), 422, 'short empties without note');
  await expect(d1.post(`/api/stops/${stops[oCod.id].id}/done`, { empties_collected: 3, empties_damaged: 1 }), 422, 'damaged without reason');
  await expect(d1.post(`/api/stops/${stops[oCod.id].id}/done`, { empties_collected: 2, empties_damaged: 3, notes: 'x' }), 422, 'damaged > collected');
  await expect(d2.post(`/api/stops/${stops[oCod.id].id}/done`, {}), 403, "other crew can't record stop");
  r = await expect(d1.post(`/api/stops/${stops[oCod.id].id}/done`, { empties_collected: 2, empties_damaged: 1, damage_reason: 'cracked', notes: 'One gallon missing' }, { photo: PNG, damage_photo: PNG }), 200, 'COD stop done (2 of 3 back, 1 cracked)');
  let s1 = r.json?.trip?.stops?.find(s => s.order.id === oCod.id);
  ok(s1?.charges === 240, 'charges: 1×₱140 shortfall + 1×₱100 damage = ₱240', String(s1?.charges));
  ok(s1?.cash_collected === 315, 'cash collected 75 + 240 = 315', String(s1?.cash_collected));
  ok(s1?.proof_photo_url && s1?.damage_photo_url, 'proof & damage photos saved');
  ok(r.json?.trip?.gallon_stock?.empty === 16 && r.json.trip.gallon_stock.damaged === 1, 'pool: +1 empty, +1 damaged', JSON.stringify(r.json?.trip?.gallon_stock));
  r = await cust.get(`/api/orders/${oCod.id}`);
  ok(r.json?.order?.status === 'delivered' && r.json.order.total === 315, 'order delivered, total now 315', JSON.stringify([r.json?.order?.status, r.json?.order?.total]));
  r = await cust.get('/api/me/summary');
  ok(r.json?.summary?.gallons_owed === 0, 'customer owes 0 gallons (shortfall was charged)', JSON.stringify(r.json?.summary));
  await expect(d1.post(`/api/stops/${stops[oCod.id].id}/done`, {}), 409, 'record stop twice');
  r = await expect(d1.post(`/api/stops/${stops[oG.id].id}/done`, {}), 200, 'GCash stop done (defaults)');
  s1 = r.json?.trip?.stops?.find(s => s.order.id === oG.id);
  ok(s1?.cash_collected === 0, 'no cash for prepaid GCash', String(s1?.cash_collected));
  r = await cust.get(`/api/orders/${oG.id}`);
  ok(r.json?.order?.status === 'completed', 'prepaid order auto-completed', r.json?.order?.status);
  if (globalThis.gcashShot) await expect(d1.get(globalThis.gcashShot), 200, "driver on the order's trip can fetch its receipt");
  await expect(d1.post(`/api/stops/${stops[oPhone.id].id}/fail`, {}), 422, 'fail without reason');
  await expect(d1.post(`/api/stops/${stops[oPhone.id].id}/fail`, { reason: 'other' }), 422, 'fail "other" without notes');
  r = await expect(d1.post(`/api/stops/${stops[oPhone.id].id}/fail`, { reason: 'not_home' }), 200, 'phone stop failed (not home)');
  ok(r.json?.trip?.gallon_stock?.filled === 60, 'failed stop returned 2 filled (65-7+2)', JSON.stringify(r.json?.trip?.gallon_stock));
  r = await a1.get(`/api/admin/orders/${oPhone.id}`);
  ok(r.json?.order?.status === 'pending', 'failed order back to pending', r.json?.order?.status);

  sec('16. Finish trip & remittance');
  r = await expect(d1.post(`/api/driver/trips/${t3.id}/finish`), 200, 'driver finishes trip');
  ok(r.json?.trip?.cash_collected === 315, 'trip cash 315', String(r.json?.trip?.cash_collected));
  r = await a1.get('/api/admin/trips?status=unremitted');
  ok(r.json?.trips?.some(t => t.id === t3.id), 'trip listed as unremitted');
  await expect(d1.post(`/api/driver/trips/${t3.id}/remittance`, { amount: 300 }), 422, 'remit wrong amount without note');
  await expect(d1.post(`/api/driver/trips/${t3.id}/remittance`, {}), 422, 'remit without amount');
  r = await expect(d1.post(`/api/driver/trips/${t3.id}/remittance`, { amount: 315 }), 200, 'driver hands over ₱315');
  ok(r.json?.trip?.remittance?.status === 'pending', 'remittance pending');
  await expect(a1.post(`/api/admin/trips/${t3.id}/remittance/verify`), 409, 'verify before received');
  await expect(a1.post(`/api/admin/trips/${t3.id}/remittance`, { received_amount: 310 }), 422, 'count mismatch without note');
  r = await expect(a1.post(`/api/admin/trips/${t3.id}/remittance`, { received_amount: 315 }), 200, 'manager counts ₱315');
  ok(r.json?.trip?.remittance?.status === 'received', 'remittance received');
  r = await cust.get(`/api/orders/${oCod.id}`);
  ok(r.json?.order?.status === 'completed' && r.json.order.payment_status === 'paid', 'COD order completed & paid after remit', JSON.stringify([r.json?.order?.status, r.json?.order?.payment_status]));
  await expect(d1.post(`/api/driver/trips/${t3.id}/remittance`, { amount: 315 }), 409, 'driver remit after received');
  await expect(a1.post(`/api/admin/trips/${t3.id}/remittance`, { received_amount: 315 }), 409, 'count twice');
  await expect(a1.post(`/api/admin/trips/${t3.id}/remittance/verify`), 409, 'manager who counted cannot verify');
  const ownV = new S('owner-verify'); await login(ownV, 'owner@aquafresh.test');
  r = await expect(ownV.post(`/api/admin/trips/${t3.id}/remittance/verify`), 200, 'owner verifies remittance');
  ok(r.json?.trip?.remittance?.status === 'verified', 'remittance verified');
  r = await expect(a1.get('/api/admin/remittances'), 200, 'remittances list');
  ok(r.json?.remittances?.some(x => x.trip_id === t3.id), 'remittance listed');
  await expect(cust.post(`/api/orders/${oCod.id}/feedback`, { rating: 5, comment: 'Great crew' }), 200, 'feedback on delivered order');

  sec('17. Inventory & gallon pool');
  r = await expect(a1.get('/api/admin/inventory?branch_id=1'), 200, 'inventory');
  await expect(a1.post('/api/admin/inventory/adjust', { branch_id: 1, product_id: 2, qty: 0, reason: 'restock' }), 422, 'adjust qty 0');
  await expect(a1.post('/api/admin/inventory/adjust', { branch_id: 1, product_id: 2, qty: 5, reason: 'stolen' }), 422, 'adjust bad reason');
  await expect(a1.post('/api/admin/inventory/adjust', { branch_id: 1, product_id: 2, qty: 10, reason: 'restock', note: 'Delivery from supplier' }), 200, 'restock +10');
  await expect(a1.post('/api/admin/inventory/adjust', { branch_id: 1, product_id: 2, qty: 2, reason: 'damaged' }), 200, 'damaged -2');
  await expect(a1.post('/api/admin/inventory/adjust', { branch_id: 2, product_id: 2, qty: 2, reason: 'restock' }), 403, 'adjust other branch blocked');
  r = await a1.get('/api/admin/inventory?branch_id=1');
  const inv = JSON.stringify(r.json);
  // started 40, gcash order -1 (new gallon), walk-in -1, +10, -2 = 46
  ok(/"stock_qty":46/.test(inv), 'stock now 46 (40 -1 -1 +10 -2)', inv.match(/"stock_qty":\d+/g)?.join(','));
  await expect(a1.post('/api/admin/inventory/settings', { branch_id: 1, product_id: 2, low_stock_level: 5 }), 200, 'low stock level');
  await expect(a1.post('/api/admin/gallons/adjust', { branch_id: 1, action: 'refill', qty: 5 }), 200, 'gallons refill 5');
  await expect(a1.post('/api/admin/gallons/adjust', { branch_id: 1, action: 'refill', qty: 0 }), 422, 'gallons refill 0');
  await expect(a1.post('/api/admin/gallons/adjust', { branch_id: 1, action: 'add_new', qty: 3 }), 200, 'gallons add new 3');
  await expect(a1.post('/api/admin/gallons/adjust', { branch_id: 1, action: 'damaged', from: 'filled', qty: 1 }), 200, 'gallons mark damaged');
  await expect(a1.post('/api/admin/gallons/adjust', { branch_id: 1, action: 'dispose', qty: 2 }), 200, 'gallons dispose 2');
  await expect(a1.post('/api/admin/gallons/adjust', { branch_id: 1, action: 'dispose', qty: 50 }), 409, 'dispose more than damaged');
  await expect(a1.post('/api/admin/gallons/adjust', { branch_id: 1, action: 'refill', qty: 500 }), 409, 'refill more than empties');
  await expect(a1.post('/api/admin/gallons/adjust', { branch_id: 1, action: 'correction', filled: 70, empty: 10, damaged: 0 }), 422, 'correction without note');
  await expect(a1.post('/api/admin/gallons/adjust', { branch_id: 1, action: 'correction', filled: 70, empty: 10, damaged: 0, note: 'Physical count' }), 200, 'correction with note');
  r = await expect(a1.get('/api/admin/gallons?branch_id=1'), 200, 'gallon pool after');
  ok(/"filled":70/.test(JSON.stringify(r.json)), 'pool filled = 70');

  sec('18. Staff, branches, products (permissions)');
  const own = new S('owner'); await login(own, 'owner@aquafresh.test');
  r = await expect(a1.get('/api/admin/staff'), 200, 'staff list');
  await expect(a1.post('/api/admin/staff', { first_name: 'New', last_name: 'Helper', role: 'delivery_staff', branch_id: 1 }), 200, 'manager adds helper (no login)');
  await expect(a1.post('/api/admin/staff', { first_name: 'Bad', last_name: 'Mgr', role: 'branch_manager', branch_id: 1, email: `m${rnd}@x.test`, password: 'password123' }), 403, 'manager cannot add manager');
  await expect(a1.post('/api/admin/staff', { first_name: 'Other', last_name: 'Br', role: 'delivery_staff', branch_id: 2 }), 403, 'manager cannot add staff to other branch');
  await expect(own.post('/api/admin/staff', { first_name: 'New', last_name: 'Manager', role: 'branch_manager', branch_id: 2 }), 422, 'manager without login fields');
  r = await expect(own.post('/api/admin/staff', { first_name: 'New', last_name: 'Manager', role: 'branch_manager', branch_id: 2, email: `mgr${rnd}@x.test`, password: 'password123' }), 200, 'owner adds manager');
  const newMgr = r.json?.staff?.find(x => x.email === `mgr${rnd}@x.test`);
  ok(newMgr, 'new manager listed');
  if (newMgr) {
    await expect(own.put(`/api/admin/staff/${newMgr.id}`, { first_name: 'New', last_name: 'Manager', role: 'branch_manager', branch_id: 2, email: `mgr${rnd}@x.test`, is_active: false }), 200, 'owner deactivates manager');
    await expect(new S('x').post('/api/auth/login', { login: `mgr${rnd}@x.test`, password: 'password123' }), 403, 'deactivated account cannot log in');
  }
  await expect(own.put('/api/admin/staff/1', { first_name: 'Owner', last_name: 'X', email: 'owner@aquafresh.test', is_active: false }), 422, 'cannot deactivate self');
  r = await expect(own.get('/api/admin/branches'), 200, 'branches (admin)');
  const b1 = r.json?.branches?.find(b => b.id === 1);
  const bBody = { ...b1, contact_number: b1?.contact_number || '09170000001' };
  r = await expect(a1.put('/api/admin/branches/1', { ...bBody, express_fee: 999 }), 200, 'manager saves branch (fees ignored)');
  ok(r.json?.branches?.find(b => b.id === 1)?.express_fee === b1.express_fee, 'manager could not change express fee', String(r.json?.branches?.find(b => b.id === 1)?.express_fee));
  r = await own.put('/api/admin/branches/1', { ...bBody, express_fee: 60 });
  ok(r.status === 200, 'owner changes express fee', r.status + ' ' + r.text.slice(0, 300));
  await expect(own.put('/api/admin/branches/1', { ...bBody, delivery_radius_km: 0 }), 422, 'bad radius');
  r = await own.post('/api/admin/branches', { ...bBody, name: 'QA Branch', is_active: false });
  ok(r.status === 201 || r.status === 200, 'owner creates branch', r.status + ' ' + r.text.slice(0, 300));
  await expect(a1.post('/api/admin/branches', { ...bBody, name: 'X' }), 403, 'manager cannot create branch');
  r = await own.post('/api/admin/products', { name: 'QA 1L bottle', price: 15, tracks_stock: true });
  ok(r.status === 201 || r.status === 200, 'owner creates product', r.status + ' ' + r.text.slice(0, 300));
  await expect(own.post('/api/admin/products', { name: 'No price' }), 422, 'product without price');
  await expect(a1.post('/api/admin/products', { name: 'X', price: 1 }), 403, 'manager cannot create product');
  r = await own.get('/api/admin/products');
  const qp = r.json?.products?.find(p => p.name === 'QA 1L bottle');
  if (qp) await expect(own.put(`/api/admin/products/${qp.id}`, { ...qp, price: 18 }), 200, 'owner edits product');

  sec('19. Reports, audit, feedback, export');
  r = await expect(a1.get(`/api/admin/reports?from=${today}&to=${today}`), 200, 'reports');
  r = await a1.get(`/api/admin/reports/export?from=${today}&to=${today}`);
  ok(r.status === 200 && /order/i.test(r.text.split('\n')[0]), 'CSV export', r.status + ' ' + r.text.slice(0, 120));
  r = await expect(a1.get('/api/admin/audit'), 200, 'audit log');
  const actions = new Set((r.json?.entries || r.json?.audit || r.json?.items || []).map(e => e.action));
  ok(actions.size > 0, 'audit has entries', [...actions].join(','));
  await expect(a1.get('/api/admin/audit?q=Trip&page=1'), 200, 'audit search');
  // Manual inventory changes (section 17) are in the central audit log, not only the movement tables.
  r = await expect(a1.get('/api/admin/audit?action=inventory&branch_id=1&page_size=100'), 200, 'inventory audit');
  const invActions = (r.json?.entries || r.json?.audit || r.json?.items || []);
  ok(invActions.some(e => e.action === 'stock_adjusted') && invActions.some(e => e.action === 'gallons_adjusted'), 'stock and gallon adjustments audited', [...new Set(invActions.map(e => e.action))].join(','));  r = await expect(a1.get('/api/admin/feedback'), 200, 'feedback list');
  r = await expect(a1.get('/api/admin/feedback'), 200, 'feedback list');
  ok((r.json?.feedback || []).length >= 2, 'feedback listed', String((r.json?.feedback || []).length));
  await expect(a1.get('/api/admin/feedback?rating=5'), 200, 'feedback filter');
  await expect(m2.get('/api/admin/reports?branch_id=1'), 403, 'Manicahan manager cannot read Main reports');
  r = await expect(own.get('/api/admin/overview?days=7'), 200, 'owner business overview');
  ok(r.json?.days === 7 && r.json?.dates?.length === 7 && r.json?.branches?.length >= 2, 'overview covers 7 days and every branch', JSON.stringify(r.json && [r.json.days, r.json.dates?.length, r.json.branches?.length]));
  const ovMain = r.json?.branches?.find(b => b.id === 1);
  ok(ovMain && Math.abs(ovMain.daily.reduce((a, v) => a + v, 0) - ovMain.sales) < 0.01, 'daily sales add up to the period total', JSON.stringify(ovMain && [ovMain.sales, ovMain.daily]));
  r = await expect(own.get('/api/admin/overview?days=5'), 200, 'overview with an odd period');
  ok(r.json?.days === 30, 'odd period falls back to 30 days', String(r.json?.days));
  await expect(a1.get('/api/admin/overview'), 403, 'manager cannot read the owner overview');

  sec('20. Cash closing');
  r = await expect(a1.get(`/api/admin/cash-closing?branch_id=1&date=${today}`), 200, 'cash closing summary');
  const expected = r.json?.summary?.expected_cash;
  ok(typeof expected === 'number', 'expected cash number', JSON.stringify(r.json?.summary));
  console.log('     summary:', JSON.stringify(r.json?.summary));
  await expect(a1.post('/api/admin/cash-closing', { branch_id: 1, date: today, counted_cash: expected + 10 }), 422, 'close day off without note');
  await expect(a1.post('/api/admin/cash-closing', { branch_id: 1, date: tomorrow, counted_cash: 0 }), 422, 'close a future day');
  r = await expect(a1.post('/api/admin/cash-closing', { branch_id: 1, date: today, counted_cash: expected }), 200, 'close the day');
  r = await expect(own.get('/api/admin/cash-closings?reviewed=0'), 200, 'closings to review');
  const cl = r.json?.closings?.find(c => c.closing_date === today && c.branch_id === 1);
  ok(cl, 'closing listed');
  await expect(a1.post(`/api/admin/cash-closings/${cl?.id}/review`, {}), 403, 'manager cannot review');
  await expect(own.post(`/api/admin/cash-closings/${cl?.id}/review`, { notes: 'OK' }), 200, 'owner reviews');
  await expect(a1.post('/api/admin/cash-closing', { branch_id: 1, date: today, counted_cash: expected }), 409, 're-close after review');

  sec('21. Job applications');
  await expect(cust.post('/api/me/applications', { position: 'delivery_staff', branch_id: 1, contact_phone: reg.phone, home_address: 'Bunguiao' }), 422, 'apply without ID file');
  await expect(cust.post('/api/me/applications', { position: 'janitor', branch_id: 1, contact_phone: reg.phone, home_address: 'Bunguiao' }, { file_id: PNG }), 422, 'apply bad position');
  r = await expect(cust.post('/api/me/applications', { position: 'delivery_staff', branch_id: 1, contact_phone: reg.phone, home_address: 'Bunguiao', experience: '2 years' }, { file_id: PNG }), 201, 'apply as delivery staff');
  const app = r.json?.application;
  await expect(cust.post('/api/me/applications', { position: 'delivery_staff', branch_id: 1, contact_phone: reg.phone, home_address: 'Bunguiao' }, { file_id: PNG }), 409, 'second pending application');
  await expect(cust.get('/api/me/applications'), 200, 'my applications');
  r = await expect(a1.get('/api/admin/applications'), 200, 'admin applications');
  ok(r.json?.applications?.some(a => a.id === app?.id), 'application listed');
  await expect(m2.get(`/api/admin/applications/${app?.id}`), 403, 'other branch manager blocked');
  await expect(a1.post(`/api/admin/applications/${app?.id}/reject`, {}), 422, 'reject without reason');
  r = await expect(a1.post(`/api/admin/applications/${app?.id}/approve`, { notes: 'Welcome' }), 200, 'approve application');
  r = await expect(tmp.post('/api/auth/login', { login: email, password: 'newpass123' }), 200, 're-login as approved applicant');
  ok(r.json?.user?.role === 'delivery_staff', 'applicant is now delivery staff', r.json?.user?.role);
  console.log('APPLICANT ' + email + ' newpass123');
  r = await a1.get(`/api/orders/${oCod.id}/messages`);
  ok(r.json?.messages?.[0]?.sender_role === 'customer', 'old chat message still labelled customer after hiring', r.json?.messages?.[0]?.sender_role);
  await expect(a1.post(`/api/admin/applications/${app?.id}/approve`, {}), 409, 'approve twice');
  // rosa applies, gets rejected
  r = await expect(rosa.post('/api/me/applications', { position: 'delivery_staff', branch_id: 1, contact_phone: '09175555555', home_address: 'Bunguiao' }, { file_id: PNG }), 201, 'rosa applies');
  await expect(a1.post(`/api/admin/applications/${r.json?.application?.id}/reject`, { notes: 'No openings' }), 200, 'reject rosa');
  r = await expect(rosa.post('/api/me/applications', { position: 'branch_manager', branch_id: 1, contact_phone: '09175555555', home_address: 'Bunguiao' }, { file_id: PNG }), 201, 'rosa applies as manager');
  await expect(a1.post(`/api/admin/applications/${r.json?.application?.id}/approve`, {}), 403, 'manager cannot approve a manager');
  await expect(a1.post(`/api/admin/applications/${r.json?.application?.id}/reject`, { notes: 'x' }), 403, 'manager cannot reject a manager application');

  sec('22. Notifications');
  r = await expect(rosa.get('/api/notifications'), 200, 'notifications');
  ok(r.json?.unread >= 1, 'rosa has unread', String(r.json?.unread));
  await expect(rosa.post('/api/notifications/read', {}), 200, 'mark all read');
  r = await rosa.get('/api/notifications/count');
  ok(r.json?.unread === 0, 'unread now 0');
  r = await a1.get('/api/notifications');
  ok(r.json?.notifications?.length > 0, 'manager got notifications');
  r = await d1.get('/api/notifications');
  ok(r.json?.notifications?.some(n => /trip/i.test(n.title)), 'driver got trip notifications');

  sec('23. Delete account (privacy)');
  const del = new S('del');
  await expect(del.post('/api/auth/register', { first_name: 'Del', last_name: 'Me', email: `del${rnd}@example.test`, phone: newPhone(4), password: 'password123', privacy_consent: true }), 201, 'register to delete');
  await expect(del.post('/api/addresses', { ...addrBase, contact_number: newPhone(4) }), 201, 'address');
  const dAddr = (await del.get('/api/addresses')).json?.addresses?.[0]?.id;
  r = await expect(del.post('/api/orders', { fulfillment: 'delivery', address_id: dAddr, payment_method: 'cod', items: [{ product_id: 1, qty: 1 }] }), 201, 'order');
  await expect(del.post('/api/auth/delete-account', { password: 'password123' }), 409, 'delete with open order blocked');
  await expect(del.post(`/api/orders/${r.json.order.id}/cancel`, {}), 200, 'cancel it');
  await expect(del.post('/api/auth/delete-account', { password: 'wrong' }), 422, 'delete wrong password');
  // A pending job application with an ID upload: its personal data and files go with the account.
  r = await expect(del.post('/api/me/applications', { position: 'delivery_staff', branch_id: 1, contact_phone: newPhone(4), home_address: 'Purok 9, Bunguiao', experience: 'Driver 3 years' }, { file_id: PNG }), 201, 'apply before deleting');
  const delApp = r.json?.application;
  const delFile = delApp?.files?.[0]?.url?.replace(/^https?:\/\/[^/]+/, '');
  const ownD = new S('owner-del'); await login(ownD, 'owner@aquafresh.test');
  ok(delFile, 'application file url', JSON.stringify(delApp?.files));
  if (delFile) await expect(ownD.get(delFile), 200, 'owner can open the ID before deletion');
  await expect(del.post('/api/auth/delete-account', { password: 'password123' }), 200, 'delete account');
  if (delFile) await expect(ownD.get(delFile), 404, 'ID file deleted with the account');
  r = await expect(ownD.get(`/api/admin/applications/${delApp?.id}`), 200, 'application record kept');
  const ga = r.json?.application;
  ok(ga?.status === 'rejected' && ga.home_address === 'Removed' && !ga.contact_phone && !ga.experience && !ga.files?.length,
    'application anonymised, closed, no files', JSON.stringify(ga && [ga.status, ga.home_address, ga.contact_phone, ga.experience, ga.files?.length, ga.review_notes]));
  if (delFile && process.env.UPLOAD_DIR) {
    ok(!fs.existsSync(process.env.UPLOAD_DIR + '/' + decodeURIComponent(delFile.split('/').pop())), 'ID file removed from disk');
  } else {
    ok(false, 'disk check needs UPLOAD_DIR (run through tests/run.mjs)');
  }
  await expect(new S('x').post('/api/auth/login', { login: `del${rnd}@example.test`, password: 'password123' }), 401, 'deleted user cannot log in');

  sec('24. Manicahan branch end-to-end');
  const carla = new S('carla'); await login(carla, 'carla@example.test');
  const cAddr = (await carla.get('/api/addresses')).json?.addresses?.[0];
  ok(cAddr?.nearest_branch?.id === 2, 'Carla routed to Manicahan', JSON.stringify(cAddr?.nearest_branch));
  r = await expect(carla.post('/api/orders', { fulfillment: 'delivery', address_id: cAddr.id, payment_method: 'cod', items: [{ product_id: 1, qty: 2 }] }), 201, 'Carla orders');
  const oC = r.json?.order;
  r = await expect(m2.post('/api/admin/trips', { branch_id: 2, trip_date: today, truck_name: 'MAN-1', gallons_capacity: 40, driver_id: 8, helper_ids: [12], order_ids: [oC.id] }), 201, 'Manicahan trip');
  const tm = r.json?.trip;
  await expect(a1.get(`/api/admin/trips/${tm.id}`), 403, 'Main manager cannot open Manicahan trip');
  await expect(d2.post(`/api/driver/trips/${tm.id}/start`), 200, 'driver2 starts');
  r = await d2.get(`/api/driver/trips/${tm.id}`);
  await expect(d2.post(`/api/stops/${r.json.trip.stops[0].id}/done`, {}), 200, 'stop done');
  await expect(d2.post(`/api/driver/trips/${tm.id}/finish`), 200, 'finish');
  await expect(d2.post(`/api/driver/trips/${tm.id}/remittance`, { amount: 50 }), 200, 'remit ₱50');
  r = await expect(m2.post(`/api/admin/trips/${tm.id}/remittance`, { received_amount: 40, notes: 'Short ₱10' }), 200, 'count ₱40 (short)');
  ok(r.json?.trip?.remittance?.status === 'discrepancy', 'discrepancy status');
  r = await carla.get(`/api/orders/${oC.id}`);
  ok(r.json?.order?.payment_status === 'paid', 'customer paid ₱50 at the door → order paid; shortfall is on the remittance', JSON.stringify([r.json?.order?.status, r.json?.order?.payment_status]));
  await expect(m2.post(`/api/admin/trips/${tm.id}/remittance/verify`, {}), 422, 'verify discrepancy without note');
  await expect(m2.post(`/api/admin/trips/${tm.id}/remittance/verify`, { notes: 'Driver paid ₱10 later' }), 409, 'manager who counted cannot verify discrepancy');
  const ownM = new S('owner-verify-2'); await login(ownM, 'owner@aquafresh.test');
  await expect(ownM.post(`/api/admin/trips/${tm.id}/remittance/verify`, { notes: 'Driver paid ₱10 later' }), 200, 'owner verifies discrepancy');

  sec('25. Owner sees everything');
  r = await expect(own.get('/api/admin/dashboard'), 200, 'owner dashboard');
  r = await expect(own.get('/api/admin/orders?page=1'), 200, 'owner orders');
  const brs = new Set(r.json?.orders?.map(o => o.branch_id));
  ok(brs.size >= 2, 'owner sees both branches');
  await expect(own.get('/api/admin/orders?branch_id=2'), 200, 'owner filter branch 2');
  await expect(own.get('/api/admin/gallons'), 200, 'owner gallon pools');

  sec('26. Remaining accounts & admin actions');
  for (const [l, role] of [['cashier1@aquafresh.test', 'branch_manager'], ['cashier2@aquafresh.test', 'branch_manager'], ['ben@example.test', 'customer'], ['09171111111', 'owner']]) {
    const s = new S(l); const u = await login(s, l);
    ok(u?.role === role, `${l} role ${role}`, u?.role);
  }
  const c1 = new S('cashier1'); await login(c1, 'cashier1@aquafresh.test');
  const c2 = new S('cashier2'); await login(c2, 'cashier2@aquafresh.test');
  const ben = new S('ben'); await login(ben, 'ben@example.test');
  await expect(c1.get('/api/admin/dashboard'), 200, 'cashier1 dashboard');
  await expect(c2.get('/api/admin/trip-candidates?branch_id=1'), 403, 'cashier2 blocked from Main');
  const bAddr = (await ben.get('/api/addresses')).json?.addresses?.[0];
  ok(bAddr?.nearest_branch?.id === 1, 'Ben routed to Main');
  r = await expect(ben.post('/api/orders', { fulfillment: 'delivery', address_id: bAddr.id, payment_method: 'cod', items: [{ product_id: 2, qty: 2 }] }), 201, 'Ben orders 2 new gallons');
  const oBen = r.json?.order;
  let st = JSON.stringify((await c1.get('/api/admin/inventory?branch_id=1')).json).match(/"product_id":2,[^}]*?"stock_qty":(\d+)/)?.[1];
  // admin quote, admin cancel (stock comes back), customer page
  r = await expect(c1.post('/api/admin/orders/quote', { customer_id: ben.id || 9, fulfillment: 'delivery', address_id: bAddr.id, items: [{ product_id: 1, qty: 2 }] }), 200, 'admin phone-order quote');
  ok(r.json?.quote?.total === 50, 'admin quote ₱50', String(r.json?.quote?.total));
  await expect(c1.post('/api/admin/orders/quote', { fulfillment: 'delivery', items: [{ product_id: 1, qty: 2 }] }), 422, 'admin quote without customer');
  await expect(c1.post(`/api/admin/orders/${oBen.id}/cancel`, {}), 422, 'admin cancel without reason');
  r = await expect(c1.post(`/api/admin/orders/${oBen.id}/cancel`, { reason: 'Customer called to cancel' }), 200, 'admin cancels order');
  ok(r.json?.order?.status === 'cancelled', 'cancelled by admin');
  const st2 = JSON.stringify((await c1.get('/api/admin/inventory?branch_id=1')).json).match(/"product_id":2,[^}]*?"stock_qty":(\d+)/)?.[1];
  ok(Number(st2) === Number(st) + 2, 'cancel returned 2 gallons to stock', `${st} -> ${st2}`);
  await expect(c1.post(`/api/admin/orders/${oCod.id}/cancel`, { reason: 'x' }), 409, 'cannot cancel completed order');
  r = await expect(c1.get('/api/admin/customers/9'), 200, 'admin customer profile');
  ok(r.json?.orders?.some(o => o.id === oBen.id) && r.json?.addresses?.length >= 1, 'profile shows orders & addresses');
  await expect(c2.get(`/api/admin/orders/${oBen.id}`), 403, 'cashier2 cannot open Main order');
  // Admin runs a whole trip from the panel (no driver app)
  r = await expect(ben.post('/api/orders', { fulfillment: 'delivery', address_id: bAddr.id, payment_method: 'cod', items: [{ product_id: 1, qty: 2 }] }), 201, 'Ben orders 2 refills');
  const oBen2 = r.json?.order;
  r = await expect(c1.post('/api/admin/trips', { ...tripBase, order_ids: [oBen2.id, oExp.id, oPhone.id] }), 201, 'cashier1 builds trip');
  const ta = r.json?.trip;
  r = await expect(c1.post(`/api/admin/trips/${ta.id}/start`), 200, 'admin starts trip from panel');
  ok(r.json?.trip?.status === 'on_the_way', 'trip on the way');
  const sx = Object.fromEntries(r.json.trip.stops.map(s => [s.order.id, s]));
  await expect(c2.post(`/api/stops/${sx[oBen2.id].id}/done`, {}), 403, 'other branch manager cannot record stop');
  await expect(c1.post(`/api/stops/${sx[oBen2.id].id}/done`, {}), 200, 'admin records stop done');
  r = await expect(c1.del(`/api/admin/trips/${ta.id}/stops/${sx[oPhone.id].id}`), 200, 'remove stop from moving trip');
  r = await c1.get(`/api/admin/orders/${oPhone.id}`);
  ok(r.json?.order?.status === 'pending', 'removed on-road order back to pending', r.json?.order?.status);
  await expect(c1.post(`/api/admin/trips/${ta.id}/stops`, { order_ids: [oPhone.id] }), 200, 'add stop to moving trip');
  r = await c1.get(`/api/admin/orders/${oPhone.id}`);
  ok(r.json?.order?.status === 'out_for_delivery', 'added order goes straight out for delivery', r.json?.order?.status);
  await expect(c1.post(`/api/admin/trips/${ta.id}/cancel`), 409, 'cannot cancel trip once a stop is recorded');
  r = await c1.get(`/api/admin/trips/${ta.id}`);
  for (const s of r.json.trip.stops.filter(s => s.status === 'pending')) await expect(c1.post(`/api/stops/${s.id}/fail`, { reason: 'other', notes: 'Truck broke down' }), 200, `fail ${s.order.order_no}`);
  r = await expect(c1.post(`/api/admin/trips/${ta.id}/finish`), 200, 'admin finishes trip from panel');
  ok(r.json?.trip?.status === 'completed' && r.json.trip.cash_collected === 50, 'trip completed, ₱50 cash', JSON.stringify([r.json?.trip?.status, r.json?.trip?.cash_collected]));
  await expect(c1.post(`/api/admin/trips/${ta.id}/remittance`, { received_amount: 50 }), 200, 'remittance counted without driver hand-over');
  r = await ben.get(`/api/orders/${oBen2.id}`);
  ok(r.json?.order?.status === 'completed', 'Ben order completed', r.json?.order?.status);
  await expect(ben.post(`/api/orders/${oBen2.id}/feedback`, { rating: 3, comment: 'ok' }), 200, 'Ben rates');
  await expect(m2.get('/api/admin/feedback'), 200, 'Manicahan feedback');
  r = await m2.get('/api/admin/feedback');
  ok(!r.json?.feedback?.some(f => f.order_id === oBen2.id), 'Main feedback hidden from Manicahan');
  // uploads protection
  r = await d1.get(`/api/admin/trips/${t3.id}`);
  r = await a1.get(`/api/admin/trips/${t3.id}`);
  const proof = r.json?.trip?.stops?.find(s => s.proof_photo_url)?.proof_photo_url?.replace(/^https?:\/\/[^/]+/, '');
  ok(proof, 'proof photo url');
  if (proof) {
    await expect(a1.get(proof), 200, 'manager can view proof photo');
    r = await anon.get(proof); ok(r.status >= 400, 'guest cannot view proof photo', String(r.status));
    r = await ben.get(proof); ok(r.status >= 400, 'other customer cannot view proof photo', String(r.status));
  }

  console.log(`\n==== ${pass} passed, ${fail} failed`);
  if (failures.length) { console.log('\nFAILURES:'); failures.forEach(f => console.log(' - ' + f)); }
})().catch(e => { console.error('CRASH in section', section, e); process.exit(2); });
