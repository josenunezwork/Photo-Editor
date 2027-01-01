/**
 * The road on which a wish is done at the Python desk: it starts a job, reads its rows and tells the card what they say.
 * The job runs outside this window. A window that closes leaves it alone, and the next one that opens goes on with it.
 */
import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import type { AskBegun, AskCannot, AskFaceDoubt, AskFaceEvent, AskRoad, AskRoadRun, AskSends } from '@/lib/automation/askFace/askFace';
import { moneyText } from '@/lib/automation/askFace/moneyText';
import { isByKey } from '@/lib/automation/askWay/askByKey';
import { ASK_WAY_COPY, type AskWay } from '@/lib/automation/askWay/askWay';
import { programWriters } from '@/lib/automation/program/writeProgram';
import { plainBoxText } from '@/lib/automation/programBox/programBox';
import { knownDeskRow, type DeskDoubtRow, type DeskEndedRow, type DeskFile, type DeskQuestionRow, type DeskRow, type DeskStoppedRow } from '@/lib/deskWire';
import type { DesktopDeskLack } from '@/lib/platform/host/desktopBridgeContract';
import { getPlatformHost, type PlatformDeskSection } from '@/lib/platform/host/platformHost';
import { countNoun } from '@/lib/shell/copyFormat';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { PROGRAM_BOX_COPY } from '@/ui/canvas/program-box-lazy/programBoxCopy';

import { giveBackUnsaid } from './askPanelBox';
import { deskSendsFull, deskSendsShort, type DeskGiven } from './deskSends';

/** Pictures into a job. */
export interface DeskHandOver {
  /** Reads what a press would hand in; hands in nothing. `pictures`: small ones, as the person sees them before Send. In words: why it cannot be. */
  look(files: readonly File[] | null, signal: AbortSignal, added: File | null): Promise<{ readonly given: DeskGiven; readonly pictures: readonly Uint8Array<ArrayBuffer>[] } | string>;
  /** Puts them into the job of this id, under the names in `given`, before it starts. In words: why not. */
  give(id: string, given: DeskGiven, signal: AbortSignal): Promise<string | null>;
}
/** What the work wants to know. It waits until it is answered or stopped. */
export interface DeskAsks { readonly question: number; readonly by: DeskQuestionRow['by']; readonly asks: string; readonly choices: readonly string[] }
export interface DeskRoadRun extends AskRoadRun { readonly asks: DeskAsks | null }

const PRICE = { aboutUsd: 0.1, mostUsd: 0.6 }, WAIT_MS = 20_000, PAUSE_MS = 250, MOST_MISSES = 6, LAST_ROW_MS = 5000, LINE = 200, SAID = 1000;
const LACKS: Readonly<Record<DesktopDeskLack, string>> = {
  python: 'Ask needs Python for this, and there is none for this Mac.', lock: 'Ask runs programs only behind a lock, and that lock does not hold on this Mac.',
  damaged: 'A part of this app is damaged. Install the app again.', host: 'The part of this app that does the work did not start. Open the app again.',
};
const COPY = {
  noHandOver: 'This way of working cannot take your photos yet.', noClaude: 'This way of working needs Claude. Look at “How Ask runs” under Power in Preferences.', stillAtWork: 'Ask is still at work on what you asked before.', notThis: 'Ask does not do this to a picture of a person.',
  notBegun: 'The work could not begin. Nothing was sent. Try again in a moment.', notGiven: 'Your photo could not be handed over. Nothing was sent.', goesOn: 'It goes on where it was', stops: 'Stopping', notStopped: 'It could not be stopped. Press Stop again.', nothingSent: 'Stopped. Nothing was sent.',
  early: 'Stopped early. Your originals have not changed.', limit: (says: string) => `It reached a limit and was stopped early${says === '' ? '' : `: ${says}`}. Your originals have not changed.`, trouble: 'It broke off before its end. Your originals have not changed.',
  silent: 'The work does not answer. It may still be running: open Ask again in a moment to see it.', gone: 'This work is no longer there. Ask again.', fromBefore: 'This was asked before the window closed. Press Try Again and say all of it once more.', nothingToKeep: 'There is nothing to keep yet.',
  step: (stage: number, of: number) => `step ${String(stage + 1)} of ${String(of)}`, money: (usd: number) => `${moneyText(usd)} so far`, answers: (count: number) => `${countNoun(count, 'answer')} so far`, better: 'The second try is better and takes the place of the first', notBetter: 'The second try was no better, so the first one stays',
  asks: { program: 'The program asks', writer: 'Claude asks' }, offers: (choices: string) => `It offers: ${choices}.`, noAnswerYet: 'An answer cannot be sent from here yet. The work waits.',
  note: (words: string) => `Claude’s note: ${words}`, nothingMade: 'Nothing was made.', reason: (words: string) => `The reason given: “${words}”`,
  madeBy: ({ engine, model, tools }: { readonly engine: string; readonly model: string; readonly tools: string }) => `Made on this Mac ${engine}${model === '' ? '' : `, by a program that ${model} wrote`}${tools === '' ? '' : `, with these tools: ${tools}`}.`, engine: { python: 'with Python', kit: 'with Ask’s older tools' }, byPlan: (count: number) => `${countNoun(count, 'answer')} from your Claude plan.`,
  found: { code: 'Measured', look: 'Seen in a look, which may be wrong', nobody: 'Not checked' }, unsure: 'It may not show in the result.', unasked: 'Nobody asked for this change.', at: (where: string, name: string) => `${where}${name === '' ? '' : ` of ${name}`}.`,
} as const;

/** Words of a program or its writer, or near them: one line of plain text, and no quotation mark that would end ours. */
const plain = (words: string | null, most = LINE): string => plainBoxText(words, most).replaceAll(/["“”„«»]/gu, '’');
const ended = (words: string): string => (words === '' || /[.!?…]$/u.test(words) ? words : `${words}.`);
const listed = (names: readonly string[]): string => names.map((name) => plain(name, 80)).filter(Boolean).join(', ');
/** `claude-opus-5-6` as a person reads it. */
const modelName = (model: string | null): string => plain(model, 80).replace(/^claude-([a-z]+)-(\d+)-(\d+).*$/u, (_, name: string, major: string, minor: string) => `Claude ${name.charAt(0).toUpperCase()}${name.slice(1)} ${major}.${minor}`);

const THIRDS = [['Top left', 'Top', 'Top right'], ['Left', 'Middle', 'Right'], ['Bottom left', 'Bottom', 'Bottom right']] as const;
const thirdOf = (from: number, to: number, length: number): 0 | 1 | 2 => Math.max(0, Math.min(2, Math.floor(((from + to) / 2 / length) * 3))) as 0 | 1 | 2;
/** A place on the open photo is lit there. Of any other picture it is said in words. */
function doubtFor({ by, isUnasked, isUnsure, place, why }: DeskDoubtRow, file: DeskFile | null, photo: DeskGiven['photos'][number] | null, isFiles: boolean, mendUsd: number): AskFaceDoubt {
  const width = file?.width ?? 0, height = file?.height ?? 0, name = plain(file?.name ?? null, 80), isLit = place !== null && photo !== null && photo.width === width && photo.height === height;
  const where = place && !isLit && width > 0 && height > 0 ? COPY.at(THIRDS[thirdOf(place[1], place[3], height)][thirdOf(place[0], place[2], width)], isFiles ? '' : name) : '';
  return {
    why: [`${COPY.found[by]}: ${ended(plain(why, SAID))}`, isUnsure ? COPY.unsure : '', isUnasked ? COPY.unasked : '', where].filter(Boolean).join(' '),
    ...(isLit ? { box: { left: place[0], top: place[1], width: place[2] - place[0], height: place[3] - place[1] } } : {}), ...(isFiles && name !== '' ? { name } : {}), ...(mendUsd > 0 ? { mendUsd } : {}),
  };
}

interface Told { /** The open photo that the job works on, where that is known. */ readonly photo: DeskGiven['photos'][number] | null; readonly isFiles: boolean; readonly way: AskWay | null }
/** Rows as the card draws them. `hear` says whether that row was the last one. */
function tellRows(send: (event: AskFaceEvent) => void, { isFiles, photo, way: agreed }: Told) {
  const tools = new Map<number, string>(), doubts: DeskDoubtRow[] = [], tries = new Map<number, readonly DeskFile[]>();
  let step = '', limit = '', way = agreed, usd = 0, answers = 0, standing = 1, asks: DeskAsks | null = null, isStopping = false, /** Stop was pressed: what it came to is not to be covered by the next step. */ isQuiet = false;
  const say = (words: string, kind: 'saying' | 'checking' = 'saying'): void => {
    if (words === '' || isQuiet) return;
    const soFar = way === 'key' ? (usd > 0 ? COPY.money(usd) : '') : answers > 0 ? COPY.answers(answers) : '';
    const all = soFar === '' ? words : `${words} · ${soFar}`;
    send(kind === 'checking' ? { kind, words: all } : { kind, words: all });
  };
  const line = (): void => { say([...tools.values()].filter(Boolean).at(-1) ?? step); };
  /** The card hears nothing after a question but a new start. */
  const goOn = (): void => { if (asks) { asks = null; send({ kind: 'started', who: null }); } };
  const ask = (): void => { if (asks && !isStopping) send({ kind: 'asks', question: [`${COPY.asks[asks.by]}: “${asks.asks}”`, ...(asks.choices.length > 0 ? [COPY.offers(asks.choices.map((one) => `“${one}”`).join(', '))] : [])].join(' ') }); };
  const stopped = ({ by, why }: Pick<DeskStoppedRow, 'by' | 'why'>): void => {
    const reason = plain(why, SAID);
    goOn(); send({ kind: 'done', how: by === 'person' ? 'stopped' : 'gave up', words: by === 'person' ? COPY.early : by === 'limit' ? COPY.limit(limit) : [COPY.trouble, ...(reason === '' ? [] : [COPY.reason(reason)])].join(' ') });
  };
  const finished = ({ end, engine, files, model, note: said, tools: used }: DeskEndedRow): void => {
    const note = plain(said, SAID);
    goOn();
    if (end === 'refused') { send({ kind: 'done', how: 'gave up', words: [COPY.nothingMade, ...(note === '' ? [] : [COPY.reason(note)])].join(' ') }); return; }
    const ofStanding = doubts.filter((one, at) => (one.try === null || one.try === standing) && doubts.findIndex(({ by, why }) => by === one.by && why === one.why) === at);
    send({
      kind: 'did', keeps: [], lines: [...(files.length === 0 ? [COPY.nothingMade] : []), ...(note === '' ? [] : [ended(COPY.note(note))]), COPY.madeBy({ engine: COPY.engine[engine], model: modelName(model), tools: listed(used) }), ...(way === 'plan' && answers > 0 ? [COPY.byPlan(answers)] : [])],
      doubts: ofStanding.map((one) => doubtFor(one, one.picture === null ? null : (tries.get(one.try ?? standing) ?? files)[one.picture] ?? null, photo, isFiles, way === 'key' ? PRICE.aboutUsd : 0)),
      ...(isFiles ? { fresh: files.map(({ name }) => ({ name: plain(name, 120) })) } : {}),
    });
    send({ kind: 'done', how: 'finished' });
  };
  const hear = (row: DeskRow): boolean => {
    switch (row.is) {
      case 'started': if (row.isAgain) { tools.clear(); say(COPY.goesOn); } return false;
      case 'step': {
        tools.clear(); step = plain(row.says).replace(/\.$/u, '');
        if (step !== '' && row.stage !== null && row.of !== null && row.of > 1) step = `${step}, ${COPY.step(row.stage, row.of)}`;
        say(step, row.does === 'measure' || row.does === 'look' ? 'checking' : 'saying');
        return false;
      }
      case 'tool': if (row.went === 'begun') tools.set(row.call, plain(row.says).replace(/\.$/u, '')); else tools.delete(row.call); line(); return false;
      case 'try': tries.set(row.try, row.files); if (row.went === 'kept') standing = row.try; if (row.try > 1 && row.went !== 'made') say(row.went === 'kept' ? COPY.better : COPY.notBetter); return false;
      case 'doubt': doubts.push(row); return false;
      case 'question':
        if (row.answer !== null) { if (asks?.question === row.question) { goOn(); line(); } return false; }
        asks = { question: row.question, by: row.by, asks: plain(row.asks, SAID), choices: row.choices.map((one) => plain(one, 120)).filter(Boolean) };
        ask(); return false;
      case 'spent': ({ answers, usd, way } = row); if (way === 'key') send({ kind: 'spent', usd }); line(); return false;
      case 'limit': limit = plain(row.says).replace(/\.$/u, ''); return false;
      case 'stopped': stopped(row); return true;
      case 'ended': finished(row); return true;
      // Pictures on the way are not shown, and a folder's photos have no place on this card.
      case 'view': case 'photo': return false;
    }
  };
  return { hear, goOn, stopped, get asks() { return asks; }, askAgain: (words: string) => { send({ kind: 'started', who: null }); send({ kind: 'saying', words }); ask(); }, stops: (is: boolean) => { isStopping = is; isQuiet = true; if (asks && is) send({ kind: 'started', who: null }); send({ kind: 'saying', words: is ? COPY.stops : COPY.notStopped }); ask(); } };
}

const newJobId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((done) => { const end = (): void => { clearTimeout(timer); signal.removeEventListener('abort', end); done(); }, timer = setTimeout(end, ms); signal.addEventListener('abort', end, { once: true }); });
/** Jobs that a card of this window follows, or that ended or were thrown away here: none of them is picked up. */
const inHand = new Set<string>();

/** `there`: a job that runs already. */
type Work = { readonly there: string } | { readonly words: string; readonly given: DeskGiven; readonly isFiles: boolean; readonly way: AskWay; readonly handOver: DeskHandOver };
interface Job { readonly id: string; readonly halt: AbortController; readonly rows: ReturnType<typeof tellRows>; /** Settles when the desk has it, or never will. */ starting: Promise<unknown> | null; isOver: boolean; isStopping: boolean }

export function deskRun(desk: PlatformDeskSection, work: Work, send: (event: AskFaceEvent) => void): DeskRoadRun {
  let now: Job | null = null, said: readonly string[] = 'there' in work ? [] : [work.words];
  const end = (job: Job, tell: () => void): void => { if (job.isOver || job !== now) return; job.isOver = true; job.halt.abort(); tell(); };
  /** What may still run can be picked up again. */
  const giveUp = (job: Job, words: string): void => { end(job, () => { inHand.delete(job.id); job.rows.goOn(); send({ kind: 'done', how: 'gave up', words }); }); };
  const open = (id: string, told: Told): Job => { inHand.add(id); return now = { id, halt: new AbortController(), rows: tellRows(send, told), starting: null, isOver: false, isStopping: false }; };

  const follow = async (job: Job): Promise<void> => {
    const { halt: { signal }, id } = job;
    for (let from = 0, misses = 0; !signal.aborted;) {
      const reply = await desk.rows({ id, from, waitMs: WAIT_MS }).catch(() => null);
      if (signal.aborted) return;
      if (!reply?.ok) {
        misses += 1;
        if (reply?.code === 'not-found' || misses >= MOST_MISSES) { giveUp(job, reply?.code === 'not-found' ? COPY.gone : COPY.silent); return; }
        await pause(PAUSE_MS * 2 ** misses, signal);
        continue;
      }
      const { isOver, next, rows } = reply.value;
      misses = 0; from = Math.max(next, from + rows.length);
      for (const any of rows) {
        const row = knownDeskRow(any);
        if (!row) continue;
        if (row.is === 'ended' || row.is === 'stopped') { end(job, () => { job.rows.hear(row); }); return; }
        job.rows.hear(row);
      }
      if (rows.length > 0) continue;
      // It is over and has no last row: it was cut off.
      if (isOver) { end(job, () => { job.rows.stopped({ by: 'trouble', why: null }); }); return; }
      await pause(PAUSE_MS, signal);
    }
  };
  const begin = async (): Promise<void> => {
    if ('there' in work) return;
    const { given, handOver, isFiles, way } = work, job = open(newJobId(), { photo: isFiles ? null : given.photos[0] ?? null, isFiles, way }), { signal } = job.halt;
    send({ kind: 'started', who: 'Claude' });
    const refusal = await handOver.give(job.id, given, signal).catch(() => COPY.notGiven);
    if (signal.aborted) return;
    if (refusal !== null) { giveUp(job, refusal); return; }
    const starting = desk.start({ job: { is: 'wish', id: job.id, wish: said.join('\n'), photos: given.photos.map(({ name }) => name), ...(given.lists?.length ? { texts: given.lists.map(({ name }) => name) } : {}), way, mostUsd: PRICE.mostUsd } }).catch(() => null);
    job.starting = starting;
    const reply = await starting;
    if (signal.aborted) return;
    if (reply?.ok) { await follow(job); return; }
    // Without an answer nobody knows whether it has begun.
    if (!reply) void desk.stop({ id: job.id }).catch(() => undefined);
    giveUp(job, COPY.notBegun);
  };
  const stopJob = async (job: Job): Promise<void> => {
    if (job.isOver || job.isStopping) return;
    if (!job.starting) { end(job, () => { send({ kind: 'done', how: 'stopped', words: COPY.nothingSent }); }); return; }
    job.isStopping = true; job.rows.stops(true);
    await job.starting;
    const reply = await desk.stop({ id: job.id }).catch(() => null);
    if (job.isOver) return;
    if (!reply?.ok && reply?.code !== 'not-found') { job.isStopping = false; job.rows.stops(false); return; }
    // Its last row says how it ended. Where none comes, it has ended all the same.
    await pause(LAST_ROW_MS, job.halt.signal);
    end(job, () => { job.rows.stopped({ by: 'person', why: null }); });
  };
  const refuses = (words: string): boolean => { if (!isUndressingWish(words)) return false; send({ kind: 'started', who: null }); send({ kind: 'done', how: 'gave up', words: COPY.notThis }); return true; };

  if ('there' in work) {
    const job = open(work.there, { photo: null, isFiles: false, way: null });
    job.starting = Promise.resolve();
    send({ kind: 'started', who: null }); send({ kind: 'saying', words: COPY.stillAtWork });
    void follow(job);
  } else if (!refuses(work.words)) void begin();
  return {
    get asks() { return now?.rows.asks ?? null; },
    // Neither a price nor an offer is ever put to the person on this road.
    agree: () => undefined, goWithout: () => undefined,
    stop() { if (now) void stopJob(now); },
    // The job is not lost with the window.
    holds: () => false,
    still(words) {
      if (now && !now.isOver) { if (now.rows.asks) now.rows.askAgain(COPY.noAnswerYet); return; }
      if (refuses(words)) return;
      if ('there' in work) { send({ kind: 'started', who: null }); send({ kind: 'done', how: 'gave up', words: COPY.fromBefore }); return; }
      said = [...said, words];
      void begin();
    },
    before: () => undefined,
    keep: () => Promise.resolve(COPY.nothingToKeep),
    drop() {
      const job = now;
      if (!job || job.isOver) return;
      job.isOver = true; job.halt.abort();
      // It stays in `inHand`: until it has ended the desk still lists it.
      if (job.starting) void job.starting.then(() => desk.stop({ id: job.id })).catch(() => undefined);
    },
    leave() {
      const job = now;
      if (!job || job.isOver) return;
      job.isOver = true; job.halt.abort(); inHand.delete(job.id);
    },
  };
}

/** Gives a wish that still runs, and that no card follows, to the bar that stands there empty. */
async function pickUp(desk: PlatformDeskSection, id: string): Promise<boolean> {
  const isFree = (): boolean => { const { begun, isAlive, older, open } = useProgramBoxWindow.getState(); return open && !isAlive && !older && begun === null; };
  if (!isFree() || inHand.has(id)) return false;
  inHand.add(id);
  const first = await desk.rows({ id, from: 0 }).catch(() => null);
  if (!first?.ok || !isFree()) { inHand.delete(id); return false; }
  const started = first.value.rows.map(knownDeskRow).find((row) => row?.is === 'started'), said: AskFaceEvent[] = [], unsaid = useProgramBoxWindow.getState().wish.trim();
  let hear: ((event: AskFaceEvent) => void) | null = null;
  const run = deskRun(desk, { there: id }, (event) => { if (hear) hear(event); else said.push(event); });
  const begun: AskBegun = { words: started?.is === 'started' ? started.wish ?? '' : '', files: null, run, hears: (to) => { hear = to; for (const event of said.splice(0)) to(event); } };
  if (unsaid !== '') giveBackUnsaid(unsaid);
  useProgramBoxWindow.setState({ begun });
  return true;
}

export function deskRoad(handOver: DeskHandOver | null): AskRoad {
  let seen: Omit<Extract<Work, { readonly words: string }>, 'words'> | null = null;
  return {
    async sends(files, signal, added = null): Promise<AskSends | AskCannot | null> {
      seen = null;
      const { ai, desk } = getPlatformHost(), status = await desk?.status({}).catch(() => null);
      if (!desk || signal.aborted) return null;
      if (!status?.ok) return { cannot: LACKS.host };
      const running = status.value.jobs.find(({ id, is }) => is === 'wish' && !inHand.has(id));
      if (running && await pickUp(desk, running.id)) return { cannot: COPY.stillAtWork };
      if (status.value.lacks !== null) return { cannot: LACKS[status.value.lacks] };
      if (!handOver) return { cannot: COPY.noHandOver };
      const writer = (await programWriters(ai)).find((one) => one.id === 'claude' || isByKey(one));
      if (signal.aborted) return null;
      if (!writer) return { cannot: COPY.noClaude };
      const found = await handOver.look(files, signal, added);
      if (signal.aborted) return null;
      if (typeof found === 'string') return { cannot: found };
      const { given, pictures } = found, way: AskWay = isByKey(writer) ? 'key' : 'plan';
      seen = { given, handOver, isFiles: files !== null, way };
      return {
        pays: way === 'key' ? ASK_WAY_COPY.keyFirst(PRICE) : ASK_WAY_COPY.planFirst, pictures, needsPictures: true,
        short: () => deskSendsShort(given), full: () => [deskSendsFull(given), ...(way === 'plan' ? [PROGRAM_BOX_COPY.adds] : [])].join('\n'),
        text: ({ words }) => [...given.photos.map(({ name }) => name), ...(given.lists ?? []).map(({ name, words: inList }) => `${name}:\n${inList}`), ...(given.layers ?? []).map(({ name, words: inLayer }) => (inLayer ? `${name}: ${inLayer}` : name)), words].join('\n\n'),
      };
    },
    begin(wish, send) {
      const { desk } = getPlatformHost();
      if (!desk || !seen) throw new Error('Nothing was looked at before this press.');
      return deskRun(desk, { ...seen, words: wish.words }, send);
    },
  };
}
