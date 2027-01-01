import { expect, it } from 'vitest';

import { DESK_ROW_KINDS, DESK_ROWS_VERSION, isDeskJobOver, isDeskRow, knownDeskRow, lineOfRow, rowsOfLines, type DeskFile, type DeskRow } from './deskRows';

const at = 1_800_000_000_000, cup: DeskFile = { file: 'tries/try-1/cup.png', name: 'cup.png', width: 1200, height: 800 };
/** One of each kind at least; the compiler asks for a kind that is missing. */
const ROWS: { readonly [K in DeskRow['is']]: readonly Extract<DeskRow, { is: K }>[] } = {
  started: [{ is: 'started', at, version: DESK_ROWS_VERSION, job: 'a'.repeat(32), does: 'wish', wish: 'White ground,\nand “Sale” on it', photos: 1 }, { is: 'started', at, version: 1, job: 'a'.repeat(32), does: 'folder', wish: null, photos: 14, isAgain: true }],
  step: [{ is: 'step', at, does: 'run', says: 'Stage 1 of 3', stage: 0, of: 3, title: 'open it', why: null }],
  tool: [{ is: 'tool', at, photo: 'cup.jpg', call: 1, tool: 'cutout', says: 'Cutting it out', went: 'begun', ms: null, by: null }, { is: 'tool', at, call: 1, tool: 'cutout', says: 'Cutting it out', went: 'done', ms: 812.5, by: 'isnet' }],
  view: [{ is: 'view', at, of: 'view', file: 'views/001-1.jpg', width: 640, height: 480, stage: null, name: null, place: [0, 0, 1200, 800], scale: 0.5 }],
  try: [{ is: 'try', at, try: 1, went: 'made', files: [cup, { file: 'result/notes.txt', name: 'notes.txt', width: null, height: null, isUnseen: true }], note: 'The shadow is a guess.', why: null }],
  doubt: [{ is: 'doubt', at, by: 'code', why: 'The rim is ragged.', try: 1, picture: 0, place: [10, 20, 30, 40], stage: 2, weight: 2 }, { is: 'doubt', at, by: 'nobody', why: 'Nobody could look at the result.', try: 1, picture: null, place: null, stage: null, weight: null, isUnsure: true, isUnasked: true }],
  question: [{ is: 'question', at, question: 1, by: 'program', asks: 'Which side?', choices: ['left', 'right'], answer: null, answeredBy: null }, { is: 'question', at, question: 1, by: 'program', asks: 'Which side?', choices: ['left', 'right'], answer: 'left', answeredBy: 'first' }],
  spent: [{ is: 'spent', at, way: 'key', usd: 0.1234, answers: 3 }],
  limit: [{ is: 'limit', at, limit: 'cell-ms', value: 180_000, says: 'The program took longer than three minutes.' }],
  photo: [{ is: 'photo', at, photo: 'cup.jpg', went: 'done', why: null, files: [cup] }, { is: 'photo', at, photo: 'two.jpg', went: 'aside', why: 'There is more than one thing in it.', files: [] }],
  stopped: [{ is: 'stopped', at, by: 'person', why: null }],
  ended: [{ is: 'ended', at, end: 'in doubt', engine: 'python', model: 'the model', tools: ['isnet'], files: [cup], note: '', stages: 3, redos: 1, answers: 5, usd: 0.2, seconds: 61.4 }],
};
const all = Object.values(ROWS).flat();

it('reads every kind of row back from its line as it was', () => {
  expect(Object.keys(ROWS).sort()).toEqual([...DESK_ROW_KINDS].sort());
  for (const row of all) {
    expect(lineOfRow(row).indexOf('\n')).toBe(lineOfRow(row).length - 1);
    expect(rowsOfLines(lineOfRow(row)), row.is).toEqual({ rows: [row], unread: 0 });
    expect(knownDeskRow(row)).toBe(row);
  }
  expect(rowsOfLines(all.map(lineOfRow).join(''))).toEqual({ rows: all, unread: 0 });
});

it('keeps a kind and a field that it does not know, and passes them on unchanged', () => {
  const later = { is: 'of-a-later-version', places: [{ x: 1 }], deep: { said: null } }, more = { ...ROWS.spent[0]!, tokens: 900 }, { rows, unread } = rowsOfLines(lineOfRow(later) + lineOfRow(more));
  expect({ rows, unread }).toEqual({ rows: [later, more], unread: 0 });
  expect(rows.map(lineOfRow).join('')).toBe(lineOfRow(later) + lineOfRow(more));
  expect(rows.map(knownDeskRow)).toEqual([null, more]);
});

it('takes no row with a field that is missing or wrong, nor what JSON would not give back', () => {
  for (const row of all) expect(isDeskRow({ ...row, at: 'noon' }), row.is).toBe(false);
  for (const wrong of [null, 7, [], {}, { is: '' }, { is: 'spent', at }, { ...ROWS.view[0]!, place: [0, 0, 1] }, { ...ROWS.doubt[0]!, by: 'somebody' }, { ...ROWS.try[0]!, files: [{ file: 'a.png' }] }, { ...ROWS.spent[0]!, usd: NaN }, { is: 'later', run: () => 1 }, { is: 'later', none: undefined }, { is: 'later', text: 'x'.repeat(200_001) }]) expect(isDeskRow(wrong)).toBe(false);
});

it('reads the file of a job that was cut off: the torn line is left out, a broken one is counted, and the job is not over', () => {
  const file = lineOfRow(ROWS.started[0]!) + 'torn{"is":\n' + lineOfRow(ROWS.spent[0]!), cut = rowsOfLines(`${file}{"is":"ended","at":1`);
  expect(cut).toEqual({ rows: [ROWS.started[0], ROWS.spent[0]], unread: 1 });
  expect(isDeskJobOver(cut.rows)).toBe(false);
  expect(isDeskJobOver(rowsOfLines(file + lineOfRow(ROWS.ended[0]!)).rows)).toBe(true);
  expect(isDeskJobOver([ROWS.stopped[0]!])).toBe(true);
  expect(isDeskJobOver([ROWS.stopped[0]!, ROWS.started[1]!])).toBe(false);
});
