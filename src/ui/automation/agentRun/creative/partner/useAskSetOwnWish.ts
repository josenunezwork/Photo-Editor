import { useCallback, type MutableRefObject } from 'react';
import { withPhotoWish } from '@/lib/automation/agent/creativePartner/setPhotoIntent';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { aimAskSet, askSetAim } from '@/ui/projects/askSetAim';
import { AIMED_COPY as COPY, readAimedWords } from './askSetOwnWish';
import { isReadySetDraft } from './askSetProgress';
import type { AskSetReplyHandler } from './askSetReplies';
import { ASK_SET_REVIEW_COPY } from './askSetReviewCopy';
import type { AskSetPrepContext, AskSetPrepInputs, AskSetPrepTarget, AskSetTileView, InternalTileData } from './askSetTypes';

interface AskSetOwnWishNeeds {
  readonly open: boolean;
  readonly projectId: string | null;
  readonly intent: AskSetCompiledIntent | null;
  readonly setIntent: (intent: AskSetCompiledIntent) => void;
  readonly tilesRef: MutableRefObject<readonly AskSetTileView[]>;
  readonly internalMapRef: MutableRefObject<Map<string, InternalTileData>>;
  readonly prepContextRef: MutableRefObject<AskSetPrepContext | null>;
  readonly prepAbortRef: MutableRefObject<AbortController | null>;
  readonly commitTiles: (update: (tiles: readonly AskSetTileView[]) => readonly AskSetTileView[]) => unknown;
  readonly isTileFrozen: (tileId: string) => boolean;
  readonly refuseWhileBusy: () => boolean;
  readonly markPreparing: (value: boolean) => void;
  readonly prepareSetTile: (entry: AskSetPrepTarget, ctx: AskSetPrepContext, inputs: AskSetPrepInputs, signal: AbortSignal, mode: 'retry') => Promise<string>;
  /** The set's own way of changing drafts by words, for these photo numbers only. */
  readonly adjustOnly: (ordinals: readonly number[], words: string, reply: AskSetReplyHandler) => Promise<unknown>;
}

/** Photos drafted side by side; reading and cutting out wait on each other, so two keep both busy. */
const LANES = 2;

/**
 * Gives the photos chosen on the grid a wish of their own inside the live set. Only they are drafted again: every other
 * draft, tick and Undo of the set stays, and one Keep takes them all. Stop leaves an unreached photo with Try Again.
 */
export function useAskSetOwnWish(needs: AskSetOwnWishNeeds) {
  const { open, projectId, intent, setIntent, tilesRef, internalMapRef, prepContextRef, prepAbortRef, commitTiles, isTileFrozen, refuseWhileBusy, markPreparing, prepareSetTile, adjustOnly } = needs;

  const draftAgain = useCallback(async (tiles: readonly AskSetTileView[], wish: AskSetCompiledIntent, reply: AskSetReplyHandler): Promise<boolean> => {
    const old = prepContextRef.current;
    if (!intent || !old) { reply(COPY.gone, false); return false; }
    const ids = new Set(tiles.map(tile => tile.id)), abort = new AbortController();
    const compiled = withPhotoWish(intent, tiles.flatMap(tile => tile.projectRefId ? [tile.projectRefId] : []), wish);
    const ctx: AskSetPrepContext = { ...old, abort, compiled };
    prepContextRef.current = ctx;
    prepAbortRef.current = abort;
    setIntent(compiled);
    markPreparing(true);
    commitTiles(current => current.map(tile => {
      if (!ids.has(tile.id)) return tile;
      const internal = internalMapRef.current.get(tile.id);
      // Stop, or a failure, leaves the photo to Try Again, which reads its own wish.
      if (internal) { internal.revision += 1; internal.prepFailed = true; internal.chosenPoint = undefined; }
      return { ...tile, status: 'preparing', skipped: false, checked: false, prepRetry: false, subjectReview: null, doubtReason: null, matteConfidence: 'none', note: ASK_SET_REVIEW_COPY.notePreparing, keepNote: undefined };
    }));
    try {
      let inputs = old.inputs ?? await old.loadInputs(abort.signal);
      if (inputs && wish.backgroundFill && !inputs.segmentationMod) {
        const segmentationMod = await import('@/ui/projects/marketplace-batch-lazy/subjectCutout');
        await segmentationMod.warmSubjectCutoutRuntime(abort.signal).catch(() => undefined);
        inputs = { ...inputs, segmentationMod };
      }
      if (!inputs || abort.signal.aborted) return false;
      const ready = inputs;
      ctx.inputs = ready;
      const queue = old.targets.filter(target => ids.has(target.id));
      await Promise.all(Array.from({ length: LANES }, async () => {
        for (let entry = queue.shift(); entry && !abort.signal.aborted; entry = queue.shift()) await prepareSetTile(entry, ctx, ready, abort.signal, 'retry');
      }));
      return !abort.signal.aborted;
    } finally {
      if (prepAbortRef.current === abort) markPreparing(false);
    }
  }, [commitTiles, intent, internalMapRef, markPreparing, prepAbortRef, prepContextRef, prepareSetTile, setIntent]);

  /** Hears a sentence said while photos are chosen for it. False: it was not about them, and nothing happened. */
  const hearAimed = useCallback((text: string, record: () => AskSetReplyHandler): boolean => {
    const aim = askSetAim();
    if (!aim || !open || aim.projectId !== projectId) return false;
    const chosen = new Set(aim.refIds);
    const words = readAimedWords(text, chosen.size);
    if (!words) return false;
    if (refuseWhileBusy()) return true;
    const reply = record();
    const tiles = tilesRef.current.filter(tile => tile.projectRefId && chosen.has(tile.projectRefId) && !isTileFrozen(tile.id) && !tile.isReferenceSource);
    if (words.kind === 'cannot') { reply(COPY.cannot, false); return true; }
    aimAskSet(null);
    if (tiles.length === 0) { reply(COPY.gone, false); return true; }
    const ids = new Set(tiles.map(tile => tile.id));
    if (words.kind === 'skip') {
      commitTiles(current => current.map(tile => ids.has(tile.id) ? { ...tile, skipped: true, checked: false, note: ASK_SET_REVIEW_COPY.noteSkippedManual, keepNote: undefined } : tile));
      reply(COPY.skipped(tiles.length), false);
      return true;
    }
    reply(COPY.doing(tiles.length), false);
    const isDraft = (tile: AskSetTileView) => isReadySetDraft(tile);
    const drafted = words.kind === 'adjust' ? tiles.filter(isDraft) : [];
    const again = tiles.filter(tile => !drafted.includes(tile));
    void (async () => {
      const finished = again.length === 0 || await draftAgain(again, words.wish, reply);
      if (finished && drafted.length > 0 && words.kind === 'adjust') await adjustOnly(drafted.map(tile => tile.ordinal), words.words, () => undefined);
      const now = tilesRef.current.filter(tile => ids.has(tile.id));
      if (!finished) { reply(COPY.stopped(now.filter(tile => tile.status === 'ready').length, tiles.length), true); return; }
      const doubtful = now.filter(tile => tile.status === 'error' || tile.subjectReview || tile.matteConfidence === 'low');
      reply(COPY.done(tiles.length, doubtful.length, now.filter(tile => tile.noChange && !doubtful.includes(tile)).length), true);
    })();
    return true;
  }, [adjustOnly, commitTiles, draftAgain, isTileFrozen, open, projectId, refuseWhileBusy, tilesRef]);

  return { hearAimed };
}
