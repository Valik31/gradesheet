import { PAGE, FID_SIZE, FIDUCIALS, ORIENT_BAR, BUBBLE_R, ANSWERS_HEADER_Y, layoutFor } from './layout.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * Повертає SVG-розмітку бланка відповідей.
 * opts.fill: { id: '123456', marks: [[[0]], [[2],[1]], ...] } — заповнити кружечки (бланк-ключ, тести).
 */
export function renderSheetSVG(test, opts = {}) {
  const L = layoutFor(test);
  const fill = opts.fill || {};
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PAGE.w} ${PAGE.h}" width="${PAGE.w}mm" height="${PAGE.h}mm" font-family="Arial, Helvetica, sans-serif" class="sheet-svg">`);
  out.push(`<rect width="${PAGE.w}" height="${PAGE.h}" fill="#fff"/>`);

  const h = FID_SIZE / 2;
  for (const [x, y] of FIDUCIALS) out.push(`<rect x="${x - h}" y="${y - h}" width="${FID_SIZE}" height="${FID_SIZE}" fill="#000"/>`);
  out.push(`<rect x="${ORIENT_BAR.x}" y="${ORIENT_BAR.y}" width="${ORIENT_BAR.w}" height="${ORIENT_BAR.h}" fill="#000"/>`);

  // Шапка
  out.push(`<text x="105" y="24" font-size="6" font-weight="bold" text-anchor="middle">${esc(test.name)}</text>`);
  if (test.subject) out.push(`<text x="105" y="30" font-size="3.6" text-anchor="middle" fill="#444">${esc(test.subject)}</text>`);

  const fields = ["Прізвище, ім'я", 'Клас', 'Дата'];
  fields.forEach((f, i) => {
    const y = 60 + i * 11;
    out.push(`<text x="84" y="${y}" font-size="3.4" fill="#333">${f}:</text>`);
    out.push(`<line x1="${i === 0 ? 112 : 96}" y1="${y + 0.6}" x2="190" y2="${y + 0.6}" stroke="#555" stroke-width="0.25"/>`);
  });
  out.push(`<text x="84" y="98" font-size="2.6" fill="#666">Заповнюйте кружечки повністю темною ручкою або олівцем.</text>`);
  out.push(`<text x="84" y="102" font-size="2.6" fill="#666">Не робіть позначок поза кружечками та біля чорних квадратів.</text>`);
  out.push(`<g transform="translate(84,104.5)">${exampleMarks()}</g>`);
  if (test.questions.some((q) => q.type === 'multi')) out.push(`<text x="84" y="111" font-size="2.6" fill="#666">* — у питанні може бути кілька правильних відповідей.</text>`);

  // ID учня
  if (test.idDigits > 0) {
    const first = L.id[0][0], last = L.id[L.id.length - 1][0];
    out.push(`<text x="${first.x - 4}" y="${first.y - 11}" font-size="3.4" font-weight="bold">ID учня</text>`);
    out.push(`<rect x="${first.x - 3.2}" y="${first.y - 9}" width="${last.x - first.x + 6.4}" height="5" fill="none" stroke="#555" stroke-width="0.25"/>`);
    for (let c = 1; c < L.id.length; c++) {
      const x = (L.id[c][0].x + L.id[c - 1][0].x) / 2;
      out.push(`<line x1="${x}" y1="${first.y - 9}" x2="${x}" y2="${first.y - 4}" stroke="#555" stroke-width="0.2"/>`);
    }
    const fid = String(fill.id ?? '');
    L.id.forEach((col, c) => col.forEach((b) => out.push(bubble(b.x, b.y, String(b.digit), fid[c] === String(b.digit)))));
  }

  // Відповіді
  const A = L.answers;
  out.push(`<text x="18" y="${ANSWERS_HEADER_Y}" font-size="3.4" font-weight="bold">Відповіді</text>`);
  for (const b of A.blocks) {
    const marks = fill.marks?.[b.index] || [];
    if (b.label) out.push(`<text x="${b.label.x}" y="${b.label.y + 1.2}" font-size="3.2" font-weight="bold" text-anchor="end">${b.index + 1}</text>`);
    if (b.type === 'multi') out.push(`<text x="${b.label.x + 0.3}" y="${b.label.y - 0.4}" font-size="2.6" font-weight="bold">*</text>`);
    if (b.title) {
      out.push(`<text x="${b.title.x}" y="${b.title.y}" font-size="3.2" font-weight="bold" text-anchor="end">${b.index + 1}</text>`);
      out.push(`<text x="${b.title.x + 2}" y="${b.title.y}" font-size="2.4" fill="#555">${esc(b.title.text)}</text>`);
    }
    for (const r of b.rowLabels) out.push(`<text x="${r.x}" y="${r.y + 1}" font-size="2.8" fill="#333" text-anchor="end">${r.text}</text>`);
    for (const bx of b.boxes) out.push(`<rect x="${bx.x + 0.3}" y="${bx.y}" width="${bx.w - 0.6}" height="${bx.h}" fill="none" stroke="#555" stroke-width="0.25"/>`);
    b.groups.forEach((g, gi) => g.forEach((bb, o) => out.push(bubble(bb.x, bb.y, bb.label, (marks[gi] || []).includes(o)))));
  }

  const nq = test.questions.length;
  out.push(`<text x="22" y="292" font-size="2.4" fill="#888">GradeSheet · ${nq} питань · ${esc(test.code || '')}</text>`);
  out.push('</svg>');
  return out.join('');
}

function bubble(x, y, label, filled) {
  const r = BUBBLE_R;
  if (filled) return `<circle cx="${x}" cy="${y}" r="${r}" fill="#111" stroke="#111" stroke-width="0.25"/>`;
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="#444" stroke-width="0.25"/>` +
    `<text x="${x}" y="${y + 0.9}" font-size="2.5" text-anchor="middle" fill="#9a9a9a">${label}</text>`;
}

function exampleMarks() {
  const r = 1.6;
  return `<text x="0" y="1" font-size="2.6" fill="#666">Правильно:</text>` +
    `<circle cx="17" cy="0" r="${r}" fill="#111"/>` +
    `<text x="24" y="1" font-size="2.6" fill="#666">Неправильно:</text>` +
    `<circle cx="44" cy="0" r="${r}" fill="none" stroke="#444" stroke-width="0.25"/><path d="M42.8 -1.2 L45.2 1.2 M45.2 -1.2 L42.8 1.2" stroke="#111" stroke-width="0.4"/>` +
    `<circle cx="49" cy="0" r="${r}" fill="none" stroke="#444" stroke-width="0.25"/><path d="M47.9 0 L48.7 1 L50.3 -1.2" stroke="#111" stroke-width="0.4" fill="none"/>`;
}
