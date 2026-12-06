// Tiny Chrome DevTools Protocol driver + in-page helpers that act like a person: find fields by
// their label, buttons by their text, and type/click through React properly.
import { spawn } from 'node:child_process';
import fs from 'node:fs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch(profileDir) {
  const chrome = spawn(process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9334',
    `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
  let ver;
  for (let i = 0; i < 60 && !ver; i++) { try { ver = await (await fetch('http://127.0.0.1:9334/json/version')).json(); } catch { await sleep(250); } }
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let seq = 0; const pending = new Map(); const listeners = new Set();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
    else for (const l of listeners) l(m);
  });
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  return { send, listeners, close: () => { ws.close(); chrome.kill(); } };
}

const HELPERS = `
window.T = (() => {
  const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const vis = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const scope = (page) => { if (page) return document; const ms = [...document.querySelectorAll('.modal')].filter(vis); return ms.length ? ms[ms.length - 1] : document; };
  const findBtn = (text, page) => {
    const sc = scope(page);
    const els = [...sc.querySelectorAll('button, a, [role=tab], label.choice, .reason-grid button, .seg button, [role=button]')].filter(vis);
    const t = text.toLowerCase();
    const label = (e) => norm(e.innerText || e.textContent).toLowerCase();
    const aria = (e) => (e.getAttribute('aria-label') || '').toLowerCase();
    return els.find((e) => label(e) === t || aria(e) === t) || els.find((e) => label(e).startsWith(t) || aria(e).startsWith(t)) || els.find((e) => label(e).includes(t));
  };
  const field = (labelText, page) => {
    const sc = scope(page);
    const t = labelText.toLowerCase();
    const labels = [...sc.querySelectorAll('label')].filter((l) => vis(l) || l.htmlFor);
    let l = labels.find((x) => norm(x.childNodes[0]?.textContent || x.innerText).toLowerCase() === t) || labels.find((x) => norm(x.innerText).toLowerCase().startsWith(t));
    if (l) {
      if (l.htmlFor) return document.getElementById(l.htmlFor);
      const inner = l.querySelector('input, select, textarea'); if (inner) return inner;
      const wrap = l.parentElement?.querySelector('input, select, textarea'); if (wrap) return wrap;
    }
    return [...sc.querySelectorAll('input, textarea, select')].find((e) => vis(e) && ((e.placeholder || '').toLowerCase().startsWith(t) || (e.getAttribute('aria-label') || '').toLowerCase().startsWith(t) || (e.autocomplete || '') === labelText));
  };
  const setVal = (el, v) => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  return {
    norm, vis, findBtn, field,
    click(text, page) {
      const b = findBtn(text, page);
      if (!b) throw new Error('no button "' + text + '"');
      if (b.disabled || b.getAttribute('aria-disabled') === 'true') throw new Error('button "' + text + '" is disabled');
      b.scrollIntoView({ block: 'center' }); b.click(); return norm(b.innerText) || b.getAttribute('aria-label');
    },
    fill(labelText, v, page) { const el = field(labelText, page); if (!el) throw new Error('no field "' + labelText + '"'); if (el.disabled) throw new Error('field "' + labelText + '" disabled'); el.focus(); setVal(el, String(v)); return true; },
    select(labelText, want, page) {
      const el = field(labelText, page); if (!el || el.tagName !== 'SELECT') throw new Error('no select "' + labelText + '"');
      const w = String(want).toLowerCase();
      const o = [...el.options].find((o) => o.value.toLowerCase() === w || o.text.toLowerCase() === w) || [...el.options].find((o) => o.text.toLowerCase().includes(w) && o.value);
      if (!o) throw new Error('no option "' + want + '" in "' + labelText + '": ' + [...el.options].map((o) => o.text).join(' / '));
      setVal(el, o.value); return o.text;
    },
    value(labelText, page) { const el = field(labelText, page); return el ? (el.tagName === 'SELECT' ? el.options[el.selectedIndex]?.text : el.value) : null; },
    stepper(name, times = 1, dir = 'Increase') {
      const sc = scope();
      const st = [...sc.querySelectorAll('.stepper')].filter(vis).find((s) => (s.getAttribute('aria-label') || '').toLowerCase().startsWith(name.toLowerCase()));
      if (!st) throw new Error('no stepper "' + name + '": ' + [...sc.querySelectorAll('.stepper')].map((s) => s.getAttribute('aria-label')).join(' / '));
      const b = st.querySelector('button[aria-label="' + dir + '"]');
      for (let i = 0; i < times; i++) { if (b.disabled) throw new Error('stepper ' + name + ' ' + dir + ' disabled'); b.click(); }
      return st.querySelector('input').value;
    },
    has(re) { return new RegExp(re, 'i').test(document.body.innerText); },
    modalOpen() { return [...document.querySelectorAll('.modal')].some(vis); },
    modalText() { const ms = [...document.querySelectorAll('.modal')].filter(vis); return ms.length ? norm(ms[ms.length - 1].innerText).slice(0, 300) : ''; },
    errors() { return [...document.querySelectorAll('.alert-bad, .alert.bad, .field-error, .toast-bad')].filter(vis).map((e) => norm(e.innerText)).filter(Boolean); },
    toasts() { return [...document.querySelectorAll('.toast')].map((e) => norm(e.innerText)); },
  };
})();`;

/** One browser tab in its own cookie jar, with problem logging. */
export async function newTab(b, { name, mobile = false, geo = null, outDir, site }) {
  const { browserContextId } = await b.send('Target.createBrowserContext');
  const { targetId } = await b.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await b.send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => b.send(m, p, sessionId);
  const tab = { name, problems: [], external: [], events: [], S, browserContextId };
  const ignore = [/Download the React DevTools/, /favicon/];
  b.listeners.add((m) => {
    if (m.sessionId !== sessionId) return;
    const p = m.params;
    if (m.method === 'Runtime.exceptionThrown') tab.events.push('JS EXCEPTION: ' + (p.exceptionDetails.exception?.description || p.exceptionDetails.text).split('\n')[0]);
    if (m.method === 'Runtime.consoleAPICalled' && (p.type === 'error')) { const t = p.args.map((a) => a.value ?? a.description ?? '').join(' '); if (!ignore.some((r) => r.test(t))) tab.events.push('console.error: ' + t.slice(0, 200)); }
    if (m.method === 'Network.responseReceived') {
      const u = p.response.url;
      if (u.includes('/api/') && p.response.status >= 500) tab.events.push(`API ${p.response.status} ${u.replace(site, '')}`);
      if (!u.startsWith(site) && !u.startsWith('data:') && !u.startsWith('blob:')) tab.external.push({ host: new URL(u).host, status: p.response.status, url: u.slice(0, 140) });
    }
    if (m.method === 'Network.loadingFailed' && !p.canceled && !/ERR_ABORTED/.test(p.errorText)) tab.events.push('network failed: ' + p.errorText + ' ' + (tab.reqs?.[p.requestId] || ''));
    if (m.method === 'Network.requestWillBeSent') { tab.reqs = tab.reqs || {}; tab.reqs[p.requestId] = p.request.url.slice(0, 120); }
    if (m.method === 'Page.javascriptDialogOpening') { tab.events.push('native dialog: ' + p.message); S('Page.handleJavaScriptDialog', { accept: true }); }
  });
  await S('Runtime.enable'); await S('Network.enable'); await S('Page.enable');
  await S('Page.addScriptToEvaluateOnNewDocument', { source: HELPERS });
  if (mobile) {
    await S('Emulation.setDeviceMetricsOverride', { width: 393, height: 852, deviceScaleFactor: 2, mobile: true });
    await S('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await S('Network.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' });
  } else {
    await S('Emulation.setDeviceMetricsOverride', { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false });
  }
  if (geo) {
    await b.send('Browser.grantPermissions', { origin: site, browserContextId, permissions: ['geolocation'] });
    await S('Emulation.setGeolocationOverride', { latitude: geo.lat, longitude: geo.lng, accuracy: 8 });
  }
  await b.send('Browser.setDownloadBehavior', { behavior: 'allow', browserContextId, downloadPath: outDir + '/downloads', eventsEnabled: true });

  tab.js = async (expr) => {
    const r = await S('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description || r.exceptionDetails.text).split('\n')[0].replace(/^Error: /, ''));
    return r.result.value;
  };
  tab.go = async (hash, wait = 1500) => { await S('Page.navigate', { url: `${site}/?r=${Date.now()}#/${hash.replace(/^#?\//, '')}` }); await sleep(wait); };
  tab.reload = async () => { await S('Page.reload'); await sleep(1500); };
  tab.click = async (text, wait = 700, page = false) => { const r = await tab.js(`T.click(${JSON.stringify(text)}, ${page})`); await sleep(wait); return r; };
  tab.fill = (l, v, page = false) => tab.js(`T.fill(${JSON.stringify(l)}, ${JSON.stringify(v)}, ${page})`);
  tab.select = (l, v, page = false) => tab.js(`T.select(${JSON.stringify(l)}, ${JSON.stringify(v)}, ${page})`);
  tab.stepper = async (n, times = 1, dir = 'Increase') => {
    let v;
    for (let i = 0; i < times; i++) { v = await tab.js(`T.stepper(${JSON.stringify(n)}, 1, ${JSON.stringify(dir)})`); await sleep(250); }
    return v;
  };
  tab.has = (re) => tab.js(`T.has(${JSON.stringify(re)})`);
  tab.hash = () => tab.js('location.hash');
  tab.waitFor = async (re, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await tab.js(`T.has(${JSON.stringify(re)})`).catch(() => false)) return true; await sleep(250); } throw new Error(`timed out waiting for /${re}/`); };
  tab.waitJs = async (expr, ms = 8000, what = expr) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await tab.js(expr).catch(() => null); if (v) return v; await sleep(250); } throw new Error('timed out waiting for ' + what); };
  tab.setFile = async (path, nth = 0) => {
    const { result } = await S('Runtime.evaluate', { expression: `(() => { const m=[...document.querySelectorAll('.modal')].filter(T.vis); const sc=m.length?m[m.length-1]:document; return [...sc.querySelectorAll('input[type=file]')][${nth}] })()` });
    if (!result.objectId) throw new Error('no file input #' + nth);
    await S('DOM.setFileInputFiles', { files: [path], objectId: result.objectId });
    await sleep(500);
  };
  tab.shot = async (label) => {
    const s = await S('Page.captureScreenshot', { format: 'png' });
    const f = `${outDir}/fail_${name}_${label.replace(/[^a-z0-9]+/gi, '_').slice(0, 50)}.png`;
    fs.writeFileSync(f, Buffer.from(s.data, 'base64'));
    return f;
  };
  return tab;
}
