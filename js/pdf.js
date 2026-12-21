// A small PDF maker, on the phone itself. Each page is drawn on a canvas, so Tamil comes out right with the phone's own
// fonts, and is put in the file as a picture; links stay tappable, and plain English text can be searched and copied.
// All positions are in points (A4: 595 × 842), y down.
export const PW = 595, PH = 842;
const S = 2.6; // pixels to a point: about 190 to the inch
const FAMILY = 'Geist, Inter, system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Tamil", "Nirmala UI", Arial, sans-serif';
export const INK = '#0f1b2d', MUTED = '#5b6675', LINE = '#dfe3e8', TILE = '#eef1f4', BLUE = '#1f55d1', WATER = '#1f6fd0', DRILL = '#e0962a';

/** An image from an address or an SVG text, or null when it cannot be had in time. */
export function loadImage(src, ms = 12000) {
  const svg = src.trimStart().startsWith('<svg'), url = svg ? URL.createObjectURL(new Blob([src], { type: 'image/svg+xml' })) : src;
  return new Promise(res => {
    const im = new Image(), done = v => { clearTimeout(t); if (svg) setTimeout(() => URL.revokeObjectURL(url), 5000); res(v); }, t = setTimeout(() => done(null), ms);
    if (!svg) im.crossOrigin = 'anonymous';
    im.onload = () => done(im); im.onerror = () => done(null); im.src = url;
  });
}

export class Pdf {
  /** `tr`: puts a text in the language of the app. `shrink`: size of letters (Tamil words are longer). */
  constructor({ tr = s => s, shrink = 1 } = {}) { this.tr = tr; this.shrink = shrink; this.pages = []; }

  page() {
    const canvas = document.createElement('canvas'); canvas.width = Math.round(PW * S); canvas.height = Math.round(PH * S);
    const c = canvas.getContext('2d', { alpha: false });
    c.scale(S, S); c.fillStyle = '#fff'; c.fillRect(0, 0, PW, PH);
    this.on({ canvas, c, links: [], words: [] }); this.pages.push(this.p);
    return this.p;
  }
  on(p) { this.p = p; this.c = p.c; }
  font(size, w = 400) { this.c.font = `${w} ${size * this.shrink}px ${FAMILY}`; }
  /** The width of a text as it will be printed. */
  width(s, size, w) { this.font(size, w); return this.c.measureText(this.tr(String(s))).width; }
  split(s, max) {
    const out = [];
    for (const para of String(s).split('\n')) {
      let line = '';
      for (const word of para.split(' ')) { const next = line ? `${line} ${word}` : word; if (line && this.c.measureText(next).width > max) { out.push(line); line = word; } else line = next; }
      out.push(line);
    }
    return out;
  }
  /** Writes a text with its top at y and gives the y below it. `max`: wrap at this width; `fit`: one line, made smaller to fit. */
  text(s, x, y, { size = 9, w = 400, color = INK, align = 'left', max = 0, lh = 1.42, fit = false, link = '', dry = false, raw = false } = {}) {
    s = raw ? String(s) : this.tr(String(s));
    this.font(size, w);
    if (fit && max) while (size > 5 && this.c.measureText(s).width > max) { size -= 0.25; this.font(size, w); }
    const lines = max && !fit ? this.split(s, max) : [s], step = size * lh;
    if (!dry) {
      this.c.fillStyle = color; this.c.textAlign = align; this.c.textBaseline = 'alphabetic';
      lines.forEach((l, i) => {
        const by = y + i * step + step / 2 + size * 0.35, wd = this.c.measureText(l).width, x0 = align === 'right' ? x - wd : align === 'center' ? x - wd / 2 : x;
        this.c.fillText(l, x, by);
        this.p.words.push([l, x0, by, size * this.shrink, wd]);
        if (link) this.p.links.push([x0, y + i * step, wd, step, link]);
      });
    }
    return y + lines.length * step;
  }
  path(x, y, w, h, r = 0) { const c = this.c; c.beginPath(); if (r) { r = Math.min(r, w / 2, h / 2); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); } else c.rect(x, y, w, h); }
  rect(x, y, w, h, { fill, stroke, r = 0, lw = 0.8 } = {}) { this.path(x, y, w, h, r); const c = this.c; if (fill) { c.fillStyle = fill; c.fill(); } if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw; c.stroke(); } }
  line(pts, { color = LINE, lw = 0.8, dash = [], close = false, fill, cap = 'butt' } = {}) {
    const c = this.c; c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); if (close) c.closePath();
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (lw) { c.strokeStyle = color; c.lineWidth = lw; c.setLineDash(dash); c.lineCap = cap; c.lineJoin = 'round'; c.stroke(); c.setLineDash([]); }
  }
  dot(x, y, r, fill, ring = '', lw = 1.5) { const c = this.c; c.beginPath(); c.arc(x, y, r, 0, 7); c.fillStyle = fill; c.fill(); if (ring) { c.strokeStyle = ring; c.lineWidth = lw; c.stroke(); } }
  /** Draws inside a rounded box only. */
  inside(x, y, w, h, r, fn) { this.c.save(); this.path(x, y, w, h, r); this.c.clip(); fn(); this.c.restore(); }
  link(x, y, w, h, url) { this.p.links.push([x, y, w, h, url]); }

  /** The finished file. */
  async file(name, title) {
    const enc = new TextEncoder(), parts = [], at = []; let len = 0;
    const put = d => { const b = typeof d === 'string' ? enc.encode(d) : d; parts.push(b); len += b.length; };
    const obj = (n, body, stream) => { at[n] = len; put(`${n} 0 obj\n${body}`); if (stream) { put('\nstream\n'); put(stream); put('\nendstream'); } put('\nendobj\n'); };
    const f = v => v.toFixed(2), n = this.pages.length, first = 5, id = i => first + i * 3;
    put('%PDF-1.4\n'); put(new Uint8Array([37, 226, 227, 207, 211, 10]));
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, `<< /Type /Pages /Count ${n} /Kids [${this.pages.map((_, i) => `${id(i)} 0 R`).join(' ')}] >>`);
    obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    obj(4, `<< /Title <FEFF${[...Array(title.length).keys()].map(i => title.charCodeAt(i).toString(16).padStart(4, '0')).join('').toUpperCase()}> /Producer (LandWell) >>`);
    const m = document.createElement('canvas').getContext('2d');
    for (let i = 0; i < n; i++) {
      const p = this.pages[i], blob = await new Promise(r => { p.canvas.toBlob(r, 'image/jpeg', 0.88); });
      if (!blob) throw new Error('This phone could not draw the page');
      const jpg = new Uint8Array(await blob.arrayBuffer()), W = p.canvas.width, H = p.canvas.height;
      const notes = p.links.map(([x, y, w, h, u]) => `<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${f(x)} ${f(PH - y - h)} ${f(x + w)} ${f(PH - y)}] /A << /S /URI /URI (${u.replace(/[\\()]/g, '\\$&')}) >> >>`).join(' ');
      let s = `q ${PW} 0 0 ${PH} 0 0 cm /P Do Q\nBT 3 Tr\n`;
      for (const [t, x, y, size, wd] of p.words) {
        const hex = winAnsi(t); if (!hex || !wd) continue;
        m.font = `${size}px Helvetica, Arial`; const own = m.measureText(t).width || wd;
        s += `/F1 ${f(size)} Tf ${f((100 * wd) / own)} Tz 1 0 0 1 ${f(x)} ${f(PH - y)} Tm <${hex}> Tj\n`;
      }
      s = enc.encode(`${s}ET`);
      obj(id(i), `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /P ${id(i) + 2} 0 R >> /Font << /F1 3 0 R >> >> /Contents ${id(i) + 1} 0 R /Annots [${notes}] >>`);
      obj(id(i) + 1, `<< /Length ${s.length} >>`, s);
      obj(id(i) + 2, `<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>`, jpg);
      p.canvas.width = p.canvas.height = 0; // give the memory back
    }
    const x0 = len, count = first + n * 3;
    put(`xref\n0 ${count}\n0000000000 65535 f \n${Array.from({ length: count - 1 }, (_, i) => `${String(at[i + 1]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${count} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${x0}\n%%EOF`);
    return new File(parts, name, { type: 'application/pdf' });
  }
}

const CP = { '–': 0x96, '—': 0x97, '•': 0x95, '’': 0x92, '‘': 0x91, '“': 0x93, '”': 0x94, '…': 0x85, '−': 0x2d, '→': 0x3e };
/** The text in the PDF's plain Latin letters, as hex; '' when it has others (Tamil), which are then only in the picture. */
function winAnsi(t) {
  let o = '';
  for (const ch of t.replaceAll('₹', 'Rs ')) { const c = ch.codePointAt(0), v = CP[ch] ?? (c < 256 && c > 31 ? c : null); if (v == null) return ''; o += v.toString(16).padStart(2, '0'); }
  return o;
}
