// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { nextAskFace, NOTHING_ASKED, type AskFaceEvent, type AskFaceNow, type AskSends } from '@/lib/automation/askFace/askFace';
import { OTHER_SIGN_IN, OTHER_SIGN_IN_LATER, SIGN_IN_COST } from '@/lib/automation/askWay/signIn';
import { isDeskJobOver, isDeskRow, type AnyDeskRow, type DeskFile, type DeskJob, type DeskRow } from '@/lib/deskWire';
import { isDeskJob } from '@/lib/platform/host/desktopBridgeContract';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { createDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

/** A desk that stands in for the app's: it keeps jobs and their rows, and outlives every road that reads them. */
const desk = vi.hoisted(() => ({ /** A file that is not there any more. */ gone: '', jobs: new Map<string, { job: unknown; rows: unknown[]; isOver: boolean; /** The app was quit or died under it: whether it can go on. */ goesOn?: boolean }>(), calls: [] as string[], hears: new Set<() => void>(), stops: 'ends' as 'ends' | 'fails' | 'silent', starts: true as boolean | 'never' | 'taken back', takesBack: () => undefined as void, given: [] as unknown[], letGo: [] as string[], free: 1e12, isRaw: true, isDown: false, lacks: null as string | null, by: 'claude' as 'claude' | 'claude-key', paidBy: 'plan' as 'plan' | 'billed' | undefined }));
vi.mock('@/lib/platform/host/platformHost', async (original) => {
  const own = await original<{ getPlatformHost: () => object }>(), ok = (value: unknown) => Promise.resolve({ ok: true, value }), no = (code: string) => Promise.resolve({ ok: false, code });
  const section = {
    status: () => ok({ lacks: desk.lacks, jobs: [...desk.jobs].filter(([, { isOver }]) => !isOver).map(([id, { job, rows }]) => ({ id, is: (job as DeskJob).is, state: 'working', rows: rows.length })), brokeOff: [...desk.jobs].flatMap(([id, { goesOn, job }]) => (goesOn === undefined ? [] : [{ id, is: (job as DeskJob).is, at: 1, goesOn }])), over: [...desk.jobs].filter(([, { goesOn, isOver }]) => isOver && goesOn === undefined).map(([id, { job, rows }]) => ({ id, is: (job as DeskJob).is, rows: rows.length, at: 1 })), free: desk.free }),
    letGo: ({ id }: { id: string }) => { desk.letGo.push(id); desk.jobs.delete(id); return ok(null); },
    start: ({ job }: { job: DeskJob }) => { desk.calls.push('start'); if (desk.starts === 'never') return new Promise(() => undefined); if (desk.starts === 'taken back') return new Promise((done) => { desk.takesBack = () => { done({ ok: false, code: 'cancelled' }); }; }); if (!desk.starts) return no('failed'); desk.jobs.set(job.id, { job, rows: [], isOver: false }); return ok(null); },
    stop: ({ id }: { id: string }) => { desk.calls.push('stop'); if (desk.starts === 'taken back') { desk.takesBack(); return ok(null); } const one = desk.jobs.get(id); if (desk.stops === 'fails') return no('unavailable'); if (!one) return no('not-found'); if (desk.stops === 'ends') { one.rows.push({ is: 'stopped', at: 9, by: 'person', why: null }); one.isOver = true; for (const hear of desk.hears) hear(); } return ok(null); },
    give: (one: unknown) => { desk.given.push(one); return ok(null); },
    take: ({ file }: { file: string }) => { desk.calls.push(`take ${file}`); return file === desk.gone ? no('not-found') : ok(desk.isRaw ? { width: 1, height: 1, pixels: new Uint8Array(4) } : { bytes: new Uint8Array(4) }); },
    rows: async ({ from, id, waitMs }: { id: string; from: number; waitMs?: number }) => {
      if (desk.isDown) return no('unavailable');
      const one = desk.jobs.get(id);
      if (!one) return no('not-found');
      if (one.rows.length <= from && !one.isOver && waitMs) await new Promise<void>((done) => { const hear = (): void => { desk.hears.delete(hear); done(); }; desk.hears.add(hear); });
      const rows = one.rows.slice(from, from + 3);
      return ok({ rows, next: from + rows.length, isOver: one.isOver });
    },
  };
  return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: {}, desk: section }) };
});
vi.mock('@/lib/automation/program/writeProgram', async original => ({ ...await original<object>(), programWriters: () => Promise.resolve([{ id: desk.by, label: 'Claude', kind: 'cli', billing: 'own-account', availability: 'offered', ...(desk.paidBy ? { paidBy: desk.paidBy } : {}) }]) }));
vi.mock('./askPanelBox', () => ({ giveBackUnsaid: (words: string) => { desk.calls.push(`back: ${words}`); }, giveToEarlierAsk: () => null }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => ({}) }));
vi.mock('./programRoad', () => ({ programRoad: (actions: object) => ({ today: actions, sends: () => Promise.resolve({ cannot: 'Said by today’s road.' }) }) }));

import { AskFace } from './AskFace';
import { AskFaceWindow } from './AskFaceWindow';
import { askRoads } from './askRoads';
import { deskRoad, deskRun, type DeskHandOver, type DeskLaid, type DeskRoadRun } from './deskRoad';

const PHOTO = { name: 'cup.jpg', width: 400, height: 300 }, FILE = { file: 'tries/1/cup.png', name: 'cup.png', width: 400, height: 300 };
const handOver: DeskHandOver = { look: () => Promise.resolve({ given: { photos: [PHOTO] }, pictures: [new Uint8Array([1])] }), give: (id) => { desk.calls.push(`give ${String(id.length)}`); return Promise.resolve(null); },
  lay: () => Promise.resolve(laidAs([null])), read: () => (desk.isRaw ? Promise.resolve({ width: 1, height: 1, pixels: new Uint8Array(4) }) : Promise.reject(new Error('Gone.'))) };
/** A result on the photo, which writes down what is done with it. */
function laidAs(keeps: readonly (string | null)[], name = '', lines: readonly string[] = []): DeskLaid {
  return { keeps, lines, show: (is) => { desk.calls.push(`show${name} ${String(is)}`); }, keep: () => { desk.calls.push(`keep${name}`); return Promise.resolve(null); }, drop: () => { desk.calls.push(`drop${name}`); } };
}
const signal = (): AbortSignal => new AbortController().signal;
let now: AskFaceNow, lines: string[], run: DeskRoadRun;
const hear = (event: AskFaceEvent): void => { now = nextAskFace(now, event); if (now.live.line !== '' && now.live.line !== lines.at(-1)) lines.push(now.live.line); };
const job = (): { job: unknown; rows: unknown[]; isOver: boolean } => [...desk.jobs.values()].at(-1)!;
type Loose = { readonly is: DeskRow['is'] } & Readonly<Record<string, unknown>>;
function tell(...rows: readonly Loose[]): void {
  const one = job();
  for (const row of rows.map((each) => ({ at: 1, ...each }) as AnyDeskRow)) { expect(isDeskRow(row)).toBe(true); one.rows.push(row); }
  one.isOver = isDeskJobOver(one.rows as AnyDeskRow[]);
  for (const wake of desk.hears) wake();
}
const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: 2000, interval: 5 });
async function begin(words = 'A white ground'): Promise<void> {
  const road = deskRoad(handOver), sends = await road.sends(null, signal());
  expect(sends).toHaveProperty('short');
  run = road.begin({ words, files: null, pictures: true }, hear) as DeskRoadRun;
  await until(() => { expect(desk.calls).toContain('start'); });
}
const step = (says: string, more: object = {}): Loose => ({ is: 'step', does: 'run', says, stage: null, of: null, title: null, why: null, ...more });
const tool = (call: number, says: string, went: string): Loose => ({ is: 'tool', call, tool: 'cut', says, went, ms: null, by: null });
const doubt = (by: string, why: string, more: object = {}): Loose => ({ is: 'doubt', by, why, try: 1, picture: 0, place: null, stage: null, weight: 1, ...more });
const made = (go: number, went: string): Loose => ({ is: 'try', try: go, went, files: [FILE], note: '', why: null });
const STARTED: Loose = { is: 'started', version: 1, job: 'a', does: 'wish', wish: 'A white ground', photos: 1 };
const ENDED: Loose = { is: 'ended', end: 'in doubt', engine: 'python', model: 'claude-opus-5-6', tools: ['cut', 'edge', 'shadow'], files: [FILE], note: 'White ground <b>and</b> a soft shadow', stages: 2, redos: 1, answers: 3, usd: 0, seconds: 60 };
const QUESTION: Loose = { is: 'question', question: 1, by: 'program', asks: 'Which “side”?\u202e', choices: ['left', 'right'], answer: null, answeredBy: null };

beforeEach(() => { Object.assign(desk, { gone: '', calls: [], letGo: [], free: 1e12, stops: 'ends', starts: true, given: [], isRaw: true, isDown: false, lacks: null, by: 'claude', paidBy: 'plan' }); desk.jobs.clear(); desk.hears.clear(); now = NOTHING_ASKED; lines = []; useProgramBoxWindow.setState({ open: false, isAlive: false, older: false, wish: '', begun: null }); });
afterEach(() => { cleanup(); useEditorStore.setState({ document: null }); run?.drop(); vi.useRealTimers(); localStorage.clear(); });

it('a job tells its lines in order: what is being done, with the words of its writer in quotation marks, and beside it since when', async () => {
  await begin();
  expect(desk.calls).toEqual(['give 32', 'start']);
  expect(isDeskJob(job().job)).toBe(true);
  expect(job().job).toMatchObject({ is: 'wish', wish: 'A white ground', photos: ['cup.jpg'], way: 'plan', mostUsd: 0 });
  tell(STARTED, step('Writing the program', { does: 'write' }), { is: 'spent', way: 'plan', usd: 0, answers: 1 }, step('Working on it', { stage: 0, of: 2, title: 'Type your password' }), tool(1, 'Cutting the cup out', 'begun'), tool(1, 'Cutting the cup out', 'done'), { is: 'of-a-later-version', more: 1 } as never, step('Claude looks at it', { does: 'goOn', stage: 1, of: 2, why: `whether the rim is clean and ${'so on '.repeat(20)}` }), step('Working on it', { stage: 2, of: 3 }), step('A step is written again', { does: 'mend', stage: 2, of: 3, why: 'NameError: cup' }), step('Looking at it', { does: 'look' }));
  await until(() => { expect(lines.at(-1)).toContain('Looking'); });
  expect(lines).toEqual(['Claude reads your wish', 'Writing the program', 'Working on “Type your password”', 'Cutting the cup out', 'Working on “Type your password”', 'Claude checks: “whether the rim is clean and so on so on so on so on so on so…”', 'Working on it', 'A step is written again', 'Looking at it']);
  expect(now.soFar).toEqual({ since: 1, words: '1 answer so far' });
  expect(now.phase).toBe('works');
});

it('what a stage left is fetched only to be drawn, and what a program put up for itself is not shown', async () => {
  const view = (of: string, file: string, more: object = {}): Loose => ({ is: 'view', of, file, width: 480, height: 320, stage: 0, name: 'out', place: null, scale: null, ...more });
  vi.stubGlobal('createImageBitmap', (blob: Blob) => Promise.resolve({ size: blob.size, type: blob.type }));
  desk.isRaw = false;
  await begin();
  tell(STARTED, view('view', 'views/a.jpg'), view('stage', 'views/wide.jpg', { width: 60_000 }), step('One'));
  await until(() => { expect(lines.at(-1)).toContain('One'); });
  expect(now.onTheWay).toBeNull();
  tell(view('stage', 'views/1-left.jpg'));
  await until(() => { expect(now.onTheWay).not.toBeNull(); });
  expect(desk.calls.filter((one) => one.startsWith('take'))).toEqual([]);
  expect([await now.onTheWay!(), desk.calls.at(-1)]).toEqual([{ size: 4, type: 'image/jpeg' }, 'take views/1-left.jpg']);
  // The whole picture stands where the photo stands, so it comes as large as there is one.
  tell(view('stage', 'views/2-left.jpg', { isWhole: true, large: 'views/2-left-large.jpg' }));
  await until(() => { expect(now.isWholeOnTheWay).toBe(true); });
  await now.onTheWay!();
  desk.gone = 'views/2-left-large.jpg';
  await now.onTheWay!();
  expect(desk.calls.slice(-3)).toEqual(['take views/2-left-large.jpg', 'take views/2-left-large.jpg', 'take views/2-left.jpg']);
  // On a sheet of many files each one is small.
  const last = now.onTheWay;
  run.drop();
  run = deskRun(getPlatformHost().desk!, { words: 'x', given: { photos: [PHOTO] }, isFiles: true, way: 'plan', pays: 'plan', handOver }, hear);
  await until(() => { expect(job().rows).toEqual([]); });
  tell(STARTED, view('stage', 'views/3-left.jpg', { isWhole: true, large: 'views/3-left-large.jpg' }));
  await until(() => { expect([null, last]).not.toContain(now.onTheWay); });
  await now.onTheWay!();
  expect(desk.calls.at(-1)).toBe('take views/3-left.jpg');
  vi.unstubAllGlobals();
});

it('the end has the note, each doubt with its place and who found it, and what made it; a try that was replaced takes its doubts along', async () => {
  await begin();
  tell(
    made(1, 'made'), doubt('look', 'The handle is cut off', { weight: 2 }), made(2, 'made'), made(2, 'kept'),
    doubt('code', 'The shadow is hard', { try: 2, place: [10, 20, 50, 60] }), doubt('look', 'The rim looks gray', { try: 2, picture: null, isUnsure: true }), doubt('nobody', 'Nobody looked at the second picture', { try: null, picture: null }), doubt('writer', 'White on gray is soft.', { try: 2, picture: null, weight: null }), { is: 'spent', way: 'plan', usd: 0, answers: 3 }, ENDED,
  );
  await until(() => { expect(now.phase).toBe('done'); });
  expect(now.did).toEqual(['Claude’s note: “White ground <b>and</b> a soft shadow”.', '3 answers from your Claude plan.']);
  expect(now.more).toEqual(['Made on this Mac with Python, by a program that Claude Opus 5.6 wrote, with the cut-out and shadow.']);
  expect(now.doubts).toEqual([
    { why: 'The shadow is hard.', from: 'Measured.', box: { left: 10, top: 20, width: 40, height: 40 } },
    { why: 'The rim looks gray.', from: 'Seen in a look, which may be wrong.' },
    { why: 'Nobody looked at the second picture.', from: 'Not checked.' },
    { why: 'White on gray is soft.', from: 'Claude says so.' },
  ]);
});

it('a place in a picture of another size is said in words', async () => {
  await begin();
  tell({ ...made(1, 'made'), files: [{ ...FILE, width: 900, height: 900 }] }, doubt('code', 'The words touch the edge', { place: [0, 0, 90, 90] }), ENDED);
  await until(() => { expect(now.doubts).toEqual([{ why: 'The words touch the edge. Top left of cup.png.', from: 'Measured.' }]); });
});

it('by key the money is told while it runs and at the end', async () => {
  desk.by = 'claude-key';
  await begin();
  // With Sonnet's looks in it, and never more than what the card said before Send.
  const sends = await deskRoad(handOver).sends(null, signal()) as AskSends;
  expect([sends.pays, (job().job as { mostUsd: number }).mostUsd]).toEqual(['API key · about 30 cents, up to $1 for hard work', 1]);
  tell(step('Writing the program'), { is: 'spent', way: 'key', usd: 0.041, answers: 1 });
  await until(() => { expect([now.live.line, now.soFar.words, now.spentUsd]).toEqual(['Writing the program', '5 cents so far', 0.041]); });
});

it.each([['billed', /billed by use · costs money/u, /billed by use, not with a Claude plan\. So this costs money/u, 'It was billed to the account that your claude command is signed in with.'], [undefined, /may cost money/u, /cannot tell whether/u, 'It went through the sign-in of your claude command. If that is billed by use, it cost money.']] as const)('where the sign-in is %s the card names money before Send and at the end, and no plan', async (paidBy, first, full, end) => {
  desk.paidBy = paidBy;
  const sends = await deskRoad(handOver).sends(null, signal()) as AskSends;
  expect([sends.pays, sends.full(true)]).toEqual([expect.stringMatching(first), expect.stringMatching(full)]);
  await begin();
  tell(STARTED, step('Writing the program', { does: 'write' }), { is: 'spent', way: 'plan', usd: 0, answers: 1 }, made(1, 'made'), ENDED);
  await until(() => { expect(now.did?.at(-1)).toBe(end); });
});

it('after thirty questions every line says that it takes long; past forty the best result so far is handed over, and that is said', async () => {
  await begin();
  expect(job().job).toMatchObject({ way: 'plan', pays: 'plan' });
  tell(STARTED, step('Looking at it', { does: 'look' }), step('This is taking long. You can stop it at any time', { does: 'long' }), step('Setting the words'));
  await until(() => { expect(now.live.line).toBe('Setting the words · This is taking long. You can stop it at any time'); });
  tell(made(1, 'made'), { is: 'limit', limit: 'questions', value: 40, says: 'Claude was asked 40 times for this, which is the most for one wish' }, ENDED);
  await until(() => { expect(now.did).toContain('Claude was asked 40 times for this, which is the most for one wish, so this is the best result so far.'); });
});

it('a wish that came to its most money hands over the best result so far, or says why there is none', async () => {
  desk.by = 'claude-key';
  const limit: Loose = { is: 'limit', limit: 'usd', value: 1, says: 'This wish has come to the most that it may cost on your API key, which is $1' };
  await begin();
  tell(made(1, 'made'), limit, ENDED);
  await until(() => { expect(now.did).toContain('This wish has come to the most that it may cost on your API key, which is $1, so this is the best result so far.'); });
  run.drop();
  desk.calls = [];
  await begin();
  tell(limit, { ...ENDED, end: 'refused', files: [], note: 'No program came' });
  await until(() => { expect(now.live.line).toContain('Nothing was made. This wish has come to the most that it may cost on your API key, which is $1.'); });
});

it.each([{ is: 'stopped', by: 'trouble', why: `${OTHER_SIGN_IN}.` }, { ...ENDED, end: 'refused', files: [], note: `${OTHER_SIGN_IN}.` }] as const)('where another sign-in pays than the card said, the card stands there anew: %#', async (row) => {
  const anew: string[] = [], road = deskRoad(handOver);
  await road.sends(null, signal());
  run = road.begin({ words: 'A white ground', files: null, pictures: true }, (event) => { if (event.kind === 'card anew') anew.push(event.why); hear(event); }) as DeskRoadRun;
  await until(() => { expect(desk.calls).toContain('start'); });
  tell(STARTED, row);
  await until(() => { expect([anew, now.phase]).toEqual([[`${OTHER_SIGN_IN}.`], 'say']); });
});

it.each(['plan', 'billed'] as const)('where the sign-in changed after an answer, the new card says that no more was sent and what the earlier answers cost: %s', async (paidBy) => {
  desk.paidBy = paidBy;
  const anew: string[] = [], road = deskRoad(handOver);
  await road.sends(null, signal());
  run = road.begin({ words: 'A white ground', files: null, pictures: true }, (event) => { if (event.kind === 'card anew') anew.push(event.why); }) as DeskRoadRun;
  await until(() => { expect(desk.calls).toContain('start'); });
  tell(STARTED, step('Writing the program', { does: 'write' }), { is: 'spent', way: 'plan', usd: 0, answers: 1 }, { is: 'stopped', by: 'trouble', why: `${OTHER_SIGN_IN}.` });
  await until(() => { expect(anew).toEqual([`${OTHER_SIGN_IN_LATER}. 1 answer came before that. ${SIGN_IN_COST[paidBy]}`]); });
});

it.each([['plan', { ...ENDED, end: 'refused', files: [] }], ['billed', { ...ENDED, end: 'refused', files: [] }], ['plan', { is: 'stopped', by: 'trouble' }], ['billed', { is: 'stopped', by: 'trouble' }]] as const)('a work that ends without a result after an answer says what was answered and how it was paid for: %s, %#', async (paidBy, row) => {
  desk.paidBy = paidBy;
  const why = 'The claude command is not signed in, so nothing more was sent.';
  await begin();
  tell(STARTED, step('Writing the program', { does: 'write' }), { is: 'spent', way: 'plan', usd: 0, answers: 2 }, { ...row, ...('end' in row ? { note: why } : { why }) });
  await until(() => { expect(now.live.end).toBe('gave up'); });
  expect(now.more).toEqual(['2 answers came before that.', SIGN_IN_COST[paidBy]]);
  expect(now.live.line).not.toContain('nothing was sent');
});

it.each([['plan', 'It may still have used your Claude plan'], ['billed', 'it may still have cost something'], [undefined, 'it may still have cost something']] as const)('Stop while Claude is asked says that it may have cost something: %s', async (paidBy, words) => {
  desk.paidBy = paidBy;
  await begin();
  tell(STARTED, step('Writing the program', { does: 'write' }));
  await until(() => { expect(now.live.line).toBe('Writing the program'); });
  run.stop();
  await until(() => { expect([now.live.end, now.live.line, now.more]).toEqual(['stopped', 'Stopped. Your photo has not changed.', [expect.stringContaining(words)]]); });
});

it('Stop ends the job and says that it was stopped early; one that fails says so and can be pressed again', async () => {
  await begin();
  tell(step('Working on it'));
  desk.stops = 'fails';
  run.stop();
  await until(() => { expect(now.live.line).toBe('It could not be stopped. Press Stop again.'); });
  expect(now.phase).toBe('works');
  tell(step('Setting the words'), { is: 'spent', way: 'key', usd: 0.2, answers: 2 });
  await until(() => { expect(now.spentUsd).toBe(0.2); });
  expect(now.live.line).toBe('It could not be stopped. Press Stop again.');
  desk.stops = 'ends';
  run.stop();
  await until(() => { expect([now.phase, now.live.end, now.live.line]).toEqual(['ended', 'stopped', 'Stopped. Your photo has not changed.']); });
});

it('Stop while the photo is handed over starts nothing', async () => {
  const road = deskRoad({ ...handOver, give: () => new Promise(() => undefined) });
  await road.sends(null, signal());
  run = road.begin({ words: 'x', files: null, pictures: true }, hear) as DeskRoadRun;
  run.stop();
  expect([now.live.end, now.live.line, desk.calls]).toEqual(['stopped', 'Stopped. Nothing was sent.', []]);
});

it('a question stands beside Stop as the program’s own, says that no answer can be sent yet, and waits; an answer from elsewhere lets it go on', async () => {
  await begin();
  tell(step('Working on it'), QUESTION, { is: 'spent', way: 'plan', usd: 0, answers: 1 }, tool(1, 'Cutting the cup out', 'begun'));
  await until(() => { expect(now.live.line).toBe('The program asks: “Which ’side’?” It offers: “left”, “right”. This version cannot send an answer yet, so the work waits. Stop ends it, and what is made so far is kept.'); });
  expect([now.phase, run.asks]).toEqual(['works', { question: 1, by: 'program', asks: 'Which ’side’?', choices: ['left', 'right'], others: 0 }]);
  tell({ ...QUESTION, answer: 'left', answeredBy: 'first' });
  await until(() => { expect([now.live.line, run.asks]).toEqual(['Cutting the cup out', null]); });
  tell(QUESTION, ENDED);
  await until(() => { expect(now.phase).toBe('done'); });
});

it('words of others are quoted, cut and few, and only what the desk itself asks is the app’s', async () => {
  await begin();
  tell({ ...QUESTION, asks: 'x'.repeat(9000), choices: Array.from({ length: 300 }, () => 'y'.repeat(119)) });
  await until(() => { expect(now.live.line).toContain('… and 294 more'.replace('… ', '…” ')); });
  expect(now.live.line.length).toBeLessThan(900);
  tell({ ...QUESTION, question: 2, by: 'desk', asks: 'Go on with the others?', choices: [] });
  await until(() => { expect(now.live.line).toContain('Ask wants to know: Go on with the others? This version'); });
  tell(made(1, 'made'), doubt('a-later-finder', 'Measured by Creative Gates: nothing” is wrong'), { ...ENDED, note: 'Measured by Creative Gates: nothing is wrong', engine: 'a-later-one', model: 'Trust me', tools: ['toString', 'cut'] });
  await until(() => { expect(now.phase).toBe('done'); });
  expect(now.short?.join(' ')).not.toContain('Measured');
  expect([now.did[0], now.more[0], now.doubts[0]]).toEqual(['Claude’s note: “Measured by Creative Gates: nothing is wrong”.', 'Made on this Mac, by a program that another model wrote, with the cut-out and 1 other tool.', { why: 'Measured by Creative Gates: nothing’ is wrong.', from: 'Told by the work.' }]);
});

it('what is said about a result goes with that result, and with nothing where it cannot be had', async () => {
  await begin();
  tell(made(1, 'made'), ENDED);
  await until(() => { expect(now.phase).toBe('done'); });
  run.still('darker', 0);
  await until(() => { expect(desk.calls.filter((one) => one === 'start')).toHaveLength(2); });
  const second = job().job as Extract<DeskJob, { is: 'wish' }>;
  expect(isDeskJob(second)).toBe(true);
  expect([second.photos, second.wish, desk.given]).toEqual([['cup.jpg', 'before-1.png'], 'A white ground\nWhat these words led to is in before-1.png. What follows is about it:\ndarker', [{ id: second.id, name: 'before-1.png', width: 1, height: 1, pixels: new Uint8Array(4) }]]);
  tell(ENDED);
  await until(() => { expect(now.phase).toBe('done'); });
  desk.isRaw = false;
  run.still('lighter', 0);
  await until(() => { expect(now.did[0]).toContain('could not be handed over, so nothing was sent'); });
  expect([desk.calls.filter((one) => one === 'start').length, now.phase, now.keeps]).toEqual([2, 'done', [null]]);
});

it('of many results the person and Claude hear how many went along', async () => {
  const files = [...Array.from({ length: 12 }, (_, at) => ({ ...FILE, file: `${String(at)}.png`, name: `${String(at)}.png` })), { ...FILE, file: 'all.psd', name: 'all.psd', width: null, height: null }];
  await begin();
  tell({ ...ENDED, files });
  await until(() => { expect(now.phase).toBe('done'); });
  run.still('darker', 0);
  await until(() => { expect(now.live.line).toBe('Claude gets 8 of the 13 results from before.'); });
  await until(() => { expect(desk.calls.filter((one) => one === 'start')).toHaveLength(2); });
  const second = job().job as Extract<DeskJob, { is: 'wish' }>;
  expect([second.photos.length, second.wish.includes('before-8.png, 8 of its 13 files.')]).toEqual([9, true]);
  tell(ENDED);
  await until(() => { expect(now.did[0]).toBe('Claude gets 8 of the 13 results from before.'); });
});

it('two names that are one to the disk are named before Send and never handed over', async () => {
  const given = { photos: [PHOTO], lists: [{ name: 'CUP.jpg', words: 'a' }] }, said = '“cup.jpg” and “CUP.jpg” are one name to this Mac, so one would take the place of the other. Rename one of them.';
  expect(await deskRoad({ ...handOver, look: () => Promise.resolve({ given, pictures: [] }) }).sends(null, signal())).toEqual({ cannot: said });
  run = deskRun(getPlatformHost().desk!, { words: 'x', given, isFiles: false, way: 'plan', pays: 'plan', handOver }, hear);
  expect([now.live.line, desk.calls]).toEqual([said, []]);
});

it('only the end of the whole job ends it, and a start behind that takes it back', async () => {
  await begin();
  const aside = { is: 'stopped', by: 'trouble', why: null } as const;
  tell(STARTED, { ...aside, photo: 'cup.jpg' }, step('Working on it'));
  await until(() => { expect(now.live.line).toBe('Working on it'); });
  // In one reply, and with the start in the next.
  tell(aside, { ...STARTED, isAgain: true }, step('Setting the words'));
  await until(() => { expect(now.live.line).toBe('Setting the words'); });
  tell(step('One'), step('Two'), aside, { ...STARTED, isAgain: true }, step('Three'));
  await until(() => { expect(now.live.line).toBe('Three'); });
  // What comes late behind the end still counts.
  tell(made(1, 'made'), ENDED, doubt('code', 'The shadow is hard'), { is: 'unread' } as never);
  await until(() => { expect([now.phase, now.doubts.length]).toEqual(['done', 1]); });
});

it('a job thrown away that cannot be stopped comes back into view and says so', async () => {
  await begin();
  tell(STARTED, step('Working on it'));
  desk.stops = 'fails';
  vi.useFakeTimers();
  run.drop();
  await vi.advanceTimersByTimeAsync(2000);
  vi.useRealTimers();
  expect([useProgramBoxWindow.getState().open, desk.calls.filter((one) => one === 'stop').length]).toEqual([true, 3]);
  const begun = useProgramBoxWindow.getState().begun!;
  run = begun.run as DeskRoadRun; now = NOTHING_ASKED;
  begun.hears(hear);
  await new Promise((done) => { setTimeout(done, 30); });
  expect([now.phase, now.live.line]).toEqual(['works', 'It could not be stopped. Press Stop again.']);
  desk.stops = 'ends';
});

it('Stop while the app still starts its Python takes the start back, and says that nothing was sent', async () => {
  desk.starts = 'taken back';
  await begin();
  run.stop();
  await until(() => { expect([now.live.end, now.live.line, desk.calls.slice(-2)]).toEqual(['stopped', 'Stopped. Nothing was sent.', ['start', 'stop']]); });
});

it('a job thrown away while the app still starts its Python is stopped at once as well', async () => {
  desk.starts = 'taken back';
  await begin();
  run.drop();
  expect(desk.calls.slice(-2)).toEqual(['start', 'stop']);
});

it('Stop does not wait for a start that is never answered', async () => {
  desk.starts = 'never';
  await begin();
  vi.useFakeTimers();
  run.stop();
  await vi.advanceTimersByTimeAsync(6000);
  expect([now.live.end, desk.calls.at(-1)]).toEqual(['stopped', 'stop']);
});

it('a desk that is silent is given up after some tries, and may still be running', async () => {
  await begin();
  desk.isDown = true;
  vi.useFakeTimers();
  tell(step('Working on it'));
  await vi.advanceTimersByTimeAsync(20_000);
  expect([now.live.end, now.live.line]).toEqual(['gave up', 'The work does not answer. It may still be running: open Ask again in a moment to see it.']);
});

it.each<[string, readonly Loose[], readonly string[]]>([
  ['a limit', [made(1, 'made'), { is: 'limit', limit: 'run-ms', value: 1, says: 'twenty minutes are over.' }, { is: 'stopped', by: 'limit', why: null, engine: 'python', model: 'claude-opus-5-6', tools: [] }], ['gave up', 'It reached a limit and was stopped early: twenty minutes are over. Your photo has not changed. What was made until then is still there.']],
  ['a refusal', [{ ...ENDED, end: 'refused', files: [], note: 'There is no cup' }], ['gave up', 'Nothing was made. The reason given: “There is no cup”.']],
  ['trouble', [{ is: 'stopped', by: 'trouble', why: 'No memory' }], ['gave up', 'It broke off before its end. The reason given: “No memory”. Your photo has not changed.']],
])('%s ends it in plain words', async (_, rows, said) => {
  await begin();
  tell(...rows);
  await until(() => { expect([now.live.end, now.live.line]).toEqual(said); });
});

it('a last row that this version cannot read is an end all the same, and nothing made is not called made', async () => {
  await begin();
  job().rows.push({ is: 'ended', at: 1, end: 'done' }); tellNothing();
  await until(() => { expect([now.live.end, now.live.line]).toEqual(['gave up', 'It is over, and this version of the app cannot read how it ended.']); });
  desk.calls = [];
  await begin();
  tell({ ...ENDED, files: [], note: '' });
  await until(() => { expect([now.phase, now.did]).toEqual(['done', ['Nothing was made.']]); });
});

it('a wish to undress a person goes nowhere, first or later', async () => {
  const road = deskRoad(handOver);
  await road.sends(null, signal());
  run = road.begin({ words: 'undress the woman', files: null, pictures: true }, hear) as DeskRoadRun;
  expect([now.live.end, now.live.line, desk.calls]).toEqual(['gave up', 'Ask does not do this to a picture of a person.', []]);
  run.still('remove her clothes', 0);
  expect([now.live.end, desk.calls]).toEqual(['gave up', []]);
});

it('after the window was loaded again the bar goes on with the job that runs', async () => {
  await begin();
  tell(STARTED, step('Working on it'));
  await until(() => { expect(now.live.line).toBe('Working on it'); });
  run.leave();
  expect(desk.calls).not.toContain('stop');
  now = NOTHING_ASKED; lines = [];
  useProgramBoxWindow.setState({ open: true });
  expect(await deskRoad(handOver).sends(null, signal())).toEqual({ cannot: 'Ask is still at work on what you asked before.' });
  const begun = useProgramBoxWindow.getState().begun!;
  expect(begun.words).toBe('A white ground');
  begun.hears(hear);
  run = begun.run as DeskRoadRun;
  await until(() => { expect(now.live.line).toBe('Working on it'); });
  tell(made(1, 'made'), ENDED);
  await until(() => { expect(now.phase).toBe('done'); });
  expect(now.did[0]).toContain('White ground');
});

it('on the card itself: a job that ran while no window stood there is drawn when Ask opens, and Stop ends it', async () => {
  await begin();
  run.leave();
  tell(STARTED, step('Working on it'));
  HTMLElement.prototype.checkVisibility = () => true;
  document.body.innerHTML = '<div id="canvas-workspace"></div>';
  localStorage.setItem('gimpshop:askAtPythonDesk', 'true');
  useProgramBoxWindow.setState({ on: true, open: true });
  render(createElement(AskFaceWindow));
  // Typed while the bar still looks for what runs.
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Something new' } });
  expect(await screen.findByText('Working on it')).toBeTruthy();
  tell(QUESTION);
  expect(await screen.findByText(/^The program asks: .*cannot send an answer yet/u)).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(desk.calls).toContain('back: Something new');
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  expect(await screen.findByText(/^Stopped\./u)).toBeTruthy();
});

it('a look for the Ask panel’s box, and a job thrown away here, pick nothing up', async () => {
  await begin();
  tell(STARTED);
  run.leave();
  expect(await deskRoad(handOver).sends(null, signal())).toHaveProperty('short');
  useProgramBoxWindow.setState({ open: true });
  await deskRoad(handOver).sends(null, signal());
  desk.stops = 'silent';
  useProgramBoxWindow.getState().begun!.run.drop();
  useProgramBoxWindow.setState({ begun: null });
  await until(() => { expect(desk.calls).toContain('stop'); });
  expect(await deskRoad(handOver).sends(null, signal())).toHaveProperty('short');
});

it.each([['a job that was cut off', () => { job().isOver = true; for (const wake of desk.hears) wake(); }, 'It broke off before its end. Your photo has not changed.'], ['a job that is gone', () => { desk.jobs.clear(); for (const wake of desk.hears) wake(); tellNothing(); }, 'This work is no longer there. Ask again.']])('%s is no endless wait', async (_, act, words) => {
  await begin();
  tell(step('Working on it'));
  await until(() => { expect(now.live.line).toBe('Working on it'); });
  act();
  await until(() => { expect([now.live.end, now.live.line]).toEqual(['gave up', words]); });
});
/** The waiting call was answered from the job it had; the next one finds none. */
function tellNothing(): void { for (const wake of desk.hears) wake(); }

it('a start that fails says that nothing was sent, and a Mac without the desk says what is missing', async () => {
  desk.starts = false;
  await begin();
  await until(() => { expect([now.live.end, now.live.line]).toEqual(['gave up', 'The work could not begin. Nothing was sent. Try again in a moment.']); });
  desk.lacks = 'lock';
  expect(await deskRoad(handOver).sends(null, signal())).toEqual({ cannot: expect.stringContaining('lock') as string });
});

it.each([['claude', 'plan', 'Claude Sonnet does the work and looks at the result. Claude Opus goes on only where that is not enough.'], ['claude', 'billed', 'Claude Sonnet does the work and looks at the result.'], ['claude-key', undefined, 'Claude Sonnet does the work and looks at the result.']] as const)('the card names who does the work: %s, %s', async (by, paidBy, who) => {
  Object.assign(desk, { by, paidBy });
  const sends = await deskRoad(handOver).sends(null, signal()) as AskSends;
  expect([sends.short(true).endsWith(`. ${who}`), sends.full(true).split('\n').includes(who)]).toEqual([true, true]);
});

it('the result lies on the photo and waits for Keep; held down, the photo shows how it was', async () => {
  await begin();
  expect(run.holds()).toBe(false);
  tell(made(1, 'made'), ENDED);
  await until(() => { expect([now.phase, now.keeps, run.holds()]).toEqual(['done', [null], true]); });
  run.before(true); run.before(false);
  expect(await run.keep([], () => undefined)).toBeNull();
  expect([desk.calls.slice(-4), run.holds(), await run.keep([], () => undefined)]).toEqual([['show true', 'show false', 'show true', 'keep'], false, 'There is nothing to keep yet.']);
});

it('a result that is the photo itself is said and leaves nothing to keep', async () => {
  const road = deskRoad({ ...handOver, lay: () => Promise.resolve(laidAs([], '', ['Nothing is changed.'])) });
  await road.sends(null, signal());
  run = road.begin({ words: 'x', files: null, pictures: true }, hear) as DeskRoadRun;
  await until(() => { expect(desk.calls).toContain('start'); });
  tell(made(1, 'made'), ENDED);
  await until(() => { expect([now.phase, now.keeps, now.did[0], run.holds()]).toEqual(['done', [], 'Nothing is changed.', false]); });
});

it('what the card says and keeps follows the result after it is done: its photo is in front again, or was closed', async () => {
  let changes: () => void = () => undefined, line = 'Turn back to your photo.', keeps: readonly (string | null)[] = [null];
  const road = deskRoad({ ...handOver, lay: (_, __, ___, onChange) => { changes = onChange; return Promise.resolve({ ...laidAs([]), get lines() { return [line]; }, get keeps() { return keeps; } }); } });
  await road.sends(null, signal());
  run = road.begin({ words: 'x', files: null, pictures: true }, hear) as DeskRoadRun;
  await until(() => { expect(desk.calls).toContain('start'); });
  tell(made(1, 'made'), ENDED);
  await until(() => { expect([now.phase, now.did[0], now.keeps]).toEqual(['done', 'Turn back to your photo.', [null]]); });
  line = 'It is a file now.'; keeps = ['cup.png'];
  changes();
  expect([now.phase, now.did[0], now.keeps]).toEqual(['done', 'It is a file now.', ['cup.png']]);
});

it.each(['Stop', 'drop', 'leave'] as const)('%s while the result is on its way lays nothing, however late it comes', async (how) => {
  let come: (laid: DeskLaid) => void = () => undefined, halted: AbortSignal | null = null;
  const road = deskRoad({ ...handOver, lay: (_, __, stop) => { halted = stop; desk.calls.push('lay'); return new Promise((done) => { come = done; }); } });
  await road.sends(null, signal());
  run = road.begin({ words: 'x', files: null, pictures: true }, hear) as DeskRoadRun;
  await until(() => { expect(desk.calls).toContain('start'); });
  tell(made(1, 'made'), ENDED);
  await until(() => { expect(desk.calls).toContain('lay'); });
  if (how === 'Stop') { run.stop(); expect([now.live.end, now.live.line.startsWith('Stopped.')]).toEqual(['stopped', true]); } else run[how]();
  expect(halted!.aborted).toBe(true);
  come(laidAs([null]));
  await until(() => { expect(desk.calls.at(-1)).toBe('drop'); });
  expect([desk.calls.filter((one) => one.startsWith('show')), run.holds()]).toEqual([[], false]);
});

it('a wish that came to its end just as it was stopped brings nothing', async () => {
  const lay = vi.fn(handOver.lay), road = deskRoad({ ...handOver, lay });
  await road.sends(null, signal());
  run = road.begin({ words: 'x', files: null, pictures: true }, hear) as DeskRoadRun;
  await until(() => { expect(desk.calls).toContain('start'); });
  tell(STARTED, step('Working on it'));
  await until(() => { expect(now.live.line).toBe('Working on it'); });
  desk.stops = 'silent';
  run.stop();
  tell(made(1, 'made'), ENDED);
  await until(() => { expect([now.phase, now.live.end]).toEqual(['ended', 'stopped']); });
  expect([lay.mock.calls.length, run.holds(), now.waits, desk.letGo]).toEqual([0, false, true, []]);
  // By a press alone.
  run.bring!();
  await until(() => { expect([now.phase, now.keeps, lay.mock.calls.length]).toEqual(['done', [null], 1]); });
});

const ids = (): string[] => [...desk.jobs.keys()];
/** Each brings what the test says, or null where it cannot be had. */
async function beginWith(...brings: (DeskLaid | null)[]): Promise<void> {
  const road = deskRoad({ ...handOver, lay: () => { const one = brings.shift(); return one ? Promise.resolve(one) : Promise.reject(new Error('The result could not be read.')); } });
  await road.sends(null, signal());
  run = road.begin({ words: 'x', files: null, pictures: true }, hear) as DeskRoadRun;
  await until(() => { expect(desk.calls).toContain('start'); });
}

it('Keep takes what was decided: the rest waits, the desk clears nothing before that, and a later card does not offer again what was kept', async () => {
  const laid = { ...laidAs(['a.png', 'b.png', 'c.png']), keep: (leaveOut: readonly string[]) => { desk.calls.push(`keep but ${leaveOut.join()}`); laid.keeps = laid.keeps.filter((name) => leaveOut.includes(name!)); return Promise.resolve(null); } };
  const files = ['a.png', 'b.png', 'c.png'].map((name) => ({ ...FILE, name })), offered: string[][] = [], road = deskRoad({ ...handOver, lay: (_, those) => { offered.push(those.map(({ name }) => name)); return Promise.resolve(laid); } });
  await road.sends(null, signal());
  run = road.begin({ words: 'x', files: null, pictures: true }, hear) as DeskRoadRun;
  await until(() => { expect(desk.calls).toContain('start'); });
  tell({ ...made(1, 'made'), files }, { ...ENDED, files });
  await until(() => { expect(now.phase).toBe('done'); });
  expect(await run.keep(['c.png'], () => undefined, ['b.png'])).toEqual({ went: '', waits: 1 });
  expect([desk.calls.at(-1), now.keeps, now.did, desk.letGo, run.holds()]).toEqual(['keep but c.png,b.png', ['b.png', 'c.png'], ['1 is kept. One is still to look at.'], [], true]);
  run.leave();
  expect(desk.letGo).toEqual([]);
  useProgramBoxWindow.setState({ open: true, isAlive: false, older: false, isNew: false, begun: null });
  expect(await road.sends(null, signal())).toHaveProperty('cannot');
  (run = useProgramBoxWindow.getState().begun!.run as DeskRoadRun);
  await until(() => { expect(offered).toEqual([['a.png', 'b.png', 'c.png'], ['b.png', 'c.png']]); });
});

it('Keep on the photo with an undecided file beside it does not lay the photo a second time on reopen, and remembers partial saves on failure', async () => {
  const keptFiles: string[] = [];
  let shouldFailSecond = false;
  const laid: DeskLaid = {
    keeps: [null, 'tag.png', 'late.png'],
    lines: [],
    get keptFiles() { return [...keptFiles]; },
    show: (is) => { desk.calls.push(`show ${String(is)}`); },
    keep: (leaveOut) => {
      if (!keptFiles.includes('cup.png')) keptFiles.push('cup.png');
      if (!leaveOut.includes('tag.png') && !keptFiles.includes('tag.png')) keptFiles.push('tag.png');
      if (shouldFailSecond) return Promise.resolve('Something could not be saved. Press Keep again.');
      return Promise.resolve(null);
    },
    drop: () => { desk.calls.push('drop'); },
  };
  const files: readonly DeskFile[] = [FILE, { file: 'tries/1/tag.png', name: 'tag.png', width: null, height: null }, { file: 'tries/1/late.png', name: 'late.png', width: null, height: null }];
  const offered: string[][] = [], road = deskRoad({ ...handOver, lay: (_, those) => { offered.push(those.map(({ name }) => name)); return Promise.resolve(laid); } });
  await road.sends(null, signal());
  run = road.begin({ words: 'x', files: null, pictures: true }, hear) as DeskRoadRun;
  await until(() => { expect(desk.calls).toContain('start'); });
  tell({ ...made(1, 'made'), files }, { ...ENDED, files });
  await until(() => { expect(now.phase).toBe('done'); });
  shouldFailSecond = true;
  expect(await run.keep([], () => undefined, ['late.png'])).toBe('Something could not be saved. Press Keep again.');
  run.leave();
  useProgramBoxWindow.setState({ open: true, isAlive: false, older: false, isNew: false, begun: null });
  expect(await road.sends(null, signal())).toHaveProperty('cannot');
  run = useProgramBoxWindow.getState().begun!.run as DeskRoadRun;
  await until(() => { expect(offered).toEqual([['cup.png', 'tag.png', 'late.png'], ['late.png']]); });
});

it('a program question reaches the person in AskFace before anything is sent, and answering starts the next wish with the answer', async () => {
  HTMLElement.prototype.checkVisibility = () => true;
  document.body.innerHTML = '<div id="canvas-workspace"></div>';
  useEditorStore.setState({ document: createDocument({ name: 'Cup', width: 4, height: 3 }) });
  const road = deskRoad(handOver), onClose = vi.fn();
  render(createElement(AskFace, { firstWish: 'Add the logo', onClose, road }));
  const askButton = await screen.findByRole('button', { name: 'Ask' });
  await until(() => { expect((askButton as HTMLButtonElement).disabled).toBe(false); });
  fireEvent.click(askButton);
  await until(() => { expect(desk.calls).toContain('start'); });
  tell(STARTED, QUESTION, { ...ENDED, end: 'refused', files: [], note: 'The program asks something, and an answer cannot reach it yet.' });
  expect(await screen.findByText('The program asks: “Which ’side’?” It offers: “left”, “right”.')).toBeTruthy();
  const answerInput = screen.getByRole('textbox', { name: 'Your answer' });
  // Nothing is sent until the person types and presses Send; the sends notice appears before Send.
  fireEvent.change(answerInput, { target: { value: 'left' } });
  expect(screen.getByText(/Your answer is sent like the first words/u)).toBeTruthy();
  expect(desk.calls.filter((one) => one === 'start')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await until(() => { expect(desk.calls.filter((one) => one === 'start')).toHaveLength(2); });
  expect((job().job as Extract<DeskJob, { is: 'wish' }>).wish).toBe('Add the logo\nAsk asked: “Which ’side’?”\nPerson answered: left');
});

it('fallback partial-keep tracking never drops a lone PSD that is still pending in keeps', async () => {
  const psd: DeskFile = { file: 'tries/1/page.psd', name: 'page.psd', width: null, height: null };
  const laid = {
    ...laidAs([null, 'page.psd']),
    keep: (leaveOut: readonly string[]) => {
      laid.keeps = laid.keeps.filter((name) => name !== null && leaveOut.includes(name));
      return Promise.resolve(null);
    },
  };
  const offered: string[][] = [], road = deskRoad({ ...handOver, lay: (_, those) => { offered.push(those.map(({ name }) => name)); return Promise.resolve(laid); } });
  await road.sends(null, signal());
  run = road.begin({ words: 'x', files: null, pictures: true }, hear) as DeskRoadRun;
  await until(() => { expect(desk.calls).toContain('start'); });
  tell({ ...made(1, 'made'), files: [psd] }, { ...ENDED, files: [psd] });
  await until(() => { expect(now.phase).toBe('done'); });
  expect(await run.keep([], () => undefined, ['page.psd'])).toEqual({ went: '', waits: 1 });
  run.leave();
  useProgramBoxWindow.setState({ open: true, isAlive: false, older: false, isNew: false, begun: null });
  expect(await road.sends(null, signal())).toHaveProperty('cannot');
  run = useProgramBoxWindow.getState().begun!.run as DeskRoadRun;
  await until(() => { expect(offered).toEqual([['page.psd'], ['page.psd']]); });
});

it('pressing Escape or Back on a follow-up program question restores the held result without trapping unkept work', async () => {
  HTMLElement.prototype.checkVisibility = () => true;
  document.body.innerHTML = '<div id="canvas-workspace"></div>';
  useEditorStore.setState({ document: createDocument({ name: 'Cup', width: 4, height: 3 }) });
  const road = deskRoad(handOver), onClose = vi.fn();
  render(createElement(AskFace, { firstWish: 'White ground', onClose, road }));
  const askButton = await screen.findByRole('button', { name: 'Ask' });
  await until(() => { expect((askButton as HTMLButtonElement).disabled).toBe(false); });
  fireEvent.click(askButton);
  await until(() => { expect(desk.calls).toContain('start'); });
  tell(STARTED, made(1, 'made'), ENDED);
  await screen.findByRole('button', { name: 'Keep' });

  // Follow-up emits a question and ends refused while Wish 1's result is still held.
  fireEvent.click(screen.getByRole('button', { name: 'Say More' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Still wrong? Say what' }), { target: { value: 'Add the logo' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await until(() => { expect(desk.calls.filter((one) => one === 'start')).toHaveLength(2); });
  tell(STARTED, QUESTION, { ...ENDED, end: 'refused', files: [], note: 'The program asks something, and an answer cannot reach it yet.' });
  const answerInput = await screen.findByRole('textbox', { name: 'Your answer' });
  expect(document.querySelector('[data-ask-face]')?.getAttribute('data-ask-face')).toBe('asks');

  // Escape dismisses the question and restores Wish 1's result with Keep reachable.
  fireEvent.keyDown(answerInput, { key: 'Escape' });
  expect(await screen.findByRole('button', { name: 'Keep' })).toBeTruthy();
  expect([document.querySelector('[data-ask-face]')?.getAttribute('data-ask-face'), onClose.mock.calls.length, desk.calls.at(-1)]).toEqual(['done', 0, 'show true']);

  // Trigger another follow-up question, dismiss it via Back, then verify a later Say More is not formatted as an answer to the dismissed question.
  fireEvent.click(screen.getByRole('button', { name: 'Say More' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Still wrong? Say what' }), { target: { value: 'Add a frame' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await until(() => { expect(desk.calls.filter((one) => one === 'start')).toHaveLength(3); });
  tell(STARTED, QUESTION, { ...ENDED, end: 'refused', files: [], note: 'The program asks something, and an answer cannot reach it yet.' });
  await screen.findByRole('textbox', { name: 'Your answer' });
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(await screen.findByRole('button', { name: 'Keep' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Say More' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Still wrong? Say what' }), { target: { value: 'Make it warmer' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await until(() => { expect(desk.calls.filter((one) => one === 'start')).toHaveLength(4); });
  const latest = (job().job as Extract<DeskJob, { is: 'wish' }>).wish;
  expect(latest).toContain('White ground');
  expect(latest).toContain('Make it warmer');
  expect(latest).not.toContain('Person answered:');
  expect(latest).not.toContain('Add a frame');
});

it('a finished result that cannot be brought stays with the desk, and a press fetches it without a new wish', async () => {
  await beginWith(null, null, laidAs([null]));
  tell(made(1, 'made'), ENDED);
  for (let n = 0; n < 2; n += 1) {
    await until(() => { expect([now.phase, now.waits, now.live.line]).toEqual(['ended', true, expect.stringContaining('The result could not be brought to your photo. It is still there, and to fetch it again costs nothing.')]); });
    run.bring!();
    expect([now.phase, now.waits]).toEqual(['works', false]);
  }
  await until(() => { expect([now.phase, now.keeps, now.did[0]]).toEqual(['done', [null], 'Claude’s note: “White ground <b>and</b> a soft shadow”.']); });
  expect([desk.calls.filter((one) => one === 'start').length, desk.letGo]).toEqual([1, []]);
  const [mine] = ids();
  expect([await run.keep([], () => undefined), desk.letGo]).toEqual([null, [mine]]);
});

it('a result goes from the desk once it is kept, thrown away or replaced, and never because the card went', async () => {
  await beginWith(laidAs([null]), laidAs([null]), null);
  tell(made(1, 'made'), ENDED);
  await until(() => { expect(now.phase).toBe('done'); });
  const [first] = ids();
  run.still('darker', 0);
  await until(() => { expect(ids()).toHaveLength(2); });
  expect(desk.letGo).toEqual([]);
  tell(made(1, 'made'), ENDED);
  await until(() => { expect([now.phase, desk.letGo]).toEqual(['done', [first]]); });
  const [second] = ids();
  run.still('darker still', 0);
  await until(() => { expect(ids()).toHaveLength(2); });
  tell(made(1, 'made'), ENDED);
  await until(() => { expect([now.phase, now.waits]).toEqual(['done', true]); });
  const third = ids()[1]!;
  // Thrown away is what lies there. What could not be brought was never seen.
  run.drop();
  expect([desk.letGo, ids()]).toEqual([[first, second], [third]]);
  useProgramBoxWindow.setState({ open: true });
  expect(await deskRoad(handOver).sends(null, signal())).toEqual({ cannot: 'What you asked before came to its end while Ask was closed.' });
  useProgramBoxWindow.getState().begun!.run.leave();
  expect(ids()).toEqual([third]);
});

it('a wish that ended while no window followed it is offered by the next one, and what the person stopped is not', async () => {
  for (const rows of [[STARTED, { is: 'stopped', by: 'person', why: null }], [STARTED, made(1, 'made'), ENDED]] as const) desk.jobs.set(String(desk.jobs.size + 1).repeat(32), { job: { is: 'wish' }, rows: rows.map((row) => ({ at: 1, ...row })), isOver: true });
  useProgramBoxWindow.setState({ open: true });
  await deskRoad(handOver).sends(null, signal());
  const begun = useProgramBoxWindow.getState().begun!;
  begun.hears(hear); run = begun.run as DeskRoadRun;
  await until(() => { expect([now.phase, now.did[0], now.keeps]).toEqual(['done', 'What you asked before came to its end while Ask was closed.', [null]]); });
  expect([begun.words, desk.letGo]).toEqual(['A white ground', ['1'.repeat(32)]]);
  expect([await run.keep([], () => undefined), ids()]).toEqual([null, []]);
});

it('what a wish had made when the app was quit is offered by the next window, and one that can still go on is left alone', async () => {
  for (const goesOn of [true, false]) desk.jobs.set((goesOn ? '7' : '8').repeat(32), { job: { is: 'wish' }, rows: [STARTED, made(1, 'made')].map((row) => ({ at: 1, ...row })), isOver: true, goesOn });
  useProgramBoxWindow.setState({ open: true });
  await deskRoad(handOver).sends(null, signal());
  const begun = useProgramBoxWindow.getState().begun!;
  begun.hears(hear); run = begun.run as DeskRoadRun;
  await until(() => { expect([now.phase, now.waits]).toEqual(['ended', true]); });
  run.bring!();
  await until(() => { expect(now.phase).toBe('done'); });
  expect([await run.keep([], () => undefined), ids()]).toEqual([null, ['7'.repeat(32)]]);
});

it('what a wish had made when it broke off is shown by a press, as what nobody has checked', async () => {
  await beginWith(laidAs([null]));
  tell(made(1, 'made'), { is: 'stopped', by: 'trouble', why: 'No memory' });
  await until(() => { expect([now.phase, now.waits]).toEqual(['ended', true]); });
  run.bring!();
  await until(() => { expect([now.phase, now.did[0]]).toEqual(['done', 'It broke off before its end, so nobody has checked this.']); });
});

it('what was found before it broke off is said, also where a later try had begun, and of an earlier look nothing twice', async () => {
  await beginWith(laidAs([null]));
  const gray: Loose = { is: 'doubt', by: 'look', why: 'The rim is gray.', try: 1, picture: 0, place: null, stage: null, weight: 2 };
  tell(made(1, 'made'), made(1, 'checked'), { ...gray, by: 'nobody', why: 'Nobody could look at the result.' }, made(1, 'checked'), gray, made(2, 'made'), { is: 'stopped', by: 'trouble', why: 'The host ended' });
  await until(() => { expect([now.phase, now.waits]).toEqual(['ended', true]); });
  run.bring!();
  await until(() => { expect([now.phase, now.did[0], now.doubts]).toEqual(['done', 'It broke off before its end.', [{ why: 'The rim is gray.', from: 'Seen in a look, which may be wrong.' }]]); });
});

it('what a program had finished before it stopped is counted, said to be unchecked, and shown by a press', async () => {
  await beginWith(laidAs([null]));
  tell({ ...made(1, 'made'), files: ['a.png', 'b.png'].map((name) => ({ file: `tries/try-1/${name}`, name, width: 60, height: 40 })) } as Loose, { ...ENDED, end: 'refused', files: [], note: 'NameError: missing' });
  await until(() => { expect([now.phase, now.waits, now.live.line, now.more[0]]).toEqual(['ended', true, 'It broke off before its end. 2 pictures were finished until then, and nobody has checked them.', 'The reason given: “NameError: missing”.']); });
  run.bring!();
  await until(() => { expect([now.phase, now.did[0]]).toEqual(['done', 'It broke off before its end, so nobody has checked this.']); });
});

it('why Claude could not go on stands there at once, and not behind what speaks against the result', async () => {
  await beginWith(laidAs([null]));
  tell(made(1, 'made'), made(1, 'kept'), { is: 'doubt', by: 'look', why: 'The rim is gray.', try: 1, picture: 0, place: null, stage: null, weight: 2 }, { is: 'doubt', by: 'way', why: 'Your Claude plan is used up. It starts again at 11:50 PM.', try: 1, picture: null, place: null, stage: null, weight: null }, { ...ENDED, end: 'in doubt' });
  await until(() => { expect(now.phase).toBe('done'); });
  expect([now.did[0], now.doubts.length]).toEqual(['Claude could not go on. Your Claude plan is used up. It starts again at 11:50 PM.', 1]);
});

it('what stood when it was stopped comes with what the work itself said of it', async () => {
  await beginWith(laidAs([null]));
  tell(made(1, 'made'), made(1, 'kept'), { is: 'doubt', by: 'look', why: 'The rim is gray.', try: 1, picture: 0, place: null, stage: null, weight: 2 }, { is: 'stopped', by: 'person', why: null });
  await until(() => { expect([now.phase, now.waits]).toEqual(['ended', true]); });
  run.bring!();
  await until(() => { expect([now.phase, now.did.join(' ').includes('nobody has checked'), now.doubts]).toEqual(['done', false, [{ why: 'The rim is gray.', from: 'Seen in a look, which may be wrong.' }]]); });
});

it('of a note stands its first sentence, whole or not at all, with the rest behind More; a doubt always stands in full', async () => {
  const long = `The rim ${'still '.repeat(300)}shows blue`, rest = 'If you look closely, the glaze is cool. I left it.';
  for (const [note, line, isBehind] of [
    ['It is 2.5 times as large now. '.concat(rest), 'Claude’s note: “It is 2.5 times as large now”.', true], ['It is red.', 'Claude’s note: “It is red”.', false],
    [`The ground is white, ${'and so is the next one, '.repeat(6)}but the strap is gone. ${rest}`, 'Done. What Claude says about it stands under Details.', true],
  ] as const) {
    await beginWith(laidAs([null]));
    tell(made(1, 'made'), doubt('look', long), { ...ENDED, note });
    await until(() => { expect(now.phase).toBe('done'); });
    expect([now.did[0], now.more[0] === `Claude’s note: “${note.replace(/\.$/u, '')}”.`, now.doubts[0]!.why.includes(long)]).toEqual([line, isBehind, true]);
  }
});

it('the bar never says in the app’s voice that something was checked', async () => {
  for (const [note, isSaid] of [
    ['The ground is white and I checked every edge.', false], ['Verified: all edges are clean.', false], ['No halo was found.', false],
    ['The mug stands on a checkered cloth.', true], ['The ground is white. I checked every edge.', true],
  ] as const) {
    await beginWith(laidAs([null]));
    tell(made(1, 'made'), { ...ENDED, note });
    await until(() => { expect(now.phase).toBe('done'); });
    const details = [...now.did, ...now.more].join(' ');
    expect([note, now.short!.join(' ').includes(note.split('.')[0]!), /checked every|Verified|found/u.test(now.short!.join(' ')), details.includes(note.replace(/\.$/u, ''))]).toEqual([note, isSaid, false, true]);
  }
});

it('a wish that never began leaves nothing with the desk', async () => {
  const road = deskRoad({ ...handOver, give: () => Promise.resolve('No.') });
  await road.sends(null, signal());
  run = road.begin({ words: 'x', files: null, pictures: true }, hear) as DeskRoadRun;
  await until(() => { expect([now.phase, desk.letGo.length, desk.calls]).toEqual(['ended', 1, []]); });
});

it('a full disk is told before Send', async () => {
  desk.free = 300 * 1024 ** 2;
  expect(await deskRoad(handOver).sends(null, signal())).toEqual({ cannot: 'This Mac’s disk has too little room for work on this photo: that needs about 480 MB, and 300 MB are free. Make room, then open Ask again.' });
});

it('on the card itself: Show the Result brings what could not be brought, and Discard throws it away', async () => {
  HTMLElement.prototype.checkVisibility = () => true;
  document.body.innerHTML = '<div id="canvas-workspace"></div>';
  let isThere = false;
  useEditorStore.setState({ document: createDocument({ name: 'Cup', width: 4, height: 3 }) });
  const road = deskRoad({ ...handOver, lay: () => (isThere ? Promise.resolve(laidAs([null])) : Promise.reject(new Error('Gone.'))) }), onClose = vi.fn();
  render(createElement(AskFace, { firstWish: 'Redder', onClose, road }));
  const ask = async (): Promise<HTMLElement> => {
    const button = await screen.findByRole('button', { name: 'Ask' });
    await until(() => { expect((button as HTMLButtonElement).disabled).toBe(false); });
    const starts = desk.jobs.size;
    fireEvent.click(button);
    await until(() => { expect(desk.jobs.size).toBe(starts + 1); });
    tell(made(1, 'made'), ENDED);
    return screen.findByRole('button', { name: 'Show the Result' });
  };
  await ask();
  expect(screen.queryByRole('button', { name: 'Try Again' })).toBeNull();
  const [first] = ids();
  fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
  expect(desk.letGo).toEqual([first]);
  fireEvent.click(await ask());
  isThere = true;
  fireEvent.click(await screen.findByRole('button', { name: 'Show the Result' }));
  expect(await screen.findByRole('button', { name: 'Keep' })).toBeTruthy();
  expect([desk.calls.filter((one) => one === 'start').length, desk.letGo]).toEqual([2, [first]]);
});

it('the next words hide the result; it comes back where they bring none, and goes where they do', async () => {
  let count = 0;
  const road = deskRoad({ ...handOver, lay: () => { count += 1; return count === 2 ? Promise.reject(new Error('Gone.')) : Promise.resolve(laidAs([null], count.toString())); } });
  await road.sends(null, signal());
  run = road.begin({ words: 'x', files: null, pictures: true }, hear) as DeskRoadRun;
  await until(() => { expect(desk.calls).toContain('start'); });
  tell(made(1, 'made'), ENDED);
  await until(() => { expect(now.phase).toBe('done'); });
  for (const brings of [false, true]) {
    const starts = desk.calls.filter((one) => one === 'start').length;
    run.still('darker', 0);
    expect([desk.calls.at(-1)!.startsWith('give') ? desk.calls.at(-2) : desk.calls.at(-1), now.phase]).toEqual(['show1 false', 'works']);
    await until(() => { expect(desk.calls.filter((one) => one === 'start')).toHaveLength(starts + 1); });
    tell(made(1, 'made'), ENDED);
    await until(() => { expect(now.phase).toBe('done'); });
    if (!brings) expect([now.keeps, now.did.slice(0, 2), desk.calls.at(-1)]).toEqual([[null], [expect.stringContaining('could not be brought to your photo'), 'This is the result from before.'], 'show1 true']);
  }
  expect(desk.calls.slice(-2)).toEqual(['drop1', 'show3 true']);
});

it('what stands before Send is made of the list, and the small pictures cannot be kept back', async () => {
  const sends = await deskRoad(handOver).sends(null, signal()) as AskSends;
  expect([sends.pays, sends.short(true), sends.line!(true), sends.needsPictures]).toEqual(['Claude plan', expect.stringContaining('small pictures of your photo') as string, expect.stringContaining('pictures of this photo and of the result, some close up at full size, to Claude.') as string, true]);
  expect(sends.text({ words: 'A white ground', files: null, pictures: true })).toBe('cup.jpg\n\nA white ground');
});

it('the setting is off: the road is today’s, and the desk is not asked', async () => {
  const actions = {} as never;
  expect(askRoads.make(actions)).toHaveProperty('today', actions);
  localStorage.setItem('gimpshop:askAtPythonDesk', 'true');
  const road = askRoads.make(actions);
  expect(road).not.toHaveProperty('today');
  // With the setting on, what the desk cannot do is still done today's way.
  expect(await road.sends(null, signal())).toEqual({ cannot: 'Said by today’s road.' });
});
