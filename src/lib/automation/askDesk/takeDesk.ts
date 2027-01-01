/** A hard wish, done freely: the model leads one conversation with the tools of the desk until it hands something over, or the money or the time that was agreed to is used up. */
import { NoAnswer, NotSent, type Pixels } from '@/lib/automation/askChain/types';
import type { Answered, Doubt, Finished, Looked } from '@/lib/automation/askLook/look';
import { pairOf, placeNow } from '@/lib/automation/askLook/pairs';
import { lookHere, type LookPort } from '@/lib/automation/askRoad/overLook';
import { askInLanes, eyesOf } from '@/lib/automation/askRoad/road';
import { notMadeYet } from '@/lib/automation/askRoad/fewerThanAsked';
import { NOBODY_SAID } from '@/lib/automation/askRoad/unasked';
import { leftOutSaid } from '@/lib/automation/askRoad/wishWritten';
import { besideOthers, losesGood, olderOf } from '@/lib/automation/askRoad/whatStands';
import { findName } from '@/lib/automation/programBox/kit/folder';
import { resultOfPhoto } from '@/lib/automation/programBox/keptNames';
import { isPicture } from '@/lib/automation/programBox/manyNames';
import type { Front, ProgramBoxAnswer, ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { resultName } from '@/lib/automation/programBox/fileNames';
import { toldPlace } from '@/lib/automation/programBox/seenUnit';
import { isRecord } from '@/lib/guards';
import { countNoun } from '@/lib/shell/copyFormat';

import { adviceAsk, adviceSaid, ADVICE_PAGE, ADVISE_TOOL, MOST_ADVICE, readAdvice, type Advisor } from './advice';
import { withoutTwice } from './declaredTwice';
import { isMeasured, measuredIn } from './asNamed';
import { Desk, type DeskJob, type DeskLeft, type DeskReply, type Shown } from './desk';
import { EYE_PAGE, eyeAsk } from './freshEye';
import { faultsIn } from './handOver';
import { isOver } from './isOver';
import { isLaterBetter, type LaterBetter } from './better';
import { mendHere } from './mendHere';
import { sized, toldDoubt } from './placeTold';
import { placeOf, ruled, VIEW_EDGE } from './ruled';
import { takenOver, type Standing } from './standing';
import { isOnlyThere, trueFaults } from './trueFaults';
import { bestOf, hasOnlySmall, isClose, weightOf, type Tried, type Weighed } from './tries';
import { WayBack } from './wayBack';
import { callsIn, roomFor, textIn, withoutOld, type DeskModel, type Said, type Block, type Talk, type Tool, type ToolCall, type Turn } from './talk';
import { Trail } from './trail';
import { openClock } from './waits';

export interface DeskLimits { /** Of the model, in dollars; pictures have a limit of their own (passes.ts). */ readonly usd: number; readonly ms: number; /** Answers of the model, where that is what was named to the person. */ readonly steps?: number }
export interface DeskTask extends DeskJob {
  readonly lists: string;
  readonly page: string;
  readonly model: DeskModel;
  readonly talk: Talk;
  readonly limits: DeskLimits;
  /** Measures what is handed over: in the app away from the window. */
  readonly eyes?: LookPort;
  /** One question to somebody who did not make it (freshEye.ts). The small model is asked each time; what it lets pass the large one sees, too, which finds twice as much for seventeen times the price. Without this the closer look of the road is taken. */
  readonly freshEye?: (page: string, said: readonly Said[], size: 'small' | 'large') => Promise<{ readonly text: string; readonly usd: number }>;
  /** Whether a later state is held against the one that stands before it takes its place; false turns it off. */
  readonly isCompared?: boolean;
  /** One more kind of work at the same desk (forAll.ts): its tools, what lies there from the start, and who takes a call first. Another call that comes back is done in place of the one that was made. */
  readonly beside?: { readonly tools?: readonly Tool[]; readonly first?: readonly Shown[]; readonly lies?: readonly { readonly name: string; readonly pixels: Pixels }[]; readonly call?: (call: ToolCall, desk: Desk) => Promise<DeskReply | ToolCall> };
  /** What stood on the desk when the first words of this wish were done; `onLeft` hands it out at the end. It holds pictures, so nobody keeps it who does not go on. */
  readonly before?: DeskLeft;
  /** What was asked and made before, and what stands of it, in words (stays.ts). */
  readonly stood?: string;
  readonly onLeft?: (left: DeskLeft) => void;
  /** What the road before found and why it did not end well, in words. */
  readonly handed?: string;
  /** What the owner was asked before and answered, each in a line: “Yes” alone says nothing. No rule reads it for a wish. */
  readonly talked?: string;
  /** Each turn in a line, for a record. */
  readonly onTurn?: (line: string) => void;
  /** What could be handed out if somebody stopped now. */
  readonly onStands?: (stands: Omit<Weighed, 'memory'> & { /** What stands on the desk with it, for the next wish. */ readonly left: () => DeskLeft }) => void;
  /** Milliseconds in which a person was asked something: that is no time of the work. */
  readonly waited?: () => number;
  /** Who goes on with all that was said when `model` cannot be had, as when a plan has no more of it. `onInstead` hears why. */
  readonly instead?: DeskModel;
  readonly onInstead?: (error: unknown) => void;
  /** Who goes on at the same desk once the first one is stuck: the same faults came back twice, or it gave up. */
  readonly stronger?: DeskModel;
  /** `stronger` goes on at the first sign (trail.ts), when an advisor would be asked, and not only later. */
  readonly isEarly?: boolean;
  /** `stronger` begins from what stands and what was tried (standing.ts), not from the whole conversation. Good for Opus over the signed-in command; Sonnet looked longer and cost more that way. */
  readonly isBriefed?: boolean;
  /** Somebody larger who only says the way when whoever leads is stuck (advice.ts). While it may still be asked, `stronger` waits. */
  readonly advisor?: Advisor;
}
export interface DeskEnd extends Weighed { readonly usd: number; readonly turns: number; /** It did not finish by itself. */ readonly isCutOff: boolean }

const viewOf = (at: string): object => ({ type: 'object', properties: { of: { type: 'string', description: 'A given photo or a kept picture, by its name.' }, at: { type: 'array', items: { type: 'number' }, description: `Only this place, enlarged: [left, top, right, bottom] ${at}. Without it the whole.` }, against: { type: 'string', description: 'Another one of the same size, such as the given photo: shows that, this and what differs.' }, line: { type: 'string', description: 'A kept mask or a thing cut out of it: its rim is drawn over the picture as a line, to see whether it runs where the thing ends.' }, strong: { type: 'boolean', description: 'With its contrast raised: shows a patch, a seam or a ring in a filled place that is too faint to notice.' } }, required: ['of'] });
const toolsWith = (view: object, /** What a picture in `finish` must have. */ handed: readonly string[], as: string): readonly Tool[] => [
  { name: 'run', description: 'Runs one JavaScript program over the photos and what is kept. It gives back what it printed, what it kept, or its mistake with the line.', input_schema: { type: 'object', properties: { program: { type: 'string', description: 'The body of an async function. The picture it returns is kept as `result`.' }, lines: { type: 'array', items: { type: 'number' }, description: 'Only when a program came before: [from, to], and `program` holds just what stands in place of these lines of it.' }, done: { type: 'string', description: 'What was done, for the owner, when this program does all of the wish: its result is measured, looked at by two who did not make it, and handed over at once.' }, look: { type: 'array', items: view, description: 'Up to six views, shown at once with the answer, such as the line of a new mask over the photo. What it kept as `result` is shown by itself, whole and in pieces.' } }, required: ['program'] } },
  { name: 'look', description: 'Shows given photos and kept pictures, whole or a place enlarged, or two of them against each other.', input_schema: { type: 'object', properties: { views: { type: 'array', items: view, description: 'Up to six.' } }, required: ['views'] } },
  { name: 'finish', description: 'Hands the finished pictures to the owner and ends the work. Without pictures it says that it cannot be done.', input_schema: { type: 'object', properties: { pictures: { type: 'array', items: { type: 'object', properties: { kept: { type: 'string', description: 'The name it is kept under.' }, as: { type: 'string', description: as } }, required: handed } }, say: { type: 'string', description: 'One or two plain sentences to the owner: what was done.' }, open: { type: 'string', description: 'A fault that one sees in the picture at 100 % and that you could not mend, honestly. Not what shows only enlarged further. Advice to the owner belongs in `say`. Empty when all is right.' } }, required: ['pictures', 'say'] } },
  { name: 'ask', description: 'Asks the owner one question that only they can answer, and ends the work until they do.', input_schema: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] } },
];
const AS = 'The name of its file, with .jpg or .png; .png where it is see-through.';
export const DESK_TOOLS = toolsWith(viewOf('in its own pixels'), ['kept', 'as'], AS);
/** Under front 4 a place counts as everywhere, and a picture that was saved has its name already. */
const DESK_TOOLS_4 = toolsWith(viewOf('as the ruler counts, which is the whole picture as you are shown it'), ['kept'], `${AS} Without it the name it was saved under.`);
export const deskTools = (front: Front = 3): readonly Tool[] => (front === 4 ? DESK_TOOLS_4 : DESK_TOOLS);

export const saidOf = (reply: DeskReply): Said[] => [...(reply.words ? [{ is: 'words', text: reply.words } as const] : []), ...reply.pictures.flatMap(({ pixels, shows }: Shown): Said[] => [{ is: 'words', text: shows }, { is: 'picture', pixels }])];
const MOST_TURNS = 80, EARLY = 0.7, LATE = 0.88, WORDLESS = 2;
/** What is not right goes back while so little of the money and time is used, and so often at most. */
const /** Looks by the large model, for one request, and up to which share of the money. */ MOST_STRICT = 2, /** Now that it is asked each time and not only when the small one lets something pass. */ MOST_STRICT_ALL = 4, STRICT_ROOM = 0.75, /** Up to here it may go back once more: what is left is enough for a mend and a look. */ ROOM = 0.75, /** From here on a fault that somebody saw is for the stronger one, for the first one has had its time. */ HALF = 0.5, MOST_BACK = 3, MOST_NO = 2, MOST_LOOKED_AT = 4, MOST_CLOSE = 4, /** What is not right, in the sentence about work that broke off. */ MOST_TOLD = 2, /** What the eyes are told of the checks by code. */ MOST_SAID = 4;
/** A state that was handed in, and whose name another picture has now. */
const GOOD = 'good';
const NO_CLOSE = { places: [], isPair: false, ground: null };
const plainName = (name: string): string => name.replace(/\.(?:png|jpe?g|webp|tiff?)$/iu, '');
const own = (name: string, ending: string): string => `${name.replace(/\.[^.]+$/u, '')}.${ending}`;
/** Whether something was kept for this photo: `result-mug`, `result_mug`, or as the kit calls it where a file name holds signs that no kept name takes. */
const isKeptFor = (photo: string, kept: string): boolean => { const of = kept.replace(/^result[-_ ]?/iu, '').toLowerCase(); return of !== '' && (own(photo, '').toLowerCase() === `${of}.` || resultOfPhoto(photo).toLowerCase() === kept.toLowerCase()); };

/** The desk with its four tools, whoever calls them: our own conversation (`takeDesk`), or a command that leads its own (the signed-in `claude`). */
export interface AtDesk {
  /** Hands out what stands here, to whoever goes on with it. */
  readonly left: (end: DeskEnd) => void;
  /** What stands in front of whoever begins. */
  readonly first: readonly Said[];
  readonly call: (call: ToolCall) => Promise<DeskReply | DeskEnd>;
  /** What to say about the money and time, when there is something to say; and that only `finish` is left. */
  readonly note: () => string;
  readonly isLast: () => boolean;
  /** Whoever leads does not get on: the same was sent back again, or it gave up once. */
  readonly isStuck: () => boolean;
  readonly pay: (usd: number) => { readonly usd: number; readonly turn: number };
  /** The best there is, for whoever is out of money, time or answers. */
  readonly best: () => DeskEnd | null;
  /** `why`: what the time went by with, where that was no work. */
  readonly nothing: (why?: string) => DeskEnd;
  /** What was tried, and the signs that it goes round in a circle. */
  readonly trail: Trail;
  /** What stands, as an advisor gets it; kept under a name of its own when another picture has its name now. */
  readonly standing: () => Omit<Standing, 'question' | 'sign'>;
  /** The larger one has its turn now, or cannot be had. */
  readonly takenOver: () => void;
  /** Somebody was asked beside the work: paid from the same money, no step of it. `isEnd`: it may end now with nothing in hand. */
  readonly advised: (usd: number, isEnd: boolean) => void;
}
export async function atDesk(task: Omit<DeskTask, 'model' | 'page' | 'talk'>): Promise<AtDesk> {
  const { eyes = lookHere, files, freshEye, handed = '', limits, lists, memory, onStands, onTurn, photo, signal, talked = '', wish } = task;
  // Whoever is asked by a photo tool or looks at the end is paid from the same money.
  const ask = askInLanes(async (one, stop) => { const got = await task.ports.ask(one, stop); usd += got.usd; return got; }, task.ports.asks), small = eyesOf(ask, signal), large = eyesOf(ask, signal, 'large');
  const desk = new Desk({ ...task, ports: { ...task.ports, ask } }, task.before), from = Date.now(), photos = files.filter(isPicture), wayBack = new WayBack(desk);
  let usd = 0, count = 0, backs = 0, noes = 0, isWarned = false, isLast = false;
  const trail = new Trail();
  /** Somebody larger waits for the first sign, so nothing goes out with a fault that was seen before it had its turn. */
  let isWaitedFor = task.stronger !== undefined && task.isEarly === true;
  /** All that was handed in to be finished, for the best of it. */
  const tried: Tried[] = [];
  /** What was handed in and is being looked at: whoever stops now still gets it. */
  let atLook: Tried | null = null;
  /** What was sent back last, as it was then, with its names and words. */
  let sentTried: Tried | null = null, strict = 0, wasAsked = false, /** The last one came back for nothing but its own words, and nobody had looked. */ isOwnBack = false, sent: readonly { readonly what: unknown; readonly as: string }[] = [], sentWords = '', seenBacks = 0, /** It went back once for nothing but its own remark: that is enough. */ wasOwnWord = false;
  /** Saved for the owner and not handed in: named once each. */
  const toldSaved = new Set<string>();
  const share = (): number => Math.max(usd / limits.usd, (Date.now() - from - (task.waited?.() ?? 0)) / limits.ms, limits.steps ? count / limits.steps : 0);

  /** The kept pictures as files. */
  const resultsOf = (pictures: readonly { readonly kept: string; readonly as: string }[]): ProgramBoxResult[] => {
    const taken: string[] = [...files];
    return pictures.map(({ as, kept }): ProgramBoxResult => {
      const name = desk.pictures.has(kept) ? kept : kept.replace(/\.(?:png|jpe?g|webp|tiff?)$/iu, ''), one = desk.pictures.get(name), other = desk.others.get(kept);
      if (!one) { if (other) return other; throw new Error(`Nothing is kept as “${kept}”. Kept: ${desk.list()}.`); }
      let called = resultName(as) ?? own(photos[0] ?? 'picture', 'png');
      if (!/\.(?:png|jpe?g|webp|tiff?)$/iu.test(called)) called = own(called, 'png');
      for (let n = 1; findName(taken, called) !== undefined; n += 1) called = called.replace(/(?:-new(?:-\d+)?)?(\.[^.]+)$/u, `-new${n > 1 ? `-${n.toString()}` : ''}$1`);
      taken.push(called);
      const bytes = new Uint8Array(one.pixels.data);
      if (/\.jpe?g$/iu.test(called)) for (let at = 0; at < bytes.length; at += 4) { const a = bytes[at + 3]! / 255; if (a < 1) { for (let c = 0; c < 3; c += 1) bytes[at + c] = 255 - (255 - bytes[at + c]!) * a; bytes[at + 3] = 255; } }
      const result: ProgramBoxResult = { kind: 'picture', name: called, width: one.pixels.width, height: one.pixels.height, quality: one.facts.quality ?? null, ...(one.laid ? { laid: one.laid } : {}), bytes };
      wayBack.remember(result, one.facts);
      return result;
    });
  };
  const outcomeOf = (results: readonly ProgramBoxResult[], did: ProgramBoxAnswer['did'], say: string): ProgramBoxOutcome => ({ results, printed: '', answer: { did, say, value: null } });
  const endOf = ({ looks, measures = [], open, outcome, told }: Tried, isCutOff = false, isUnseen = false): DeskEnd => ({
    program: desk.programs.join('\n\n// ---\n\n'), outcome, doubts: [...told, ...(open ? [open] : []), ...measures], looks, memory, usd, turns: count, isCutOff, against: weightOf({ looks, told }), ...(isUnseen ? { isUnseen: true as const } : {}),
  });
  const wordsOnly = (did: 'ask' | 'refuse', say: string, isCutOff = false): DeskEnd => endOf({ outcome: outcomeOf([], did, say), looks: [], told: [], open: '' }, isCutOff);
  /** A result without a name of its own, also the fourth try of it, is called as its photo, and is a PNG when one sees through it. */
  const nameFor = (kept: string): string => {
    const before = wayBack.fileOf(kept) ?? desk.savedAs(kept);
    if (before !== undefined) return before;
    const of = kept.replace(/^result[-_ ]?/iu, '').toLowerCase(), photo = of ? photos.find((one) => isKeptFor(one, kept)) ?? (photos.length === 1 && /^\d+$/u.test(of) ? photos[0] : undefined) : photos[0], data = desk.pictures.get(kept)?.pixels.data;
    if (photo === undefined || !data) return kept;
    for (let at = 3; at < data.length; at += 4) if (data[at]! < 255) return own(photo, 'png');
    return photo;
  };
  /** What the model marked as the best so far. After Stop the card itself says that it ended early. */
  const standing = (): DeskEnd | null => {
    const all = [...desk.pictures].flatMap(([name, { facts }]) => (/^result(?:$|[-_ ]|\d)/iu.test(name) && !facts.isMask && desk.pictures.get(name) !== task.before?.pictures.get(name) ? [name] : [])), isOf = (name: string): boolean => photos.some((one) => isKeptFor(one, name));
    // One for each photo; else `result` itself; else what the last program called so: numbers behind it are tries of one picture.
    const each = all.filter(isOf), alone = all.find((name) => name.toLowerCase() === 'result'), tries = all.filter((name) => /\d$/u.test(name)), names = each.length ? each : alone ? [alone] : [...all.filter((name) => !tries.includes(name)), ...tries.slice(-1)];
    // What was saved for the owner is theirs also when the work breaks off, beside a result that has no file yet.
    const saved = desk.saved().filter((name) => desk.pictures.get(name) !== task.before?.pictures.get(name));
    if (!names.length && !saved.length) return null;
    const pictures = [...saved.map((name) => ({ kept: name, as: desk.savedAs(name)! })), ...names.filter((name) => !saved.includes(name)).map((name) => { const of = name.replace(/^result[-_ ]?/iu, ''); return { kept: name, as: own(photos.find((one) => isKeptFor(one, name)) ?? (of || (photos[0] ?? 'picture')), 'png') }; })];
    const outcome = outcomeOf(resultsOf(pictures), 'done', '');
    return endOf({ outcome, looks: outcome.results.map(({ name }) => ({ name, doubts: null, close: NO_CLOSE })), told: [], open: 'The work was ended before it was finished, so nobody has checked this state to its end.' }, true, true);
  };

  /** What stands for whoever stops now, only when there is something. */
  const tell = (): void => { const stands = bestThere(); if (stands) onStands?.({ ...stands, left: () => leftOf(stands) }); };
  const leftOf = ({ outcome }: Pick<DeskEnd, 'outcome'>): DeskLeft => { const out = outcome.results.find((one) => one.kind === 'picture'); return desk.left(out?.kind === 'picture' ? { width: out.width, height: out.height, data: new Uint8ClampedArray(out.bytes) } : null); };
  const bestThere = (): DeskEnd | null => { const best = bestOf(atLook ? [...tried, atLook] : tried); return best ? { ...endOf(best, true, best === atLook), ...(best === atLook ? { isHandedIn: true as const } : {}) } : standing(); };
  /** The best there is, with what is missing: whoever gets it did not end it, and its own words were for a finished one. */
  const brokenOff = (): DeskEnd | null => {
    const end = bestThere();
    if (!end) return null;
    const missing = notMadeYet(wish, files, end.outcome), seen = [...end.looks.flatMap(({ doubts }) => (doubts ?? []).filter(({ isFaint, isSlight }) => !isFaint && !isSlight).map(({ why }) => why)), ...(end.isUnseen && !end.isHandedIn ? [] : end.doubts.filter((one) => !isMeasured(one)))];
    if (!missing.length && !seen.length && !end.isUnseen) return end;
    const say = ['This is not finished yet: the work broke off in the middle.', missing.length ? `There is no picture yet of ${missing.join(', ')}.` : '', seen.length ? `Not right yet: ${seen.slice(0, MOST_TOLD).map((why) => why.trim().replace(/[.!]$/u, '')).join('; ')}.` : '', end.isUnseen ? 'Nobody has checked it.' : '', 'Go on?'].filter(Boolean).join(' ');
    return { ...end, outcome: { ...end.outcome, answer: { did: 'done', value: null, ...end.outcome.answer, say } } };
  };
  const lookFresh = async (one: Finished, eye: NonNullable<DeskTask['freshEye']>, size: 'small' | 'large'): Promise<{ readonly looked: Looked }> => {
    const { read, said, takenBack } = eyeAsk(wish, one, checkedSaid);
    // Without an answer nobody has looked: the result is not lost with it.
    const text = await eye(EYE_PAGE, said, size).then((got) => { usd += got.usd; return got.text; }, (error: unknown) => { if (signal.aborted || isOver(error)) throw error; if (!(error instanceof NoAnswer)) onTurn?.(`  nobody looked: ${error instanceof Error ? error.message : String(error)}`); return ''; });
    return { looked: { name: one.name, doubts: read(text), close: NO_CLOSE, answered: takenBack(text) } };
  };
  const pixelsOf = (name: string | undefined, { outcome }: Tried): Pixels | null => { const got = outcome.results.find((one) => one.kind === 'picture' && one.name === name); return got?.kind === 'picture' ? { width: got.width, height: got.height, data: new Uint8ClampedArray(got.bytes.buffer as ArrayBuffer, got.bytes.byteOffset, got.bytes.byteLength) } : null; };
  /** Small places that an eye named count when they are measured there, or seen there from close by (trueFaults.ts). */
  const onlyTrue = async (one: Finished, doubts: readonly Doubt[], eye: NonNullable<DeskTask['freshEye']>): Promise<{ readonly doubts: readonly Doubt[]; readonly answered: readonly Answered[] }> => {
    const got = await trueFaults({ wish, one, doubts, eye, checked: checkedSaid }).catch((error: unknown) => { if (signal.aborted || isOver(error)) throw error; return { doubts, answered: [], usd: 0 }; });
    usd += got.usd;
    if (got.answered.length) onTurn?.(`  taken back from close by: ${got.answered.map(({ instead, why }) => `${why} INSTEAD: ${instead}`).join(' | ').slice(0, 900)}`);
    return got;
  };
  /** What is left at the places that were sent back, when nothing else changed since; null when it has to be looked at whole. */
  const onlyMended = async (one: Finished): Promise<Awaited<ReturnType<typeof onlyTrue>> | null> => {
    const back = sentTried, doubts = back && hasOnlySmall(back) ? back.looks.find(({ name }) => name === one.name)?.doubts ?? [] : [], was = back && pixelsOf(one.name, back);
    if (!freshEye || !onStands || !doubts.length || !was || !isOnlyThere(was, one.now, doubts.map(({ place }) => place!.box))) return null;
    mendedOnly.add(one.name);
    return onlyTrue(one, doubts.map((doubt) => ({ ...doubt, place: placeNow(doubt.place!, one.now) })), freshEye);
  };
  const mendedOnly = new Set<string>(), /** What code sent back in this work. */ heldBack = new Set<string>();
  let checkedSaid = '';
  /** For all who look: they do not ask for what code has just held back, and name no second time what it found. */
  const checkedNow = (program: string, faults: readonly string[]): string => {
    const left = leftOutSaid(wish, program), before = [...heldBack].filter((why) => !faults.includes(why)).slice(-MOST_SAID);
    return [left, before.length ? `An earlier try was sent back for this, so never ask for it to be so again: ${before.join(' ')}` : '', faults.length ? `Found already, so do not name it: ${faults.slice(0, MOST_SAID).join(' ')}` : ''].filter(Boolean).map((one) => `Checked by a program: ${one}`).join('\n');
  };
  /** What speaks against it beside the one that stands: a mend can spoil what was good, and nobody names a fault. */
  const worseThan = async (later: Tried, finished: readonly Finished[]): Promise<string | null> => {
    const standing = bestOf(tried);
    if (standing && losesGood(later, standing, files)) return 'Good pictures that you handed in before are missing now, and no name says whose place these take. What was handed in before stands for now. Hand in all pictures together, each named after its photo.';
    if (!freshEye || task.isCompared === false || !standing || !isClose(later, standing)) return null;
    // Those that are new: one that was handed in again as it was needs nobody's eye. A name may have another ending now.
    const older = standing.outcome.results.filter(({ kind }) => kind === 'picture'), pairs = finished.flatMap((whole) => {
      const is = pixelsOf(whole.name, later), was = pixelsOf(olderOf(whole.name, finished, older, files, { now: later.outcome.results, old: standing.outcome.results })?.name, standing);
      return is && was && !(is.width === was.width && is.data.length === was.data.length && is.data.every((one, at) => one === was.data[at])) ? [{ whole, is, was }] : [];
    });
    for (const { is, was, whole } of pairs.slice(0, MOST_STRICT)) {
      const got = await isLaterBetter({ wish, before: whole.before ?? whole.given ?? null, standing: was, later: is, eye: freshEye, signal, checked: checkedSaid }).catch((error: unknown): LaterBetter => { if (signal.aborted || isOver(error)) throw error; return { better: null, usd: 0, why: String(error) }; });
      usd += got.usd;
      onTurn?.(`  held against the one before: ${got.better === null ? 'not compared' : got.better ? 'better' : 'not better'}. ${got.why}`);
      if (got.better === false) return `Somebody held it against the one you handed in before and would keep that one: ${got.why}`;
    }
    return null;
  };
  /** Hands over, or says once what a script found. */
  const finish = async (input: unknown, isBlind = false): Promise<DeskReply | DeskEnd> => {
    const { open = '', pictures = [], say = '' } = isRecord(input) ? input : {}, listed = Array.isArray(pictures) ? pictures as unknown[] : pictures ? [pictures] : [], words = typeof say === 'string' ? say.trim() : '', left = typeof open === 'string' && !/^(?:none|no|n\/a|[-–—]|nothing(?: is)?(?: left)?(?: open)?)?[.!]?$/iu.test(open.trim()) ? open.trim() : '';
    let wanted = listed.flatMap((one) => { const kept = typeof one === 'string' ? one : isRecord(one) ? [one.kept, one.name, one.of, one.picture].find((name) => typeof name === 'string') : undefined; return typeof kept === 'string' ? [{ kept: desk.keptName(kept) ?? kept, as: isRecord(one) && typeof one.as === 'string' && !/^result[-_ ]?\d*(?:\.|$)/iu.test(one.as) ? one.as : nameFor(desk.keptName(kept) ?? kept) }] : []; });
    if (wanted.length < listed.length) return { words: 'Not handed over: `pictures` cannot be read. It is a list with one {"kept": "result", "as": "mug.jpg"} for each picture.', pictures: [], isError: true };
    // In the last answer what is there goes out, also when another name is wrong.
    const isThere = ({ kept }: { readonly kept: string }): boolean => desk.pictures.has(kept) || desk.others.has(kept);
    if (isLast && wanted.some(isThere)) wanted = wanted.filter(isThere);
    if (!wanted.length) {
      if (!isLast && desk.programs.length > 0 && noes < MOST_NO && share() < ROOM) { noes += 1; trail.gaveUp([words, left].filter(Boolean).join(' ')); return { words: `Only ${Math.round(share() * 100).toString()} % of the money and time is used. If something is missing that only the owner has, use \`ask\`; if what they want written is not true, call finish again. But if only a command refused, it is not over: take the best outline or state there is and mend it, or do that part in a different way than before. For a cut that is refused: \`find([left, top, right, bottom])\` finds a thing by a box around it, \`find([x, y])\` by a spot on it, and \`.rim(3)\` lays its rim along the edge.`, pictures: [], isError: true }; }
      return wordsOnly('refuse', [words, left].filter(Boolean).join(' ') || 'It could not be done with what was given.');
    }
    // What a program saved is for the owner: it is left out on purpose, or not at all.
    const leftOut = isLast ? [] : desk.saved().filter((name) => !toldSaved.has(name) && !wanted.some(({ kept }) => plainName(kept) === name));
    if (leftOut.length) { for (const name of leftOut) toldSaved.add(name); return { words: `Not handed over yet: ${leftOut.map((name) => desk.savedAs(name)!).join(', ')} ${leftOut.length > 1 ? 'were' : 'was'} saved for the owner, too, and ${leftOut.length > 1 ? 'are' : 'is'} not among these. Hand in all pictures that belong to the end together. If you leave one out on purpose, call finish again as you did.`, pictures: [], isError: true }; }
    let results: ProgramBoxResult[];
    try { results = resultsOf(wanted); } catch (error) { return { words: (error as Error).message, pictures: [], isError: true }; }
    for (const { kept } of wanted) toldSaved.add(plainName(kept));
    const unseen = wanted.filter(({ kept }) => desk.pictures.get(plainName(kept))?.isSeen === false);
    if (unseen.length && !isLast && !isBlind) return { words: `Not handed over: nobody has looked at ${unseen.map(({ kept }) => kept).join(', ')} as it is now. Look at it whole and at the place that was worked on.`, pictures: [], isError: true };
    const now = wanted.map(({ kept }, n) => ({ what: desk.pictures.get(plainName(kept)) ?? desk.others.get(kept), as: results[n]!.name })), last = sentTried, isSame = now.length === sent.length && now.every(({ as, what }, n) => what === sent[n]!.what && as === sent[n]!.as);
    if (isSame && last && `${words}\n${left}` !== sentWords) {
      // It looked again and says something else of it: that is its answer, and it goes out with it. What the eye saw stays beside it.
      const again: Tried = { ...last, outcome: outcomeOf(last.outcome.results, 'done', words), open: left };
      tried.push(again);
      return endOf(bestOf(tried)!);
    }
    const stood = bestOf(tried);
    if (stood && wayBack.isWhatStands(now.map(({ what }) => what), stood)) {
      tried.push({ ...stood, outcome: outcomeOf(stood.outcome.results, 'done', words), open: left });
      return endOf(bestOf(tried)!);
    }
    if (isSame && !isLast && !isOwnBack && backs < MOST_BACK && share() < ROOM) { backs += 1; return { words: 'This is the very picture that was sent back, with nothing changed. Look at the places that were named, enlarged, and mend at least one of them: the outline there anew by color or along a line, the place filled from beside it, or that part from an earlier state. Only when you have looked and it is not true, call finish again and say so in `open`.', pictures: [], isError: true }; }
    // Looked at already, and nobody pays for that twice.
    const standsAlready = isSame ? bestOf(tried) : undefined;
    if (standsAlready) return endOf(standsAlready);
    // One that was handed in before with others, and now without them: what was right stays with it, and of the rest it is asked once.
    // What belongs to a photo that is not among them now stands (askRoad/whatStands.ts).
    const before = bestOf(tried), all = besideOthers<Tried>({ outcome: outcomeOf(results, 'done', words), looks: [], told: [], open: left }, before, files).outcome, fewer = before ? before.outcome.results.length - all.results.length : 0, missing = before && fewer > 0 ? before.outcome.results.filter(({ name }) => !all.results.some((one) => one.name === name)).slice(0, fewer) : [], isClean = ({ name }: ProgramBoxResult): boolean => before!.looks.some((one) => one.name === name && one.doubts?.length === 0), others = all.results.slice(results.length), carried = [...others, ...missing.filter(isClean)], saidOfAll = all.answer?.say ?? words, looksBefore = before?.looks.filter(({ name }) => carried.some((one) => one.name === name)) ?? [];
    if (![...others, ...missing].every(isClean) && !wasAsked && !isLast) { wasAsked = true; return { words: `Before, you handed in ${[...others, ...missing].map(({ name }) => name).join(', ')} as well. Hand in all pictures that belong to the end together. If you leave one out on purpose, call finish again as you did.`, pictures: [], isError: true }; }
    atLook = { outcome: outcomeOf([...results, ...carried], 'done', saidOfAll), looks: [...results.map(({ name }) => ({ name, doubts: null, close: NO_CLOSE })), ...looksBefore], told: [], open: left };
    tell();
    const writes = desk.programsOf(wanted.map(({ kept }) => plainName(kept))), checked = await faultsIn(outcomeOf(results, 'done', saidOfAll), { wish, files, photo, lists, memory, things: found?.things ?? [], carried, program: writes, programs: desk.programs.join('\n'), compare: (...all) => eyes.compare(all, signal) }).catch((error: unknown) => { if (signal.aborted || isOver(error)) throw error; onTurn?.(`  nothing was measured: ${error instanceof Error ? error.message : String(error)}`); return null; }), given = checked?.given ?? [];
    // What is as it was, or empty, does not go out; the others do.
    const out = new Set((checked?.faults ?? []).flatMap((one) => (one.never ? [one.name] : []))), faults = (checked?.faults ?? []).map((one) => (results.length > 1 && one.name ? { ...one, why: `${one.name}: ${one.why}` } : one)), finished = (checked?.finished ?? []).filter(({ name }) => !out.has(name)), never = out.size && results.every(({ name }) => out.has(name)) ? faults.find((one) => one.never) : undefined;
    // The same one when all of it goes on: what the person sees already is this very outcome.
    const outcome = out.size ? outcomeOf([...results.filter(({ name }) => !out.has(name)), ...carried], 'done', saidOfAll) : atLook.outcome, canGoBack = !isLast && backs < MOST_BACK && share() < ROOM;
    // Two look at once, a small one and a large one that finds twice as much: one after the other costs the owner more time than the small one saves. Where both name a place, the large one's words stand.
    const isStrict = freshEye !== undefined && !faults.length && finished.length <= MOST_STRICT && strict < MOST_STRICT_ALL && share() < STRICT_ROOM;
    if (isStrict && !never) strict += finished.length;
    checkedSaid = checkedNow(writes, faults.map(({ why }) => why));
    const lookedAt = never ? [] : await Promise.all(finished.slice(0, MOST_LOOKED_AT).map(async (one) => {
      if (!freshEye) return eyes.over({ wish, one, known: [one.known, one.besides].filter(Boolean).join('\n'), pictures: finished.length, given, canMend: false }, small, large, signal);
      // The person sees it already. After a mend at the named places alone only those are looked at again, from close by.
      const mended = await onlyMended(one);
      if (mended) return { looked: { name: one.name, ...mended, close: NO_CLOSE } };
      const [first, second] = await Promise.all([lookFresh(one, freshEye, 'small'), ...(isStrict ? [lookFresh(one, freshEye, 'large')] : [])]), mine = first!.looked.doubts, more = second?.looked.doubts ?? null;
      const named = more ? [...more, ...(mine ?? []).filter((doubt) => !more.some((other) => isSamePlace(other, doubt)))] : mine;
      const { answered, doubts } = named ? await onlyTrue(one, named, freshEye) : { answered: [], doubts: null };
      return { looked: { ...first!.looked, doubts, answered: [...first!.looked.answered ?? [], ...second?.looked.answered ?? [], ...answered] } };
    }));
    const looked = desk.counted === 'own' ? lookedAt : lookedAt.map((got, n) => ({ ...got, looked: { ...got.looked, doubts: got.looked.doubts && sized(got.looked.doubts, finished[n]!.now) } }));
    // Whoever made it has not seen it either, and nobody answered: then it is shown before it goes out.
    if (isBlind && canGoBack && looked.some(({ looked: { doubts } }) => doubts === null)) { atLook = null; return { words: 'Nobody else could look at it just now. Look at it yourself, and call finish when it is right.', pictures: [], isError: true }; }
    // What a script found stands under its picture, with what was seen of it.
    const looks = [...(checked ? [] : results.map(({ name }): Looked => ({ name, doubts: null, close: NO_CLOSE }))), ...looksBefore, ...looked.map(({ looked: one }): Looked => ({ ...one, doubts: ((more: Doubt[]) => (one.doubts === null && !more.length ? null : [...more, ...(one.doubts ?? [])]))([...faults.filter(({ name }) => name === one.name).map(({ why }) => ({ place: null, why })), ...(one.doubts === null ? checked?.measured ?? [] : []).filter(({ name }) => name === one.name).map(({ why }) => ({ place: null, why: `${why} ${NOBODY_SAID}`, isSlight: true as const }))]) }))], ofNone = faults.filter(({ name }) => !looks.some((one) => one.name === name)).map(({ why }) => why);
    const placeText = (one: Doubt): string => toldDoubt(one, desk.counted), seen = looked.flatMap(({ looked: { doubts, name } }) => (doubts ?? []).map((one) => ({ name, one }))), told: Doubt[] = [...faults.map(({ why }) => ({ place: null, why })), ...seen.map(({ one }) => one), ...(left ? [{ place: null, why: left }] : [])];
    onTurn?.(`  handed in: ${told.map((one) => `${placeText(one)} ${one.why}`.trim()).join(' | ').slice(0, 900) || 'nothing found'}`);
    // Where no look spoke the person is told what code knows, whatever they asked.
    const measures = looked.flatMap(({ looked: { doubts } }, n) => (doubts === null ? [measuredIn(finished[n]!.now, finished[n]!.before)] : [])), one: Tried = { outcome, looks, told: ofNone, open: left, ...(measures.length ? { measures } : {}) }, worse = never || (finished.length > 0 && finished.every(({ name }) => mendedOnly.has(name))) ? null : await worseThan(one, finished);
    if (worse) { told.push({ place: null, why: worse }); seen.push({ name: finished[0]?.name ?? '', one: { place: null, why: worse } }); }
    const isOwnWord = !faults.length && !seen.length;
    const mine: Tried = worse ? { ...one, isWorse: true } : one;
    if (!never) tried.push(mine);
    atLook = null;
    // The person waits for the end of it: a spot is mended here, in a moment, before anybody writes a program for it.
    const photoOf = (name: string): string | undefined => (photos.length === 1 ? photos[0] : photos.find((of) => [own(of, ''), own(of, '').replace(/\.$/u, '-new.')].some((base) => base.toLowerCase() === own(name, '').toLowerCase()))), clean = freshEye && onStands && !never && !left && !worse && seen.length && hasOnlySmall(mine) && share() < STRICT_ROOM ? await mendHere({ desk, tried: mine, finished, resultsOf, say: onTurn, look: async (one, doubts) => (await onlyTrue(one, doubts, freshEye)).doubts, from: (name) => { const kept = wanted[results.findIndex((was) => was.name === name)]?.kept, photo = photoOf(name); return kept === undefined || photo === undefined ? null : { kept, photo }; } }) : null;
    if (clean) { tried.push(clean); return endOf(clean); }
    // It has a remark, and whoever looked at it whole and close found nothing: it goes out with the remark. Another round made none of these better.
    const isPassed = isOwnWord && looked.length > 0 && looked.every(({ looked: { doubts } }) => doubts !== null);
    // The person has it on the screen already. A small fault is mended once; what is left of it then goes out named, for they can say what is still to be mended.
    const isNoGain = !isWaitedFor && onStands !== undefined && seenBacks > 0 && !never && stood !== undefined && !isOwnWord && hasOnlySmall(mine) && hasOnlySmall(stood);
    if (told.length && canGoBack && !isPassed && !isNoGain && !(isOwnWord && wasOwnWord)) {
      for (const { why } of faults) heldBack.add(why);
      backs += 1; sent = now; sentTried = never ? null : mine; sentWords = `${words}\n${left}`; wasOwnWord ||= isOwnWord; isOwnBack = isOwnWord;
      if (!isOwnWord) { seenBacks += 1; trail.back([...seen.map(({ one: doubt }) => doubt), ...faults.map(({ why }) => ({ place: null, why }))], worse !== null); }
      tell();
      const close = seen.flatMap(({ name, one }) => (one.place ? [{ pixels: pairOf(one.place), shows: `${name}, inside ${placeText(one)}: ${one.why}` }] : [])).slice(0, MOST_CLOSE);
      // A remark is not always a fault: whoever mends what is right makes it worse.
      if (isOwnBack) return { pictures: [], isError: true, words: `Not handed over yet. Nothing was found against it but what you say yourself: ${left}\nIs that a fault in the picture, and is there another way to mend it? Then mend it there and nowhere else, starting from this state. If it lies in the photo itself, or is advice to the owner, change nothing: put it into \`say\`, leave \`open\` empty and call finish again with the same picture.` };
      const stands = bestOf(tried)!, back = stands === mine || never || losesGood(one, stands, files) ? '' : wayBack.words(tried, stands, one, Boolean(worse));
      return { pictures: close, isError: true, words: `Not handed over yet.${faults.length ? `\nA program checked it:\n${faults.map(({ at, hint, name, why }) => { const on = finished.find((one) => one.name === name)?.now ?? finished[0]?.now; return `- ${at && (on ?? desk.counted === 'own') ? `Inside ${toldPlace(at, on ?? { width: 0, height: 0 }, desk.counted)}: ` : ''}${why}${hint ? ` ${hint}` : ''}`; }).join('\n')}` : ''}${seen.length ? `\nSomebody who did not make it looked at it, whole and close, and says the owner would send it back:\n${seen.map(({ name, one }) => `- ${name}${one.place ? `, inside ${placeText(one)}` : ''}: ${one.why}${one.hint ? ` ${one.hint}` : ''}`).join('\n')}` : ''}${left ? `\nAnd you say yourself: ${left}` : ''}\nThere is money and time left. ${back || 'Look at these places yourself, at 100 % beside the photo. What one sees there, mend there and nowhere else, all of it in one program, starting from this state; when that failed before, take another way. What one does not see so, or what they asked for, leave, and call finish again.'}` };
    }
    if (!tried.length) return wordsOnly('refuse', `It was not done, and your photo is as it was. ${never!.why}`);
    // A mend can make it worse: the one with the least against it goes out, and of two alike the later one.
    return endOf(bestOf(tried)!);
  };

  const doCall = async (asked: ToolCall): Promise<DeskReply | DeskEnd> => {
    const own = isLast && asked.name !== 'finish' ? asked : await task.beside?.call?.(asked, desk) ?? asked;
    if ('words' in own) { tell(); return own; }
    const { input, name } = own;
    if (isLast && name !== 'finish') return { words: 'Nothing is left for that. Call finish now with the best you have, and say in `open` what is not right.', pictures: [], isError: true };
    const given = isRecord(input) ? input : {};
    if (name === 'run') {
      if (typeof given.program !== 'string' || !given.program.trim()) return { words: 'run needs a program.', pictures: [], isError: true };
      const text = unfenced(given.program), lines = given.lines, last = desk.programs.at(-1);
      let program = text;
      if (lines !== undefined && lines !== null) {
        const all = last?.split('\n') ?? [], [from, to = from] = (Array.isArray(lines) ? lines as unknown[] : [lines]).map(Number) as [number, number?];
        if (!last || !Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to! < from - 1 || from > all.length + 1) return { words: `\`lines\` is [from, to] in the last program, which has ${all.length.toString()} lines.`, pictures: [], isError: true };
        program = [...all.slice(0, from - 1), text, ...all.slice(to)].join('\n');
      }
      let ran = await desk.run(program);
      const once = ran.isError ? withoutTwice(program, ran.words) : null;
      // Nothing of it ran, so it is no second run, and only the one that did is a program of this work.
      if (once?.names.length) { desk.programs.pop(); ({ program } = once); const now = await desk.run(program); ran = { ...now, words: `${once.names.map((name) => `\`${name}\``).join(', ')} stood in it twice; the later one was taken as its new value, and nothing behind a \`return\` runs.\n${now.words}` }; }
      trail.ran(program, ran.words, ran.isError === true);
      // The words of a program mean what the tools of the same meaning do: `ask` asks, `refuse` ends without pictures, `say` hands in what it made, and nothing gets past the look.
      const { answer } = ran, madeNow = answer && desk.madeResults();
      if (answer && answer.did !== 'done') {
        if (madeNow!.length) return { ...ran, isError: true, words: `${ran.words}\nIt made something for the owner and also ${answer.did === 'ask' ? 'asks them a question: that ends the work, and nothing is handed over with it' : 'says that it cannot be done'}. So neither was done. Hand in what is good, or ${answer.did === 'ask' ? 'ask' : 'refuse'} in a program that makes nothing.` };
        if (answer.did === 'ask') return wordsOnly('ask', answer.say);
        const end = await finish({ pictures: [], say: answer.say });
        return 'outcome' in end ? end : { ...end, words: `${ran.words}\n${end.words}` };
      }
      const said = (typeof given.done === 'string' ? given.done.trim() : '') || (answer?.say.trim() ?? ''), results = said && !ran.isError ? desk.madeResults() : [];
      if (results.length) {
        tell();
        onTurn?.(`  run: ${ran.words.replace(/\s+/gu, ' ').slice(0, 300)}`);
        const end = await finish({ pictures: results.map((kept) => ({ kept })), say: said }, true);
        if ('outcome' in end) return end;
        return { ...end, words: `${ran.words}\n${end.words}`, pictures: [...(await desk.lookAtMade(null)).slice(0, end.pictures.length ? 1 : undefined), ...end.pictures] };
      }
      const wantsLook = Array.isArray(given.look) ? given.look.length > 0 : Boolean(given.look), views = wantsLook ? await desk.look(given.look) : null, made = await desk.lookAtMade(given.look);
      tell();
      return { ...ran, words: [ran.words, answer ? `It says to the owner: “${answer.say}” But it made no picture to hand in with that, so nothing was handed over.` : '', views?.words].filter(Boolean).join('\n'), pictures: [...views?.pictures ?? [], ...made] };
    }
    if (name === 'look') return desk.look(given.views ?? given);
    if (name === 'finish') return finish(given);
    if (name === 'ask' && typeof given.question === 'string' && given.question.trim()) return wordsOnly('ask', given.question.trim());
    return { words: `There is no tool “${name}”.`, pictures: [], isError: true };
  };

  for (const { name, pixels } of task.beside?.lies ?? []) desk.lay(name, pixels);
  const [first, found] = await Promise.all([desk.first(), desk.find()]);
  const begins: readonly Said[] = [
      ...(task.beside?.first ?? []).flatMap(({ pixels, shows }): Said[] => [{ is: 'words', text: shows }, { is: 'picture', pixels }]),
      ...first.flatMap(({ pixels, shows }): Said[] => [{ is: 'words', text: shows }, { is: 'picture', pixels }]),
      ...(found ? [{ is: 'words', text: found.shown.shows }, { is: 'picture', pixels: found.shown.pixels }] satisfies Said[] : []),
      { is: 'words', text: [`Given: ${files.join(', ')}.${photos.length > first.length ? ` Only ${first.length.toString()} are shown here.` : ''}`, found ? `Found in it already, ready to use:\n${found.words}` : '', desk.searchTrouble, lists ? `The lists among them:\n${lists}` : '', task.stood ?? '', handed ? `Somebody tried it with one program before you, and it did not end well. What they found:\n${handed}` : '', `You have about ${Math.max(1, Math.round(limits.ms / 60_000)).toString()} minutes.`, `The owner's words: ${wish}`, talked ? `What was said between you and the owner, in turn:\n${talked}` : ''].filter(Boolean).join('\n\n') },
  ];
  return {
    first: begins,
    trail,
    takenOver: () => { isWaitedFor = false; },
    advised: (more, isEnd) => { usd += more; if (isEnd) noes = MOST_NO; trail.helped(); },
    standing: () => {
      const best = bestOf(tried), made = best?.outcome.results.find(({ kind }) => kind === 'picture'), pixels: Pixels | null = made?.kind === 'picture' ? { width: made.width, height: made.height, data: new Uint8ClampedArray(made.bytes) } : desk.pictures.get('result')?.pixels ?? null;
      const doubts = best ? [...best.looks.flatMap((one) => one.doubts ?? []), ...best.told.map((why) => ({ place: null, why }))] : [], isIt = (one: Pixels): boolean => one.width === pixels!.width && one.data.length === pixels!.data.length && one.data.every((value, at) => value === pixels!.data[at]);
      const name = pixels ? [...desk.pictures].find(([, one]) => isIt(one.pixels))?.[0] ?? GOOD : GOOD;
      if (pixels && !desk.pictures.has(name)) desk.lay(name, pixels);
      return { first: begins, counted: desk.counted, kept: desk.list(), tried: trail.lines(), state: pixels ? { name, shown: { pixels: ruled(pixels, placeOf(null, pixels), VIEW_EDGE, undefined, false, undefined, desk.counted), shows: 'the whole' }, doubts, ...(best ? {} : { isTried: true as const }) } : null };
    },
    call: async (call) => { const reply = await doCall(call); if (!('outcome' in reply)) onTurn?.(`  ${call.name}: ${reply.words.replace(/\s+/gu, ' ').slice(0, 500)}`); return reply; },
    note: () => {
      const used = share();
      if (used >= LATE) { isLast = true; return 'The money or the time is nearly used up. Call finish now with the best you have, and say in `open` what is not right.'; }
      if (used < EARLY || isWarned) return '';
      isWarned = true;
      return `About ${Math.round(used * 100).toString()} % of the money or time is used. Bring it to an end: mend only what the owner would send back.`;
    },
    isLast: () => isLast,
    isStuck: () => seenBacks > 1 || noes > 0 || (seenBacks > 0 && share() >= HALF),
    pay: (more) => { usd += more; count += 1; desk.newTurn(); return { usd, turn: count }; },
    best: brokenOff,
    left: (end) => { task.onLeft?.(leftOf(end)); },
    nothing: (why = '') => wordsOnly('refuse', ['It did not come to a good end in the time and for the money that was agreed to, so your photo is as it was.', why].filter(Boolean).join(' '), true),
  };
}

const isSamePlace = ({ place: a }: Doubt, { place: b }: Doubt): boolean => a !== null && b !== null && a.box.left < b.box.right && b.box.left < a.box.right && a.box.top < b.box.bottom && b.box.top < a.box.bottom;
/** A program that came between the marks of a code block: they are no program, and it never ran for them. */
export const unfenced = (program: string): string => /^\s*```[a-z]*[^\S\n]*\n([\s\S]*?)\n?\s*```\s*$/iu.exec(program)?.[1] ?? program;
/** What a turn did, in a line. */
export const lineOf = (blocks: readonly Block[]): string => `${textIn(blocks).replace(/\s+/gu, ' ').slice(0, 400)}${callsIn(blocks).map(({ input, name }) => ` [${name} ${JSON.stringify(input).slice(0, name === 'run' ? 160 : 400)}]`).join('')}`;

/** An answer that was cut, a clock that ran out, a line that broke, somebody busy: the same question may be answered now. A plan that is used up or a missing sign-in not. */
const isPassing = (error: unknown): boolean => error instanceof NotSent || (isRecord(error) && error.isPassing === true);
const paidIn = (error: unknown): number => (isRecord(error) && typeof error.usd === 'number' ? error.usd : 0);
const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((done) => { const end = (): void => { clearTimeout(timer); signal.removeEventListener('abort', end); done(); }, timer = setTimeout(end, ms); signal.addEventListener('abort', end, { once: true }); });
const BEAT = 1500;
/** An answer that was waited for so long and did not come is not waited for a second time where somebody else can go on: the time is for the work. */
const LONG_MS = 60_000;
/** The time in which Claude was asked and gave no answer. */
function openSilence(): { readonly asks: () => void; readonly answered: () => void; /** How long the question took that failed now. */ readonly failed: () => number; readonly why: () => string } {
  let from: number | null = null, lost = 0;
  const open = (): number => (from === null ? 0 : Date.now() - from);
  return {
    asks: () => { from = Date.now(); }, answered: () => { from = null; }, failed: () => { const took = open(); lost += took; from = null; return took; },
    why: () => { const minutes = Math.round((lost + open()) / 60_000); return minutes < 1 ? '' : `For about ${countNoun(minutes, 'minute')} of that time Claude gave no answer. Try it again in a while.`; },
  };
}

/** The time that was named ends the work also in the middle of a turn, a program or a look: what is there goes out. Only a person's own Stop throws. */
export async function takeDesk(given: DeskTask): Promise<DeskEnd> {
  const clock = openClock(given.limits.ms, given.waited), task = { ...given, signal: AbortSignal.any([given.signal, clock.signal]) };
  const silence = openSilence();
  let desk: AtDesk | null = null;
  try { return await Promise.race([leadDesk(task, (one) => { desk = one; }, silence), clock.over]); }
  catch (error) {
    const left = desk as AtDesk | null;
    if (given.signal.aborted || !clock.signal.aborted || isOver(error) || !left) throw error;
    given.onTurn?.('the time was up in the middle of a step');
    const end = left.best() ?? left.nothing(silence.why());
    left.left(end);
    return end;
  } finally { clock.end(); }
}
async function leadDesk(task: DeskTask, onDesk: (desk: AtDesk) => void, silence: ReturnType<typeof openSilence>): Promise<DeskEnd> {
  const { advisor, onInstead, onTurn, page, signal, talk } = task;
  const freshEye: DeskTask['freshEye'] = async (eyePage, said, size) => { const { blocks, usd } = await talk({ page: eyePage, tools: [], turns: [{ by: 'desk', said, replies: [] }], model: size }, signal); return { text: textIn(blocks), usd }; };
  const desk = await atDesk({ freshEye, ...task, mostShown: task.mostShown ?? talk.mostShown });
  onDesk(desk);
  let turns: readonly Turn[] = [{ by: 'desk', replies: [], said: desk.first }], wordless = 0, failed = 0, wasHeard = false, { instead, model, stronger } = task, asked = model, advices = 0, /** What the first one had before somebody else took over from it. */ whole: readonly Turn[] | null = null;
  const tools = [...deskTools(task.front), ...(advisor?.isAsked ? [ADVISE_TOOL] : []), ...(task.beside?.tools ?? [])], mayAdvise = (): boolean => advisor !== undefined && advices < MOST_ADVICE && !desk.isLast();
  /** What the larger one says, for whoever goes on; nothing when it cannot be had, for the work goes on without it. */
  const advice = async (sign: Standing['sign'], question = ''): Promise<string> => {
    advices += 1;
    const got = await advisor!.ask(`${ADVICE_PAGE}${page}`, adviceAsk({ ...desk.standing(), sign, question })).catch((error: unknown) => { if (signal.aborted || isOver(error)) throw error; onTurn?.(`  no advice: ${error instanceof Error ? error.message : String(error)}`); return { text: '', usd: paidIn(error) }; }), read = readAdvice(got.text);
    desk.advised(got.usd, read !== null && read.kind !== 'way');
    onTurn?.(`  advice (${sign}, $${got.usd.toFixed(4)}): ${read?.text.replaceAll('\n', ' / ') ?? `nothing of use: ${got.text.slice(0, 200)}`}`);
    return read ? adviceSaid(read) : '';
  };
  for (let count = 0; count < (task.limits.steps ?? MOST_TURNS); count += 1) {
    signal.throwIfAborted();
    const isHelped = stronger !== undefined && (desk.isStuck() || (task.isEarly === true && desk.trail.sign() !== null)) && !mayAdvise(), who = isHelped ? stronger! : model;
    if (isHelped && who !== asked && task.isBriefed) { whole = turns; turns = [{ by: 'desk', replies: [], said: takenOver({ ...desk.standing(), sign: desk.trail.sign() ?? 'late' }) }]; }
    turns = withoutOld(turns, who !== asked, roomFor(who, page, tools));
    if (isHelped) desk.takenOver();
    asked = who;
    let answer;
    try { silence.asks(); answer = await talk({ page, tools, turns, model: who }, signal); silence.answered(); }
    catch (error) {
      if (signal.aborted || isOver(error)) throw error;
      const isLong = silence.failed() >= LONG_MS && (isHelped || instead !== undefined);
      const { usd } = desk.pay(paidIn(error));
      onTurn?.(`no answer ($${usd.toFixed(4)}): ${error instanceof Error ? error.message : String(error)}`);
      if (isPassing(error) && !isLong && failed < 1 && !desk.isLast()) { failed += 1; await pause(error instanceof NotSent ? error.afterMs : BEAT, signal); continue; }
      // The stronger one cannot be had: the first one goes on.
      if (isHelped) { stronger = undefined; failed = 0; if (whole) { turns = whole; whole = null; } continue; }
      if (instead) { model = instead; instead = undefined; failed = 0; onInstead?.(error); continue; }
      const best = desk.best();
      if (!best) throw error;
      return best;
    }
    failed = 0;
    whole = null;
    const { turn, usd } = desk.pay(answer.usd), calls = callsIn(answer.blocks);
    onTurn?.(`turn ${turn.toString()}${isHelped ? ` by ${stronger!}` : ''} ($${usd.toFixed(4)}): ${lineOf(answer.blocks)}`);
    if (!calls.length) {
      wordless += 1;
      if (wordless > WORDLESS) break;
      turns = [...turns, ...(answer.blocks.length ? [{ by: 'model', blocks: answer.blocks } as const] : []), { by: 'desk', replies: [], said: [{ is: 'words', text: answer.isCut ? 'That was too long and broke off. Do less in one step.' : 'The owner sees nothing of this. Go on with a tool: `finish` ends the work.' }] }];
      continue;
    }
    wordless = 0;
    const wasLast = desk.isLast(), replies: { id: string; isError: boolean; said: readonly Said[] }[] = [];
    for (const call of calls) {
      const reply = answer.isCut && call === calls.at(-1) && call.name === 'run' ? { words: 'That program was too long and broke off, so it was not run. Do less in one step.', pictures: [], isError: true as const } : advisor?.isAsked && call.name === ADVISE_TOOL.name ? { words: (mayAdvise() ? await advice('asked', isRecord(call.input) && typeof call.input.question === 'string' ? call.input.question : '') : '') || 'Nobody can be asked now. Go on by yourself.', pictures: [] } : await desk.call(call);
      if ('outcome' in reply) { desk.left(reply); return reply; }
      replies.push({ id: call.id, isError: reply.isError === true, said: saidOf(reply) });
    }
    // The last answer may hear once that a name in it was wrong.
    if (wasLast && (wasHeard || !calls.some(({ name }) => name === 'finish') || !replies.some(({ isError }) => isError))) break;
    wasHeard ||= wasLast;
    const note = desk.note(), sign = mayAdvise() ? desk.trail.sign() : null, helps = sign ? await advice(sign) : '';
    turns = [...turns, { by: 'model', blocks: answer.blocks }, { by: 'desk', replies, said: [helps, note].filter(Boolean).map((text) => ({ is: 'words', text })) }];
  }
  const end = desk.best() ?? desk.nothing(silence.why());
  desk.left(end);
  return end;
}
