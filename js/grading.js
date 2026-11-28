// Оцінювання відповідей усіх типів питань.
// marks[q] — масив груп, у кожній групі — індекси зафарбованих кружечків (див. layout.js).
import { optionLabels, numericSymbols } from './layout.js';

export const defaultPoints = (q) => (q.type === 'match' ? q.rows : q.type === 'manual' ? q.max : 1);

export function newQuestion(type, base = {}) {
  const q = { type, options: base.options || 4, points: 1 };
  if (type === 'truefalse') q.options = 2;
  if (type === 'single' || type === 'truefalse') q.key = [];
  if (type === 'multi') { q.key = []; q.scoring = 'partial'; }
  if (type === 'match') { q.rows = 4; q.options = 5; q.key = [-1, -1, -1, -1]; }
  if (type === 'numeric') { q.digits = 4; q.negative = false; q.decimal = true; q.key = ''; }
  if (type === 'manual') { q.max = 3; }
  q.points = defaultPoints(q);
  return q;
}

/** Приводить питання до коректного стану після зміни налаштувань. */
export function normalizeQuestion(q) {
  const clamp = (v, a, b, d) => Math.max(a, Math.min(b, Number.isFinite(+v) ? Math.round(+v) : d));
  if (q.type === 'truefalse') q.options = 2;
  else if (q.type !== 'numeric' && q.type !== 'manual') q.options = clamp(q.options, 2, 6, 4);
  if (q.type === 'single' || q.type === 'truefalse' || q.type === 'multi') {
    q.key = (Array.isArray(q.key) ? q.key : []).filter((o) => o >= 0 && o < q.options);
    if (q.type !== 'multi') q.key = q.key.slice(0, 1);
  }
  if (q.type === 'match') {
    q.rows = clamp(q.rows, 1, 8, 4);
    const k = Array.isArray(q.key) ? q.key : [];
    q.key = Array.from({ length: q.rows }, (_, i) => (k[i] >= 0 && k[i] < q.options ? k[i] : -1));
  }
  if (q.type === 'numeric') { q.digits = clamp(q.digits, 1, 6, 4); q.key = String(q.key ?? ''); }
  if (q.type === 'manual') q.max = clamp(q.max, 1, 11, 3);
  const p = +q.points;
  q.points = Number.isFinite(p) && p > 0 ? Math.round(p * 100) / 100 : defaultPoints(q);
  return q;
}

export function isKeySet(q) {
  switch (q.type) {
    case 'single': case 'truefalse': case 'multi': return q.key.length > 0;
    case 'match': return q.key.some((k) => k >= 0);
    case 'numeric': return parseNumber(q.key) !== null;
    default: return true;
  }
}

export function parseNumber(s) {
  const t = String(s ?? '').trim().replace('−', '-').replace(',', '.');
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(t)) return null;
  return parseFloat(t);
}

/** Рядок, який учень «написав» у числовій сітці; '?' — колонка з кількома позначками. */
export function numericString(q, groups = []) {
  return groups.map((g, c) => (!g || !g.length ? '' : g.length > 1 ? '?' : numericSymbols(q, c)[g[0]])).join('');
}

const sameSet = (a = [], b = []) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * Оцінює одне питання. override — бали, виставлені вчителем вручну (має пріоритет).
 * status: correct | partial | wrong | blank | nokey | review
 */
export function scoreQuestion(test, q, groups = [], override) {
  const max = q.points;
  const res = (earned, status) => ({ earned: Math.round(earned * 100) / 100, max, status });
  const g0 = groups[0] || [];
  if (override !== undefined && override !== null && override !== '') {
    const e = Math.max(0, Math.min(max, +override));
    return res(e, e >= max ? 'correct' : e > 0 ? 'partial' : 'wrong');
  }
  if (q.type === 'manual') {
    if (g0.length !== 1) return res(0, 'review');
    const e = Math.min(max, (g0[0] / q.max) * max);
    return res(e, e >= max ? 'correct' : e > 0 ? 'partial' : 'wrong');
  }
  if (!isKeySet(q)) return { earned: 0, max: 0, status: 'nokey' };
  switch (q.type) {
    case 'single': case 'truefalse':
      if (!g0.length) return res(0, 'blank');
      return sameSet(g0, q.key) ? res(max, 'correct') : res(0, 'wrong');
    case 'multi': {
      if (!g0.length) return res(0, 'blank');
      if (q.scoring === 'all') return sameSet(g0, q.key) ? res(max, 'correct') : res(0, 'wrong');
      // Як у НМТ: за кожну правильну позначку — частка балу; якщо позначено більше, ніж правильних, — 0.
      if (g0.length > q.key.length) return res(0, 'wrong');
      const hits = g0.filter((o) => q.key.includes(o)).length;
      const e = (max * hits) / q.key.length;
      return res(e, hits === q.key.length ? 'correct' : hits ? 'partial' : 'wrong');
    }
    case 'match': {
      const rows = q.key.map((k, r) => (k >= 0 ? { k, m: groups[r] || [] } : null)).filter(Boolean);
      if (rows.every((r) => !r.m.length)) return res(0, 'blank');
      const hits = rows.filter((r) => r.m.length === 1 && r.m[0] === r.k).length;
      const e = (max * hits) / rows.length;
      return res(e, hits === rows.length ? 'correct' : hits ? 'partial' : 'wrong');
    }
    case 'numeric': {
      const s = numericString(q, groups);
      if (!s) return res(0, 'blank');
      const v = parseNumber(s);
      return v !== null && Math.abs(v - parseNumber(q.key)) < 1e-9 ? res(max, 'correct') : res(0, 'wrong');
    }
  }
  return res(0, 'wrong');
}

export function gradeSheet(test, marks = [], overrides = {}) {
  const perQ = test.questions.map((q, i) => scoreQuestion(test, q, marks[i], overrides?.[i]));
  const earned = perQ.reduce((a, r) => a + r.earned, 0);
  const max = perQ.reduce((a, r) => a + r.max, 0);
  return { earned: Math.round(earned * 100) / 100, max, pct: max ? (earned / max) * 100 : 0, perQ };
}

/** Текстове подання відповіді учня. */
export function answerText(test, q, groups = []) {
  const L = optionLabels(test, q);
  const letters = (g) => (g && g.length ? g.map((o) => L[o]).join('') : '—');
  switch (q.type) {
    case 'match': return groups.map((g, r) => `${r + 1}${g && g.length ? letters(g) : '–'}`).join(' ');
    case 'numeric': return numericString(q, groups) || '—';
    case 'manual': return groups[0]?.length === 1 ? String(groups[0][0]) : '—';
    default: return letters(groups[0]);
  }
}

export function keyText(test, q) {
  const L = optionLabels(test, q);
  switch (q.type) {
    case 'match': return q.key.map((k, r) => `${r + 1}${k >= 0 ? L[k] : '?'}`).join(' ');
    case 'numeric': return q.key || '—';
    case 'manual': return `0–${q.max}`;
    default: return q.key.length ? q.key.map((o) => L[o]).join('') : '—';
  }
}

/** Ключ у вигляді позначок на бланку (для друку бланка-ключа та підсвічування скану). */
export function keyToMarks(q) {
  switch (q.type) {
    case 'single': case 'truefalse': case 'multi': return [q.key.slice()];
    case 'match': return q.key.map((k) => (k >= 0 ? [k] : []));
    case 'numeric': {
      const s = String(q.key).trim().replace('-', '−').replace('.', ',');
      return Array.from({ length: q.digits }, (_, c) => {
        const i = numericSymbols(q, c).indexOf(s[c]);
        return i >= 0 ? [i] : [];
      });
    }
    default: return [[]];
  }
}

/** Перевірка, чи вміщується ключ числового питання в сітку бланка. */
export function numericKeyProblem(q) {
  const s = String(q.key).trim();
  if (!s) return null;
  if (parseNumber(s) === null) return 'Не число';
  const t = s.replace('-', '−').replace('.', ',');
  if (t.length > q.digits) return `Потрібно щонайменше ${t.length} клітинок`;
  if (t.includes('−') && !q.negative) return 'Увімкніть «від’ємні»';
  if (t.includes(',') && !q.decimal) return 'Увімкніть «дробові»';
  return null;
}
