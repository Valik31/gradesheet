// Перевіряє, що дані першої версії (лише питання з вибором) відкриваються в новій.
// Запуск: node test/migration.test.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { startServer } from './server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const { server, base } = await startServer();
const b = await chromium.launch();
const p = await b.newPage();
const errs = [];
p.on('pageerror', (e) => errs.push(e.message));
try {
  await p.goto(base + '/');
  await p.evaluate(() => localStorage.setItem('gradesheet.v1', JSON.stringify({
    tests: [{ id: 't1', name: 'Старий тест', numQuestions: 3, numOptions: 4, idDigits: 6, key: [[0], [1, 2], []], createdAt: '2026-11-01' }],
    students: [], results: [{ id: 'r1', testId: 't1', studentId: '000001', answers: [[0], [1, 2], [3]] }],
  })));
  await p.reload(); // застосунок читає сховище під час завантаження
  await p.evaluate(() => { location.hash = '#/test/t1/results'; });
  const row = await p.locator('tr.clickable').innerText();
  assert.match(row, /2\s*\/2/); // питання 3 без ключа не рахується
  await p.evaluate(() => { location.hash = '#/test/t1/key'; });
  assert.equal(await p.locator('.q-row').count(), 3);
  assert.deepEqual(errs, []);
  console.log('Міграція OK');
} finally {
  await b.close(); server.close();
}
