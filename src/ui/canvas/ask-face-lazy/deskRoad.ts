/**
 * The road on which a wish is done at the Python desk: it starts a job, reads its rows and tells the card what they say.
 * The job runs outside this window. A window that closes leaves it alone, and the next one that opens goes on with it.
 */
import { deskSendsFull, deskSendsLine, deskSendsShort, shownName, type DeskGiven } from '@/lib/automation/askDesk/deskSends';
import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import type { AskBegun, AskCannot, AskFaceDoubt, AskFaceEvent, AskLook, AskRoad, AskRoadRun, AskSends } from '@/lib/automation/askFace/askFace';
import type { AskLivePicture } from '@/lib/automation/askLive/askLiveEvents';
import { moneyText } from '@/lib/automation/askFace/moneyText';
import { isByKey } from '@/lib/automation/askWay/askByKey';
import { ASK_WAY_COPY, DESK_PRICE, type AskWay } from '@/lib/automation/askWay/askWay';
import { isOtherSignIn, OTHER_SIGN_IN, OTHER_SIGN_IN_LATER, SIGN_IN_COPY, SIGN_IN_COST, SIGN_IN_MAY_HAVE_COST, unlessPlan, type Pays } from '@/lib/automation/askWay/signIn';
import { addedBy } from '@/lib/automation/provider/whatCommandsAdd';
import { programWriters } from '@/lib/automation/program/writeProgram';
import { plainBoxText } from '@/lib/automation/programBox/programBox';
import { deskRoom, knownDeskRow, sameDeskNames, type AnyDeskRow, type DeskDoubtRow, type DeskEndedRow, type DeskMadeBy, type DeskFile, type DeskQuestionRow, type DeskRow, type DeskStep, type DeskStoppedRow, type DeskTryRow } from '@/lib/deskWire';
import type { DesktopDeskLack, DesktopDeskRows } from '@/lib/platform/host/desktopBridgeContract';
import { getPlatformHost, type PlatformDeskSection } from '@/lib/platform/host/platformHost';
import { formatBytes } from '@/lib/dimensions';
import { countNoun } from '@/lib/shell/copyFormat';
import { openProgramForWish, useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';

/** Pictures into a job. */
export interface DeskHandOver {
  /** Reads what a press would hand in; hands in nothing. `pictures`: small ones, as the person sees them before Send. In words: why it cannot be. */
  look(files: readonly File[] | null, signal: AbortSignal, added: File | null): Promise<{ readonly given: DeskGiven; readonly pictures: readonly Uint8Array<ArrayBuffer>[] } | string>;
  /** Puts them into the job of this id, under the names in `given`, before it starts. In words: why not. */
  give(id: string, given: DeskGiven, signal: AbortSignal): Promise<string | null>;
  /** What came of that job lies on the open photo, not kept yet. `onChange`: what it says, or what Keep would do, is another thing now. Throws where it cannot be had, `NoLongerThere` where it never will. */
  lay(id: string, files: readonly DeskFile[], signal: AbortSignal, onChange: () => void): Promise<DeskLaid>;
  /** One picture that came of that job, as its own numbers. Throws where it cannot be had. */
  read(id: string, file: DeskFile, signal: AbortSignal): Promise<{ readonly width: number; readonly height: number; readonly pixels: Uint8Array }>;
}
/** The desk has no such file any more. */
export class NoLongerThere extends Error {}
/** A result that waits for Keep. Nothing of it is in the photo or its History before that. */
export interface DeskLaid {
  readonly lines: readonly string[];
  /** Those of `lines` that a person has to know before Keep. */
  readonly short?: readonly string[];
  /** As in the event `did`: null is what lies on the photo, a name is a file. Empty: there is nothing to keep. */
  readonly keeps: readonly (string | null)[];
  /** Names of files of the job already kept on the photo or saved to disk, so a later card never lays or offers them again. */
  readonly keptFiles?: readonly string[];
  show(shows: boolean): void;
  /** As `look` of the run. */
  look?(edge: number): AskLook | null;
  /** Null: kept, the photo by one step of Undo. In words: why not. */
  keep(leaveOut: readonly string[]): Promise<string | null>;
  drop(): void;
}
/** What the work wants to know. It waits until it is answered or stopped. */
export interface DeskAsks { readonly question: number; readonly by: DeskQuestionRow['by']; readonly asks: string; readonly choices: readonly string[]; /** Choices that are not shown, for there are too many. */ readonly others: number }
export interface DeskRoadRun extends AskRoadRun { readonly asks: DeskAsks | null }

const WAIT_MS = 20_000, PAUSE_MS = 250, MOST_MISSES = 6, LAST_ROW_MS = 5000, START_MS = 5000, MOST_STOPS = 3, LINE = 200, SAID = 300, /** As much as the desk lets a row say. */ WHOLE = 4000, MOST_WORDS = 18, LONG_WORD = 30, TITLE = 80, /** With the words before it that is two lines on the card. All of it stands in the rows. */ WHY = 64, CHOICE = 60, MOST_CHOICES = 6, MOST_HANDED_ON = 8, /** The runner draws them far smaller. */ MOST_EDGE = 2048;
const LACKS: Readonly<Record<DesktopDeskLack, string>> = {
  python: 'Ask needs Python for this, and there is none for this Mac.', lock: 'Ask runs programs only behind a lock, and that lock does not hold on this Mac.',
  damaged: 'A part of this app is damaged. Install the app again.', host: 'The part of this app that does the work did not start. Open the app again.',
};
/** A quote that ends a sentence has no full stop of its own. */
const unended = (words: string): string => words.replace(/(?<=[^.])\.$/u, '');
const COPY = {
  noHandOver: 'This way of working cannot take your photos yet.', noClaude: 'This way of working needs Claude. Look at “How Ask runs” under Power in Preferences.', stillAtWork: 'Ask is still at work on what you asked before.', notThis: 'Ask does not do this to a picture of a person.',
  notBegun: 'The work could not begin. Nothing was sent. Try again in a moment.', notGiven: 'Your photo could not be handed over. Nothing was sent.', goesOn: 'It goes on where it was', stops: 'Stopping', notStopped: 'It could not be stopped. Press Stop again.', nothingSent: 'Stopped. Nothing was sent.',
  early: 'Stopped.', best: (says: string) => `${says}, so this is the best result so far.`, limit: (says: string) => `It reached a limit and was stopped early${says === '' ? '' : `: ${says}`}.`, trouble: 'It broke off before its end.', unread: 'It is over, and this version of the app cannot read how it ended.', unchanged: (isFiles: boolean) => (isFiles ? 'Your originals have not changed.' : 'Your photo has not changed.'), stays: 'What was made until then is still there.', unchecked: 'It broke off before its end, so nobody has checked this.', couldNotGoOn: (why: string) => `Claude could not go on. ${why}`, finishedBefore: (count: number) => `${countNoun(count, 'picture')} ${count === 1 ? 'was' : 'were'} finished until then, and nobody has checked ${count === 1 ? 'it' : 'them'}.`,
  keptSome: (kept: number, left: number) => `${String(kept)} ${kept === 1 ? 'is' : 'are'} kept. ${left === 1 ? 'One is' : `${String(left)} are`} still to look at.`,
  silent: 'The work does not answer. It may still be running: open Ask again in a moment to see it.', gone: 'This work is no longer there. Ask again.', fromBefore: 'This was asked before the window closed. Press Try Again and say all of it once more.', nothingToKeep: 'There is nothing to keep yet.', brings: 'Bringing it to your photo', notBrought: 'The result could not be brought to your photo.', stillThere: 'It is still there, and to fetch it again costs nothing.', notThere: 'It is no longer there.', whileAway: 'What you asked before came to its end while Ask was closed.',
  noRoom: (needs: string, free: string) => `This Mac’s disk has too little room for work on this photo: that needs about ${needs}, and ${free} are free. Make room, then open Ask again.`, lastAgain: 'This is the result from before.',
  before: (count: number) => `${countNoun(count, 'answer')} came before that.`, doing: (title: string) => `Working on “${unended(title)}”`, checks: 'Claude checks', quotes: (says: string, why: string) => `${says}: “${unended(why)}”`, /** The order of the ladder, as the app keeps it (scripts/deskHost/whoAnswers.ts). */ who: { plan: 'Claude Sonnet does the work and looks at the result. Claude Opus goes on only where that is not enough.', other: 'Claude Sonnet does the work and looks at the result.' }, money: (usd: number) => `${moneyText(usd)} so far`, answers: (count: number) => `${countNoun(count, 'answer')} so far`, better: 'The second try is better and takes the place of the first', notBetter: 'The second try was no better, so the first one stays',
  asks: (by: string, words: string) => (by === 'desk' ? `Ask wants to know: ${words}` : `${by === 'program' ? 'The program asks' : by === 'writer' ? 'Claude asks' : 'The work asks'}: “${words}”`), offers: (choices: string, others: number) => `It offers: ${choices}${others > 0 ? ` and ${String(others)} more` : ''}.`, noAnswerYet: 'This version cannot send an answer yet, so the work waits. Stop ends it, and what is made so far is kept.', answered: (question: string, answer: string) => `Ask asked: “${question}”\nPerson answered: ${answer}`,
  notHandedOn: 'The result from before could not be handed over, so nothing was sent. Press Try Again and say all of it once more.', about: (names: string, went: number, of: number) => `What these words led to is in ${names}${went < of ? `, ${String(went)} of its ${String(of)} files` : ''}. What follows is about it:`, someWent: (went: number, of: number) => `Claude gets ${String(went)} of the ${String(of)} results from before.`,
  sameNames: (one: string, other: string) => `“${one}” and “${other}” are one name to this Mac, so one would take the place of the other. Rename one of them.`,
  note: (words: string) => `Claude’s note: “${unended(words)}”`, noteIsLong: 'Done. What Claude says about it stands under Details.', noteIsThere: 'What Claude says about it stands under Details.', /** What it says of its work, as a sentence. Details name who said it. */ says: (words: string) => `${words.charAt(0).toUpperCase()}${words.slice(1)}${/[.!?…]$/u.test(words) ? '' : '.'}`, whichOne: 'Several things in the photo? Say which one you mean, and where it is.', nothingMade: 'Nothing was made.', reason: (words: string) => `The reason given: “${unended(words)}”`,
  madeBy: ({ engine, model, tools }: { readonly engine: string; readonly model: string; readonly tools: string }) => `Made on this Mac${engine}${model}${tools}.`, engine: { python: ' with Python', kit: ' with Ask’s older tools' } as Readonly<Record<string, string>>, model: (name: string) => `, by a program that ${name} wrote`, anotherModel: 'another model', tools: (names: string) => `, with ${names}`, otherTools: (count: number) => countNoun(count, 'other tool'), mayHaveCost: 'A question that was under way may still have cost something on your API key.', byPlan: (count: number) => `${countNoun(count, 'answer')} from your Claude plan.`,
  tool: { cut: 'the cut-out', cutout: 'the cut-out', edge: 'the cut-out', find: 'the finder', clear: 'the fill', recolor: 'recolor', match: 'color match', relight: 'relight', shadow: 'shadow', text: 'text', write: 'text', lines: 'text', arc: 'text', doc: 'layers', layered: 'layers', layered_take: 'layers', layered_set: 'layers', print: 'print', print_on: 'print', parts: 'parts', frame: 'frame', shading: 'shading', sticker: 'sticker' } as Readonly<Record<string, string>>,
  found: { code: 'Measured.', look: 'Seen in a look, which may be wrong.', nobody: 'Not checked.', writer: 'Claude says so.' } as Readonly<Record<string, string>>, foundBy: 'Told by the work.', unsure: 'It may not show in the result.', unasked: 'Nobody asked for this change.', at: (where: string, name: string) => `${where}${name === '' ? '' : ` of ${name}`}.`,
} as const;

/** Words of a program or its writer, or near them: one line of plain text, no quotation mark that would end ours, and a sign where it is cut, which is between two words where there are some. */
function plain(words: string | null, most = LINE): string {
  // That takes half a letter and a space off the end of what it cut: with three to spare it is still longer.
  const all = plainBoxText(words, most + 3).replaceAll(/["“”„«»]/gu, '’');
  if (all.length <= most) return all;
  const at = all.lastIndexOf(' ', most - 1);
  return `${all.slice(0, at > most - LONG_WORD ? at : most - 1).replace(/\p{Cs}$/u, '').trimEnd()}…`;
}
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });
/** The first sentence of a note, whole, or null where that is a long one: cut off in its middle it could say something else. */
function firstSentence(note: string): string | null {
  const [first] = sentences.segment(note), said = first?.segment.trim() ?? '';
  return said !== '' && said.split(' ').length <= MOST_WORDS ? said : null;
}
/** Talk of a check. Only the app says what was checked, so such a sentence stands with its author, under Details. */
const SAYS_CHECKED = /\b(?:check(?:s|ed|ing)?|verif\w+|measur\w+|confirm\w*|test(?:s|ed|ing)?|inspect\w*|validat\w+|review\w*|examin\w+|prove[ns]?|proved|compared|made sure|looked (?:at|over|through|closely)|(?:was|were|is|are) found|found no)\b/iu;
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
    why: [COPY.says(plain(why, WHOLE)), where].filter(Boolean).join(' '),
    // One sentence of doubt is enough: what a look found has it already.
    from: [wordFor(COPY.found, by) ?? COPY.foundBy, isUnsure && by !== 'look' ? COPY.unsure : '', isUnasked ? COPY.unasked : ''].filter(Boolean).join(' '),
    ...(isLit ? { box: { left: place[0], top: place[1], width: place[2] - place[0], height: place[3] - place[1] } } : {}), ...(isFiles && name !== '' ? { name } : {}), ...(mendUsd > 0 ? { mendUsd } : {}),
  };
}

interface Told { /** The open photo that the job works on, where that is known. */ readonly photo: DeskGiven['photos'][number] | null; readonly isFiles: boolean; /** What the card said before Send; null for a job from before. */ readonly pays: Pays | null; /** A picture of the job, fetched when it is drawn: the first of these files that can be had. */ readonly picture: (...files: readonly string[]) => AskLivePicture }
/** Steps in which Claude is asked. */
const ASKS: ReadonlySet<string> = new Set<DeskStep>(['write', 'mend', 'goOn', 'look', 'redo']);
/** Rows as the card draws them. */
function tellRows(send: (event: AskFaceEvent) => void, { isFiles, pays, photo, picture }: Told) {
  const tools = new Map<number, string>(), doubts: DeskDoubtRow[] = [], tries = new Map<number, Pick<DeskTryRow, 'files' | 'note'>>();
  let step = '', limit = '', /** Said behind every line from then on. */ long = '', way: string | null = pays === null ? null : pays === 'key' ? 'key' : 'plan', usd = 0, answers = 0, standing = 1, asks: DeskAsks | null = null, /** A question that ended the job, ready for the person's reply. */ asked: DeskAsks | null = null, /** What made the last try, for a job that ends early. */ made: DeskMadeBy | null = null, /** Stop was pressed: what it came to is not to be covered by the next step. */ isQuiet = false, /** What the person should know of how it began. */ beginning = '', /** What is shown is what there was when it broke off. */ isBroken = false, /** The work itself said which try stands. */ isSaid = false, /** The last try that was checked. */ checked = 0, /** A question may have gone to Claude. */ hasAsked = false;
  const say = (words: string, kind: 'saying' | 'checking' = 'saying'): void => {
    if (words === '' || isQuiet || asks) return;
    const all = [words, long].filter(Boolean).join(' · ');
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
  const questionLine = ({ asks: words, by, choices, others }: DeskAsks): string => [COPY.asks(by, words), ...(choices.length > 0 ? [COPY.offers(choices.map((one) => (by === 'desk' ? one : `“${one}”`)).join(', '), others)] : [])].join(' ');
  /** It stands in the line, beside Stop: the card's own field for an answer would promise that it is sent. */
  const ask = (): void => {
    if (!asks || isQuiet) return;
    send({ kind: 'saying', words: [questionLine(asks), COPY.noAnswerYet].join(' ') });
  };
  const stopped = ({ by, engine, model = null, tools: used = [], why }: Pick<DeskStoppedRow, 'by' | 'why' | 'engine' | 'model' | 'tools'>): void => {
    const reason = plain(why, SAID), maker = engine ? { engine, model, tools: used } : made;
    asks = null;
    if (isOtherSignIn(why)) { anew(why); return; }
    // What may have cost dollars by key stands there at once.
    const money = by === 'person' ? [cost()].filter(Boolean) : answers > 0 ? paid() : [], hasKey = way === 'key';
    send({ kind: 'more', more: [...(tries.size > 0 && maker ? [madeByWords(maker)] : []), ...(hasKey ? [] : money)] });
    send({
      kind: 'done', how: by === 'person' ? 'stopped' : 'gave up',
      words: [by === 'person' ? COPY.early : by === 'limit' ? COPY.limit(limit) : COPY.trouble, ...(by === 'person' || reason === '' ? [] : [`${COPY.reason(reason)}.`]), COPY.unchanged(isFiles), ...(tries.size > 0 ? [COPY.stays] : []), ...(hasKey ? money : [])].join(' '),
    });
  };
  /** What a job that did not come to its end had made until then. */
  const leftOver = (): DeskEndedRow | null => {
    const { files, note } = tries.get(standing) ?? [...tries.values()].at(-1) ?? { files: [], note: '' };
    return files.length === 0 ? null : { is: 'ended', at: 0, end: 'in doubt', engine: made?.engine ?? 'python', model: made?.model ?? null, tools: made?.tools ?? [], files, note, stages: 0, redos: 0, answers, usd, seconds: 0 };
  };
  /** In the order in which the card needs it. `laid`: null where nothing came of it that could lie anywhere. */
  const didOf = (row: DeskEndedRow, laid: DeskLaid | null): Extract<AskFaceEvent, { readonly kind: 'did' }> => {
    const { files } = row, note = plain(row.note, WHOLE), first = note === '' ? null : firstSentence(note);
    const closed = doubts.find(({ by }) => by === 'way'), ofStanding = doubts.filter((one, at) => one.by !== 'way' && (one.try === null || one.try === standing) && doubts.findIndex(({ by, why }) => by === one.by && why === one.why) === at);
    const known = [...(beginning === '' ? [] : [beginning]), ...(isBroken ? [checked === standing ? COPY.trouble : COPY.unchecked] : []), ...(files.length === 0 ? [COPY.nothingMade] : limit !== '' ? [COPY.best(limit)] : closed ? [COPY.couldNotGoOn(plain(closed.why, SAID))] : [])];
    return {
      short: [...(note === '' ? [] : [first !== null && !SAYS_CHECKED.test(first) ? COPY.says(first) : known.length === 0 ? COPY.noteIsLong : COPY.noteIsThere]), ...known, ...(laid?.short ?? laid?.lines ?? [])], ...(way === 'plan' && pays !== 'plan' && answers > 0 ? { paid: cost() } : {}),
      kind: 'did', keeps: laid?.keeps ?? [], lines: [...(laid?.lines ?? []), ...known, ...(note === '' ? [] : [first === null ? COPY.noteIsLong : `${COPY.note(first)}.`]), ...(way === 'plan' && answers > 0 ? [pays === 'plan' ? COPY.byPlan(answers) : cost()] : [])],
      more: [...(note === '' || note === first ? [] : [`${COPY.note(note)}.`]), ...(files.length === 0 ? [] : [madeByWords(row)])],
      doubts: ofStanding.map((one) => doubtFor(one, one.picture === null ? null : (tries.get(one.try ?? standing)?.files ?? files)[one.picture] ?? null, photo, isFiles, way === 'key' ? DESK_PRICE.aboutUsd : 0)),
      ...(isFiles ? { fresh: files.map(({ name }) => ({ name: plain(shownName(name), 120) })) } : {}),
    };
  };
  const finished = (row: DeskEndedRow): void => {
    const note = plain(row.note, WHOLE), { end } = row, question = asks;
    asks = null;
    if (end === 'refused' && isOtherSignIn(row.note)) { anew(row.note); return; }
    if (end === 'refused') {
      // A program that stopped may have finished some before. They come by a press, as all that was left.
      const left = leftOver(), reason = note === '' ? [] : [`${COPY.reason(note)}.`];
      if (question && !left) {
        asked = question;
        if (answers > 0 && way !== 'key') send({ kind: 'more', more: paid() });
        send({ kind: 'asks', question: questionLine(question) });
        return;
      }
      send({ kind: 'more', more: [...(left ? [...reason, madeByWords(left)] : []), ...(answers > 0 && way !== 'key' ? paid() : [])] });
      send({ kind: 'done', how: 'gave up', words: [...(left ? [COPY.trouble, checked === standing ? COPY.stays : COPY.finishedBefore(left.files.length)] : [COPY.nothingMade]), ...(limit === '' ? [] : [`${limit}.`]), ...(left ? [] : reason)].join(' ') });
      return;
    }
    send(didOf(row, null));
    send({ kind: 'done', how: 'finished' });
  };
  const hear = (row: DeskRow): void => {
    switch (row.is) {
      case 'started': if (!row.isAgain) send({ kind: 'so far', since: row.at }); else { tools.clear(); asks = null; say(COPY.goesOn); } return;
      case 'step': {
        if (row.does === 'long') { long = plain(row.says).replace(/\.$/u, ''); line(); return; }
        hasAsked ||= ASKS.has(row.does); tools.clear(); step = plain(row.says).replace(/\.$/u, '');
        // How many stages there will be nobody knows, for after a look more are written. What a stage is called, and what is looked at or mended, are words of the writer.
        const title = row.does === 'run' ? plain(row.title, TITLE) : '', why = row.does === 'goOn' || row.does === 'redo' ? plain(row.why, WHY) : '';
        if (title !== '') step = COPY.doing(title); else if (step !== '' && why !== '') step = COPY.quotes(row.does === 'goOn' ? COPY.checks : step, why);
        say(step, row.does === 'measure' || row.does === 'look' ? 'checking' : 'saying');
        return;
      }
      case 'tool': if (row.went === 'begun') tools.set(row.call, plain(row.says).replace(/\.$/u, '')); else tools.delete(row.call); line(); return;
      case 'try': tries.set(row.try, row); if (row.engine) made = { engine: row.engine, model: row.model ?? null, tools: row.tools ?? [] }; if (row.went === 'checked' || row.went === 'kept') { standing = checked = row.try; isSaid = row.went === 'kept'; doubts.length = 0; } if (row.try > 1 && row.went !== 'made') say(row.went === 'kept' ? COPY.better : row.went === 'dropped' ? COPY.notBetter : ''); return;
      case 'doubt': doubts.push(row); return;
      case 'question':
        if (row.answer !== null) { if (asks?.question === row.question) { asks = null; line(); } return; }
        asks = { question: row.question, by: row.by, asks: plain(row.asks, SAID), ...choicesOf(row.choices) };
        ask(); return;
      case 'spent': ({ answers, usd, way } = row); if (usd > 0 && way !== 'plan') send({ kind: 'spent', usd }); send({ kind: 'so far', words: usd > 0 && way !== 'plan' ? COPY.money(usd) : way !== 'key' && answers > 0 ? COPY.answers(answers) : '' }); return;
      case 'limit': limit = plain(row.says).replace(/\.$/u, ''); return;
      case 'stopped': stopped(row); return;
      case 'ended': finished(row); return;
      // What a stage left is shown while it works. What a program put up for itself is mostly a close piece of it.
      case 'view': if (row.of === 'stage' && !isQuiet && Math.max(row.width, row.height) <= MOST_EDGE) send({ kind: 'on the way', picture: picture(...(isFiles || row.large === undefined ? [] : [row.large]), row.file), isWhole: row.isWhole === true }); return;
      // A folder's photos have no place on this card.
      case 'photo': return;
    }
  };
  return { hear, stopped, didOf, leftOver, brings: (isLeftOver: boolean) => { isQuiet = false; isBroken = isLeftOver && !isSaid; asks = null; tools.clear(); step = COPY.brings; line(); }, lost: (isGone: boolean) => { const hasKey = way === 'key'; send({ kind: 'more', more: hasKey ? [] : [cost()].filter(Boolean) }); send({ kind: 'done', how: 'gave up', words: [COPY.notBrought, isGone ? COPY.notThere : COPY.stillThere, COPY.unchanged(isFiles), hasKey ? cost() : ''].filter(Boolean).join(' ') }); }, begins: (words: string) => { beginning = words; say(words); }, get asks() { return asks; }, get asked() { return asked; }, clearAsked: () => { asked = null; }, stops: (is: boolean) => { isQuiet = true; send({ kind: 'saying', words: is ? COPY.stops : COPY.notStopped }); } };
}
function choicesOf(all: readonly string[]): Pick<DeskAsks, 'choices' | 'others'> {
  const some = all.slice(0, MOST_CHOICES).map((one) => plain(one, CHOICE)).filter(Boolean);
  return { choices: some, others: Math.max(0, all.length - MOST_CHOICES) };
}

const newJobId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
export const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((done) => { const end = (): void => { clearTimeout(timer); signal.removeEventListener('abort', end); done(); }, timer = setTimeout(end, ms); signal.addEventListener('abort', end, { once: true }); });
/** Jobs that a card of this window follows, or that ended or were thrown away here: none of them is picked up. */
const inHand = new Set<string>();
/** File names that were kept of a job while others of it still waited: its next card does not offer them again. */
const keptOf = new Map<string, readonly string[]>();

/** `there`: a job that runs already. */
type Work = { readonly there: string; readonly handOver: DeskHandOver | null; /** It could not be stopped when somebody wanted to. */ readonly isUnstopped?: boolean; /** It came to its end, or broke off for good, while no window followed it. */ readonly isOver?: boolean } | { readonly words: string; readonly given: DeskGiven; readonly isFiles: boolean; readonly way: AskWay; readonly pays: Pays; readonly handOver: DeskHandOver };
interface Job { readonly id: string; readonly halt: AbortController; readonly rows: ReturnType<typeof tellRows>; /** Settles when the desk has it, or never will. */ starting: Promise<unknown> | null; isOver: boolean; isStopping: boolean; /** The person is done with it, and the desk had not said yet whether it has begun. */ isUnwanted: boolean; /** Its end has come, and this result of it is on its way to the photo. */ brought: DeskEndedRow | null; /** What it handed over at its end. */ made: readonly DeskFile[] }

export function deskRun(desk: PlatformDeskSection, work: Work, toCard: (event: AskFaceEvent) => void): DeskRoadRun {
  /** The newest result, until it is kept or thrown away. While the next job runs it is out of sight. */
  let result: { readonly id: string; readonly files: readonly DeskFile[]; readonly laid: DeskLaid; readonly did: () => Extract<AskFaceEvent, { readonly kind: 'did' }> } | null = null;
  /** What was made and could not be brought, or was not to be: the person fetches it or throws it away. */
  let waiting: { readonly job: Job; readonly row: DeskEndedRow } | null = null;
  /** Over, and the card has said how. Each lies with the desk for as long as something here still needs its files. */
  const told = new Set<string>();
  const clear = (isAll: boolean): void => {
    for (const id of told) if (id !== result?.id && id !== waiting?.job.id && (isAll || id !== now?.id || now.made.length === 0)) { told.delete(id); void letGo(desk, id); }
  };
  /** A job that brings nothing leaves the result from before where it was. */
  let more: readonly string[] = [];
  const send = (event: AskFaceEvent): void => {
    if (event.kind === 'more') { ({ more } = event); if (!result) toCard(event); return; }
    const words = event.kind === 'did' && event.keeps?.length === 0 ? event.lines.join(' ') : event.kind === 'card anew' ? event.why : event.kind === 'done' && event.how !== 'finished' ? event.words ?? '' : null;
    if (!result || words === null) { toCard(event); return; }
    const did = result.did();
    result.laid.show(true);
    toCard({ ...did, lines: [words, COPY.lastAgain, ...did.lines].filter(Boolean), short: [words, COPY.lastAgain, ...(did.short ?? [])].filter(Boolean), more: [...(event.kind === 'did' ? event.more ?? [] : event.kind === 'done' ? more : []), ...(did.more ?? [])] });
    if (event.kind !== 'did') toCard({ kind: 'done', how: 'finished' });
  };
  let now: Job | null = null, said: readonly string[] = 'there' in work ? [] : [work.words], settledSaid: readonly string[] = said;
  const end = (job: Job, tell: () => void): void => { if (job.isOver || job !== now) return; job.isOver = true; job.halt.abort(); tell(); };
  /** What may still run can be picked up again. */
  const giveUp = (job: Job, words: string): void => { end(job, () => { inHand.delete(job.id); send({ kind: 'done', how: 'gave up', words }); }); };
  /** What was handed in for it is of no use to anybody. */
  const neverBegins = (job: Job, words: string): void => { giveUp(job, words); void letGo(desk, job.id); };
  /** The end as the card tells it. What was made and is not shown waits for the person. */
  const tellEnd = (job: Job, row: DeskEndedRow | null, tell: () => void, isForGood = true): void => {
    end(job, () => { tell(); if (row && row.files.length > 0 && work.handOver) { waiting = { job, row }; toCard({ kind: 'waits' }); } if (isForGood) told.add(job.id); clear(false); });
  };
  const tellStopped = (job: Job, row = job.rows.leftOver()): void => { tellEnd(job, row, () => { job.rows.stopped({ by: 'person', why: null }); }); };
  const pictureOf = (id: string, halt: AbortController): Told['picture'] => (...files) => async () => {
    for (const file of files) {
      const reply = await desk.take({ id, file });
      halt.signal.throwIfAborted();
      if (reply.ok && 'bytes' in reply.value) return createImageBitmap(new Blob([reply.value.bytes.slice()], { type: 'image/jpeg' }));
    }
    throw new Error('There is no such picture.');
  };
  const open = (id: string, told: Omit<Told, 'picture'>): Job => { inHand.add(id); const halt = new AbortController(); return now = { id, halt, rows: tellRows(send, { ...told, picture: pictureOf(id, halt) }), starting: null, isOver: false, isStopping: false, isUnwanted: false, brought: null, made: [] }; };

  const bring = async (job: Job, row: DeskEndedRow, handOver: DeskHandOver): Promise<void> => {
    let laid: DeskLaid | null = null, isGone = false;
    job.brought = row; job.rows.brings(row.at === 0);
    const did = (): ReturnType<Job['rows']['didOf']> => job.rows.didOf(row, laid);
    laid = await handOver.lay(job.id, row.files.filter(({ name }) => !keptOf.get(job.id)?.includes(name)), job.halt.signal, () => { if (laid && result?.laid === laid && now?.isOver) { const { keeps, lines, short } = did(); toCard({ kind: 'did anew', lines, ...(short ? { short } : {}), keeps: keeps ?? [] }); } }).catch((error: unknown) => { isGone = error instanceof NoLongerThere; return null; });
    if (job.isOver) { laid?.drop(); return; }
    if (!laid) { tellEnd(job, isGone ? null : row, () => { job.rows.lost(isGone); }); return; }
    const mine = laid;
    tellEnd(job, null, () => {
      job.made = row.files;
      if (mine.keeps.length > 0) { result?.laid.drop(); result = { id: job.id, files: row.files, laid: mine, did }; settledSaid = said; mine.show(true); } else mine.drop();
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
      // It came to its end just as it was stopped: nothing of it comes by itself.
      if (row?.is === 'ended' && job.isStopping) { tellStopped(job, row.end === 'refused' ? undefined : row); return; }
      if (row?.is === 'ended' && row.end !== 'refused' && row.files.length > 0 && handOver) { await bring(job, row, handOver); return; }
      // How it ended cannot be read: a later version of the app may know.
      if (!row) { end(job, () => { send({ kind: 'done', how: 'gave up', words: COPY.unread }); }); return; }
      tellEnd(job, row.is === 'stopped' || (row.is === 'ended' && row.end === 'refused') ? job.rows.leftOver() : null, () => { job.rows.hear(row); });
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
      // It is over and has no last row: it was cut off. While the app that began it runs, `goOn` can still take it up, so the desk keeps it.
      if (isOver) { tellEnd(job, job.rows.leftOver(), () => { job.rows.stopped({ by: 'trouble', why: null }); }, 'there' in work && work.isOver === true); return; }
      await pause(PAUSE_MS, signal);
    }
  };
  const begin = async (from: Pick<Job, 'id' | 'made'> | null): Promise<void> => {
    if ('there' in work) return;
    const { given, handOver, isFiles, pays, way } = work, job = open(newJobId(), { photo: isFiles ? null : given.photos[0] ?? null, isFiles, pays }), { signal } = job.halt;
    send({ kind: 'started', who: 'Claude' });
    const same = sameNamesIn(given);
    if (same !== null) { neverBegins(job, same); return; }
    const refusal = await handOver.give(job.id, given, signal).catch(() => COPY.notGiven);
    if (signal.aborted) return;
    if (refusal !== null) { neverBegins(job, refusal); return; }
    const before = from && from.made.length > 0 ? await handOn(desk, handOver, from, job.id, namesIn(given), signal).catch(() => null) : [], of = from?.made.length ?? 0;
    if (signal.aborted) return;
    if (before === null) { neverBegins(job, COPY.notHandedOn); return; }
    if (before.length > 0 && before.length < of) job.rows.begins(COPY.someWent(before.length, of));
    const wish = before.length > 0 ? [...said.slice(0, -1), COPY.about(listed(before), before.length, of), said.at(-1)!] : said;
    const starting = desk.start({ job: { is: 'wish', id: job.id, wish: wish.join('\n'), photos: [...given.photos.map(({ name }) => name), ...before], ...(given.lists?.length ? { texts: given.lists.map(({ name }) => name) } : {}), way, pays, mostUsd: way === 'key' ? DESK_PRICE.mostUsd : 0 } }).catch(() => null);
    job.starting = starting;
    const reply = await starting;
    if (signal.aborted) { if (job.isUnwanted && (!reply || reply.ok)) void stopForSure(desk, job.id, work.handOver); return; }
    if (reply?.ok) { clear(false); await follow(job); return; }
    if (reply && job.isStopping) { end(job, () => { send({ kind: 'done', how: 'stopped', words: COPY.nothingSent }); }); void letGo(desk, job.id); return; }
    if (reply) { neverBegins(job, COPY.notBegun); return; }
    // Without an answer nobody knows whether it has begun.
    giveUp(job, COPY.silent);
    void stopForSure(desk, job.id, work.handOver);
  };
  const stopJob = async (job: Job): Promise<void> => {
    if (job.isOver || job.isStopping) return;
    if (job.brought) { tellStopped(job, job.brought); return; }
    if (!job.starting) { end(job, () => { send({ kind: 'done', how: 'stopped', words: COPY.nothingSent }); }); void letGo(desk, job.id); return; }
    job.isStopping = true; job.rows.stops(true);
    // At once, and not when the start is answered: the app takes back a start that its host has not heard of, and then the program never begins.
    const reply = await desk.stop({ id: job.id }).catch(() => null);
    if (job.isOver) return;
    if (!reply?.ok && reply?.code !== 'not-found') { job.isStopping = false; job.rows.stops(false); return; }
    job.isUnwanted = !await hasAnswered(job.starting);
    if (job.isOver) return;
    // Its last row says how it ended. Where none comes, it has ended all the same.
    if (!job.isUnwanted) await pause(LAST_ROW_MS, job.halt.signal);
    tellStopped(job);
  };
  const refuses = (words: string): boolean => { if (!isUndressingWish(words)) return false; send({ kind: 'started', who: null }); send({ kind: 'done', how: 'gave up', words: COPY.notThis }); return true; };

  if ('there' in work) {
    const job = open(work.there, { photo: null, isFiles: false, pays: null });
    job.starting = Promise.resolve();
    send({ kind: 'started', who: null });
    if (work.isUnstopped) job.rows.stops(false); else if (work.isOver) job.rows.begins(COPY.whileAway); else send({ kind: 'saying', words: COPY.stillAtWork });
    void follow(job);
  } else if (!refuses(work.words)) void begin(null);
  return {
    get asks() { return now?.rows.asks ?? null; },
    stillGoes: { to: 'Claude', hasPictures: true }, sendsAtNo: false,
    // Neither a price nor an offer is ever put to the person on this road.
    agree: () => undefined, goWithout: () => undefined,
    stop() {
      if (!now) return;
      if (now.isOver && now.rows.asked && result) {
        now.rows.clearAsked();
        said = settledSaid;
        const did = result.did();
        result.laid.show(true);
        toCard({ kind: 'started', who: null });
        toCard(did);
        toCard({ kind: 'done', how: 'finished' });
        if (waiting) toCard({ kind: 'waits' });
        return;
      }
      void stopJob(now);
    },
    // A job is not lost with the window. What lies on the photo is.
    holds: () => result !== null,
    still(words) {
      if (now && !now.isOver) return;
      if (refuses(words)) return;
      if ('there' in work) { send({ kind: 'started', who: null }); send({ kind: 'done', how: 'gave up', words: COPY.fromBefore }); return; }
      const question = now?.rows.asked ?? null;
      said = [...said, question ? COPY.answered(question.asks, words) : words];
      result?.laid.show(false);
      // It was never looked at: the next card offers it.
      if (waiting) { told.delete(waiting.job.id); inHand.delete(waiting.job.id); waiting = null; }
      void begin(now?.made.length ? now : result ? { id: result.id, made: result.files } : null);
    },
    bring() {
      const one = waiting;
      if (!one || !work.handOver || (now && !now.isOver)) return;
      waiting = null;
      result?.laid.show(false);
      send({ kind: 'started', who: null });
      void bring(now = { ...one.job, halt: new AbortController(), isOver: false, isStopping: false }, one.row, work.handOver);
    },
    before(shows) { result?.laid.show(!shows); },
    look: edge => result?.laid.look?.(edge) ?? null,
    async keep(leaveOut, _onStep, undecided = []) {
      const one = result;
      if (!one) return COPY.nothingToKeep;
      const rememberKept = (sure: readonly (string | null)[]): void => {
        const remaining = new Set(one.laid.keeps.filter((name): name is string => name !== null));
        const names = one.laid.keptFiles ?? sure.flatMap((name) => {
          if (name !== null) return [name];
          const pics = one.files.filter(({ width }) => width !== null), sheets = one.files.filter(({ name: fileName }) => /\.psd$/iu.test(fileName));
          return sheets.length === 1 && pics.length <= 1 ? [sheets[0]!.name, ...(pics[0] ? [pics[0].name] : [])] : pics.length === 1 ? [pics[0]!.name] : [];
        }).filter((name) => !remaining.has(name));
        if (names.length > 0) keptOf.set(one.id, [...new Set([...keptOf.get(one.id) ?? [], ...names])]);
      };
      const waits = one.laid.keeps.filter((name) => name !== null && undecided.includes(name)).length, sure = one.laid.keeps.filter((name) => name === null || !(undecided.includes(name) || leaveOut.includes(name)));
      const refusal = await one.laid.keep([...leaveOut, ...undecided]);
      if (result !== one) return refusal;
      if (refusal !== null) { if (one.laid.keptFiles?.length) rememberKept([]); return refusal; }
      // The desk clears a job as a whole, so it keeps this one until nothing of it waits any more.
      if (waits > 0) { rememberKept(sure); toCard({ kind: 'did anew', lines: [COPY.keptSome(sure.length, waits)], keeps: one.laid.keeps }); return { went: '', waits }; }
      keptOf.delete(one.id); result = null; clear(true);
      return null;
    },
    drop() {
      const job = now;
      // Beside a result that lies there, what could not be brought was never looked at: the next card offers it.
      if (waiting) { if (result) inHand.delete(waiting.job.id); else { told.add(waiting.job.id); waiting = null; } }
      if (result) keptOf.delete(result.id);
      result?.laid.drop(); result = null;
      clear(true);
      if (!job || job.isOver) return;
      job.isOver = true; job.halt.abort();
      if (!job.starting) { void letGo(desk, job.id); return; }
      // It stays in `inHand`: until it has ended the desk still lists it.
      job.isUnwanted = true;
      void stopForSure(desk, job.id, work.handOver);
    },
    leave() {
      const job = now;
      // Neither kept nor thrown away: the next card offers them.
      for (const id of [result?.id, waiting?.job.id]) if (id !== undefined) inHand.delete(id);
      clear(true);
      result?.laid.drop(); result = null;
      if (!job || job.isOver) return;
      job.isOver = true; job.halt.abort();
      if (job.starting) inHand.delete(job.id); else void letGo(desk, job.id);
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
async function handOn(desk: PlatformDeskSection, handOver: DeskHandOver, { id, made }: Pick<Job, 'id' | 'made'>, to: string, taken: readonly string[], signal: AbortSignal): Promise<readonly string[] | null> {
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

/** The person is done with what came of a job, or it was never started: the desk clears it. Where that fails the next card offers it once more. */
async function letGo(desk: PlatformDeskSection, id: string): Promise<void> {
  const never = new AbortController().signal;
  for (let tries = 1; tries <= MOST_STOPS; tries += 1) {
    if ((await desk.letGo({ id }).catch(() => null))?.ok) return;
    if (tries < MOST_STOPS) await pause(PAUSE_MS * 2 ** tries, never);
  }
}
/** Ends a job that no card shows any more, and nobody wants what came of it. One that goes on all the same comes back into view and says so. */
async function stopForSure(desk: PlatformDeskSection, id: string, handOver: DeskHandOver | null): Promise<void> {
  const never = new AbortController().signal;
  for (let tries = 1; tries <= MOST_STOPS; tries += 1) {
    const reply = await desk.stop({ id }).catch(() => null);
    if (reply?.ok || reply?.code === 'not-found') { await letGo(desk, id); return; }
    if (tries < MOST_STOPS) await pause(PAUSE_MS * 2 ** tries, never);
  }
  inHand.delete(id);
  await pickUp(desk, id, handOver, { isUnstopped: true });
}
/** Gives a wish that no card follows to the bar that stands there empty: one that still runs, one that `isOver`, and one that `isUnstopped` also to a bar that is closed. */
async function pickUp(desk: PlatformDeskSection, id: string, handOver: DeskHandOver | null, { isOver = false, isUnstopped = false } = {}): Promise<boolean> {
  const isFree = (): boolean => { const { begun, isAlive, isNew, older, open } = useProgramBoxWindow.getState(); return (open ? !isAlive && !older && !isNew : isUnstopped) && begun === null; };
  if (!isFree() || inHand.has(id)) return false;
  inHand.add(id);
  const first = await desk.rows({ id, from: 0 }).catch(() => null);
  if (!first?.ok || !isFree()) { inHand.delete(id); return false; }
  const rows = first.value.rows.map(knownDeskRow), started = rows.find((row) => row?.is === 'started'), last = rows.at(-1);
  // The person stopped it, and nothing had been made: there is nothing to say about it.
  if (isOver && last?.is === 'stopped' && last.by === 'person' && !rows.some((row) => row?.is === 'try' && row.files.length > 0)) { void letGo(desk, id); return false; }
  const said: AskFaceEvent[] = [];
  let hear: ((event: AskFaceEvent) => void) | null = null;
  const run = deskRun(desk, { there: id, handOver, isUnstopped, isOver }, (event) => { if (hear) hear(event); else said.push(event); });
  const words = started?.is === 'started' ? started.wish ?? '' : '', begun: AskBegun = { words, files: null, run, hears: (to) => { hear = to; for (const event of said.splice(0)) to(event); } };
  // With another wish the window puts up a new bar, and the one that goes gives back what was typed in it. Not through `openProgramForWish` alone: the same wish would leave the old bar there.
  const { open, wish } = useProgramBoxWindow.getState();
  if (open) useProgramBoxWindow.setState({ begun, wish: words === wish ? `${words} ` : words }); else openProgramForWish('', null, begun);
  return true;
}

export interface DeskRoad extends AskRoad {
  /** Puts up what the desk still has of an earlier wish and no card follows, and says so; null where there is nothing. `sends` does it too, and takes over what was asked of the desk here. */
  left(): Promise<AskCannot | null>;
}
export function deskRoad(handOver: DeskHandOver | null): DeskRoad {
  let seen: Omit<Extract<Work, { readonly words: string }>, 'words'> | null = null, /** Asked by `left`, for the `sends` right behind it. */ asked: Awaited<ReturnType<typeof statusOf>> | null = null;
  const statusOf = async () => getPlatformHost().desk?.status({}).catch(() => null);
  const left = async (): Promise<AskCannot | null> => {
    const { desk } = getPlatformHost();
    asked = await statusOf() ?? null;
    if (!desk || !asked?.ok) return null;
    const { brokeOff = [], jobs, over = [] } = asked.value;
    for (const one of [...jobs, ...over, ...brokeOff.filter(({ goesOn }) => !goesOn)]) {
      const isOver = !('state' in one);
      if (one.is === 'wish' && await pickUp(desk, one.id, handOver, { isOver })) { asked = null; return { cannot: isOver ? COPY.whileAway : COPY.stillAtWork }; }
    }
    return null;
  };
  return {
    left,
    async sends(files, signal, added = null): Promise<AskSends | AskCannot | null> {
      seen = null;
      const there = asked ? null : await left(), { ai, desk } = getPlatformHost(), status = asked;
      asked = null;
      if (!desk || signal.aborted) return null;
      if (there) return there;
      if (!status?.ok) return { cannot: LACKS.host };
      if (status.value.lacks !== null) return { cannot: LACKS[status.value.lacks] };
      if (!handOver) return { cannot: COPY.noHandOver };
      const writer = (await programWriters(ai)).find((one) => one.id === 'claude' || isByKey(one));
      if (signal.aborted) return null;
      if (!writer) return { cannot: COPY.noClaude };
      const found = await handOver.look(files, signal, added);
      if (signal.aborted) return null;
      if (typeof found === 'string') return { cannot: found };
      const needs = deskRoom(found.given.photos.reduce((sum, { height, width }) => sum + width * height, 0)), { free = Infinity } = status.value;
      if (free < needs) return { cannot: COPY.noRoom(formatBytes(needs), formatBytes(free)) };
      const same = sameNamesIn(found.given);
      if (same !== null) return { cannot: same };
      const { given, pictures } = found, way: AskWay = isByKey(writer) ? 'key' : 'plan', pays: Pays = way === 'key' ? way : writer.paidBy === 'plan' ? writer.paidBy : unlessPlan(writer.paidBy), who = COPY.who[pays === 'plan' ? pays : 'other'];
      seen = { given, handOver, isFiles: files !== null, way, pays };
      return {
        pays: pays === 'key' ? ASK_WAY_COPY.keyFirst(DESK_PRICE) : pays === 'plan' ? ASK_WAY_COPY.planFirst : SIGN_IN_COPY.first[pays], pictures, needsPictures: true, line: () => [deskSendsLine(given), ASK_WAY_COPY.most[pays]].join(' '), whichOne: COPY.whichOne,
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
