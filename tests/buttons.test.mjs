// Presses every non-committing button on every page for every role, desktop and phone.
import fs from 'node:fs';
import { launch, newTab, sleep } from './lib/cdp.mjs';

const OUT = process.argv[2];
const SITE = process.env.SITE || 'http://127.0.0.1:5199';
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
const b = await launch(OUT + '/profile');

// Buttons that commit or destroy something (already exercised with real data in flows.mjs).
const SKIP = /log ?out|delete|remove|cancel (order|trip)|reject|start (trip|today)|finish|mark (failed|paid|verified|reviewed)|verify|approve|place order|^save|save (order|branch|address|changes)|confirm|complete sale|^send|create|submit|^report$|close the day|delivered|^failed|add customer|handed|change password|apply as|add staff$|receive cash|move (up|down)|print|resubmit|edit rating|set default|^call$|navigate$|^text$/i;

const admin = ['', 'orders', 'orders/6', 'orders/7', 'new-order', 'pos', 'trips', 'trips/1', 'remittances', 'dispatch', 'cash-closing', 'audit',
  'applications', 'inventory', 'customers', 'staff', 'reports', 'feedback', 'branches', 'products', 'account'];
const roles = [
  { who: 'owner@aquafresh.test', pages: admin },
  { who: 'admin1@aquafresh.test', pages: admin },
  { who: 'admin2@aquafresh.test', pages: admin.filter((p) => !/\d/.test(p)) },
  { who: 'driver1@aquafresh.test', pages: ['', 'trip/1'] },
  { who: 'rosa@example.test', pages: ['', 'checkout', 'orders', 'orders/1', 'addresses', 'account', 'notifications'] },
  { who: 'customer-ui', pages: ['', 'checkout', 'orders', 'orders/6', 'orders/7', 'addresses', 'account', 'notifications'] },
  { who: null, pages: ['', 'login', 'signup'] },
];
const uiCustomer = process.argv[3];
roles.find((r) => r.who === 'customer-ui').who = uiCustomer;

const problems = []; let clicks = 0, pages = 0;
for (const role of roles) {
  for (const mobile of [false, true]) {
    const t = await newTab(b, { name: (role.who || 'guest') + (mobile ? '@phone' : '@laptop'), mobile, geo: { lat: 7.1063, lng: 122.1958 }, outDir: OUT, site: SITE });
    await t.go('');
    if (role.who) {
      const pw = role.who === uiCustomer ? 'password456' : 'password123';
      await t.js(`fetch('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({login:${JSON.stringify(role.who)},password:${JSON.stringify(pw)}})}).then(r=>r.status)`);
    }
    for (const p of role.pages) {
      await t.go(p, 1800); pages++;
      // Collect a description of each pressable control, then press them one by one from a fresh page.
      const list = await t.js(`[...document.querySelectorAll('button, [role=tab], a.btn, .seg button, label.choice, .chip, summary')].filter(T.vis)
        .map((e, i) => ({ i, text: (T.norm(e.innerText) || e.getAttribute('aria-label') || e.title || '').slice(0, 40), disabled: e.disabled }))`);
      const todo = list.filter((x) => x.text && !x.disabled && !SKIP.test(x.text));
      const seen = new Set();
      for (const c of todo) {
        if (seen.has(c.text)) continue; seen.add(c.text);
        const before = t.events.length;
        const hashBefore = await t.hash();
        try {
          await t.js(`(() => { const els=[...document.querySelectorAll('button, [role=tab], a.btn, .seg button, label.choice, .chip, summary')].filter(T.vis);
            const e = els.find(e => (T.norm(e.innerText) || e.getAttribute('aria-label') || e.title || '').slice(0,40) === ${JSON.stringify(c.text)});
            if (!e) return 'gone'; e.scrollIntoView({block:'center'}); e.click(); return 'ok'; })()`);
          clicks++;
          await sleep(700);
          // A popup opened: look at it, press its harmless tabs/toggles, then close it.
          if (await t.js('T.modalOpen()')) {
            await t.js(`(() => { const m=[...document.querySelectorAll('.modal')].filter(T.vis).pop(); [...m.querySelectorAll('.seg button, [role=tab], .reason-grid button')].filter(T.vis).slice(0,6).forEach(b=>b.click()); })()`);
            await sleep(400);
            await t.js(`(() => { const m=[...document.querySelectorAll('.modal')].filter(T.vis).pop(); const x=m && (m.querySelector('.modal-close') || [...m.querySelectorAll('button')].find(b=>/^(cancel|back|close|keep)/i.test(b.innerText.trim()))); x && x.click(); })()`);
            await sleep(400);
            if (await t.js('T.modalOpen()')) { await t.S('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(300); }
            if (await t.js('T.modalOpen()')) problems.push(`[${t.name} #/${p}] popup from "${c.text}" could not be closed`);
          }
          const blank = await t.js(`(document.getElementById('root')?.innerText || '').trim().length < 20`);
          if (blank) problems.push(`[${t.name} #/${p}] page went blank after pressing "${c.text}"`);
          if ((await t.hash()) !== hashBefore) await t.go(p, 1200);
        } catch (e) { problems.push(`[${t.name} #/${p}] "${c.text}": ${e.message}`); await t.go(p, 1200); }
        const ev = t.events.slice(before);
        for (const x of new Set(ev)) problems.push(`[${t.name} #/${p}] after "${c.text}": ${x}`);
      }
    }
    await b.send('Target.disposeBrowserContext', { browserContextId: t.browserContextId });
    console.log(`done ${t.name}`);
  }
}
console.log(`\nPages: ${pages}, buttons pressed: ${clicks}`);
console.log(problems.length ? 'PROBLEMS:\n' + [...new Set(problems)].join('\n') : 'No problems found.');
b.close(); process.exit(0);
