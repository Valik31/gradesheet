// Наскрізний тест розпізнавання: рендеримо заповнений бланк, "фотографуємо" його
// з перспективою/поворотом/шумом через Playwright і перевіряємо результат сканування.
// Запуск: node test/omr.test.mjs
import { createRequire } from 'node:module';
import { startServer } from './server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const { server, base } = await startServer();

const rnd = (() => { let s = 42; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();

const scenes = [
  { name: 'рівно', t: 'none' },
  { name: 'поворот 8°', t: 'rotate(8deg) scale(0.9)' },
  { name: 'перспектива', t: 'perspective(1200px) rotateX(22deg) rotateZ(-4deg) scale(0.85)' },
  { name: 'перспектива збоку', t: 'perspective(1000px) rotateY(-20deg) scale(0.85)' },
  { name: 'догори дриґом', t: 'rotate(180deg) scale(0.9)' },
  { name: 'горизонтально 90°', t: 'rotate(90deg) scale(0.62)', w: 1400, h: 1000 },
  { name: 'нерівне світло + розмиття', t: 'rotate(-3deg) scale(0.9)', shade: true, blur: 1.2 },
  { name: 'олівець (сірий)', t: 'rotate(2deg) scale(0.9)', pencil: true },
  { name: 'дрібно в кадрі', t: 'rotate(5deg) scale(0.5)' },
];

const tests = [
  { name: 'Тест 20×4', numQuestions: 20, numOptions: 4, idDigits: 6 },
  { name: 'Тест 50×5', numQuestions: 50, numOptions: 5, idDigits: 6 },
  { name: 'Тест 100×5', numQuestions: 100, numOptions: 5, idDigits: 8 },
];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 1400 } });
await page.goto(base + '/index.html');
let pass = 0, fail = 0;

for (const T of tests) {
  for (const sc of scenes) {
    // Випадкові відповіді: інколи пропуск, інколи подвійна позначка.
    const answers = Array.from({ length: T.numQuestions }, () => {
      const r = rnd();
      if (r < 0.06) return [];
      const a = Math.floor(rnd() * T.numOptions);
      if (r > 0.95) { const b = (a + 1) % T.numOptions; return [a, b].sort(); }
      return [a];
    });
    const id = Array.from({ length: T.idDigits }, () => Math.floor(rnd() * 10)).join('');
    await page.setViewportSize({ width: sc.w || 1000, height: sc.h || 1400 });
    await page.evaluate(async ({ T, answers, id, sc }) => {
      const { renderSheetSVG } = await import('/js/sheet.js');
      let svg = renderSheetSVG({ ...T, key: [] }, { fill: { id, answers } });
      if (sc.pencil) svg = svg.replaceAll('fill="#111" stroke="#111"', 'fill="#6b6b6b" stroke="#6b6b6b"');
      document.body.innerHTML = '';
      document.body.style.cssText = 'margin:0;background:#5b4a3a;overflow:hidden;display:flex;align-items:center;justify-content:center;height:100vh';
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      img.style.cssText = `width:${Math.min(innerWidth, innerHeight * 0.707) * 0.95}px;transform:${sc.t};${sc.blur ? `filter:blur(${sc.blur}px)` : ''}`;
      document.body.append(img);
      if (sc.shade) {
        const d = document.createElement('div');
        d.style.cssText = 'position:fixed;inset:0;background:linear-gradient(120deg,rgba(0,0,0,0) 20%,rgba(0,0,0,.45));pointer-events:none';
        document.body.append(d);
      }
      await img.decode();
    }, { T, answers, id, sc });
    const png = (await page.screenshot({ type: 'jpeg', quality: 80 })).toString('base64');
    const res = await page.evaluate(async ({ png, T }) => {
      const { scanSheet } = await import('/js/omr.js');
      const img = new Image(); img.src = 'data:image/jpeg;base64,' + png; await img.decode();
      const r = scanSheet(img, { ...T, key: [] });
      return r.ok ? { ok: true, id: r.id, answers: r.answers } : { ok: false, error: r.error };
    }, { png, T });

    const label = `${T.name} · ${sc.name}`;
    if (!res.ok) { fail++; console.log(`✗ ${label}: ${res.error}`); continue; }
    const wrong = answers.map((a, i) => (JSON.stringify(a) === JSON.stringify(res.answers[i]) ? null : `${i + 1}: ${a}≠${res.answers[i]}`)).filter(Boolean);
    const idOk = res.id === id;
    if (idOk && !wrong.length) { pass++; console.log(`✓ ${label}`); }
    else { fail++; console.log(`✗ ${label}: id ${res.id} vs ${id}; помилки: ${wrong.slice(0, 6).join(', ')}${wrong.length > 6 ? '…' : ''}`); }
  }
}
console.log(`\n${pass} пройдено, ${fail} провалено`);
await browser.close(); server.close();
process.exit(fail ? 1 : 0);
