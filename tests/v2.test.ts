import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { decodeContainer, inspectContainer } from '../src/core/index.js';
import { extractConfigurations, uriConfiguration, validateShareUri } from '../src/core/convert.js';
import { redact, redactUri, skipTextPrefix } from '../src/core/utils.js';
import { qrMatrix } from '../src/qr.js';
import { getLang, setLang, t } from '../src/i18n.js';
import { EN, EN_PATTERNS } from '../src/i18n-en.js';
import type { Json } from '../src/core/types.js';

const require = createRequire(import.meta.url);
const root = new URL('../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root));
const fixture = (name: string) => new Uint8Array(read(`tests/fixtures/${name}`));
const enc = (value: string) => new TextEncoder().encode(value);

const vless = (tag: string, extra: Record<string, Json> = {}): Json => ({
  protocol: 'vless', tag,
  settings: { vnext: [{ address: 'a.example.invalid', port: 443, users: [{ id: `u-${tag}` }] }] },
  streamSettings: { network: 'tcp', finalmask: { x: 1 } }, ...extra,
});
const ssRoot = (extra: Record<string, Json>, method = 'aes-256-gcm'): Json => ({
  outbounds: [{ protocol: 'shadowsocks', settings: { servers: [{ address: 's.example.invalid', port: 8388, method, password: 'p+w/=' }] }, ...extra }],
});

test('v2 #2: raw-only outbounds of one file are not collapsed into one row', () => {
  const rows = extractConfigurations({ remarks: 'r', outbounds: [vless('one'), vless('two'), vless('three')] });
  assert.equal(rows.length, 3);
});

test('v2 #4: Shadowsocks with explicit tcp/none still gets a link; real extras do not', () => {
  assert.ok(extractConfigurations(ssRoot({ streamSettings: { network: 'tcp', security: 'none' } }))[0]!.uri);
  assert.ok(extractConfigurations(ssRoot({ streamSettings: { network: 'raw' } }))[0]!.uri);
  assert.equal(extractConfigurations(ssRoot({ streamSettings: { network: 'ws' } }))[0]!.uri, undefined);
  assert.equal(extractConfigurations(ssRoot({ streamSettings: { security: 'tls' } }))[0]!.uri, undefined);
});

test('v2 #8: Shadowsocks-2022 uses percent-encoded userinfo (SIP002); older ciphers stay Base64URL', () => {
  const modern = extractConfigurations(ssRoot({}, '2022-blake3-aes-256-gcm'))[0]!;
  assert.match(modern.uri!, /^ss:\/\/2022-blake3-aes-256-gcm:p%2Bw%2F%3D@s\.example\.invalid:8388#/);
  validateShareUri(modern.uri!);
  const parsed = uriConfiguration(modern.uri!);
  assert.equal(parsed.host, 's.example.invalid'); assert.equal(parsed.port, 8388);
  const legacy = extractConfigurations(ssRoot({}))[0]!;
  assert.match(legacy.uri!, /^ss:\/\/[A-Za-z0-9_-]+@s\.example\.invalid:8388#/);
  validateShareUri(legacy.uri!);
  const wholeBase64 = `ss://${Buffer.from('aes-256-gcm:pw@1.2.3.4:8388').toString('base64')}`;
  assert.equal(uriConfiguration(wholeBase64).host, '1.2.3.4');
  assert.throws(() => validateShareUri('ss://2022-blake3-aes-256-gcm@host:1#x'), /Shadowsocks/);
});

test('v2 #3: BOM and leading blank lines do not hide NPVT1 / NPVO1 files', () => {
  const body = Buffer.from(fixture('synthetic.npvt'));
  const plain = decodeContainer(new Uint8Array(body)).configs.length;
  assert.ok(plain > 0);
  for (const prefix of [Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('\r\n  '), Buffer.from([0xef, 0xbb, 0xbf, 0x0a])]) {
    const bytes = new Uint8Array(Buffer.concat([prefix, body]));
    assert.equal(inspectContainer(bytes).format, 'NPVT1');
    assert.equal(decodeContainer(bytes).configs.length, plain);
  }
  assert.equal(inspectContainer(enc('\uFEFFNPVO1\n{"configs":[]}')).format, 'NPVO1');
  assert.equal(skipTextPrefix(Uint8Array.of(0x4e, 0x50)).length, 2);
  // Binary NPVS must never be trimmed.
  assert.equal(inspectContainer(fixture('synthetic-v5-app.npvs')).format, 'NPVS');
});

test('v2 #5: one broken v2rayJson string does not abort the whole file', () => {
  const good = { name: 'ok', v2rayProfile: { configType: 5, server: 'example.invalid', serverPort: 443, password: 't', network: 'tcp', security: 'none' } };
  const rows = extractConfigurations({ configs: [good, { name: 'broken', v2rayJson: '{not json' }] });
  assert.equal(rows.length, 2);
  assert.equal(rows[1]!.protocol, 'other');
  assert.ok(rows[1]!.warnings.some(w => w.includes('v2rayJson')));
});

test('v2 #6: QUIC key, mKCP seed and obfs passwords are masked in safe view', () => {
  const quic = extractConfigurations({ outbounds: [{ protocol: 'vless', settings: { vnext: [{ address: 'a.example.invalid', port: 443, users: [{ id: 'u' }] }] },
    streamSettings: { network: 'quic', security: 'none', quicSettings: { security: 'aes-128-gcm', key: 'QUICSECRETKEY', header: { type: 'none' } } } }] })[0]!;
  assert.ok(!JSON.stringify(redact(quic.raw)).includes('QUICSECRETKEY'));
  assert.ok(!redactUri(quic.uri!).includes('QUICSECRETKEY'));
  assert.ok(!redactUri('vless://u@a.example.invalid:443?type=kcp&seed=KCPSEED#x').includes('KCPSEED'));
  assert.ok(redactUri('vless://u@a.example.invalid:443?type=tcp#x').includes('a.example.invalid'));
});

test('v2 #9: allowInsecure and mKCP seed carry a compatibility warning', () => {
  const trojan = extractConfigurations({ outbounds: [{ protocol: 'trojan', settings: { servers: [{ address: 'a.example.invalid', port: 443, password: 'p' }] },
    streamSettings: { network: 'tcp', security: 'tls', tlsSettings: { serverName: 'a.example.invalid', allowInsecure: true } } }] })[0]!;
  assert.ok(trojan.warnings.some(w => w.includes('allowInsecure') && w.includes('pcs')));
});

test('v2 #10: VMess links use the legacy vocabulary (raw → tcp, http → h2)', () => {
  const net = (network: string) => {
    const row = extractConfigurations({ outbounds: [{ protocol: 'vmess', settings: { vnext: [{ address: 'a.example.invalid', port: 443, users: [{ id: '11111111-2222-4333-8444-555555555555', security: 'auto' }] }] }, streamSettings: { network, security: 'none' } }] })[0]!;
    return (JSON.parse(Buffer.from(row.uri!.slice(8), 'base64').toString()) as { net: string }).net;
  };
  assert.equal(net('raw'), 'tcp'); assert.equal(net('http'), 'h2'); assert.equal(net('tcp'), 'tcp');
});

test('v2 #13: device-bound files get one clear, honest message', () => {
  const source = read('src/core/npvs.ts').toString('utf8');
  assert.equal((source.match(/قفل شده است \(پوش گیرنده‌محور\)/g) || []).length, 2);
  assert.ok(EN['این فایل به یک دستگاه یا کلید مشخص قفل شده است (پوش گیرنده‌محور) و بدون کلید خصوصی همان گیرنده باز نمی‌شود؛ این ابزار راهی برای دور زدن این قفل ندارد.']);
});

test('v2 #14: QR matrix is a valid square with finder patterns; oversize input is refused', () => {
  const matrix = qrMatrix('vless://id@host.example.invalid:443?type=tcp#name');
  assert.ok(matrix.length >= 21 && matrix.length === matrix[0]!.length);
  for (const [r, c] of [[0, 0], [0, matrix.length - 7], [matrix.length - 7, 0]] as const) {
    for (let i = 0; i < 7; i++) { assert.ok(matrix[r]![c + i]); assert.ok(matrix[r + 6]![c + i]); assert.ok(matrix[r + i]![c]); assert.ok(matrix[r + i]![c + 6]); }
  }
  assert.ok(qrMatrix(`vmess://${'a'.repeat(1500)}`).length > 21);
  assert.throws(() => qrMatrix('x'.repeat(2400)), /qr-too-long/);
});

/* ---------- i18n ---------- */

const PERSIAN = /[\u0600-\u06FF]/;
function persianLiterals(file: string): Array<{ text: string; template: boolean }> {
  const ts = require('typescript') as typeof import('typescript');
  const source = read(file).toString('utf8');
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true);
  const found: Array<{ text: string; template: boolean }> = [];
  const visit = (node: import('typescript').Node) => {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && PERSIAN.test(node.text)) {
      const parent = node.parent;
      if (!(ts.isPropertyAssignment(parent) && parent.name === node)) found.push({ text: node.text, template: false });
    } else if (ts.isTemplateExpression(node)) {
      const full = node.head.text + node.templateSpans.map((span, i) => `{${i}}${span.literal.text}`).join('');
      if (PERSIAN.test(full)) found.push({ text: full, template: true });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

test('i18n: every Persian string in the app and core has an English entry', () => {
  const files = ['src/app.ts', 'src/worker.ts', ...readdirSync(new URL('src/core/', root)).filter(f => f.endsWith('.ts')).map(f => `src/core/${f}`)];
  const missing: string[] = [];
  for (const file of files) {
    for (const { text } of persianLiterals(file)) {
      if (text.startsWith('Open NPV — confidential')) continue;
      if (EN[text] !== undefined) continue;
      // Messages that embed a value are matched by pattern: build a sample by filling the placeholder.
      const sample = text.replace(/\{\d+\}/g, 'X');
      if (EN_PATTERNS.some(([pattern]) => pattern.test(sample))) continue;
      missing.push(`${file}: ${text.slice(0, 70)}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('i18n: translations keep their {n} placeholders and never contain Persian letters', () => {
  for (const [fa, en] of Object.entries(EN)) {
    const holes = (value: string) => (value.match(/\{\d+\}/g) || []).sort().join(',');
    assert.equal(holes(fa), holes(en), `placeholder mismatch: ${fa}`);
    assert.ok(!PERSIAN.test(en), `Persian text left in translation: ${fa}`);
  }
});

test('i18n: t() translates, formats and falls back to Persian', () => {
  const doc = { documentElement: {} as { lang?: string; dir?: string } } as unknown as Document;
  const fake = { documentElement: doc.documentElement, title: '' } as unknown as Document;
  assert.equal(getLang(), 'fa');
  assert.equal(t('{0} کانفیگ', 3), '3 کانفیگ');
  try {
    // applyStatic needs a DOM; the language state itself does not.
    (globalThis as { document?: Document }).document = { documentElement: { querySelectorAll: () => [], tagName: 'HTML', getAttribute: () => null, childNodes: [], children: [] } } as unknown as Document;
    setLang('en', fake);
    assert.equal(t('{0} کانفیگ', 3), '3 configs');
    assert.equal(t('انتقال «grpc» لینک استانداردِ پشتیبانی‌شده ندارد.'), 'The transport “grpc” has no supported standard link.');
    assert.equal(t('جمله‌ای که ترجمه ندارد'), 'جمله‌ای که ترجمه ندارد');
  } finally {
    setLang('fa', fake);
    delete (globalThis as { document?: Document }).document;
  }
  assert.equal(getLang(), 'fa');
});
