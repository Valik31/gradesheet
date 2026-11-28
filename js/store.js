// Просте сховище в localStorage. Структуру тримаємо плоскою, щоб її легко було
// перенести на сервер (REST/Firebase/Supabase) без зміни решти коду.
const KEY = 'gradesheet.v1';

const empty = () => ({ tests: [], students: [], results: [] });
let db = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...empty(), ...JSON.parse(raw) } : empty();
  } catch { return empty(); }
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
  const t = {
    id: uid(),
    name: data.name || 'Новий тест',
    subject: data.subject || '',
    code: data.code || '',
    numQuestions: clamp(+data.numQuestions || 20, 1, 100),
    numOptions: clamp(+data.numOptions || 4, 2, 6),
    idDigits: clamp(data.idDigits === undefined ? 6 : +data.idDigits, 0, 8),
    key: [],
    createdAt: new Date().toISOString(),
  };
  t.key = Array.from({ length: t.numQuestions }, () => []);
  db.tests.unshift(t);
  save();
  return t;
}

export function updateTest(id, patch) {
  const t = getTest(id);
  if (!t) return;
  Object.assign(t, patch);
  t.numQuestions = clamp(t.numQuestions, 1, 100);
  t.numOptions = clamp(t.numOptions, 2, 6);
  t.idDigits = clamp(t.idDigits, 0, 8);
  t.key = Array.from({ length: t.numQuestions }, (_, i) => (t.key[i] || []).filter((o) => o < t.numOptions));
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
  const r = { id: uid(), testId, scannedAt: new Date().toISOString(), ...data };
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
  db = { ...empty(), ...data };
  save();
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, Number.isFinite(v) ? Math.round(v) : a)); }
