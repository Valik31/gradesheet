import * as S from './store.js';
import { renderSheetSVG } from './sheet.js';
import { scanSheet, gradeAnswers, drawOverlay } from './omr.js';
import { OPTION_LETTERS } from './layout.js';

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const letters = (arr) => (arr && arr.length ? arr.map((o) => OPTION_LETTERS[o]).join('') : '—');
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
      const avg = rs.length ? rs.reduce((a, r) => a + gradeAnswers(t, r.answers).pct, 0) / rs.length : null;
      const missing = t.key.filter((k) => !k.length).length;
      return `<a class="card test-card" href="#/test/${t.id}/${missing ? 'key' : rs.length ? 'results' : 'sheet'}">
        <h3>${esc(t.name)}</h3>
        <div class="muted">${esc(t.subject || '')}</div>
        <div class="row" style="margin-top:8px">
          <span class="badge">${t.numQuestions} пит.</span>
          <span class="badge">${rs.length} робіт</span>
          ${avg !== null ? `<span class="badge ok">середнє ${fmtPct(avg)}</span>` : ''}
          ${missing ? `<span class="badge warn">ключ: бракує ${missing}</span>` : ''}
        </div></a>`;
    }).join('')}</div>` : `<div class="card empty">Ще немає жодного тесту.<br><br><a class="btn primary" href="#/new">Створити перший тест</a></div>`}`;
}

// ---------------- Форма тесту ----------------
function viewTestForm(t) {
  const isNew = !t;
  t = t || { name: '', subject: '', code: '', numQuestions: 20, numOptions: 4, idDigits: 6 };
  const html = `
    ${isNew ? '<h1>Новий тест</h1>' : ''}
    <form class="card" id="test-form">
      <div class="form-grid">
        <label class="field">Назва<input name="name" required value="${esc(t.name)}" placeholder="Контрольна робота №1"></label>
        <label class="field">Предмет / клас<input name="subject" value="${esc(t.subject)}" placeholder="Алгебра, 8-А"></label>
        <label class="field">Код/варіант (необов'язково)<input name="code" value="${esc(t.code)}" placeholder="Варіант 1"></label>
        <label class="field">Кількість питань (1–100)<input name="numQuestions" type="number" min="1" max="100" value="${t.numQuestions}"></label>
        <label class="field">Варіантів відповіді (2–6)<input name="numOptions" type="number" min="2" max="6" value="${t.numOptions}"></label>
        <label class="field">Цифр в ID учня (0–8)<input name="idDigits" type="number" min="0" max="8" value="${t.idDigits}"></label>
      </div>
      <div class="row" style="margin-top:16px">
        <button class="primary" type="submit">${isNew ? 'Створити' : 'Зберегти'}</button>
        ${isNew ? '' : '<span class="spacer"></span><button type="button" class="danger" id="del-test">Видалити тест</button>'}
      </div>
      ${isNew ? '' : '<p class="muted">Зміна кількості питань чи варіантів змінює бланк — передрукуйте його. Вже відскановані роботи буде переоцінено за новим ключем.</p>'}
    </form>`;
  if (isNew) app.innerHTML = html;
  const bind = (root) => {
    root.querySelector('#test-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const data = { ...f, numQuestions: +f.numQuestions, numOptions: +f.numOptions, idDigits: +f.idDigits };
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
const TABS = [['key', 'Ключ'], ['sheet', 'Бланк'], ['scan', 'Сканувати'], ['results', 'Результати'], ['analysis', 'Аналіз'], ['settings', 'Налаштування']];

function viewTest(t, tab) {
  app.innerHTML = `
    <div class="muted"><a href="#/">← Усі тести</a></div>
    <h1>${esc(t.name)}</h1>
    <div class="muted">${esc(t.subject || '')} · ${t.numQuestions} питань · ${t.numOptions} варіанти</div>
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
  const render = () => {
    const missing = t.key.filter((k) => !k.length).length;
    el.innerHTML = `
      <div class="card">
        <div class="row">
          <label class="field" style="flex:1;min-width:240px"><span>Швидке введення (напр. <code>ABCDA BDCA…</code>, «-» — пропуск, кілька правильних — у дужках: <code>(AC)</code>)</span>
            <input id="quick" value="${esc(keyToString(t))}"></label>
          <button id="apply-quick">Застосувати</button>
        </div>
        <p class="muted">${missing ? `Не задано відповідей: <b>${missing}</b>. Питання без ключа не враховуються в оцінці.` : 'Ключ заповнено повністю ✓'}
        Натисніть на варіант, щоб позначити його правильним; можна обрати кілька.</p>
        <div class="key-grid">${t.key.map((k, i) => `
          <div class="key-row ${k.length ? '' : 'missing'}"><span class="qn">${i + 1}</span>
            ${Array.from({ length: t.numOptions }, (_, o) => `<button class="opt ${k.includes(o) ? 'on' : ''}" data-q="${i}" data-o="${o}">${OPTION_LETTERS[o]}</button>`).join('')}
          </div>`).join('')}</div>
      </div>`;
    el.querySelectorAll('.opt').forEach((b) => b.addEventListener('click', () => {
      const q = +b.dataset.q, o = +b.dataset.o;
      const k = t.key[q];
      t.key[q] = k.includes(o) ? k.filter((x) => x !== o) : [...k, o].sort();
      S.updateTest(t.id, { key: t.key });
      render();
    }));
    el.querySelector('#apply-quick').addEventListener('click', () => {
      const parsed = parseKeyString(el.querySelector('#quick').value, t);
      if (!parsed) return toast('Не вдалося розібрати рядок');
      S.updateTest(t.id, { key: parsed });
      toast('Ключ оновлено'); render();
    });
  };
  render();
}

function keyToString(t) {
  return t.key.map((k) => (!k.length ? '-' : k.length === 1 ? OPTION_LETTERS[k[0]] : `(${letters(k)})`)).join('');
}
function parseKeyString(str, t) {
  const tokens = str.toUpperCase().replace(/\s|,|;/g, '').match(/\([A-H]+\)|[A-H]|-|[1-8]/g);
  if (!tokens) return null;
  const toIdx = (c) => (/[1-8]/.test(c) ? +c - 1 : OPTION_LETTERS.indexOf(c));
  const key = Array.from({ length: t.numQuestions }, (_, i) => {
    const tok = tokens[i];
    if (!tok || tok === '-') return [];
    const chars = tok.replace(/[()]/g, '').split('');
    return [...new Set(chars.map(toIdx))].filter((o) => o >= 0 && o < t.numOptions).sort();
  });
  return key;
}

function tabSheet(t, el) {
  el.innerHTML = `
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
  el.querySelector('#print-key').addEventListener('click', () => doPrint([renderSheetSVG({ ...t, name: `${t.name} — КЛЮЧ` }, { fill: { answers: t.key } })]));
  el.querySelector('#dl-svg').addEventListener('click', () => {
    download(`${t.name}.svg`, renderSheetSVG(t), 'image/svg+xml');
  });
}

// ---------------- Сканування ----------------
function tabScan(t, el) {
  const missing = t.key.filter((k) => !k.length).length;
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
    const { result, replaced } = S.addResult(t.id, { studentId: res.id, answers: res.answers, thumb });
    const g = gradeAnswers(t, res.answers);
    const st = S.studentById(res.id);
    const card = addCard(`
      <img src="${thumb}" alt="скан">
      <div>
        <div class="row"><span class="score">${g.correct}/${g.max}</span><span class="badge">${fmtPct(g.pct)}</span><span class="badge ok">${grade12(g.pct)} б.</span></div>
        <div>ID: <b>${esc(res.id || '—')}</b> ${st ? esc(st.name) : res.id && !res.id.includes('?') ? '<span class="muted">(немає в списку учнів)</span>' : ''}</div>
        ${res.id.includes('?') ? '<div class="badge warn">ID розпізнано не повністю — виправте в «Результатах»</div>' : ''}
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
      const sig = res.id + '|' + JSON.stringify(res.answers);
      if (sig !== lastSig) { lastSig = sig; status.className = 'camera-status'; status.textContent = 'Бланк знайдено, тримайте рівно…'; return; }
      // Два однакові розпізнавання поспіль — вважаємо результат надійним.
      const copy = document.createElement('canvas');
      copy.width = work.width; copy.height = work.height;
      copy.getContext('2d').drawImage(work, 0, 0);
      handleResult({ ...res, canvas: copy }, `Камера · ${new Date().toLocaleTimeString('uk-UA')}`);
      const g = gradeAnswers(t, res.answers);
      status.className = 'camera-status ok';
      status.textContent = `✓ Збережено: ID ${res.id} — ${g.correct}/${g.max}. Покладіть наступний бланк.`;
      beep();
      lastSig = null; cooldownUntil = Date.now() + 2500;
    }, 350);
  });
}

// ---------------- Результати ----------------
function tabResults(t, el) {
  const rs = S.resultsFor(t.id).map((r) => ({ r, g: gradeAnswers(t, r.answers), st: S.studentById(r.studentId) }));
  rs.sort((a, b) => (a.st?.name || a.r.studentId || '').localeCompare(b.st?.name || b.r.studentId || '', 'uk'));
  if (!rs.length) { el.innerHTML = `<div class="card empty">Ще немає відсканованих робіт. <a href="#/test/${t.id}/scan">Перейти до сканування</a></div>`; return; }
  el.innerHTML = `
    <div class="row" style="margin-bottom:12px"><span class="muted">${rs.length} робіт. Натисніть на рядок, щоб побачити деталі.</span><span class="spacer"></span>
      <button id="csv">⬇ Експорт CSV</button></div>
    <div class="table-wrap"><table>
      <thead><tr><th>ID</th><th>Учень</th><th>Бали</th><th>%</th><th>Оцінка (12)</th><th>Скановано</th></tr></thead>
      <tbody>${rs.map(({ r, g, st }) => `
        <tr class="clickable" data-id="${r.id}">
          <td>${esc(r.studentId || '—')} ${r.studentId?.includes('?') ? '<span class="badge warn">перевірте</span>' : ''}</td>
          <td>${st ? esc(st.name) : '<span class="muted">—</span>'}</td>
          <td><b>${g.correct}</b>/${g.max}</td>
          <td><div class="row" style="gap:8px;flex-wrap:nowrap"><div class="bar"><span style="width:${g.pct}%"></span></div>${fmtPct(g.pct)}</div></td>
          <td>${grade12(g.pct)}</td>
          <td class="muted">${fmtDate(r.scannedAt)}</td>
        </tr>
        <tr class="detail" data-for="${r.id}" hidden><td colspan="6">
          <div class="row" style="align-items:flex-start;gap:16px">
            ${r.thumb ? `<img src="${r.thumb}" style="width:180px;border-radius:6px;cursor:zoom-in" class="thumb">` : ''}
            <div style="flex:1;min-width:240px">
              <div class="answers-strip">${t.key.map((k, i) => {
                const ok = g.perQ[i];
                return `<span class="${ok === null ? '' : ok ? 'c' : 'w'}" title="Ключ: ${letters(k)}">${i + 1}: ${letters(r.answers[i])}</span>`;
              }).join('')}</div>
              <div class="row" style="margin-top:12px">
                <label class="field">ID учня<input class="edit-id" value="${esc(r.studentId || '')}" style="width:140px"></label>
                <button class="save-id" style="align-self:flex-end">Зберегти ID</button>
                <span class="spacer"></span>
                <button class="danger del" style="align-self:flex-end">Видалити роботу</button>
              </div>
            </div>
          </div>
        </td></tr>`).join('')}</tbody>
    </table></div>`;
  el.querySelectorAll('tr.clickable').forEach((tr) => tr.addEventListener('click', () => {
    const d = el.querySelector(`tr.detail[data-for="${tr.dataset.id}"]`); d.hidden = !d.hidden;
  }));
  el.querySelectorAll('tr.detail').forEach((tr) => {
    const id = tr.dataset.for;
    tr.querySelector('.thumb')?.addEventListener('click', (e) => showImage(e.target.src));
    tr.querySelector('.save-id').addEventListener('click', () => { S.updateResult(id, { studentId: tr.querySelector('.edit-id').value.trim() }); toast('ID оновлено'); tabResults(t, el); });
    tr.querySelector('.del').addEventListener('click', () => { if (confirm('Видалити цю роботу?')) { S.deleteResult(id); tabResults(t, el); } });
  });
  el.querySelector('#csv').addEventListener('click', () => {
    const head = ['ID', 'Учень', 'Клас', 'Бали', 'Макс', '%', 'Оцінка (12)', ...t.key.map((_, i) => `П${i + 1}`)];
    const rows = rs.map(({ r, g, st }) => [r.studentId, st?.name || '', st?.group || '', g.correct, g.max, Math.round(g.pct), grade12(g.pct), ...t.key.map((_, i) => letters(r.answers[i]).replace('—', ''))]);
    rows.unshift(['КЛЮЧ', '', '', '', '', '', '', ...t.key.map((k) => letters(k).replace('—', ''))]);
    download(`${t.name} — результати.csv`, '﻿' + [head, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
  });
}
const csvCell = (v) => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

// ---------------- Аналіз ----------------
function tabAnalysis(t, el) {
  const rs = S.resultsFor(t.id);
  if (!rs.length) { el.innerHTML = '<div class="card empty">Аналітика з’явиться після сканування робіт.</div>'; return; }
  const gs = rs.map((r) => gradeAnswers(t, r.answers));
  const pcts = gs.map((g) => g.pct).sort((a, b) => a - b);
  const avg = pcts.reduce((a, b) => a + b, 0) / pcts.length;
  const median = pcts.length % 2 ? pcts[(pcts.length - 1) / 2] : (pcts[pcts.length / 2 - 1] + pcts[pcts.length / 2]) / 2;
  const hist = Array(12).fill(0); gs.forEach((g) => hist[grade12(g.pct) - 1]++);
  const hmax = Math.max(...hist);
  const items = t.key.map((k, i) => {
    const dist = Array(t.numOptions).fill(0); let blank = 0, correct = 0, counted = 0;
    rs.forEach((r, j) => {
      const a = r.answers[i] || [];
      if (!a.length) blank++; a.forEach((o) => dist[o]++);
      if (gs[j].perQ[i] !== null) { counted++; if (gs[j].perQ[i]) correct++; }
    });
    return { i, k, dist, blank, p: counted ? (correct / counted) * 100 : null };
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
      <thead><tr><th>№</th><th>Ключ</th><th>Правильно</th><th>Розподіл відповідей</th><th></th></tr></thead>
      <tbody>${items.map((it) => `<tr>
        <td>${it.i + 1}</td><td><b>${letters(it.k)}</b></td>
        <td><div class="row" style="gap:8px;flex-wrap:nowrap"><div class="bar"><span style="width:${it.p ?? 0}%;background:${it.p === null ? '#ccc' : it.p < 40 ? 'var(--bad)' : it.p < 70 ? 'var(--warn)' : 'var(--ok)'}"></span></div>${it.p === null ? '—' : fmtPct(it.p)}</div></td>
        <td><div class="dist">${it.dist.map((n, o) => `<span class="${it.k.includes(o) ? 'key' : ''}">${OPTION_LETTERS[o]}: ${n}</span>`).join('')}<span>пусто: ${it.blank}</span></div></td>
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
