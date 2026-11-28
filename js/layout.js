// Геометрія бланка у міліметрах (A4). Використовується і для друку, і для сканування,
// тож будь-яка зміна тут автоматично узгоджується між бланком та розпізнаванням.

export const PAGE = { w: 210, h: 297 };

// Чотири суцільні квадрати-мітки по кутах (центри), за годинниковою стрілкою: TL, TR, BR, BL.
export const FID_SIZE = 8;
export const FIDUCIALS = [
  [14, 14],
  [196, 14],
  [196, 283],
  [14, 283],
];

// Чорна смуга орієнтації вгорі по центру — дозволяє розпізнати бланк, сфотографований
// під будь-яким кутом (навіть догори дриґом). Дзеркальне місце внизу лишається порожнім.
export const ORIENT_BAR = { x: 85, y: 10, w: 40, h: 4 };

export const BUBBLE_R = 2.2;
export const MAX_OPTIONS = 6;
export const LETTER_SETS = { latin: 'ABCDEFGH', cyr: 'АБВГДЕЖЗ' };

export const QUESTION_TYPES = {
  single: 'Одна правильна',
  multi: 'Кілька правильних',
  truefalse: 'Так / Ні',
  match: 'Відповідність',
  numeric: 'Числова відповідь',
  manual: 'Оцінює вчитель',
};

const ID_X0 = 24, ID_DX = 6.2, ID_Y0 = 60, ID_DY = 5.2;

// Область відповідей: колонки, у які блоки питань «перетікають» як у газеті.
const AREA_TOP = 121, AREA_BOTTOM = 274, AREA_X0 = 18, COL_W = 43.5, MAX_COLS = 4;
const AREA_H = AREA_BOTTOM - AREA_TOP;
const OPT_DX = 5.4, ROW_H = 6, HEAD_H = 4.5, MATCH_DY = 5.8, NUM_DY = 5.2, BLOCK_GAP = 1.5;
export const ANSWERS_HEADER_Y = AREA_TOP - 2.5;

export function idBubbles(digits) {
  const cols = [];
  for (let c = 0; c < digits; c++) {
    const col = [];
    for (let d = 0; d < 10; d++) col.push({ x: ID_X0 + c * ID_DX, y: ID_Y0 + d * ID_DY, digit: d });
    cols.push(col);
  }
  return cols;
}

export function optionLabels(test, q) {
  const latin = (test.letters || 'latin') === 'latin';
  if (q.type === 'truefalse') return latin ? ['T', 'F'] : ['Т', 'Н'];
  return LETTER_SETS[latin ? 'latin' : 'cyr'].slice(0, q.options).split('');
}

/** Символи колонки числової відповіді: «−» лише в першій, «,» — у всіх, крім першої. */
export function numericSymbols(q, col) {
  const s = [];
  if (q.negative && col === 0) s.push('−');
  if (q.decimal && col > 0) s.push(',');
  for (let d = 0; d <= 9; d++) s.push(String(d));
  return s;
}
// Номер рядка сітки для символу (рядки однакові для всіх колонок, щоб сітка була рівною).
function numericRow(q, sym) {
  const rows = [...(q.negative ? ['−'] : []), ...(q.decimal ? [','] : []), ...'0123456789'];
  return rows.indexOf(sym);
}
const numericRowsCount = (q) => 10 + (q.negative ? 1 : 0) + (q.decimal ? 1 : 0);

export function blockHeight(q) {
  switch (q.type) {
    case 'match': return HEAD_H + q.rows * MATCH_DY + BLOCK_GAP;
    case 'numeric': return HEAD_H + 6 + numericRowsCount(q) * NUM_DY + BLOCK_GAP;
    case 'manual': return HEAD_H + Math.ceil((q.max + 1) / 6) * ROW_H + BLOCK_GAP;
    default: return ROW_H;
  }
}

/**
 * Будує блок питання з верхнім лівим кутом (x0, top).
 * groups — масив груп кружечків; у кожній групі учень позначає один (або кілька) варіантів.
 */
function buildBlock(test, q, index, x0, top) {
  const b = { index, type: q.type, x0, top, h: blockHeight(q), groups: [], title: null, boxes: [], rowLabels: [] };
  const bx = (i) => x0 + 11 + i * OPT_DX;
  if (q.type === 'single' || q.type === 'multi' || q.type === 'truefalse') {
    const y = top + ROW_H / 2;
    b.label = { x: x0 + 7, y };
    b.groups.push(optionLabels(test, q).map((label, i) => ({ x: bx(i), y, label })));
  } else if (q.type === 'match') {
    b.title = { x: x0 + 7, y: top + 3.2, text: 'відповідність' };
    const labels = optionLabels(test, q);
    for (let r = 0; r < q.rows; r++) {
      const y = top + HEAD_H + MATCH_DY * r + MATCH_DY / 2;
      b.rowLabels.push({ x: x0 + 7.9, y, text: String(r + 1) });
      b.groups.push(labels.map((label, i) => ({ x: bx(i), y, label })));
    }
  } else if (q.type === 'numeric') {
    b.title = { x: x0 + 7, y: top + 3.2, text: 'числова відповідь' };
    const y0 = top + HEAD_H + 6 + NUM_DY / 2;
    for (let c = 0; c < q.digits; c++) {
      b.boxes.push({ x: bx(c) - OPT_DX / 2, y: top + HEAD_H + 0.3, w: OPT_DX, h: 5 });
      b.groups.push(numericSymbols(q, c).map((label) => ({ x: bx(c), y: y0 + numericRow(q, label) * NUM_DY, label })));
    }
  } else if (q.type === 'manual') {
    b.title = { x: x0 + 7, y: top + 3.2, text: 'бали (заповнює вчитель)' };
    const g = [];
    for (let p = 0; p <= q.max; p++) g.push({ x: bx(p % 6), y: top + HEAD_H + Math.floor(p / 6) * ROW_H + ROW_H / 2, label: String(p) });
    b.groups.push(g);
  }
  return b;
}

/** Розкладає питання по колонках якомога рівномірніше. Повертає блоки та ознаку переповнення. */
export function answerLayout(test) {
  const qs = test.questions;
  const hs = qs.map(blockHeight);
  const total = hs.reduce((a, b) => a + b, 0);
  const maxH = Math.max(0, ...hs);
  const pack = (limit) => {
    let col = 0, y = 0;
    const pos = hs.map((h) => {
      if (y > 0 && y + h > limit + 1e-6) { col++; y = 0; }
      const p = { col, y }; y += h; return p;
    });
    return { pos, cols: col + 1 };
  };
  let chosen = null;
  for (let k = 1; k <= MAX_COLS && !chosen; k++) {
    for (let L = Math.max(maxH, total / k); L <= AREA_H + 1e-6; L = Math.min(AREA_H, L + 0.5)) {
      const p = pack(L);
      if (p.cols <= k) { chosen = p; break; }
      if (L === AREA_H) break;
    }
  }
  const overflow = !chosen || maxH > AREA_H;
  if (!chosen) chosen = pack(AREA_H);
  const blocks = qs.map((q, i) => buildBlock(test, q, i, AREA_X0 + chosen.pos[i].col * COL_W, AREA_TOP + chosen.pos[i].y));
  const used = overflow ? 1 : total / (AREA_H * MAX_COLS);
  return { blocks, overflow, used };
}

export function layoutFor(test) {
  return { id: idBubbles(test.idDigits), answers: answerLayout(test) };
}
