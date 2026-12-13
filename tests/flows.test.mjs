// Clicks through AquaFresh like real people: customer on a phone, managers on a laptop, driver on a phone.
import fs from 'node:fs';
import { launch, newTab, sleep } from './lib/cdp.mjs';

const OUT = process.argv[2];
const SITE = process.env.SITE || 'http://127.0.0.1:5199';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT + '/downloads', { recursive: true });

const b = await launch(OUT + '/profile');
let pass = 0; const fails = []; const notes = [];

// A real camera-sized JPEG (about 3000 px wide) so the app's photo compression runs like on a phone.
const shotTab = await newTab(b, { name: 'cam', outDir: OUT, site: SITE });
await shotTab.S('Page.navigate', { url: 'data:text/html,<body style="margin:0;background:linear-gradient(45deg,%23345,%2389a,%23cde)"><h1 style="font-size:200px;color:white">GALLON</h1></body>' });
await sleep(500);
const cam = await shotTab.S('Page.captureScreenshot', { format: 'jpeg', quality: 95, clip: { x: 0, y: 0, width: 1366, height: 900, scale: 2.4 } });
const PHOTO = OUT + '/camera_photo.jpg';
fs.writeFileSync(PHOTO, Buffer.from(cam.data, 'base64'));
notes.push(`Camera test photo: ${(fs.statSync(PHOTO).size / 1024).toFixed(0)} KB JPEG`);
const PDF = OUT + '/resume.pdf';
fs.writeFileSync(PDF, '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');

async function step(tab, name, fn) {
  const before = tab.events.length;
  try {
    const r = await fn();
    const evs = tab.events.slice(before);
    if (evs.length) { fails.push(`[${tab.name}] ${name}: ${[...new Set(evs)].join(' | ')}`); console.log(`  WARN ${name}: ${evs.join(' | ')}`); }
    else { pass++; console.log(`  ok   ${name}${r && typeof r !== 'object' && r !== true ? ' → ' + r : ''}`); }
    return r;
  } catch (e) {
    const errs = await tab.js('T.errors()').catch(() => []);
    const modal = await tab.js('T.modalText()').catch(() => '');
    const f = await tab.shot(name).catch(() => '');
    fails.push(`[${tab.name}] ${name}: ${e.message}${errs.length ? ' | on screen: ' + errs.join(' ; ') : ''}${modal ? ' | modal: ' + modal.slice(0, 150) : ''} | ${f.split('/').pop()}`);
    console.log(`  FAIL ${name}: ${e.message} ${errs.join(' ; ')}`);
    return null;
  }
}
const expectGone = async (tab, ms = 6000) => tab.waitJs('!T.modalOpen()', ms, 'the popup to close (save failed?)');
const login = async (tab, user, pw = 'password123') => {
  await tab.go('login');
  await tab.fill('Email or mobile number', user);
  await tab.js(`(() => { const e = document.querySelector('input[autocomplete="current-password"]'); e.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e, ${JSON.stringify(pw)}); e.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await tab.js(`document.querySelector('form button[type=submit]').click()`); await sleep(2200);
  const me = await tab.js(`fetch('/api/auth/me').then(r=>r.json()).then(j=>j.user?.email || j.user?.phone)`);
  if (!me) throw new Error('still logged out');
  return me;
};
const orderIdFromHash = async (tab) => Number((await tab.hash()).match(/orders\/(\d+)/)?.[1]) || null;

const rnd = String(Date.now()).slice(-7);
const email = `ui${rnd}@example.test`, phone = '0918' + rnd;

// ======================================================================= CUSTOMER on a phone
console.log('\n=== Customer (Android phone, GPS at a Bunguiao house)');
const cu = await newTab(b, { name: 'customer', mobile: true, geo: { lat: 7.1063, lng: 122.1958 }, outDir: OUT, site: SITE });
await step(cu, 'landing page loads', async () => { await cu.go(''); await cu.waitFor('Clean water'); });
await step(cu, 'sign-up form: empty submit shows errors', async () => {
  await cu.go('signup'); await cu.click('Sign up', 600, true).catch(() => {});
  await cu.click('Create account', 1200, true);
  const errs = await cu.js('T.errors()'); if (!errs.length) throw new Error('no validation messages shown'); return errs.length + ' messages';
});
await step(cu, 'sign up through the form', async () => {
  await cu.fill('First name', 'Uma'); await cu.fill('Last name', 'Interface'); await cu.select('Suffix', '');
  await cu.fill('Email', email); await cu.fill('Mobile number', phone);
  await cu.js(`(() => { const e = document.querySelector('input[autocomplete="new-password"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'password123'); e.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await cu.js(`document.querySelector('.checkbox input').click()`);
  await cu.click('Create account', 2500, true);
  await cu.waitFor('5-Gallon Refill');
});
await step(cu, 'add address: "Use my location" (GPS) → reverse lookup fills place', async () => {
  await cu.go('addresses'); await cu.click('Add your first address', 1500, true);
  await cu.click('Use my location', 500);
  const filled = await cu.waitJs(`(T.value('Barangay')||'').length > 0 && T.value('Barangay') !== 'Select barangay' && T.value('Barangay') !== 'Loading…' ? T.value('Province')+' / '+T.value('City / municipality')+' / '+T.value('Barangay') : ''`, 25000, 'province/city/barangay autofill from GPS');
  return filled;
});
await step(cu, 'save the address', async () => {
  await cu.fill('Recipient name', 'Uma Interface'); await cu.fill('Mobile number', phone);
  await cu.fill('House no. / street / building', 'Purok 4, blue gate'); await cu.fill('Landmark (optional)', 'Near the chapel');
  await cu.click('Save address', 2000); await expectGone(cu); await cu.waitFor('Purok 4');
});
await step(cu, 'map tiles loaded (OpenStreetMap)', async () => {
  await cu.click('Edit', 2500, true);
  const n = await cu.waitJs(`[...document.querySelectorAll('img.leaflet-tile')].filter(i=>i.complete&&i.naturalWidth>0).length`, 12000, 'map tiles');
  await cu.click('Cancel', 500); return n + ' tiles';
});
await step(cu, 'satellite layer toggle', async () => {
  await cu.click('Edit', 2000, true);
  const has = await cu.js(`!!document.querySelector('.leaflet-control-layers, [aria-label*="atellite" i], button[title*="atellite" i]')`);
  if (!has) { await cu.click('Cancel', 400); return 'no satellite toggle on this map'; }
  await cu.js(`(() => { const t=document.querySelector('[aria-label*="atellite" i], button[title*="atellite" i]'); if (t) t.click(); else { const i=[...document.querySelectorAll('.leaflet-control-layers input')]; i[i.length-1]?.click(); } })()`);
  const n = await cu.waitJs(`[...document.querySelectorAll('img.leaflet-tile')].filter(i=>/arcgis/.test(i.src)&&i.complete&&i.naturalWidth>0).length`, 12000, 'satellite tiles');
  await cu.click('Cancel', 400); return n + ' satellite tiles';
});
await step(cu, 'add 3 refills with the + button', async () => { await cu.go(''); return await cu.stepper('5-Gallon Refill', 3); });
let oCod, oG, oPick;
await step(cu, 'checkout → cash on delivery → place order', async () => {
  await cu.go('checkout', 2500);
  await cu.click('Cash on delivery', 400);
  const t = await cu.waitJs(`(() => { const b=T.findBtn('Place order', true); return b && !b.disabled ? b.innerText : '' })()`, 8000, 'Place order button to enable');
  await cu.click('Place order', 2500, true);
  oCod = await orderIdFromHash(cu); if (!oCod) throw new Error('did not land on the order page'); return t.replace(/\s+/g, ' ') + ' → order ' + oCod;
});
await step(cu, 'order page shows tracking', async () => { await cu.waitFor('Order placed'); });
await step(cu, 'second order with GCash', async () => {
  await cu.go(''); await cu.stepper('5-Gallon Refill', 2); await cu.stepper('New Gallon', 1);
  await cu.go('checkout', 2500); await cu.click('GCash', 400);
  await cu.waitJs(`(() => { const b=T.findBtn('Place order', true); return b && !b.disabled })()`, 8000, 'Place order button');
  await cu.click('Place order', 2500, true); oG = await orderIdFromHash(cu); if (!oG) throw new Error('no order page'); return 'order ' + oG;
});
await step(cu, 'upload GCash receipt from the phone camera', async () => {
  await cu.fill('GCash reference number', '1029 384 756');
  await cu.setFile(PHOTO);
  await cu.click('Submit payment', 3000, true); await cu.waitFor('verif');
});
await step(cu, 'chat: message the branch', async () => {
  await cu.click('Message the branch', 1200, true);
  await cu.fill('Type a message…', 'Hello! Blue gate po.');
  await cu.click('Send', 1500); await cu.waitFor('Blue gate po'); await cu.click('Close', 400);
});
await step(cu, 'third order: pick-up, then cancel it', async () => {
  await cu.go(''); await cu.stepper('5-Gallon Refill', 1);
  await cu.go('checkout', 2500); await cu.click('Pick-up', 1200);
  await cu.js(`(() => { const c=[...document.querySelectorAll('label.choice')].find(l=>/Main/.test(l.innerText)); c && c.click(); })()`); await sleep(1500);
  await cu.waitJs(`(() => { const b=T.findBtn('Place order', true); return b && !b.disabled })()`, 8000, 'Place order button');
  await cu.click('Place order', 2500, true); oPick = await orderIdFromHash(cu);
  await cu.click('Cancel order', 900, true);
  if (await cu.js('T.modalOpen()')) { await cu.js(`(() => { const m=[...document.querySelectorAll('.modal')].filter(T.vis).pop(); const ta=m.querySelector('textarea,input'); if(ta){Object.getOwnPropertyDescriptor(ta.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(ta,'Changed my mind'); ta.dispatchEvent(new Event('input',{bubbles:true}));} [...m.querySelectorAll('.modal-foot button')].pop().click(); })()`); await sleep(1500); }
  await cu.waitFor('Cancelled');
});
await step(cu, 'my orders list', async () => { await cu.go('orders'); await cu.waitFor('AF-0'); });
await step(cu, 'notifications page', async () => { await cu.go('notifications'); await cu.waitFor('received'); });
await step(cu, 'account: edit name and save', async () => {
  await cu.go('account', 1500); await cu.fill('Middle name', 'Q', true); await cu.click('Save changes', 1500, true);
  const t = await cu.js('T.toasts().join(" ")'); if (!/sav|updat/i.test(t)) throw new Error('no saved message: ' + t);
});
await step(cu, 'account: change password (wrong current → error, then right)', async () => {
  await cu.fill('Current password', 'nope-nope', true); await cu.fill('New password', 'password456', true); await cu.fill('Confirm new password', 'password456', true);
  await cu.click('Change password', 1500, true);
  if (!(await cu.js('T.errors().length'))) throw new Error('no error for the wrong current password');
  await cu.fill('Current password', 'password123', true); await cu.click('Change password', 1500, true);
  if (await cu.js('T.errors().length')) throw new Error(await cu.js('T.errors().join()'));
});
await step(cu, 'apply as employee (ID photo + resume PDF)', async () => {
  await cu.click('Apply as employee', 1200, true);
  await cu.select('Position', 'Delivery Staff'); await cu.select('Branch', 'Main');
  await cu.fill('Mobile number', phone); await cu.fill('Home address', 'Purok 4, Bunguiao, Zamboanga City');
  await cu.fill('Work experience (optional)', '2 years delivery rider');
  await cu.setFile(PHOTO, 0); await cu.setFile(PDF, 0);
  await cu.click('Send application', 2500); await expectGone(cu);
});
await step(cu, 'log out', async () => { await cu.go('account'); await cu.click('Log out', 2000, true); await cu.waitFor('Welcome back|Log in'); });
await step(cu, 'log in again with the new password', async () => login(cu, email, 'password456'));

// ======================================================================= MANAGER on a laptop
console.log('\n=== Branch manager admin1 (laptop)');
const ad = await newTab(b, { name: 'admin1', geo: { lat: 7.1044, lng: 122.1950 }, outDir: OUT, site: SITE });
await step(ad, 'log in through the form', () => login(ad, 'admin1@aquafresh.test'));
await step(ad, 'dashboard', async () => { await ad.go(''); await ad.waitFor('Sales today'); });
await step(ad, 'orders → open the GCash order → Verify GCash', async () => {
  await ad.go('orders'); await ad.waitFor('AF-0');
  await ad.go(`orders/${oG}`, 2000); await ad.click('Verify GCash', 1200, true);
  if (await ad.js('T.modalOpen()')) await ad.js(`[...[...document.querySelectorAll('.modal')].filter(T.vis).pop().querySelectorAll('.modal-foot button')].pop().click()`);
  await sleep(1500); await ad.waitFor('Paid');
});
await step(ad, 'view the GCash receipt image', async () => {
  const ok = await ad.waitJs(`[...document.querySelectorAll('img')].some(i=>/uploads/.test(i.src)&&i.complete&&i.naturalWidth>0) || [...document.querySelectorAll('a')].some(a=>/uploads/.test(a.href))`, 6000, 'receipt image/link');
  return !!ok;
});
await step(ad, 'reply in chat', async () => {
  await ad.fill('Type a message…', 'Noted po, salamat!', true); await ad.click('Send', 1500, true); await ad.waitFor('salamat');
});
await step(ad, 'orders filters & search', async () => {
  await ad.go('orders?status=to_verify'); await ad.go('orders?q=Uma', 1500); await ad.waitFor('Uma');
});
let phoneOrder;
await step(ad, 'phone order: new customer + pin address with GPS', async () => {
  await ad.go('new-order', 1500);
  await ad.click('New customer', 700, true);
  await ad.fill('First name', 'Felipe', true); await ad.fill('Last name', 'Telepono', true); await ad.fill('Mobile number', '0919' + rnd, true);
  await ad.click('Add customer', 1500, true);
  await ad.click('Add an address', 1500, true);
  await ad.click('Use my location', 500);
  await ad.waitJs(`(T.value('Barangay')||'').length>0 && !/select|loading/i.test(T.value('Barangay'))`, 25000, 'address autofill');
  await ad.fill('Recipient name', 'Felipe Telepono'); await ad.fill('Mobile number', '0919' + rnd); await ad.fill('House no. / street / building', 'Zone 1 corner store');
  await ad.click('Save address', 2500); await expectGone(ad);
  await ad.stepper('', 2); await sleep(1500);
  await ad.waitJs(`(() => { const b=T.findBtn('Save order', true); return b && !b.disabled })()`, 8000, 'Save order to enable');
  await ad.click('Save order', 2500, true);
  phoneOrder = await orderIdFromHash(ad); return 'order ' + phoneOrder + ' ' + (await ad.hash());
});
await step(ad, 'walk-in sale with change', async () => {
  await ad.go('pos', 1500);
  await ad.js(`(() => { const s=[...document.querySelectorAll('select')].find(s=>[...s.options].some(o=>/Main/.test(o.text))); if(!s) return; const o=[...s.options].find(o=>/Main/.test(o.text)); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,o.value); s.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await sleep(800); await ad.stepper('', 3);
  await ad.fill('Amount received', '100');
  await ad.js(`(() => { const b=[...document.querySelectorAll('button')].filter(T.vis).find(b=>/Complete sale/i.test(b.innerText)); if(!b) throw new Error('no sell button: '+[...document.querySelectorAll('button')].filter(T.vis).map(b=>b.innerText.trim()).join(' / ')); b.click(); })()`);
  await sleep(2000); await ad.waitFor('Change'); const t = await ad.js('T.modalText()'); await ad.click('New sale', 800); return t.slice(0, 80);
});
let tripId;
await step(ad, 'plan a trip with every waiting order', async () => {
  await ad.go('trips?new=1', 2500);
  await ad.fill('Vehicle name or plate', 'UI-TRUCK 1');
  await ad.select('Driver', 'Jun');
  // Show every waiting order, not only the ones due today (in the evening new orders are due tomorrow).
  await ad.js(`(() => { const l=[...document.querySelectorAll('.modal label')].find(l=>/Only orders due by this date/.test(l.innerText)); const c=l?.querySelector('input'); if (c?.checked) c.click(); })()`); await sleep(400);
  const n = await ad.js(`(() => { const m=[...document.querySelectorAll('.modal')].filter(T.vis).pop(); const c=[...m.querySelectorAll('input[type=checkbox]')].filter(c=>!c.checked && c.closest('label')?.innerText.match(/AF-/)); c.forEach(x=>x.click()); return c.length; })()`);
  await sleep(500); await ad.click('Create trip', 2500);
  tripId = Number((await ad.hash()).match(/trips\/(\d+)/)?.[1]); if (!tripId) throw new Error('no trip page: ' + (await ad.hash())); return `${n} orders → trip ${tripId}`;
});
await step(ad, 'trip page: route map with stops', async () => {
  await ad.waitJs(`document.querySelectorAll('.leaflet-marker-icon').length >= 2`, 10000, 'markers on trip map'); return await ad.js(`document.querySelectorAll('.leaflet-marker-icon').length + ' markers'`);
});
await step(ad, 'move a stop down', async () => { await ad.click('Move down', 1500, true); });

// ======================================================================= DRIVER on a phone
console.log('\n=== Driver1 (Android phone, GPS near the station)');
const dr = await newTab(b, { name: 'driver1', mobile: true, geo: { lat: 7.1046, lng: 122.1952 }, outDir: OUT, site: SITE });
await step(dr, 'log in through the form', () => login(dr, 'driver1@aquafresh.test'));
await step(dr, 'open the new trip', async () => { await dr.go(`trip/${tripId}`, 2000); await dr.waitFor('UI-TRUCK'); });
await step(dr, 'report filled gallons ready', async () => { await dr.fill('Filled gallons ready', '62'); await dr.click('Report', 1500); await dr.waitFor('62'); });
await step(dr, 'start trip (confirm)', async () => {
  await dr.click('Start trip', 900, true);
  if (await dr.js('T.modalOpen()')) await dr.js(`[...[...document.querySelectorAll('.modal')].filter(T.vis).pop().querySelectorAll('.modal-foot button')].pop().click()`); await sleep(2500);
  await dr.waitFor('On the way');
});
await step(dr, 'Navigate: live GPS + OSRM road route', async () => {
  await dr.click('Navigate', 3000, true);
  await dr.waitJs(`document.querySelectorAll('path.leaflet-interactive').length > 0`, 15000, 'route line on the map');
  const ext = dr.external.filter((x) => /osrm/.test(x.host)).map((x) => x.status);
  await dr.S('Emulation.setGeolocationOverride', { latitude: 7.1052, longitude: 122.1957, accuracy: 8 }); await sleep(2500);
  await dr.click('Close', 600); return 'OSRM responses: ' + ext.join(',');
});
await step(dr, 'stop 1: Delivered & swapped with 1 short + 1 cracked, camera photos', async () => {
  await dr.click('Delivered', 1000, true);
  const exp = await dr.js(`Number((T.modalText().match(/take back (\\d+)/) || [])[1] || 0)`);
  await dr.stepper('Damaged empties', 1);
  if (exp >= 2) await dr.stepper('Empties collected', 1, 'Decrease');
  await dr.click('Cracked', 400);
  await dr.setFile(PHOTO, 0); await dr.setFile(PHOTO, 0);
  await dr.fill('Notes', 'One gallon missing, customer will return next time');
  const box = await dr.js('T.modalText()');
  await dr.click('Save', 3000); await expectGone(dr, 10000);
  return (box.match(/Collect ₱[\d,.]+[^.]*/) || [''])[0];
});
await step(dr, 'chat with the customer from the stop', async () => {
  const b2 = await dr.js(`!!T.findBtn('Text', true) || !!T.findBtn('Message', true)`);
  if (!b2) return 'no chat button on next stop';
  await dr.click('Text', 1200, true).catch(() => dr.click('Message', 1200, true));
  await dr.fill('Type a message…', 'Nasa labas na po kami'); await dr.click('Send', 1200); await dr.click('Close', 400);
});
await step(dr, 'remaining stops: first one failed (not home), rest delivered', async () => {
  let i = 0;
  while (await dr.js(`!!T.findBtn('Failed', true)`)) {
    if (i === 0) { await dr.click('Failed', 900, true); await dr.click('Nobody', 300); await dr.click('Mark failed', 2500); }
    else { await dr.click('Delivered', 900, true); await dr.click('Save', 2500); }
    await expectGone(dr, 10000); if (++i > 10) break;
  }
  return i + ' stops';
});
await step(dr, 'finish trip', async () => {
  await dr.click('Finish trip', 900, true); if (await dr.js('T.modalOpen()')) await dr.click('Finish trip', 2000); await dr.waitFor('Completed|finished|hand over');
});
await step(dr, 'hand over the cash', async () => {
  await dr.click('I handed over the cash', 1000, true);
  const v = await dr.js(`T.value('Cash you are handing over (₱)')`);
  await dr.click('Confirm', 2000); await expectGone(dr); return '₱' + v;
});

// ======================================================================= MANAGER again
console.log('\n=== Branch manager admin1: cash, stock, team, settings');
await step(ad, 'count the trip cash → Confirm receipt', async () => {
  await ad.go(`trips/${tripId}`, 2000); await ad.click('Receive cash', 1000, true);
  const exp = await ad.js(`(T.modalText().match(/₱([\\d,]+\\.\\d\\d)/)||[])[1]`);
  await ad.fill('Cash you counted', (exp || '0').replace(/,/g, ''));
  await ad.js(`[...[...document.querySelectorAll('.modal')].filter(T.vis).pop().querySelectorAll('.modal-foot button')].pop().click()`); await sleep(2000);
  await expectGone(ad); await ad.waitFor('Received'); return '₱' + exp;
});
await step(ad, 'manager who counted cannot verify (another manager or the owner does)', async () => {
  await ad.waitFor('Counted by you');
});
await step(ad, 'delivered COD order now completed & paid; "not home" order back in queue', async () => {
  await ad.go(`orders/${phoneOrder}`, 1500); await ad.waitFor('Completed'); await ad.waitFor('Paid');
  const st = await ad.js(`fetch('/api/admin/orders/${oCod}').then(r=>r.json()).then(j=>j.order.status)`);
  if (st !== 'pending' && st !== 'completed') throw new Error('order ' + oCod + ' is ' + st);
  return `order ${oCod}: ${st}`;
});
await step(ad, 'dispatch page', async () => { await ad.go('dispatch'); await ad.waitFor('Dispatch|queue|area|No orders'); });
await step(ad, 'inventory: adjust stock (+10 restock)', async () => {
  await ad.go('inventory', 1500); await ad.click('Adjust stock', 1000, true);
  await ad.click('Restock', 300); await ad.fill('Quantity', '10');
  await ad.click('Save', 1800); await expectGone(ad);
});
await step(ad, 'gallon pool: refill 3 empties', async () => {
  await ad.click('Refill', 1000, true); await ad.fill('How many gallons?', '3'); await ad.click('Save', 1800); await expectGone(ad);
});
await step(ad, 'gallon pool: add 2 new, mark 1 damaged', async () => {
  await ad.click('Add new', 1000, true); await ad.fill('How many gallons?', '2'); await ad.click('Save', 1800); await expectGone(ad);
  await ad.click('Damaged', 1000, true); await ad.fill('How many gallons?', '1'); await ad.click('Save', 1800); await expectGone(ad);
});
await step(ad, 'gallon pool: correct counts needs a note', async () => {
  await ad.click('Correct counts', 1000, true); await ad.fill('Filled', '70'); await ad.click('Save', 1200);
  const blocked = await ad.js('T.modalOpen()'); if (!blocked) throw new Error('saved without a note');
  await ad.fill('Note', 'Physical count'); await ad.click('Save', 1800); await expectGone(ad);
});
await step(ad, 'job application: approve', async () => {
  await ad.go('applications', 1500); await ad.click('Uma', 1500, true).catch(() => ad.click('View', 1500, true));
  await ad.click('Approve', 1000, true); await ad.click('Confirm approval', 2000); await ad.waitFor('Approved');
});
await step(ad, 'staff: add a helper', async () => {
  await ad.go('staff', 1500); await ad.click('Add staff', 1000, true);
  await ad.fill('First name', 'Helper'); await ad.fill('Last name', 'Uno'); await ad.select('Role', 'Delivery Staff').catch(() => {});
  await ad.js(`[...[...document.querySelectorAll('.modal')].filter(T.vis).pop().querySelectorAll('.modal-foot button')].pop().click()`); await sleep(2000); await expectGone(ad); await ad.waitFor('Helper Uno');
});
await step(ad, 'customers: search & open profile', async () => {
  await ad.go('customers', 1500); await ad.fill('Search', 'Felipe', true).catch(() => ad.js(`(()=>{const i=[...document.querySelectorAll('input')].find(T.vis); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'Felipe'); i.dispatchEvent(new Event('input',{bubbles:true}));})()`));
  await sleep(1500); await ad.click('Felipe', 1500, true); await ad.waitFor('Telepono');
});
await step(ad, 'branch settings: edit and save (hours)', async () => {
  await ad.go('branches', 1500); await ad.click('Edit branch', 1200, true);
  await ad.fill('Closes', '21:30'); await ad.click('Save branch', 2000); await expectGone(ad);
});
await step(ad, 'reports: ranges + CSV export download', async () => {
  await ad.go('reports', 2000); await ad.click('7 days', 1200, true); await ad.click('Today', 1200, true);
  const r = await ad.js(`(async () => {
    const a = [...document.querySelectorAll('a[download]')].find((a) => /CSV/.test(a.innerText));
    if (!a) throw new Error('no export link');
    const res = await fetch(a.href); const t = await res.text();
    return { status: res.status, type: res.headers.get('content-type'), disp: res.headers.get('content-disposition'), rows: t.trim().split(String.fromCharCode(10)).length - 1 };
  })()`);
  if (r.status !== 200 || !/csv/.test(r.type) || r.rows < 1) throw new Error(JSON.stringify(r));
  return `${r.rows} rows · ${r.disp}`;
});
await step(ad, 'cash closing: count the drawer and close the day', async () => {
  await ad.go('cash-closing', 2000);
  const exp = await ad.js(`(document.body.innerText.match(/Expected[^₱]*₱([\\d,]+\\.\\d\\d)/)||[])[1]`);
  await ad.fill('Cash you counted (₱)', (exp || '0').replace(/,/g, ''), true);
  await ad.js(`(() => { const b=[...document.querySelectorAll('button')].filter(T.vis).find(b=>/close (the )?day|save closing|submit/i.test(b.innerText)); if(!b) throw new Error('no close-day button: '+[...document.querySelectorAll('button')].filter(T.vis).map(b=>b.innerText.trim()).filter(Boolean).join(' / ')); b.click(); })()`);
  await sleep(2000); if (await ad.js('T.errors().length')) throw new Error(await ad.js('T.errors().join()')); return '₱' + exp;
});
await step(ad, 'audit log lists the money actions', async () => { await ad.go('audit', 1500); await ad.waitFor('Remittance|GCash'); });
await step(ad, 'feedback page', async () => { await ad.go('feedback', 1500); });
await step(ad, 'notifications bell', async () => { await ad.click('Notifications', 1200, true); await ad.click('Close', 400).catch(() => {}); });

// ======================================================================= OWNER
console.log('\n=== Owner (laptop)');
const ow = await newTab(b, { name: 'owner', outDir: OUT, site: SITE });
await step(ow, 'log in by mobile number', () => login(ow, '0917 111 1111'));
await step(ow, 'switch branch filter to Manicahan', async () => {
  await ow.go('', 1500);
  await ow.js(`(() => { const s=[...document.querySelectorAll('select')].find(s=>[...s.options].some(o=>/Manicahan/.test(o.text))); const o=[...s.options].find(o=>/Manicahan/.test(o.text)); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,o.value); s.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await sleep(1500); await ow.waitFor('Manicahan');
});
await step(ow, 'review the cash closing', async () => {
  await ow.js(`(() => { const s=[...document.querySelectorAll('select')].find(s=>[...s.options].some(o=>/All branches/.test(o.text))); const o=[...s.options].find(o=>/All branches/.test(o.text)); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,o.value); s.dispatchEvent(new Event('change',{bubbles:true})); })()`); await sleep(1200);
  await ow.go('cash-closing', 2000); await ow.click('To review', 1200, true); await ow.click('Review', 1000, true);
  await ow.fill('Note', 'Checked').catch(() => {}); await ow.click('Mark reviewed', 2000); await expectGone(ow);
});
await step(ow, 'verify the remittance admin1 counted', async () => {
  await ow.go(`trips/${tripId}`, 2000); await ow.click('Verify remittance', 1000, true); await ow.click('Mark verified', 2000); await expectGone(ow); await ow.waitFor('Verified');
});
await step(ow, 'products: add a product', async () => {
  await ow.go('products', 1500); await ow.click('Add product', 1000, true);
  await ow.fill('Name', 'Ice tube pack'); await ow.fill('Price (₱)', '25'); await ow.click('Save', 2000); await expectGone(ow); await ow.waitFor('Ice tube pack');
});
await step(ow, 'branches: change express fee (owner only)', async () => {
  await ow.go('branches', 1500); await ow.click('Edit branch', 1200, true); await ow.fill('Express fee (₱ / order)', '55'); await ow.click('Save branch', 2000); await expectGone(ow);
});

// ======================================================================= Approved applicant becomes staff
console.log('\n=== Hired applicant (phone)');
await step(cu, 'after approval, the customer logs in again and gets the driver app', async () => {
  await cu.go('account'); await cu.click('Log out', 1500, true).catch(() => {});
  await login(cu, email, 'password456'); await cu.go(''); await cu.waitFor('No trips assigned|Delivery Staff');
});

// ======================================================================= external services summary
const ext = [cu, ad, dr, ow].flatMap((t) => t.external);
const byHost = {};
for (const e of ext) { const k = e.host; byHost[k] = byHost[k] || { ok: 0, bad: 0, codes: new Set() }; (e.status < 400 ? byHost[k].ok++ : byHost[k].bad++); byHost[k].codes.add(e.status); }
console.log('\n=== External services used during the run');
for (const [h, v] of Object.entries(byHost)) console.log(`  ${h}: ${v.ok} ok, ${v.bad} failed (${[...v.codes].join(',')})`);
for (const t of [cu, ad, dr, ow]) for (const e of t.events) if (!fails.some((f) => f.includes(e))) fails.push(`[${t.name}] background: ${e}`);

console.log(`\n${notes.join('\n')}`);
console.log(`\n==== ${pass} steps passed, ${fails.length} problems`);
fails.forEach((f) => console.log(' - ' + f));
b.close();
process.exit(0);
