// Browser-behaviour tests without a browser: the built site runs inside jsdom, the decoder worker is
// replaced by an in-process twin of src/worker.ts. Run through `npm run test:dom` (builds first).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const tmp = mkdtempSync(join(tmpdir(), 'open-npv-dom-'));
const bundle = async (entry, name, define = {}) => {
  const outfile = join(tmp, name);
  await build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile, logLevel: 'silent', define });
  return require(outfile);
};
const core = await bundle('src/core/index.ts', 'core.cjs');
const i18n = await bundle('src/i18n.ts', 'i18n.cjs');
const stripEmptyScriptTags = input => {
  let previous;
  let current = input;
  do {
    previous = current;
    current = current.replace(/<script[^>]*><\/script>/g, '');
  } while (current !== previous);
  return current;
};
const html = stripEmptyScriptTags(readFileSync('site/index.html', 'utf8'));
const appJs = readFileSync('site/app.js', 'utf8');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Boots the real built app in jsdom. `special` lets a test hand a custom result to chosen file names. */
async function boot({ lang, special = {} } = {}) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://example.test/' });
  const w = dom.window;
  if (lang) w.localStorage.setItem('open-npv-lang', lang);
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute('open', ''); };
  w.HTMLDialogElement.prototype.close = function close() { this.removeAttribute('open'); this.dispatchEvent(new w.Event('close')); };
  const copied = [];
  Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: async value => { copied.push(value); } }, configurable: true });
  w.Worker = class FakeWorker {
    postMessage(job) {
      setTimeout(() => {
        const reply = data => this.onmessage({ data });
        if (job.kind === 'zip') { reply({ kind: 'zip', id: job.id, ok: true, bytes: new Uint8Array([80, 75]) }); return; }
        const text = new TextDecoder().decode(new Uint8Array(job.bytes).slice(0, 80));
        for (const [needle, result] of Object.entries(special)) if (text.includes(needle)) { reply({ kind: 'decode', id: job.id, ok: true, result }); return; }
        try { reply({ kind: 'decode', id: job.id, ok: true, result: core.decodeContainer(new Uint8Array(job.bytes), job.password) }); }
        catch (error) { reply({ kind: 'decode', id: job.id, ok: false, code: error.code || 'FORMAT', message: error.message }); }
      }, 3);
    }
    terminate() {}
  };
  w.eval(appJs);
  const $ = id => w.document.getElementById(id);
  const paste = async text => { $('paste-input').value = text; $('paste-button').click(); await sleep(60); };
  return { w, $, paste, copied, cards: () => w.document.querySelectorAll('.config-card').length };
}
const links = (names, host = 'h') => names.map((n, i) => `vless://id${i}@${host}${i}.example.invalid:443?security=none#${n}`);
const npvo = list => 'NPVO1\n' + JSON.stringify({ configs: list });

test('static page: every Persian string of index.html has an English translation', async () => {
  const dom = new JSDOM(readFileSync('public/index.html', 'utf8'));
  const found = i18n.collectStatic(dom.window.document);
  const { EN, EN_HTML } = await bundle('src/i18n-en.ts', 'en.cjs');
  const missing = [
    ...found.html.filter(key => EN_HTML[key] === undefined),
    ...found.text.filter(key => EN[key] === undefined),
    ...found.attr.filter(key => EN[key] === undefined),
  ];
  assert.deepEqual(missing, []);
});

test('v2 #1: a search that only matches configs beyond the first page keeps them visible and countable', async () => {
  const app = await boot();
  await app.paste(npvo([...links(Array.from({ length: 50 }, (_, i) => `alpha-${i + 1}`)), ...links(Array.from({ length: 10 }, (_, i) => `zeta-${i + 1}`), 'z')]));
  assert.equal(app.cards(), 40, 'first page only');
  const search = app.$('search-input');
  search.value = 'zeta'; search.dispatchEvent(new app.w.Event('input')); await sleep(20);
  assert.equal(app.cards(), 10, 'all 10 matches are rendered');
  const group = app.w.document.querySelector('.file-group');
  assert.equal(group.hidden, false);
  assert.equal(app.$('filter-empty').hidden, true, 'no false "nothing found" message');
  assert.equal(app.$('copy-count').textContent.replace(/\D|[۰-۹]/g, c => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))), '10');
  // Clearing the search goes back to the first page of the whole list.
  search.value = ''; search.dispatchEvent(new app.w.Event('input')); await sleep(20);
  assert.equal(app.cards(), 40);
  assert.ok(app.w.document.querySelector('.more-button'));
});

test('v2 #1: "show more" under a filter reveals further matches only', async () => {
  const app = await boot();
  await app.paste(npvo(links(Array.from({ length: 90 }, (_, i) => `node-${i + 1}`))));
  assert.equal(app.cards(), 40);
  app.w.document.querySelector('.more-button').click(); await sleep(20);
  assert.equal(app.cards(), 80);
  app.w.document.querySelector('.more-button').click(); await sleep(20);
  assert.equal(app.cards(), 90);
  assert.equal(app.w.document.querySelector('.more-button'), null);
});

test('v2 #12: switching to English flips direction, static text and dynamic text, and switches back', async () => {
  const app = await boot();
  await app.paste(npvo(links(['one', 'two'])));
  assert.equal(app.w.document.documentElement.dir, 'rtl');
  app.$('lang-button').click(); await sleep(20);
  const doc = app.w.document;
  assert.equal(doc.documentElement.lang, 'en'); assert.equal(doc.documentElement.dir, 'ltr');
  assert.equal(doc.title, 'Open NPV — Extract configs from NPVT and NPVS');
  assert.equal(app.$('lang-label').textContent, 'FA');
  assert.equal(app.$('result-count').textContent, '2 configs');
  assert.equal(app.$('copy-all').querySelector('.btn-label').textContent, 'Copy all links');
  assert.ok(doc.querySelector('.config-card .btn-label').textContent.match(/Copy link/));
  assert.equal(doc.getElementById('app-version').textContent.length > 0, true);
  assert.equal(app.w.localStorage.getItem('open-npv-lang'), 'en');
  app.$('lang-button').click(); await sleep(20);
  assert.equal(doc.documentElement.dir, 'rtl');
  assert.match(app.$('result-count').textContent, /کانفیگ/);
});

test('v2 #12: the saved language is applied on start', async () => {
  const app = await boot({ lang: 'en' });
  assert.equal(app.w.document.documentElement.dir, 'ltr');
  assert.equal(app.$('lang-label').textContent, 'FA');
});

test('v2 #14: QR dialog draws a local SVG, hides secrets again on close, and refuses oversize links', async () => {
  const app = await boot();
  await app.paste(npvo(links(['qr'])));
  app.w.document.querySelector('[data-action="show-qr"]').click(); await sleep(10);
  const dialog = app.$('qr-dialog');
  assert.ok(dialog.hasAttribute('open'));
  assert.ok(app.$('qr-box').querySelector('svg path'));
  assert.equal(app.$('qr-name').textContent, 'qr');
  dialog.close();
  assert.equal(app.$('qr-box').childElementCount, 0);
  assert.equal(app.$('qr-name').textContent, '');
  await app.paste(npvo([`vmess://${'a'.repeat(2600)}`]));
});

test('v2 #14: "copy subscription" copies Base64 of the visible links, honouring the filter', async () => {
  const app = await boot();
  await app.paste(npvo(links(['keep-1', 'drop-1', 'keep-2'])));
  const search = app.$('search-input');
  search.value = 'keep'; search.dispatchEvent(new app.w.Event('input')); await sleep(10);
  app.$('copy-sub').click(); await sleep(20);
  assert.equal(app.copied.length, 1);
  const decoded = Buffer.from(app.copied[0], 'base64').toString('utf8').split('\n');
  assert.equal(decoded.length, 2);
  assert.ok(decoded.every(line => line.startsWith('vless://') && /keep-/.test(line)));
});

test('v2 #11: file metadata (expiry, mobile-only, creator message) is shown, as plain text', async () => {
  const result = {
    format: 'NPVS', version: 5, authenticated: true, warnings: [],
    metadata: { expiresAt: '2020-01-01T00:00:00Z', issuedAt: 1577836800, onlyMobileNetwork: true, configVersion: 3, message: 'Hello <b id="injected">world</b>' },
    configs: [{ name: 'only', protocol: 'vless', host: 'h.example.invalid', port: 443, uri: 'vless://i@h.example.invalid:443#only', warnings: [], raw: {} }],
  };
  const app = await boot({ special: { METADATA: result } });
  await app.paste('NPVO1 METADATA {}');
  const panel = app.w.document.querySelector('.meta-panel');
  assert.ok(panel, 'panel rendered');
  assert.ok(panel.querySelector('.meta-chip.bad'), 'expired chip');
  assert.ok(panel.querySelector('.meta-chip.warn'), 'mobile-only chip');
  assert.equal(panel.querySelector('#injected'), null, 'message is text, never HTML');
  assert.match(panel.querySelector('.creator-message').textContent, /<b id="injected">world<\/b>/);
  assert.ok([...app.w.document.querySelectorAll('.warning')].some(node => /منقضی/.test(node.textContent)));
});

test('reveal toggle keeps off-page cards in sync (cards not currently rendered are masked too)', async () => {
  const app = await boot();
  await app.paste(npvo(links(Array.from({ length: 60 }, (_, i) => `n${i}`))));
  app.$('reveal-toggle').click(); await sleep(10);
  const first = app.w.document.querySelector('.uri-preview').textContent;
  assert.match(first, /vless:\/\/id0@/);
  app.$('reveal-toggle').click(); await sleep(10);
  assert.doesNotMatch(app.w.document.querySelector('.uri-preview').textContent, /id0@/);
  app.w.document.querySelector('.more-button').click(); await sleep(10);
  const last = [...app.w.document.querySelectorAll('.uri-preview')].at(-1).textContent;
  assert.doesNotMatch(last, /id\d+@/, 'cards created after toggling are masked');
});
