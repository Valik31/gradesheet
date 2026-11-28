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
  await p.fill('input[name=numQuestions]', '25');
  await p.click('button:has-text("Створити")');
  await p.fill('#quick', 'ABCDA BCDAB CDABC DABCD (AC)BCDA');
  await p.click('#apply-quick');
  await p.screenshot({ path: join(out, '1-key.png'), fullPage: true });
  await p.click('.tabs >> text=Бланк');
  await p.waitForSelector('.sheet-preview svg');
  await p.screenshot({ path: join(out, '2-sheet.png') });

  await p.goto(base + '/#/students');
  await p.fill('#bulk', '123456; Шевченко Тарас; 8-А\n654321; Українка Леся; 8-А');
  await p.click('#import');

  const t = await p.evaluate(() => JSON.parse(localStorage.getItem('gradesheet.v1')).tests[0]);
  assert.equal(t.key[20].join(), '0,2');
  const shots = [];
  const sheets = [['123456', 'ABCDABCDABCDABCDABCDABCDA', [0, 2]], ['654321', 'ABDDABCAABCDDBCDABCAABBCA', [1]]];
  for (const [id, ans, q21] of sheets) {
    const answers = ans.split('').map((c, i) => (i === 20 ? q21 : ['ABCD'.indexOf(c)]));
    const ph = await b.newPage({ viewport: { width: 900, height: 1200 } });
    await ph.goto(base + '/styles.css');
    await ph.evaluate(async ({ t, id, answers }) => {
      const { renderSheetSVG } = await import('/js/sheet.js');
      document.documentElement.innerHTML = '<body style="margin:0;background:#666;display:flex;align-items:center;justify-content:center;height:100vh"></body>';
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderSheetSVG(t, { fill: { id, answers } }));
      img.style.cssText = 'width:800px;transform:perspective(1200px) rotateX(15deg) rotate(-5deg) scale(.9)';
      document.body.append(img); await img.decode();
    }, { t, id, answers });
    const f = join(out, `photo-${id}.jpg`);
    await ph.screenshot({ path: f, type: 'jpeg' }); shots.push(f); await ph.close();
  }

  await p.goto(`${base}/#/test/${t.id}/scan`);
  await p.setInputFiles('#files', shots);
  await p.waitForSelector('.scan-item >> nth=1');
  await p.screenshot({ path: join(out, '3-scan.png'), fullPage: true });

  await p.goto(`${base}/#/test/${t.id}/results`);
  const rows = await p.$$eval('tr.clickable', (trs) => trs.map((tr) => tr.innerText.replace(/\s+/g, ' ')));
  console.log(rows.join('\n'));
  assert.ok(rows.some((r) => r.includes('Шевченко') && r.includes('25/25')));
  assert.ok(rows.some((r) => r.includes('Українка') && r.includes('18/25')));
  await p.click('tr.clickable >> nth=0');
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
