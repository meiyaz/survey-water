// Tamil: the app is written in English, and this layer puts the Tamil on screen. It reads each piece of text as it
// appears, looks it up sentence by sentence in ta.js, and swaps it in place. Links, bold text and buttons inside a
// sentence are the same elements afterwards, so they keep working. Anything not in ta.js stays in English.
//
// In ta.js, {} stands for a value ({#} for a number only). The Tamil uses {} in the same order; {1}, {2}… name a value
// by its place in the English, and the plain {} then take the values that are left.

const INLINE = new Set(['b', 'i', 'em', 'strong', 'a', 'u', 'sup', 'sub', 'code', 'span', 'tspan', 'svg', 'img']);
const SPLIT = /(^|\s)(sub|small|muted|s|t|r|ico|swatch|spinner|sw)(\s|$)/; // spans that stand apart from the text before them
const SKIP = new Set(['script', 'style', 'textarea', 'input', 'noscript', 'canvas']);
const WORDS = /[A-Za-z]{2}/;

/** Split at sentence ends: ". " before a capital, a tag, a number or a value. Not after S.F. or No. */
export const sentences = s => s.split(/(?<=(?<!S\.F|\bNo|\be\.g)[.!?](?:<\/[^>]+>)?) (?=[A-Z<{\d])/);

/** Take off tags that wrap the whole text, stand at its edges empty, or are cut in half: [before, text, after]. */
export function peel(s) {
  let pre = '', post = '';
  for (;;) {
    const was = s;
    let m = s.match(/^\s+/); if (m) { pre += m[0]; s = s.slice(m[0].length); }
    m = s.match(/\s+$/); if (m) { post = m[0] + post; s = s.slice(0, -m[0].length); }
    if ((m = s.match(/^<[\w:]+\/>/))) { pre += m[0]; s = s.slice(m[0].length); }
    if ((m = s.match(/<[\w:]+\/>$/))) { post = m[0] + post; s = s.slice(0, -m[0].length); }
    if ((m = s.match(/^<\/[\w:]+>/))) { pre += m[0]; s = s.slice(m[0].length); }
    if ((m = s.match(/^<([\w:]+)>/))) {
      const end = `</${m[1]}>`, at = s.indexOf(end);
      if (at < 0) { pre += m[0]; s = s.slice(m[0].length); } else if (at === s.length - end.length) { pre += m[0]; post = end + post; s = s.slice(m[0].length, -end.length); }
    }
    if ((m = s.match(/<\/([\w:]+)>$/)) && !s.includes(`<${m[1]}>`)) { post = m[0] + post; s = s.slice(0, -m[0].length); }
    if ((m = s.match(/<([\w:]+)>$/))) { post = m[0] + post; s = s.slice(0, -m[0].length); }
    if (s === was) return [pre, s, post];
  }
}

/* ---------- Looking up ---------- */
let exact = new Map(), byWord = new Map(), cache = new Map();
export const missing = new Set(); // what was shown in English, to help fill in ta.js
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function loadDictionary(dict) {
  exact = new Map(); byWord = new Map(); cache = new Map();
  const count = new Map(), pats = [];
  for (const [en, ta] of Object.entries(dict)) {
    if (!/\{#?\}|</.test(en)) { exact.set(en, ta); continue; }
    const words = [...new Set(en.replace(/\{#?\}|<[^>]+>/g, ' ').match(/[A-Za-z]+/g) || [])];
    words.forEach(w => count.set(w, (count.get(w) || 0) + 1));
    const kinds = [];
    const lead = en.startsWith('{} '); // a value in front that may be missing
    if (lead) kinds.push('v');
    const re = (lead ? '(?:(.*?) )?' : '') + (lead ? en.slice(3) : en).split(/(\{#?\}|<\/?\w+>)/).map(part => {
      if (part === '{}') { kinds.push('v'); return '(.*?)'; }
      if (part === '{#}') { kinds.push('v'); return '([\\d.,:/~±+−–-]+)'; }
      const t = part.match(/^<(\/?)(\w+)>$/);
      if (t) { kinds.push(t[1] ? 'close' : t[2]); return t[1] ? `</${t[2]}:\\d+>` : `<(${t[2]}:\\d+)>`; }
      return reEsc(part);
    }).join('');
    pats.push({ re: new RegExp(`^${re}$`, 's'), kinds: kinds.filter(k => k !== 'close'), ta, words, size: en.replace(/\{#?\}|<[^>]+>/g, '').length });
  }
  for (const p of pats) { // filed under its rarest word, so only a few are tried for each text
    const w = p.words.sort((a, b) => count.get(a) - count.get(b))[0] || '';
    if (!byWord.has(w)) byWord.set(w, []);
    byWord.get(w).push(p);
  }
}

function fill(p, m) {
  const vals = [], tags = {};
  p.kinds.forEach((k, i) => { if (k === 'v') vals.push(translate(m[i + 1])); else (tags[k] ||= []).push(m[i + 1]); });
  const named = new Set([...p.ta.matchAll(/\{(\d+)\}/g)].map(x => +x[1])), rest = vals.filter((_, i) => !named.has(i + 1));
  let v = 0; const seen = {}, open = [];
  return p.ta.replace(/\{(\d*)\}|<(\/?)(\w+)>/g, (_, n, close, tag) => {
    if (!tag) return (n ? vals[n - 1] : rest[v++]) ?? '';
    if (close) return `</${open.pop()}>`;
    const id = tags[tag]?.[seen[tag] = (seen[tag] ?? -1) + 1]; open.push(id); return `<${id}>`;
  }).trim();
}
function lookup(s) {
  if (exact.has(s)) return exact.get(s);
  const words = new Set(['', ...(s.replace(/<[^>]+>/g, ' ').match(/[A-Za-z]+/g) || [])]);
  let best = null, hit;
  for (const w of words) for (const p of byWord.get(w) || []) if ((!best || p.size > best.size) && (hit = s.match(p.re))) best = { size: p.size, p, m: hit };
  return best ? fill(best.p, best.m) : null;
}
/** The Tamil for a text (tags written as <b:1>…</b:1>), or the text itself where there is none. */
export function translate(text) {
  if (!text || !WORDS.test(text.replace(/<[^>]+>/g, ''))) return text;
  if (cache.has(text)) return cache.get(text);
  const one = s => {
    const [pre, core, post] = peel(s);
    if (!WORDS.test(core.replace(/<[^>]+>/g, ''))) return s;
    const t = lookup(core);
    return t == null ? null : pre + t + post;
  };
  // Sentence by sentence first: a loose pattern must not swallow a whole paragraph
  const out = sentences(text).map(p => one(p) ?? (missing.add(p), p)).join(' ');
  if (cache.size > 4000) cache.clear();
  cache.set(text, out);
  return out;
}

/* ---------- On the page ---------- */
const name = el => el.tagName.toLowerCase();
const inline = n => n.nodeType === 3 || (n.nodeType === 1 && INLINE.has(name(n)) && !SPLIT.test(n.getAttribute('class') || '') && !n.hasAttribute('translate') && (name(n) === 'svg' || [...n.childNodes].every(inline)));
const LT = '', GT = '';

function doRun(run) {
  if (!run.some(n => n.nodeType === 3 && /\S/.test(n.data))) { run.forEach(n => n.nodeType === 1 && visit(n)); return; }
  const els = [];
  const write = n => {
    if (n.nodeType === 3) return n.data.replace(/</g, LT).replace(/>/g, GT);
    const id = `${name(n)}:${els.push(n) - 1}`;
    return name(n) === 'svg' || !n.textContent.trim() ? `<${id}/>` : `<${id}>${[...n.childNodes].map(write).join('')}</${id}>`;
  };
  const s = run.map(write).join('').replace(/\s+/g, ' '), out = translate(s);
  if (out === s) { run.forEach(n => n.nodeType === 1 && visit(n)); return; }
  const parent = run[0].parentNode, after = run[run.length - 1].nextSibling, top = { el: document.createDocumentFragment(), kids: [] }, stack = [top];
  for (const part of out.split(/(<[^>]+>)/)) {
    const t = part.match(/^<(\/?)\w+:(\d+)(\/?)>$/), here = stack[stack.length - 1];
    if (!t) { if (part) here.kids.push(document.createTextNode(part.replaceAll(LT, '<').replaceAll(GT, '>'))); }
    else if (t[1]) { if (stack.length > 1) { const d = stack.pop(); d.el.replaceChildren(...d.kids); } }
    else { here.kids.push(els[+t[2]]); if (!t[3]) stack.push({ el: els[+t[2]], kids: [] }); }
  }
  run.forEach(n => n.remove());
  top.el.append(...top.kids);
  parent.insertBefore(top.el, after);
}
function visit(el) {
  if (el.nodeType !== 1) return;
  for (const a of ['aria-label', 'placeholder', 'title']) { const v = el.getAttribute(a), t = v && translate(v); if (t && t !== v) el.setAttribute(a, t); }
  if (SKIP.has(name(el)) || el.hasAttribute('translate')) return;
  let run = [];
  const flush = () => { const r = run; run = []; if (r.length) doRun(r); };
  for (const n of [...el.childNodes]) if (inline(n)) run.push(n); else { flush(); visit(n); }
  flush();
}

/** Show the page in Tamil from now on. */
export async function startTamil() {
  loadDictionary((await import('./ta.js')).default);
  document.documentElement.lang = 'ta';
  for (const f of ['toLocaleDateString', 'toLocaleTimeString']) {
    const was = Date.prototype[f];
    Date.prototype[f] = function (l, o) { return was.call(this, l === 'en-IN' ? 'ta-IN-u-nu-latn' : l, o); };
  }
  const mo = new MutationObserver(list => {
    const todo = new Set();
    const unit = n => { while (n && n !== document.body && inline(n)) n = n.parentElement; return n; };
    for (const m of list) {
      if (m.type === 'characterData') { const u = unit(m.target.parentElement); if (u) todo.add(u); continue; }
      for (const n of m.addedNodes) { if (!n.isConnected) continue; const u = inline(n) ? unit(n.parentElement) : n; if (u) todo.add(u); }
    }
    todo.forEach(el => { if (el.isConnected && !el.closest?.('.leaflet-tile-pane,[translate]')) visit(el); });
    mo.takeRecords(); // our own changes
  });
  visit(document.body);
  mo.observe(document.body, { childList: true, characterData: true, subtree: true });
}
