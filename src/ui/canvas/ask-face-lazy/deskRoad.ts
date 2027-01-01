/**
 * The road on which a wish is done at the Python desk: it starts a job, reads its rows and tells the card what they say.
 * The job runs outside this window. A window that closes leaves it alone, and the next one that opens goes on with it.
 */
import { deskSendsFull, deskSendsShort, shownName, type DeskGiven } from '@/lib/automation/askDesk/deskSends';
import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import type { AskBegun, AskCannot, AskFaceDoubt, AskFaceEvent, AskRoad, AskRoadRun, AskSends } from '@/lib/automation/askFace/askFace';
import { moneyText } from '@/lib/automation/askFace/moneyText';
import { isByKey } from '@/lib/automation/askWay/askByKey';
import { ASK_WAY_COPY, DESK_PRICE, type AskWay } from '@/lib/automation/askWay/askWay';
import { isOtherSignIn, OTHER_SIGN_IN, OTHER_SIGN_IN_LATER, SIGN_IN_COPY, SIGN_IN_COST, SIGN_IN_MAY_HAVE_COST, unlessPlan, type Pays } from '@/lib/automation/askWay/signIn';
import { addedBy } from '@/lib/automation/provider/whatCommandsAdd';
import { programWriters } from '@/lib/automation/program/writeProgram';
import { plainBoxText } from '@/lib/automation/programBox/programBox';
import { knownDeskRow, sameDeskNames, type AnyDeskRow, type DeskDoubtRow, type DeskEndedRow, type DeskMadeBy, type DeskFile, type DeskQuestionRow, type DeskRow, type DeskStep, type DeskStoppedRow } from '@/lib/deskWire';
import type { DesktopDeskLack, DesktopDeskRows } from '@/lib/platform/host/desktopBridgeContract';
import { getPlatformHost, type PlatformDeskSection } from '@/lib/platform/host/platformHost';
import { countNoun } from '@/lib/shell/copyFormat';
import { openProgramForWish, useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';

/** Pictures into a job. */
export interface DeskHandOver {
  /** Reads what a press would hand in; hands in nothing. `pictures`: small ones, as the person sees them before Send. In words: why it cannot be. */
  look(files: readonly File[] | null, signal: AbortSignal, added: File | null): Promise<{ readonly given: DeskGiven; readonly pictures: readonly Uint8Array<ArrayBuffer>[] } | string>;
  /** Puts them into the job of this id, under the names in `given`, before it starts. In words: why not. */
  give(id: string, given: DeskGiven, signal: AbortSignal): Promise<string | null>;
  /** What came of that job lies on the open photo, not kept yet. `onChange`: what it says, or what Keep would do, is another thing now. Throws where it cannot be had. */
  lay(id: string, files: readonly DeskFile[], signal: AbortSignal, onChange: () => void): Promise<DeskLaid>;
  /** One picture that came of that job, as its own numbers. Throws where it cannot be had. */
  read(id: string, file: DeskFile, signal: AbortSignal): Promise<{ readonly width: number; readonly height: number; readonly pixels: Uint8Array }>;
}
/** A result that waits for Keep. Nothing of it is in the photo or its History before that. */
export interface DeskLaid {
  readonly lines: readonly string[];
  /** As in the event `did`: null is what lies on the photo, a name is a file. Empty: there is nothing to keep. */
  readonly keeps: readonly (string | null)[];
  show(shows: boolean): void;
  /** Null: kept, the photo by one step of Undo. In words: why not. */
  keep(leaveOut: readonly string[]): Promise<string | null>;
  drop(): void;
}
/** What the work wants to know. It waits until it is answered or stopped. */
export interface DeskAsks { readonly question: number; readonly by: DeskQuestionRow['by']; readonly asks: string; readonly choices: readonly string[]; /** Choices that are not shown, for there are too many. */ readonly others: number }
export interface DeskRoadRun extends AskRoadRun { readonly asks: DeskAsks | null }

const WAIT_MS = 20_000, PAUSE_MS = 250, MOST_MISSES = 6, LAST_ROW_MS = 5000, START_MS = 5000, MOST_STOPS = 3, LINE = 200, SAID = 300, CHOICE = 60, MOST_CHOICES = 6, MOST_HANDED_ON = 8;
const LACKS: Readonly<Record<DesktopDeskLack, string>> = {
  python: 'Ask needs Python for this, and there is none for this Mac.', lock: 'Ask runs programs only behind a lock, and that lock does not hold on this Mac.',
  damaged: 'A part of this app is damaged. Install the app again.', host: 'The part of this app that does the work did not start. Open the app again.',
};
/** A quote that ends a sentence has no full stop of its own. */
const unended = (words: string): string => words.replace(/(?<=[^.])\.$/u, '');
const COPY = {
  noHandOver: 'This way of working cannot take your photos yet.', noClaude: 'This way of working needs Claude. Look at “How Ask runs” under Power in Preferences.', stillAtWork: 'Ask is still at work on what you asked before.', notThis: 'Ask does not do this to a picture of a person.',
  notBegun: 'The work could not begin. Nothing was sent. Try again in a moment.', notGiven: 'Your photo could not be handed over. Nothing was sent.', goesOn: 'It goes on where it was', stops: 'Stopping', notStopped: 'It could not be stopped. Press Stop again.', nothingSent: 'Stopped. Nothing was sent.',
  early: 'Stopped early.', best: (says: string) => `${says}, so this is the best result so far.`, limit: (says: string) => `It reached a limit and was stopped early${says === '' ? '' : `: ${says}`}.`, trouble: 'It broke off before its end.', unread: 'It is over, and this version of the app cannot read how it ended.', unchanged: 'Your originals have not changed.', stays: 'What was made so far is kept, and this version cannot show it yet.',
  silent: 'The work does not answer. It may still be running: open Ask again in a moment to see it.', gone: 'This work is no longer there. Ask again.', fromBefore: 'This was asked before the window closed. Press Try Again and say all of it once more.', nothingToKeep: 'There is nothing to keep yet.', brings: 'Bringing it to your photo', notBrought: 'The result could not be brought to your photo.', lastAgain: 'This is the result from before.',
  before: (count: number) => `${countNoun(count, 'answer')} came before that.`, step: (stage: number, of: number) => `step ${String(stage + 1)} of ${String(of)}`, /** The order of the ladder, as the app keeps it (scripts/deskHost/whoAnswers.ts). */ who: { plan: 'Claude Sonnet does the work and looks at the result. Claude Opus goes on only where that is not enough.', other: 'Claude Sonnet does the work and looks at the result.' }, money: (usd: number) => `${moneyText(usd)} so far`, answers: (count: number) => `${countNoun(count, 'answer')} so far`, better: 'The second try is better and takes the place of the first', notBetter: 'The second try was no better, so the first one stays',
  asks: (by: string, words: string) => (by === 'desk' ? `Ask wants to know: ${words}` : `${by === 'program' ? 'The program asks' : by === 'writer' ? 'Claude asks' : 'The work asks'}: “${words}”`), offers: (choices: string, others: number) => `It offers: ${choices}${others > 0 ? ` and ${String(others)} more` : ''}.`, noAnswerYet: 'This version cannot send an answer yet, so the work waits. Stop ends it, and what is made so far is kept.',
  notHandedOn: 'The result from before could not be handed over, so nothing was sent. Press Try Again and say all of it once more.', about: (names: string, went: number, of: number) => `What these words led to is in ${names}${went < of ? `, ${String(went)} of its ${String(of)} files` : ''}. What follows is about it:`, someWent: (went: number, of: number) => `Claude gets ${String(went)} of the ${String(of)} results from before.`,
  sameNames: (one: string, other: string) => `“${one}” and “${other}” are one name to this Mac, so one would take the place of the other. Rename one of them.`,
  note: (words: string) => `Claude’s note: “${unended(words)}”`, nothingMade: 'Nothing was made.', reason: (words: string) => `The reason given: “${unended(words)}”`,
  madeBy: ({ engine, model, tools }: { readonly engine: string; readonly model: string; readonly tools: string }) => `Made on this Mac${engine}${model}${tools}.`, engine: { python: ' with Python', kit: ' with Ask’s older tools' } as Readonly<Record<string, string>>, model: (name: string) => `, by a program that ${name} wrote`, anotherModel: 'another model', tools: (names: string) => `, with ${names}`, otherTools: (count: number) => countNoun(count, 'other tool'), mayHaveCost: 'A question that was under way may still have cost something on your API key.', byPlan: (count: number) => `${countNoun(count, 'answer')} from your Claude plan.`,
  tool: { cut: 'the cut-out', cutout: 'the cut-out', find: 'the finder', clear: 'the fill', recolor: 'recolor', match: 'color match', relight: 'relight', shadow: 'shadow', text: 'text', write: 'text', lines: 'text', arc: 'text', doc: 'layers', print: 'print', shading: 'shading', sticker: 'sticker' } as Readonly<Record<string, string>>,
  found: { code: 'Measured', look: 'Seen in a look, which may be wrong', nobody: 'Not checked' } as Readonly<Record<string, string>>, foundBy: 'Told by the work', unsure: 'It may not show in the result.', unasked: 'Nobody asked for this change.', at: (where: string, name: string) => `${where}${name === '' ? '' : ` of ${name}`}.`,
} as const;

/** Words of a program or its writer, or near them: one line of plain text, no quotation mark that would end ours, and a sign where it is cut. */
function plain(words: string | null, most = LINE): string {
  const all = plainBoxText(words, most + 1).replaceAll(/["“”„«»]/gu, '’');
  return all.length > most ? `${all.slice(0, most - 1).replace(/\p{Cs}$/u, '').trimEnd()}…` : all;
}
const listed = (all: readonly string[]): string => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`);
/** The value of a name that came with a row, never what every object has. */
const wordFor = (words: Readonly<Record<string, string>>, name: string): string | undefined => (Object.hasOwn(words, name) ? words[name] : undefined);
/** `claude-opus-5-6` as a person reads it. */
function modelName(model: string): string {
  const [, name, major, minor] = /^claude-([a-z]{2,12})-(\d{1,2})-(\d{1,2})(?:-\d+)?$/u.exec(model) ?? [];
  return name ? `Claude ${name.charAt(0).toUpperCase()}${name.slice(1)} ${major!}.${minor!}` : COPY.anotherModel;
}
/** Names of a tool, a model and an engine are looked up, and one that is not known is not shown. */
function madeByWords({ engine, model, tools }: DeskMadeBy): string {
  const names = new Set(tools), known = [...new Set([...names].flatMap((name) => wordFor(COPY.tool, name) ?? []))], others = [...names].filter((name) => wordFor(COPY.tool, name) === undefined).length;
  const all = listed([...known, ...(others > 0 ? [COPY.otherTools(others)] : [])]);
  return COPY.madeBy({ engine: wordFor(COPY.engine, engine) ?? '', model: model === null ? '' : COPY.model(modelName(model)), tools: all === '' ? '' : COPY.tools(all) });
}

const THIRDS = [['Top left', 'Top', 'Top right'], ['Left', 'Middle', 'Right'], ['Bottom left', 'Bottom', 'Bottom right']] as const;
const thirdOf = (from: number, to: number, length: number): 0 | 1 | 2 => Math.max(0, Math.min(2, Math.floor(((from + to) / 2 / length) * 3))) as 0 | 1 | 2;
/** A place on the open photo is lit there. Of any other picture it is said in words. */
function doubtFor({ by, isUnasked, isUnsure, place, why }: DeskDoubtRow, file: DeskFile | null, photo: DeskGiven['photos'][number] | null, isFiles: boolean, mendUsd: number): AskFaceDoubt {
  const width = file?.width ?? 0, height = file?.height ?? 0, name = file ? plain(shownName(file.name), 80) : '', isLit = place !== null && photo !== null && photo.width === width && photo.height === height;
  const where = place && !isLit && width > 0 && height > 0 ? COPY.at(THIRDS[thirdOf(place[1], place[3], height)][thirdOf(place[0], place[2], width)], isFiles ? '' : name) : '';
  return {
    why: [`${wordFor(COPY.found, by) ?? COPY.foundBy}: “${unended(plain(why, SAID))}”.`, isUnsure ? COPY.unsure : '', isUnasked ? COPY.unasked : '', where].filter(Boolean).join(' '),
    ...(isLit ? { box: { left: place[0], top: place[1], width: place[2] - place[0], height: place[3] - place[1] } } : {}), ...(isFiles && name !== '' ? { name } : {}), ...(mendUsd > 0 ? { mendUsd } : {}),
  };
}

interface Told { /** The open photo that the job works on, where that is known. */ readonly photo: DeskGiven['photos'][number] | null; readonly isFiles: boolean; /** What the card said before Send; null for a job from before. */ readonly pays: Pays | null }
/** Steps in which Claude is asked. */
const ASKS: ReadonlySet<string> = new Set<DeskStep>(['write', 'mend', 'goOn', 'look', 'redo']);
/** Rows as the card draws them. */
function tellRows(send: (event: AskFaceEvent) => void, { isFiles, pays, photo }: Told) {
  const tools = new Map<number, string>(), doubts: DeskDoubtRow[] = [], tries = new Map<number, readonly DeskFile[]>();
  let step = '', limit = '', /** Said beside every line from then on. */ long = '', way: string | null = pays === null ? null : pays === 'key' ? 'key' : 'plan', usd = 0, answers = 0, standing = 1, asks: DeskAsks | null = null, /** What made the last try, for a job that ends early. */ made: DeskMadeBy | null = null, /** Stop was pressed: what it came to is not to be covered by the next step. */ isQuiet = false, /** What the person should know of how it began. */ beginning = '', /** A question may have gone to Claude. */ hasAsked = false;
  const say = (words: string, kind: 'saying' | 'checking' = 'saying'): void => {
    if (words === '' || isQuiet || asks) return;
    const soFar = usd > 0 && way !== 'plan' ? COPY.money(usd) : way !== 'key' && answers > 0 ? COPY.answers(answers) : '';
    const all = [words, soFar, long].filter(Boolean).join(' · ');
    send(kind === 'checking' ? { kind, words: all } : { kind, words: all });
  };
  /** What a sign-in cost, which nobody can say in dollars. With a key the rows tell the amount, but for a question that was under way at the stop. */
  const cost = (): string => {
    if (way === 'key') return hasAsked ? COPY.mayHaveCost : '';
    if (way === null || !(hasAsked || answers > 0)) return '';
    return (answers > 0 ? SIGN_IN_COST : SIGN_IN_MAY_HAVE_COST)[pays === 'plan' ? pays : unlessPlan(pays === 'billed' ? pays : null)];
  };
  /** What was answered before it ended, and how that was paid for. With a key the rows told the amount. */
  const paid = (): readonly string[] => [answers > 0 && way !== 'key' ? COPY.before(answers) : '', cost()].filter(Boolean);
  /** Nothing stands yet, and the card said something that is no longer so. What went before the sign-in changed may have cost something. */
  const anew = (why: string | null): void => { send({ kind: 'card anew', why: answers > 0 || why?.includes(OTHER_SIGN_IN_LATER) ? [`${OTHER_SIGN_IN_LATER}.`, ...paid()].join(' ') : `${OTHER_SIGN_IN}.` }); };
  const line = (): void => { say([...tools.values()].filter(Boolean).at(-1) ?? step); };
  /** It stands in the line, beside Stop: the card's own field for an answer would promise that it is sent. */
  const ask = (): void => {
    if (!asks || isQuiet) return;
    const { asks: words, by, choices, others } = asks;
    send({ kind: 'saying', words: [COPY.asks(by, words), ...(choices.length > 0 ? [COPY.offers(choices.map((one) => (by === 'desk' ? one : `“${one}”`)).join(', '), others)] : []), COPY.noAnswerYet].join(' ') });
  };
  const stopped = ({ by, engine, model = null, tools: used = [], why }: Pick<DeskStoppedRow, 'by' | 'why' | 'engine' | 'model' | 'tools'>): void => {
    const reason = plain(why, SAID), maker = engine ? { engine, model, tools: used } : made;
    asks = null;
    if (isOtherSignIn(why)) { anew(why); return; }
    send({
      kind: 'done', how: by === 'person' ? 'stopped' : 'gave up',
      words: [by === 'person' ? COPY.early : by === 'limit' ? COPY.limit(limit) : COPY.trouble, ...(by === 'person' || reason === '' ? [] : [`${COPY.reason(reason)}.`]), COPY.unchanged, ...(tries.size > 0 ? [COPY.stays, ...(maker ? [madeByWords(maker)] : [])] : []), ...(by === 'person' ? [cost()].filter(Boolean) : answers > 0 ? paid() : [])].join(' '),
    });
  };
  /** In the order in which the card needs it. `laid`: null where nothing came of it that could lie anywhere. */
  const didOf = (row: DeskEndedRow, laid: DeskLaid | null): Extract<AskFaceEvent, { readonly kind: 'did' }> => {
    const { files } = row, note = plain(row.note, SAID);
    const ofStanding = doubts.filter((one, at) => (one.try === null || one.try === standing) && doubts.findIndex(({ by, why }) => by === one.by && why === one.why) === at);
    return {
      kind: 'did', keeps: laid?.keeps ?? [], lines: [...(laid?.lines ?? []), ...(beginning === '' ? [] : [beginning]), ...(files.length === 0 ? [COPY.nothingMade] : limit === '' ? [] : [COPY.best(limit)]), ...(note === '' ? [] : [`${COPY.note(note)}.`]), ...(files.length === 0 ? [] : [madeByWords(row)]), ...(way === 'plan' && answers > 0 ? [pays === 'plan' ? COPY.byPlan(answers) : cost()] : [])],
      doubts: ofStanding.map((one) => doubtFor(one, one.picture === null ? null : (tries.get(one.try ?? standing) ?? files)[one.picture] ?? null, photo, isFiles, way === 'key' ? DESK_PRICE.aboutUsd : 0)),
      ...(isFiles ? { fresh: files.map(({ name }) => ({ name: plain(shownName(name), 120) })) } : {}),
    };
  };
  const finished = (row: DeskEndedRow): void => {
    const note = plain(row.note, SAID), { end } = row;
    asks = null;
    if (end === 'refused' && isOtherSignIn(row.note)) { anew(row.note); return; }
    if (end === 'refused') { send({ kind: 'done', how: 'gave up', words: [COPY.nothingMade, ...(limit === '' ? [] : [`${limit}.`]), ...(note === '' ? [] : [`${COPY.reason(note)}.`]), ...(answers > 0 && way !== 'key' ? paid() : [])].join(' ') }); return; }
    send(didOf(row, null));
    send({ kind: 'done', how: 'finished' });
  };
  const hear = (row: DeskRow): void => {
    switch (row.is) {
      case 'started': if (row.isAgain) { tools.clear(); asks = null; say(COPY.goesOn); } return;
      case 'step': {
        if (row.does === 'long') { long = plain(row.says).replace(/\.$/u, ''); line(); return; }
        hasAsked ||= ASKS.has(row.does); tools.clear(); step = plain(row.says).replace(/\.$/u, '');
        if (step !== '' && row.stage !== null && row.of !== null && row.of > 1) step = `${step}, ${COPY.step(row.stage, row.of)}`;
        say(step, row.does === 'measure' || row.does === 'look' ? 'checking' : 'saying');
        return;
      }
      case 'tool': if (row.went === 'begun') tools.set(row.call, plain(row.says).replace(/\.$/u, '')); else tools.delete(row.call); line(); return;
      case 'try': tries.set(row.try, row.files); if (row.engine) made = { engine: row.engine, model: row.model ?? null, tools: row.tools ?? [] }; if (row.went === 'kept') standing = row.try; if (row.try > 1 && row.went !== 'made') say(row.went === 'kept' ? COPY.better : row.went === 'dropped' ? COPY.notBetter : ''); return;
      case 'doubt': doubts.push(row); return;
      case 'question':
        if (row.answer !== null) { if (asks?.question === row.question) { asks = null; line(); } return; }
        asks = { question: row.question, by: row.by, asks: plain(row.asks, SAID), ...choicesOf(row.choices) };
        ask(); return;
      case 'spent': ({ answers, usd, way } = row); if (usd > 0 && way !== 'plan') send({ kind: 'spent', usd }); line(); return;
      case 'limit': limit = plain(row.says).replace(/\.$/u, ''); return;
      case 'stopped': stopped(row); return;
      case 'ended': finished(row); return;
      // Pictures on the way are not shown, and a folder's photos have no place on this card.
      case 'view': case 'photo': return;
    }
  };
  return { hear, stopped, didOf, brings: () => { asks = null; tools.clear(); step = COPY.brings; line(); }, lost: () => { send({ kind: 'done', how: 'gave up', words: [COPY.notBrought, COPY.unchanged, cost()].filter(Boolean).join(' ') }); }, begins: (words: string) => { beginning = words; say(words); }, get asks() { return asks; }, stops: (is: boolean) => { isQuiet = true; send({ kind: 'saying', words: is ? COPY.stops : COPY.notStopped }); } };
}
function choicesOf(all: readonly string[]): Pick<DeskAsks, 'choices' | 'others'> {
  const some = all.slice(0, MOST_CHOICES).map((one) => plain(one, CHOICE)).filter(Boolean);
  return { choices: some, others: Math.max(0, all.length - MOST_CHOICES) };
}

const newJobId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((done) => { const end = (): void => { clearTimeout(timer); signal.removeEventListener('abort', end); done(); }, timer = setTimeout(end, ms); signal.addEventListener('abort', end, { once: true }); });
/** Jobs that a card of this window follows, or that ended or were thrown away here: none of them is picked up. */
const inHand = new Set<string>();

/** `there`: a job that runs already. */
type Work = { readonly there: string; readonly handOver: DeskHandOver | null; /** It could not be stopped when somebody wanted to. */ readonly isUnstopped?: boolean } | { readonly words: string; readonly given: DeskGiven; readonly isFiles: boolean; readonly way: AskWay; readonly pays: Pays; readonly handOver: DeskHandOver };
interface Job { readonly id: string; readonly halt: AbortController; readonly rows: ReturnType<typeof tellRows>; /** Settles when the desk has it, or never will. */ starting: Promise<unknown> | null; isOver: boolean; isStopping: boolean; /** The person is done with it, and the desk had not said yet whether it has begun. */ isUnwanted: boolean; /** Its end has come, and its result is on its way to the photo. */ isBrought: boolean; /** What it handed over at its end. */ made: readonly DeskFile[] }

export function deskRun(desk: PlatformDeskSection, work: Work, toCard: (event: AskFaceEvent) => void): DeskRoadRun {
  /** The newest result, until it is kept or thrown away. While the next job runs it is out of sight. */
  let result: { readonly laid: DeskLaid; readonly did: () => Extract<AskFaceEvent, { readonly kind: 'did' }> } | null = null;
  /** A job that brings nothing leaves the result from before where it was. */
  const send = (event: AskFaceEvent): void => {
    const words = event.kind === 'did' && event.keeps?.length === 0 ? event.lines.join(' ') : event.kind === 'card anew' ? event.why : event.kind === 'done' && event.how !== 'finished' ? event.words ?? '' : null;
    if (!result || words === null) { toCard(event); return; }
    const did = result.did();
    result.laid.show(true);
    toCard({ ...did, lines: [words, COPY.lastAgain, ...did.lines].filter(Boolean) });
    if (event.kind !== 'did') toCard({ kind: 'done', how: 'finished' });
  };
  let now: Job | null = null, said: readonly string[] = 'there' in work ? [] : [work.words];
  const end = (job: Job, tell: () => void): void => { if (job.isOver || job !== now) return; job.isOver = true; job.halt.abort(); tell(); };
  /** What may still run can be picked up again. */
  const giveUp = (job: Job, words: string): void => { end(job, () => { inHand.delete(job.id); send({ kind: 'done', how: 'gave up', words }); }); };
  const open = (id: string, told: Told): Job => { inHand.add(id); return now = { id, halt: new AbortController(), rows: tellRows(send, told), starting: null, isOver: false, isStopping: false, isUnwanted: false, isBrought: false, made: [] }; };

  const bring = async (job: Job, row: DeskEndedRow, handOver: DeskHandOver): Promise<void> => {
    let laid: DeskLaid | null = null;
    job.isBrought = true; job.rows.brings();
    const did = (): ReturnType<Job['rows']['didOf']> => job.rows.didOf(row, laid);
    laid = await handOver.lay(job.id, row.files, job.halt.signal, () => { if (laid && result?.laid === laid && now?.isOver) { const { keeps, lines } = did(); toCard({ kind: 'did anew', lines, keeps: keeps ?? [] }); } }).catch(() => null);
    if (job.isOver) { laid?.drop(); return; }
    end(job, () => {
      job.made = row.files;
      if (!laid) { job.rows.lost(); return; }
      if (laid.keeps.length > 0) { result?.laid.drop(); result = { laid, did }; laid.show(true); } else laid.drop();
      send(did());
      send({ kind: 'done', how: 'finished' });
    });
  };
  const follow = async (job: Job): Promise<void> => {
    const { halt: { signal }, id } = job;
    // The end of the whole job. A start behind it takes it back, so it counts only when no row is left to read.
    let last: AnyDeskRow | null = null;
    const over = async (any: AnyDeskRow): Promise<void> => {
      const row = knownDeskRow(any), { handOver } = work;
      // It came to its end just as it was stopped. Who stopped it wants nothing of it.
      if (row?.is === 'ended' && job.isStopping) { end(job, () => { job.rows.stopped({ by: 'person', why: null }); }); return; }
      if (row?.is === 'ended' && row.end !== 'refused' && row.files.length > 0 && handOver) { await bring(job, row, handOver); return; }
      end(job, () => { if (row) job.rows.hear(row); else send({ kind: 'done', how: 'gave up', words: COPY.unread }); });
    };
    for (let from = 0, misses = 0; !signal.aborted;) {
      const reply: Awaited<ReturnType<PlatformDeskSection['rows']>> | null = await desk.rows({ id, from, ...(last ? {} : { waitMs: WAIT_MS }) }).catch(() => null);
      if (signal.aborted) return;
      if (last && (!reply?.ok || reply.value.rows.length === 0)) { await over(last); return; }
      if (!reply?.ok) {
        misses += 1;
        if (reply?.code === 'not-found' || misses >= MOST_MISSES) { giveUp(job, reply?.code === 'not-found' ? COPY.gone : COPY.silent); return; }
        await pause(PAUSE_MS * 2 ** misses, signal);
        continue;
      }
      const { isOver, next, rows }: DesktopDeskRows = reply.value;
      misses = 0; from = Math.max(next, from + rows.length);
      for (const any of rows) {
        if (any.is === 'started') last = null;
        // By its kind alone, whatever else stands in it. One with a photo ends the work on that photo.
        if (any.is === 'ended' || any.is === 'stopped') { if (any.photo === undefined || any.photo === null) last = any; continue; }
        const row = knownDeskRow(any);
        if (row) job.rows.hear(row);
      }
      if (rows.length > 0) continue;
      // It is over and has no last row: it was cut off.
      if (isOver) { end(job, () => { job.rows.stopped({ by: 'trouble', why: null }); }); return; }
      await pause(PAUSE_MS, signal);
    }
  };
  const begin = async (from: Job | null): Promise<void> => {
    if ('there' in work) return;
    const { given, handOver, isFiles, pays, way } = work, job = open(newJobId(), { photo: isFiles ? null : given.photos[0] ?? null, isFiles, pays }), { signal } = job.halt;
    send({ kind: 'started', who: 'Claude' });
    const same = sameNamesIn(given);
    if (same !== null) { giveUp(job, same); return; }
    const refusal = await handOver.give(job.id, given, signal).catch(() => COPY.notGiven);
    if (signal.aborted) return;
    if (refusal !== null) { giveUp(job, refusal); return; }
    const before = from && from.made.length > 0 ? await handOn(desk, handOver, from, job.id, namesIn(given), signal).catch(() => null) : [], of = from?.made.length ?? 0;
    if (signal.aborted) return;
    if (before === null) { giveUp(job, COPY.notHandedOn); return; }
    if (before.length > 0 && before.length < of) job.rows.begins(COPY.someWent(before.length, of));
    const wish = before.length > 0 ? [...said.slice(0, -1), COPY.about(listed(before), before.length, of), said.at(-1)!] : said;
    const starting = desk.start({ job: { is: 'wish', id: job.id, wish: wish.join('\n'), photos: [...given.photos.map(({ name }) => name), ...before], ...(given.lists?.length ? { texts: given.lists.map(({ name }) => name) } : {}), way, pays, mostUsd: way === 'key' ? DESK_PRICE.mostUsd : 0 } }).catch(() => null);
    job.starting = starting;
    const reply = await starting;
    if (signal.aborted) { if (job.isUnwanted && (!reply || reply.ok)) void stopForSure(desk, job.id, work.handOver); return; }
    if (reply?.ok) { await follow(job); return; }
    if (reply && job.isStopping) { end(job, () => { send({ kind: 'done', how: 'stopped', words: COPY.nothingSent }); }); return; }
    // Without an answer nobody knows whether it has begun.
    giveUp(job, reply ? COPY.notBegun : COPY.silent);
    if (!reply) void stopForSure(desk, job.id, work.handOver);
  };
  const stopJob = async (job: Job): Promise<void> => {
    if (job.isOver || job.isStopping) return;
    if (job.isBrought) { end(job, () => { job.rows.stopped({ by: 'person', why: null }); }); return; }
    if (!job.starting) { end(job, () => { send({ kind: 'done', how: 'stopped', words: COPY.nothingSent }); }); return; }
    job.isStopping = true; job.rows.stops(true);
    // At once, and not when the start is answered: the app takes back a start that its host has not heard of, and then the program never begins.
    const reply = await desk.stop({ id: job.id }).catch(() => null);
    if (job.isOver) return;
    if (!reply?.ok && reply?.code !== 'not-found') { job.isStopping = false; job.rows.stops(false); return; }
    job.isUnwanted = !await hasAnswered(job.starting);
    if (job.isOver) return;
    // Its last row says how it ended. Where none comes, it has ended all the same.
    if (!job.isUnwanted) await pause(LAST_ROW_MS, job.halt.signal);
    end(job, () => { job.rows.stopped({ by: 'person', why: null }); });
  };
  const refuses = (words: string): boolean => { if (!isUndressingWish(words)) return false; send({ kind: 'started', who: null }); send({ kind: 'done', how: 'gave up', words: COPY.notThis }); return true; };

  if ('there' in work) {
    const job = open(work.there, { photo: null, isFiles: false, pays: null });
    job.starting = Promise.resolve();
    send({ kind: 'started', who: null });
    if (work.isUnstopped) job.rows.stops(false); else send({ kind: 'saying', words: COPY.stillAtWork });
    void follow(job);
  } else if (!refuses(work.words)) void begin(null);
  return {
    get asks() { return now?.rows.asks ?? null; },
    // Neither a price nor an offer is ever put to the person on this road.
    agree: () => undefined, goWithout: () => undefined,
    stop() { if (now) void stopJob(now); },
    // A job is not lost with the window. What lies on the photo is.
    holds: () => result !== null,
    still(words) {
      if (now && !now.isOver) return;
      if (refuses(words)) return;
      if ('there' in work) { send({ kind: 'started', who: null }); send({ kind: 'done', how: 'gave up', words: COPY.fromBefore }); return; }
      said = [...said, words];
      result?.laid.show(false);
      void begin(now);
    },
    before(shows) { result?.laid.show(!shows); },
    async keep(leaveOut) {
      const one = result;
      if (!one) return COPY.nothingToKeep;
      const refusal = await one.laid.keep(leaveOut);
      if (refusal === null && result === one) result = null;
      return refusal;
    },
    drop() {
      const job = now;
      result?.laid.drop(); result = null;
      if (!job || job.isOver) return;
      job.isOver = true; job.halt.abort();
      if (!job.starting) return;
      // It stays in `inHand`: until it has ended the desk still lists it.
      job.isUnwanted = true;
      void stopForSure(desk, job.id, work.handOver);
    },
    leave() {
      const job = now;
      result?.laid.drop(); result = null;
      if (!job || job.isOver) return;
      job.isOver = true; job.halt.abort(); inHand.delete(job.id);
    },
  };
}

const namesIn = ({ lists = [], photos }: DeskGiven): readonly string[] => [...photos, ...lists].map(({ name }) => name);
/** In words, where the disk would hold two of them for one file; the names as they are, or nobody could tell which. */
function sameNamesIn(given: DeskGiven): string | null {
  const two = sameDeskNames(namesIn(given));
  return two && COPY.sameNames(plain(shownName(two[0]), 120), plain(shownName(two[1]), 120));
}
/** What came of one job goes into the next, so that Claude sees what the new words are about. Its names there, or null where a picture of it cannot be had. */
async function handOn(desk: PlatformDeskSection, handOver: DeskHandOver, { id, made }: Job, to: string, taken: readonly string[], signal: AbortSignal): Promise<readonly string[] | null> {
  const names: string[] = [];
  for (const file of made.filter(({ width }) => width !== null).slice(0, MOST_HANDED_ON)) {
    const { height, pixels, width } = await handOver.read(id, file, signal);
    signal.throwIfAborted();
    let name = '';
    for (let at = names.length + 1; name === '' || sameDeskNames([...taken, ...names, name]); at += 1) name = `before-${String(at)}.png`;
    const reply = await desk.give({ id: to, name, width, height, pixels });
    signal.throwIfAborted();
    if (!reply.ok) return null;
    names.push(name);
  }
  return names.length > 0 ? names : null;
}
/** False: the desk has not said in time whether the job has begun. */
const hasAnswered = (starting: Promise<unknown>): Promise<boolean> => { const late = new AbortController(); return Promise.race([starting.then(() => true), pause(START_MS, late.signal).then(() => false)]).finally(() => { late.abort(); }); };

/** Ends a job that no card shows any more. One that goes on all the same comes back into view and says so. */
async function stopForSure(desk: PlatformDeskSection, id: string, handOver: DeskHandOver | null): Promise<void> {
  const never = new AbortController().signal;
  for (let tries = 1; tries <= MOST_STOPS; tries += 1) {
    const reply = await desk.stop({ id }).catch(() => null);
    if (reply?.ok || reply?.code === 'not-found') return;
    if (tries < MOST_STOPS) await pause(PAUSE_MS * 2 ** tries, never);
  }
  inHand.delete(id);
  await pickUp(desk, id, handOver, true);
}
/** Gives a wish that still runs, and that no card follows, to the bar that stands there empty; `isUnstopped` also to one that is closed. */
async function pickUp(desk: PlatformDeskSection, id: string, handOver: DeskHandOver | null, isUnstopped = false): Promise<boolean> {
  const isFree = (): boolean => { const { begun, isAlive, isNew, older, open } = useProgramBoxWindow.getState(); return (open ? !isAlive && !older && !isNew : isUnstopped) && begun === null; };
  if (!isFree() || inHand.has(id)) return false;
  inHand.add(id);
  const first = await desk.rows({ id, from: 0 }).catch(() => null);
  if (!first?.ok || !isFree()) { inHand.delete(id); return false; }
  const started = first.value.rows.map(knownDeskRow).find((row) => row?.is === 'started'), said: AskFaceEvent[] = [];
  let hear: ((event: AskFaceEvent) => void) | null = null;
  const run = deskRun(desk, { there: id, handOver, isUnstopped }, (event) => { if (hear) hear(event); else said.push(event); });
  const words = started?.is === 'started' ? started.wish ?? '' : '', begun: AskBegun = { words, files: null, run, hears: (to) => { hear = to; for (const event of said.splice(0)) to(event); } };
  // With another wish the window puts up a new bar, and the one that goes gives back what was typed in it. Not through `openProgramForWish` alone: the same wish would leave the old bar there.
  const { open, wish } = useProgramBoxWindow.getState();
  if (open) useProgramBoxWindow.setState({ begun, wish: words === wish ? `${words} ` : words }); else openProgramForWish('', null, begun);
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
      if (running && await pickUp(desk, running.id, handOver)) return { cannot: COPY.stillAtWork };
      if (status.value.lacks !== null) return { cannot: LACKS[status.value.lacks] };
      if (!handOver) return { cannot: COPY.noHandOver };
      const writer = (await programWriters(ai)).find((one) => one.id === 'claude' || isByKey(one));
      if (signal.aborted) return null;
      if (!writer) return { cannot: COPY.noClaude };
      const found = await handOver.look(files, signal, added);
      if (signal.aborted) return null;
      if (typeof found === 'string') return { cannot: found };
      const same = sameNamesIn(found.given);
      if (same !== null) return { cannot: same };
      const { given, pictures } = found, way: AskWay = isByKey(writer) ? 'key' : 'plan', pays: Pays = way === 'key' ? way : writer.paidBy === 'plan' ? writer.paidBy : unlessPlan(writer.paidBy), who = COPY.who[pays === 'plan' ? pays : 'other'];
      seen = { given, handOver, isFiles: files !== null, way, pays };
      return {
        pays: pays === 'key' ? ASK_WAY_COPY.keyFirst(DESK_PRICE) : pays === 'plan' ? ASK_WAY_COPY.planFirst : SIGN_IN_COPY.first[pays], pictures, needsPictures: true,
        short: () => `${deskSendsShort(given)} ${who}`, full: () => [deskSendsFull(given), who, ...(pays === 'key' ? [] : [addedBy('claude')!, pays === 'plan' ? SIGN_IN_COPY.pastPlan : SIGN_IN_COPY.pays[pays]])].join('\n'),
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
