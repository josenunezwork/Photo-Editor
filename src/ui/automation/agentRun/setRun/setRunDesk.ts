/** The one set this window is making, on the grid of its project: its drafts, their ticks, Keep, Undo All and Discard. */
import { create } from 'zustand';

import { Unanswered, type SetRow } from '@/lib/automation/askSet/types';
import { FEWEST_ASKS } from '@/lib/automation/askRoad/contract';
import { places } from '@/lib/automation/askSet/sideBySide';
import { isOnlyThisAnswer, KEY_ASKS, looksByKey } from '@/lib/automation/askWay/askByKey';
import { wayOf, type AskWay } from '@/lib/automation/askWay/askWay';
import { unlessPlan, type Pays } from '@/lib/automation/askWay/signIn';
import { chainCan, engineAsk } from '@/lib/automation/generalImage/chainClient';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { getPlatformHost, type PlatformAskWaySection } from '@/lib/platform/host/platformHost';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { isEngineOff } from '@/ui/canvas/ask-face-lazy/cutterHere';
import { askSetGridSnapshot, publishAskSetGridResults, subscribeAskSetGrid, type AskSetGridPublication, type AskSetGridResults, type AskSetGridTile } from '@/ui/projects/askSetGridBridge';

import { askParts } from './setRunAskParts';
import { mostCentsFor, SET_RUN_COPY as COPY } from './setRunCopy';
import { createSetRun, type SetRunJob, type SetTools, type SetWork } from './setRunJob';
import { keepSet, unsavedIn } from './setRunKeep';
import { picturePixels } from './setRunPhotos';
import { setRunStore } from './setRunStore';

/** `isComing`: the engine of this app is starting, or runs and has not answered yet. */
interface Desk { readonly job: SetRunJob | null; readonly canAsk: boolean; readonly isComing: boolean; /** What pays for this set, as its card says it. Null until it is known. What is chosen later counts for the next set. */ readonly pays: Pays | null }
export const useSetRunDesk = create<Desk>(() => ({ job: null, canAsk: false, isComing: false, pays: null }));

const boxesHere = async () => (await import('@/lib/automation/program/programBoxPort')).programBoxPorts();
/** Claude is connected, and only the engine is off: the card says so, and its Send turns it on. */
const canTurnOn = async (): Promise<boolean> => await isEngineOff() && (await (await import('@/lib/automation/program/writeProgram')).programWriters(getPlatformHost().ai)).some(({ id }) => id === 'claude');
const hasKeySaved = async (shell: PlatformAskWaySection): Promise<boolean> => { const state = await shell.state({}).catch(() => null); return state?.ok === true && state.value.hasKey; };
/** Only where the Mac app has its box, and the engine a Claude to ask. */
export async function lookWhatIsHere(): Promise<void> {
  const byKey = await setByKey(), can = (await boxesHere()).length > 0 && (byKey ? await hasKeySaved(byKey) : (await chainCan()).ask || await canTurnOn());
  if (useSetRunDesk.getState().canAsk !== can) useSetRunDesk.setState({ canAsk: can });
}

/** Null while Ask goes by the plan. */
async function setByKey(): Promise<PlatformAskWaySection | null> {
  const { askWay } = getPlatformHost(), state = await askWay?.state({}).catch(() => null);
  return askWay && state?.ok && wayOf(state.value.chosen) === 'key' ? askWay : null;
}
/** The command takes an account that is billed by use as well as a plan: only what says that it is a plan is called one. */
export async function paysNow(): Promise<Pays> {
  if (await setByKey()) return 'key';
  const paidBy = await import('@/lib/automation/program/writeProgram').then(({ paidByNow }) => paidByNow(getPlatformHost().accounts)).catch(() => undefined);
  return paidBy === 'plan' ? paidBy : unlessPlan(paidBy);
}
async function tools(way: AskWay | null, mostUsd: number): Promise<SetTools> {
  const byKey = way === 'key' ? getPlatformHost().askWay : null;
  const [boxes, { default: page }] = await Promise.all([boxesHere(), import('@/lib/automation/programBox/kit/PAGE.md?raw')]), { asks = FEWEST_ASKS } = await chainCan();
  if (!boxes.length) throw new Error('This app has no box for programs.');
  if (byKey) {
    const ask = looksByKey(byKey, { wish: Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join(''), mostUsd, once: false, onSpent: () => undefined });
    return { boxes, page, asks: KEY_ASKS, ask: async (one, signal) => {
      try { return await ask(one, signal); } catch (error) {
        signal.throwIfAborted();
        // Without credit, connection or room under the limit no other question is answered either. The strongest model is never asked with a key: whoever wanted it goes on without.
        if (!(error instanceof Error) || !(isOnlyThisAnswer(error) || one.model === 'lead')) throw error;
        throw Object.assign(new Unanswered(error.message, { cause: error }), 'usd' in error ? { usd: error.usd } : {});
      }
    } };
  }
  return { boxes, page, asks, ask: async (one, signal) => {
    try { return await engineAsk(one, signal); } catch (error) {
      signal.throwIfAborted();
      // An engine that is gone, a used-up plan or a missing sign-in answers no other question either: the engine tells that itself.
      if (!(error instanceof Error) || !(await chainCan(signal)).ask) throw error;
      throw Object.assign(new Unanswered(error.message, { cause: error }), 'usd' in error ? { usd: error.usd } : {});
    }
  } };
}

const THUMB = 512;
async function smallUrl(blob: Blob): Promise<string> {
  const whole = await createImageBitmap(blob), { height, width } = whole, by = Math.min(1, THUMB / Math.max(width, height)), bitmap = await createImageBitmap(blob, { resizeWidth: Math.max(1, Math.round(width * by)), resizeHeight: Math.max(1, Math.round(height * by)), resizeQuality: 'high' }), canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  whole.close();
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return URL.createObjectURL(await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 }));
}

/** Everything the grid shows of a job; `close` leaves nothing. */
function onGrid(job: SetRunJob): () => void {
  const { gridResults: { askSetGridResults }, keepUndo: { undoStoredAskSetKeepBatch }, keptBatches: { askSetKeepAllSnapshot, readAskSetKeepBatch, subscribeAskSetKeepAll, subscribeAskSetKeepSettled } } = askParts();
  const { photos, projectId, useView } = job, store = setRunStore(projectId), urls = new Map<string, string>(), ticks = new Map<string, boolean>(), kept = new Map<string, string>(), notes = new Map<string, string>(), refOf = new Map(photos.map(({ name, ref }) => [name, ref]));
  let rows = new Map<string, SetRow>(), published: AskSetGridPublication | null = null, keeping: { readonly done: number; readonly total: number } | null = null, stopKeep: AbortController | null = null, batches: readonly string[] = [], isClosed = false, isDrawing = false;

  function tileOf({ name, ref }: { readonly name: string; readonly ref: LibraryDocumentRef }, at: number, isOver: boolean): AskSetGridTile {
    const row = rows.get(name), url = urls.get(name) ?? null, isKept = kept.has(name), note = notes.get(name);
    return {
      id: name, ordinal: at + 1, name: ref.title, projectRefId: ref.id, afterUrl: isKept ? null : url, skipped: false, isReferenceSource: false, busyAction: null, note: note ?? '', ...(note ? { keepNote: note } : {}),
      checked: ticks.get(name) ?? row?.state === 'good', matteConfidence: row?.state === 'check' ? 'low' : 'high',
      // Nothing can be kept before every result was looked at.
      status: isKept ? 'kept' : !isOver ? 'preparing' : row?.kept && url ? 'ready' : 'error',
    };
  }
  /** The set's own reasons, in its own words. */
  function resultsOf(tiles: readonly AskSetGridTile[], preparing: boolean): AskSetGridResults {
    const plain = askSetGridResults(tiles, preparing);
    return { ...plain, byRef: new Map([...plain.byRef].map(([id, one]) => {
      const row = rows.get(one.tileId);
      if (!one.doubt || !row) return [id, one];
      return [id, row.state === 'alone' || !row.kept ? { ...one, doubt: 'capability-held' as const, note: 'skipped' as const, why: row.why || COPY.alone, whyGroup: COPY.alone, canPoint: false } : { ...one, doubt: 'other-check' as const, why: row.why || COPY.check, whyGroup: COPY.check, canPoint: false }];
    })) };
  }
  function publish(): void {
    if (isClosed) return;
    const { done, show } = useView.getState();
    if (show === 'card') return;
    const preparing = show === 'working' || (show === 'ended' && isDrawing), undoing = askSetKeepAllSnapshot().storedRunning, isMine = undoing !== null && batches.includes(undoing.actionId);
    const tiles = photos.map((one, at) => tileOf(one, at, show === 'ended' && !isDrawing));
    const next: AskSetGridPublication = {
      projectId, label: job.work === 'once' ? COPY.once.label : COPY.label, tiles, preparing, preparedCount: preparing ? done : photos.length, keepingAll: keeping !== null, keepProgress: keeping, undoingAll: isMine, undoProgress: isMine ? { done: undoing.done, total: undoing.total } : null, undoAllCount: kept.size,
      onToggle: (id, checked) => { ticks.set(id, checked); publish(); },
      onKeepAll: () => { void keep(); }, onUndoAll: () => { void undo(); }, onDiscard: () => { closeSetRun(job); },
      onStop: () => { if (stopKeep) stopKeep.abort(); else if (isMine) undoing.stop(); else job.stop(); },
    };
    published = next;
    // A run that was stopped has no result to show: the card says how it goes on.
    publishAskSetGridResults(show === 'stopped' ? null : next, resultsOf(tiles, preparing));
  }
  async function draw(): Promise<void> {
    const { end } = useView.getState();
    if (!end) return;
    rows = new Map(end.rows.map((row) => [row.name, row]));
    isDrawing = true;
    publish();
    const inTurn = places(4);
    await Promise.all(end.rows.map(({ kept: file, name }) => inTurn(async () => {
      const one = file && !isClosed ? await store.picture(file).catch(() => null) : null, url = one && await smallUrl(one.picture).catch(() => null);
      if (url && isClosed) URL.revokeObjectURL(url); else if (url) urls.set(name, url);
    })));
    if (isClosed) return;
    isDrawing = false;
    publish();
  }
  async function keep(): Promise<void> {
    if (keeping || stopKeep) return;
    const wanted = photos.flatMap(({ name, ref }) => { const row = rows.get(name); return row?.kept && urls.has(name) && !kept.has(name) && (ticks.get(name) ?? row.state === 'good') ? [{ tileId: name, ref, file: job.files.fileOf(name), picture: async () => { const one = await store.picture(row.kept!); if (!one) throw new Error('gone'); return picturePixels(one.picture); } }] : []; });
    if (!wanted.length) return;
    stopKeep = new AbortController();
    keeping = { done: 0, total: wanted.length };
    publish();
    try {
      const made = await keepSet(projectId, wanted, job.words, stopKeep.signal, (one) => {
        if ('tile' in one) { kept.set(one.tileId, one.tile); notes.delete(one.tileId); } else notes.set(one.tileId, one.refused);
        keeping = { done: (keeping?.done ?? 0) + 1, total: wanted.length };
        publish();
      });
      if (made !== null) batches = [made, ...batches];
    } finally { stopKeep = null; keeping = null; publish(); }
  }
  async function undo(): Promise<void> {
    if (keeping) return;
    for (const id of batches) { const stored = readAskSetKeepBatch(id), out = stored && await undoStoredAskSetKeepBatch(stored); if (out && (out.stopped || out.storageFull)) break; }
    publish();
  }

  const leave = [
    useView.subscribe((now, before) => { if (now.end && now.end !== before.end) void draw(); else if (now.show !== before.show || now.done !== before.done) publish(); }),
    subscribeAskSetKeepAll(publish),
    // Taken back, here or by the project's Undo: it is a draft again. One that changed since stays kept.
    subscribeAskSetKeepSettled((project, refId, tile, outcome) => { if (project !== projectId || outcome !== 'undone') return; for (const [name, at] of kept) if (refOf.get(name)?.id === refId && (tile === undefined || tile === at)) kept.delete(name); publish(); }),
    // Another set took the grid.
    subscribeAskSetGrid(() => { const { publication } = askSetGridSnapshot(); if (!isClosed && published && publication && publication !== published && publication.projectId === projectId && useView.getState().show !== 'card') queueMicrotask(() => { if (askSetGridSnapshot().publication === publication && publication !== published) closeSetRun(job); }); }),
  ];
  return () => {
    isClosed = true;
    stopKeep?.abort();
    for (const one of leave) one();
    for (const url of urls.values()) URL.revokeObjectURL(url);
    if (published && askSetGridSnapshot().publication === published) publishAskSetGridResults(null, null);
  };
}

let closeGrid: (() => void) | null = null;
export function closeSetRun(job: SetRunJob): void {
  if (useSetRunDesk.getState().job !== job) return;
  closeGrid?.();
  closeGrid = null;
  job.drop();
  useSetRunDesk.setState({ job: null });
  useProgramBoxWindow.setState({ set: null });
}
/** Opens the card; it sends nothing. */
export function openSetRun(projectId: string, refs: readonly LibraryDocumentRef[], words: string, work: SetWork = 'look'): SetRunJob {
  const { job: before } = useSetRunDesk.getState(), unsaved = unsavedIn(projectId), all = refs.filter(({ id, source }) => source.kind !== 'placeholder' && !unsaved.has(id));
  if (before) closeSetRun(before);
  let way: AskWay | null = null;
  const job: SetRunJob = createSetRun({ work, projectId, leftOut: refs.filter(({ id }) => unsaved.has(id)).length, words, photos: all.map((ref, at) => ({ name: `${(at + 1).toString().padStart(3, '0')}.jpg`, ref })) }, () => tools(way, Math.max(0.0001, mostCentsFor(all.length, work) / 100 - job.useView.getState().usd)));
  closeGrid = onGrid(job);
  useSetRunDesk.setState({ job, pays: null });
  void paysNow().then((pays) => { way = pays === 'key' ? pays : 'plan'; if (useSetRunDesk.getState().job === job) useSetRunDesk.setState({ pays }); });
  useProgramBoxWindow.setState({ set: { isSent: () => job.useView.getState().show !== 'card', close: () => closeSetRun(job) } });
  return job;
}
