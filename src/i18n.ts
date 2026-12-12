// SPDX-License-Identifier: AGPL-3.0-only
// Persian is the source language. English is a lookup table keyed by the exact
// Persian text, so core modules stay language-neutral and an untranslated
// string can only ever fall back to Persian, never break.
import { EN, EN_HTML, EN_PATTERNS } from './i18n-en.js';

export type Lang = 'fa' | 'en';
const PERSIAN = /[\u0600-\u06FF]/;
const INLINE = new Set(['B', 'I', 'STRONG', 'EM', 'SPAN', 'CODE', 'KBD', 'A', 'BR', 'MARK', 'SMALL', 'WBR']);
const ATTRS = ['placeholder', 'aria-label', 'title', 'alt', 'content'];
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

let current: Lang = 'fa';

export function getLang(): Lang { return current; }

/** Translate one message. `{0}`, `{1}` … are replaced by `args` in either language. */
export function t(fa: string, ...args: Array<string | number>): string {
  let out = fa;
  if (current === 'en') {
    out = EN[fa] ?? fromPattern(fa) ?? fa;
  }
  return args.length ? out.replace(/\{(\d+)\}/g, (_, index: string) => String(args[Number(index)] ?? '')) : out;
}

function fromPattern(fa: string): string | undefined {
  for (const [pattern, replacement] of EN_PATTERNS) {
    const match = pattern.exec(fa);
    if (match) return replacement.replace(/\$(\d)/g, (_, i: string) => match[Number(i)] ?? '');
  }
  return undefined;
}

export function digits(value: string | number): string {
  const text = String(value);
  return current === 'fa' ? text.replace(/[0-9]/g, d => FA_DIGITS[Number(d)]!) : text;
}
export function num(value: number): string {
  return new Intl.NumberFormat(current === 'fa' ? 'fa-IR' : 'en-US').format(value);
}

/* ---------------- static document translation ---------------- */

interface Unit { el: Element; fa: string }
interface TextUnit { node: Text; fa: string }
interface AttrUnit { el: Element; attr: string; fa: string }
const units: Unit[] = [];
const texts: TextUnit[] = [];
const attrs: AttrUnit[] = [];
let collected = false;
let translated = false;

function normalize(html: string): string { return html.replace(/\s+/g, ' ').trim(); }
function onlyInline(el: Element): boolean {
  for (const child of Array.from(el.querySelectorAll('*'))) if (!INLINE.has(child.tagName)) return false;
  return true;
}
function hasOwnPersian(el: Element): boolean {
  return Array.from(el.childNodes).some(node => node.nodeType === 3 && PERSIAN.test(node.textContent || ''));
}

/** Finds every Persian string of the static page. Pure DOM; also used by the coverage test. */
export function collectStatic(root: Document = document): { html: string[]; text: string[]; attr: string[] } {
  units.length = 0; texts.length = 0; attrs.length = 0;
  const walk = (el: Element) => {
    if (['SCRIPT', 'STYLE', 'SVG', 'svg'].includes(el.tagName)) return;
    for (const attr of ATTRS) {
      const value = el.getAttribute(attr);
      if (value && PERSIAN.test(value)) attrs.push({ el, attr, fa: value });
    }
    if (hasOwnPersian(el) && onlyInline(el)) { units.push({ el, fa: normalize(el.innerHTML) }); return; }
    if (hasOwnPersian(el)) {
      for (const node of Array.from(el.childNodes)) {
        if (node.nodeType === 3 && PERSIAN.test(node.textContent || '')) texts.push({ node: node as Text, fa: normalize(node.textContent || '') });
      }
    }
    for (const child of Array.from(el.children)) walk(child);
  };
  walk(root.documentElement);
  collected = true;
  return {
    html: units.map(u => u.fa), text: texts.map(u => u.fa), attr: attrs.map(u => u.fa),
  };
}

function applyStatic(lang: Lang): void {
  if (!collected) collectStatic();
  const english = lang === 'en';
  if (!english && !translated) return; // Pristine Persian page: nothing to rewrite.
  translated = true;
  for (const unit of units) unit.el.innerHTML = english ? (EN_HTML[unit.fa] ?? unit.fa) : unit.fa;
  for (const unit of texts) {
    const original = unit.node.textContent || '';
    const lead = /^\s*/.exec(original)![0], tail = /\s*$/.exec(original)![0];
    unit.node.textContent = `${lead}${english ? (EN[unit.fa] ?? unit.fa) : unit.fa}${tail}`;
  }
  for (const unit of attrs) unit.el.setAttribute(unit.attr, english ? (EN[unit.fa] ?? unit.fa) : unit.fa);
}

/** Switches language for the static page; the caller re-renders dynamic UI afterwards. */
export function setLang(lang: Lang, doc: Document = document): void {
  current = lang;
  applyStatic(lang);
  const root = doc.documentElement;
  root.lang = lang; root.dir = lang === 'fa' ? 'rtl' : 'ltr';
}

export function initialLang(): Lang {
  try { const stored = localStorage.getItem('open-npv-lang'); if (stored === 'fa' || stored === 'en') return stored; } catch { /* Optional. */ }
  return 'fa';
}
export function rememberLang(lang: Lang): void {
  try { localStorage.setItem('open-npv-lang', lang); } catch { /* Optional. */ }
}
