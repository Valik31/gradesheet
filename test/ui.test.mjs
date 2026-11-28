// Наскрізний тест інтерфейсу: тест → ключ → учні → завантаження фото → результати → аналіз.
// Запуск: node test/ui.test.mjs [папка-для-скріншотів]
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { startServer } from './server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] || mkdtempSync(join(tmpdir(), 'gradesheet-'));
const { server, base } = await startServer();
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1200, height: 900 } });
const errs = [];
p.on('pageerror', (e) => errs.push(e.message));
p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
try {
  await p.goto(base + '/');
  await p.click('text=Новий тест');
  await p.fill('input[name=name]', 'Контрольна з алгебри');
  await p.fill('input[name=subject]', 'Алгебра, 8-А');
  await p.selectOption('select[name=letters]', 'cyr');
  await p.click('button:has-text("Створити")');
  await p.fill('#quick', 'АБВГА БВГАБ ВГАБВ ГАБВГ');
  await p.click('#apply-quick');

  // Додаємо питання інших типів через панель «Додати».
  const add = async (type, options) => {
    await p.selectOption('#add-type', type);
    if (options) await p.fill('[data-f=add-options]', String(options));
    await p.click('#add');
  };
  const last = () => p.locator('.q-row').last();
  await add('multi', 5);
  await last().locator('.opt').nth(0).click();
  await last().locator('.opt').nth(2).click();
  await last().locator('[data-f=points]').fill('2');
  await last().locator('[data-f=points]').press('Tab');
  await add('match');
  for (let r = 0; r < 4; r++) await last().locator('.match-key .key-row').nth(r).locator('.opt').nth(r).click();
  await add('numeric');
  await last().locator('[data-f=key]').fill('12,5');
  await last().locator('[data-f=key]').press('Tab');
  await add('manual');
  await p.waitForSelector('text=Ключ заповнено повністю');
  await p.screenshot({ path: join(out, '1-key.png'), fullPage: true });
  await p.click('.tabs >> text=Бланк');
  await p.waitForSelector('.sheet-preview svg');
  await p.screenshot({ path: join(out, '2-sheet.png') });

  await p.goto(base + '/#/students');
  await p.fill('#bulk', '123456; Шевченко Тарас; 8-А\n654321; Українка Леся; 8-А');
  await p.click('#import');

  const t = await p.evaluate(() => JSON.parse(localStorage.getItem('gradesheet.v1')).tests[0]);
  assert.deepEqual(t.questions.map((q) => q.type), [...Array(20).fill('single'), 'multi', 'match', 'numeric', 'manual']);
  assert.equal(t.questions.reduce((a, q) => a + q.points, 0), 30);

  // Позначки двох учнів: перший — усе правильно; друга — частково.
  const sheets = await p.evaluate(async (t) => {
    const { keyToMarks } = await import('/js/grading.js');
    const A = t.questions.map(keyToMarks);
    A[23] = [[3]];
    const B = t.questions.map(keyToMarks);
    'АБГГАБВААБВГГБВГАБВА'.split('').forEach((c, i) => { B[i] = [[['А', 'Б', 'В', 'Г'].indexOf(c)]]; });
    B[20] = [[0]];
    B[21] = [[0], [1], [3], [2]];
    B[22] = keyToMarks({ ...t.questions[22], key: '12' });
    B[23] = [[]];
    return [['123456', A], ['654321', B]];
  }, t);
  const shots = [];
  for (const [id, marks] of sheets) {
    const ph = await b.newPage({ viewport: { width: 900, height: 1200 } });
    await ph.goto(base + '/styles.css');
    await ph.evaluate(async ({ t, id, marks }) => {
      const { renderSheetSVG } = await import('/js/sheet.js');
      document.documentElement.innerHTML = '<body style="margin:0;background:#666;display:flex;align-items:center;justify-content:center;height:100vh"></body>';
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderSheetSVG(t, { fill: { id, marks } }));
      img.style.cssText = 'width:800px;transform:perspective(1200px) rotateX(15deg) rotate(-5deg) scale(.9)';
      document.body.append(img); await img.decode();
    }, { t, id, marks });
    const f = join(out, `photo-${id}.jpg`);
    await ph.screenshot({ path: f, type: 'jpeg' }); shots.push(f); await ph.close();
  }

  await p.goto(`${base}/#/test/${t.id}/scan`);
  await p.setInputFiles('#files', shots);
  await p.waitForSelector('.scan-item >> nth=1');
  await p.screenshot({ path: join(out, '3-scan.png'), fullPage: true });

  await p.goto(`${base}/#/test/${t.id}/results`);
  const rowsText = () => p.$$eval('tr.clickable', (trs) => trs.map((tr) => tr.innerText.replace(/\s+/g, ' ')));
  let rows = await rowsText();
  console.log(rows.join('\n'));
  assert.ok(rows.some((r) => r.includes('Шевченко') && r.includes('30/30')));
  // 16 одиночних + 1 (частково за «кілька») + 2 (половина відповідності) + 0 (число) + 0 (не оцінено) = 19
  assert.ok(rows.some((r) => r.includes('Українка') && r.includes('19/30') && r.includes('оцінити: 1')));

  // Вчитель виставляє 2 бали за відкрите питання.
  await p.click('tr.clickable:has-text("Українка")');
  const detail = p.locator('tr.detail:not([hidden])');
  await detail.locator('input.ov[data-q="23"]').fill('2');
  await detail.locator('.save-ov').click();
  rows = await rowsText();
  assert.ok(rows.some((r) => r.includes('Українка') && r.includes('21/30') && !r.includes('оцінити')), rows.join('\n'));
  await p.screenshot({ path: join(out, '4-results.png'), fullPage: true });
  await p.goto(`${base}/#/test/${t.id}/analysis`);
  await p.screenshot({ path: join(out, '5-analysis.png'), fullPage: true });
  await p.goto(base + '/#/');
  await p.screenshot({ path: join(out, '6-home.png') });
  assert.deepEqual(errs, []);
  console.log('UI OK, скріншоти:', out);
} finally {
  await b.close(); server.close();
}
