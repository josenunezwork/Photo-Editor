/** The one set this window is making, on the grid of its project: its drafts, their ticks, Keep, Undo All and Discard. */
import { create } from 'zustand';

import type { SetRow } from '@/lib/automation/askSet/types';
import { programBoxPort } from '@/lib/automation/program/programBoxPort';
import { chainCan, chainEngineAt, engineAsk } from '@/lib/automation/generalImage/chainClient';
import { decodeBlobToImageData } from '@/lib/export/exportFormats';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { generalImageSessionAddress } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { askSetGridResults } from '@/ui/automation/agentRun/creative/partner/askSetGridResults';
import { askSetKeepAllSnapshot, readAskSetKeepBatch, subscribeAskSetKeepAll, subscribeAskSetKeepSettled } from '@/ui/automation/agentRun/creative/partner/askSetKeepAllBatch';
import { undoStoredAskSetKeepBatch } from '@/ui/automation/agentRun/creative/partner/useAskSetKeepUndo';
import { askSetGridSnapshot, publishAskSetGridResults, subscribeAskSetGrid, type AskSetGridPublication, type AskSetGridResults, type AskSetGridTile } from '@/ui/projects/askSetGridBridge';

import { SET_RUN_COPY as COPY } from './setRunCopy';
import { createSetRun, type SetRunJob, type SetTools } from './setRunJob';
import { keepSet, unsavedIn } from './setRunKeep';
import { picturePixels } from './setRunPhotos';
import { setRunStore } from './setRunStore';

interface Desk { readonly job: SetRunJob | null; readonly canAsk: boolean }
export const useSetRunDesk = create<Desk>(() => ({ job: null, canAsk: false }));

const atEngine = <T>(call: () => Promise<T>): Promise<T> => { chainEngineAt(generalImageSessionAddress()); return call(); };
/** Only where the Mac app has its cut-out model and its box, and the engine a Claude to ask. */
export async function lookWhatIsHere(): Promise<void> {
  const models = await getPlatformHost().models?.status({}).catch(() => null);
  const can = models?.ok === true && models.value.available.includes('isnet') && programBoxPort() !== null && (await atEngine(() => chainCan())).ask;
  if (useSetRunDesk.getState().canAsk !== can) useSetRunDesk.setState({ canAsk: can });
}

async function tools(): Promise<SetTools> {
  const box = programBoxPort(), [{ default: page }] = await Promise.all([import('@/lib/automation/programBox/kit/PAGE.md?raw')]);
  if (!box) throw new Error('This app has no box for programs.');
  return { box, page, ask: ({ page: rules, pictures, words }, signal) => atEngine(() => engineAsk({ for: 'steer', model: 'small', page: rules, words, pictures }, signal)) };
}

const THUMB = 512;
async function smallUrl(blob: Blob): Promise<string> {
  const { height, width } = await decodeBlobToImageData(blob), by = Math.min(1, THUMB / Math.max(width, height)), bitmap = await createImageBitmap(blob, { resizeWidth: Math.max(1, Math.round(width * by)), resizeHeight: Math.max(1, Math.round(height * by)), resizeQuality: 'high' }), canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return URL.createObjectURL(await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 }));
}

/** Everything the grid shows of a job; `close` leaves nothing. */
function onGrid(job: SetRunJob): () => void {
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
      projectId, label: COPY.label, tiles, preparing, preparedCount: preparing ? done : photos.length, keepingAll: keeping !== null, keepProgress: keeping, undoingAll: isMine, undoProgress: isMine ? { done: undoing.done, total: undoing.total } : null, undoAllCount: kept.size,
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
    for (const { kept: file, name } of end.rows) {
      if (isClosed) return;
      const one = file ? await store.picture(file).catch(() => null) : null;
      if (one) { const url = await smallUrl(one.picture).catch(() => null); if (url) urls.set(name, url); }
    }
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
    // Taken back, here or by the project's Undo: it is a draft again.
    subscribeAskSetKeepSettled((project, refId, tile) => { if (project !== projectId) return; for (const [name, at] of kept) if (refOf.get(name)?.id === refId && (tile === undefined || tile === at)) kept.delete(name); publish(); }),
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
}
/** Opens the card; it sends nothing. */
export function openSetRun(projectId: string, refs: readonly LibraryDocumentRef[], words: string): SetRunJob {
  const { job: before } = useSetRunDesk.getState(), unsaved = unsavedIn(projectId), all = refs.filter(({ id, source }) => source.kind !== 'placeholder' && !unsaved.has(id));
  if (before) closeSetRun(before);
  const job = createSetRun({ projectId, leftOut: refs.filter(({ id }) => unsaved.has(id)).length, words, photos: all.map((ref, at) => ({ name: `${(at + 1).toString().padStart(3, '0')}.jpg`, ref })) }, tools);
  closeGrid = onGrid(job);
  useSetRunDesk.setState({ job });
  return job;
}
