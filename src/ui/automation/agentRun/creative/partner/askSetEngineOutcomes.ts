import type { MutableRefObject } from 'react';
import type { GeneralImageSpendCallEntry, GeneralImageSpendLedgerSnapshot, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import type { AskSetTileView, InternalTileData } from './askSetTypes';

/**
 * A photo whose last engine call may be charged and got no answer is sent again only by the person's own Try Again. The
 * photo itself remembers the tasks it was sent as and on which allowance (`engineSent`), because the set may be on
 * another allowance by the time it is next sent, whose record says nothing of that call.
 */
interface AskSetEnginePhotos {
  readonly internalMapRef: MutableRefObject<Map<string, InternalTileData>>;
  readonly commitTiles: (updater: (prev: readonly AskSetTileView[]) => readonly AskSetTileView[]) => readonly AskSetTileView[];
}

/** A cleared charge stays unknown: the person set it aside, and nobody learned what became of the call. */
const unknown = (call: GeneralImageSpendCallEntry, sending: boolean): boolean =>
  call.status === 'unconfirmed' || call.status === 'cleared' || sending && call.status === 'held';

/**
 * Takes the photos whose call this record calls unknown out of the waiting ones, and has each of them say so. `sending`:
 * the photos are about to go out, so a call the worker still holds counts too; at any other time it is about to close.
 */
export function setAsideUnknownOutcomes(spend: GeneralImageSpendLedgerSnapshot, { internalMapRef, commitTiles }: AskSetEnginePhotos, sending = false): void {
  const aside = new Set<string>();
  for (const [tileId, { engineSent, engineOutcomeUnknown }] of internalMapRef.current) {
    if (engineSent?.assignmentId === spend.assignmentId && !engineOutcomeUnknown
      && spend.calls.some(call => engineSent.taskIds.has(call.taskId) && unknown(call, sending))) aside.add(tileId);
  }
  if (!aside.size) return;
  commitTiles(tiles => tiles.map(tile => {
    const internal = aside.has(tile.id) ? internalMapRef.current.get(tile.id) : undefined;
    // A photo that shows a draft or a question keeps it: it is not waiting to be sent.
    const waiting = tile.status === 'needs-engine' && !internal?.engineController;
    if (!internal || !waiting && !(tile.status === 'error' && internal.engineFailed)) return tile;
    internal.engineOutcomeUnknown = true;
    internal.engineFailed = true;
    internal.errorNote = COPY.noteEngineOutcomeUnknown;
    return { ...tile, status: 'error', checked: false, engineRetry: true, note: tile.skipped ? tile.note : COPY.noteEngineOutcomeUnknown };
  }));
}

/** The allowances these photos were last sent on: their records say what became of those calls. */
export function askSetSentAllowances(tiles: readonly AskSetTileView[], internals: ReadonlyMap<string, InternalTileData>): ReadonlySet<string> {
  return new Set(tiles.flatMap(tile => internals.get(tile.id)?.engineSent?.assignmentId ?? []));
}

/** Reads these allowances' records, a null for one the worker has never seen; null in all when any cannot be read. */
export async function readAskSetAllowances(worker: Pick<GeneralImageWorkerPort, 'spendLedger'>, ids: ReadonlySet<string>, signal: AbortSignal):
Promise<ReadonlyMap<string, GeneralImageSpendLedgerSnapshot | null> | null> {
  const records = new Map<string, GeneralImageSpendLedgerSnapshot | null>();
  for (const id of ids) {
    const read = await worker.spendLedger?.(id, signal);
    if (!read || read.ledgerState && read.ledgerState !== 'ready') return null;
    records.set(id, read.assignment);
  }
  return records;
}
