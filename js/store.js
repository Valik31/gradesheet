// Просте сховище в localStorage. Структуру тримаємо плоскою, щоб її легко було
// перенести на сервер (REST/Firebase/Supabase) без зміни решти коду.
import { newQuestion, normalizeQuestion } from './grading.js';

const KEY = 'gradesheet.v1';

const empty = () => ({ tests: [], students: [], results: [] });
let db = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? migrate({ ...empty(), ...JSON.parse(raw) }) : empty();
  } catch { return empty(); }
}

// Перші версії зберігали лише numQuestions/numOptions/key та answers — переводимо в новий формат.
function migrate(data) {
  for (const t of data.tests) {
    if (!t.questions) {
      t.questions = (t.key || []).map((k) => normalizeQuestion({ type: k.length > 1 ? 'multi' : 'single', options: t.numOptions, key: k, points: 1, scoring: 'all' }));
      delete t.key; delete t.numQuestions; delete t.numOptions;
    }
    t.letters ||= 'latin';
  }
  for (const r of data.results) {
    if (!r.marks && r.answers) { r.marks = r.answers.map((a) => [a]); delete r.answers; }
    r.overrides ||= {};
  }
  return data;
}

export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
    return true;
  } catch (e) {
    // Найчастіше — переповнення сховища через мініатюри сканів.
    console.warn('Не вдалося зберегти', e);
    return false;
  }
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export const getDb = () => db;
export const tests = () => db.tests;
export const students = () => db.students;
export const getTest = (id) => db.tests.find((t) => t.id === id);
export const resultsFor = (testId) => db.results.filter((r) => r.testId === testId);
export const studentById = (sid) => db.students.find((s) => s.sid === sid);

export function createTest(data) {
  const count = clamp(+data.numQuestions || 20, 0, 100);
  const options = clamp(+data.numOptions || 4, 2, 6);
  const type = data.type || 'single';
  const t = {
    id: uid(),
    name: data.name || 'Новий тест',
    subject: data.subject || '',
    code: data.code || '',
    idDigits: clamp(data.idDigits === undefined ? 6 : +data.idDigits, 0, 8),
    letters: data.letters === 'cyr' ? 'cyr' : 'latin',
    questions: Array.from({ length: count }, () => newQuestion(type, { options })),
    createdAt: new Date().toISOString(),
  };
  db.tests.unshift(t);
  save();
  return t;
}

export function updateTest(id, patch) {
  const t = getTest(id);
  if (!t) return;
  Object.assign(t, patch);
  t.idDigits = clamp(t.idDigits, 0, 8);
  t.letters = t.letters === 'cyr' ? 'cyr' : 'latin';
  t.questions = (t.questions || []).map(normalizeQuestion);
  save();
  return t;
}

export function deleteTest(id) {
  db.tests = db.tests.filter((t) => t.id !== id);
  db.results = db.results.filter((r) => r.testId !== id);
  save();
}

/** Додає результат; якщо такий ID учня вже є для тесту — замінює. Повертає {result, replaced}. */
export function addResult(testId, data) {
  let replaced = false;
  if (data.studentId && !data.studentId.includes('?')) {
    const before = db.results.length;
    db.results = db.results.filter((r) => !(r.testId === testId && r.studentId === data.studentId));
    replaced = db.results.length !== before;
  }
  const r = { id: uid(), testId, scannedAt: new Date().toISOString(), overrides: {}, ...data };
  db.results.push(r);
  if (!save()) {
    // Якщо місця бракує — зберігаємо без мініатюри.
    delete r.thumb;
    save();
  }
  return { result: r, replaced };
}

export function updateResult(id, patch) {
  const r = db.results.find((x) => x.id === id);
  if (r) { Object.assign(r, patch); save(); }
  return r;
}

export function deleteResult(id) {
  db.results = db.results.filter((r) => r.id !== id);
  save();
}

export function upsertStudents(list) {
  for (const s of list) {
    const ex = studentById(s.sid);
    if (ex) Object.assign(ex, s); else db.students.push(s);
  }
  db.students.sort((a, b) => a.sid.localeCompare(b.sid));
  save();
}

export function deleteStudent(sid) {
  db.students = db.students.filter((s) => s.sid !== sid);
  save();
}

export function exportJSON() { return JSON.stringify(db, null, 1); }
export function importJSON(text) {
  const data = JSON.parse(text);
  if (!Array.isArray(data.tests)) throw new Error('Невірний формат файлу');
  db = migrate({ ...empty(), ...data });
  save();
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, Number.isFinite(v) ? Math.round(v) : a)); }
