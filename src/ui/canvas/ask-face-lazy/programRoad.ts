/**
 * The road behind the face: the person's own model writes one small program, the box on this Mac runs it (writeProgram.ts). For
 * up to eight photos the program may call the photo tools (photoRoad.ts): only they can cost money, and the price is asked first.
 * All else costs nothing beside the person's own plan; of many files it does three first.
 */
import { addedBy } from '@/lib/automation/provider/whatCommandsAdd';
import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import type { AskCannot, AskFaceDoubt, AskFaceEvent, AskFaceNew, AskPlan, AskRoad, AskRoadRun, AskSends, AskWish } from '@/lib/automation/askFace/askFace';
import type { Stay } from '@/lib/automation/askDesk/stays';
import { rememberKeptWish, withTheEditBefore } from '@/lib/automation/askFace/editBefore';
import { programBoxPort } from '@/lib/automation/program/programBoxPort';
import { ASK_FRONT } from '@/lib/automation/program/askFront';
import { firstThree, IN_LINES, PROGRAMS_FOR_A_WISH, promptFor, WRITER_SYSTEM, type ProgramTask } from '@/lib/automation/program/programTask';
import { isByKey, KEY_WRITER_ONCE, looksByKey } from '@/lib/automation/askWay/askByKey';
import { moneyText } from '@/lib/automation/askFace/moneyText';
import { ASK_WAY_COPY } from '@/lib/automation/askWay/askWay';
import { usedUpWords } from '@/lib/automation/askWay/usedUp';
import { askConnected, consentToWrite, nextOf, priceOfPress, programWriters, purseOf, writeProgram, WriterError, type ProgramWriter, type WishAllowance, type WriterTrouble, type WrittenProgram } from '@/lib/automation/program/writeProgram';
import { SIGN_IN_COPY, unlessPlan } from '@/lib/automation/askWay/signIn';
import { gearOf } from '@/lib/automation/program/writerGears';
import { withoutEmpty } from '@/lib/automation/programBox/emptyLayers';
import { withoutHelpers } from '@/lib/automation/programBox/helperFiles';
import { isList, namesOf, sourcesOf } from '@/lib/automation/programBox/manyNames';
import { isFull, ProgramBoxError, type BoxStart, type Front, type ProgramBoxOutcome, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxPort, ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import { isStandInAnswer } from '@/lib/automation/programBox/standIn';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import type { Lacks, LacksClick } from '@/lib/shell/askLacks';
import { countNoun } from '@/lib/shell/copyFormat';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import type { Document } from '@/model/Document';
import type { KeptPhotoSettled } from '@/state/projectLongStep';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { filesLeftBehind, FinishedFiles, leaveBehind, leaveBehindToo, type UnsavedFile } from '@/ui/canvas/program-box-lazy/finishedFiles';
import { boxOfLayer } from '@/ui/canvas/ask-live-lazy/AskLivePlaces';
import { bitmapOf } from '@/ui/canvas/program-box-lazy/packedPictures';
import { namesSent, plainSay, PROGRAM_BOX_COPY, sentWords, writerName, writerTrouble } from '@/ui/canvas/program-box-lazy/programBoxCopy';
import { openProgramBoxDraft, type ProgramBoxDraft } from '@/ui/canvas/program-box-lazy/programBoxDraft';
import { areOneRun, besideEachOther } from '@/ui/canvas/program-box-lazy/joinedRuns';
import { notesOf, recordOf, saveResults } from '@/ui/canvas/program-box-lazy/programBoxResults';
import { glanceAtFiles, glanceAtOpen, glanceAtOutcome, glanceLarge, type Glance } from '@/ui/canvas/program-box-lazy/programGlance';
import { programLive, type ProgramLive } from '@/ui/canvas/program-box-lazy/programLive';
import { newRecord, runProgramOver, type RunRecord } from '@/ui/canvas/program-box-lazy/programOver';
import { checkStillThere, fixWhatMayLeave, untilInFront } from '@/ui/canvas/program-box-lazy/whatMayLeave';

import { askedLooks } from './askedLooks';
import { lookAtDraft } from './draftLook';
import { declineLacks, isEngineOff, lacksModel, provide } from './cutterHere';
import { keepStay, stayUnder } from './deskStays';
import { hearOfUndo, picturesFor, projectOf, WentWhere } from './keepInProject';
import { QUIET, saysOriginalsStand } from './quietLines';
import { filesForOne, inItsPlace, namesMadeOf } from './mendOne';
import type { GoesOn, PhotoDesk, PhotoEnd, PhotoJob, PhotoWay } from './photoRoad';

const COPY = {
  keyOver: (usd: string) => `This wish has cost ${usd} so far, and too little is left of its amount. Go on with a new one?`, onKey: 'Use your API key this once?', onKeyGets: 'Claude gets the same as before.',
  layer: (name: string) => `the layer “${name}”`, /** `looks`: who looks at the result. */ short: (who: string, pictures: number, lists: number, looks: string | null, isOpen: boolean, names: readonly string[]) => { const close = pictures > 0 ? `close views, up to full size, of your ${isOpen || pictures === 1 ? 'photo' : 'photos'} and of the result` : 'what was made of them'; const all = ['your words', ...(lists > 0 ? [lists > 1 ? 'your lists' : 'your list'] : []), ...(pictures > 0 ? [pictures > 1 ? 'small pictures' : 'a small picture'] : []), ...names]; return `${who} gets ${all.slice(0, -1).join(', ')} and ${all.at(-1)!}${looks === who ? `, then ${close}` : ''}.${looks === null || looks === who ? '' : ` ${looks} gets them, too, then ${close}.`}`; },
  /** The one line before the press. It says no less than `short` and the price. */
  line: (who: string, what: readonly string[], ofWhat: string | null, pays: string | undefined) => `Sends ${[...what, ...(ofWhat ? [`pictures of ${ofWhat} and of the result, some close up at full size`] : ['what was made of them'])].reduce((all, one, at, { length }) => `${all}${at === length - 1 ? ' and ' : ', '}${one}`)}${ofWhat ? ',' : ''} to ${who}.${pays ? ` ${pays}` : ''}`, ofFiles: (count: number, sent: number) => (sent < count ? `the first ${String(sent)} of your ${String(count)} photos` : count === 1 ? 'this photo' : `these ${String(count)} photos`), ofOpen: 'this photo', ofBoth: 'this photo and the added image', onPlan: 'It uses your Claude plan; past its limit it may cost money.',
  ...QUIET, three: 'These three first. Do they look right?', threeNothing: 'Nothing had to be done with the first three. Go on with the others?', threeBeside: (count: number) => `The first three are not changed. ${count === 1 ? 'One new file was' : `${String(count)} new files were`} made beside them. Go on with the others?`, rest: (count: number, looker: string | null) => `The other ${countNoun(count, 'file')} ${count === 1 ? 'is' : 'are'} done the same way, on this Mac. No extra cost.${looker ? ` ${looker} does not look at ${count === 1 ? 'it' : 'them'} close up.` : ''}`,
  onlyThree: (looker: string, others: number) => `${looker} looked at the first three only. Nobody has looked at the other ${others === 1 ? 'one' : String(others)}. Please look before you save.`, unseen: 'Nobody has looked at these close up. Please look before you save.', someSeen: 'Most of these nobody has looked at close up. Please look before you save.', threeSeen: 'Of so many files that is done with the first three only. Please look at the others yourself before you save.',
  marked: PROGRAM_BOX_COPY.marked.replace(/\.$/u, ', unless the photo gets another size.'), newSize: 'The whole photo has a new size, so the part you marked did not limit this.',
  noEngine: 'With an added image this needs the image engine on this Mac, and that is off. Leave the image out to go on.', noCutter: 'With an added image this needs the cut-out model, and you said Not Now to it. Leave the image out to go on, or open the app again and get the model.', noImage: 'This image cannot be used here right now. Leave it out to go on.',
  aside: (name: string) => `It goes on as soon as you turn back to “${name}”.`, ready: (name: string) => `It is ready. Turn back to “${name}” to see and keep it.`, laying: 'It is just being laid on your photo. Press Keep again in a moment.', closed: 'The photo this was for is closed, so nothing was laid on it.', notInFront: (name: string) => `This was for “${name}”, and another photo is in front, so nothing was laid on it.`,
  mendSaid: (name: string, why: string, place: string, made: readonly string[]) => `Only “${name}”: ${why}${place} All the others are right and stay as they are. Make this one again so that it still belongs to them: the same ground, size and place as your program gave it, saved as ${made.join(', ')}. Change nothing but what is wrong.`, mendPlace: (box: readonly number[]) => ` It lies at [${box.join(', ')}] of the result's own pixels.`,
  mendGoes: (who: string, name: string, beside: readonly string[], hasPictures: boolean) => `sends your words again${hasPictures ? `, with small pictures and close views, some at full size, of “${name}” alone and of its result${beside.length > 0 ? `, and with ${namesOf(beside, 3)}` : ''},` : `, about “${name}” alone,`} to ${who}.`, mended: (name: string) => `“${name}” is done again. All the others are as they were.`, mendUnseen: 'Nobody has looked at this one since it was made again. Please look yourself.', notMended: (name: string) => `What came back was not “${name}” alone, so nothing was put in its place.`,
  takenBack: (count: number) => `Undone. ${count === 1 ? 'One is' : `${String(count)} are`} not kept any more, and can be kept again.`,
  keptSome: (kept: number, left: number) => `${String(kept)} ${kept === 1 ? 'is' : 'are'} kept. ${left === 1 ? 'One is' : `${String(left)} are`} still to look at.`,
  unchecked: 'You stopped the check. Please look yourself.', lastAgain: 'That did not work. This is the result from before.', soFar: 'It ended early. This is what it had made so far.', noChange: 'Nothing has changed: what came out is the same as your photo. Say it in other words, then try again.', filesStay: 'What was made is still here, as a file.', notDone: (names: string) => `Not done yet: ${names}.`, byHand: 'Edges were traced by hand, without the cut-out model.', notThis: 'Ask does not do this to a picture of a person.', wrong: 'Your program ran, and the person looked at its result. What is still wrong with it? Your program was:',
} as const;

/** What went wrong, for the person. They asked for a result; that a program made it is nobody's news here. */
const TROUBLE: Readonly<Record<WriterTrouble | ProgramBoxError['code'], string>> = {
  'plan-used-up': writerTrouble('plan-used-up'), consent: 'Nothing was sent. Press the button again.', 'too-long': 'This is too much to send at once. Choose fewer files or use fewer words.', timeout: 'No answer came in two minutes. Nothing has changed.', offline: writerTrouble('offline'), cancelled: 'Stopped.',
  'no-program': 'No usable answer came back. Say it in other words, then try again.', 'not-kept': PROGRAM_BOX_COPY.notMended, changed: 'The photo has changed. Ask again.', failed: writerTrouble('failed'), program: PROGRAM_BOX_COPY.notMended, result: PROGRAM_BOX_COPY.notMended,
  time: 'This took too long and was stopped.', memory: 'This needed too much memory and was stopped.', crashed: 'The work ended unexpectedly. Nothing has changed.', reply: 'The work ended unexpectedly. Nothing has changed.', input: 'This is too much at once, or cannot be read.', busy: 'Something else is still at work. Try again in a moment.', unavailable: 'This Mac is too busy right now, so the work could not begin. Nothing has changed. Try again in a moment.',
};
/** These end a wish by themselves, whatever the image model said before. */
const OF_ITS_OWN: ReadonlySet<string> = new Set(['cancelled', 'changed', 'consent', 'offline', 'too-long']);
const NOTHING_CAME = 'It finished, and nothing had to be changed.';
const draftWords = (words: string): string => (words === PROGRAM_BOX_COPY.changed ? TROUBLE.changed : words);

const page = Object.values(import.meta.glob<string>('/src/lib/automation/programBox/kit/PAGE.md', { eager: true, query: '?raw', import: 'default' }))[0] ?? '';
type LayerResult = Extract<ProgramBoxResult, { readonly kind: 'layer' }>;
interface Seen { /** Questions whoever looks takes at once, where that is known. */ readonly asks: number | undefined; readonly files: readonly File[] | null; readonly document: Document | null; readonly look: Glance; readonly writer: ProgramWriter; /** A Claude plan pays for what the engine asks, and the app knows it. */ readonly isPlan: boolean; readonly port: ProgramBoxPort; /** With the photo tools; null where they cannot be had, and for many files. */ readonly photos: PhotoWay | null; /** Somebody else can look at what was made of files, or said of them, before the person sees it. */ readonly hasEyes: boolean; /** Who that is. */ readonly looker: string; /** To be offered with the first question to it. */ readonly isEngineOff: boolean; /** What the wish before left, while the photo is as it left it. */ readonly stay: Stay | null }
/** A result as it stands: what the face shows, and what Keep keeps. */
interface Result { readonly program: string; readonly front?: Front; readonly over: readonly File[] | null; readonly results: readonly ProgramBoxResult[]; readonly outcome: ProgramBoxOutcome; readonly lines: readonly string[]; readonly doubts: readonly AskFaceDoubt[]; readonly draft: ProgramBoxDraft | null; /** Lays its layers on the photo again. Without a draft they lie nowhere now: their photo is not in front. */ readonly lay?: ((signal: AbortSignal) => Promise<ProgramBoxDraft | string>) | null; readonly isFirstThree: boolean;
  readonly isUnfinished?: true; /** Files it had not come to, when it ended early. */ readonly others?: readonly File[]; /** What it had to leave out: whoever goes on with the others still names them. */ readonly leftOut?: LeftOut; /** What Keep has put into Downloads already. */ readonly saved: Set<ProgramBoxResult>; /** The whole picture behind its new layer: a file, when the layer cannot lie there. */ readonly picture: ProgramBoxResult | null; /** Its layers are on the photo. */ isLaid?: boolean; /** What stands on the desk that made it, and how many of their answers it knows: a next sentence goes on from there. */ readonly stay?: Stay; readonly heard?: number }
type LeftOut = Pick<RunRecord, 'unread' | 'stoppedAt'>;
/** What a turn came to. `notes`: for the person, beside what the program says. */
type Ended = PhotoEnd | (WrittenProgram & { readonly notes?: readonly string[] }) | Awaited<ReturnType<typeof import('./photoRoad').lookOverFiles>>;
/** One photo of a finished set is made again. `base`: the set as it stands. */
interface Mend { readonly base: Result; readonly name: string; readonly over: readonly File[]; readonly answers: NonNullable<ProgramTask['answers']> }
/** One turn while it runs: what is finished in it outlives its end. */
interface Turn { readonly over: readonly File[] | null; /** What the sentences before this one paid. */ readonly paidBefore: number; readonly isFirstThree: boolean; readonly finished: FinishedFiles; readonly record: RunRecord; readonly goesOn: Result | null; /** All files once more, because two halves do not make one whole. This is what stands when that does not come to its end. */ readonly halves: Result | null; readonly mends: Mend | null; readonly before: Result | null; program: string; stands: (() => Promise<Ended>) | null; /** The desk works on it, and what it has kept so far lies there. */ isAtDesk?: true; /** What stood first, seen by the person while somebody still looks at it. */ early?: { readonly from: () => Promise<Ended>; readonly one: Result; readonly ran: ProgramBoxOutcome }; /** The last one is being laid. */ isLaying?: true }

const leftOutOf = ({ goesOn, halves, record: { stoppedAt, unread } }: Pick<Turn, 'goesOn' | 'halves' | 'record'>): LeftOut => { const was = (goesOn ?? halves)?.leftOut; return { unread: new Set([...was?.unread ?? [], ...unread]), stoppedAt: new Set([...was?.stoppedAt ?? [], ...stoppedAt]) }; };
const isStillThere = (document: Document): boolean => { try { checkStillThere(document); return true; } catch { return false; } };
const isAway = ({ draft, isLaid, lay }: Result): boolean => Boolean(lay) && draft === null && !isLaid;
const unsavedFile = ({ over }: Pick<Result, 'over'>, result: ProgramBoxResult): UnsavedFile => ({ result, from: result.kind === 'move' ? over?.find(({ name }) => name === result.from) ?? null : null, subject: over });
/** What a result is without its layers. */
const asFiles = (one: Result): ProgramBoxResult[] => [...unsavedIn(one), ...(one.picture && !one.isLaid && !one.saved.has(one.picture) ? [one.picture] : [])];
/** What lies nowhere but here. */
const unsavedIn = ({ results, saved }: Result): ProgramBoxResult[] => results.filter(one => one.kind !== 'layer' && !saved.has(one));

/** For those who check: they see the photo as given and the newest result, never the one a later sentence was said about. */
const OF_A_RESULT = 'Then they saw a result, which is not shown here, and said of it (“darker”, “more” or “less” is measured from that result, not from the photo as given):';
export const wishSoFar = (words: string, answers: NonNullable<ProgramTask['answers']>): string => [words, ...answers.map(({ asked, said }) => (asked.startsWith(COPY.wrong) ? `${OF_A_RESULT} ${said}` : said))].join('\n');

/** With the photo tools only when the small pictures go along: places are read off them. */
/** Not Now to the finder at the desk holds there until the app is closed. The other ways ask for themselves. */
let hasNoFinderAtDesk = false;
const waysOf = ({ photos }: Seen, { pictures }: AskWish): PhotoWay | null => (pictures || photos?.beside ? photos : null);
const newestStep = (): object | undefined => useEditorStore.getState().history.undoStack.at(-1);
/** What the desk begins with: the result that they see and speak of, or what the wish before this one left in the photo. Null: an empty desk. */
function goesOnFrom(shown: Result | null, kept: Stay | null, words: string, answers: NonNullable<ProgramTask['answers']>): GoesOn | null {
  if (!shown) return kept && { stay: kept, words, answers, isKept: true };
  const [newest, ...asked] = answers.slice(shown.heard ?? 0);
  return shown.stay && newest ? { stay: shown.stay, words: newest.said, answers: asked, isKept: false } : null;
}
const taskFor = (seen: Seen, wish: AskWish, answers: NonNullable<ProgramTask['answers']>): ProgramTask => {
  const { files } = seen, { pictures, words } = wish, ways = waysOf(seen, wish), { look } = ways ?? seen;
  const sent = pictures ? look.pictures.length : 0;
  return { words: files ? words : withTheEditBefore(words, newestStep()), about: look.words, pictures: sent, answers, ...(sent === 0 && look.pictures.length > 0 ? { keepsPictures: true } : {}), ...(files && firstThree(files) ? { allFiles: files.length } : {}), ...(ways && IN_LINES ? { inLines: true, front: ASK_FRONT } : {}) };
};

/** The chosen file each result was made from; null for a layer, a list, and a picture made of several. */
const fromWhich = ({ over, results }: Pick<Result, 'over' | 'results'>): (string | null)[] => {
  const from = sourcesOf(results, (over ?? []).map(({ name }) => name), { anyKind: true });
  return results.map(one => (one.kind === 'layer' ? null : one.kind === 'move' ? one.from : from(one.name) ?? null));
};

/** What Keep would still keep, under the name of its photo: nothing that is kept already. */
const keepsOf = (one: Result): (string | null)[] => fromWhich(one).flatMap((from, at) => (one.saved.has(one.results[at]!) ? [] : [from ?? (one.results[at]!.kind === 'layer' ? null : one.results[at]!.name)]));

/** What was made of other files than these, a list or a picture of several for itself. */
const madeBeside = (results: readonly ProgramBoxResult[], over: readonly File[] | null, seen: readonly File[] | null): number => new Set(fromWhich({ results, over }).flatMap((from, at): (string | ProgramBoxResult)[] => (from === null ? [results[at]!] : seen?.some(({ name }) => name === from) ? [] : [from]))).size;
/** What the place of a chosen file does not show. */
const freshOf = (one: Result): AskFaceNew[] => {
  const from = fromWhich(one);
  return one.results.flatMap((made, at) => (made.kind === 'layer' || made.kind === 'move' || (from[at] !== null && from.lastIndexOf(from[at]!) === at) ? [] : [{ name: made.name, ...(made.kind === 'picture' ? { picture: () => bitmapOf(made) } : {}) }]));
};
/** What the first three came to: something to look at on them, only a list or the like beside them, or nothing. */
const threeWords = (one: Result): string => (one.results.length === 0 ? COPY.threeNothing : fromWhich(one).every(from => from === null) ? COPY.threeBeside(one.results.length) : COPY.three);

/** On the card a person reads who gets something, not which model it is. */
const plainName = (writer: ProgramWriter): string => (writer.id === 'claude' || isByKey(writer) ? 'Claude' : writerName(writer));
const paysFor = (writer: ProgramWriter, hasTools: boolean, hasEyes: boolean): { readonly pays?: string } => {
  const price = priceOfPress(writer, hasTools ? 'always' : gearOf(writer.id).look, hasEyes);
  return price ? { pays: ASK_WAY_COPY.keyFirst(price) } : writer.id === 'claude' ? { pays: writer.paidBy === 'plan' ? ASK_WAY_COPY.planFirst : SIGN_IN_COPY.first[unlessPlan(writer.paidBy)] } : {};
};

export function programRoad(actions: CanvasActions): AskRoad {
  let seen: Seen | null = null;
  return {
    async sends(files, signal, added = null): Promise<AskSends | AskCannot | null> {
      seen = null;
      const port = programBoxPort(), writers = await programWriters(getPlatformHost().ai), [writer] = writers, claude = writers.find(({ id }) => id === 'claude'), { document } = useEditorStore.getState(), over = files ? firstThree(files) ?? files : null;
      if (!port || !writer || signal.aborted) return null;
      // A file that cannot be looked at is no reason to say that nobody is connected.
      const look: Glance = await (over ? glanceAtFiles(over, port, signal) : document ? glanceAtOpen(document) : Promise.resolve(null)).catch(() => null) ?? { words: 'Nothing could be read.', pictures: [], open: null };
      if (signal.aborted) return null;
      const can = await (await import('./photoPorts')).photoToolsCan(writers.some(({ id }) => id === 'claude'), signal, isByKey(writer)).catch(() => null), road = can?.ask ? await import('./photoRoad') : null;
      const photos = over === files ? await road?.photoWay(files, document, can!.paint && usePaidImageGenerationPreference.getState().choice !== false, port, signal, can!.by, can!.asks, files ? null : added).catch(() => null) ?? null : null, hasEyes = photos !== null || (road !== null && files !== null && (!can!.isEngineOff || isByKey(writer)));
      // Only with the photo tools a program is handed an image beside the open photo.
      if (signal.aborted) return null;
      if (added && !files && !photos?.beside) return { cannot: road ? COPY.noImage : can?.isCutDeclined ? COPY.noCutter : COPY.noEngine };
      const mine: Seen = { files, document: files ? null : document, look, writer, isPlan: claude?.paidBy === 'plan', port, photos, hasEyes, looker: road?.LOOKER ?? '', isEngineOff: can?.isEngineOff === true, asks: can?.asks, stay: photos && !files && !photos.beside ? stayUnder(newestStep(), document?.id) : null }, shown = (photos ?? mine).look.pictures;
      seen = mine;
      // The person reads and types now: what stands in the photo is looked for meanwhile.
      if (photos && !files && document && can!.asks !== undefined) void road!.beginAhead(document);
      const atDesk = photos ? await road!.deskTextOf(photos, page, mine.stay) : () => null;
      if (signal.aborted) return null;
      const { leastEdge = null } = (photos ?? mine).look, isWhole = hasEyes ? leastEdge !== null && leastEdge <= road!.MOST_EDGE : look.isWhole === true;
      const pays = paysFor(writer, photos !== null, hasEyes), who = (pictures: boolean): string => [...new Set([plainName(writer), ...(hasEyes && (pictures || shown.length === 0) ? [road!.LOOKER] : [])])].join(' and '), given = files?.filter(({ name }) => !isList(name)).length ?? 0, lists = (files?.length ?? 0) - given;
      const ofWhat = shown.length === 0 ? null : files ? COPY.ofFiles(given, over!.filter(({ name }) => !isList(name)).length) : photos?.beside ? COPY.ofBoth : COPY.ofOpen;
      return {
        ...(writer.kind === 'local' ? {} : { line: (pictures: boolean) => COPY.line(who(pictures), ['your words', ...(lists > 0 ? [lists > 1 ? 'your lists' : 'your list'] : []), ...namesSent(files, photos?.beside !== undefined)], pictures ? ofWhat : null, pays.pays === ASK_WAY_COPY.planFirst ? COPY.onPlan : pays.pays && `${pays.pays}.`) }),
        short: pictures => COPY.short(plainName(writer), pictures ? shown.length : 0, files?.filter(({ name }) => isList(name)).length ?? 0, hasEyes && (pictures || shown.length === 0) ? road!.LOOKER : null, !files, namesSent(files, photos?.beside !== undefined)), pictures: shown.map(({ jpeg }) => jpeg), ...pays, ...(photos?.beside ? { needsPictures: true } : {}),
        full: pictures => [sentWords(writer, over, pictures ? shown.length : 0, pictures && isWhole, photos && pictures ? 'always' : undefined, photos?.canPaint && pictures ? photos.by ?? true : false, photos?.beside !== undefined).replace('If the program has to look closer, has a mistake, or its result looks wrong to the app', 'If it has to look closer, makes a mistake, or its result looks wrong'), ...(mine.isPlan && writer.id !== 'claude' && hasEyes ? [SIGN_IN_COPY.pastPlan] : []), ...(look.isMarked ? [COPY.marked] : []), ...(hasEyes && (pictures || shown.length === 0) ? [road!.photoSends(photos, files, shown.length > 0, look.isMarked !== true, isByKey(writer) ? 'key' : mine.isPlan ? 'plan' : unlessPlan(claude?.paidBy), mine.stay !== null && look.isMarked !== true), ...(files && firstThree(files) ? [COPY.threeSeen] : [])] : []), ...new Set([addedBy(writer.id), hasEyes && !isByKey(writer) ? addedBy('claude') : null].flatMap((one) => one ?? []))].join('\n'),
        text: wish => (wish.pictures ? atDesk(photos ? road!.withPlaceLeft(taskFor(mine, wish, []), photos, files) : taskFor(mine, wish, []), wish.words) : null) ?? `${writer.id === 'claude' || isByKey(writer) ? `${WRITER_SYSTEM}\n\n` : ''}${promptFor(photos && wish.pictures ? road!.photoPage(page, photos.canPaint) : page, photos && wish.pictures ? road!.withNumbersTold(road!.withPlaceLeft(taskFor(mine, wish, []), photos, files), files) : taskFor(mine, wish, []), [], PROGRAMS_FOR_A_WISH)}`,
      };
    },
    begin: (wish, send) => {
      const { hears, spent } = countKeySpend(send);
      return programRun(actions, seen, wish, hears, spent);
    },
  };
}

/** What the questions cost with a key is added to what pictures cost: both are one sum for the person. */
function countKeySpend(send: (event: AskFaceEvent) => void): { readonly hears: (event: AskFaceEvent) => void; readonly spent: (usd: number) => void } {
  let byKey = 0, pictures = 0, guessUsd = 0;
  const say = (): void => { send({ kind: 'spent', usd: pictures + byKey, guessUsd }); };
  return { hears: (event) => { if (event.kind !== 'spent') { send(event); return; } ({ usd: pictures, guessUsd = 0 } = event); say(); }, spent: (usd) => { byKey += usd; say(); } };
}

function programRun(actions: CanvasActions, seen: Seen | null, wish: AskWish, send: (event: AskFaceEvent) => void, onKeySpent: (usd: number) => void): AskRoadRun {
  /** The key was taken for the next turn alone. */
  let takesKey = false;
  /** With the saved key: one wish, one sum, whatever is said after it. A further one only by a press under its own price. */
  let allowance: WishAllowance | null = null;
  const keyPrice = () => (seen && isByKey(seen.writer) ? priceOfPress(seen.writer, waysOf(seen, wish) ? 'always' : gearOf(seen.writer.id).look, seen.hasEyes) : null), keyLeftUsd = (): number => (allowance ? Math.max(0, allowance.mostUsd - allowance.spentUsd) : 0);
  /** Too little is left for even an everyday answer. */
  const isSpent = (): boolean => { const price = keyPrice(); return price !== null && allowance !== null && keyLeftUsd() < price.aboutUsd; };
  let stop = new AbortController(), /** What is shown. */ last: Result | null = null, /** The last one that waited for Keep: the first three of many take its place only on the screen. */ stood: Result | null = null, now: Turn | null = null, question: { readonly asked: string; readonly program: string; readonly mends: Mend | null } | null = null, answers: NonNullable<ProgramTask['answers']> = [], /** Those that a try came to its end with, good or not: Stop takes back only what was said since. */ settled = answers, /** What was said of single photos: for the next wish about all of them, never for another single one. */ ofOnes: typeof answers = [], live: ProgramLive | null = null, /** Why the photo does not show the result. */ hindered: string | null = null, /** A result lies there and waits for Keep. */ stands = false, /** The plan that stands. */ asked: AskPlan | null = null, /** The person looks at the price, or at an offer. */ priced: ((yes: LacksClick | null) => void) | null = null, /** What the offer is about. */ offered: Lacks | null = null, /** Not Now to the cut-out model: the way without the photo tools. */ isByHand = false, /** Not Now to it, and the photo tools go on. */ isCutDeclined = false, desk: PhotoDesk | null = null, /** Held out of `leaveBehind` while `keep()` settles: any not saved go to `leaveBehindToo`. */ heldBack: readonly UnsavedFile[] = [];
  /** Until the bar is closed. */
  const closed = new AbortController(), went = new WentWhere(), /** On their way into the project or Downloads right now. */ onTheWay = new Set<ProgramBoxResult>();
  /** Since the last Keep. */
  let undone = new Set<unknown>(), isFollowing = false;
  /** What the project's Undo takes back while this still lies there is made and not kept again. */
  const hearSettled = (projectId: string, refId: string, tile: string | undefined, outcome: KeptPhotoSettled): void => {
    const { takenBack, stayed } = went.settle(projectId, refId, tile, outcome);
    for (const one of takenBack) undone.add(one);
    if ((takenBack.length > 0 || stayed) && last) send({ kind: 'did anew', lines: [...(undone.size > 0 ? [COPY.takenBack(undone.size)] : []), ...(went.words ? [went.words] : [])], keeps: keepsOf(last) });
  };
  const followUndo = (): void => {
    undone = new Set();
    if (isFollowing) return;
    isFollowing = true;
    closed.signal.addEventListener('abort', hearOfUndo(hearSettled), { once: true });
  };
  const three = wish.files ? firstThree(wish.files) : null;
  /** What came of the look at those. */
  let threeSeen: 'all' | 'some' | 'none' = 'none';
  /** What was doubted in them: the same program makes them again with all the others, and nobody looks a second time. */
  let threeDoubts: readonly AskFaceDoubt[] = [];
  const doubtsOfThree = (one: Pick<Result, 'over' | 'results'>): readonly AskFaceDoubt[] => { if (threeDoubts.length === 0) return []; const made = new Set(fromWhich(one)); return threeDoubts.filter(({ name }) => name === undefined || made.has(name)); };

  /** Whether another photo is in front. */
  const isAside = (): boolean => Boolean(seen?.document) && useEditorStore.getState().document?.id !== seen?.document?.id;
  /** Somebody changed the photo under a result: it fits no more and cannot be kept, and the person hears that now and not at Keep. */
  const hinder = (words: string): void => {
    hindered = draftWords(words);
    if (now?.early) takeBack(now); else if (stands && isChanged()) gone(last);
  };
  /** Its photo does not show it: the person turned to another one, or the photo is not as it was. */
  const gone = (one: Result | null, note: string | null = null): void => { if (one?.lay && isAside()) void layAgain(one, note); else lose(); };
  /**
   * The one way for a result whose photo is not in front, however it came to that: it stands and waits for Keep like any other, says where it
   * is, and lies on its own photo again as soon as that one is back. Only a photo that is closed or changed ends it.
   */
  const layAgain = async (one: Result, note: string | null): Promise<void> => {
    const mine = stop = new AbortController(), document = seen!.document!, away: Result = { ...one, draft: null };
    one.draft?.drop(); stands = false; hindered = null; last = away; stood = away;
    send({ kind: 'started', who: null });
    const isBack = await untilInFront(document, mine.signal, () => { tell(away, [...(note ? [note] : []), COPY.ready(document.name)]); }).then(() => true, () => false), draft = isBack ? await away.lay!(mine.signal).catch(() => null) : null;
    if (mine !== stop) { if (draft !== null && typeof draft !== 'string') draft.drop(); return; }
    // They turned away again while it was being laid.
    if (isBack && (draft === null || typeof draft === 'string') && isAside()) { void layAgain(away, note); return; }
    if (draft === null || typeof draft === 'string') { lose(draft === null || draftWords(draft) === TROUBLE.changed ? goneWords() : draft); return; }
    show({ ...away, draft }, note, true);
  };
  /** Why nothing lies on the photo, as it truly is. */
  const goneWords = (): string => {
    const was = seen?.document, front = useEditorStore.getState().document, tabs = useDocumentTabsStore.getState().tabs.map(({ session }) => session?.document);
    if (!was || front?.id === was.id) return TROUBLE.changed;
    return tabs.includes(was) ? COPY.notInFront(was.name) : tabs.some((one) => one?.id === was.id) ? TROUBLE.changed : COPY.closed;
  };
  const isChanged = (): boolean => hindered === TROUBLE.changed;
  /** New layers fit no other photo. Files that were made beside them are files all the same, and so is the picture behind a new layer. */
  const lose = (words = goneWords()): void => {
    const files = last ? asFiles(last) : [];
    last?.draft?.drop(); stands = false; hindered = null;
    if (last && files.length > 0) { show({ ...last, results: files, outcome: { ...last.outcome, results: files }, lines: [COPY.filesStay], doubts: last.picture && files.includes(last.picture) ? last.doubts.map(({ box: _box, ...doubt }) => doubt) : [], draft: null, lay: null, picture: null }, words, true); return; }
    last = null; stood = null;
    send({ kind: 'started', who: null }); send({ kind: 'done', how: 'gave up', words });
  };
  /** What was seen early goes again: a fault was found in it, or its photo is another now. */
  const takeBack = (was: Turn): void => {
    const { before, early } = was;
    if (!early) return;
    was.early = undefined; early.one.draft?.drop();
    if (last === early.one) last = before;
    send({ kind: 'did', lines: [] });
  };
  /** The result as soon as it stands, while somebody still looks at it. Nothing waits for this, and only a seen fault changes it. */
  const showEarly = async (was: Turn, from: () => Promise<Ended>, says: ProgramLive, signal: AbortSignal): Promise<void> => {
    if (was.early || was.isFirstThree || was.goesOn || was.halves || was.mends) return;
    const made = await from().catch(() => null), one = made?.outcome.answer?.did === 'done' ? await resultOf(was, made, 'isSame' in made ? made : null, signal).catch(() => null) : null;
    if (!made || !one || typeof one === 'string') return;
    if (signal.aborted || now !== was || was.early || was.isLaying || one.results.length === 0 || isAway(one)) { one.draft?.drop(); return; }
    was.before?.draft?.show(false);
    was.early = { from, one, ran: 'ran' in made ? made.ran : made.outcome }; last = one; hindered = null;
    one.draft?.show(true);
    if (!was.early) return;
    says.made({ ...one.outcome, results: one.results }, one.draft !== null && (one.draft.after.width !== one.draft.document.width || one.draft.after.height !== one.draft.document.height));
    send({ ...didOf(one, []), isEarly: true });
  };
  /** What was done, and what Keep would keep. */
  /** What a program asks the person to look at is a doubt at the new layer it speaks of. */
  const looksOf = ({ draft, lines }: Result): ReturnType<typeof askedLooks> => {
    if (!draft) return { lines, doubts: [] };
    const { after, document: was } = draft, before = new Set(was.layers.map(({ id }) => id));
    return askedLooks(lines, after.layers.flatMap(({ id, name }) => { const box = before.has(id) ? null : boxOfLayer(after, name); return box ? [{ name, box }] : []; }), after);
  };
  const didOf = (one: Result, first: readonly string[], looks = looksOf(one)): Extract<AskFaceEvent, { readonly kind: 'did' }> => ({ kind: 'did', lines: [...first, ...looks.lines, ...(hindered ? [hindered] : [])], doubts: [...one.doubts, ...looks.doubts], keeps: keepsOf(one), ...(one.others?.length ? { others: one.others.length } : {}), ...(one.isUnfinished ? { isUnfinished: true } : {}), ...(one.lay ? {} : { fresh: freshOf(one) }) });
  const tell = (one: Result, first: readonly string[]): void => {
    send(didOf(one, first));
    send({ kind: 'done', how: 'finished' });
  };
  /** Shows a finished result: the new one, or the one from before when a try after it was stopped or failed. */
  const show = (made: Result, note: string | null, isAnew: boolean): void => {
    const one = made;
    settled = answers;
    if (isAway(one)) { void layAgain(one, note); return; }
    const names = one.over?.map(({ name }) => name) ?? null;
    const says = isAnew ? programLive(send, { who: null, files: names, allFiles: null }) : live;
    last = one; hindered = null;
    one.draft?.show(true);
    if (isChanged()) { gone(one, note); return; }
    says?.made({ ...one.outcome, results: one.results }, one.draft !== null && (one.draft.after.width !== one.draft.document.width || one.draft.after.height !== one.draft.document.height));
    if (one.isFirstThree && wish.files) { const left = wish.files.length - (one.over?.length ?? 0); send({ kind: 'plans', plan: { words: [note ?? threeWords(one), ...one.doubts.slice(0, 3).map(({ name, why }) => (name ? `${name}: ${why}` : why))].join(' '), aboutUsd: 0, mostUsd: 0, gets: COPY.rest(left, eyesOnFiles() ? seen!.looker : null), files: left, ...(one.doubts.length > 0 ? { doubts: one.doubts } : {}) } }); return; }
    tell(one, note ? [note] : []);
    // Words alone are nothing that a later try could take away.
    stands = true; stood = one.results.length > 0 ? one : null;
  };
  /** Whether somebody else looks at what a wish makes of files, as the text before sending says. */
  const eyesOnFiles = (): boolean => seen?.hasEyes === true && (wish.pictures || (seen.photos ?? seen).look.pictures.length === 0);
  /** Files that were done without that look: all but the first three of many, or all when it ended before. */
  const unseenWords = (results: readonly ProgramBoxResult[], over: readonly File[] | null): string[] => { const count = eyesOnFiles() && wish.files ? madeBeside(results, over, three) : 0; return count === 0 ? [] : [!three || threeSeen === 'none' ? COPY.unseen : threeSeen === 'some' ? COPY.someSeen : COPY.onlyThree(seen!.looker, count)]; };

  /** What a turn over files had finished when it ended early. The first three of many are made again with all of them, and a program that lied about one result is believed in none. */
  const finishedOf = (turnNow: Turn, error: unknown): Result | null => {
    const { finished, goesOn, halves, isFirstThree, mends, over, program, record: { stoppedAt, unread } } = turnNow;
    if (halves) return halves;
    // The set it belongs to stands.
    if (mends) return null;
    const names = over?.map(({ name }) => name) ?? [], made = isFirstThree || (error instanceof ProgramBoxError && ['result', 'reply'].includes(error.code) && !isFull(error)) ? [] : finished.forPerson(names);
    if (made.length === 0) return null;
    const { others, unsure } = finished.notReached(names.filter(name => !unread.has(name) && !stoppedAt.has(name)), program), leftOut = leftOutOf(turnNow), { isOneRun, results } = besideEachOther(goesOn?.results ?? [], made, (goesOn?.over ?? over ?? []).map(({ name }) => name)), left = over!.filter(({ name }) => others.includes(name));
    return {
      program, over: goesOn?.over ?? over, results, outcome: { answer: null, printed: '', results }, doubts: doubtsOfThree({ over: goesOn?.over ?? over, results }), draft: null, picture: null, isFirstThree: false, others: left, leftOut, saved: goesOn?.saved ?? new Set(),
      lines: [PROGRAM_BOX_COPY.stoppedEarly(results.length), ...(left.length > 0 ? [COPY.notDone(namesOf(others, 5))] : []), ...(unsure.length > 0 ? [PROGRAM_BOX_COPY.unsure(unsure)] : []), ...(!isOneRun ? [PROGRAM_BOX_COPY.twoHalves] : []), ...recordOf([], new Set(), leftOut.unread, made, '', leftOut.stoppedAt), ...unseenWords(results, goesOn?.over ?? over), COPY.originals],
    };
  };
  /** A turn ended before its end. What it finished stands; else the result from before; `words` say why, and are all there is when there is nothing. */
  const endEarly = (was: Turn | null, words: string | null, error: unknown = null): void => {
    const early = was?.early;
    if (words === null && early && was.stands === early.from) { was.before?.draft?.drop(); show(early.one, COPY.unchecked, true); return; }
    if (was?.stands && early) { void standing(was, was.stands); return; }
    if (was) takeBack(was);
    const some = was && (!was.stands || stood) && finishedOf(was, error);
    if (some) { was.before?.draft?.drop(); show(some, words, true); return; }
    // What was paid in a turn that is stopped is remembered; it takes the place of nothing the person had.
    if (was?.stands && !stood) { void standing(was, was.stands); return; }
    const old = stood ?? last;
    // What they took back goes to nobody with the next sentence.
    if (words === null) answers = settled; else settled = answers;
    if (old) { show(old, words === null || words === COPY.noChange || words === COPY.notThis ? words : `${COPY.lastAgain} ${words}`, true); return; }
    send({ kind: 'started', who: null });
    send(words === null ? { kind: 'done', how: 'stopped' } : { kind: 'done', how: 'gave up', words });
  };
  /** The result that a turn on the photo road had in hand: it is made, perhaps paid, and only its look or its mend is missing. */
  const standing = async (was: Turn, end: () => Promise<Ended>): Promise<void> => {
    const mine = stop;
    send({ kind: 'started', who: null });
    const one = await end().then(made => (made.outcome.answer?.did === 'refuse' ? plainSay(made.outcome.answer.say) : resultOf(was, made, 'isSame' in made ? { ...made, isUnseen: true } : null, mine.signal))).catch(() => null);
    if (mine !== stop) { if (one && typeof one !== 'string') one.draft?.drop(); return; }
    was.stands = null;
    if (one && typeof one !== 'string') { was.before?.draft?.drop(); was.early?.one.draft?.drop(); was.early = undefined; show(one, COPY.soFar, true); } else endEarly(was, one);
  };
  const fail = (words: string, mine: AbortController, error: unknown = null): void => {
    if (mine !== stop) return;
    const was = now;
    now = null;
    endEarly(was, words, error);
  };

  /** The set with the one that was made again. In words: why it stays as it was. */
  const mendedIn = ({ base, name }: Mend, { doubts: found, notes = [], outcome: { answer, results: made }, ...ended }: Ended, end: PhotoEnd | null): Result | string => {
    if (end?.isSame) return refusal() ?? COPY.noChange;
    if (made.length === 0) return (answer && plainSay(answer.say)) || NOTHING_CAME;
    const results = inItsPlace({ results: base.results, from: fromWhich(base) }, name, made);
    if (!results) return COPY.notMended(name);
    // Its old doubt is gone, so without a look it would pass for sure.
    const isSeen = end ? end.isUnseen !== true : 'seen' in ended && ended.seen === 'all', doubts = isSeen || found.length > 0 ? found : [COPY.mendUnseen];
    return { ...base, results, outcome: { ...base.outcome, results }, lines: [COPY.mended(name), ...(refusal() ? [refusal()!] : []), ...notes], doubts: [...base.doubts.filter(one => one.name !== name), ...doubts.map(one => (typeof one === 'string' ? { why: one, name } : { ...one, name }))] };
  };
  /** A finished run as the person sees it, its layers lying on the photo as a draft. In words: why it cannot be shown. */
  const resultOf = async (turnNow: Turn, ended: Ended, made: PhotoEnd | null, signal: AbortSignal, /** Of a wish; else its program ran once more, and nobody looked. */ isWish = true, /** Lies there already. */ lies: ProgramBoxDraft | null = null): Promise<Result | string> => {
    if (turnNow.mends) return mendedIn(turnNow.mends, ended, made);
    const { doubts, notes = [], outcome, program } = ended;
    const { before, goesOn, halves, isFirstThree, over, record: { looked } } = turnNow, front = made ? ASK_FRONT : program === before?.program ? before.front : undefined, leftOut = leftOutOf(turnNow), whole = (goesOn ?? halves)?.over ?? over, own = seen?.document;
    const { answer, printed } = outcome, { isOneRun, results } = besideEachOther(goesOn?.results ?? [], outcome.results, goesOn ? whole!.map(({ name }) => name) : []), layers = outcome.results.filter((one): one is LayerResult => one.kind === 'layer');
    if (made?.isSame) return refusal() ?? COPY.noChange;
    const lay = own && layers.length > 0 ? (stopped: AbortSignal) => openProgramBoxDraft(actions, own, layers, stopped, hinder, { frame: made?.frame ?? null, hidesPhoto: made?.hidesPhoto ?? false }) : null;
    // While another photo is in front it lies nowhere yet: whoever shows it waits for its own (layAgain).
    const laid = lies ? lies : lay ? useEditorStore.getState().document === own ? await lay(signal) : null : layers.length > 0 ? goneWords() : null, draft = lay && typeof laid === 'string' && isAside() ? null : laid;
    if (typeof draft === 'string') {
      // It cannot lie on the photo, but it is made, and perhaps paid: it can be saved.
      const files = [...results.filter(({ kind }) => kind !== 'layer'), ...(made?.picture ? [made.picture] : [])];
      return files.length === 0 ? draftWords(draft) : { program, front, over: whole, results: files, outcome: { ...outcome, results: files }, lines: [draftWords(draft), COPY.filesStay], doubts: made?.doubts ?? [], draft: null, picture: null, isFirstThree, saved: goesOn?.saved ?? new Set() };
    }
    const lines = [answer ? plainSay(answer.say) : printed, ...(layers.length > 0 && seen?.look.isMarked ? [made?.frame ? COPY.newSize : PROGRAM_BOX_COPY.onlyMarked] : []), refusal() ?? '', ...(isByHand && results.length > 0 ? [COPY.byHand] : []), ...(!isOneRun ? [PROGRAM_BOX_COPY.twoHalves] : []), ...(halves?.saved.size ? [COPY.anew] : []), ...notes, ...notesOf(results), ...(over ? recordOf(over, new Set([...looked, ...results.flatMap(one => (one.kind === 'move' ? [one.from] : []))]), leftOut.unread, [], answer?.say, leftOut.stoppedAt) : []), ...(isWish ? [] : unseenWords(results, whole)), ...(over && results.length > 0 && !saysOriginalsStand(answer?.say ?? '') ? [COPY.originals] : [])].filter(Boolean);
    return { program, front, over: whole, results, leftOut, outcome: { ...outcome, results }, lines: results.length === 0 && lines.length === 0 ? [NOTHING_CAME] : lines, doubts: isWish ? doubts.map(why => (typeof why === 'string' ? { why } : why)) : doubtsOfThree({ over: whole, results }), draft, lay, picture: made?.picture ?? null, heard: answers.length, ...(made?.stay ? { stay: made.stay } : {}), ...(made?.isUnfinished ? { isUnfinished: true } : {}), isFirstThree, saved: goesOn?.saved ?? new Set() };
  };

  /** One turn over the open photo or over files. Not a wish: the last program once more, on all of them or on those it had not come to, and no model is asked. */
  const turn = async (over: readonly File[] | null, isFirstThree: boolean, isWish: boolean, goesOn: Result | null = null, halves: Result | null = null, mends: Mend | null = null): Promise<void> => {
    const mine = new AbortController(), { signal } = mine, own = seen?.document ?? null, isThere = own !== null && isStillThere(own), document = !over && isThere ? own : useEditorStore.getState().document, before = last, was: Turn = { over, isFirstThree, finished: new FinishedFiles(), record: newRecord(), goesOn, halves, mends, before, program: before?.program ?? '', stands: null, paidBefore: paidSoFar() };
    // What still runs or waits for the price gives way to what the person says now.
    stop.abort(); stop = mine; stands = false; now = null;
    if (!seen) { send({ kind: 'started', who: null }); fail(TROUBLE.unavailable, mine); return; }
    if (!over && (!document || document !== seen.document)) { lose(); return; }
    now = was;
    const readying: Partial<Record<'cut' | 'engine', Promise<boolean>>> = {}, ready = (what: 'cut' | 'draw' | 'look'): Promise<boolean> => (what === 'look' && looks ? Promise.resolve(true) : readying[what === 'cut' ? what : 'engine'] ??= getReady(what, signal));
    const { port } = seen, writer = takesKey ? KEY_WRITER_ONCE : seen.writer, byKey = isByKey(writer), photos = isWish ? waysOf(seen, wish) : null, said = mends?.answers ?? answers, { ai } = getPlatformHost(), isStillOpen = (): void => { if (!over) checkStillThere(document!); }, inFront = (): Promise<void> => untilInFront(document!, signal, () => { send({ kind: 'saying', words: COPY.aside(document!.name) }); });
    // In the click itself: the consent is for these words, this writer and this photo.
    const consent = isWish ? consentToWrite(writer, document?.id ?? 'files', photos ? 'always' : undefined, seen.hasEyes, byKey && !takesKey ? allowance : null) : null;
    if (consent && byKey && !takesKey) allowance = consent.allowance;
    const paid = (usd: number): void => { if (consent) consent.allowance.spentUsd += usd; onKeySpent(usd); };
    const looks = consent && byKey && getPlatformHost().askWay ? looksByKey(getPlatformHost().askWay!, purseOf(consent, paid)) : undefined, tells = mends ? besideTheOthers(mends) : send, says = programLive(tells, { who: isWish ? plainName(writer) : null, files: (mends?.base.over ?? over)?.map(({ name }) => name) ?? null, allFiles: isFirstThree ? wish.files!.length : null });
    live = says; takesKey = false;
    /** The programs of this turn; the road may run one again for its next step. Only the first with an empty layer goes back for it, and never the last. */
    const ran = new Set<string>();
    let emptyIn: string | null = null;
    const run = async (text: string, tools?: ProgramBoxTools, kept?: Parameters<PhotoJob['run']>[2], front?: Front, leftOpen?: BoxStart['leftOpen']): Promise<ProgramBoxOutcome> => {
      isStillOpen();
      // Its layers are read while it runs, and only those of the photo in front can be.
      if (!over && (!photos?.flat || document!.layers.length > 1)) await inFront();
      was.program = text;
      const mayMend = isWish && ran.add(text).size < PROGRAMS_FOR_A_WISH && (emptyIn ?? text) === text;
      // With the photo tools a run may have been handed stand-ins: only what the road calls finished is. What is made of one may well be empty, and no writer can mend that.
      let standsIn = false;
      const seenTools = tools && { ...tools, answer: async (...asked: Parameters<ProgramBoxTools['answer']>) => { const given = await tools.answer(...asked); standsIn ||= isStandInAnswer(given); return given; } };
      try { const wished = [wish.words, ...said.map(one => one.said)].join('\n'), outcome = withoutHelpers(await runProgramOver({ port, program: text, front, leftOpen, over, document, record: was.record, ...(over ? {} : { inFront }), finished: tools ? new FinishedFiles() : was.finished, live: () => (signal.aborted ? null : says), isWish, signal, photos: seenTools ? { tools: seenTools, flat: photos?.flat ?? null, ...(photos?.beside ? { beside: photos.beside.name } : {}), photo: desk!.photo, ...(kept ? { desk: kept } : {}) } : null }), wished, [...(over ?? []).map(({ name }) => name), ...(document ? [document.name] : [])]);
        if (mayMend && !standsIn && outcome.answer?.missing) emptyIn = text;
        const settled = withoutEmpty(outcome, wished, mayMend, standsIn); says.ran(settled); return settled; } catch (error) { says.ran(null); throw error; }
    };
    try {
      if (isWish && !ai && !byKey) throw new WriterError('failed');
      // One of many: nothing of the others is read for it, so nothing of them can leave.
      const asSeen = mends ? await onlyThese(seen, photos, over!, signal) : { ...seen, photos }, way = asSeen.photos, { look } = way ?? asSeen;
      if (signal.aborted) return;
      const pictures = wish.pictures ? look.pictures : [], leaving = isWish ? fixWhatMayLeave(over ? null : document, look.open, wish.pictures, askConnected(ai, consent!, (piece) => { if (!signal.aborted) says.piece(piece); }, paid), checkStillThere) : null;
      const task = taskFor(asSeen, wish, said);
      let made: PhotoEnd | null = null;
      if (way && leaving) {
        const road = await import('./photoRoad');
        desk ??= road.photoDesk(wish.files, document, closed.signal, way.beside, () => (document ? untilInFront(document, closed.signal, () => { send({ kind: 'saying', words: COPY.aside(document.name) }); }) : Promise.resolve()));
        made = await road.takePhotoRoad({
          way, isOneOfSet: mends !== null, goesOn: over ? null : goesOnFrom(before, seen.stay, wish.words, answers), looks, ...(byKey ? { leftUsd: () => consent!.allowance.mostUsd - consent!.allowance.spentUsd } : {}), desk, document: over ? null : document, wish: wishSoFar(task.words, said), task, page, front: ASK_FRONT, project: projectOf(over)?.projectId ?? null, files: over, look: gearOf(writer.id).look, port, ask: leaving.ask, hasNext: nextOf(writer) !== undefined, isPlan: !byKey && seen.isPlan, run, checkStillOpen: isStillOpen, live: says, send: tells, signal, ready, agree: async plan => await pressed(plan, signal) !== null,
          read: () => [...was.record.looked, ...[...was.record.layers].map(name => COPY.layer(name))], onStands: (end, isHandedIn = false) => { was.stands = end; if (!was.isAtDesk || isHandedIn) void showEarly(was, end, says, signal); }, onDesk: () => { was.isAtDesk = true; },
        });
      }
      let written: Ended = made ?? (leaving
        ? await writeProgram({ ask: leaving.ask, look: gearOf(writer.id).look, lookAt: outcome => glanceAtOutcome(outcome, leaving.open, over ?? [], port, signal), lookLarge: (outcome, numbers) => glanceLarge(outcome, numbers, over ?? [], port, signal), page, pictures, signal, task, run: text => run(text), onStep: (step) => { if (!signal.aborted) says.step(step); } })
        : { program: before!.program, outcome: await run(before!.program, undefined, undefined, before!.front), doubts: [] });
      if (signal.aborted) return;
      const { answer } = written.outcome;
      // The same program asks or refuses nothing new now: the two halves stand.
      if (halves && answer && answer.did !== 'done') { fail(plainSay(answer.say), mine); return; }
      if (answer?.did === 'ask') { takeBack(was); now = null; question = { asked: answer.say, program: written.program, mends }; send({ kind: 'asks', question: [refusal(), answer.say].filter(Boolean).join(' ') }); return; }
      // It ran to its end and stands by none of what it made on the way.
      if (answer?.did === 'refuse') { was.stands = null; fail(refusal() ?? plainSay(answer.say), mine); return; }
      if (!made && leaving && over && seen.hasEyes && (wish.pictures || look.pictures.length === 0)) {
        const road = await import('./photoRoad'), first = written as WrittenProgram;
        desk ??= road.photoDesk(wish.files, null, closed.signal);
        was.stands = () => Promise.resolve({ ...first, notes: unseenWords(first.outcome.results, over) });
        void showEarly(was, was.stands, says, signal);
        const looked = await road.lookOverFiles({ ask: leaving.ask, asks: seen.asks, looks, desk, files: over, first, live: says, page, pictures: look.pictures, port, run: text => run(text), send: tells, signal, task, wish: wishSoFar(wish.words, said) });
        written = looked;
        if (isFirstThree) threeSeen = looked.seen;
        was.stands = null;
        if (signal.aborted) return;
      }
      was.isLaying = true;
      const seenAs = was.early?.ran === ('ran' in written ? written.ran : written.outcome) && useEditorStore.getState().document === own ? was.early.one.draft : null, one = await resultOf(was, written, made, signal, isWish, seenAs);
      if (signal.aborted) { if (typeof one !== 'string' && one.draft !== seenAs) one.draft?.drop(); return; }
      if (typeof one === 'string') { was.stands = null; fail(one, mine); return; }
      // An answer in words takes the place of nothing that waits for Keep: it is said beside it.
      const had = stood ?? before;
      if (isWish && one.results.length === 0 && had && had.results.length > 0) { takeBack(was); now = null; was.stands = null; show(had, [...one.lines, ...one.doubts.map(({ why }) => why)].join(' '), true); return; }
      now = null;
      if (goesOn && !areOneRun(goesOn.results, written.outcome.results, goesOn.over!.map(({ name }) => name))) {
        // It counted from 1 again, or its list knows only the second half. Once over all files costs no question.
        const { leftOut } = one;
        void turn(goesOn.over!.filter(({ name }) => !leftOut?.unread.has(name) && !leftOut?.stoppedAt.has(name)), false, false, null, one);
        return;
      }
      if (mends) ofOnes = [...ofOnes, ...mends.answers.slice(answers.length)];
      else if (isWish) threeDoubts = isFirstThree ? one.doubts : [];
      before?.draft?.drop();
      if (!seenAs) was.early?.one.draft?.drop();
      show(one, null, false);
    } catch (error) {
      if (signal.aborted) return;
      if (isWish && error instanceof WriterError && error.code === 'plan-used-up' && await takesTheKey(photos !== null, error.until, signal)) { if (!signal.aborted) { takesKey = true; void turn(over, isFirstThree, true, goesOn, null, mends); } return; }
      if (signal.aborted) return;
      const code = error instanceof WriterError || error instanceof ProgramBoxError ? error.code : 'crashed';
      fail(over && was.record.unread.size === over.length ? PROGRAM_BOX_COPY.unreadable(over.length) : (OF_ITS_OWN.has(code) ? null : refusal()) ?? (code === 'changed' ? goneWords() : (error instanceof WriterError ? error.says : undefined) ?? TROUBLE[code]), mine, error);
    }
  };
  /** What a single photo of the set looks like to whoever is asked: as the press on the whole set did it, and with nothing of the others. */
  const onlyThese = async (all: Seen, way: PhotoWay | null, files: readonly File[], signal: AbortSignal): Promise<Seen> => {
    if (!way) return { ...all, files, photos: null, look: await glanceAtFiles(files, all.port, signal) };
    const own = await (await import('./photoRoad')).photoWay(files, null, way.canPaint, all.port, signal, way.by, way.asks);
    if (!own) throw new ProgramBoxError('input');
    return { ...all, files, photos: own, look: own.look };
  };
  /** The others stay done on the screen while one is made again, also when its work begins anew. */
  const besideTheOthers = ({ base, name }: Mend) => (event: AskFaceEvent): void => {
    send(event);
    if (event.kind !== 'started' && event.kind !== 'went back') return;
    const from = fromWhich(base);
    base.results.forEach((one, at) => { if (from[at] && from[at] !== name) send({ kind: 'made', name: one.name, from: from[at], ...(one.kind === 'picture' ? { picture: () => bitmapOf(one) } : {}) }); });
  };
  /** Null: this one cannot be made again alone, or the set is not finished. */
  const mendOf = ({ name, on, why }: AskFaceDoubt): Mend | null => {
    const base = last;
    if (!seen || !base || base !== stood || now || base.isFirstThree || base.others?.length || !wish.files || !base.over || name === undefined) return null;
    const set = { results: base.results, from: fromWhich(base) }, over = filesForOne(base.over, base.program, set, name);
    return over && { base, name, over, answers: [...answers, { asked: `${COPY.wrong}\n${base.program}`, said: COPY.mendSaid(name, /[.!?…]$/u.test(why) ? why : `${why}.`, on ? COPY.mendPlace([on.box.left, on.box.top, on.box.left + on.box.width, on.box.top + on.box.height].map(Math.round)) : '', namesMadeOf(set, name)) }] };
  };
  /** At the plan's limit, and only with a saved key: its price stands there, and nothing is paid without the press on it. */
  const takesTheKey = async (hasTools: boolean, until: number | undefined, signal: AbortSignal): Promise<boolean> => {
    const state = await getPlatformHost().askWay?.state({}).catch(() => null), price = priceOfPress(KEY_WRITER_ONCE, hasTools ? 'always' : gearOf(KEY_WRITER_ONCE.id).look, seen?.hasEyes === true);
    if (!state?.ok || !state.value.hasKey || !price) return false;
    return await pressed({ words: `${usedUpWords(until)} ${COPY.onKey}`, ...price, price: `${ASK_WAY_COPY.keyFirst(price)}.`, gets: COPY.onKeyGets }, signal) !== null;
  };
  /** In the press under the new price the first sum ends. No leaves everything as it was. */
  const newAllowance = async (): Promise<boolean> => {
    const price = keyPrice()!, mine = new AbortController(), { signal } = mine;
    stop.abort(); stop = mine; now = null;
    if (last?.over) programLive(send, { who: null, files: last.over.map(({ name }) => name), allFiles: null }).made(last.outcome); else send({ kind: 'started', who: null });
    const isYes = await pressed({ words: COPY.keyOver(moneyText(allowance!.spentUsd)), ...price, price: `${ASK_WAY_COPY.keyFirst(price)}.`, gets: COPY.onKeyGets }, signal) !== null;
    if (isYes) allowance = null;
    return isYes;
  };
  /** Asked once in a turn. A look alone needs the engine, a cut the model; both are offered together. */
  const getReady = async (what: 'cut' | 'draw' | 'look', signal: AbortSignal): Promise<boolean> => {
    const isCut = what === 'cut', cutter = isCut ? await lacksModel() : { model: false }, lacks: Lacks = { ...cutter, engine: !cutter.hasSpare && seen?.isEngineOff === true && await isEngineOff(), ...(what === 'draw' ? { draws: true } : {}) };
    if (!lacks.model && (isCut || !lacks.engine)) return true;
    if (isCut && isCutDeclined) return false;
    if (isCut && hasNoFinderAtDesk && now?.isAtDesk && !lacks.hasSpare) { isByHand = true; return false; }
    const isHere = await provide(lacks, (plan) => { offered = lacks; return pressed(plan, signal).finally(() => { offered = null; }); }, (words) => { if (!signal.aborted) send({ kind: 'saying', words }); }, signal);
    if (isHere && lacks.engine && seen) seen = { ...seen, isEngineOff: false };
    return isHere;
  };
  const pressed = (plan: AskPlan, signal: AbortSignal): Promise<LacksClick | null> => new Promise((done) => {
    const end = (yes: LacksClick | null): void => { priced = asked = null; signal.removeEventListener('abort', no); done(yes); }, no = (): void => end(null);
    if (signal.aborted) { done(null); return; }
    signal.addEventListener('abort', no, { once: true });
    priced = end; asked = plan; send({ kind: 'plans', plan });
  });
  const refuses = (words: string): boolean => { if (!isUndressingWish(words)) return false; send({ kind: 'started', who: null }); fail(COPY.notThis, stop); return true; };
  /** Why the image model draws nothing now. The app says it by itself, once: a writer may leave it out, or say that other words would help. */
  const refusal = (): string | null => desk?.memory?.paid.refusal ?? null;
  /** Pictures on the person's own plan cost no money, and are lost as badly. */
  const paidSoFar = (): number => { const paid = desk?.memory?.paid; return paid === undefined ? 0 : paid.usd + (seen?.photos?.by === undefined ? 0 : paid.pictures); }, hasPaid = (): boolean => paidSoFar() > 0;
  /** No to a price when something is paid already and nothing stands yet: the work goes on without more pictures. With a result from before, only for what this sentence itself has paid. */
  const goesOnAtNo = (): boolean => now !== null && !now.stands && (stood ? paidSoFar() > now.paidBefore : hasPaid());
  /** Nobody waits any more for what still runs. */
  const halt = (): Turn | null => { const was = now; stop.abort(); stop = new AbortController(); live = null; now = null; question = null; return was; };

  if (!refuses(wish.words)) void turn(three ?? wish.files, three !== null, true);
  return {
    get intoProject() { return projectOf(wish.files) !== null; },
    get nextPays() { return keyPrice() ? isSpent() ? ASK_WAY_COPY.keyAsks : ASK_WAY_COPY.keyLeft(keyLeftUsd()) : undefined; },
    get sendsAtNo() { return offered ? offered.draws === true || (offered.model && !offered.hasSpare) : asked?.withWords !== undefined && goesOnAtNo(); },
    get stillGoes() { return { to: [...new Set([...(seen ? [plainName(seen.writer)] : []), ...(seen && eyesOnFiles() ? [seen.looker] : [])])].join(' and '), hasPictures: wish.pictures || eyesOnFiles() }; },
    agree(_mostUsd, click = { type: 'agreed' }) {
      if (priced) {
        // The photo has changed while the price stood there: nothing of it leaves and nothing is paid.
        if (!wish.files && !(seen?.document && isStillThere(seen.document))) { const was = halt(); if (was?.stands && !stood) void standing(was, was.stands); else lose(); } else priced(click);
      } else if (last?.others?.length) void turn(last.others, false, false, last); else if (wish.files) void turn(wish.files, false, false);
    },
    goWithout() {
      if (!priced || !offered || !seen) return;
      // At the desk a new start would throw away what is kept there: it hears that there is no finder, and draws the outline itself.
      if (now?.isAtDesk && offered.model && !offered.hasSpare) { hasNoFinderAtDesk = isByHand = true; priced(null); return; }
      declineLacks(offered);
      isCutDeclined ||= offered.model && !offered.hasSpare;
      // The way without the photo tools knows no added image and none that was drawn and paid: there this one cut refuses, and the work goes on.
      if (!offered.model || offered.hasSpare || !now || seen.photos?.beside || hasPaid()) { priced(null); return; }
      // In the click itself, for the words are sent once more, without the photo tools.
      const { isFirstThree, mends, over } = now;
      isByHand = true; seen = { ...seen, photos: null, hasEyes: over !== null && !offered.engine };
      void turn(over, isFirstThree, true, null, null, mends);
    },
    stop() {
      if (priced && goesOnAtNo()) { priced(null); return; }
      endEarly(halt(), null);
    },
    holds: () => stood !== null || (now?.stands != null && !now.isFirstThree) || (now !== null && !now.isFirstThree && now.finished.forPerson(now.over?.map(({ name }) => name) ?? []).length > 0) || hasPaid(),
    still(words) {
      if (refuses(words)) return;
      if (isSpent()) { void newAllowance().then((yes) => { if (yes) this.still(words, 0); }); return; }
      if (question?.mends) { const { asked, mends } = question; question = null; void turn(mends.over, false, true, null, null, { ...mends, answers: [...mends.answers, { asked, said: words }] }); return; }
      answers = [...answers, ...ofOnes, question ? { asked: question.asked, said: words } : { asked: `${COPY.wrong}\n${last?.program ?? ''}`, said: words }];
      question = null; ofOnes = [];
      // Of many files the first three again: what was said may change them all.
      void turn(three ?? wish.files, three !== null, true);
    },
    mendGoes(doubt) {
      const mends = mendOf(doubt);
      if (!mends || !seen) return null;
      const { hasPictures, to } = this.stillGoes, pays = keyPrice() ? this.nextPays : paysFor(seen.writer, seen.photos !== null, seen.hasEyes).pays;
      return [COPY.mendGoes(to, mends.name, mends.over.flatMap(({ name }) => (name === mends.name ? [] : [name])), hasPictures), ...(pays ? [`${pays}.`] : [])].join(' ');
    },
    mend(doubt) {
      // The person's own words, where they saw the fault.
      if (refuses(doubt.why)) return;
      const mends = mendOf(doubt);
      if (!mends) return;
      if (isSpent()) { void newAllowance().then((yes) => { if (yes) void turn(mends.over, false, true, null, null, mends); }); return; }
      void turn(mends.over, false, true, null, null, mends);
    },
    before(shows) { last?.draft?.show(!shows); },
    async keep(leaveOut, onStep, undecided = []) {
      if (!last) return NOTHING_CAME;
      if (isAway(last)) return !isStillThere(seen!.document!) ? goneWords() : isAside() ? COPY.ready(seen!.document!.name) : COPY.laying;
      // They take it as it is: nobody has to look any more.
      if (now?.early && last === now.early.one) { const { before, early } = halt()!; before?.draft?.drop(); show(early!.one, null, true); }
      const one = last, given = new Map((one.over ?? []).map(file => [file.name, file])), names = fromWhich(one);
      if (one.draft && !one.isLaid) {
        const refusal = one.draft.keep();
        if (refusal) return draftWords(refusal) === TROUBLE.changed ? goneWords() : refusal;
        rememberKeptWish(newestStep(), wish.words);
        if (one.stay && seen?.document) keepStay(newestStep(), seen.document.id, one.stay);
        one.isLaid = true;
      }
      // What lies in Downloads or on the photo already is not kept a second time.
      followUndo();
      const wanted = one.results.filter((result, at) => result.kind !== 'layer' && !leaveOut.includes(names[at] ?? result.name) && !undecided.includes(names[at] ?? result.name)), project = projectOf(one.over), pictures = project ? picturesFor(one.results, names, one.over!) : null, inProject = wanted.filter(result => pictures?.has(result) && !one.saved.has(result)), open = wanted.filter(result => !pictures?.has(result) && !one.saved.has(result)), todo = [...inProject, ...open];
      for (const result of todo) onTheWay.add(result);
      try {
        if (project && pictures && inProject.length > 0) {
          await went.press(project.projectId, () => project.keep(project.projectId, inProject.map((result) => went.asWeLeftIt(project.projectId, pictures.get(result)!)), wish.words, closed.signal,
            (at) => { onStep(PROGRAM_BOX_COPY.saving(at, inProject.length)); }, (at, how, saved) => { const result = inProject[at]!; one.saved.add(result); onTheWay.delete(result); went.picture(pictures.get(result)!, how, saved, () => { one.saved.delete(result); }); }));
          if (!closed.signal.aborted && inProject.some(result => !one.saved.has(result))) throw new Error(PROGRAM_BOX_COPY.notSaved);
        }
        await saveResults(open, name => given.get(name), (at) => { onStep(PROGRAM_BOX_COPY.saving(at, open.length)); }, (result) => { one.saved.add(result); onTheWay.delete(result); if (project) went.file(result); }, () => closed.signal.aborted);
      } catch (error) {
        const why = error instanceof Error ? error.message : PROGRAM_BOX_COPY.notSaved, missing = todo.filter(result => !one.saved.has(result)).length;
        // What came through is kept, and the number on Keep is that of the others.
        if (missing < todo.length && !closed.signal.aborted) send({ kind: 'did anew', lines: project && went.words ? [went.words] : didOf(one, []).lines, keeps: keepsOf(one) });
        if (project) return why;
        return [why, ...(one.isLaid ? [PROGRAM_BOX_COPY.keptButFiles(missing)] : missing < todo.length ? [PROGRAM_BOX_COPY.savedSome(todo.length - missing, todo.length)] : [])].join(' ');
      } finally {
        onTheWay.clear();
        if (heldBack.length > 0) {
          const missed = heldBack.filter(({ result }) => !one.saved.has(result));
          heldBack = [];
          if (missed.length > 0) leaveBehindToo(missed);
        }
      }
      if (closed.signal.aborted) return null;
      // While something waits, a photo they left out can still be taken back. After the last Keep, left out on purpose is not left behind.
      const waiting = one.results.filter((result, at) => result.kind !== 'layer' && undecided.includes(names[at] ?? result.name) && !one.saved.has(result));
      for (const result of one.results) if (waiting.length === 0 || result.kind === 'layer') one.saved.add(result);
      if (waiting.length > 0) { send({ kind: 'did anew', lines: [...(went.words ? [went.words] : []), COPY.keptSome(wanted.length, waiting.length)], keeps: keepsOf(one) }); return { went: went.words, waits: waiting.length }; }
      return project && went.words !== '' ? { went: went.words, kept: went.kept() } : null;
    },
    look: edge => (last?.draft ? lookAtDraft(last.draft.after, edge) : null),
    drop() { stands = false; closed.abort(); halt(); last?.draft?.drop(); stood?.draft?.drop(); last = null; stood = null; },
    leave() {
      const was = halt(), some = was && !was.stands && finishedOf(was, null), files = [some, stood].flatMap(one => (one ? asFiles(one).map(result => unsavedFile(one, result)) : []));
      const holding = files.filter(({ result }) => onTheWay.has(result)), nowLeft = files.filter(({ result }) => !onTheWay.has(result));
      if (holding.length > 0) heldBack = [...heldBack, ...holding];
      if (nowLeft.length > 0) leaveBehind([...filesLeftBehind(), ...nowLeft]);
      // Made, perhaps paid, and not looked at yet: its photo may be gone, so it goes on as a file.
      if (was?.stands && !was.isFirstThree) void was.stands().then((end) => { const { outcome: { results } } = end, { isSame, picture } = 'isSame' in end ? end : { isSame: false, picture: null }; if (!isSame) leaveBehindToo([...results.filter(({ kind }) => kind !== 'layer'), ...(picture ? [picture] : [])].map(result => unsavedFile(was, result))); }, () => undefined);
      this.drop();
    },
  };
}
