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

const Q = (type, extra = {}) => ({ type, options: 4, points: 1, key: [], ...extra });
const tests = [
  { name: 'Тест 20×4', letters: 'latin', idDigits: 6, questions: Array.from({ length: 20 }, () => Q('single')) },
  { name: 'Тест 100×5', letters: 'latin', idDigits: 8, questions: Array.from({ length: 100 }, () => Q('single', { options: 5 })) },
  {
    name: 'Змішаний (НМТ)', letters: 'cyr', idDigits: 6,
    questions: [
      ...Array.from({ length: 12 }, () => Q('single', { options: 5 })),
      ...Array.from({ length: 4 }, () => Q('truefalse', { options: 2 })),
      Q('multi', { options: 6, scoring: 'partial' }),
      Q('multi', { options: 6, scoring: 'all' }),
      Q('match', { rows: 4, options: 5 }),
      Q('match', { rows: 3, options: 4 }),
      Q('match', { rows: 4, options: 5 }),
      Q('numeric', { digits: 4, negative: true, decimal: true, key: '' }),
      Q('numeric', { digits: 5, negative: false, decimal: true, key: '' }),
      Q('numeric', { digits: 3, negative: false, decimal: false, key: '' }),
      Q('manual', { max: 5 }),
      Q('manual', { max: 11 }),
    ],
  },
];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 1400 } });
await page.goto(base + '/index.html');
let pass = 0, fail = 0;

for (const T of tests) {
  for (const sc of scenes) {
    // Випадкові позначки для кожної групи кружечків: інколи пропуск, інколи подвійна позначка.
    const groupSizes = await page.evaluate(async (T) => {
      const { layoutFor } = await import('/js/layout.js');
      return layoutFor(T).answers.blocks.map((b) => b.groups.map((g) => g.length));
    }, T);
    const marks = groupSizes.map((sizes, qi) => sizes.map((n) => {
      const r = rnd();
      if (r < 0.08) return [];
      const a = Math.floor(rnd() * n);
      if (r > 0.95 || (T.questions[qi].type === 'multi' && r > 0.5)) { const b = (a + 1 + Math.floor(rnd() * (n - 1))) % n; return [a, b].sort((x, y) => x - y); }
      return [a];
    }));
    const id = Array.from({ length: T.idDigits }, () => Math.floor(rnd() * 10)).join('');
    await page.setViewportSize({ width: sc.w || 1000, height: sc.h || 1400 });
    await page.evaluate(async ({ T, marks, id, sc }) => {
      const { renderSheetSVG } = await import('/js/sheet.js');
      let svg = renderSheetSVG(T, { fill: { id, marks } });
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
    }, { T, marks, id, sc });
    const png = (await page.screenshot({ type: 'jpeg', quality: 80 })).toString('base64');
    const res = await page.evaluate(async ({ png, T }) => {
      const { scanSheet } = await import('/js/omr.js');
      const img = new Image(); img.src = 'data:image/jpeg;base64,' + png; await img.decode();
      const r = scanSheet(img, T);
      return r.ok ? { ok: true, id: r.id, marks: r.marks } : { ok: false, error: r.error };
    }, { png, T });

    const label = `${T.name} · ${sc.name}`;
    if (!res.ok) { fail++; console.log(`✗ ${label}: ${res.error}`); continue; }
    const wrong = marks.map((a, i) => (JSON.stringify(a) === JSON.stringify(res.marks[i]) ? null : `${i + 1}: ${JSON.stringify(a)}≠${JSON.stringify(res.marks[i])}`)).filter(Boolean);
    const idOk = res.id === id;
    if (idOk && !wrong.length) { pass++; console.log(`✓ ${label}`); }
    else { fail++; console.log(`✗ ${label}: id ${res.id} vs ${id}; помилки: ${wrong.slice(0, 6).join(', ')}${wrong.length > 6 ? '…' : ''}`); }
  }
}
console.log(`\n${pass} пройдено, ${fail} провалено`);
await browser.close(); server.close();
process.exit(fail ? 1 : 0);
