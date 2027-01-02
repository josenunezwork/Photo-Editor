import { expect, it } from 'vitest';

import { DESK_ROW_KINDS, DESK_ROWS_VERSION, isAnyDeskRow, isDeskFileName, isDeskJobOver, isDeskRow, knownDeskRow, lineOfRow, othersWordsIn, rowsOfLines, type DeskFile, type DeskRow } from './deskRows';

const at = 1_800_000_000_000, cup: DeskFile = { file: 'tries/try-1/cup.png', name: 'cup.png', width: 1200, height: 800 };
/** One of each kind at least; the compiler asks for a kind that is missing. */
const ROWS: { readonly [K in DeskRow['is']]: readonly Extract<DeskRow, { is: K }>[] } = {
  started: [{ is: 'started', at, version: DESK_ROWS_VERSION, job: 'a'.repeat(32), does: 'wish', wish: 'White ground,\nand “Sale” on it', photos: 1 }, { is: 'started', at, version: 1, job: 'a'.repeat(32), does: 'folder', wish: null, photos: 14, isAgain: true }],
  step: [{ is: 'step', at, does: 'run', says: 'Stage 1 of 3', stage: 0, of: 3, title: 'open it', why: null }],
  tool: [{ is: 'tool', at, photo: 'cup.jpg', call: 1, tool: 'cutout', says: 'Cutting it out', went: 'begun', ms: null, by: null }, { is: 'tool', at, call: 1, tool: 'cutout', says: 'Cutting it out', went: 'done', ms: 812.5, by: 'isnet' }],
  view: [{ is: 'view', at, of: 'view', file: 'views/001-1.jpg', width: 640, height: 480, stage: null, name: null, place: [0, 0, 1200, 800], scale: 0.5 }],
  try: [{ is: 'try', at, try: 1, went: 'made', files: [cup, { file: 'result/notes.txt', name: 'notes.txt', width: null, height: null, isUnseen: true }], note: 'The shadow is a guess.', why: null }, { is: 'try', at, try: 2, went: 'kept', files: [cup], note: '', why: null, engine: 'python', model: 'the model', tools: ['isnet'] }],
  doubt: [{ is: 'doubt', at, by: 'code', why: 'The rim is ragged.', try: 1, picture: 0, place: [10, 20, 30, 40], stage: 2, weight: 2 }, { is: 'doubt', at, by: 'nobody', why: 'Nobody could look at the result.', try: 1, picture: null, place: null, stage: null, weight: null, isUnsure: true, isUnasked: true }],
  question: [{ is: 'question', at, question: 1, by: 'program', asks: 'Which side?', choices: ['left', 'right'], answer: null, answeredBy: null }, { is: 'question', at, question: 1, by: 'program', asks: 'Which side?', choices: ['left', 'right'], answer: 'left', answeredBy: 'first' }],
  spent: [{ is: 'spent', at, way: 'key', usd: 0.1234, answers: 3 }],
  limit: [{ is: 'limit', at, limit: 'cell-ms', value: 180_000, says: 'The program took longer than three minutes.' }],
  photo: [{ is: 'photo', at, photo: 'cup.jpg', went: 'done', why: null, files: [cup] }, { is: 'photo', at, photo: 'two.jpg', went: 'aside', why: 'There is more than one thing in it.', files: [] }],
  stopped: [{ is: 'stopped', at, by: 'person', why: null }, { is: 'stopped', at, by: 'limit', why: null, engine: 'kit', model: null, tools: [] }],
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

it('keeps a row of a known kind with a value of a later version, and knows by it that the job is over', () => {
  const later = [{ ...ROWS.ended[0]!, engine: 'a later one', end: 'halved' }, { ...ROWS.stopped[0]!, by: 'the weather' }, { ...ROWS.doubt[0]!, by: 'a person', weight: 3 }, { ...ROWS.limit[0]!, limit: 'heat' }, { ...ROWS.photo[0]!, went: 'later' }, { ...ROWS.spent[0]!, way: 'gift' }];
  for (const row of later) { expect(isDeskRow(row), row.is).toBe(true); expect(knownDeskRow(row), row.is).toBe(row); }
  // With a field that is missing or of another sort it is no row to write; whoever reads keeps it, and it still ends the job.
  const odd = { is: 'ended', at, end: 'done', files: 'none' }, { rows, unread } = rowsOfLines([...later, odd].map(lineOfRow).join(''));
  expect({ rows, unread }).toEqual({ rows: [...later, odd], unread: 0 });
  expect([isDeskRow(odd), knownDeskRow(odd), isDeskJobOver(rows), isDeskJobOver(later.slice(0, 1))]).toEqual([false, null, true, true]);
});

it('lets nobody write a row with a field that is missing or of another sort', () => {
  const mayLack = ['photo', 'isAgain', 'isUnsure', 'isUnasked', 'engine', 'model', 'tools'];
  for (const row of all) for (const field of Object.keys(row).filter((one) => one !== 'is')) {
    expect(isDeskRow({ ...row, [field]: {} }), `${row.is}.${field}`).toBe(false);
    const { [field]: _, ...rest } = row as unknown as Record<string, unknown>;
    expect(isDeskRow(rest), `${row.is} without ${field}`).toBe(mayLack.includes(field) && !(row.is === 'photo' && field === 'photo') && !(row.is === 'ended'));
  }
  for (const none of [null, 7, [], {}, { is: '' }, { is: 'later', run: () => 1 }, { is: 'later', none: undefined }, { is: 'later', share: NaN }]) expect([isDeskRow(none), isAnyDeskRow(none)]).toEqual([false, false]);
  expect(isDeskRow({ ...ROWS.view[0]!, place: [0, 0, 1] })).toBe(false);
  for (const field of ['file', 'name', 'width', 'height', 'isUnseen']) expect(isDeskRow({ ...ROWS.ended[0]!, files: [{ ...cup, [field]: {} }] }), field).toBe(false);
});

it('names only files in the job’s folder', () => {
  for (const name of ['cup.png', 'tries/try-1/Sale: red.png', 'work/sub/a\\b.png', '.hidden', 'x'.repeat(255)]) expect(isDeskFileName(name), name).toBe(true);
  for (const name of ['', '/etc/cup.png', '../cup.png', 'tries/../../cup.png', 'tries//cup.png', 'tries/', './cup.png', 'a\0.png', 'x'.repeat(256), 'x/'.repeat(600) + 'x', 7, null]) {
    expect(isDeskFileName(name), String(name)).toBe(false);
    for (const row of [{ ...ROWS.view[0]!, file: name }, { ...ROWS.view[0]!, large: name }, { ...ROWS.ended[0]!, files: [{ ...cup, file: name }] }, { ...ROWS.try[0]!, files: [cup, { ...cup, name }] }, { ...ROWS.photo[0]!, photo: name }, { ...ROWS.spent[0]!, photo: name }]) expect(isDeskRow(row)).toBe(false);
  }
});

it('a job is over by its own end after its last start: not by that of one photo, and a row that comes late does not take it back', () => {
  const start = ROWS.started[1]!, late = [ROWS.spent[0]!, { is: 'of-a-later-version' }, { is: 'unread' }, ROWS.photo[0]!];
  for (const end of [ROWS.ended[0]!, ROWS.stopped[0]!]) {
    expect(isDeskJobOver([start, { ...end, photo: 'cup.jpg' }])).toBe(false);
    for (const row of late) expect(isDeskJobOver([start, end, row]), row.is).toBe(true);
    expect(isDeskJobOver([start, end, { ...end, photo: 'cup.jpg' }])).toBe(true);
    expect(isDeskJobOver([start, end, ...late, start, ROWS.spent[0]!])).toBe(false);
  }
  expect([isDeskJobOver([]), isDeskJobOver([start])]).toEqual([false, false]);
});

it('tells which words are not the app’s', () => {
  expect(Object.fromEntries(DESK_ROW_KINDS.map((is) => [is, othersWordsIn(ROWS[is][0]!)]))).toEqual({
    started: ['wish'], step: ['title', 'why'], tool: ['photo'], view: ['name'], try: ['files', 'note', 'why'], doubt: ['why'], question: ['asks', 'choices', 'answer'], spent: [], limit: [], photo: ['photo', 'why', 'files'], stopped: ['why'], ended: ['files', 'note'],
  });
  expect(othersWordsIn({ ...ROWS.question[0]!, by: 'desk', photo: 'cup.jpg' })).toEqual(['answer', 'photo']);
  // The desk's own question is ours. One by somebody whom this version does not know is not.
  expect([othersWordsIn({ ...ROWS.question[0]!, by: 'desk' }), othersWordsIn({ ...ROWS.question[0]!, by: 'a later one' })]).toEqual([['answer'], ['asks', 'choices', 'answer']]);
});

it('takes a row that names 5,000 files under long names, and none that would fill the memory', () => {
  const name = `${'x'.repeat(251)}.png`, files = Array.from({ length: 5000 }, (): DeskFile => ({ file: `tries/try-1/${name}`, name, width: 4000, height: 3000, isUnseen: true }));
  expect(isDeskRow({ ...ROWS.ended[0]!, files })).toBe(true);
  expect(isAnyDeskRow({ is: 'later', text: 'x'.repeat(4_000_001) })).toBe(false);
});

it('reads the file of a job that was cut off: the torn line is left out, a broken one is counted, and the job is not over', () => {
  const file = lineOfRow(ROWS.started[0]!) + 'torn{"is":\n' + lineOfRow(ROWS.spent[0]!), cut = rowsOfLines(`${file}{"is":"ended","at":1`);
  expect(cut).toEqual({ rows: [ROWS.started[0], ROWS.spent[0]], unread: 1 });
  expect(isDeskJobOver(cut.rows)).toBe(false);
  expect(isDeskJobOver(rowsOfLines(file + lineOfRow(ROWS.ended[0]!)).rows)).toBe(true);
  expect(isDeskJobOver([ROWS.stopped[0]!])).toBe(true);
  expect(isDeskJobOver([ROWS.stopped[0]!, ROWS.started[1]!])).toBe(false);
});
