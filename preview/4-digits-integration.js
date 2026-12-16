/* digits-integration.js
 * On-device digit reader for Arabic-Indic (٠-٩) and ASCII (0-9) digits.
 * No network, no API key, no CDN. Pure JavaScript, no dependencies.
 *
 * Model: small CNN, 28x28 grayscale, 20 classes.
 *   classes 0..9   = ٠١٢٣٤٥٦٧٨٩
 *   classes 10..19 = 0 1 2 3 4 5 6 7 8 9
 * Weights file: digits-weights-fp16.json (BatchNorm folded into the convs).
 */

export const AR_DIGITS = ['٠','١','٢','٣','٤','٥','٦','٧','٨','٩'];

/* ------------------------------------------------------------------ *
 * 0. helpers
 * ------------------------------------------------------------------ */
function halfToFloat(h) {
  const s = (h & 0x8000) >> 15, e = (h & 0x7C00) >> 10, f = h & 0x03FF;
  if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
  if (e === 0x1F) return f ? NaN : (s ? -Infinity : Infinity);
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}
function b64ToBytes(b64) {
  if (typeof atob === 'function') {
    const bin = atob(b64), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

/** RGBA ImageData (from canvas) -> grayscale Uint8Array */
export function toGrayscale(imageData) {
  const { data, width, height } = imageData;
  const g = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < g.length; i++, p += 4) {
    g[i] = (data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114) | 0;
  }
  return g;
}

/* ------------------------------------------------------------------ *
 * 1. cell normalization (identical to training preprocessing)
 *    gray: Uint8Array, paper bright. Returns {data:Float32Array(784), ok:boolean}
 * ------------------------------------------------------------------ */
export function normalizeGlyph(gray, w, h, opts = {}) {
  const box = opts.box || 20, size = opts.size || 28;
  // ink = brightness inverted, 0..1
  const ink = new Float32Array(w * h);
  let max = 0;
  for (let i = 0; i < w * h; i++) { const v = (255 - gray[i]) / 255; ink[i] = v; if (v > max) max = v; }
  const out = new Float32Array(size * size);
  if (max < 0.12) return { data: out, ok: false };
  const thr = Math.max(0.22, 0.4 * max);
  let x0 = w, y0 = h, x1 = -1, y1 = -1, count = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (ink[y * w + x] > thr) {
      count++;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  if (count < 3 || x1 < 0) return { data: out, ok: false };
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  const s = box / Math.max(cw, ch);
  const nw = Math.max(1, Math.round(cw * s)), nh = Math.max(1, Math.round(ch * s));
  // bilinear resize of the crop into nh x nw
  const tmp = new Float32Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    const sy = y0 + (y + 0.5) * ch / nh - 0.5;
    const yA = Math.max(0, Math.min(h - 1, Math.floor(sy))), yB = Math.min(h - 1, yA + 1), fy = sy - yA;
    for (let x = 0; x < nw; x++) {
      const sx = x0 + (x + 0.5) * cw / nw - 0.5;
      const xA = Math.max(0, Math.min(w - 1, Math.floor(sx))), xB = Math.min(w - 1, xA + 1), fx = sx - xA;
      const v00 = ink[yA * w + xA], v01 = ink[yA * w + xB], v10 = ink[yB * w + xA], v11 = ink[yB * w + xB];
      tmp[y * nw + x] = (v00 * (1 - fx) + v01 * fx) * (1 - fy) + (v10 * (1 - fx) + v11 * fx) * fy;
    }
  }
  // paste into size x size, then center by center of mass
  const oy = Math.floor((size - nh) / 2), ox = Math.floor((size - nw) / 2);
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
    const Y = y + oy, X = x + ox;
    if (Y >= 0 && Y < size && X >= 0 && X < size) out[Y * size + X] = tmp[y * nw + x];
  }
  let tot = 0, cy = 0, cx = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const v = out[y * size + x]; tot += v; cy += v * y; cx += v * x;
  }
  if (tot > 1e-3) {
    const dy = Math.round((size / 2 - 0.5) - cy / tot), dx = Math.round((size / 2 - 0.5) - cx / tot);
    const shifted = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const Y = y + dy, X = x + dx;
      if (Y >= 0 && Y < size && X >= 0 && X < size) shifted[Y * size + X] = out[y * size + x];
    }
    return { data: shifted, ok: true };
  }
  return { data: out, ok: true };
}

/* ------------------------------------------------------------------ *
 * 2. the network
 * ------------------------------------------------------------------ */
export class DigitModel {
  constructor(weights) {
    this.w = {};
    const bytes = b64ToBytes(weights.data);
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (const [name, m] of Object.entries(weights.layout)) {
      const arr = new Float32Array(m.n), off = m.offset;
      for (let i = 0; i < m.n; i++) arr[i] = halfToFloat(dv.getUint16(off + i * 2, true));
      this.w[name] = { data: arr, shape: m.shape };
    }
  }
  static async load(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('weights fetch failed: ' + res.status);
    return new DigitModel(await res.json());
  }
  static fromJSON(obj) { return new DigitModel(obj); }

  _conv(x, W, B, Cin, Cout, S) {
    const out = new Float32Array(Cout * S * S);
    for (let o = 0; o < Cout; o++) {
      const wOff = o * Cin * 9, b = B[o], outOff = o * S * S;
      for (let y = 0; y < S; y++) {
        for (let xx = 0; xx < S; xx++) {
          let acc = b;
          for (let c = 0; c < Cin; c++) {
            const xOff = c * S * S, wc = wOff + c * 9;
            for (let ky = -1; ky <= 1; ky++) {
              const yy = y + ky; if (yy < 0 || yy >= S) continue;
              const row = xOff + yy * S;
              for (let kx = -1; kx <= 1; kx++) {
                const x2 = xx + kx; if (x2 < 0 || x2 >= S) continue;
                acc += x[row + x2] * W[wc + (ky + 1) * 3 + (kx + 1)];
              }
            }
          }
          out[outOff + y * S + xx] = acc;
        }
      }
    }
    return out;
  }
  _relu(x) { for (let i = 0; i < x.length; i++) if (x[i] < 0) x[i] = 0; return x; }
  _pool2(x, C, S) {
    const S2 = S >> 1, out = new Float32Array(C * S2 * S2);
    for (let c = 0; c < C; c++) {
      const off = c * S * S, o2 = c * S2 * S2;
      for (let y = 0; y < S2; y++) for (let xx = 0; xx < S2; xx++) {
        const a = x[off + 2 * y * S + 2 * xx], b = x[off + 2 * y * S + 2 * xx + 1];
        const d = x[off + (2 * y + 1) * S + 2 * xx], e = x[off + (2 * y + 1) * S + 2 * xx + 1];
        out[o2 + y * S2 + xx] = Math.max(a, b, d, e);
      }
    }
    return out;
  }
  /** input: Float32Array(784) ink 0..1 -> Float32Array(20) softmax */
  forward(input) {
    const w = this.w;
    let x = this._relu(this._conv(input, w.c1w.data, w.c1b.data, 1, 16, 28));
    x = this._pool2(x, 16, 28);
    x = this._relu(this._conv(x, w.c2w.data, w.c2b.data, 16, 32, 14));
    x = this._pool2(x, 32, 14);
    x = this._relu(this._conv(x, w.c3w.data, w.c3b.data, 32, 32, 7));
    // fc1
    const fc1w = w.fc1w.data, fc1b = w.fc1b.data, H = fc1b.length;
    const h1 = new Float32Array(H);
    for (let o = 0; o < H; o++) {
      let acc = fc1b[o]; const off = o * x.length;
      for (let i = 0; i < x.length; i++) acc += x[i] * fc1w[off + i];
      h1[o] = acc > 0 ? acc : 0;
    }
    // fc2
    const fc2w = w.fc2w.data, fc2b = w.fc2b.data, O = fc2b.length;
    const logits = new Float32Array(O);
    let mx = -Infinity;
    for (let o = 0; o < O; o++) {
      let acc = fc2b[o]; const off = o * H;
      for (let i = 0; i < H; i++) acc += h1[i] * fc2w[off + i];
      logits[o] = acc; if (acc > mx) mx = acc;
    }
    let sum = 0;
    for (let o = 0; o < O; o++) { logits[o] = Math.exp(logits[o] - mx); sum += logits[o]; }
    for (let o = 0; o < O; o++) logits[o] /= sum;
    return logits;
  }
}

/* ------------------------------------------------------------------ *
 * 3. table grid detection
 * ------------------------------------------------------------------ */
/** Otsu threshold on a grayscale array */
export function otsuThreshold(gray) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (wB === 0) continue;
    const wF = total - wB; if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

/** find rows/cols that are ruled lines */
export function detectGrid(gray, w, h, opts = {}) {
  const rowFrac = opts.rowFrac || 0.45, colFrac = opts.colFrac || 0.55;
  const thr = opts.threshold != null ? opts.threshold : otsuThreshold(gray);
  const ink = new Uint8Array(w * h);
  for (let i = 0; i < gray.length; i++) ink[i] = gray[i] < thr ? 1 : 0;
  const rowInk = new Uint32Array(h), colInk = new Uint32Array(w);
  for (let y = 0; y < h; y++) { let c = 0; const off = y * w; for (let x = 0; x < w; x++) c += ink[off + x]; rowInk[y] = c; }
  for (let x = 0; x < w; x++) { let c = 0; for (let y = 0; y < h; y++) c += ink[y * w + x]; colInk[x] = c; }
  const group = (flags, minGap) => {
    const runs = []; let s = -1;
    for (let i = 0; i < flags.length; i++) {
      if (flags[i]) { if (s < 0) s = i; }
      else if (s >= 0) { runs.push([s, i - 1]); s = -1; }
    }
    if (s >= 0) runs.push([s, flags.length - 1]);
    const centers = [];
    for (const [a, b] of runs) {
      if (b - a <= minGap) centers.push((a + b) / 2);
      else centers.push((a + b) / 2); // long run = thick line, still one line
    }
    return centers;
  };
  const rowFlags = new Uint8Array(h);
  for (let y = 0; y < h; y++) rowFlags[y] = rowInk[y] >= rowFrac * w ? 1 : 0;
  let rows = group(rowFlags, 12);
  const yTop = rows.length ? Math.min(...rows) : 0, yBot = rows.length ? Math.max(...rows) : h - 1;
  const span = Math.max(1, yBot - yTop);
  const colFlags = new Uint8Array(w);
  for (let x = 0; x < w; x++) {
    let c = 0;
    for (let y = Math.floor(yTop); y <= Math.ceil(yBot); y++) c += ink[y * w + x];
    colFlags[x] = c >= colFrac * span ? 1 : 0;
  }
  let cols = group(colFlags, 12);
  return { rows, cols, threshold: thr, ink, rowInk, colInk };
}

/* ------------------------------------------------------------------ *
 * 4. reading a sheet
 * ------------------------------------------------------------------ */
/**
 * readSheet(gray, w, h, opts)
 *   opts: {model, script:'auto'|'arabic'|'ascii', threshold:0.9, rowStart:0, rowEnd, colStart, colEnd,
 *          inset:4, minInk:0.004, grid:{rows,cols}}
 * returns {script, cells:[{r,c,value,confidence,text,ok}], accepted, rejected, total}
 */
export function readSheet(gray, w, h, opts) {
  const model = opts.model;
  const threshold = opts.threshold != null ? opts.threshold : 0.9;
  const inset = opts.inset != null ? opts.inset : 4;
  const minInk = opts.minInk != null ? opts.minInk : 0.004;
  const g = opts.grid || detectGrid(gray, w, h, opts);
  const rows = g.rows, cols = g.cols;
  if (rows.length < 2 || cols.length < 2) return { script: 'auto', cells: [], error: 'no grid found' };
  const r0 = opts.rowStart || 0, r1 = opts.rowEnd != null ? opts.rowEnd : rows.length - 1;
  const c0 = opts.colStart || 0, c1 = opts.colEnd != null ? opts.colEnd : cols.length - 1;

  const cells = [];
  for (let ri = r0; ri < r1; ri++) {
    for (let ci = c0; ci < c1; ci++) {
      const yA = Math.ceil(rows[ri]) + inset, yB = Math.floor(rows[ri + 1]) - inset;
      const xA = Math.ceil(cols[ci]) + inset, xB = Math.floor(cols[ci + 1]) - inset;
      const cw = xB - xA, ch = yB - yA;
      const rec = { r: ri - r0, c: ci - c0, value: null, confidence: 0, ok: false, text: '؟' };
      if (cw < 8 || ch < 8) { cells.push(rec); continue; }
      const sub = new Uint8Array(cw * ch);
      let inkCount = 0;
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const v = gray[(yA + y) * w + (xA + x)];
        sub[y * cw + x] = v;
        if (v < g.threshold) inkCount++;
      }
      if (inkCount / (cw * ch) < minInk) { rec.empty = true; cells.push(rec); continue; }
      const norm = normalizeGlyph(sub, cw, ch);
      if (!norm.ok) { rec.empty = true; cells.push(rec); continue; }
      const p = model.forward(norm.data);
      let bA = 0, bE = 0;
      for (let i = 0; i < 10; i++) { bA += p[i]; bE += p[10 + i]; }
      let bestI = 0, bestP = -1;
      for (let i = 0; i < 20; i++) if (p[i] > bestP) { bestP = p[i]; bestI = i; }
      rec.probs = p; rec.scriptMass = { arabic: bA, ascii: bE };
      rec.top = bestI; rec.topConfidence = bestP;
      cells.push(rec);
    }
  }

  // script of the whole sheet
  let sheetScript = opts.script && opts.script !== 'auto' ? opts.script : null;
  if (!sheetScript) {
    let a = 0, e = 0;
    for (const c of cells) if (c.probs) {
      if (c.top < 10) a += c.topConfidence; else e += c.topConfidence;
    }
    sheetScript = a >= e ? 'arabic' : 'ascii';
  }
  const base = sheetScript === 'arabic' ? 0 : 10;
  let accepted = 0, rejected = 0;
  for (const c of cells) {
    if (!c.probs) continue;
    let bi = 0, bp = -1;
    for (let i = 0; i < 10; i++) if (c.probs[base + i] > bp) { bp = c.probs[base + i]; bi = i; }
    // confidence = probability of the chosen class within the sheet's script
    c.value = bi;
    c.confidence = bp;
    c.ok = bp >= threshold;
    if (c.ok) { c.text = sheetScript === 'arabic' ? AR_DIGITS[bi] : String(bi); accepted++; }
    else { c.text = '؟'; rejected++; }
  }
  return { script: sheetScript, cells, accepted, rejected, total: accepted + rejected, grid: { rows, cols } };
}
