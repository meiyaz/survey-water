// UI helpers: icons, bottom sheet, full-screen panels, popovers, toast.
export const ICONS = {
  sound: '<path d="M4 9v6h4l5 4V5L8 9H4Z"/><path d="M16.500 8.500a5 5 0 0 1 0 7M19 6a9 9 0 0 1 0 12"/>',
  mute: '<path d="M4 9v6h4l5 4V5L8 9H4Z"/><path d="m17 9.500 5 5M22 9.500l-5 5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  menu: '<circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>',
  ruler: '<path d="M3 17 17 3l4 4L7 21l-4-4Z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/>',
  gps: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="8"/>',
  parcel: '<path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3V6Z"/><path d="M9 3v15M15 6v15"/>',
  well: '<path d="M12 3c3 4 5 6.5 5 9a5 5 0 0 1-10 0c0-2.5 2-5 5-9Z"/><path d="M12 21v-2"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/>',
  nav: '<path d="M3 11 21 3l-8 18-2-8-8-2Z"/>',
  share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4"/>',
  sketch: '<path d="M4 20 9 5l6 9 5-6v12H4Z"/>',
  save: '<path d="M6 3h10l4 4v14H4V3h2Z"/><path d="M8 3v5h8V3M8 21v-7h8v7"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4Z"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  chart: '<path d="M4 19h16M6 16l4-5 3 3 5-7"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  doc: '<path d="M6 3h8l4 4v14H6V3Z"/><path d="M14 3v4h4M9 13h6M9 17h6"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/>',
  install: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M12 7v7M9 11l3 3 3-3"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4V8Z"/><circle cx="12" cy="13" r="3.5"/>',
  drop: '<path d="M12 3c3 4 5 6.5 5 9a5 5 0 0 1-10 0c0-2.5 2-5 5-9Z"/>',
  leaf: '<path d="M5 19c0-8 5-14 15-14 0 10-6 15-14 15"/><path d="M5 19c3-4 6-7 10-9"/>',
  rain: '<path d="M7 15a4 4 0 0 1-.5-8A5.5 5.5 0 0 1 17 8.5a3.3 3.3 0 0 1 .5 6.5H7Z"/><path d="M8 18l-1 3M12.5 18l-1 3M17 18l-1 3"/>',
  bolt: '<path d="M13 2 5 14h6l-1 8 8-12h-6l1-8Z"/>',
  tools: '<path d="M14.5 6.5a4 4 0 0 1 5-3.9L17 5l2 2 2.4-2.5a4 4 0 0 1-5.3 5L8 17.6A2.1 2.1 0 0 1 5 14.7l8.1-8.1"/><path d="m4 4 6 6M14 14l6 6"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  minus: '<path d="M6 12h12"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  site: '<circle cx="12" cy="10" r="3"/><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z"/><path d="M4 21h16"/>',
};
export const icon = (name, cls = '') => `<svg viewBox="0 0 24 24" class="i ${cls}" aria-hidden="true">${ICONS[name] || ''}</svg>`;
export function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach(el => {
    if (!el.firstElementChild || el.firstElementChild.tagName !== 'svg') el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));
  });
}

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/* ---------- Toast ---------- */
let toastT;
export function toast(msg, ms = 2600) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => el.classList.remove('show'), ms);
}

/* ---------- Bottom sheet ---------- */
const STATES = ['hidden', 'peek', 'half', 'full'];
export const sheet = {
  el: null, body: null, onState: null,
  init() {
    this.el = $('#sheet');
    this.body = $('#sheetBody');
    const grab = $('#sheetGrab');
    let startY = 0, startT = 0, h = 0, base = 0, moved = false, lastY = 0, lastT = 0, v = 0;
    const offsetFor = st => {
      const H = this.el.offsetHeight;
      const peek = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--peek-h')) || 150;
      return { hidden: H, peek: H - peek, half: H * 0.48, full: 0 }[st];
    };
    const down = e => {
      if (e.button > 0) return;
      startY = lastY = e.clientY; startT = lastT = performance.now(); moved = false; v = 0;
      h = this.el.offsetHeight; base = offsetFor(this.state);
      this.el.classList.add('dragging');
      grab.setPointerCapture?.(e.pointerId);
    };
    const move = e => {
      if (!this.el.classList.contains('dragging')) return;
      const dy = e.clientY - startY;
      if (Math.abs(dy) > 4) moved = true;
      const now = performance.now();
      v = (e.clientY - lastY) / Math.max(1, now - lastT);
      lastY = e.clientY; lastT = now;
      const y = Math.max(0, Math.min(h, base + dy));
      this.el.style.transform = `translateY(${y}px)`;
    };
    const up = e => {
      if (!this.el.classList.contains('dragging')) return;
      this.el.classList.remove('dragging');
      this.el.style.transform = '';
      if (!moved) { this.set(this.state === 'peek' ? 'half' : this.state === 'half' ? 'full' : 'peek'); return; }
      const y = Math.max(0, Math.min(h, base + (e.clientY - startY)));
      if (v > 0.6) return this.set(this.state === 'full' ? 'half' : 'peek');
      if (v < -0.6) return this.set(this.state === 'peek' ? 'half' : 'full');
      const cands = ['peek', 'half', 'full'].map(s => [s, Math.abs(offsetFor(s) - y)]).sort((a, b) => a[1] - b[1]);
      this.set(cands[0][0]);
    };
    grab.addEventListener('pointerdown', down);
    grab.addEventListener('pointermove', move);
    grab.addEventListener('pointerup', up);
    grab.addEventListener('pointercancel', up);
    // Allow dragging from the sheet header too
    this.body.addEventListener('pointerdown', e => {
      if (e.target.closest('.sh-head') && !e.target.closest('button,input,select,a')) {
        grab.setPointerCapture?.(e.pointerId);
        down(e);
      }
    });
  },
  get state() { return this.el.dataset.state; },
  set(state) {
    if (!STATES.includes(state)) return;
    this.el.dataset.state = state;
    if (state !== 'full' && state !== 'half') this.body.scrollTop = 0;
    this.onState?.(state);
  },
  show(html, state = 'half') {
    if (typeof html === 'string') this.body.innerHTML = html;
    else { this.body.replaceChildren(html); }
    hydrateIcons(this.body);
    this.body.scrollTop = 0;
    this.set(state);
    return this.body;
  },
  /** Visible height (px) of the sheet above the tab bar */
  visible(state = this.state) {
    const H = this.el.offsetHeight;
    const peek = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--peek-h')) || 150;
    const tab = document.querySelector('.tabbar')?.offsetHeight || 60;
    return tab + ({ hidden: 0, peek, half: H * 0.52, full: H }[state] ?? peek);
  },
};

/* ---------- Movement (left out where the phone asks for less of it) ---------- */
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Brings elements in one after another. */
export function rise(els, step = 45) {
  if (calm() || document.hidden) return;
  [...els].slice(0, 16).forEach((n, i) => n.animate?.([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: i * step, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' }));
}
/** Inside `el`, what replaces a "loading" line comes in with `rise`. */
function watchFill(el) {
  const is = n => n.classList?.contains('loading');
  new MutationObserver(list => {
    const m = list.find(x => [...x.removedNodes].some(is));
    if (m && m.target.isConnected && ![...m.target.children].some(is)) rise(m.target.children);
  }).observe(el, { childList: true, subtree: true });
}
/** Takes a layer off the screen, sliding it away first. */
function leave(el) {
  if (calm() || document.hidden || el.classList.contains('tools-pop')) { el.remove(); return; }
  el.classList.add('leaving'); setTimeout(() => el.remove(), 170);
}
/** Runs the ground drawing's movement once it is on screen: the bore goes down, then water comes in. */
export function playSeen(root) {
  const svg = root && $('svg.ground', root);
  if (!svg || calm() || !('IntersectionObserver' in window)) return;
  svg.classList.add('wait');
  const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); svg.classList.replace('wait', 'play'); } }, { threshold: 0.2 });
  io.observe(svg);
}
/** Counts a number up from 0 to `to`. */
export function countUp(el, to) {
  if (!el || !to || calm() || document.hidden) return;
  const t0 = performance.now(), D = 650, put = v => { el.textContent = Math.round(v); };
  put(0);
  const step = t => { const k = Math.min(1, Math.max(0, (t - t0) / D)); put(to * (1 - (1 - k) ** 3)); if (k < 1 && el.isConnected) requestAnimationFrame(step); };
  requestAnimationFrame(step); setTimeout(() => put(to), D + 150);
}
watchFill(sheet.body ?? $('#sheetBody'));

/* ---------- Back-button aware layers (panels, popovers) ---------- */
// One "guard" history entry sits on top while any layer is open, so the phone's Back button
// closes the top layer instead of leaving the app. The guard never stacks up, so history can't drift.
const stack = [];
let armed = false, pendingBack = false;
function arm() {
  if (armed || pendingBack) return;
  history.pushState({ lwGuard: true }, '');
  armed = true;
}
window.addEventListener('popstate', () => {
  armed = false;
  if (pendingBack) { pendingBack = false; if (stack.length) arm(); return; }
  const top = stack.pop();
  if (top) top.close(true);
  if (stack.length) arm();
});
function pushLayer(layer) {
  stack.push(layer);
  arm();
}
function popLayer(layer, fromPop) {
  const i = stack.indexOf(layer);
  if (i >= 0) stack.splice(i, 1);
  if (!fromPop && !stack.length && armed && !pendingBack) { pendingBack = true; history.back(); }
}

/** Register a transient state (e.g. pick-on-map mode) so the phone's Back button cancels it. */
export function backLayer(onBack) {
  let closed = false;
  const layer = {
    close(fromPop) {
      if (closed) return; closed = true;
      popLayer(layer, fromPop);
      if (fromPop) onBack?.();
    },
  };
  pushLayer(layer);
  return layer;
}

/** Full-screen panel. Returns {el, body, close}. */
export function panel({ title, body = '', foot = '', onClose } = {}) {
  const el = document.createElement('div');
  el.className = 'panel';
  el.innerHTML = `<div class="panel-head"><button class="icon-btn" data-act="close" aria-label="Back">${icon('back')}</button><h3>${esc(title)}</h3></div>
    <div class="panel-body">${body}</div>${foot ? `<div class="panel-foot">${foot}</div>` : ''}`;
  document.body.appendChild(el);
  hydrateIcons(el); watchFill(el);
  let closed = false;
  const layer = {
    el, body: $('.panel-body', el), foot: $('.panel-foot', el),
    close(fromPop) {
      if (closed) return; closed = true;
      leave(el); popLayer(layer, fromPop); onClose?.();
    },
  };
  $('[data-act="close"]', el).onclick = () => layer.close();
  pushLayer(layer);
  return layer;
}

/** A full-screen analysis: opens at once, then `fill(body)` works it out and writes it. Nothing is asked. */
export function resultPanel(title, fill) {
  const pn = panel({ title });
  const go = () => {
    pn.body.innerHTML = '<div class="loading"><span class="spinner"></span> Working it out…</div>';
    fill(pn.body).catch(err => {
      console.error(err);
      pn.body.innerHTML = `<p class="note warn">Could not work this out just now: ${esc(err.message)}</p><button class="btn" style="width:100%" data-a="again">Try again</button>`;
      $('[data-a="again"]', pn.body).onclick = go;
    });
  };
  go();
  return pn;
}

/** Small popover over the map. */
export function popover(html, { onClose } = {}) {
  const ov = $('#overlay');
  const el = document.createElement('div');
  el.className = 'popover';
  el.innerHTML = html;
  document.body.appendChild(el);
  hydrateIcons(el);
  ov.hidden = false;
  let closed = false;
  const layer = {
    el,
    close(fromPop) {
      if (closed) return; closed = true;
      leave(el); ov.hidden = true; ov.onclick = null; popLayer(layer, fromPop); onClose?.();
    },
  };
  ov.onclick = () => layer.close();
  pushLayer(layer);
  return layer;
}

export function confirmBox(msg, { ok = 'OK', cancel = 'Cancel', danger = false } = {}) {
  return new Promise(resolve => {
    let answered = false;
    const p = popover(`<p style="margin:4px 0 14px;font-size:16px;line-height:1.4">${esc(msg)}</p>
      <div class="row"><button class="btn ghost" data-a="0">${esc(cancel)}</button><button class="btn ${danger ? 'danger' : 'primary'}" data-a="1">${esc(ok)}</button></div>`,
    { onClose: () => { if (!answered) resolve(false); } });
    p.el.querySelectorAll('[data-a]').forEach(b => b.onclick = () => { answered = true; resolve(b.dataset.a === '1'); p.close(); });
  });
}

export function banner(text) {
  const el = $('#modeBanner');
  if (!text) { el.hidden = true; return; }
  el.textContent = text; el.hidden = false;
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); }
  catch { toast(text, 5000); }
}

export function saveFile(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}

export async function shareOrDownload({ title, text, url, file }) {
  try {
    if (file && navigator.canShare?.({ files: [file] })) { await navigator.share({ title, text, files: [file] }); return; }
    if (!file && navigator.share) { await navigator.share({ title, text, url }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  if (file) saveFile(file);
  else {
    copyText([text, url].filter(Boolean).join('\n'));
  }
}

export function vibrate(p = 15) { try { navigator.vibrate?.(p); } catch { /* ignore */ } }
