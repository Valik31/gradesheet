// Оптичне розпізнавання бланків (OMR) без зовнішніх бібліотек.
// Алгоритм: адаптивна бінаризація → пошук 4 кутових квадратів → гомографія
// (аркуш у мм → пікселі фото) → вимірювання затемнення кожного кружечка.
import { FIDUCIALS, ORIENT_BAR, BUBBLE_R, layoutFor } from './layout.js';
import { gradeSheet, keyToMarks } from './grading.js';

const MARK_T = 0.35;      // мінімальне затемнення, щоб вважати кружечок заповненим
const MARK_REL = 0.6;     // інші позначки в рядку мусять бути ≥ 60% від найтемнішої

export function scanSheet(source, test, opts = {}) {
  const maxDim = opts.maxDim || 1400;
  const sw = source.videoWidth || source.naturalWidth || source.width;
  const sh = source.videoHeight || source.naturalHeight || source.height;
  if (!sw || !sh) return { ok: false, error: 'Порожнє зображення' };
  const s = Math.min(1, maxDim / Math.max(sw, sh));
  const w = Math.round(sw * s), h = Math.round(sh * s);
  const canvas = opts.canvas || document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;

  const gray = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) gray[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;

  const bin = adaptiveThreshold(gray, w, h);
  const blobs = findSolidBlobs(bin, w, h);
  const quad = pickFiducials(blobs);
  if (!quad) return { ok: false, error: 'Не знайдено 4 кутові мітки', canvas, blobs };

  const img = { gray, w, h };
  // Пробуємо 4 повороти й обираємо той, де смуга орієнтації темна, а її дзеркальне місце — світле.
  const bar = ORIENT_BAR;
  let best = null;
  for (let k = 0; k < 4; k++) {
    const dst = [0, 1, 2, 3].map((i) => quad[(i + k) % 4]);
    const H = homography(FIDUCIALS, dst.map((b) => [b.cx, b.cy]));
    if (!H) continue;
    let on = 0, off = 0, n = 0;
    for (let t = 0.15; t <= 0.85; t += 0.1) {
      const x = bar.x + bar.w * t, y = bar.y + bar.h / 2;
      on += sample(img, H, x, y);
      off += sample(img, H, 210 - x, 297 - y);
      n++;
    }
    const score = (off - on) / n;
    if (!best || score > best.score) best = { score, H, corners: dst };
  }
  if (!best || best.score < 25) return { ok: false, error: 'Не вдалося визначити орієнтацію бланка', canvas, blobs };
  const H = best.H;

  const black = FIDUCIALS.reduce((a, [x, y]) => a + diskMean(img, H, x, y, 2.5), 0) / 4;
  const darkness = (x, y) => {
    const white = ringBright(img, H, x, y, 2.75);
    const v = diskMean(img, H, x, y, 1.35);
    const d = (white - v) / Math.max(20, white - black);
    return Math.max(0, Math.min(1, d));
  };

  const L = layoutFor(test);
  let id = '';
  const idDark = L.id.map((col) => {
    const ds = col.map((b) => darkness(b.x, b.y));
    const m = pickMarks(ds);
    id += m.length === 1 ? String(m[0]) : '?';
    return ds;
  });
  // marks[q][група] = індекси зафарбованих кружечків
  const marks = L.answers.blocks.map((b) => b.groups.map((g) => pickMarks(g.map((bb) => darkness(bb.x, bb.y)))));

  return { ok: true, id, marks, idDark, H, corners: best.corners, canvas, width: w, height: h };
}

function pickMarks(ds) {
  const max = Math.max(...ds);
  if (max < MARK_T) return [];
  const out = [];
  ds.forEach((d, i) => { if (d >= MARK_T && d >= max * MARK_REL) out.push(i); });
  return out;
}

// ---------- обробка зображення ----------

function adaptiveThreshold(gray, w, h) {
  const W = w + 1;
  const integ = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += gray[y * w + x];
      integ[(y + 1) * W + x + 1] = integ[y * W + x + 1] + row;
    }
  }
  const r = Math.max(8, Math.round(Math.max(w, h) / 14));
  const bin = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const sum = integ[y1 * W + x1] - integ[y0 * W + x1] - integ[y1 * W + x0] + integ[y0 * W + x0];
      const mean = sum / ((x1 - x0) * (y1 - y0));
      bin[y * w + x] = gray[y * w + x] < mean * 0.72 ? 1 : 0;
    }
  }
  return bin;
}

function findSolidBlobs(bin, w, h) {
  const label = new Int32Array(w * h);
  const stack = new Int32Array(w * h);
  const maxDim = Math.max(w, h);
  const minSide = maxDim * 0.007, maxSide = maxDim * 0.15;
  const blobs = [];
  let next = 1;
  for (let start = 0; start < bin.length; start++) {
    if (!bin[start] || label[start]) continue;
    let sp = 0, count = 0, sx = 0, sy = 0;
    let minx = w, miny = h, maxx = 0, maxy = 0;
    stack[sp++] = start; label[start] = next;
    while (sp) {
      const p = stack[--sp];
      const x = p % w, y = (p - x) / w;
      count++; sx += x; sy += y;
      if (x < minx) minx = x; if (x > maxx) maxx = x;
      if (y < miny) miny = y; if (y > maxy) maxy = y;
      if (x > 0 && bin[p - 1] && !label[p - 1]) { label[p - 1] = next; stack[sp++] = p - 1; }
      if (x < w - 1 && bin[p + 1] && !label[p + 1]) { label[p + 1] = next; stack[sp++] = p + 1; }
      if (y > 0 && bin[p - w] && !label[p - w]) { label[p - w] = next; stack[sp++] = p - w; }
      if (y < h - 1 && bin[p + w] && !label[p + w]) { label[p + w] = next; stack[sp++] = p + w; }
    }
    next++;
    const bw = maxx - minx + 1, bh = maxy - miny + 1;
    if (bw < minSide || bh < minSide || bw > maxSide || bh > maxSide) continue;
    const aspect = bw / bh;
    if (aspect < 0.5 || aspect > 2) continue;
    if (count / (bw * bh) < 0.45) continue;
    // Центральна частина має бути суцільною (відсікає кільця, літери тощо).
    let inner = 0, innerDark = 0;
    const ix0 = Math.round(minx + bw * 0.3), ix1 = Math.round(maxx - bw * 0.3);
    const iy0 = Math.round(miny + bh * 0.3), iy1 = Math.round(maxy - bh * 0.3);
    for (let y = iy0; y <= iy1; y++) for (let x = ix0; x <= ix1; x++) { inner++; innerDark += bin[y * w + x]; }
    if (!inner || innerDark / inner < 0.9) continue;
    blobs.push({ cx: sx / count, cy: sy / count, area: count, bw, bh, fill: count / (bw * bh) });
  }
  return blobs;
}

function pickFiducials(blobs) {
  const cand = blobs.slice().sort((a, b) => b.area - a.area).slice(0, 14);
  const target = 182 / 269;
  let best = null;
  const n = cand.length;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) for (let d = c + 1; d < n; d++) {
    const q = [cand[a], cand[b], cand[c], cand[d]];
    const areas = q.map((o) => o.area);
    if (Math.max(...areas) / Math.min(...areas) > 3.5) continue;
    const ordered = orderClockwise(q);
    if (!isConvex(ordered)) continue;
    const s = [0, 1, 2, 3].map((i) => dist(ordered[i], ordered[(i + 1) % 4]));
    const sideA = (s[0] + s[2]) / 2, sideB = (s[1] + s[3]) / 2;
    if (Math.max(s[0], s[2]) / Math.min(s[0], s[2]) > 2 || Math.max(s[1], s[3]) / Math.min(s[1], s[3]) > 2) continue;
    const ratio = Math.min(sideA, sideB) / Math.max(sideA, sideB);
    if (ratio < 0.45 || ratio > 0.92) continue;
    // Мітка має бути ~4.4% довжини довшої сторони; заповнені кружечки значно менші.
    const expected = Math.max(sideA, sideB) * (8 / 269);
    const sizeOk = q.every((o) => { const sz = Math.sqrt(o.area); return sz > expected * 0.55 && sz < expected * 1.8; });
    if (!sizeOk) continue;
    const score = areas.reduce((x, y) => x + y, 0) * (1 - Math.abs(ratio - target));
    if (!best || score > best.score) best = { score, ordered };
  }
  return best?.ordered || null;
}

function orderClockwise(pts) {
  const cx = pts.reduce((a, p) => a + p.cx, 0) / 4, cy = pts.reduce((a, p) => a + p.cy, 0) / 4;
  return pts.slice().sort((p, q) => Math.atan2(p.cy - cy, p.cx - cx) - Math.atan2(q.cy - cy, q.cx - cx));
}
function isConvex(p) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = p[i], b = p[(i + 1) % 4], c = p[(i + 2) % 4];
    const cr = (b.cx - a.cx) * (c.cy - b.cy) - (b.cy - a.cy) * (c.cx - b.cx);
    const sg = Math.sign(cr);
    if (!sg) return false;
    if (sign && sg !== sign) return false;
    sign = sg;
  }
  return true;
}
const dist = (a, b) => Math.hypot(a.cx - b.cx, a.cy - b.cy);

// ---------- гомографія ----------

export function homography(src, dst) {
  const A = [], B = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -x * u, -y * u]); B.push(u);
    A.push([0, 0, 0, x, y, 1, -x * v, -y * v]); B.push(v);
  }
  const h = solve(A, B);
  return h ? [...h, 1] : null;
}

export function project(H, x, y) {
  const d = H[6] * x + H[7] * y + 1;
  return [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d];
}

function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

// ---------- вибірка яскравості ----------

function sample(img, H, x, y) {
  const [u, v] = project(H, x, y);
  const xi = Math.round(u), yi = Math.round(v);
  if (xi < 0 || yi < 0 || xi >= img.w || yi >= img.h) return 255;
  return img.gray[yi * img.w + xi];
}

function diskMean(img, H, x, y, r) {
  let sum = 0, n = 0;
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
    if (i * i + j * j > 16) continue;
    sum += sample(img, H, x + (i * r) / 4, y + (j * r) / 4); n++;
  }
  return sum / n;
}

function ringBright(img, H, x, y, r) {
  const v = [];
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    v.push(sample(img, H, x + Math.cos(a) * r, y + Math.sin(a) * r));
  }
  v.sort((a, b) => a - b);
  return v[Math.floor(v.length * 0.75)];
}

// ---------- візуалізація ----------

export function drawOverlay(result, test, overrides) {
  const { canvas, H } = result;
  const ctx = canvas.getContext('2d');
  const L = layoutFor(test);
  const grade = gradeSheet(test, result.marks, overrides);
  const r = (x, y) => {
    const [u0] = project(H, x, y), [u1] = project(H, x + BUBBLE_R, y);
    return Math.abs(u1 - u0) || 4;
  };
  ctx.lineWidth = Math.max(2, canvas.width / 500);
  ctx.strokeStyle = '#7c3aed';
  ctx.beginPath();
  result.corners.forEach((c, i) => (i ? ctx.lineTo(c.cx, c.cy) : ctx.moveTo(c.cx, c.cy)));
  ctx.closePath(); ctx.stroke();

  const circle = (x, y, color, fillAlpha) => {
    const [u, v] = project(H, x, y);
    ctx.beginPath(); ctx.arc(u, v, r(x, y) * 1.15, 0, Math.PI * 2);
    ctx.strokeStyle = color; ctx.stroke();
    if (fillAlpha) { ctx.globalAlpha = fillAlpha; ctx.fillStyle = color; ctx.fill(); ctx.globalAlpha = 1; }
  };
  const GREEN = '#16a34a', RED = '#dc2626', BLUE = '#2563eb';
  L.id.forEach((col, c) => col.forEach((b) => { if (result.id[c] === String(b.digit)) circle(b.x, b.y, BLUE, 0.25); }));
  L.answers.blocks.forEach((blk) => {
    const q = test.questions[blk.index];
    const st = grade.perQ[blk.index].status;
    const marks = result.marks[blk.index] || [];
    // Для числових відповідей учень може писати з будь-якої клітинки, тож підсвічуємо лише загальний результат.
    const expected = q.type === 'numeric' || q.type === 'manual' ? null : keyToMarks(q);
    blk.groups.forEach((g, gi) => g.forEach((b, o) => {
      const isMarked = (marks[gi] || []).includes(o);
      if (!expected) {
        if (isMarked) circle(b.x, b.y, q.type === 'manual' ? BLUE : st === 'correct' ? GREEN : RED, 0.3);
        return;
      }
      const isKey = (expected[gi] || []).includes(o);
      if (isMarked && isKey) circle(b.x, b.y, GREEN, 0.3);
      else if (isMarked) circle(b.x, b.y, RED, 0.3);
      else if (isKey) circle(b.x, b.y, GREEN, 0);
    }));
  });
}
