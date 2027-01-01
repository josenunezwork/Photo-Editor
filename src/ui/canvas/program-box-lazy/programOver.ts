/** One program over the open photo or over files, for both windows of Ask: what it read and what it finished is written down by the app, and one bad file costs that file alone. */
import { readProgramBoxFacts } from '@/lib/automation/generalImage/capability/programBoxFacts';
import type { Pixels } from '@/lib/automation/askChain/types';
import type { DeskFiles } from '@/lib/automation/askDesk/desk';
import type { KeptFiles } from '@/lib/automation/askRoad/foundFirst';
import { helpersIn } from '@/lib/automation/programBox/manyNames';
import { ProgramBoxError, type BoxStart, type Front, type ProgramBoxOutcome, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { runProgramInBox, type ProgramBoxPort, type ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { readLayerPixels } from '@/ui/canvas/line-up-lazy/lineUpPhotosJob';

import type { FinishedFiles } from './finishedFiles';
import { insideMark, markOn } from './insideMark';
import { picturePacker } from './packedPictures';
import { describeForProgram } from './programBoxDraft';
import { isPhotoFile, leavingOutUnread, readForProgram } from './programBoxResults';
import type { ProgramLive } from './programLive';
import { checkStillOpen, checkStillThere } from './whatMayLeave';

/** So often its own photo is read again because the person turned away while it was read. */
const MOST_READS = 4;
/** So often a file at which the program does not come on is left out, and the program begins again; then it is the program. */
const MOST_HANGS = 3;

/** Which files a run asked for, which nobody can read, and at which the program does not come on: the app's own record, not the program's words. */
export interface RunRecord { readonly looked: Set<string>; readonly unread: Set<string>; readonly stoppedAt: Set<string>; /** Layers of the open photo that it read by themselves. */ readonly layers: Set<string> }
export const newRecord = (): RunRecord => ({ looked: new Set(), unread: new Set(), stoppedAt: new Set(), layers: new Set() });

export interface ProgramOver {
  readonly port: ProgramBoxPort;
  readonly program: string;
  /** The front of the guide that the program was written from. */
  readonly front?: Front;
  /** What the wish left open for a plain new ground. */
  readonly leftOpen?: BoxStart['leftOpen'] | undefined;
  /** Null: the open photo, `document`. */
  readonly over: readonly File[] | null;
  readonly document: Document | null;
  readonly record: RunRecord;
  /** Hears of each result as it comes: they stay when the run does not come to its end. */
  readonly finished: FinishedFiles;
  /** Null once nobody watches any more. */
  readonly live: () => ProgramLive | null;
  /** A model writes the program: a mistake goes back to it, and is not blamed on a file. */
  readonly isWish: boolean;
  /** With the photo tools: `photo` gives the photos they work on, `flat` is the open one as a file. */
  readonly photos?: { readonly tools: ProgramBoxTools; readonly flat: string | null; /** An image that lies beside the open one, by name. */ readonly beside?: string; readonly photo: (name: string) => Promise<Pixels | null>; /** What was found or kept before this program, and who hears of each result as it leaves the box. A desk takes them all and says nothing; a shelf (programBox/keptShelf.ts) says false of what it does not take, and that one is the person's. */ readonly desk?: KeptFiles & Partial<Pick<DeskFiles, 'photo'>> & { readonly onResult?: (result: ProgramBoxResult) => unknown } } | null;
  /** Before a layer of the open photo is read: waits until that photo is in front. Without it another photo in front ends the run. */
  readonly inFront?: () => Promise<void>;
  readonly signal: AbortSignal;
}

export function runProgramOver({ document, finished, front, inFront, isWish, leftOpen, live, over, photos = null, port, program, record: { layers, looked, stoppedAt, unread }, signal }: ProgramOver): Promise<ProgramBoxOutcome> {
  const chosen = new Map((over ?? []).map(file => [file.name, file])), { open, at } = !over && document ? describeForProgram(document) : { open: null, at: new Map<number, never>() };
  const mark = over ? null : markOn(document), bad = new Set<string>(), pictures = picturePacker(), cannotRead = (name: string): void => { unread.add(name); bad.add(name); };
  const comesTo = (name: string): void => { looked.add(name); finished.comesTo(name); live()?.reads({ file: name }); };
  const desk = photos?.desk;
  let reads = 0, hangs = 0, hasCrashed = false;
  looked.clear(); unread.clear(); stoppedAt.clear(); layers.clear();
  const once = (names: readonly string[]): Promise<ProgramBoxOutcome> => runProgramInBox(port, {
    folder: { files: desk ? [...names, ...desk.names] : names, open }, program, front, ...(leftOpen ? { leftOpen } : {}), ...(desk?.isShelf ? { desk: false } : {}), ...(photos ? { tools: photos.tools } : {}),
    pack: async (made) => { if (desk?.onResult && desk.onResult(made) !== false) return made; const { inHand } = finished, read = finished.takeRead(), held = { ...await pictures.pack(mark ? insideMark(made, mark, photos?.flat ? await photos.photo(photos.flat) : null) : made), read }; finished.add(held, inHand); return held; },
    readFile: async (name) => {
      const kept = desk?.read(name);
      if (kept) return kept;
      const file = chosen.get(name);
      comesTo(name);
      const held = photos && (!file || isPhotoFile(file)) ? await (desk?.photo ?? photos.photo)(name) : null;
      if (!over && document) checkStillThere(document);
      const given = held ? { width: held.width, height: held.height, data: new Uint8Array(held.data.buffer, held.data.byteOffset, held.data.byteLength) } : file ? await readForProgram(file) : null;
      if (given) await pictures.given(name, given); else cannotRead(name);
      return given;
    },
    readFacts: async (name) => { const file = chosen.get(name); comesTo(name); return file ? readProgramBoxFacts(file, name, () => readForProgram(file)) : null; },
    readLayer: async (id) => {
      const layer = at.get(id);
      if (layer) { layers.add(layer.name); live()?.reads({ layer: layer.name }); }
      for (let times = 1; ; times += 1) {
      await inFront?.();
      checkStillOpen(document);
      // A large photo opens with a soft preview in its layer: what is made of that would lie over the sharp one and be kept.
      if (document) await awaitPendingFullResolutionUpgrade(document.id).catch(() => { throw new ProgramBoxError('input', 'loading'); });
      const read = document && layer ? await readLayerPixels(document, { ...layer, visible: true, opacity: 1 }, (reads += 1), signal) : null;
      if (inFront && times < MOST_READS && useEditorStore.getState().document !== document) continue;
      // What was painted meanwhile was not on the card.
      checkStillOpen(document);
      return read ? new Uint8Array(read.data.buffer, read.data.byteOffset, read.data.byteLength) : null;
      }
    },
  }, signal);
  return leavingOutUnread(photos?.flat ? [photos.flat, ...(photos.beside === undefined ? [] : [photos.beside])] : [...chosen.keys()], bad, async (names) => {
    finished.startTry();
    try { const outcome = await once(names); if (!outcome.answer) finished.onlyLooked(); return outcome; }
    catch (error) {
      // A Mac short of memory ends the box: that says nothing about the program, so nobody mends it for that.
      if (isWish && !hasCrashed && !signal.aborted && error instanceof ProgramBoxError && error.code === 'crashed') { hasCrashed = true; finished.startTry(); return once(names); }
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
    searches: !isWish, helpers: helpersIn(program, [...chosen.keys()]), suspect: () => finished.inHand, onLeaveOut: names => live()?.leavesOut(names), onStoppedAt: (name) => { stoppedAt.add(name); },
    readRest: async (names) => { for (const name of names) { const file = chosen.get(name); if (signal.aborted) return; if (file && isPhotoFile(file) && !looked.has(name) && !await readForProgram(file)) cannotRead(name); } },
  });
}
