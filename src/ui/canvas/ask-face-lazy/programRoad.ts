/**
 * The road that exists today, behind the face: the person's own model writes one small program, the box on this Mac runs it
 * (writeProgram.ts). It costs nothing beside the person's own plan, so it never asks for money; of many files it does three first.
 */
import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import type { AskFaceEvent, AskRoad, AskRoadRun, AskSends, AskWish } from '@/lib/automation/askFace/askFace';
import { readProgramBoxFacts } from '@/lib/automation/generalImage/capability/programBoxFacts';
import { programBoxPort } from '@/lib/automation/program/programBoxPort';
import type { Look } from '@/lib/automation/program/programLook';
import { firstThree, PROGRAMS_FOR_A_WISH, promptFor, WRITER_SYSTEM, type ProgramTask } from '@/lib/automation/program/programTask';
import { askConnected, consentToWrite, programWriters, writeProgram, WriterError, type ProgramWriter } from '@/lib/automation/program/writeProgram';
import { gearOf } from '@/lib/automation/program/writerGears';
import { sourcesOf } from '@/lib/automation/programBox/manyNames';
import { ProgramBoxError, type ProgramBoxOutcome, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { runProgramInBox, type ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { countNoun } from '@/lib/shell/copyFormat';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { readLayerPixels } from '@/ui/canvas/line-up-lazy/lineUpPhotosJob';
import { picturePacker } from '@/ui/canvas/program-box-lazy/packedPictures';
import { failureWords, plainSay, PROGRAM_BOX_COPY, sentWords, writerName, writerTrouble } from '@/ui/canvas/program-box-lazy/programBoxCopy';
import { describeForProgram, openProgramBoxDraft, type ProgramBoxDraft } from '@/ui/canvas/program-box-lazy/programBoxDraft';
import { leavingOutUnread, notesOf, readForProgram, recordOf, saveResults } from '@/ui/canvas/program-box-lazy/programBoxResults';
import { glanceAtFiles, glanceAtOpen, glanceAtOutcome } from '@/ui/canvas/program-box-lazy/programGlance';
import { programLive, type ProgramLive } from '@/ui/canvas/program-box-lazy/programLive';

const COPY = {
  short: (who: string, pictures: number) => `${who} gets your words and ${pictures > 1 ? 'small pictures' : pictures === 1 ? 'a small picture' : 'the names'}, with your own sign-in.`,
  three: 'These three first. Do they look right?', rest: (count: number) => `The other ${countNoun(count, 'file')} ${count === 1 ? 'is' : 'are'} done the same way, on this Mac. No extra cost.`,
  lastAgain: 'That did not work. This is the result from before.', notThis: 'Ask does not do this to a picture of a person.', wrong: 'Your program ran, and the person looked at its result. What is still wrong with it? Your program was:',
} as const;

const page = Object.values(import.meta.glob<string>('/src/lib/automation/programBox/kit/PAGE.md', { eager: true, query: '?raw', import: 'default' }))[0] ?? '';
type LayerResult = Extract<ProgramBoxResult, { readonly kind: 'layer' }>;
interface Seen { readonly files: readonly File[] | null; readonly document: Document | null; readonly look: Look; readonly writer: ProgramWriter; readonly port: ProgramBoxPort }
/** A result as it stands: what the face shows, and what Keep keeps. */
interface Result { readonly program: string; readonly over: readonly File[] | null; readonly results: readonly ProgramBoxResult[]; readonly outcome: ProgramBoxOutcome; readonly lines: readonly string[]; readonly doubts: readonly string[]; readonly draft: ProgramBoxDraft | null; readonly isFirstThree: boolean }

const taskFor = ({ files, look }: Seen, { pictures, words }: AskWish, answers: NonNullable<ProgramTask['answers']>): ProgramTask => {
  const sent = pictures ? look.pictures.length : 0;
  return { words, about: look.words, pictures: sent, answers, ...(sent === 0 && look.pictures.length > 0 ? { keepsPictures: true } : {}), ...(files && firstThree(files) ? { allFiles: files.length } : {}) };
};

export function programRoad(actions: CanvasActions): AskRoad {
  let seen: Seen | null = null;
  return {
    async sends(files, signal): Promise<AskSends | null> {
      seen = null;
      const port = programBoxPort(), [writer] = await programWriters(getPlatformHost().ai), { document } = useEditorStore.getState(), over = files ? firstThree(files) ?? files : null;
      if (!port || !writer || signal.aborted) return null;
      const look = over ? await glanceAtFiles(over, port, signal) : document ? await glanceAtOpen(document) : { words: '', pictures: [] };
      if (signal.aborted) return null;
      const mine: Seen = { files, document: files ? null : document, look, writer, port };
      seen = mine;
      return {
        short: COPY.short(writerName(writer), look.pictures.length), pictures: look.pictures.map(({ jpeg }) => jpeg), full: pictures => sentWords(writer, over, pictures ? look.pictures.length : 0),
        text: wish => `${writer.id === 'claude' ? `${WRITER_SYSTEM}\n\n` : ''}${promptFor(page, taskFor(mine, wish, []), [], PROGRAMS_FOR_A_WISH)}`,
      };
    },
    begin: (wish, send) => programRun(actions, seen, wish, send),
  };
}

function programRun(actions: CanvasActions, seen: Seen | null, wish: AskWish, send: (event: AskFaceEvent) => void): AskRoadRun {
  let stop = new AbortController(), last: Result | null = null, question: { readonly asked: string; readonly program: string } | null = null, answers: NonNullable<ProgramTask['answers']> = [], live: ProgramLive | null = null;
  const three = wish.files ? firstThree(wish.files) : null;

  /** Shows a finished result: the new one, or the one from before when a try after it was stopped or failed. */
  const show = (one: Result, note: string | null, isAnew: boolean): void => {
    const names = one.over?.map(({ name }) => name) ?? null;
    const says = isAnew ? programLive(send, { who: null, files: names, allFiles: null }) : live;
    last = one;
    one.draft?.show(true);
    says?.made({ ...one.outcome, results: one.results });
    if (one.isFirstThree && wish.files) { send({ kind: 'plans', plan: { words: note ?? COPY.three, aboutUsd: 0, mostUsd: 0, gets: COPY.rest(wish.files.length - (one.over?.length ?? 0)), files: wish.files.length - (one.over?.length ?? 0) } }); return; }
    send({ kind: 'did', lines: note ? [note, ...one.lines] : one.lines, doubts: one.doubts.map(why => ({ why })) });
    send({ kind: 'done', how: 'finished' });
  };
  const fail = (words: string, mine: AbortController): void => {
    if (mine !== stop) return;
    if (last) show(last, words, true); else send({ kind: 'done', how: 'gave up', words });
  };

  /** One turn over the open photo or over files. `write` null: the last program once more, on all of them, and no model is asked. */
  const turn = async (over: readonly File[] | null, isFirstThree: boolean, isWish: boolean): Promise<void> => {
    const mine = new AbortController(), { signal } = mine, looked = new Set<string>(), unread = new Set<string>(), { document } = useEditorStore.getState();
    stop = mine;
    if (!seen || (!over && (!document || document !== seen.document))) { send({ kind: 'started', who: null }); fail(over || !seen ? PROGRAM_BOX_COPY.nothing : PROGRAM_BOX_COPY.changed, mine); return; }
    const { look, port, writer } = seen, { ai } = getPlatformHost(), before = last;
    // In the click itself: the consent is for these words, this writer and this photo.
    const consent = isWish ? consentToWrite(writer, document?.id ?? 'files') : null, says = programLive(send, { who: isWish ? writerName(writer) : null, files: over?.map(({ name }) => name) ?? null, allFiles: isFirstThree ? wish.files!.length : null });
    live = says;
    before?.draft?.show(false);
    const run = async (text: string): Promise<ProgramBoxOutcome> => {
      if (!over && useEditorStore.getState().document !== document) throw new WriterError('changed');
      try { const ran = await runOver(port, text, over, document, signal, looked, unread, says); says.ran(ran); return ran; } catch (error) { says.ran(null); throw error; }
    };
    try {
      if (isWish && !ai) throw new WriterError('failed');
      const pictures = wish.pictures ? look.pictures : [], written = isWish
        ? await writeProgram({ ask: askConnected(ai!, consent!, piece => { if (!signal.aborted) says.piece(piece); }), look: gearOf(writer.id).look, lookAt: outcome => glanceAtOutcome(outcome, over ? null : document, over ?? [], port, signal), page, pictures, signal, task: taskFor(seen, wish, answers), run, onStep: (step) => { if (!signal.aborted) says.step(step); } })
        : { program: before!.program, outcome: await run(before!.program), doubts: [] };
      if (signal.aborted) return;
      const { answer, printed } = written.outcome;
      if (answer?.did === 'ask') { question = { asked: answer.say, program: written.program }; send({ kind: 'asks', question: answer.say }); return; }
      if (answer?.did === 'refuse') { fail(plainSay(answer.say), mine); return; }
      const { results } = written.outcome, layers = results.filter((one): one is LayerResult => one.kind === 'layer'), draft = document && layers.length > 0 ? await openProgramBoxDraft(actions, document, layers, signal, () => undefined) : null;
      if (signal.aborted) { if (draft && typeof draft !== 'string') draft.drop(); return; }
      if (typeof draft === 'string') { fail(draft, mine); return; }
      const lines = [answer ? plainSay(answer.say) : printed, ...notesOf(results), ...recordOf(over ?? [], looked, unread, results, answer?.say)].filter(Boolean);
      before?.draft?.drop();
      show({ program: written.program, over, results, outcome: written.outcome, lines: results.length === 0 && lines.length === 0 ? [PROGRAM_BOX_COPY.nothing] : lines, doubts: written.doubts, draft, isFirstThree }, null, false);
    } catch (error) {
      if (signal.aborted) return;
      const failure = error instanceof ProgramBoxError ? error : new ProgramBoxError('crashed'), isMistake = failure.code === 'program' || failure.code === 'result';
      const words = error instanceof WriterError ? writerTrouble(error.code) : over && unread.size === over.length ? PROGRAM_BOX_COPY.unreadable(over.length) : isWish && isMistake ? PROGRAM_BOX_COPY.notMended : failureWords(failure);
      fail(last ? `${COPY.lastAgain} ${words}` : words, mine);
    }
  };
  const refuses = (words: string): boolean => { if (!isUndressingWish(words)) return false; send({ kind: 'started', who: null }); fail(COPY.notThis, stop); return true; };

  if (!refuses(wish.words)) void turn(three ?? wish.files, three !== null, true);
  return {
    agree() { if (wish.files) void turn(wish.files, false, false); },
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
      if (!last) return PROGRAM_BOX_COPY.nothing;
      const { draft, over, results } = last, given = new Map((over ?? []).map(file => [file.name, file])), from = sourcesOf(results.map(({ name }) => name), [...given.keys()], { anyKind: true });
      const wanted = results.filter(one => one.kind !== 'layer' && !leaveOut.includes((one.kind === 'move' ? one.from : from(one.name)) ?? ''));
      const refusal = draft?.keep() ?? null;
      if (refusal) return refusal;
      try { await saveResults(wanted, name => given.get(name), at => onStep(PROGRAM_BOX_COPY.saving(at, wanted.length))); } catch (error) { return error instanceof Error ? error.message : PROGRAM_BOX_COPY.notSaved; }
      return null;
    },
    drop() { stop.abort(); stop = new AbortController(); live = null; last?.draft?.drop(); last = null; },
  };
}

/** One program over the open photo (`over` null) or over files; what it looked at is written down by the app. */
async function runOver(port: ProgramBoxPort, text: string, over: readonly File[] | null, document: Document | null, signal: AbortSignal, looked: Set<string>, unread: Set<string>, says: ProgramLive): Promise<ProgramBoxOutcome> {
  const chosen = new Map((over ?? []).map(file => [file.name, file])), { open, at } = !over && document ? describeForProgram(document) : { open: null, at: new Map<number, never>() };
  let reads = 0;
  looked.clear(); unread.clear();
  return leavingOutUnread([...chosen.keys()], unread, (names) => {
    const pictures = picturePacker();
    return runProgramInBox(port, {
      folder: { files: names, open }, program: text, pack: pictures.pack,
      readFile: async (name) => {
        const file = chosen.get(name);
        looked.add(name); says.reads({ file: name });
        const given = file ? await readForProgram(file) : null;
        if (given) await pictures.given(name, given); else unread.add(name);
        return given;
      },
      readFacts: async (name) => { const file = chosen.get(name); looked.add(name); says.reads({ file: name }); return file ? readProgramBoxFacts(file, name, () => readForProgram(file)) : null; },
      readLayer: async (id) => {
        const layer = at.get(id);
        if (layer) says.reads({ layer: layer.name });
        const read = document && layer ? await readLayerPixels(document, { ...layer, visible: true, opacity: 1 }, (reads += 1), signal) : null;
        return read ? new Uint8Array(read.data.buffer, read.data.byteOffset, read.data.byteLength) : null;
      },
    }, signal);
  }, names => says.leavesOut(names));
}
