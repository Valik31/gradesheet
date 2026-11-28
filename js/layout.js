// Геометрія бланка у міліметрах (A4). Використовується і для друку, і для сканування,
// тож будь-яка зміна тут автоматично узгоджується між бланком та розпізнаванням.

export const PAGE = { w: 210, h: 297 };

// Чотири суцільні квадрати-мітки по кутах (центри), за годинниковою стрілкою: TL, TR, BR, BL.
export const FID_SIZE = 8;
export const FIDUCIALS = [
  [14, 14],
  [196, 14],
  [196, 283],
  [14, 283],
];

// Чорна смуга орієнтації вгорі по центру — дозволяє розпізнати бланк, сфотографований
// під будь-яким кутом (навіть догори дриґом). Дзеркальне місце внизу лишається порожнім.
export const ORIENT_BAR = { x: 85, y: 10, w: 40, h: 4 };

export const BUBBLE_R = 2.2;
export const OPTION_LETTERS = 'ABCDEFGH';
export const MAX_QUESTIONS = 100;
export const MAX_OPTIONS = 6;

const ID_X0 = 24, ID_DX = 6.2, ID_Y0 = 60, ID_DY = 5.2;
const ANS_Y0 = 124, ANS_DY = 6.0, ANS_COL_W = 43, ANS_X0 = 18;
const OPT_DX = 5.4;

export function idBubbles(digits) {
  const cols = [];
  for (let c = 0; c < digits; c++) {
    const col = [];
    for (let d = 0; d < 10; d++) col.push({ x: ID_X0 + c * ID_DX, y: ID_Y0 + d * ID_DY, digit: d });
    cols.push(col);
  }
  return cols;
}

export function answerGrid(numQuestions, numOptions) {
  const cols = Math.max(1, Math.ceil(numQuestions / 25));
  const rows = Math.ceil(numQuestions / cols);
  const colW = Math.max(ANS_COL_W, 12 + numOptions * OPT_DX);
  const questions = [];
  for (let q = 0; q < numQuestions; q++) {
    const c = Math.floor(q / rows), r = q % rows;
    const x0 = ANS_X0 + c * colW;
    const y = ANS_Y0 + r * ANS_DY;
    const bubbles = [];
    for (let o = 0; o < numOptions; o++) bubbles.push({ x: x0 + 11 + o * OPT_DX, y });
    questions.push({ q, label: { x: x0 + 7, y }, bubbles });
  }
  return { questions, rows, cols, headerY: ANS_Y0 - 5.5, colW };
}

export function layoutFor(test) {
  return {
    id: idBubbles(test.idDigits),
    answers: answerGrid(test.numQuestions, test.numOptions),
  };
}
