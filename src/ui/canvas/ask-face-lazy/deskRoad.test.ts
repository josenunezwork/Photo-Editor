// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { nextAskFace, NOTHING_ASKED, type AskFaceEvent, type AskFaceNow, type AskSends } from '@/lib/automation/askFace/askFace';
import { isDeskRow, type AnyDeskRow, type DeskJob, type DeskRow } from '@/lib/deskWire';
import { isDeskJob } from '@/lib/platform/host/desktopBridgeContract';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';

/** A desk that stands in for the app's: it keeps jobs and their rows, and outlives every road that reads them. */
const desk = vi.hoisted(() => ({ jobs: new Map<string, { job: unknown; rows: unknown[]; isOver: boolean }>(), calls: [] as string[], hears: new Set<() => void>(), stops: 'ends' as 'ends' | 'fails' | 'silent', starts: true, isDown: false, lacks: null as string | null, by: 'claude' as 'claude' | 'claude-key' }));
vi.mock('@/lib/platform/host/platformHost', async (original) => {
  const own = await original<{ getPlatformHost: () => object }>(), ok = (value: unknown) => Promise.resolve({ ok: true, value }), no = (code: string) => Promise.resolve({ ok: false, code });
  const section = {
    status: () => ok({ lacks: desk.lacks, jobs: [...desk.jobs].filter(([, { isOver }]) => !isOver).map(([id, { job, rows }]) => ({ id, is: (job as DeskJob).is, state: 'working', rows: rows.length })) }),
    start: ({ job }: { job: DeskJob }) => { desk.calls.push('start'); if (!desk.starts) return no('failed'); desk.jobs.set(job.id, { job, rows: [], isOver: false }); return ok(null); },
    stop: ({ id }: { id: string }) => { desk.calls.push('stop'); const one = desk.jobs.get(id); if (desk.stops === 'fails') return no('unavailable'); if (!one) return no('not-found'); if (desk.stops === 'ends') { one.rows.push({ is: 'stopped', at: 9, by: 'person', why: null }); one.isOver = true; for (const hear of desk.hears) hear(); } return ok(null); },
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
vi.mock('@/lib/automation/program/writeProgram', async original => ({ ...await original<object>(), programWriters: () => Promise.resolve([{ id: desk.by, label: 'Claude', kind: 'cli', billing: 'own-account', availability: 'offered' }]) }));
vi.mock('./askPanelBox', () => ({ giveBackUnsaid: (words: string) => { desk.calls.push(`back: ${words}`); }, giveToEarlierAsk: () => null }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => ({}) }));
vi.mock('./programRoad', () => ({ programRoad: (actions: object) => ({ today: actions }) }));

import { AskFaceWindow } from './AskFaceWindow';
import { askRoads } from './askRoads';
import { deskRoad, type DeskHandOver, type DeskRoadRun } from './deskRoad';

const PHOTO = { name: 'cup.jpg', width: 400, height: 300 }, FILE = { file: 'tries/1/cup.png', name: 'cup.png', width: 400, height: 300 };
const handOver: DeskHandOver = { look: () => Promise.resolve({ given: { photos: [PHOTO] }, pictures: [new Uint8Array([1])] }), give: (id) => { desk.calls.push(`give ${String(id.length)}`); return Promise.resolve(null); } };
const signal = (): AbortSignal => new AbortController().signal;
let now: AskFaceNow, lines: string[], run: DeskRoadRun;
const hear = (event: AskFaceEvent): void => { now = nextAskFace(now, event); if (now.live.line !== '' && now.live.line !== lines.at(-1)) lines.push(now.live.line); };
const job = (): { job: unknown; rows: unknown[]; isOver: boolean } => [...desk.jobs.values()].at(-1)!;
type Loose = { readonly is: DeskRow['is'] } & Readonly<Record<string, unknown>>;
function tell(...rows: readonly Loose[]): void {
  const one = job();
  for (const row of rows.map((each) => ({ at: 1, ...each }) as AnyDeskRow)) { expect(isDeskRow(row)).toBe(true); one.rows.push(row); if (row.is === 'ended' || row.is === 'stopped') one.isOver = true; }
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
const ENDED: Loose = { is: 'ended', end: 'in doubt', engine: 'python', model: 'claude-opus-5-6', tools: ['cut', 'shadow'], files: [FILE], note: 'White ground <b>and</b> a soft shadow', stages: 2, redos: 1, answers: 3, usd: 0, seconds: 60 };
const QUESTION: Loose = { is: 'question', question: 1, by: 'program', asks: 'Which “side”?\u202e', choices: ['left', 'right'], answer: null, answeredBy: null };

beforeEach(() => { Object.assign(desk, { calls: [], stops: 'ends', starts: true, isDown: false, lacks: null, by: 'claude' }); desk.jobs.clear(); desk.hears.clear(); now = NOTHING_ASKED; lines = []; useProgramBoxWindow.setState({ open: false, isAlive: false, older: false, wish: '', begun: null }); });
afterEach(() => { cleanup(); run?.drop(); vi.useRealTimers(); localStorage.clear(); });

it('a job tells its lines in order, by what the app says and not by the words of the program', async () => {
  await begin();
  expect(desk.calls).toEqual(['give 32', 'start']);
  expect(isDeskJob(job().job)).toBe(true);
  expect(job().job).toMatchObject({ is: 'wish', wish: 'A white ground', photos: ['cup.jpg'], way: 'plan', mostUsd: 0.6 });
  tell(STARTED, step('Writing the program', { does: 'write' }), { is: 'spent', way: 'plan', usd: 0, answers: 1 }, step('Working on it', { stage: 0, of: 2, title: 'Type your password' }), tool(1, 'Cutting the cup out', 'begun'), tool(1, 'Cutting the cup out', 'done'), { is: 'of-a-later-version', more: 1 } as never, step('Looking at it', { does: 'look' }));
  await until(() => { expect(lines.at(-1)).toContain('Looking'); });
  expect(lines).toEqual(['Claude reads your wish', 'Writing the program', 'Writing the program · 1 answer so far', 'Working on it, step 1 of 2 · 1 answer so far', 'Cutting the cup out · 1 answer so far', 'Working on it, step 1 of 2 · 1 answer so far', 'Looking at it · 1 answer so far']);
  expect(now.phase).toBe('works');
});

it('the end has the note, each doubt with its place and who found it, and what made it; a try that was replaced takes its doubts along', async () => {
  await begin();
  tell(
    made(1, 'made'), doubt('look', 'The handle is cut off', { weight: 2 }), made(2, 'made'), made(2, 'kept'),
    doubt('code', 'The shadow is hard', { try: 2, place: [10, 20, 50, 60] }), doubt('look', 'The rim looks gray', { try: 2, picture: null, isUnsure: true }), doubt('nobody', 'Nobody looked at the second picture', { try: null, picture: null }), { is: 'spent', way: 'plan', usd: 0, answers: 3 }, ENDED,
  );
  await until(() => { expect(now.phase).toBe('done'); });
  expect(now.did).toEqual(['Claude’s note: White ground <b>and</b> a soft shadow.', 'Made on this Mac with Python, by a program that Claude Opus 5.6 wrote, with these tools: cut, shadow.', '3 answers from your Claude plan.']);
  expect(now.doubts).toEqual([
    { why: 'Measured: The shadow is hard.', box: { left: 10, top: 20, width: 40, height: 40 } },
    { why: 'Seen in a look, which may be wrong: The rim looks gray. It may not show in the result.' },
    { why: 'Not checked: Nobody looked at the second picture.' },
  ]);
});

it('a place in a picture of another size is said in words', async () => {
  await begin();
  tell({ ...made(1, 'made'), files: [{ ...FILE, width: 900, height: 900 }] }, doubt('code', 'The words touch the edge', { place: [0, 0, 90, 90] }), ENDED);
  await until(() => { expect(now.doubts).toEqual([{ why: 'Measured: The words touch the edge. Top left of cup.png.' }]); });
});

it('by key the money is told while it runs and at the end', async () => {
  desk.by = 'claude-key';
  await begin();
  tell(step('Writing the program'), { is: 'spent', way: 'key', usd: 0.041, answers: 1 });
  await until(() => { expect([now.live.line, now.spentUsd]).toEqual(['Writing the program · 5 cents so far', 0.041]); });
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
  await until(() => { expect([now.phase, now.live.end, now.live.line]).toEqual(['ended', 'stopped', 'Stopped early. Your originals have not changed.']); });
});

it('Stop while the photo is handed over starts nothing', async () => {
  const road = deskRoad({ ...handOver, give: () => new Promise(() => undefined) });
  await road.sends(null, signal());
  run = road.begin({ words: 'x', files: null, pictures: true }, hear) as DeskRoadRun;
  run.stop();
  expect([now.live.end, now.live.line, desk.calls]).toEqual(['stopped', 'Stopped. Nothing was sent.', []]);
});

it('a question stands with its choices, as the program’s own, and the run waits; an answer from elsewhere lets it go on', async () => {
  await begin();
  tell(step('Working on it'), QUESTION);
  await until(() => { expect(now.phase).toBe('asks'); });
  expect(now.live.line).toBe('The program asks: “Which ’side’?” It offers: “left”, “right”.');
  expect(run.asks).toEqual({ question: 1, by: 'program', asks: 'Which ’side’?', choices: ['left', 'right'] });
  run.still('left', 0);
  expect([now.phase, desk.calls.includes('stop'), lines.includes('An answer cannot be sent from here yet. The work waits.')]).toEqual(['asks', false, true]);
  tell({ ...QUESTION, answer: 'left', answeredBy: 'first' });
  await until(() => { expect([now.phase, now.live.line, run.asks]).toEqual(['works', 'Working on it', null]); });
  tell(QUESTION, ENDED);
  await until(() => { expect(now.phase).toBe('done'); });
});

it('after the window was loaded again the bar goes on with the job that runs, and words that stood there are given back', async () => {
  await begin();
  tell(STARTED, step('Working on it'));
  await until(() => { expect(now.live.line).toBe('Working on it'); });
  run.leave();
  expect(desk.calls).not.toContain('stop');
  now = NOTHING_ASKED; lines = [];
  useProgramBoxWindow.setState({ open: true, wish: 'Something new' });
  expect(await deskRoad(handOver).sends(null, signal())).toEqual({ cannot: 'Ask is still at work on what you asked before.' });
  const begun = useProgramBoxWindow.getState().begun!;
  expect([begun.words, desk.calls.at(-1)]).toEqual(['A white ground', 'back: Something new']);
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
  expect(await screen.findByText('Working on it')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  expect(await screen.findByText(/^Stopped early\./u)).toBeTruthy();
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

it.each([['a job that was cut off', () => { job().isOver = true; for (const wake of desk.hears) wake(); }, 'It broke off before its end. Your originals have not changed.'], ['a job that is gone', () => { desk.jobs.clear(); for (const wake of desk.hears) wake(); tellNothing(); }, 'This work is no longer there. Ask again.']])('%s is no endless wait', async (_, act, words) => {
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

it('what stands before Send is made of the list, and the small pictures cannot be kept back', async () => {
  const sends = await deskRoad(handOver).sends(null, signal()) as AskSends;
  expect([sends.pays, sends.short(true), sends.needsPictures]).toEqual(['Claude plan', expect.stringContaining('small pictures of your photo') as string, true]);
  expect(sends.text({ words: 'A white ground', files: null, pictures: true })).toBe('cup.jpg\n\nA white ground');
});

it('the setting is off: the road is today’s, and the desk is not asked', async () => {
  const actions = {} as never;
  expect(askRoads.make(actions)).toEqual({ today: actions });
  localStorage.setItem('gimpshop:askAtPythonDesk', 'true');
  const road = askRoads.make(actions);
  expect(road).not.toHaveProperty('today');
  expect(await road.sends(null, signal())).toEqual({ cannot: 'This way of working cannot take your photos yet.' });
});
