// QR codes for short links (byte mode, medium error correction, versions 1 to 6: up to 106 letters).
// Gives the squares as rows of true/false, without the white margin.
const V = [null, [10, 1, 16], [16, 1, 28], [26, 1, 44], [18, 2, 32], [24, 2, 43], [16, 4, 27]]; // [check bytes, blocks, data bytes] in each block
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 285; }
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function check(data, n) {
  let g = [1];
  for (let i = 0; i < n; i++) { const h = Array(g.length + 1).fill(0); g.forEach((v, j) => { h[j] ^= v; h[j + 1] ^= mul(v, EXP[i]); }); g = h; }
  const r = [...data, ...Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const k = r[i]; if (k) g.forEach((v, j) => { r[i + j] ^= mul(v, k); }); }
  return r.slice(data.length);
}
const MASK = [(r, c) => (r + c) % 2 === 0, r => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0, (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0, (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0];

export function qr(text) {
  const bytes = [...new TextEncoder().encode(text)], v = V.findIndex(x => x && x[1] * x[2] >= bytes.length + 2);
  if (v < 0) throw new Error('Too long for a QR code');
  const [ec, blocks, size] = V[v], cap = blocks * size, N = 17 + 4 * v;
  // The data: kind, length, letters, end, filler
  let bits = '0100' + bytes.length.toString(2).padStart(8, '0') + bytes.map(b => b.toString(2).padStart(8, '0')).join('');
  bits += '0'.repeat(Math.min(4, cap * 8 - bits.length)); bits += '0'.repeat((8 - (bits.length % 8)) % 8);
  const data = bits.match(/.{8}/g).map(b => parseInt(b, 2));
  for (let i = 0; data.length < cap; i++) data.push(i % 2 ? 17 : 236);
  const D = Array.from({ length: blocks }, (_, i) => data.slice(i * size, (i + 1) * size)), E = D.map(d => check(d, ec)), out = [];
  for (let i = 0; i < size; i++) D.forEach(d => out.push(d[i]));
  for (let i = 0; i < ec; i++) E.forEach(d => out.push(d[i]));
  const stream = out.map(b => b.toString(2).padStart(8, '0')).join('');
  // The fixed parts: corner squares, dotted lines, the small square
  const M = Array.from({ length: N }, () => Array(N).fill(false)), F = Array.from({ length: N }, () => Array(N).fill(false));
  const set = (r, c, on) => { if (r >= 0 && c >= 0 && r < N && c < N) { M[r][c] = on; F[r][c] = true; } };
  for (const [r0, c0] of [[0, 0], [0, N - 7], [N - 7, 0]]) for (let r = -1; r < 8; r++) for (let c = -1; c < 8; c++) {
    const d = Math.max(Math.abs(r - 3), Math.abs(c - 3)); set(r0 + r, c0 + c, d <= 3 && d !== 2);
  }
  for (let i = 8; i < N - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  if (v > 1) { const p = N - 7; for (let r = -2; r < 3; r++) for (let c = -2; c < 3; c++) set(p + r, p + c, Math.max(Math.abs(r), Math.abs(c)) !== 1); }
  const format = m => {
    let d = m << 10; for (let i = 14; i >= 10; i--) if ((d >> i) & 1) d ^= 0x537 << (i - 10);
    const f = ((m << 10) | d) ^ 0x5412, bit = i => ((f >> i) & 1) === 1;
    for (let i = 0; i < 15; i++) {
      if (i < 6) set(i, 8, bit(i)); else if (i < 8) set(i + 1, 8, bit(i)); else set(N - 15 + i, 8, bit(i));
      if (i < 8) set(8, N - 1 - i, bit(i)); else if (i === 8) set(8, 7, bit(i)); else set(8, 14 - i, bit(i));
    }
    set(N - 8, 8, true);
  };
  format(0);
  const free = []; // where the data goes, in order
  for (let c = N - 1, up = true; c > 0; c -= 2, up = !up) { if (c === 6) c--; for (let i = 0; i < N; i++) { const r = up ? N - 1 - i : i; for (const x of [c, c - 1]) if (!F[r][x]) free.push([r, x]); } }
  // The pattern laid over it that leaves the fewest long runs and solid patches
  let best = null;
  for (let m = 0; m < 8; m++) {
    free.forEach(([r, c], i) => { M[r][c] = (stream[i] === '1') !== MASK[m](r, c); }); format(m);
    let bad = 0, dark = 0;
    for (const at of [(i, j) => M[i][j], (i, j) => M[j][i]]) for (let i = 0; i < N; i++) {
      let run = 1, row = '';
      for (let j = 0; j < N; j++) { row += at(i, j) ? 1 : 0; if (j && at(i, j) === at(i, j - 1)) { if (++run === 5) bad += 3; else if (run > 5) bad++; } else run = 1; }
      bad += 40 * ((row.match(/(?=10111010000)/g) || []).length + (row.match(/(?=00001011101)/g) || []).length);
    }
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) { if (M[r][c]) dark++; if (r && c && M[r][c] === M[r - 1][c] && M[r][c] === M[r][c - 1] && M[r][c] === M[r - 1][c - 1]) bad += 3; }
    bad += 10 * Math.floor(Math.abs((dark * 20) / (N * N) - 10));
    if (!best || bad < best.bad) best = { bad, M: M.map(r => r.slice()) };
  }
  return best.M;
}
