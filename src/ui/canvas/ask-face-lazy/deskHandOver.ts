/**
 * The open photo on its way to the Python desk, and what the desk made of it on its way back. What goes are the numbers that the person sees, never their
 * file. What comes back lies on the photo as a draft: nothing of the photo is written over, Keep is one step of History, and one Undo takes all of it away.
 */
import type { DeskGiven } from '@/lib/automation/askDesk/deskSends';
import { PROGRAM_BOX_LIMITS } from '@/lib/automation/programBox/programBox';
import { isDeskFileName, type DeskFile } from '@/lib/deskWire';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import type { DesktopErrorCode } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformDeskSection } from '@/lib/platform/host/platformHost';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { graphicsCaughtUp } from '@/ui/canvas/hooks/graphicsCaughtUp';
import { PROGRAM_BOX_COPY } from '@/ui/canvas/program-box-lazy/programBoxCopy';
import { openLayersDraft, openProgramBoxDraft, type ProgramBoxDraft } from '@/ui/canvas/program-box-lazy/programBoxDraft';
import { readForProgram, saveResults } from '@/ui/canvas/program-box-lazy/programBoxResults';
import { glanceAtOpen } from '@/ui/canvas/program-box-lazy/programGlance';
import { readCompositeStrips } from '@/ui/canvas/readCompositeStrips';

import { layersBack, type LayersBack } from './deskLayersBack';
import { looksAlike } from './deskLooksAlike';
import type { DeskPicture, DeskPixels } from './deskPicture';
import { pictureAside } from './deskPictureAside';
import { lookAtDraft } from './draftLook';
import { NoLongerThere, pause, type DeskHandOver, type DeskLaid } from './deskRoad';

const COPY = {
  onlyOpen: 'This way of working takes the open photo, and no files yet.', noPhoto: 'Open a photo first.', marked: 'You marked a part of the photo, and this way of working does not see marks yet. Take the mark away to go on.',
  tooLarge: (most: number) => `This photo is too large for this way of working. ${String(most)} megapixels are the most.`, unread: 'Your photo could not be read. Nothing was sent.', noImage: 'The image you added could not be read.',
  changed: 'The photo has changed. Ask again.', notInFront: (name: string) => `This is for “${name}”. Turn back to it first.`, notGiven: 'Your photo could not be handed over. Nothing was sent.', noRoom: 'This Mac’s disk has too little room for work on this photo. Nothing was sent. Make room, then try again.',
  same: 'Nothing is changed in this picture: it is the same as the one you gave.', ready: (name: string) => `It is ready. Turn back to “${name}” to see and keep it.`, closed: 'The photo this was for is closed, so the result is a file now.',
  changedUnder: 'You changed your photo meanwhile. This lies on it as a new layer and takes nothing of yours away.', hidden: 'Your own layers are still there, hidden under the new one.', asFile: 'It cannot lie on your photo, so it is a file now.',
  layered: (many: number, hasWords: boolean) => `It lies there as ${String(many)} ${many === 1 ? 'layer' : 'layers'}${hasWords ? ', and its words are text that you can change' : ''}. For the layered file, choose Export Layered File in the File menu once you keep it.`,
  asPicture: 'Its layers may look different here than they should, so the finished picture lies there. Keep also saves the layered file.',
  asMasked: 'It has another size than your photo, and a mask in your photo is made for the old one. So it is a file, and your photo stays as it is.', gone: 'The result could not be read.', rounded: 'Your photo has 16 bits for each color, and what is new has 8.', notSaved: 'Something could not be saved. Press Keep again.',
} as const;
/** The most that the desk takes as one picture (MOST_PIXELS, desktop/scripts/pydesk/deskLimits.ts). */
const MOST_MEGAPIXELS = 64;
/** A photo that is being painted on is left alone until the hand rests. While tabs change places, a photo is in none of them for a moment. */
const RESTS_MS = 300, SETTLES_MS = 400;
/** A finished result that cannot be read is asked for again after so long, and then the card offers to fetch it. A desk that went away is started by the next call. */
const AGAIN_MS = [300, 1000, 2500] as const;
/** `masked` and `changed` are told apart from the others by what they say. */
const WORDS = { ...PROGRAM_BOX_COPY, changed: COPY.changed, masked: COPY.asMasked };

const front = (): Document | null => useEditorStore.getState().document;
const isOpen = (id: string): boolean => front()?.id === id || useDocumentTabsStore.getState().tabs.some(({ session }) => session?.document?.id === id);
const stir = (signal: AbortSignal, ms: number): Promise<void> => new Promise((done) => {
  const stops = [useEditorStore.subscribe((now, was) => { if (now.document !== was.document) end(); }), useDocumentTabsStore.subscribe(() => { end(); })], timer = setTimeout(end, ms);
  function end(): void { clearTimeout(timer); for (const stop of stops) stop(); signal.removeEventListener('abort', end); done(); }
  signal.addEventListener('abort', end, { once: true });
});
/** The photo of this number, once it is in front and nobody is at work on it. Null: it was closed. */
async function inFront(id: string, signal: AbortSignal, onAway: () => void, rest: number): Promise<Document | null> {
  let isTold = false;
  for (;;) {
    signal.throwIfAborted();
    const now = front();
    if (now?.id === id && !useDocumentTabsStore.getState().transitioning) {
      if (rest === 0) return now;
      await stir(signal, rest);
      if (front() === now && !signal.aborted) return now;
      continue;
    }
    if (isOpen(id)) { if (!isTold) { isTold = true; onAway(); } await stir(signal, 60_000); continue; }
    const from = Date.now();
    while (!isOpen(id) && !signal.aborted && Date.now() - from < SETTLES_MS) await stir(signal, 100);
    if (!isOpen(id)) { signal.throwIfAborted(); return null; }
  }
}

const asPixels = ({ data, height, width }: { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }): DeskPixels => ({ width, height, data: new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength) });
/** What is seen of it, in pieces, so that the window goes on while 50 megapixels are read. Null where it changed meanwhile. */
async function readPhoto(document: Document, signal: AbortSignal): Promise<DeskPixels | null> {
  await awaitPendingFullResolutionUpgrade(document.id);
  const renderer = shopReadyPort()?.renderer() ?? null, isCurrent = (): boolean => front() === document;
  if (!isCurrent() || !renderer || renderer.isContextLost()) return null;
  await graphicsCaughtUp(renderer, signal);
  const read = await readPixelOnlyDocumentOutput('flatten', document, (one) => readCompositeStrips(renderer, one, signal, isCurrent));
  return read && asPixels(read);
}
const PICTURE = /\.(?:png|jpe?g|webp|tiff?)$/iu;
/** The name by which its program opens it. */
function deskName(name: string): string {
  const plain = name.normalize('NFC').replaceAll(/[\p{Cc}\p{Cf}/:\\]+/gu, ' ').trim(), named = PICTURE.test(plain) ? plain : `${plain.replace(/\.[a-z0-9]{2,5}$/iu, '').slice(0, 80) || 'photo'}.png`;
  return isDeskFileName(named) && new TextEncoder().encode(named).length <= 200 ? named : 'photo.png';
}
const refusalOf = (code: DesktopErrorCode): string => (code === 'too-large' ? COPY.tooLarge(MOST_MEGAPIXELS) : code === 'no-room' ? COPY.noRoom : COPY.notGiven);

interface Looked { readonly document: Document; readonly beside: DeskPixels | null; /** Its first wish has begun: what is said after it is about the photo as it is then. */ isUsed: boolean }

export function deskHandOver(actions: CanvasActions, desk: PlatformDeskSection): DeskHandOver {
  const bytesOf = async (id: string, { file }: DeskFile, signal: AbortSignal): Promise<Uint8Array> => {
    for (let times = 0; ; times += 1) {
      const reply = await desk.take({ id, file }).catch(() => null);
      signal.throwIfAborted();
      if (reply?.ok && 'bytes' in reply.value) return reply.value.bytes;
      const code = reply?.ok ? 'bad-reply' : reply?.code ?? 'unavailable';
      if (code === 'not-found') throw new NoLongerThere(COPY.gone);
      if (times >= AGAIN_MS.length) throw new Error(COPY.gone, { cause: code });
      await pause(AGAIN_MS[times]!, signal);
      signal.throwIfAborted();
    }
  };
  let looked: Looked | null = null, /** The photo as the newest job got it. */ given: { readonly id: string; readonly document: Document; was: DeskPixels | null } | null = null;
  return {
    async look(files, signal, added) {
      looked = null;
      if (files) return COPY.onlyOpen;
      flushPendingRasterCommit();
      const document = front();
      if (!document) return COPY.noPhoto;
      const { height, name, width } = document;
      if (width * height > MOST_MEGAPIXELS * 1e6) return COPY.tooLarge(MOST_MEGAPIXELS);
      const seen = await glanceAtOpen(document).catch(() => null), image = added ? added.size <= PROGRAM_BOX_LIMITS.itemBytes ? await readForProgram(added) : null : undefined;
      if (signal.aborted) return COPY.changed;
      if (!seen?.pictures.length) return COPY.unread;
      if (seen.isMarked) return COPY.marked;
      if (image === null || (image && !('data' in image))) return COPY.noImage;
      looked = { document, beside: image ? { width: image.width, height: image.height, data: image.data as Uint8Array<ArrayBuffer> } : null, isUsed: false };
      return { given: { photos: [{ name: deskName(name), width, height }, ...(image && added ? [{ name: deskName(added.name), width: image.width, height: image.height }] : [])] }, pictures: seen.pictures.map(({ jpeg }) => jpeg as Uint8Array<ArrayBuffer>) };
    },
    async give(id, { photos }: DeskGiven, signal) {
      const mine = looked, [photo, beside] = photos;
      given = null;
      if (!mine || !photo) return COPY.notGiven;
      flushPendingRasterCommit();
      const document = front();
      if (document?.id !== mine.document.id) return COPY.notInFront(mine.document.name);
      // What the first press sends is what the card showed.
      if ((!mine.isUsed && document !== mine.document) || document.width !== photo.width || document.height !== photo.height) return COPY.changed;
      mine.isUsed = true;
      const was = await readPhoto(document, signal).catch(() => null);
      if (!was || signal.aborted) return front() === document ? COPY.unread : COPY.changed;
      for (const [name, one] of [[photo.name, was], ...(beside && mine.beside ? [[beside.name, mine.beside] as const] : [])] as const) {
        const reply = await desk.give({ id, name, width: one.width, height: one.height, pixels: one.data });
        if (!reply.ok) return refusalOf(reply.code);
        if (signal.aborted) return COPY.notGiven;
      }
      given = { id, document, was };
      return null;
    },
    async lay(id, files, signal, onChange) {
      const mine = given?.id === id ? given : null, pictures = files.filter(({ width }) => width !== null), [one] = pictures, lone = one && pictures.length === 1 ? one : null, take = (file: DeskFile, stop: AbortSignal): Promise<Uint8Array> => bytesOf(id, file, stop);
      const onKeepPhoto = (): void => { if (given?.id === id) given = null; };
      const sheets = files.filter(({ name }) => /\.psd$/iu.test(name)), [sheet] = sheets;
      if (mine && sheet && sheets.length === 1 && pictures.length <= 1) {
        const bytes = await take(sheet, signal), { was } = mine, back = await layersBack(bytes, was && { ...was, data: was.data.slice() }, signal).catch(() => null);
        signal.throwIfAborted();
        // A picture of another size beside it is another thing.
        if (back && (!lone || (lone.width === back.width && lone.height === back.height))) {
          mine.was = null;
          const whole = lone ? await pictureAside({ bytes: await take(lone, signal) }, null, signal) : null, looks = whole?.is === 'whole' ? whole.picture : back.looks();
          // Without a finished picture nobody could say whether the layers look as they should: then it is a file.
          if (!looks) return resultOf(actions, null, files, take, signal, onChange);
          const flat = async (stop: AbortSignal): Promise<DeskPicture> => (lone ? pictureAside({ bytes: await take(lone, stop) }, was, stop) : { is: 'whole', picture: looks });
          return resultOf(actions, { document: mine.document, file: lone ?? sheet, picture: null, size: back, sheet: { back, file: sheet, beside: lone, looks, flat } }, files.filter((other) => other !== lone && other !== sheet), take, signal, onChange, onKeepPhoto);
        }
      }
      if (!mine || !lone) return resultOf(actions, null, files, take, signal, onChange);
      // Until the result is here the photo stays as well: where it cannot be had, it is asked for again.
      const bytes = await take(lone, signal), was = mine.was;
      // It goes to the worker. Should that fail, the result lies over the photo whole the next time.
      mine.was = null;
      const picture = await pictureAside({ bytes }, was, signal), others = files.filter((other) => other !== lone);
      return resultOf(actions, { document: mine.document, file: lone, picture, size: { width: lone.width!, height: lone.height! } }, others, take, signal, onChange, onKeepPhoto);
    },
    async read(id, file, signal) {
      const picture = await pictureAside({ bytes: await bytesOf(id, file, signal) }, null, signal);
      if (picture.is !== 'whole') throw new Error(COPY.gone);
      const { data, height, width } = picture.picture;
      return { width, height, pixels: data };
    },
  };
}

/** A result in layers. `looks`: as its program saw it finished. `flat`: that picture, to lie there unless the layers were seen to look like it in the app. */
interface Sheet { readonly back: LayersBack; readonly file: DeskFile; readonly beside: DeskFile | null; readonly looks: DeskPixels; readonly flat: (stop: AbortSignal) => Promise<DeskPicture> }
interface Lone { readonly document: Document; readonly file: DeskFile; /** Null as long as it lies in layers. */ readonly picture: DeskPicture | null; readonly size: { readonly width: number; readonly height: number }; readonly sheet?: Sheet }
/** A result until it is kept or thrown away. Wherever the person goes meanwhile and whatever they do to their photo, it lies there again once the photo is in front and at rest; where that cannot be, it is a file. */
async function resultOf(actions: CanvasActions, lone: Lone | null, others: readonly DeskFile[], take: (file: DeskFile, stop: AbortSignal) => Promise<Uint8Array>, signal: AbortSignal, onChange: () => void, onKeepPhoto?: () => void): Promise<DeskLaid> {
  const closed = new AbortController(), saved = new Set<DeskFile>(), { id, name } = lone?.document ?? { id: '', name: '' };
  let sheet = lone?.sheet ?? null, picture = lone?.picture ?? null, /** The layers were held against the finished picture, and look like it. */ isProven = false, /** They were not, or do not. */ isDoubted = false, /** Files that come although the result lies there. */ also: readonly DeskFile[] = sheet?.beside ? [sheet.beside] : [];
  const isMade = (): boolean => lone !== null && picture?.is !== 'same';
  let draft: ProgramBoxDraft | null = null, shows = false, isKept = false, isFile = false, photoFiles: readonly string[] = [], /** Of one time that it is laid. */ turn = new AbortController(), laying: Promise<unknown> = Promise.resolve(), says: readonly string[] = [], /** Not laid yet, or its photo is not in front. */ isAway = false, tellAway: () => void = () => undefined;
  const away = new Promise<void>((done) => { tellAway = done; });
  const files = (): readonly DeskFile[] => [...new Set([...(isFile && lone ? [...(sheet ? [sheet.file] : []), lone.file] : []), ...also, ...others])];

  const trouble = (words: string): void => { if (words === WORDS.changed) again(); else { says = [words]; onChange(); } };
  /** The canvas was cut or grew: places of what is new are no places there any more. */
  const fits = (now: Document, hides: boolean): boolean => hides || (now.width === lone!.size.width && now.height === lone!.size.height);
  interface Put { readonly laid: ProgramBoxDraft | string; readonly hidesPhoto: boolean }
  const putPicture = async (now: Document, stop: AbortSignal): Promise<Put | null> => {
    const whole = picture && (fits(now, picture.is === 'whole') ? picture : await pictureAside({ bytes: await take(lone!.file, stop) }, null, stop));
    if (!whole || whole.is === 'same') return null;
    const { data, height, width } = whole.picture, { left, top } = whole.is === 'over' ? whole : { left: 0, top: 0 }, hidesPhoto = whole.is === 'whole';
    return { hidesPhoto, laid: await openProgramBoxDraft(actions, now, [{ kind: 'layer', name: 'Ask', left, top, width, height, opacity: 1, blendMode: 'normal', bytes: data }], stop, trouble, { frame: hidesPhoto ? { width, height } : null, hidesPhoto, words: WORDS }) };
  };
  /** Null where there are none, or where they were not seen to look as their program saw them: then its finished picture lies there, and the layered file is a file. */
  const putLayers = async (now: Document, stop: AbortSignal): Promise<Put | null> => {
    if (!sheet) return null;
    const back = fits(now, sheet.back.hidesPhoto) ? sheet.back : await layersBack(await take(sheet.file, stop), null, stop);
    if (back) {
      const { height, hidesPhoto, width } = back, laid = await openLayersDraft(actions, now, back, stop, trouble, { frame: hidesPhoto ? { width, height } : null, hidesPhoto, words: WORDS });
      if (typeof laid === 'string' || isProven) return { hidesPhoto, laid };
      // On a photo that changed meanwhile there is no finished picture to hold them against.
      const renderer = now === lone!.document || hidesPhoto ? shopReadyPort()?.renderer() : null, isCurrent = (): boolean => front() === now;
      const seen = renderer && !renderer.isContextLost() ? await readPixelOnlyDocumentOutput('flatten', laid.after, (one) => readCompositeStrips(renderer, one, stop, isCurrent)).catch(() => null) : null;
      isProven = seen !== null && await looksAlike(sheet.looks, asPixels(seen), stop).catch(() => false);
      if (stop.aborted) { laid.drop(); throw stop.reason; }
      if (isProven) { also = []; sheet = { ...sheet, looks: { ...sheet.looks, data: new Uint8Array(0) }, flat: () => Promise.resolve({ is: 'same' }) }; return { hidesPhoto, laid }; }
      laid.drop();
      if (!isCurrent()) return { hidesPhoto, laid: WORDS.changed };
    }
    const { file, flat } = sheet;
    picture = await flat(stop);
    also = [file];
    isDoubted = true;
    sheet = null;
    return null;
  };
  const lay = async (rest: number, stop: AbortSignal, isFirst: boolean): Promise<void> => {
    const now = await inFront(id, stop, () => { isAway = true; tellAway(); says = [COPY.ready(name)]; if (!isFirst) onChange(); }, rest);
    const wasAway = isAway;
    isAway = false;
    if (!now) { isFile = true; says = [COPY.closed]; onChange(); return; }
    const put = await putLayers(now, stop) ?? await putPicture(now, stop);
    if (!put) return;
    const { hidesPhoto, laid } = put;
    if (stop.aborted) { if (typeof laid !== 'string') laid.drop(); throw stop.reason; }
    if (laid === WORDS.changed) { await lay(RESTS_MS, stop, isFirst); return; }
    if (typeof laid === 'string') { isFile = true; says = [laid === COPY.asMasked ? laid : COPY.asFile]; onChange(); return; }
    draft = laid;
    const before = says.join(' ');
    says = [...(sheet ? [COPY.layered(sheet.back.kept.length, sheet.back.hasWords)] : []), ...(isDoubted ? [COPY.asPicture] : []), ...(now !== lone!.document ? [COPY.changedUnder] : []), ...(hidesPhoto && (now !== lone!.document || now.layers.filter(({ visible }) => visible).length > 1) ? [COPY.hidden] : []), ...(now.bitDepth === 16 ? [COPY.rounded] : [])];
    if (shows) laid.show(true);
    if (!isFirst && (wasAway || says.join(' ') !== before)) onChange();
  };
  /** Its photo is another one now, or not as it was. */
  function again(): void {
    if (isKept || closed.signal.aborted) return;
    draft?.drop(); draft = null;
    turn.abort(new Error('It is laid again.'));
    turn = new AbortController();
    laying = lay(RESTS_MS, AbortSignal.any([turn.signal, closed.signal]), false).catch(() => undefined);
  }

  if (isMade()) {
    const first = lay(0, AbortSignal.any([turn.signal, closed.signal, signal]), true);
    // With its photo elsewhere it stands all the same, and says so.
    laying = first.catch(() => undefined);
    // Stopped meanwhile: nothing of it stays, and nothing waits for its photo.
    try { await Promise.race([first, away]); signal.throwIfAborted(); } catch (error) { closed.abort(error); (draft as ProgramBoxDraft | null)?.drop(); throw error; }
    if (isAway) again();
  }
  const keeps = (): readonly (string | null)[] => [...(isMade() && !isFile && !isKept ? [null] : []), ...files().filter((file) => !saved.has(file)).map((file) => file.name)];
  return {
    get lines() { return [...(picture?.is === 'same' ? [COPY.same] : []), ...says]; },
    // That it lies in layers, or has fewer bits, changes nothing that the person sees.
    get short() { return [...(picture?.is === 'same' ? [COPY.same] : []), ...says.filter((one) => one !== COPY.rounded && !(sheet && one === COPY.layered(sheet.back.kept.length, sheet.back.hasWords)))]; },
    get keeps() { return keeps(); },
    get keptFiles() { return [...new Set([...photoFiles, ...[...saved].map((file) => file.name)])]; },
    look: edge => (draft ? lookAtDraft((draft as ProgramBoxDraft).after, edge) : null),
    show(is) { shows = is; draft?.show(is); },
    async keep(leaveOut) {
      if (isMade() && !isFile && !isKept) {
        // The newest laying: one may begin while another is waited for.
        for (let was: unknown = null; was !== laying && !isAway;) { was = laying; await Promise.race([laying, stir(closed.signal, 1000)]); }
        if (!isFile) {
          if (isAway) return COPY.notInFront(name);
          const refusal = draft ? (draft as ProgramBoxDraft).keep() : COPY.changed;
          if (refusal !== null) { again(); return COPY.notSaved; }
          isKept = true;
          onKeepPhoto?.();
          photoFiles = sheet ? [sheet.file.name, ...(sheet.beside ? [sheet.beside.name] : [])] : lone && !also.includes(lone.file) ? [lone.file.name] : [];
        }
      }
      for (const file of files()) {
        if (saved.has(file) || leaveOut.includes(file.name)) continue;
        try { await saveResults([{ kind: 'file', name: file.name, bytes: await take(file, closed.signal) }], () => undefined, () => undefined); } catch { return COPY.notSaved; }
        saved.add(file);
      }
      return null;
    },
    drop() { closed.abort(new Error('It is not wanted.')); draft?.drop(); draft = null; },
  };
}
