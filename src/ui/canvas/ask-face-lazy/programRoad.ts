/**
 * The road behind the face: the person's own model writes one small program, the box on this Mac runs it (writeProgram.ts). For
 * up to eight photos the program may call the photo tools (photoRoad.ts): only they can cost money, and the price is asked first.
 * All else costs nothing beside the person's own plan; of many files it does three first.
 */
import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import type { AskFaceDoubt, AskFaceEvent, AskPlan, AskRoad, AskRoadRun, AskSends, AskWish } from '@/lib/automation/askFace/askFace';
import { readProgramBoxFacts } from '@/lib/automation/generalImage/capability/programBoxFacts';
import { programBoxPort } from '@/lib/automation/program/programBoxPort';
import { firstThree, PROGRAMS_FOR_A_WISH, promptFor, WRITER_SYSTEM, type ProgramTask } from '@/lib/automation/program/programTask';
import { askConnected, consentToWrite, programWriters, writeProgram, WriterError, type ProgramWriter, type WriterTrouble } from '@/lib/automation/program/writeProgram';
import { gearOf } from '@/lib/automation/program/writerGears';
import { sourcesOf } from '@/lib/automation/programBox/manyNames';
import { ProgramBoxError, type ProgramBoxOutcome, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { runProgramInBox, type ProgramBoxPort, type ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { countNoun } from '@/lib/shell/copyFormat';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { readLayerPixels } from '@/ui/canvas/line-up-lazy/lineUpPhotosJob';
import { picturePacker } from '@/ui/canvas/program-box-lazy/packedPictures';
import { plainSay, PROGRAM_BOX_COPY, sentWords, writerName, writerTrouble } from '@/ui/canvas/program-box-lazy/programBoxCopy';
import { describeForProgram, openProgramBoxDraft, type ProgramBoxDraft } from '@/ui/canvas/program-box-lazy/programBoxDraft';
import { isPhotoFile, leavingOutUnread, notesOf, readForProgram, recordOf, saveResults } from '@/ui/canvas/program-box-lazy/programBoxResults';
import { glanceAtFiles, glanceAtOpen, glanceAtOutcome, type Glance } from '@/ui/canvas/program-box-lazy/programGlance';
import { programLive, type ProgramLive } from '@/ui/canvas/program-box-lazy/programLive';
import { checkStillOpen, fixWhatMayLeave } from '@/ui/canvas/program-box-lazy/whatMayLeave';

import type { PhotoDesk, PhotoEnd, PhotoWay } from './photoRoad';

const COPY = {
  short: (who: string, pictures: number) => `${who} gets your words and ${pictures > 1 ? 'small pictures' : pictures === 1 ? 'a small picture' : 'the names'}, with your own sign-in.`,
  originals: 'Your originals have not changed.', three: 'These three first. Do they look right?', threeNothing: 'Nothing had to be done with the first three. Go on with the others?', threeBeside: (count: number) => `The first three are not changed. ${count === 1 ? 'One new file was' : `${String(count)} new files were`} made beside them. Go on with the others?`, rest: (count: number) => `The other ${countNoun(count, 'file')} ${count === 1 ? 'is' : 'are'} done the same way, on this Mac. No extra cost.`,
  lastAgain: 'That did not work. This is the result from before.', notThis: 'Ask does not do this to a picture of a person.', wrong: 'Your program ran, and the person looked at its result. What is still wrong with it? Your program was:',
} as const;

/** What went wrong, for the person. They asked for a result; that a program made it is nobody's news here. */
const TROUBLE: Readonly<Record<WriterTrouble | ProgramBoxError['code'], string>> = {
  consent: 'Nothing was sent. Press the button again.', 'too-long': 'This is too much to send at once. Choose fewer files or use fewer words.', timeout: 'No answer came in two minutes. Nothing has changed.', cancelled: 'Stopped.',
  'no-program': 'No usable answer came back. Say it in other words, then try again.', 'not-kept': PROGRAM_BOX_COPY.notMended, changed: 'The photo has changed. Ask again.', failed: writerTrouble('failed'), program: PROGRAM_BOX_COPY.notMended, result: PROGRAM_BOX_COPY.notMended,
  time: 'This took too long and was stopped.', memory: 'This needed too much memory and was stopped.', crashed: 'The work ended unexpectedly. Nothing has changed.', reply: 'The work ended unexpectedly. Nothing has changed.', input: 'This is too much at once, or cannot be read.', busy: 'Something else is still at work. Try again in a moment.', unavailable: 'The work could not begin. Try again.',
};
const NOTHING_CAME = 'It finished, and nothing had to be changed.';
const draftWords = (words: string): string => (words === PROGRAM_BOX_COPY.changed ? TROUBLE.changed : words);

const page = Object.values(import.meta.glob<string>('/src/lib/automation/programBox/kit/PAGE.md', { eager: true, query: '?raw', import: 'default' }))[0] ?? '';
type LayerResult = Extract<ProgramBoxResult, { readonly kind: 'layer' }>;
interface Seen { readonly files: readonly File[] | null; readonly document: Document | null; readonly look: Glance; readonly writer: ProgramWriter; readonly port: ProgramBoxPort; /** With the photo tools; null where they cannot be had, and for many files. */ readonly photos: PhotoWay | null }
/** A result as it stands: what the face shows, and what Keep keeps. */
interface Result { readonly program: string; readonly over: readonly File[] | null; readonly results: readonly ProgramBoxResult[]; readonly outcome: ProgramBoxOutcome; readonly lines: readonly string[]; readonly doubts: readonly AskFaceDoubt[]; readonly draft: ProgramBoxDraft | null; readonly isFirstThree: boolean }

/** With the photo tools only when the small pictures go along: places are read off them. */
const waysOf = ({ photos }: Seen, { pictures }: AskWish): PhotoWay | null => (pictures ? photos : null);
const taskFor = (seen: Seen, wish: AskWish, answers: NonNullable<ProgramTask['answers']>): ProgramTask => {
  const { files } = seen, { pictures, words } = wish, { look } = waysOf(seen, wish) ?? seen;
  const sent = pictures ? look.pictures.length : 0;
  return { words, about: look.words, pictures: sent, answers, ...(sent === 0 && look.pictures.length > 0 ? { keepsPictures: true } : {}), ...(files && firstThree(files) ? { allFiles: files.length } : {}) };
};

/** The chosen file each result was made from; null for a layer, a list, and a picture made of several. */
const fromWhich = ({ over, results }: Pick<Result, 'over' | 'results'>): (string | null)[] => {
  const from = sourcesOf(results.map(({ name }) => name), (over ?? []).map(({ name }) => name), { anyKind: true });
  return results.map(one => (one.kind === 'layer' ? null : one.kind === 'move' ? one.from : from(one.name) ?? null));
};

/** What the first three came to: something to look at on them, only a list or the like beside them, or nothing. */
const threeWords = (one: Result): string => (one.results.length === 0 ? COPY.threeNothing : fromWhich(one).every(from => from === null) ? COPY.threeBeside(one.results.length) : COPY.three);

export function programRoad(actions: CanvasActions): AskRoad {
  let seen: Seen | null = null;
  return {
    async sends(files, signal): Promise<AskSends | null> {
      seen = null;
      const port = programBoxPort(), [writer] = await programWriters(getPlatformHost().ai), { document } = useEditorStore.getState(), over = files ? firstThree(files) ?? files : null;
      if (!port || !writer || signal.aborted) return null;
      const look = over ? await glanceAtFiles(over, port, signal) : document ? await glanceAtOpen(document) : { words: '', pictures: [], open: null };
      if (signal.aborted) return null;
      const can = over === files ? await (await import('./photoPorts')).photoToolsCan(signal).catch(() => null) : null, road = can?.ask ? await import('./photoRoad') : null;
      const photos = await road?.photoWay(files, document, can!.paint && usePaidImageGenerationPreference.getState().choice !== false, port, signal) ?? null;
      if (signal.aborted) return null;
      const mine: Seen = { files, document: files ? null : document, look, writer, port, photos }, shown = (photos ?? mine).look.pictures;
      seen = mine;
      return {
        short: COPY.short(writerName(writer), shown.length), pictures: shown.map(({ jpeg }) => jpeg), full: pictures => [sentWords(writer, over, pictures ? shown.length : 0, false, photos && pictures ? 'always' : undefined).replace('If the program has to look closer, has a mistake, or its result looks wrong to the app', 'If it has to look closer, makes a mistake, or its result looks wrong'), ...(photos && pictures ? [road!.photoSends(photos, writerName(writer))] : [])].join('\n'),
        text: wish => `${writer.id === 'claude' ? `${WRITER_SYSTEM}\n\n` : ''}${promptFor(photos && wish.pictures ? road!.photoPage(page, photos.canPaint) : page, taskFor(mine, wish, []), [], PROGRAMS_FOR_A_WISH)}`,
      };
    },
    begin: (wish, send) => programRun(actions, seen, wish, send),
  };
}

function programRun(actions: CanvasActions, seen: Seen | null, wish: AskWish, send: (event: AskFaceEvent) => void): AskRoadRun {
  let stop = new AbortController(), last: Result | null = null, question: { readonly asked: string; readonly program: string } | null = null, answers: NonNullable<ProgramTask['answers']> = [], live: ProgramLive | null = null, /** Why the photo does not show the result. */ hindered: string | null = null, /** A result lies there and waits for Keep. */ stands = false, /** The person looks at the price. */ priced: ((yes: boolean) => void) | null = null, desk: PhotoDesk | null = null;
  /** Until the bar is closed. */
  const closed = new AbortController();
  const three = wish.files ? firstThree(wish.files) : null;

  /** Somebody changed the photo under a result: it fits no more and cannot be kept, and the person hears that now and not at Keep. */
  const hinder = (words: string): void => {
    hindered = draftWords(words);
    if (stands && isChanged()) { send({ kind: 'started', who: null }); lose(); }
  };
  const isChanged = (): boolean => hindered === TROUBLE.changed;
  const lose = (): void => { last?.draft?.drop(); last = null; stands = false; send({ kind: 'done', how: 'gave up', words: TROUBLE.changed }); };
  /** Shows a finished result: the new one, or the one from before when a try after it was stopped or failed. */
  const show = (one: Result, note: string | null, isAnew: boolean): void => {
    const names = one.over?.map(({ name }) => name) ?? null;
    const says = isAnew ? programLive(send, { who: null, files: names, allFiles: null }) : live;
    last = one; hindered = null;
    one.draft?.show(true);
    if (isChanged()) { lose(); return; }
    says?.made({ ...one.outcome, results: one.results }, one.draft !== null && (one.draft.after.width !== one.draft.document.width || one.draft.after.height !== one.draft.document.height));
    if (one.isFirstThree && wish.files) { send({ kind: 'plans', plan: { words: note ?? threeWords(one), aboutUsd: 0, mostUsd: 0, gets: COPY.rest(wish.files.length - (one.over?.length ?? 0)), files: wish.files.length - (one.over?.length ?? 0) } }); return; }
    send({ kind: 'did', lines: [...(note ? [note] : []), ...one.lines, ...(hindered ? [hindered] : [])], doubts: one.doubts, keeps: fromWhich(one) });
    send({ kind: 'done', how: 'finished' });
    stands = true;
  };
  const fail = (words: string, mine: AbortController): void => {
    if (mine !== stop) return;
    if (last) show(last, words, true); else send({ kind: 'done', how: 'gave up', words });
  };

  /** One turn over the open photo or over files. `write` null: the last program once more, on all of them, and no model is asked. */
  const turn = async (over: readonly File[] | null, isFirstThree: boolean, isWish: boolean): Promise<void> => {
    const mine = new AbortController(), { signal } = mine, looked = new Set<string>(), unread = new Set<string>(), { document } = useEditorStore.getState();
    // What still runs or waits for the price gives way to what the person says now.
    stop.abort(); stop = mine; stands = false;
    if (!seen) { send({ kind: 'started', who: null }); fail(TROUBLE.unavailable, mine); return; }
    if (!over && (!document || document !== seen.document)) { send({ kind: 'started', who: null }); lose(); return; }
    const { port, writer } = seen, photos = isWish ? waysOf(seen, wish) : null, { look } = photos ?? seen, { ai } = getPlatformHost(), before = last;
    // In the click itself: the consent is for these words, this writer and this photo.
    const consent = isWish ? consentToWrite(writer, document?.id ?? 'files', photos ? 'always' : undefined) : null, says = programLive(send, { who: isWish ? writerName(writer) : null, files: over?.map(({ name }) => name) ?? null, allFiles: isFirstThree ? wish.files!.length : null });
    live = says;
    const run = async (text: string, tools?: ProgramBoxTools): Promise<ProgramBoxOutcome> => {
      if (!over) checkStillOpen(document);
      try { const ran = await runOver(port, text, over, document, signal, looked, unread, says, isWish, tools ? { tools, flat: photos?.flat ?? null, photo: desk!.photo } : null); says.ran(ran); return ran; } catch (error) { says.ran(null); throw error; }
    };
    try {
      if (isWish && !ai) throw new WriterError('failed');
      const pictures = wish.pictures ? look.pictures : [], leaving = isWish ? fixWhatMayLeave(over ? null : document, look.open, wish.pictures, askConnected(ai!, consent!, (piece) => { if (!signal.aborted) says.piece(piece); })) : null;
      const task = taskFor(seen, wish, answers);
      let made: PhotoEnd | null = null;
      if (photos && leaving) {
        const road = await import('./photoRoad');
        desk ??= road.photoDesk(wish.files, document, closed.signal);
        made = await road.takePhotoRoad({ way: photos, desk, wish: [wish.words, ...answers.map(({ said }) => said)].join('\n'), task, page, files: over, look: gearOf(writer.id).look, port, ask: leaving.ask, run, live: says, send, signal, agree: plan => pressed(plan, signal) });
      }
      const written = made ?? (leaving
        ? await writeProgram({ ask: leaving.ask, look: gearOf(writer.id).look, lookAt: outcome => glanceAtOutcome(outcome, leaving.open, over ?? [], port, signal), page, pictures, signal, task, run: text => run(text), onStep: (step) => { if (!signal.aborted) says.step(step); } })
        : { program: before!.program, outcome: await run(before!.program), doubts: [] });
      if (signal.aborted) return;
      const { answer, printed } = written.outcome;
      if (answer?.did === 'ask') { question = { asked: answer.say, program: written.program }; send({ kind: 'asks', question: answer.say }); return; }
      if (answer?.did === 'refuse') { fail(plainSay(answer.say), mine); return; }
      const { results } = written.outcome, layers = results.filter((one): one is LayerResult => one.kind === 'layer'), draft = document && layers.length > 0 ? await openProgramBoxDraft(actions, document, layers, signal, hinder, { frame: made?.frame ?? null, hidesPhoto: made?.hidesPhoto ?? false }) : null;
      if (signal.aborted) { if (draft && typeof draft !== 'string') draft.drop(); return; }
      if (typeof draft === 'string') { fail(draftWords(draft), mine); return; }
      const lines = [answer ? plainSay(answer.say) : printed, ...(made?.notes ?? []), ...notesOf(results), ...(over ? recordOf(over, new Set([...looked, ...results.flatMap(one => (one.kind === 'move' ? [one.from] : []))]), unread, [], answer?.say) : []), ...(over && results.length > 0 ? [COPY.originals] : [])].filter(Boolean);
      before?.draft?.drop();
      show({ program: written.program, over, results, outcome: written.outcome, lines: results.length === 0 && lines.length === 0 ? [NOTHING_CAME] : lines, doubts: made ? made.doubts : written.doubts.map(why => (typeof why === 'string' ? { why } : why)), draft, isFirstThree }, null, false);
    } catch (error) {
      if (signal.aborted) return;
      const words = over && unread.size === over.length ? PROGRAM_BOX_COPY.unreadable(over.length) : TROUBLE[error instanceof WriterError || error instanceof ProgramBoxError ? error.code : 'crashed'];
      fail(last ? `${COPY.lastAgain} ${words}` : words, mine);
    }
  };
  const pressed = (plan: AskPlan, signal: AbortSignal): Promise<boolean> => new Promise((done) => {
    const end = (yes: boolean): void => { priced = null; signal.removeEventListener('abort', no); done(yes); }, no = (): void => end(false);
    if (signal.aborted) { done(false); return; }
    signal.addEventListener('abort', no, { once: true });
    priced = end; send({ kind: 'plans', plan });
  });
  const refuses = (words: string): boolean => { if (!isUndressingWish(words)) return false; send({ kind: 'started', who: null }); fail(COPY.notThis, stop); return true; };

  if (!refuses(wish.words)) void turn(three ?? wish.files, three !== null, true);
  return {
    agree() { if (priced) priced(true); else if (wish.files) void turn(wish.files, false, false); },
    stop() {
      stop.abort(); stop = new AbortController(); live = null;
      // A result from before is there again; without one there is nothing.
      if (last) show(last, null, true); else send({ kind: 'done', how: 'stopped' });
    },
    still(words) {
      if (refuses(words)) return;
      answers = [...answers, question ? { asked: question.asked, said: words } : { asked: `${COPY.wrong}\n${last?.program ?? ''}`, said: words }];
      question = null;
      // Of many files the first three again: what was said may change them all.
      void turn(three ?? wish.files, three !== null, true);
    },
    before(shows) { last?.draft?.show(!shows); },
    async keep(leaveOut, onStep) {
      if (!last) return NOTHING_CAME;
      const { draft, over, results } = last, given = new Map((over ?? []).map(file => [file.name, file])), from = fromWhich(last);
      const wanted = results.filter((one, at) => one.kind !== 'layer' && !leaveOut.includes(from[at] ?? ''));
      const refusal = draft?.keep() ?? null;
      if (refusal) return draftWords(refusal);
      try { await saveResults(wanted, name => given.get(name), at => onStep(PROGRAM_BOX_COPY.saving(at, wanted.length))); } catch (error) { return error instanceof Error ? error.message : PROGRAM_BOX_COPY.notSaved; }
      return null;
    },
    drop() { stands = false; closed.abort(); stop.abort(); stop = new AbortController(); live = null; last?.draft?.drop(); last = null; },
  };
}

/** One program over the open photo (`over` null) or over files; what it looked at is written down by the app. */
async function runOver(port: ProgramBoxPort, text: string, over: readonly File[] | null, document: Document | null, signal: AbortSignal, looked: Set<string>, unread: Set<string>, says: ProgramLive, isWish: boolean, photos: { readonly tools: ProgramBoxTools; /** The open photo as a file. */ readonly flat: string | null; readonly photo: PhotoDesk['photo'] } | null): Promise<ProgramBoxOutcome> {
  const chosen = new Map((over ?? []).map(file => [file.name, file])), { open, at } = !over && document ? describeForProgram(document) : { open: null, at: new Map<number, never>() };
  let reads = 0;
  looked.clear(); unread.clear();
  return leavingOutUnread(photos?.flat ? [photos.flat] : [...chosen.keys()], unread, (names) => {
    const pictures = picturePacker();
    return runProgramInBox(port, {
      folder: { files: names, open }, program: text, pack: pictures.pack, ...(photos ? { tools: photos.tools } : {}),
      readFile: async (name) => {
        const file = chosen.get(name);
        looked.add(name); says.reads({ file: name });
        const held = photos && (!file || isPhotoFile(file)) ? await photos.photo(name) : null;
        if (!over) checkStillOpen(document);
        const given = held ? { width: held.width, height: held.height, data: new Uint8Array(held.data.buffer, held.data.byteOffset, held.data.byteLength) } : file ? await readForProgram(file) : null;
        if (given) await pictures.given(name, given); else unread.add(name);
        return given;
      },
      readFacts: async (name) => { const file = chosen.get(name); looked.add(name); says.reads({ file: name }); return file ? readProgramBoxFacts(file, name, () => readForProgram(file)) : null; },
      readLayer: async (id) => {
        const layer = at.get(id);
        if (layer) says.reads({ layer: layer.name });
        checkStillOpen(document);
        const read = document && layer ? await readLayerPixels(document, { ...layer, visible: true, opacity: 1 }, (reads += 1), signal) : null;
        checkStillOpen(document);
        return read ? new Uint8Array(read.data.buffer, read.data.byteOffset, read.data.byteLength) : null;
      },
    }, signal);
  }, { searches: !isWish, onLeaveOut: names => says.leavesOut(names) });
}
