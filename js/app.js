import * as S from './store.js';
import { renderSheetSVG } from './sheet.js';
import { scanSheet, drawOverlay } from './omr.js';
import { QUESTION_TYPES, optionLabels, answerLayout } from './layout.js';
import { gradeSheet, scoreQuestion, newQuestion, normalizeQuestion, isKeySet, answerText, keyText, keyToMarks, numericKeyProblem, numericString } from './grading.js';

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtNum = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ','));
const gradeOf = (t, r) => gradeSheet(t, r.marks, r.overrides);
const STATUS_CLS = { correct: 'c', partial: 'p', wrong: 'w', blank: 'b', review: 'r', nokey: '' };
const STATUS_TXT = { correct: 'правильно', partial: 'частково', wrong: 'неправильно', blank: 'без відповіді', review: 'потребує оцінки вчителя', nokey: 'немає ключа' };
const grade12 = (pct) => Math.max(1, Math.round((pct / 100) * 12));
const fmtPct = (p) => `${Math.round(p)}%`;
const fmtDate = (iso) => new Date(iso).toLocaleString('uk-UA', { dateStyle: 'short', timeStyle: 'short' });

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.remove('show'), 2200);
}

// ---------------- Маршрутизація ----------------
let cleanup = null;
function route() {
  if (cleanup) { cleanup(); cleanup = null; }
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  document.querySelectorAll('.topbar nav a').forEach((a) => {
    const target = a.getAttribute('href').replace(/^#\/?/, '');
    a.classList.toggle('active', target === (parts[0] === 'test' ? '' : parts[0] || ''));
  });
  window.scrollTo(0, 0);
  if (parts[0] === 'students') return viewStudents();
  if (parts[0] === 'backup') return viewBackup();
  if (parts[0] === 'new') return viewTestForm();
  if (parts[0] === 'test') {
    const t = S.getTest(parts[1]);
    if (!t) { location.hash = '#/'; return; }
    return viewTest(t, parts[2] || 'key');
  }
  return viewTests();
}
window.addEventListener('hashchange', route);

// ---------------- Список тестів ----------------
function viewTests() {
  const list = S.tests();
  app.innerHTML = `
    <div class="row"><div><h1>Мої тести</h1><div class="muted">Створіть тест, роздрукуйте бланки, скануйте телефоном — оцінки рахуються автоматично.</div></div>
    <span class="spacer"></span><a class="btn primary" href="#/new">＋ Новий тест</a></div>
    <h2></h2>
    ${list.length ? `<div class="grid">${list.map((t) => {
      const rs = S.resultsFor(t.id);
      const avg = rs.length ? rs.reduce((a, r) => a + gradeOf(t, r).pct, 0) / rs.length : null;
      const missing = t.questions.filter((q) => !isKeySet(q)).length;
      return `<a class="card test-card" href="#/test/${t.id}/${missing ? 'key' : rs.length ? 'results' : 'sheet'}">
        <h3>${esc(t.name)}</h3>
        <div class="muted">${esc(t.subject || '')}</div>
        <div class="row" style="margin-top:8px">
          <span class="badge">${t.questions.length} пит.</span>
          <span class="badge">${rs.length} робіт</span>
          ${avg !== null ? `<span class="badge ok">середнє ${fmtPct(avg)}</span>` : ''}
          ${missing ? `<span class="badge warn">ключ: бракує ${missing}</span>` : ''}
        </div></a>`;
    }).join('')}</div>` : `<div class="card empty">Ще немає жодного тесту.<br><br><a class="btn primary" href="#/new">Створити перший тест</a></div>`}`;
}

// ---------------- Форма тесту ----------------
function viewTestForm(t) {
  const isNew = !t;
  t = t || { name: '', subject: '', code: '', idDigits: 6, letters: 'latin' };
  const html = `
    ${isNew ? '<h1>Новий тест</h1>' : ''}
    <form class="card" id="test-form">
      <div class="form-grid">
        <label class="field">Назва<input name="name" required value="${esc(t.name)}" placeholder="Контрольна робота №1"></label>
        <label class="field">Предмет / клас<input name="subject" value="${esc(t.subject)}" placeholder="Алгебра, 8-А"></label>
        <label class="field">Код/варіант (необов'язково)<input name="code" value="${esc(t.code)}" placeholder="Варіант 1"></label>
        <label class="field">Цифр в ID учня (0–8)<input name="idDigits" type="number" min="0" max="8" value="${t.idDigits}"></label>
        <label class="field">Літери варіантів<select name="letters">
          <option value="latin" ${t.letters !== 'cyr' ? 'selected' : ''}>A B C D E F</option>
          <option value="cyr" ${t.letters === 'cyr' ? 'selected' : ''}>А Б В Г Д Е</option></select></label>
        ${isNew ? `
        <label class="field">Початкова кількість питань<input name="numQuestions" type="number" min="0" max="100" value="20"></label>
        <label class="field">Тип цих питань<select name="type">${Object.entries(QUESTION_TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
        <label class="field">Варіантів відповіді (2–6)<input name="numOptions" type="number" min="2" max="6" value="4"></label>` : ''}
      </div>
      <div class="row" style="margin-top:16px">
        <button class="primary" type="submit">${isNew ? 'Створити' : 'Зберегти'}</button>
        ${isNew ? '' : '<span class="spacer"></span><button type="button" class="danger" id="del-test">Видалити тест</button>'}
      </div>
      <p class="muted">${isNew ? 'Питання будь-яких типів можна додати, змінити чи видалити потім на вкладці «Питання».' : 'Зміни, що впливають на бланк, потребують його передруку. Вже відскановані роботи переоцінюються автоматично.'}</p>
    </form>`;
  if (isNew) app.innerHTML = html;
  const bind = (root) => {
    root.querySelector('#test-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const data = { ...f, idDigits: +f.idDigits };
      if (isNew) { const nt = S.createTest(data); location.hash = `#/test/${nt.id}/key`; }
      else { S.updateTest(t.id, data); toast('Збережено'); route(); }
    });
    root.querySelector('#del-test')?.addEventListener('click', () => {
      if (confirm(`Видалити тест «${t.name}» разом з усіма результатами?`)) { S.deleteTest(t.id); location.hash = '#/'; }
    });
  };
  if (isNew) bind(app);
  return { html, bind };
}

// ---------------- Сторінка тесту ----------------
const TABS = [['key', 'Питання і ключ'], ['sheet', 'Бланк'], ['scan', 'Сканувати'], ['results', 'Результати'], ['analysis', 'Аналіз'], ['settings', 'Налаштування']];

const testSubtitle = (t) => `${esc(t.subject || '')} · ${t.questions.length} питань · ${fmtNum(t.questions.reduce((a, q) => a + q.points, 0))} балів`;

function viewTest(t, tab) {
  app.innerHTML = `
    <div class="muted"><a href="#/">← Усі тести</a></div>
    <h1>${esc(t.name)}</h1>
    <div class="muted" id="test-sub">${testSubtitle(t)}</div>
    <nav class="tabs">${TABS.map(([k, l]) => `<a href="#/test/${t.id}/${k}" class="${k === tab ? 'active' : ''}">${l}</a>`).join('')}</nav>
    <section id="tab"></section>`;
  const el = app.querySelector('#tab');
  ({ key: tabKey, sheet: tabSheet, scan: tabScan, results: tabResults, analysis: tabAnalysis, settings: tabSettings }[tab] || tabKey)(t, el);
}

function tabSettings(t, el) {
  const { html, bind } = viewTestForm(t);
  el.innerHTML = html; bind(el);
}

function tabKey(t, el) {
  const save = () => {
    S.updateTest(t.id, { questions: t.questions });
    const sub = document.getElementById('test-sub');
    if (sub) sub.innerHTML = testSubtitle(t);
    render();
  };
  const typeOptions = (sel) => Object.entries(QUESTION_TYPES).map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${v}</option>`).join('');
  const num = (f, v, min, max, w = 56) => `<input type="number" data-f="${f}" value="${v}" min="${min}" max="${max}" style="width:${w}px">`;

  const optButtons = (q, i, g, sel) => optionLabels(t, q).map((l, o) =>
    `<button class="opt ${sel.includes(o) ? 'on' : ''}" data-i="${i}" data-g="${g}" data-o="${o}">${l}</button>`).join('');

  const rowHtml = (q, i) => {
    let config = '', key = '';
    switch (q.type) {
      case 'single': case 'multi':
        config = `<label>варіантів ${num('options', q.options, 2, 6, 50)}</label>`;
        if (q.type === 'multi') config += `<label><select data-f="scoring">
          <option value="partial" ${q.scoring !== 'all' ? 'selected' : ''}>частка балу за кожну правильну</option>
          <option value="all" ${q.scoring === 'all' ? 'selected' : ''}>бал лише за повністю правильну</option></select></label>`;
        key = optButtons(q, i, 0, q.key);
        break;
      case 'truefalse': key = optButtons(q, i, 0, q.key); break;
      case 'match':
        config = `<label>рядків ${num('rows', q.rows, 1, 8, 50)}</label><label>варіантів ${num('options', q.options, 2, 6, 50)}</label>`;
        key = `<div class="match-key">${q.key.map((k, r) => `<div class="key-row"><span class="qn">${r + 1}</span>${optButtons(q, i, r, [k])}</div>`).join('')}</div>`;
        break;
      case 'numeric': {
        const problem = numericKeyProblem(q);
        config = `<label>клітинок ${num('digits', q.digits, 1, 6, 50)}</label>
          <label><input type="checkbox" data-f="decimal" ${q.decimal ? 'checked' : ''}> дробові</label>
          <label><input type="checkbox" data-f="negative" ${q.negative ? 'checked' : ''}> від’ємні</label>`;
        key = `<input data-f="key" value="${esc(q.key)}" placeholder="напр. 12,5" style="width:110px">${problem ? `<span class="badge warn">${problem}</span>` : ''}`;
        break;
      }
      case 'manual':
        config = `<label>шкала 0–${num('max', q.max, 1, 11, 50)}</label>`;
        key = '<span class="muted">Учитель зафарбовує бали на бланку перед скануванням або виставляє їх у «Результатах».</span>';
        break;
    }
    // Для питань з вибором ключ поміщається в один рядок із налаштуваннями — список стає компактнішим.
    const inline = isChoice(q);
    return `<div class="q-row ${isKeySet(q) ? '' : 'missing'}" data-i="${i}">
      <div class="q-head">
        <span class="qn">${i + 1}</span>
        ${inline ? `<span class="q-key-inline">${key}</span>` : ''}
        <select data-f="type">${typeOptions(q.type)}</select>
        ${config}
        <label>балів <input type="number" data-f="points" value="${q.points}" min="0.5" step="0.5" style="width:60px"></label>
        <span class="spacer"></span>
        <span class="q-actions">
          <button data-act="up" title="Вгору" ${i ? '' : 'disabled'}>↑</button><button data-act="down" title="Вниз" ${i < t.questions.length - 1 ? '' : 'disabled'}>↓</button><button data-act="dup" title="Дублювати">⧉</button><button data-act="del" title="Видалити" class="danger">✕</button>
        </span>
      </div>
      ${inline ? '' : `<div class="q-key">${key}</div>`}
    </div>`;
  };

  const render = () => {
    const missing = t.questions.filter((q) => !isKeySet(q)).length;
    const lay = answerLayout(t);
    const total = t.questions.reduce((a, q) => a + q.points, 0);
    el.innerHTML = `
      <div class="card">
        <div class="row">
          <span>Питань: <b>${t.questions.length}</b> · Максимум балів: <b>${fmtNum(total)}</b></span>
          <span class="spacer"></span>
          <span class="muted">Місце на бланку:</span><div class="bar" style="width:140px"><span style="width:${Math.min(100, lay.used * 100)}%;background:${lay.overflow ? 'var(--bad)' : 'var(--accent)'}"></span></div>
        </div>
        ${lay.overflow ? '<p class="badge bad">Питання не вміщуються на одному аркуші — зменште кількість або розмір блоків.</p>' : ''}
        <p class="muted" style="margin-bottom:0">${missing ? `Не задано ключ для <b>${missing}</b> питань — вони не враховуються в оцінці.` : 'Ключ заповнено повністю ✓'}</p>
      </div>
      <div class="card" style="margin-top:12px">
        <div class="row">
          <label class="field" style="flex:1;min-width:240px"><span>Швидке введення ключа для питань з вибором (напр. <code>ABCDA BDCA…</code>, «-» — пропуск, кілька правильних — у дужках: <code>(AC)</code>). Відповідність і числові питання пропускаються.</span>
            <input id="quick" value="${esc(quickKeyString(t))}"></label>
          <button id="apply-quick" style="align-self:flex-end">Застосувати</button>
        </div>
      </div>
      <div class="q-list">${t.questions.map(rowHtml).join('')}</div>
      <div class="card row add-bar">
        <b>Додати</b> ${num('add-count', 1, 1, 100, 60)} <select id="add-type">${typeOptions('single')}</select>
        <label class="muted">варіантів ${num('add-options', t.questions.at(-1)?.options || 4, 2, 6, 50)}</label>
        <button class="primary" id="add">＋ Додати</button>
      </div>`;
  };

  el.addEventListener('change', (e) => {
    const f = e.target.dataset.f;
    const row = e.target.closest('.q-row');
    if (!f || !row) return;
    const i = +row.dataset.i, q = t.questions[i];
    if (f === 'type') { t.questions[i] = newQuestion(e.target.value, { options: q.options }); return save(); }
    if (e.target.type === 'checkbox') q[f] = e.target.checked;
    else if (f === 'scoring' || f === 'key') q[f] = e.target.value;
    else {
      q[f] = +e.target.value;
      // Змінили розмір шкали/відповідності — оновлюємо бали за замовчуванням, якщо їх не міняли вручну.
      if ((f === 'rows' && q.type === 'match') || (f === 'max' && q.type === 'manual')) q.points = +e.target.value;
    }
    normalizeQuestion(q); save();
  });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.classList.contains('opt')) {
      const q = t.questions[+b.dataset.i], g = +b.dataset.g, o = +b.dataset.o;
      if (q.type === 'match') q.key[g] = q.key[g] === o ? -1 : o;
      else if (q.type === 'multi') q.key = q.key.includes(o) ? q.key.filter((x) => x !== o) : [...q.key, o].sort();
      else q.key = q.key[0] === o ? [] : [o];
      return save();
    }
    if (b.dataset.act) {
      const i = +b.closest('.q-row').dataset.i, qs = t.questions;
      if (b.dataset.act === 'up') [qs[i - 1], qs[i]] = [qs[i], qs[i - 1]];
      if (b.dataset.act === 'down') [qs[i + 1], qs[i]] = [qs[i], qs[i + 1]];
      if (b.dataset.act === 'dup') qs.splice(i + 1, 0, structuredClone(qs[i]));
      if (b.dataset.act === 'del') qs.splice(i, 1);
      if (S.resultsFor(t.id).length && (b.dataset.act !== 'dup' || i < qs.length - 2)) toast('Увага: зміна порядку питань впливає на вже відскановані роботи');
      return save();
    }
    if (b.id === 'add') {
      const n = Math.max(1, Math.min(100, +el.querySelector('[data-f=add-count]').value || 1));
      const options = +el.querySelector('[data-f=add-options]').value || 4;
      const type = el.querySelector('#add-type').value;
      for (let k = 0; k < n; k++) t.questions.push(normalizeQuestion(newQuestion(type, { options })));
      save();
      el.querySelector('.add-bar').scrollIntoView({ block: 'center' });
    }
    if (b.id === 'apply-quick') {
      if (!applyQuickKey(el.querySelector('#quick').value, t)) return toast('Не вдалося розібрати рядок');
      toast('Ключ оновлено'); save();
    }
  });
  render();
}

const isChoice = (q) => q.type === 'single' || q.type === 'multi' || q.type === 'truefalse';
function quickKeyString(t) {
  return t.questions.filter(isChoice).map((q) => {
    const L = optionLabels(t, q);
    return !q.key.length ? '-' : q.key.length === 1 ? L[q.key[0]] : `(${q.key.map((o) => L[o]).join('')})`;
  }).join('');
}
function applyQuickKey(str, t) {
  const tokens = str.toUpperCase().replace(/[\s,;]/g, '').match(/\([^)]*\)|[^()]/g);
  if (!tokens) return false;
  let k = 0;
  for (const q of t.questions.filter(isChoice)) {
    const tok = tokens[k++];
    if (!tok || tok === '-') { q.key = []; continue; }
    const L = optionLabels(t, q).map((l) => l.toUpperCase());
    const idx = tok.replace(/[()]/g, '').split('').map((c) => (/[1-8]/.test(c) ? +c - 1 : L.indexOf(c))).filter((o) => o >= 0 && o < L.length);
    q.key = [...new Set(idx)].sort();
    if (q.type !== 'multi') q.key = q.key.slice(0, 1);
  }
  return true;
}

function tabSheet(t, el) {
  const lay = answerLayout(t);
  el.innerHTML = `
    ${lay.overflow ? '<div class="card" style="border-color:#f5c2c2;background:#fff8f8;margin-bottom:12px">Питання не вміщуються на одному аркуші — частину не буде надруковано. Зменште кількість питань на вкладці «Питання і ключ».</div>' : ''}
    <div class="row" style="align-items:flex-start;gap:24px">
      <div class="sheet-preview">${renderSheetSVG(t)}</div>
      <div class="card" style="flex:1;min-width:240px">
        <h2 style="margin-top:0">Друк бланків</h2>
        <label class="field">Кількість копій<input id="copies" type="number" min="1" max="200" value="30"></label>
        <div class="row" style="margin-top:12px">
          <button class="primary" id="print">🖨 Друкувати</button>
          <button id="print-key">Бланк із ключем</button>
          <button id="dl-svg">Завантажити SVG</button>
        </div>
        <p class="muted">Друкуйте на A4 у масштабі 100% (без «підгонки під сторінку»). Чорні квадрати в кутах потрібні для розпізнавання — не обрізайте їх.</p>
        ${t.questions.some((q) => q.type === 'numeric') ? '<p class="muted"><b>Числові відповіді:</b> учень пише число в клітинках зліва направо (кожен символ — у своїй клітинці, кома теж) і зафарбовує відповідний кружечок під кожною клітинкою.</p>' : ''}
        ${t.questions.some((q) => q.type === 'manual') ? '<p class="muted"><b>Питання «оцінює вчитель»:</b> перед скануванням зафарбуйте кількість балів у бланку — або залиште порожнім і виставте бали в «Результатах».</p>' : ''}
        <p class="muted">Учні заповнюють <b>ID</b> (номер зі списку «Учні») — так результат автоматично прив'язується до прізвища.</p>
      </div>
    </div>`;
  const doPrint = (svgs) => {
    const pa = document.getElementById('print-area');
    pa.innerHTML = svgs.join('');
    window.print();
    setTimeout(() => { pa.innerHTML = ''; }, 500);
  };
  el.querySelector('#print').addEventListener('click', () => {
    const n = Math.max(1, Math.min(200, +el.querySelector('#copies').value || 1));
    const svg = renderSheetSVG(t);
    doPrint(Array(n).fill(svg));
  });
  el.querySelector('#print-key').addEventListener('click', () => doPrint([renderSheetSVG({ ...t, name: `${t.name} — КЛЮЧ` }, { fill: { marks: t.questions.map(keyToMarks) } })]));
  el.querySelector('#dl-svg').addEventListener('click', () => {
    download(`${t.name}.svg`, renderSheetSVG(t), 'image/svg+xml');
  });
}

// ---------------- Сканування ----------------
function tabScan(t, el) {
  const missing = t.questions.filter((q) => !isKeySet(q)).length;
  el.innerHTML = `
    ${missing ? `<div class="card" style="border-color:#fcd34d;background:#fffbeb;margin-bottom:12px">У ключі бракує ${missing} відповідей — <a href="#/test/${t.id}/key">заповніть ключ</a>. Сканувати можна й зараз: роботи переоцінюються автоматично при зміні ключа.</div>` : ''}
    <div class="scan-layout">
      <div>
        <div class="camera-box" id="cam-box"><div id="cam-placeholder">Камера вимкнена</div>
          <video id="video" playsinline muted hidden></video>
          <div class="camera-status" id="cam-status" hidden></div>
        </div>
        <div class="row" style="margin-top:10px">
          <button class="primary" id="cam-btn">📷 Увімкнути камеру</button>
          <label class="btn">🖼 Фото з файлів<input type="file" id="files" accept="image/*" multiple hidden></label>
        </div>
        <p class="muted">Тримайте телефон над бланком так, щоб усі 4 чорні квадрати були в кадрі. Робота зберігається автоматично, щойно розпізнавання стабільне.</p>
      </div>
      <div>
        <h2 style="margin-top:0">Відскановано в цьому сеансі</h2>
        <div class="scan-list" id="scan-list"><div class="muted">Поки нічого.</div></div>
      </div>
    </div>`;

  const list = el.querySelector('#scan-list');
  const video = el.querySelector('#video');
  const status = el.querySelector('#cam-status');
  const work = document.createElement('canvas');
  let stream = null, timer = null, lastSig = null, cooldownUntil = 0, sessionCount = 0;

  const addCard = (html, cls = '') => {
    if (!sessionCount++) list.innerHTML = '';
    const div = document.createElement('div');
    div.className = `card scan-item ${cls}`;
    div.innerHTML = html;
    list.prepend(div);
    return div;
  };

  const handleResult = (res, label) => {
    if (!res.ok) {
      addCard(`<div><b>${esc(label)}</b>: ${esc(res.error)}</div>`, 'error');
      return;
    }
    drawOverlay(res, t);
    const thumb = toThumb(res.canvas, 700);
    const { result, replaced } = S.addResult(t.id, { studentId: res.id, marks: res.marks, thumb });
    const g = gradeSheet(t, res.marks);
    const review = g.perQ.filter((p) => p.status === 'review').length;
    const st = S.studentById(res.id);
    const card = addCard(`
      <img src="${thumb}" alt="скан">
      <div>
        <div class="row"><span class="score">${fmtNum(g.earned)}/${fmtNum(g.max)}</span><span class="badge">${fmtPct(g.pct)}</span><span class="badge ok">${grade12(g.pct)} б.</span></div>
        <div>ID: <b>${esc(res.id || '—')}</b> ${st ? esc(st.name) : res.id && !res.id.includes('?') ? '<span class="muted">(немає в списку учнів)</span>' : ''}</div>
        ${res.id.includes('?') ? '<div class="badge warn">ID розпізнано не повністю — виправте в «Результатах»</div>' : ''}
        ${review ? `<div class="badge warn">Питань для ручної оцінки: ${review}</div>` : ''}
        ${replaced ? '<div class="muted">Попередній результат цього учня замінено.</div>' : ''}
        <div class="muted">${esc(label)}</div>
        <button class="danger" style="margin-top:6px">Скасувати</button>
      </div>`);
    card.querySelector('img').addEventListener('click', () => showImage(thumb));
    card.querySelector('button').addEventListener('click', () => { S.deleteResult(result.id); card.remove(); toast('Видалено'); });
  };

  el.querySelector('#files').addEventListener('change', async (e) => {
    for (const file of e.target.files) {
      try {
        const img = await loadImage(file);
        handleResult(scanSheet(img, t, { canvas: document.createElement('canvas') }), file.name);
      } catch (err) {
        handleResult({ ok: false, error: 'Не вдалося відкрити файл' }, file.name);
      }
    }
    e.target.value = '';
  });

  const stop = () => {
    clearInterval(timer); timer = null;
    stream?.getTracks().forEach((tr) => tr.stop()); stream = null;
  };
  cleanup = stop;

  el.querySelector('#cam-btn').addEventListener('click', async (e) => {
    if (stream) { stop(); video.hidden = true; status.hidden = true; el.querySelector('#cam-placeholder').hidden = false; e.target.textContent = '📷 Увімкнути камеру'; return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    } catch (err) {
      toast('Немає доступу до камери (потрібен HTTPS або localhost)');
      return;
    }
    video.srcObject = stream; video.hidden = false; status.hidden = false;
    el.querySelector('#cam-placeholder').hidden = true;
    e.target.textContent = '⏹ Вимкнути камеру';
    await video.play();
    timer = setInterval(() => {
      if (!video.videoWidth || Date.now() < cooldownUntil) return;
      const res = scanSheet(video, t, { canvas: work, maxDim: 1200 });
      if (!res.ok) { status.className = 'camera-status'; status.textContent = res.error; lastSig = null; return; }
      const sig = res.id + '|' + JSON.stringify(res.marks);
      if (sig !== lastSig) { lastSig = sig; status.className = 'camera-status'; status.textContent = 'Бланк знайдено, тримайте рівно…'; return; }
      // Два однакові розпізнавання поспіль — вважаємо результат надійним.
      const copy = document.createElement('canvas');
      copy.width = work.width; copy.height = work.height;
      copy.getContext('2d').drawImage(work, 0, 0);
      handleResult({ ...res, canvas: copy }, `Камера · ${new Date().toLocaleTimeString('uk-UA')}`);
      const g = gradeSheet(t, res.marks);
      status.className = 'camera-status ok';
      status.textContent = `✓ Збережено: ID ${res.id} — ${fmtNum(g.earned)}/${fmtNum(g.max)}. Покладіть наступний бланк.`;
      beep();
      lastSig = null; cooldownUntil = Date.now() + 2500;
    }, 350);
  });
}

// ---------------- Результати ----------------
function tabResults(t, el) {
  const rs = S.resultsFor(t.id).map((r) => ({ r, g: gradeOf(t, r), st: S.studentById(r.studentId) }));
  rs.sort((a, b) => (a.st?.name || a.r.studentId || '').localeCompare(b.st?.name || b.r.studentId || '', 'uk'));
  if (!rs.length) { el.innerHTML = `<div class="card empty">Ще немає відсканованих робіт. <a href="#/test/${t.id}/scan">Перейти до сканування</a></div>`; return; }
  const manualIdx = t.questions.map((q, i) => (q.type === 'manual' ? i : -1)).filter((i) => i >= 0);
  el.innerHTML = `
    <div class="row" style="margin-bottom:12px"><span class="muted">${rs.length} робіт. Натисніть на рядок, щоб побачити деталі та змінити бали.</span><span class="spacer"></span>
      <button id="csv">⬇ Експорт CSV</button></div>
    <div class="table-wrap"><table>
      <thead><tr><th>ID</th><th>Учень</th><th>Бали</th><th>%</th><th>Оцінка (12)</th><th>Скановано</th></tr></thead>
      <tbody>${rs.map(({ r, g, st }) => {
        const review = g.perQ.filter((p) => p.status === 'review').length;
        return `
        <tr class="clickable" data-id="${r.id}">
          <td>${esc(r.studentId || '—')} ${r.studentId?.includes('?') ? '<span class="badge warn">перевірте</span>' : ''}</td>
          <td>${st ? esc(st.name) : '<span class="muted">—</span>'} ${review ? `<span class="badge warn" title="Питання, які має оцінити вчитель">оцінити: ${review}</span>` : ''}</td>
          <td><b>${fmtNum(g.earned)}</b>/${fmtNum(g.max)}</td>
          <td><div class="row" style="gap:8px;flex-wrap:nowrap"><div class="bar"><span style="width:${g.pct}%"></span></div>${fmtPct(g.pct)}</div></td>
          <td>${grade12(g.pct)}</td>
          <td class="muted">${fmtDate(r.scannedAt)}</td>
        </tr>
        <tr class="detail" data-for="${r.id}" hidden><td colspan="6">
          <div class="row" style="align-items:flex-start;gap:16px">
            ${r.thumb ? `<img src="${r.thumb}" style="width:180px;border-radius:6px;cursor:zoom-in" class="thumb">` : ''}
            <div style="flex:1;min-width:240px">
              <div class="answers-strip">${t.questions.map((q, i) => {
                const p = g.perQ[i];
                return `<span class="${STATUS_CLS[p.status]}" title="${STATUS_TXT[p.status]} · ключ: ${esc(keyText(t, q))} · ${fmtNum(p.earned)}/${fmtNum(p.max)} б.">${i + 1}: ${esc(answerText(t, q, r.marks[i]))}${p.status === 'partial' ? ` <small>(${fmtNum(p.earned)})</small>` : ''}</span>`;
              }).join('')}</div>
              <details class="overrides" ${manualIdx.length ? 'open' : ''}>
                <summary>Виставити бали вручну</summary>
                <div class="row" style="margin-top:8px">${t.questions.map((q, i) => {
                  if (q.type !== 'manual' && r.overrides?.[i] === undefined) return '';
                  return `<label class="field">№${i + 1} (0–${fmtNum(q.points)})<input type="number" class="ov" data-q="${i}" min="0" max="${q.points}" step="0.5" value="${r.overrides?.[i] ?? (g.perQ[i].status === 'review' ? '' : g.perQ[i].earned)}" style="width:80px"></label>`;
                }).join('')}
                  <label class="field">Інше питання №<input type="number" class="ov-new" min="1" max="${t.questions.length}" style="width:70px"></label>
                  <button class="save-ov" style="align-self:flex-end">Зберегти бали</button>
                </div>
                <div class="muted" style="font-size:13px">Порожнє поле — бали з бланка. Ручні бали мають пріоритет над розпізнаними.</div>
              </details>
              <div class="row" style="margin-top:12px">
                <label class="field">ID учня<input class="edit-id" value="${esc(r.studentId || '')}" style="width:140px"></label>
                <button class="save-id" style="align-self:flex-end">Зберегти ID</button>
                <span class="spacer"></span>
                <button class="danger del" style="align-self:flex-end">Видалити роботу</button>
              </div>
            </div>
          </div>
        </td></tr>`;
      }).join('')}</tbody>
    </table></div>`;
  const reopen = (id) => { tabResults(t, el); const d = el.querySelector(`tr.detail[data-for="${id}"]`); if (d) d.hidden = false; };
  el.querySelectorAll('tr.clickable').forEach((tr) => tr.addEventListener('click', () => {
    const d = el.querySelector(`tr.detail[data-for="${tr.dataset.id}"]`); d.hidden = !d.hidden;
  }));
  el.querySelectorAll('tr.detail').forEach((tr) => {
    const id = tr.dataset.for;
    const r = rs.find((x) => x.r.id === id).r;
    tr.querySelector('.thumb')?.addEventListener('click', (e) => showImage(e.target.src));
    tr.querySelector('.save-id').addEventListener('click', () => { S.updateResult(id, { studentId: tr.querySelector('.edit-id').value.trim() }); toast('ID оновлено'); reopen(id); });
    tr.querySelector('.del').addEventListener('click', () => { if (confirm('Видалити цю роботу?')) { S.deleteResult(id); tabResults(t, el); } });
    tr.querySelector('.save-ov').addEventListener('click', () => {
      const overrides = { ...(r.overrides || {}) };
      tr.querySelectorAll('.ov').forEach((inp) => {
        const q = +inp.dataset.q;
        if (inp.value === '') delete overrides[q]; else overrides[q] = Math.max(0, Math.min(t.questions[q].points, +inp.value));
      });
      const extra = +tr.querySelector('.ov-new').value;
      if (extra >= 1 && extra <= t.questions.length && overrides[extra - 1] === undefined) overrides[extra - 1] = gradeSheet(t, r.marks).perQ[extra - 1].earned;
      S.updateResult(id, { overrides });
      toast('Бали збережено'); reopen(id);
    });
  });
  el.querySelector('#csv').addEventListener('click', () => {
    const qh = t.questions.map((_, i) => `П${i + 1}`);
    const head = ['ID', 'Учень', 'Клас', 'Бали', 'Макс', '%', 'Оцінка (12)', ...qh, ...qh.map((h) => `${h} бали`)];
    const rows = rs.map(({ r, g, st }) => [r.studentId, st?.name || '', st?.group || '', fmtNum(g.earned), fmtNum(g.max), Math.round(g.pct), grade12(g.pct),
      ...t.questions.map((q, i) => answerText(t, q, r.marks[i]).replace('—', '')), ...g.perQ.map((p) => fmtNum(p.earned))]);
    rows.unshift(['КЛЮЧ', '', '', '', '', '', '', ...t.questions.map((q) => keyText(t, q).replace('—', '')), ...t.questions.map((q) => fmtNum(q.points))]);
    download(`${t.name} — результати.csv`, '\ufeff' + [head, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
  });
}
const csvCell = (v) => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

// ---------------- Аналіз ----------------
function tabAnalysis(t, el) {
  const rs = S.resultsFor(t.id);
  if (!rs.length) { el.innerHTML = '<div class="card empty">Аналітика з’явиться після сканування робіт.</div>'; return; }
  const gs = rs.map((r) => gradeOf(t, r));
  const pcts = gs.map((g) => g.pct).sort((a, b) => a - b);
  const avg = pcts.reduce((a, b) => a + b, 0) / pcts.length;
  const median = pcts.length % 2 ? pcts[(pcts.length - 1) / 2] : (pcts[pcts.length / 2 - 1] + pcts[pcts.length / 2]) / 2;
  const hist = Array(12).fill(0); gs.forEach((g) => hist[grade12(g.pct) - 1]++);
  const hmax = Math.max(...hist);
  const items = t.questions.map((q, i) => {
    const per = gs.map((g) => g.perQ[i]).filter((p) => p.max > 0 && p.status !== 'review');
    const p = per.length ? (per.reduce((a, x) => a + x.earned / x.max, 0) / per.length) * 100 : null;
    const marks = rs.map((r) => r.marks[i] || []);
    let dist = '';
    if (isChoice(q)) {
      const L = optionLabels(t, q), cnt = Array(L.length).fill(0); let blank = 0;
      marks.forEach((m) => { if (!m[0]?.length) blank++; (m[0] || []).forEach((o) => cnt[o]++); });
      dist = cnt.map((n, o) => `<span class="${q.key.includes(o) ? 'key' : ''}">${L[o]}: ${n}</span>`).join('') + `<span>пусто: ${blank}</span>`;
    } else if (q.type === 'match') {
      dist = q.key.map((k, r) => {
        const ok = marks.filter((m) => m[r]?.length === 1 && m[r][0] === k).length;
        return `<span class="${ok === marks.length ? 'key' : ''}">${r + 1}: ${fmtPct((ok / marks.length) * 100)}</span>`;
      }).join('');
    } else if (q.type === 'numeric') {
      const freq = {};
      marks.forEach((m) => { const s = numericString(q, m) || 'пусто'; freq[s] = (freq[s] || 0) + 1; });
      dist = Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 5)
        .map(([s, n]) => `<span class="${s === String(q.key).replace('.', ',') ? 'key' : ''}">${esc(s)} ×${n}</span>`).join('');
    } else if (q.type === 'manual') {
      const vals = gs.map((g) => g.perQ[i]).filter((x) => x.status !== 'review');
      dist = `<span>середнє: ${vals.length ? fmtNum(vals.reduce((a, x) => a + x.earned, 0) / vals.length) : '—'} з ${fmtNum(q.points)}</span>` +
        `<span>не оцінено: ${gs.length - vals.length}</span>`;
    }
    return { i, q, p, dist };
  });
  el.innerHTML = `
    <div class="stats">
      <div class="card stat"><div class="v">${rs.length}</div><div class="l">робіт</div></div>
      <div class="card stat"><div class="v">${fmtPct(avg)}</div><div class="l">середній результат</div></div>
      <div class="card stat"><div class="v">${fmtPct(median)}</div><div class="l">медіана</div></div>
      <div class="card stat"><div class="v">${fmtPct(pcts[0])}–${fmtPct(pcts[pcts.length - 1])}</div><div class="l">мін – макс</div></div>
    </div>
    <h2>Розподіл оцінок (12-бальна шкала)</h2>
    <div class="card"><div style="display:flex;align-items:flex-end;gap:6px;height:140px">
      ${hist.map((n, i) => `<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;height:100%;justify-content:flex-end">
        <span class="muted" style="font-size:12px">${n || ''}</span>
        <div style="width:100%;background:${i < 3 ? '#f87171' : i < 6 ? '#fbbf24' : i < 9 ? '#60a5fa' : '#34d399'};height:${hmax ? (n / hmax) * 100 : 0}%;min-height:${n ? 3 : 0}px;border-radius:4px 4px 0 0"></div>
        <span style="font-size:12px">${i + 1}</span></div>`).join('')}
    </div></div>
    <h2>Аналіз питань</h2>
    <div class="table-wrap"><table>
      <thead><tr><th>№</th><th>Тип</th><th>Ключ</th><th>Успішність</th><th>Відповіді учнів</th><th></th></tr></thead>
      <tbody>${items.map((it) => `<tr>
        <td>${it.i + 1}</td><td class="muted" style="font-size:13px">${QUESTION_TYPES[it.q.type]}</td><td><b>${esc(keyText(t, it.q))}</b></td>
        <td><div class="row" style="gap:8px;flex-wrap:nowrap"><div class="bar"><span style="width:${it.p ?? 0}%;background:${it.p === null ? '#ccc' : it.p < 40 ? 'var(--bad)' : it.p < 70 ? 'var(--warn)' : 'var(--ok)'}"></span></div>${it.p === null ? '—' : fmtPct(it.p)}</div></td>
        <td><div class="dist">${it.dist}</div></td>
        <td>${it.p !== null && it.p < 40 ? '<span class="badge bad">складне</span>' : ''}</td>
      </tr>`).join('')}</tbody>
    </table></div>`;
}

// ---------------- Учні ----------------
function viewStudents() {
  const list = S.students();
  app.innerHTML = `
    <h1>Учні</h1>
    <p class="muted">ID — це номер, який учень зафарбовує на бланку. За ним результати автоматично прив'язуються до прізвища.</p>
    <div class="card">
      <label class="field"><span>Імпорт списку — по рядку на учня: <code>ID; Прізвище Ім'я; Клас</code> (можна вставити з Excel). Якщо ID не вказано, його буде згенеровано.</span>
        <textarea id="bulk" placeholder="000001; Шевченко Тарас; 8-А&#10;000002; Українка Леся; 8-А"></textarea></label>
      <div class="row" style="margin-top:8px"><button class="primary" id="import">Додати / оновити</button></div>
    </div>
    <h2>Список (${list.length})</h2>
    ${list.length ? `<div class="table-wrap"><table><thead><tr><th>ID</th><th>Ім'я</th><th>Клас</th><th></th></tr></thead><tbody>
      ${list.map((s) => `<tr><td><code>${esc(s.sid)}</code></td><td>${esc(s.name)}</td><td>${esc(s.group || '')}</td><td style="text-align:right"><button class="danger" data-sid="${esc(s.sid)}">Видалити</button></td></tr>`).join('')}
    </tbody></table></div>` : '<div class="card empty">Список порожній.</div>'}`;
  app.querySelector('#import').addEventListener('click', () => {
    const digits = Math.max(6, ...S.tests().map((t) => t.idDigits));
    let nextNum = Math.max(0, ...S.students().map((s) => parseInt(s.sid, 10) || 0)) + 1;
    const rows = app.querySelector('#bulk').value.split(/\r?\n/).map((l) => l.split(/[;\t]/).map((x) => x.trim())).filter((p) => p.some(Boolean));
    const out = rows.map((p) => {
      let [sid, name, group] = /^\d+$/.test(p[0]) ? p : ['', ...p];
      if (!sid) sid = String(nextNum++);
      return { sid: sid.padStart(digits, '0'), name: name || '', group: group || '' };
    });
    if (!out.length) return toast('Нічого імпортувати');
    S.upsertStudents(out); toast(`Додано/оновлено: ${out.length}`); viewStudents();
  });
  app.querySelectorAll('button[data-sid]').forEach((b) => b.addEventListener('click', () => { S.deleteStudent(b.dataset.sid); viewStudents(); }));
}

// ---------------- Резервна копія ----------------
function viewBackup() {
  app.innerHTML = `
    <h1>Резервна копія</h1>
    <p class="muted">Усі дані зберігаються лише у цьому браузері. Регулярно завантажуйте копію або переносьте її на інший пристрій.</p>
    <div class="card row">
      <button class="primary" id="exp">⬇ Завантажити копію (JSON)</button>
      <label class="btn">⬆ Відновити з файлу<input type="file" id="imp" accept="application/json" hidden></label>
    </div>`;
  app.querySelector('#exp').addEventListener('click', () => download(`gradesheet-${new Date().toISOString().slice(0, 10)}.json`, S.exportJSON(), 'application/json'));
  app.querySelector('#imp').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (!confirm('Замінити всі поточні дані вмістом файлу?')) return;
    try { S.importJSON(await f.text()); toast('Дані відновлено'); location.hash = '#/'; } catch (err) { toast(err.message); }
  });
}

// ---------------- Допоміжне ----------------
function download(name, content, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function loadImage(file) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(img.src); res(img); };
    img.onerror = rej;
    img.src = URL.createObjectURL(file);
  });
}
function toThumb(canvas, maxW) {
  const s = Math.min(1, maxW / canvas.width);
  const c = document.createElement('canvas');
  c.width = Math.round(canvas.width * s); c.height = Math.round(canvas.height * s);
  c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.7);
}
function showImage(src) {
  const d = document.createElement('dialog');
  d.innerHTML = `<img src="${src}">`;
  d.addEventListener('click', () => d.close());
  d.addEventListener('close', () => d.remove());
  document.body.append(d); d.showModal();
}
let audioCtx;
function beep() {
  try {
    audioCtx ||= new AudioContext();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = 880; g.gain.value = 0.08;
    o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + 0.12);
  } catch {}
}

route();
