import { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkle, X } from 'lucide-react';

import { readProgramBoxFacts } from '@/lib/automation/generalImage/capability/programBoxFacts';
import { isFull, PROGRAM_BOX_LIMITS, ProgramBoxError, type ProgramBoxOutcome, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { runProgramInBox, type ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';
import { programBoxPort } from '@/lib/automation/program/programBoxPort';
import { firstThree, PROGRAMS_FOR_A_WISH, promptFor, WRITER_SYSTEM, type ProgramTask, type SeenPicture } from '@/lib/automation/program/programTask';
import { askConnected, consentToWrite, programWriters, writeProgram, WriterError, type ProgramWriter } from '@/lib/automation/program/writeProgram';
import { gearOf } from '@/lib/automation/program/writerGears';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { useEditorStore } from '@/state/editorStore';
import { AskLive } from '@/ui/canvas/ask-live-lazy/AskLive';
import { AskLivePlaces } from '@/ui/canvas/ask-live-lazy/AskLivePlaces';
import { useAskLive } from '@/ui/canvas/ask-live-lazy/useAskLive';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { readLayerPixels } from '@/ui/canvas/line-up-lazy/lineUpPhotosJob';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { PhotoSheetFooter } from '@/ui/dialogs/PhotoSheetParts';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';
import { Dialog } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUTTON_CHIP, BUTTON_ICON, BUTTON_PRIMARY, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { TEXT_AREA_CLASS, TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';

import { filesLeftBehind, FinishedFiles, hearOfLeftBehind, isReplaced, leaveBehind, leaveBehindToo, type UnsavedFile } from './finishedFiles';
import { picturePacker } from './packedPictures';
import { failureWords, plainSay, PROGRAM_BOX_COPY as COPY, writerName, writerTrouble } from './programBoxCopy';
import { describeForProgram, openProgramBoxDraft, type ProgramBoxDraft } from './programBoxDraft';
import { inFolder, leavingOutUnread, isPhotoFile, namedApart, nameOfResult, notesOf, PROGRAM_BOX_FILES, readForProgram, recordOf, saveResults, smallPhoto } from './programBoxResults';
import { changeProgramButtons, programButtons, type ProgramButton } from './programButtons';
import { glanceAtFiles, glanceAtOpen, glanceAtOutcome, type Glance } from './programGlance';
import { programLive, type ProgramLive } from './programLive';
import { ResultPictures } from './ResultPictures';
import { EarlierFiles, LeaveQuestion } from './UnsavedFiles';
import { answersAbout, checkStillOpen, fixWhatMayLeave, NO_ANSWERS, subjectOf, type Subject } from './whatMayLeave';
import { WishCard } from './WishCard';

export function ProgramBoxWindow() {
  return useProgramBoxWindow(state => state.open) ? <ProgramBoxSheet /> : null;
}

/** The page the kit is written against, so a writer never reads of a command that is not there. */
const page = Object.values(import.meta.glob<string>('/src/lib/automation/programBox/kit/PAGE.md', { eager: true, query: '?raw', import: 'default' }))[0] ?? '';
const close = (): void => useProgramBoxWindow.setState({ open: false });
type LayerResult = Extract<ProgramBoxResult, { readonly kind: 'layer' }>;
/** What a run left: its results, what is said about them, and the program, which may still run on all files or become a button. */
interface Ended { readonly run: number; readonly over: readonly File[]; readonly program: string; readonly results: readonly ProgramBoxResult[]; readonly said: readonly string[]; readonly asks: string | null; readonly isFirstThree: boolean; readonly isRight: boolean; /** Set when these are the files of a run that did not come to its end: the ones it had not come to, with which the same program can go on. The wish is still open then. */ readonly others?: readonly File[]; /** What that run had to leave out; whoever goes on hears of it at the end, too. */ readonly leftOut?: Pick<Record, 'unread' | 'stoppedAt'>; /** The wish it answers, and about what: other words, or the same about another photo, may be sent again. */ readonly wish: string; readonly subject: Subject }

const SMALL = 'text-[12px] leading-4';
/** So often a file at which the program does not come on is left out, and the program begins again; then it is the program. */
const MOST_HANGS = 3;

/** Which files a run asked for, which nobody can read, and at which the program does not come on: the app's own record, not the program's words. */
interface Record { readonly looked: Set<string>; readonly unread: Set<string>; readonly stoppedAt: Set<string> }
/** A run without its layers: they are kept, or belong to a photo that has changed. Its files are there all the same. */
function filesOf(run: Ended | null): Ended | null {
  const results = run?.results.filter(({ kind }) => kind !== 'layer') ?? [];
  return run && results.length > 0 ? { ...run, results, said: [], asks: null, isRight: false, others: [] } : null;
}

function ProgramBoxSheet() {
  usePhotoSheetPreviewHold();
  const actions = useCanvasActions(), surfaceStyle = usePhotoSheetOverPanels(true), wishRef = useRef<HTMLTextAreaElement>(null), filesRef = useRef<HTMLInputElement>(null);
  const document = useEditorStore(state => state.document);
  const [writers, setWriters] = useState<readonly ProgramWriter[] | null>(null), [writerId, setWriterId] = useState('');
  const [wish, setWish] = useState(() => useProgramBoxWindow.getState().wish), [answered, setAnswered] = useState(NO_ANSWERS), [replied, setReplied] = useState<{ readonly to: Ended | null; readonly words: string }>({ to: null, words: '' }), [sendsPictures, setSendsPictures] = useState(true);
  /** Null: the open photo. */
  const [files, setFiles] = useState<readonly File[] | null>(null), [renamed, setRenamed] = useState<readonly string[]>([]), about = files ?? document, subject = subjectOf(files, document), answers = answersAbout(answered, subject);
  const [glanced, setGlanced] = useState<{ readonly at: typeof about; readonly look: Glance } | null>(null), glance = glanced?.at === about ? glanced.look : null;
  const [program, setProgram] = useState(''), [busy, setBusy] = useState(false), [trouble, setTrouble] = useState<string | null>(null), [mistake, setMistake] = useState<string | null>(null);
  const [ended, setEnded] = useState<Ended | null>(null), [draft, setDraft] = useState<ProgramBoxDraft | null>(null), [showsBefore, setShowsBefore] = useState(false);
  const [saving, setSaving] = useState<string | null>(null), [saved, setSaved] = useState<string | null>(null), [inDownloads, setInDownloads] = useState<ReadonlySet<ProgramBoxResult>>(new Set()), [earlier, setEarlier] = useState(filesLeftBehind), [leaves, setLeaves] = useState(false);
  const [buttons, setButtons] = useState(programButtons), [naming, setNaming] = useState<string | null>(null), [gone, setGone] = useState<ProgramButton | null>(null);
  const runRef = useRef<AbortController | null>(null), runs = useRef(0), tries = useRef(new FinishedFiles()), [live, sendLive] = useAskLive(), liveRef = useRef<ProgramLive | null>(null), [liveOn, setLiveOn] = useState<string | null>(null), isGone = useRef(false);
  const sources = useMemo(() => new Map((files ?? []).filter(isPhotoFile).map(file => [file.name, () => smallPhoto(file)])), [files]);
  const three = useMemo(() => (files ? firstThree(files) : null), [files]), writer = writers?.find(({ id }) => id === writerId) ?? null;
  /** A question belongs to the wish, and to the photo or files, it was asked about: otherwise there is nothing to answer. */
  const isAnswered = ended !== null && !ended.others && ended.wish === wish && ended.subject === subject, asks = isAnswered ? ended.asks : null;
  /** The files of a run that lie nowhere but here. The first three of many are made again with all of them. */
  const unsavedIn = (run: Ended | null): readonly UnsavedFile[] => (run && !run.isFirstThree ? run.results.flatMap(result => (result.kind === 'layer' || inDownloads.has(result) ? [] : [{ result, from: result.kind === 'move' ? run.over.find(({ name }) => name === result.from) ?? null : null, subject: run.subject }])) : []);
  const earlierUnsaved = earlier.filter(({ result }) => !inDownloads.has(result));
  /** An answer belongs to its question: another one is not begun with it. */
  const reply = replied.to === ended ? replied.words : '';
  /** What would be lost with the window. */
  const mine = unsavedIn(ended), unsaved = [...mine, ...earlierUnsaved.filter(one => !isReplaced(one, ended))], unsavedRef = useRef(unsaved);
  useEffect(() => { unsavedRef.current = unsaved; });
  /** Another run, other files or another photo take the place of what is shown: its files stay within reach. */
  const putAside = (): void => { if (mine.length > 0) setEarlier(all => [...all.filter(one => !isReplaced(one, ended)), ...mine]); };

  /** Files on their way to Downloads, or there: a window that goes away does not leave them to the next one. */
  const onTheWay = useRef(new Set<ProgramBoxResult>()), isAway = useRef(false);
  // Its photo was closed, or the app went elsewhere: nobody was asked, so the next window offers the files. Stop comes first, for it brings what is finished so far.
  useEffect(() => { const going = onTheWay.current; isAway.current = false; return () => { isAway.current = true; runRef.current?.abort(); leaveBehind(unsavedRef.current.filter(({ result }) => !going.has(result))); }; }, []);
  useEffect(() => hearOfLeftBehind(files => setEarlier(all => [...all, ...files])), []);
  const mayBeLost = unsaved.length > 0;
  useEffect(() => { if (!mayBeLost) return undefined; const hold = (event: BeforeUnloadEvent): void => event.preventDefault(); window.addEventListener('beforeunload', hold); return () => window.removeEventListener('beforeunload', hold); }, [mayBeLost]);
  // Stop is gone when the work is over; the keyboard goes on at the wish.
  useEffect(() => { const wishBox = wishRef.current, at = globalThis.document.activeElement; if (!busy && wishBox && at !== wishBox && at?.contains(wishBox)) wishBox.focus({ preventScroll: true }); }, [busy]);
  useEffect(() => { draft?.show(!showsBefore); }, [draft, showsBefore]);
  useEffect(() => () => draft?.drop(), [draft]);
  useEffect(() => { if (draft && draft.document !== document) { setDraft(null); setEnded(run => filesOf(run)); setTrouble(COPY.changed); } }, [document, draft]);
  useEffect(() => {
    let live = true;
    void programWriters(getPlatformHost().ai).then((found) => { if (live) { setWriters(found); setWriterId(found[0]?.id ?? ''); } });
    return () => { live = false; };
  }, []);

  // What would be sent of the photo or the files is read before the button that sends it is on.
  const looksNow = writer !== null && !busy && glance === null;
  useEffect(() => {
    const port = programBoxPort(), stop = new AbortController();
    // Each photo or choice of files is looked at once, and never while a program has the box.
    if (!looksNow || !port || !about) return undefined;
    const looking = 'layers' in about ? glanceAtOpen(about) : glanceAtFiles(three ?? about, port, stop.signal);
    void looking.catch((): Glance => ({ words: 'Nothing could be read.', pictures: [], open: null })).then((look) => { if (!stop.signal.aborted) setGlanced({ at: about, look }); });
    return () => stop.abort();
  }, [about, looksNow, three]);

  /** With what the person is answering right now: the card shows the very words that leave. */
  const said = asks && reply.trim() !== '' ? [...answers, { asked: asks, said: reply.trim() }] : answers;
  const task = (pictures: number): ProgramTask => ({ words: wish.trim(), about: glance?.words ?? '', pictures, answers: said, ...(pictures === 0 && glance && glance.pictures.length > 0 ? { keepsPictures: true } : {}), ...(three && files ? { allFiles: files.length } : {}) });

  /** One program over the open photo (`over` null) or over files; what it looked at is written down by the app. */
  const runOver = async (port: ProgramBoxPort, text: string, over: readonly File[] | null, signal: AbortSignal, { looked, stoppedAt, unread }: Record, isWish: boolean): Promise<ProgramBoxOutcome> => {
    const chosen = new Map((over ?? []).map(file => [file.name, file])), { open, at } = !over && document ? describeForProgram(document) : { open: null, at: new Map<number, never>() };
    const bad = new Set<string>(), pictures = picturePacker(), cannotRead = (name: string): void => { unread.add(name); bad.add(name); };
    const finished = tries.current, comesTo = (name: string): void => { looked.add(name); finished.comesTo(name); liveRef.current?.reads({ file: name }); };
    let reads = 0, hangs = 0;
    looked.clear(); unread.clear(); stoppedAt.clear();
    const once = (names: readonly string[]): Promise<ProgramBoxOutcome> => runProgramInBox(port, {
      folder: { files: names, open }, program: text, pack: async (result) => { const { inHand } = finished, held = await pictures.pack(result); finished.add(held, inHand); return held; },
      readFile: async (name) => {
        const file = chosen.get(name);
        comesTo(name);
        const given = file ? await readForProgram(file) : null;
        if (given) await pictures.given(name, given); else cannotRead(name);
        return given;
      },
      readFacts: async (name) => { const file = chosen.get(name); comesTo(name); return file ? readProgramBoxFacts(file, name, () => readForProgram(file)) : null; },
      readLayer: async (id) => {
        const layer = at.get(id);
        if (layer) liveRef.current?.reads({ layer: layer.name });
        checkStillOpen(document);
        const read = document && layer ? await readLayerPixels(document, { ...layer, visible: true, opacity: 1 }, (reads += 1), signal) : null;
        // What was painted meanwhile was not on the card.
        checkStillOpen(document);
        return read ? new Uint8Array(read.data.buffer, read.data.byteOffset, read.data.byteLength) : null;
      },
    }, signal);
    return leavingOutUnread([...chosen.keys()], bad, async (names) => {
      finished.startTry();
      try { const outcome = await once(names); if (!outcome.answer) finished.onlyLooked(); return outcome; }
      catch (error) {
        const { inHand } = finished;
        if (!(error instanceof ProgramBoxError) || inHand === null) throw error;
        // Its bytes could be read, but they are no whole file.
        if (error.code === 'program' && error.detail.includes('damaged or cut off')) cannotRead(inHand);
        // The files before it were done, and at this one the program hangs or fills the memory. When something came of this one, too, it is no fault of the file.
        if (isWish || finished.count === 0 || finished.hasFinished(inHand) || !['time', 'memory', 'crashed'].includes(error.code) || (hangs += 1) > MOST_HANGS) throw error;
        stoppedAt.add(inHand); bad.add(inHand);
        throw new ProgramBoxError('program', error.detail, error.line, error.printed);
      }
    }, {
      searches: !isWish, suspect: () => finished.inHand, onLeaveOut: names => liveRef.current?.leavesOut(names), onStoppedAt: (name) => { stoppedAt.add(name); },
      readRest: async (names) => { for (const name of names) { const file = chosen.get(name); if (signal.aborted) return; if (file && isPhotoFile(file) && !looked.has(name) && !await readForProgram(file)) cannotRead(name); } },
    });
  };

  /** `work` gives the program that ended and what came of it; all it leaves is shown here. */
  const begin = async (over: readonly File[] | null, isFirstThree: boolean, isWish: boolean, /** The run this one goes on with: its files count, too. */ goesOn: Ended | null, work: (port: ProgramBoxPort, stop: AbortSignal, runIt: (text: string) => Promise<ProgramBoxOutcome>) => Promise<{ readonly program: string; readonly outcome: ProgramBoxOutcome; readonly doubts?: readonly string[] }>) => {
    const port = programBoxPort();
    if (!port || !actions || busy || (!over && !document)) return;
    const stop = new AbortController(), record: Record = { looked: new Set(), unread: new Set(), stoppedAt: new Set() };
    runRef.current = stop; tries.current = new FinishedFiles();
    // What was there is only put aside: Stop, or a run that fails, gives it back, the new layers of the last program and the person's answer with it. What was said of a photo is not brought to another.
    const giveBack = (): void => { if (!over && useEditorStore.getState().document !== document) return; setEnded(ended); setShowsBefore(false); setAnswered(answered); setEarlier(earlier); };
    const before = goesOn?.results ?? [], all = goesOn?.over ?? over ?? [];
    const leftOut = (): Pick<Record, 'unread' | 'stoppedAt'> => ({ unread: new Set([...goesOn?.leftOut?.unread ?? [], ...record.unread]), stoppedAt: new Set([...goesOn?.leftOut?.stoppedAt ?? [], ...record.stoppedAt]) });
    /** A run that went on shows its files together with those from before. */
    const together = (): void => { if (before.length > 0) setEarlier(some => some.filter(({ result }) => !before.includes(result))); };
    /** What was finished before the run ended is shown in its place. False when there is nothing, or the program lied about its results. */
    const showFinished = (text: string, canGoOn: boolean): boolean => {
      // The first three of many are made again with all of them.
      const made = isFirstThree ? [] : tries.current.forPerson(over?.map(({ name }) => name) ?? []);
      if (made.length === 0) return false;
      const left = tries.current.notReached((over ?? []).map(({ name }) => name).filter(name => !record.unread.has(name) && !record.stoppedAt.has(name))), others = canGoOn ? (over ?? []).filter(({ name }) => left.others.includes(name)) : [], { stoppedAt, unread } = leftOut();
      const shown: Ended = { run: (runs.current += 1), over: all, program: text, results: [...before, ...made], said: [COPY.stoppedEarly(before.length + made.length), ...(canGoOn && left.unsure.length > 0 ? [COPY.unsure(left.unsure)] : []), ...recordOf([], record.looked, unread, made, '', stoppedAt)], asks: null, isFirstThree: false, isRight: false, others, leftOut: { stoppedAt, unread }, wish, subject };
      setEnded(shown); together(); unsavedRef.current = [...unsavedRef.current, ...unsavedIn(shown)];
      return true;
    };
    let latest = '';
    putAside(); setSaved(null); setEnded(null); setTrouble(null); setMistake(null); setShowsBefore(draft !== null); setNaming(null); setGone(null); setLeaves(false); setBusy(true);
    const seen = programLive(sendLive, { who: isWish && writer ? writerName(writer) : null, files: over?.map(({ name }) => name) ?? null, allFiles: isFirstThree && files ? files.length : null });
    liveRef.current = seen; setLiveOn(over ? null : document?.id ?? null);
    // In the click on Stop itself: what still ends behind it is nobody's news any more.
    stop.signal.addEventListener('abort', () => { liveRef.current = null; const hasFiles = showFinished(latest, true); sendLive({ kind: 'done', how: 'stopped', ...(hasFiles ? { words: COPY.stopped } : {}) }); if (!hasFiles) giveBack(); }, { once: true });
    try {
      const { doubts = [], outcome, program: text } = await work(port, stop.signal, async (one) => {
        latest = one;
        try { const ran = await runOver(port, one, over, stop.signal, record, isWish); seen.ran(ran); return ran; }
        catch (error) { seen.ran(null); throw error; }
      });
      setProgram(text);
      const { answer, printed } = outcome, results = answer && answer.did !== 'done' ? [] : outcome.results, layers = results.filter((one): one is LayerResult => one.kind === 'layer'), { stoppedAt, unread } = leftOut();
      const said = [answer ? plainSay(answer.say) : printed, ...notesOf(results), ...(answer && answer.did !== 'done' ? [] : recordOf(over ?? [], record.looked, unread, [...before, ...results], answer?.say, stoppedAt))].filter(Boolean);
      const opened = document && layers.length > 0 ? await openProgramBoxDraft(actions, document, layers, stop.signal, setTrouble) : null;
      if (stop.signal.aborted) { if (opened && typeof opened !== 'string') opened.drop(); return; }
      setShowsBefore(false);
      if (typeof opened === 'string') {
        // The program's own “done” is not true now. Files it made beside the layers are there all the same, and so are the layers of the last program.
        const made = results.filter(({ kind }) => kind !== 'layer');
        sendLive({ kind: 'done', how: 'gave up', words: opened }); setTrouble(opened);
        if (made.length === 0) giveBack(); else setEnded({ run: (runs.current += 1), over: [], program: text, results: made, said: [], asks: null, isFirstThree, isRight: false, wish, subject });
        return;
      }
      setDraft(opened);
      if (answer?.did === 'ask') sendLive({ kind: 'asks', question: answer.say }); else if (answer?.did === 'refuse') sendLive({ kind: 'done', how: 'gave up', words: plainSay(answer.say) }); else { seen.made({ ...outcome, results }); sendLive({ kind: 'done', how: 'finished', doubts: doubts.map(why => ({ why })) }); }
      if (results.length === 0 && said.length === 0) setTrouble(COPY.nothing);
      together();
      setEnded({ run: (runs.current += 1), over: all, program: text, results: [...before, ...results], said: answer?.did === 'ask' ? said.slice(1) : said, asks: answer?.did === 'ask' ? answer.say : null, isFirstThree, isRight: answer?.did !== 'ask' && answer?.did !== 'refuse', wish, subject });
    } catch (error) {
      if (stop.signal.aborted) return;
      sendLive({ kind: 'done', how: 'gave up' });
      // A program that lies about one result is believed in none.
      const lied = error instanceof ProgramBoxError && ['result', 'reply'].includes(error.code) && !isFull(error);
      if (lied || !showFinished(latest, !isWish)) giveBack();
      const failure = error instanceof ProgramBoxError ? error : new ProgramBoxError('crashed'), isMistake = failure.code === 'program' || failure.code === 'result';
      // The person did not write it, so where it stopped is said beside the program and not to them.
      if (isWish && isMistake) setMistake(failureWords(failure));
      setTrouble(error instanceof WriterError ? writerTrouble(error.code) : over && record.unread.size === over.length ? COPY.unreadable(over.length) : isWish && isMistake ? COPY.notMended : failureWords(failure));
    } finally {
      // It is over: neither Cancel nor the end of the window stops it once more and brings back what was saved, thrown away or not believed.
      if (runRef.current === stop) { runRef.current = null; setBusy(false); }
    }
  };

  const play = (text: string, over: readonly File[] | null, isAll = false, goesOn: Ended | null = null) => {
    const first = over && !isAll ? firstThree(over) : null;
    void begin(first ?? over, first !== null, false, goesOn, async (_port, _stop, runIt) => ({ program: text, outcome: await runIt(text) }));
  };
  const send = (pictures: readonly SeenPicture[]) => {
    const { ai } = getPlatformHost();
    if (!ai || !writer || !glance) return;
    // In the click itself: the consent is for these words, this writer and this photo, and nothing that is opened later.
    const consent = consentToWrite(writer, document?.id ?? 'files'), photo = files ? null : document, given = three ?? files ?? [];
    const leaving = fixWhatMayLeave(photo, glance.open, pictures.length > 0, askConnected(ai, consent, piece => liveRef.current?.piece(piece)));
    setAnswered({ subject, all: said });
    void begin(three ?? files, three !== null, true, null, (port, signal, runIt) => writeProgram({
      ask: leaving.ask, look: gearOf(writer.id).look, lookAt: outcome => glanceAtOutcome(outcome, leaving.open, given, port, signal), page, pictures, signal, task: task(pictures.length), run: (text) => {
        setProgram(text);
        // Another photo is open now: no mend can help, and the same program may run on this one without a model.
        if (photo) checkStillOpen(photo);
        return runIt(text);
      },
      onStep: step => liveRef.current?.step(step),
    }));
  };

  /** True when all of them lie in Downloads. What is there already is not saved a second time by `Save All`. */
  const save = async (wanted: readonly UnsavedFile[]): Promise<boolean> => {
    if (saving !== null) return false;
    const done = new Set<ProgramBoxResult>();
    setSaved(null);
    for (const { result } of wanted) onTheWay.current.add(result);
    try {
      // Each with its own given file: two choices of files can hold the same names.
      const from = new Map(wanted.map(one => [one.result, one.from]));
      let at = 0;
      await saveResults(wanted.map(({ result }) => result), () => from.get(wanted[at]!.result) ?? undefined, (index) => { at = index; setSaving(COPY.saving(index, wanted.length)); }, (result) => { done.add(result); setInDownloads(all => new Set([...all, result])); }, () => isGone.current);
      setSaved(wanted.some(({ result }) => inFolder(result)) ? COPY.savedInFront : COPY.saved);
      return true;
    } catch (error) {
      const missed = wanted.filter(({ result }) => !done.has(result));
      for (const { result } of missed) onTheWay.current.delete(result);
      if (isAway.current && !isGone.current) leaveBehindToo(missed.filter(({ result }) => !inDownloads.has(result)));
      setSaved(`${error instanceof Error ? error.message : COPY.notSaved}${done.size > 0 ? ` ${COPY.savedSome(done.size, wanted.length)}` : ''}`);
      return false;
    }
    finally { setSaving(null); }
  };
  const shut = (): void => { isGone.current = true; unsavedRef.current = []; close(); };
  /** Cancel, the cross and Escape. While a program works they stop it first when it has finished files; files that lie nowhere else are asked about. */
  const leave = (): void => {
    if (busy && runRef.current?.signal.aborted === false && !tries.current.isEmpty) runRef.current.abort();
    else if (leaves) setLeaves(false);
    else if (unsaved.length > 0) setLeaves(true);
    else shut();
  };
  const keepButton = () => {
    const name = naming?.trim() ?? '';
    if (!ended || name === '') return;
    if (!changeProgramButtons(kept => [...kept, { id: crypto.randomUUID(), name: name.slice(0, 60), program: ended.program }])) { setSaved(COPY.buttonFull); return; }
    setButtons(programButtons()); setNaming(null); setSaved(COPY.buttonKept(name));
  };
  const changeButtons = (change: Parameters<typeof changeProgramButtons>[0], removed: ProgramButton | null) => { if (changeProgramButtons(change)) { setButtons(programButtons()); setGone(removed); } };
  const keep = () => { const refusal = draft?.keep(); if (refusal) { setTrouble(refusal); return; } useProgramBoxWindow.setState(({ wish: asked }) => ({ kept: asked && document ? { wish: asked, documentId: document.id } : null }));
    if (unsaved.length === 0) { shut(); return; }
    // The layers are kept; files made beside them, or before, are not in them.
    setDraft(null); setEnded(run => filesOf(run)); setSaved(COPY.keptButFiles(unsaved.length));
  };
  // The box may be reading the files for the card right now.
  const canRun = !busy && saving === null && !(writer !== null && files !== null && glance === null), saves = unsavedIn(ended), isMany = (ended?.results.filter(({ kind }) => kind !== 'layer').length ?? 0) > 1, hasChanged = trouble === COPY.changed;

  const card = writer && writers && !(isAnswered && !asks) ? <div hidden={busy}><WishCard busy={busy} files={files ? three ?? files : null} glance={glance} label={asks ? COPY.sendAnswer : COPY.write} onSend={send} onTick={setSendsPictures} onWriter={setWriterId} prompt={pictures => `${writer.id === 'claude' ? `${WRITER_SYSTEM}\n\n` : ''}${promptFor(page, task(pictures), [], PROGRAMS_FOR_A_WISH)}`}
      ready={canRun && wish.trim() !== '' && (!asks || reply.trim() !== '')} ticked={sendsPictures} writer={writer} writers={writers} /></div> : null;

  return (
    <Dialog footer={<PhotoSheetFooter canKeep={draft !== null && !busy} copy={COPY} onBefore={setShowsBefore} onCancel={leave} onKeep={keep} showsBefore={showsBefore} />}
      icon={Sparkle} initialFocusRef={wishRef} onOpenChange={(next) => { if (!next) leave(); }} open overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      surfaceClassName="!z-[51]" surfaceStyle={surfaceStyle} surfaceWidthClass="w-[min(420px,calc(100vw-24px))]" title={COPY.title} tone="tool">
      <div aria-busy={busy} className="flex flex-col gap-3">
        <p className={`${SMALL} text-secondary`}>{COPY.about}</p>
        <div className="flex items-center gap-2">
          <span className={`${SMALL} text-secondary`}>{COPY.on}</span>
          <button aria-pressed={files === null} className={files === null ? BUTTON_PRIMARY : BUTTON_SECONDARY} disabled={!canRun} onClick={() => { putAside(); setFiles(null); setRenamed([]); setEnded(null); setDraft(null); }} type="button">{COPY.photo}</button>
          <button aria-pressed={files !== null} className={files === null ? BUTTON_SECONDARY : BUTTON_PRIMARY} disabled={!canRun} onClick={() => filesRef.current?.click()} type="button">{files ? COPY.someFiles(files.length) : COPY.files}</button>
          <input accept={PROGRAM_BOX_FILES} className="hidden" multiple onChange={(event) => { const chosen = [...event.target.files ?? []]; event.target.value = ''; if (chosen.length > PROGRAM_BOX_LIMITS.files) setTrouble(COPY.tooMany(PROGRAM_BOX_LIMITS.files)); else if (chosen.length > 0) { setTrouble(null); const apart = namedApart(chosen); putAside(); setFiles(apart.files); setRenamed(apart.renamed); setEnded(null); setDraft(null); } }} ref={filesRef} type="file" />
        </div>
        {renamed.length > 0 ? <p className={`${SMALL} text-secondary [overflow-wrap:anywhere]`}>{COPY.sameNames(renamed)}</p> : null}
        {buttons.length > 0 ? (
          <ul aria-label={COPY.buttons} className="flex flex-wrap gap-2">
            {buttons.map(button => (
              <li className="flex min-w-0 items-center" key={button.id}>
                <button className={`${BUTTON_CHIP} max-w-56 truncate`} disabled={!canRun} onClick={() => play(button.program, files)} type="button">{button.name}</button>
                <button aria-label={COPY.removeButton(button.name)} className={BUTTON_ICON} disabled={!canRun} onClick={() => changeButtons(kept => kept.filter(({ id }) => id !== button.id), button)} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
              </li>
            ))}
          </ul>
        ) : null}
        {gone ? <p className={`${SMALL} flex items-center gap-2 text-secondary`} role="status">{COPY.buttonGone(gone.name)}<button className={BUTTON_CHIP} onClick={() => changeButtons(kept => [...kept.filter(({ id }) => id !== gone.id), gone], null)} type="button">{COPY.undo}</button></p> : null}
        {hasChanged ? <div className="flex flex-wrap items-center gap-2"><p className={`${SMALL} text-primary`} role="alert">{trouble}</p>{program === '' ? null : <button className={BUTTON_SECONDARY} disabled={!canRun} onClick={() => play(program, files)} type="button">{COPY.runAgain}</button>}</div> : null}
        {writer && writers ? <>
          <textarea aria-label={COPY.wish} className={`${TEXT_AREA_CLASS.panel} min-h-[56px] resize-y`} maxLength={2_000} onChange={(event) => { setWish(event.target.value); setAnswered(NO_ANSWERS); }} placeholder={COPY.wish} readOnly={busy} ref={wishRef} value={wish} />
          {asks ? <label className={`${SMALL} grid gap-1 text-primary`}>{asks}<input aria-label={COPY.answer} className={TEXT_FIELD_CLASS.panel} maxLength={500} onChange={event => setReplied({ to: ended, words: event.target.value })} value={reply} /></label> : null}
        </> : null}
        {busy || live.end === 'stopped' || (live.end === 'finished' && (live.tiles.length > 6 || live.doubts.length > 0)) ? <AskLive documentId={liveOn} now={live} onStop={() => runRef.current?.abort()} sources={sources} /> : <AskLivePlaces documentId={liveOn} isOver places={live.places} />}

        {ended?.others ? null : card}
        {trouble && !hasChanged ? <p className={`${SMALL} text-primary [overflow-wrap:anywhere]`} role="alert">{trouble}</p> : null}
        {ended && ended.said.length > 0 ? <div className={`${SMALL} flex max-h-40 flex-col gap-1 overflow-y-auto whitespace-pre-wrap text-primary [overflow-wrap:anywhere]`} role="status">{ended.said.map((words, index) => <p key={index}>{words}</p>)}</div> : null}
        {ended ? <ResultPictures files={ended.over} key={ended.run} results={ended.results} /> : null}
        {ended?.isFirstThree && files && ended.isRight ? <div className="flex flex-wrap items-center gap-2"><p className={`${SMALL} text-primary`}>{COPY.three(files.length)}</p><button className={BUTTON_PRIMARY} disabled={!canRun} onClick={() => play(ended.program, files, true)} type="button">{COPY.doAll(files.length)}</button></div> : null}
        {ended?.others && ended.others.length > 0 && files && ended.subject === subject ? <button className={`${BUTTON_PRIMARY} self-start`} disabled={!canRun} onClick={() => play(ended.program, ended.others ?? [], true, ended)} type="button">{COPY.doOthers(ended.others.length)}</button> : null}
        {ended && ended.results.length > 0 && !ended.isFirstThree ? (
          <ul aria-label={COPY.results} className={`${SMALL} flex max-h-48 flex-col gap-1 overflow-y-auto text-primary`}>
            {ended.results.map((result, index) => (
              <li className="flex min-h-7 items-center justify-between gap-2" key={index}>
                <span className="min-w-0 truncate">{nameOfResult(result)}</span>
                {result.kind === 'layer' ? null : <button className={BUTTON_CHIP} aria-disabled={saving !== null || undefined} onClick={() => void save([{ result, from: result.kind === 'move' ? ended.over.find(({ name }) => name === result.from) ?? null : null, subject: ended.subject }])} type="button">{inDownloads.has(result) ? COPY.saveAgain : COPY.save}</button>}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {isMany && saves.length > 0 ? <button className={BUTTON_SECONDARY} aria-disabled={saving !== null || undefined} onClick={() => void save(saves)} type="button">{COPY.saveAll}</button> : null}
          {ended?.isRight && naming === null && !buttons.some(one => one.program === ended.program) ? <button className={BUTTON_SECONDARY} disabled={!canRun} onClick={() => setNaming(wish.trim().slice(0, 40))} type="button">{COPY.keepButton}</button> : null}
          <span className={`${SMALL} flex min-w-0 items-center gap-2 text-secondary [overflow-wrap:anywhere]`} role="status">{saving ? <><BusyMark />{saving}</> : saved ?? (saves.length > 0 ? COPY.notYet : null)}</span>
        </div>
        {earlierUnsaved.length > 0 && !busy ? <EarlierFiles count={earlierUnsaved.length} onSave={() => void save(earlierUnsaved)} /> : null}
        {leaves ? <LeaveQuestion count={unsaved.length} isSaving={saving !== null} onBack={() => setLeaves(false)} onSave={() => void save(unsaved).then((all) => { if (all) shut(); else setLeaves(false); })} onThrowAway={shut} /> : null}
        {/* Files that are finished, and the button that goes on with the others, come before another try. */}
        {ended?.others ? card : null}
        {naming === null ? null : <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); keepButton(); }}><input aria-label={COPY.buttonName} autoFocus className={`${TEXT_FIELD_CLASS.panel} min-w-0 flex-1`} maxLength={60} onChange={event => setNaming(event.target.value)} placeholder={COPY.buttonName} value={naming} /><button className={BUTTON_SECONDARY} disabled={naming.trim() === ''} type="submit">{COPY.saveButton}</button></form>}
        {writers ? (
          <details className={`${SMALL} text-secondary`} hidden={busy && live.text !== ''} open={writers.length === 0 || undefined}>
            <summary className="focus-ring cursor-pointer rounded hover:text-primary">{program ? COPY.showProgram : COPY.ownProgram}</summary>
            <div className="mt-2 flex flex-col gap-2">
              {mistake ? <p className="[overflow-wrap:anywhere]">{mistake}</p> : null}
              <textarea aria-label={COPY.program} className={`${TEXT_AREA_CLASS.panel} min-h-[176px] resize-y font-mono`} onChange={event => setProgram(event.target.value)} placeholder={COPY.program} readOnly={busy} spellCheck={false} value={program} />
              <button className={`${BUTTON_SECONDARY} self-start`} disabled={!canRun || program.trim() === ''} onClick={() => play(program, files)} type="button">{COPY.run}</button>
            </div>
          </details>
        ) : null}
      </div>
    </Dialog>
  );
}
