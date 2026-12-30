import { useCallback, useRef } from 'react';
import {
  appendSetFollowUpWords,
  keepsTheRest,
  newestLiveSetFollowUp,
  resolveSetFollowUp,
  undoNewestSetFollowUp,
  undoNewestSetFollowUpFor,
  wordsFor,
} from '@/lib/automation/agent/creativePartner/setFollowUpResolver';
import type {
  AskSetTileDescriptor,
  SetFollowUpAction,
  SetFollowUpConversationState,
  SetFollowUpLog,
  SetFollowUpResolution,
} from '@/lib/automation/agent/creativePartner/setFollowUpResolver';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { creativeAssignmentFollowUpV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { isAskKeepConfirmation } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import { FIRST_THREE_COPY } from './pickFirstThree';
import type { AskSetReplyHandler } from './askSetReplies';
import { canKeepSetTile, canKeepSetTileInBatch } from './askSetProgress';
import { askSetInstructionsBlockWords } from './askSetInstructions';
import { useLibraryStore } from '@/state/libraryStore';
import { ASK_SET_UNDO_ALL_COPY as UNDO_ALL_COPY, type UndoAllLeftAlone } from './askSetKeepAllBatch';
import type { UndoSingleTileResult } from './useAskSetKeepUndo';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import type { AskSetTileView, InternalTileData, AskSetResolvedScope, AskSetUnskipResult } from './askSetTypes';
import { askSetIntentReshapes, sameWords, isEngineOnlySetIntent } from './askSetTilePure';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { compileDirectWords, setWordsReshapePhotos } from '@/lib/automation/agent/creativePartner/setDirectWords';
import type { AskActiveScope } from './askSetProjectScope';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { MutableRefObject } from 'react';

/** A message that is only a photo number: the answer to "which photo is the reference?". */
const REFERENCE_ORDINAL_REPLY = /^(?:(?:photo|tile|number)\s*)?#?(\d{1,4})[.!]?$/iu;
/** Set-level Keep All confirmations (`keep all`, `keep them`, `keep the drafts`), alongside single-draft `keep it`. */
const SET_KEEP_ALL_REPLY = /^keep (?:all|them(?: all)?|these(?: all)?|the (?:set|drafts))$/u;
const isSetKeepConfirmation = (text: string, singlePhotoOpen = false) =>
  SET_KEEP_ALL_REPLY.test(stripConversationalEdgesV1(text)) || (!singlePhotoOpen && isAskKeepConfirmation(text));
/** Whole-set phrasing that explicitly names the set (so it still reaches the set even beside an open photo). */
const EXPLICIT_SET_WHOLE_RE = /\b(?:all(?: of (?:them|these|those|the (?:photos|drafts)))?|them(?: all)?|these(?: (?:photos|drafts|images))?|everything|every ?one|every (?:photo|draft|image)|each(?: (?:one|photo|draft))?|the (?:whole )?(?:set|project|lot))\b/iu;
const SINGLE_PHOTO_TARGET_RE = /^(?:that|this)(?:\s+(?:one|photo|tile|image|draft))?$/iu;

interface AskSetFollowUpsNeeds {
  /** What words mean while the review asks whether to go on after the first three; null otherwise. */
  readonly answerFirstThree: (text: string) => { readonly answer: 'go-on' | 'stop'; readonly act: () => void } | null;
  readonly tilesRef: MutableRefObject<readonly AskSetTileView[]>;
  readonly internalMapRef: MutableRefObject<Map<string, InternalTileData>>;
  readonly engineRunActiveRef: MutableRefObject<boolean>;
  readonly unskipTiles: (tileIds: readonly string[], by: 'include' | 'words', checkedFor: (tile: AskSetTileView) => boolean) => AskSetUnskipResult;
  readonly recordSkipToggle: (tileId: string, skippedBefore: boolean, seq: number) => void;
  readonly isTileFrozen: (tileId: string) => boolean;
  readonly commitTiles: (nextOrUpdater: readonly AskSetTileView[] | ((prev: readonly AskSetTileView[]) => readonly AskSetTileView[])) => readonly AskSetTileView[];
  readonly skipTogglesRef: MutableRefObject<Map<string, { readonly seq: number; readonly skippedBefore: boolean; }[]>>;
  readonly reviewRevisionRef: MutableRefObject<number>;
  readonly preparingRef: MutableRefObject<boolean>;
  readonly pendingReferenceRef: MutableRefObject<AskSetCompiledIntent | null>;
  readonly followUpStateRef: MutableRefObject<SetFollowUpConversationState>;
  readonly followUpLogRef: MutableRefObject<SetFollowUpLog>;
  readonly undoSingleTileInternal: (tileId: string, reviewRevision?: number) => Promise<UndoSingleTileResult>;
  readonly syncTileWords: (tileId: string, activeIntent: AskSetCompiledIntent, expectedReviewRevision: number, patchView: (internal: InternalTileData, effectiveWords: readonly string[], prev: AskSetTileView) => Partial<AskSetTileView>, signal?: AbortSignal | undefined) => Promise<'stale' | 'updated' | 'unchanged' | 'frozen' | 'failed'>;
  readonly setWordsReach: (tile: AskSetTileView) => boolean;
  readonly scope: AskActiveScope;
  readonly runPreparation: (compiled: AskSetCompiledIntent, requestedScopeOverride?: AskSetResolvedScope | undefined, requestReply?: AskSetReplyHandler | undefined, prepOptions?: { readonly preserveKept?: boolean | undefined; readonly only?: { readonly projectId: string; readonly refIds: readonly string[]; } | undefined; } | undefined) => Promise<void>;
  readonly open: boolean;
  readonly keepAllNow: () => Promise<void>;
  readonly isAwaitingRetry: (tile: AskSetTileView) => boolean;
  readonly intent: AskSetCompiledIntent | null;
  readonly engineStarted: boolean;
  readonly engineHeld: (tile: AskSetTileView) => boolean;
  readonly draftNote: (internal: InternalTileData) => string;
  readonly followUpTurnRef: MutableRefObject<AbortController | null>;
  readonly followUpSeqRef: MutableRefObject<number>;
  readonly setBusy: (engineKeep?: boolean) => 'new-set' | 'change' | null;
  readonly refuseWhileBusy: (engineKeep?: boolean) => boolean;
  readonly captureReply: () => AskSetReplyHandler | undefined;
  readonly isSettled: () => boolean;
}

/**
 * A change said over live drafts that `resolveSetFollowUp` has no phrase for ("a lot brighter", "sharper", "crop them all
 * square"), as one more change to every draft. Without it such words start a new set, which drops the changes already on
 * the drafts. Null for words this device serves only in part, or that name photos or a background, for a wish measured from the photo as it came ("clean it
 * up"), which would add its light twice, and for a crop on a set whose background or match is drawn over the whole photo.
 */
function wholeSetChange(text: string, intent: AskSetCompiledIntent): SetFollowUpResolution | null {
  const read = readAskSetRequest(text, { hasOpenDocument: false, availableSetCount: 2 }), words = read?.directAdjustmentWords;
  if (!words || read.engineStepWords || read.scope !== 'auto' || read.subjectFilter !== 'all' || read.referenceLook || !askSetIntentReshapes(read)) return null;
  const serves = setWordsReshapePhotos(words) ? askSetIntentReshapes(intent) : compileDirectWords(words, { width: 1500, height: 1130 }, null) !== null;
  return serves ? { kind: 'whole-set-adjust', words } : null;
}

export function useAskSetFollowUps(needs: AskSetFollowUpsNeeds) {
  const { answerFirstThree, tilesRef, internalMapRef, engineRunActiveRef, unskipTiles, recordSkipToggle, isTileFrozen, commitTiles, skipTogglesRef, reviewRevisionRef, preparingRef, pendingReferenceRef, followUpStateRef, followUpLogRef, undoSingleTileInternal, syncTileWords, setWordsReach, scope, runPreparation, open, keepAllNow, isAwaitingRetry, intent, engineStarted, engineHeld, draftNote, followUpTurnRef, followUpSeqRef, setBusy, refuseWhileBusy, captureReply, isSettled } = needs;
  const isEngineLockedTile = useCallback(
    (tile: AskSetTileView) =>
      tile.status === 'needs-engine' && (engineRunActiveRef.current || Boolean(internalMapRef.current.get(tile.id)?.engineController)),
    [engineRunActiveRef, internalMapRef],
  );
  /**
   * Skips or includes photos. Both only change whether a photo is in the set, never the log. A skip click made
   * while a typed message runs is newer than it: that message reads each photo's skip state as it was when it was
   * sent, and never overwrites the click (see `skippedAsSent`, `toggledSince`).
   */
  const applySkipInclude = useCallback(
    (ordinals: readonly number[], action: SetFollowUpAction & { readonly type: 'skip' | 'include' }, reply: AskSetReplyHandler | undefined, seq: number) => {
      const ordSet = new Set(ordinals);
      const matchedTiles = tilesRef.current.filter(t => ordSet.has(t.ordinal));
      // Same rule as toggleSkipTile: a queued photo cannot leave or rejoin the queue while a run dispatches or its task is open,
      // and the unchanged reference photo is never skipped or undone out of the set.
      const canToggle = (tile: AskSetTileView) => !isTileFrozen(tile.id) && !isEngineLockedTile(tile) && !tile.isReferenceSource;
      const mutable = matchedTiles.filter(canToggle).map(tile => tile.ordinal);
      const held = matchedTiles.filter(tile => !canToggle(tile)).map(tile => tile.ordinal);
      for (const tile of matchedTiles) if (canToggle(tile)) recordSkipToggle(tile.id, tile.skipped, seq);

      if (action.type === 'skip') {
        if (mutable.length > 0) {
          commitTiles(current =>
            current.map(tile => {
              if (!ordSet.has(tile.ordinal) || !canToggle(tile)) return tile;
              const internal = internalMapRef.current.get(tile.id);
              if (!tile.skipped && tile.status === 'needs-engine' && internal) internal.queuedNote = tile.note;
              return {
                ...tile,
                skipped: true,
                checked: false,
                note: action.reasonNote ?? COPY.noteSkippedManual,
                keepNote: undefined,
              };
            }),
          );
        }
        const parts = [
          ...(mutable.length > 0 ? [COPY.replySkippedTiles(mutable)] : []),
          ...(held.length > 0 ? [COPY.replyKeptUnchanged(held)] : []),
          ...(answerFirstThree('go on') ? [FIRST_THREE_COPY.restWaits] : []),
        ];
        reply?.(parts.join(' '), mutable.length > 0);
        return;
      }

      // The one un-skip rule: a skipped queued photo goes back in the engine queue (the bar offers Run again) and
      // the reply says so. A photo already in the set gets its Keep All box ticked where it can be kept.
      const unskipped = unskipTiles(matchedTiles.filter(tile => canToggle(tile) && tile.skipped).map(tile => tile.id), 'include', canKeepSetTile);
      if (mutable.length > 0) {
        commitTiles(current => current.map(tile => ordSet.has(tile.ordinal) && canToggle(tile) && !tile.skipped
          ? { ...tile, checked: canKeepSetTile(tile) } : tile));
      }
      const included = tilesRef.current.filter(tile => mutable.includes(tile.ordinal) && canKeepSetTile(tile)).map(tile => tile.ordinal);
      const pending = mutable.filter(ordinal => !included.includes(ordinal) && !unskipped.requeued.includes(ordinal));
      const heldAll = [...new Set([...held, ...unskipped.held])].sort((a, b) => a - b);
      const parts = [
        ...(included.length > 0 ? [COPY.replyIncludedTiles(included)] : []),
        ...(unskipped.requeued.length > 0 ? [COPY.replyRequeuedTiles(unskipped.requeued)] : []),
        ...(pending.length > 0 ? [COPY.replyNeedsSubject(pending)] : []),
        ...(heldAll.length > 0 ? [COPY.replyKeptUnchanged(heldAll)] : []),
      ];
      reply?.(parts.join(' '), mutable.length > 0);
    },
    [answerFirstThree, commitTiles, isEngineLockedTile, isTileFrozen, recordSkipToggle, unskipTiles, internalMapRef, tilesRef],
  );

  /** The skip state a message saw when it was sent: a toggle sent after it does not change what it reads. */
  const skippedAsSent = useCallback((tile: AskSetTileView, seq: number) =>
    skipTogglesRef.current.get(tile.id)?.find(toggle => toggle.seq > seq)?.skippedBefore ?? tile.skipped, [skipTogglesRef]);
  /** Whether a skip toggle was sent after message `seq`. */
  const toggledSince = useCallback((tileId: string, seq: number) =>
    skipTogglesRef.current.get(tileId)?.some(toggle => toggle.seq > seq) ?? false, [skipTogglesRef]);
  const describeTiles = useCallback((seq: number): AskSetTileDescriptor[] => tilesRef.current.map(tile => ({
    ordinal: tile.ordinal,
    id: tile.id,
    name: tile.name,
    hasFace: tile.hasFace,
    isBlurry: tile.isBlurry,
    matteConfidence: tile.matteConfidence,
    warmthScore: tile.warmthScore,
    brightnessScore: tile.brightnessScore,
    colorRangeFractions: tile.colorRangeFractions,
    skipped: skippedAsSent(tile, seq),
    kept: tile.status === 'kept',
  })), [skippedAsSent, tilesRef]);

  /**
   * Runs one accepted message. `seq` is its place in the order sent, so a skip toggle clicked while it runs is never
   * overwritten or read back by it. `signal` is Stop: a draft it has not landed yet never lands.
   */
  const runFollowUp = useCallback(
    /** `only`: the words are an adjustment for exactly these photo numbers, chosen on the grid. */
    async (text: string, reply: AskSetReplyHandler | undefined, seq: number, signal: AbortSignal, only?: readonly number[]): Promise<void> => {
      if (!open || !intent || tilesRef.current.length === 0) return;
      if (!only && isSetKeepConfirmation(text)) {
        if (preparingRef.current || engineStarted || tilesRef.current.some(tile => tile.engineDraft) || !tilesRef.current.some(canKeepSetTileInBatch)) {
          reply?.(COPY.replyKeepUnavailable, false);
        } else await keepAllNow();
        return;
      }

      const pendingReference = pendingReferenceRef.current;
      if (pendingReference?.referenceLook) {
        const ordinalReply = REFERENCE_ORDINAL_REPLY.exec(text.trim());
        if (!ordinalReply) return;
        const ordinal = Number(ordinalReply[1]);
        if (ordinal < 1 || ordinal > tilesRef.current.length) {
          reply?.(COPY.replyOutOfRange(ordinal, tilesRef.current.length), false);
          return;
        }
        await runPreparation(
          { ...pendingReference, referenceLook: { ...pendingReference.referenceLook, target: { ordinal } } },
          scope === 'photo' ? undefined : scope,
          reply,
        );
        return;
      }

      const descriptors = describeTiles(seq);
      // "undo that" names the newest change still in effect, read from live state, never from a snapshot: of the
      // newest Keep whose photos are still kept and the newest words still in effect on some photo (an "undo that",
      // "undo #N" on every photo, or an Undo of a Keep moves them on), whichever came last in the log's order; else,
      // with no Keep and no words in effect, the set's own request on every unkept photo.
      const keptNow = tilesRef.current.flatMap(tile => {
        const keptSeq = tile.status === 'kept' ? internalMapRef.current.get(tile.id)?.keptSeq : undefined;
        return keptSeq === undefined ? [] : [{ ordinal: tile.ordinal, keptSeq }];
      });
      const newestKeepSeq = keptNow.length > 0 ? Math.max(...keptNow.map(item => item.keptSeq)) : null;
      const newestWords = newestLiveSetFollowUp(followUpLogRef.current, tilesRef.current.length);
      const undoTargets = newestKeepSeq !== null && (!newestWords || newestKeepSeq > newestWords.seq)
        ? keptNow.filter(item => item.keptSeq === newestKeepSeq).map(item => item.ordinal)
        : newestWords?.ordinals;
      const resolved: SetFollowUpResolution | null = only ? { kind: 'resolved', ordinals: only, action: { type: 'adjust', words: text }, focusOrdinals: only, targetedBy: 'ordinal' }
        : resolveSetFollowUp(text, descriptors, { ...followUpStateRef.current, lastChangedOrdinals: undoTargets }) ?? wholeSetChange(text, intent);
      // Accepted when it was sent; if the set moved so far that it no longer reads as a set message, it does nothing.
      if (!resolved) return;

      if (resolved.kind === 'photo-area') {
        reply?.(COPY.replyAreaOnOnePhoto, false);
        return;
      }

      if (resolved.kind === 'clarify-once') {
        followUpStateRef.current = {
          ...followUpStateRef.current,
          pendingClarification: resolved.pending,
        };
        reply?.(
          COPY.replyClarifyOnce(resolved.targetPhrase, resolved.candidateOrdinals, descriptors.length),
          false,
        );
        return;
      }

      if (resolved.kind === 'no-matching-tiles') {
        followUpStateRef.current = { ...followUpStateRef.current, pendingClarification: null };
        const msg = resolved.reason === 'none-blurry'
          ? COPY.replyNoneBlurry(resolved.maxOrdinal)
          : resolved.reason === 'none-uncertain'
            ? COPY.replyNoneUncertain
            : COPY.replyNoPriorFocus(resolved.maxOrdinal);
        reply?.(msg, false);
        return;
      }

      if (resolved.kind === 'out-of-range') {
        followUpStateRef.current = { ...followUpStateRef.current, pendingClarification: null };
        reply?.(COPY.replyOutOfRange(resolved.requestedOrdinal, resolved.maxOrdinal), false);
        return;
      }

      const said = resolved.kind === 'whole-set-adjust' ? resolved.words : resolved.action.type === 'adjust' ? resolved.action.words : null;
      if (said !== null && !isEngineOnlySetIntent(intent)) {
        const projectId = scope === 'tabs' ? null : tilesRef.current.find(tile => tile.projectId)?.projectId;
        const blocked = projectId ? askSetInstructionsBlockWords(useLibraryStore.getState().projects.find(item => item.id === projectId)?.brief, said) : null;
        // A new background or a match is drafted over the whole photo, so a crop said over one is refused, not lost.
        const refusal = blocked ?? (!askSetIntentReshapes(intent) && setWordsReshapePhotos(said) ? COPY.replySetCropAlone : null);
        if (refusal) { reply?.(refusal, false); return; }
      }
      const activeReviewRevision = reviewRevisionRef.current;
      const log = followUpLogRef.current;
      /** A skip toggle sent after this message wins: its draft still changes, its skip state and note do not. */
      const guarded = (
        patchView: (internal: InternalTileData, effectiveWords: readonly string[], prev: AskSetTileView) => Partial<AskSetTileView>,
      ) => (internal: InternalTileData, effectiveWords: readonly string[], prev: AskSetTileView): Partial<AskSetTileView> => {
        const patch = patchView(internal, effectiveWords, prev);
        if (!toggledSince(prev.id, seq)) return patch;
        const { skipped: _skipped, checked: _checked, note: _note, ...rest } = patch;
        return rest;
      };
      /** Photos the worker could not redraft this time (they now show their error with Retry), unskipped ones only. */
      const notUpdated: number[] = [];
      /** Redrafts every photo whose words in effect changed; returns the photos whose draft changed. */
      const syncAll = async (
        patchView: (internal: InternalTileData, effectiveWords: readonly string[], prev: AskSetTileView) => Partial<AskSetTileView>,
        only?: ReadonlySet<string>,
        named?: ReadonlySet<string>,
      ) => {
        const changed: AskSetTileView[] = [];
        for (const tile of tilesRef.current) {
          if (only && !only.has(tile.id)) continue;
          if (reviewRevisionRef.current !== activeReviewRevision || signal.aborted) break;
          const outcome = await syncTileWords(tile.id, intent, activeReviewRevision, guarded(patchView), signal);
          if (outcome === 'updated') changed.push(tilesRef.current.find(item => item.id === tile.id) ?? tile);
          // A photo the message named by its number reports its failure even while skipped, and shows its error
          // with Retry (a skip clicked after the message still wins).
          if (outcome === 'failed' && named?.has(tile.id) && !toggledSince(tile.id, seq)) {
            notUpdated.push(tile.ordinal);
            const live = tilesRef.current.find(item => item.id === tile.id);
            if (live?.skipped && live.status === 'error') unskipTiles([tile.id], 'words', () => false);
          } else if (outcome === 'failed' && !skippedAsSent(tile, seq)) notUpdated.push(tile.ordinal);
        }
        return changed;
      };
      /** The reply, plus one line for photos the worker could not update. */
      const replyWith = (text: string, drafted: boolean) => {
        const failedNow = [...new Set(notUpdated)].sort((a, b) => a - b);
        reply?.([text, ...(failedNow.length > 0 ? [COPY.replyNotUpdated(failedNow)] : [])].filter(Boolean).join(' '), drafted);
      };

      if (resolved.kind === 'whole-set-adjust') {
        followUpStateRef.current = { ...followUpStateRef.current, pendingClarification: null };
        if (isEngineOnlySetIntent(intent)) {
          reply?.(COPY.replyEngineSetAdjustUnavailable, false);
          return;
        }
        // The words go on the log before the first render, so a Retry landing while the siblings render drafts
        // with them. Kept photos never take them. A logged entry stays in effect until Undo marks it: what the
        // renders showed never withdraws it, so a failed photo takes the words when its Retry lands.
        // Which photos the words reach is decided once (setWordsReach): the log excludes every other photo, and only
        // these are redrafted, so "undo that" and the next Retry see exactly the photos the words were given to.
        const { words } = resolved;
        const reached = tilesRef.current.filter(setWordsReach);
        if (reached.length === 0) {
          const keptOrdinals = tilesRef.current.filter(tile => isTileFrozen(tile.id)).map(tile => tile.ordinal);
          reply?.(keptOrdinals.length === tilesRef.current.length ? COPY.replyKeptUnchanged(keptOrdinals) : COPY.replyNoAdjustments, false);
          return;
        }
        const reachedIds = new Set(reached.map(tile => tile.id));
        appendSetFollowUpWords(log, 'all', words, tilesRef.current.filter(tile => !reachedIds.has(tile.id)).map(tile => tile.ordinal));
        // "undo that" next takes these words back from every photo they apply to and that is still in the set.
        followUpStateRef.current = { ...followUpStateRef.current, lastChangedOrdinals: reached.map(tile => tile.ordinal) };
        const failedOrdinals = reached.filter(isAwaitingRetry).map(tile => tile.ordinal);
        const changed = await syncAll((internal, _effective, item) => (
          item.noChange ? { checked: true, note: words } : item.keepNote ? { note: draftNote(internal) } : {}
        ), reachedIds);
        if (reviewRevisionRef.current !== activeReviewRevision || signal.aborted) return;
        const updatedOrdinals = [...new Set([...changed.map(tile => tile.ordinal), ...failedOrdinals])]
          .sort((a, b) => a - b);
        replyWith(updatedOrdinals.length > 0 ? COPY.replyAdjustedTiles(updatedOrdinals, words) : notUpdated.length > 0 ? '' : COPY.replyNoAdjustments,
          updatedOrdinals.length > 0);
        return;
      }

      // `resolved.kind === 'resolved'`
      followUpStateRef.current = {
        ...followUpStateRef.current,
        lastFocusedOrdinals: resolved.focusOrdinals,
        pendingClarification: null,
      };
      const ordSet = new Set(resolved.ordinals);
      const matchedTiles = tilesRef.current.filter(t => ordSet.has(t.ordinal));
      const { action } = resolved;

      if (action.type === 'skip' || action.type === 'include') {
        applySkipInclude(resolved.ordinals, action, reply, seq);
        // While the review asks about the first three, the others only stay in: nothing is kept yet.
        if (action.type === 'skip' && keepsTheRest(text) && !answerFirstThree('go on')) await keepAllNow();
        return;
      }

      if (action.type === 'adjust') {
        if (isEngineOnlySetIntent(intent)) {
          reply?.(COPY.replyEngineSetAdjustUnavailable, false);
          return;
        }
        const { words } = action;
        const heldOrdinals = matchedTiles.filter(tile => isTileFrozen(tile.id)).map(tile => tile.ordinal);
        // A skipped photo that belongs to the image engine (engineHeld) never takes words: they would put it back in the paid queue
        // (unskipTiles). It stays skipped, and the reply says so and how to include it.
        const waitsSkipped = (tile: AskSetTileView) => tile.skipped && engineHeld(tile);
        const engineSkipped = matchedTiles.filter(tile => !isTileFrozen(tile.id) && waitsSkipped(tile)).map(tile => tile.ordinal);
        // The one predicate whole-set words use (setWordsReach), for the photo as the words would leave it: numbered
        // words bring a skipped photo back (unskipTiles), so its own skip does not count, but nothing else is
        // relaxed. A photo the words cannot reach (the reference, a scene, an auto-skipped portrait, an engine photo)
        // is neither logged nor brought back, so "undo that" next reaches the words that did change a photo.
        const openTiles = matchedTiles.filter(tile => {
          const live = tilesRef.current.find(item => item.id === tile.id) ?? tile;
          return !isTileFrozen(tile.id) && !waitsSkipped(live) && setWordsReach(live.skipped ? { ...live, skipped: false } : live);
        });
        // A photo whose preview failed takes the words through the log; its Retry drafts with them.
        const failedOrdinals = openTiles.filter(tile => {
          const live = tilesRef.current.find(item => item.id === tile.id);
          return live !== undefined && isAwaitingRetry(live);
        }).map(tile => tile.ordinal);
        // Words that apply to no open photo are never logged; logged words stay in effect until Undo marks them.
        const entry = openTiles.length > 0 ? appendSetFollowUpWords(log, openTiles.map(tile => tile.ordinal), words) : null;
        // Words given to a photo by its number bring it back into the set (unskipTiles), as a draft or as its error
        // with Retry: a photo that could not take them (a failed preview, a worker failure now) says so rather than
        // hiding behind its skip, and "undo that" next reaches it. A skip clicked after the message still wins.
        if (entry) {
          const unskipped = unskipTiles(openTiles.filter(tile => !toggledSince(tile.id, seq)).map(tile => tile.id), 'words', () => false);
          engineSkipped.push(...unskipped.engineSkipped);
        }
        if (entry) {
          followUpStateRef.current = { ...followUpStateRef.current, lastChangedOrdinals: openTiles.map(tile => tile.ordinal) };
        }
        const changed = entry ? await syncAll((internal, _words, item) => ({
          checked: item.matteConfidence !== 'low' ? true : item.checked,
          note: draftNote(internal),
        }), new Set(openTiles.map(tile => tile.id))) : [];
        if (reviewRevisionRef.current !== activeReviewRevision || signal.aborted) return;
        for (const tile of openTiles) {
          if (isTileFrozen(tile.id) && !heldOrdinals.includes(tile.ordinal)) heldOrdinals.push(tile.ordinal);
        }
        const updatedOrdinals = [...new Set([...changed.map(tile => tile.ordinal), ...failedOrdinals])].sort((a, b) => a - b);
        const parts = [
          ...(updatedOrdinals.length > 0 ? [COPY.replyAdjustedTiles(updatedOrdinals, words)] : []),
          ...(heldOrdinals.length > 0 ? [COPY.replyKeptUnchanged(heldOrdinals.sort((a, b) => a - b))] : []),
          ...(engineSkipped.length > 0 ? [COPY.replySkippedForEngine([...new Set(engineSkipped)].sort((a, b) => a - b))] : []),
        ];
        replyWith(parts.join(' ') || (notUpdated.length > 0 ? '' : COPY.replyNoAdjustments), updatedOrdinals.length > 0);
        return;
      }

      if (action.type === 'undo') {
        let refusedNote: string | null = null;
        const undoneOrdinals: number[] = [];
        const leftAlone: UndoAllLeftAlone[] = [];
        let stoppedByStorage = false;
        const isFailed = isAwaitingRetry;
        // "undo that" when every photo it named is skipped or gone: nothing is undone and the log is left alone.
        if (action.last && matchedTiles.length === 0) {
          reply?.(COPY.replyNothingToUndo, false);
          return;
        }
        // Undo marks the log before anything awaits, so a Retry or render landing during the Undo drafts without
        // the words. "undo that" takes back the newest words wherever they apply; "undo #N" takes the newest words
        // in effect on N off N alone. A Keep is undone on the photo itself and never touches the log.
        const wordsBefore = new Map(tilesRef.current.map(tile => [tile.id, wordsFor(tile.ordinal, log)]));
        const unmarked: AskSetTileView[] = [];
        if (action.last) {
          if (!matchedTiles.some(tile => tile.status === 'kept') && !undoNewestSetFollowUp(log, tilesRef.current.length)) {
            unmarked.push(...matchedTiles.filter(tile => !isEngineLockedTile(tile) && !tile.isReferenceSource));
          }
        } else {
          for (const tile of matchedTiles) {
            const live = tilesRef.current.find(item => item.id === tile.id) ?? tile;
            if (live.status === 'kept' || isTileFrozen(tile.id) || live.busyAction !== null || isEngineLockedTile(live) || live.isReferenceSource) continue;
            if (!undoNewestSetFollowUpFor(log, tile.ordinal, tilesRef.current.length)) unmarked.push(live);
          }
        }
        const wordsChanged = new Set(tilesRef.current
          .filter(tile => !sameWords(wordsBefore.get(tile.id) ?? [], wordsFor(tile.ordinal, log)))
          .map(tile => tile.id));

        for (const tile of matchedTiles) {
          // Stop ends the Undo between photos: at most the write already in flight completes.
          if (reviewRevisionRef.current !== activeReviewRevision || signal.aborted) return;
          const live = tilesRef.current.find(item => item.id === tile.id);
          if (live?.status !== 'kept') continue;
          const outcome = await undoSingleTileInternal(tile.id);
          if (outcome.undone) {
            undoneOrdinals.push(live.ordinal);
          } else if (outcome.reason === 'storage-full') {
            stoppedByStorage = true;
            refusedNote = outcome.note ?? tilesRef.current.find(item => item.id === tile.id)?.note ?? COPY.noteUndoFailed;
            break;
          } else {
            leftAlone.push({ name: live.name, reason: outcome.reason });
            refusedNote = outcome.note ?? tilesRef.current.find(item => item.id === tile.id)?.note ?? COPY.noteUndoRefused;
          }
        }
        // A photo with no words in effect to take back goes back to its state before the request: it is skipped.
        for (const tile of unmarked) {
          // Stop ends the Undo here too: nothing reached after Stop changes.
          if (reviewRevisionRef.current !== activeReviewRevision || signal.aborted) return;
          const live = tilesRef.current.find(item => item.id === tile.id);
          const internal = internalMapRef.current.get(tile.id);
          if (!live || !internal || live.status === 'kept' || isTileFrozen(tile.id) || live.busyAction !== null || isEngineLockedTile(live) || live.isReferenceSource || toggledSince(tile.id, seq)) continue;
          if (!live.skipped && live.status === 'needs-engine') internal.queuedNote = live.note;
          internal.revision += 1;
          undoneOrdinals.push(live.ordinal);
          commitTiles(current => current.map(item =>
            item.id === tile.id && !isTileFrozen(tile.id) ? { ...item, skipped: true, checked: false, note: COPY.noteUndone, keepNote: undefined } : item));
        }
        // A photo the words reach without a draft to render now (a failed preview's Retry, a product choice) has its
        // words taken back through the log alone; it counts as undone, the same photos setWordsReach logged them on.
        const wordsOnlyThroughLog = (tile: AskSetTileView) => isFailed(tile)
          || (setWordsReach(tile) && !internalMapRef.current.get(tile.id)?.drafted);
        for (const tile of tilesRef.current) {
          if (wordsChanged.has(tile.id) && wordsOnlyThroughLog(tile) && (!action.last || !skippedAsSent(tile, seq))) undoneOrdinals.push(tile.ordinal);
        }
        const changed = await syncAll((internal, effective) => {
          const lastWords = effective.at(-1);
          return { note: lastWords ? `${internal.defaultNote} · ${lastWords}` : internal.defaultNote };
        }, wordsChanged, action.last ? undefined : new Set(matchedTiles.map(tile => tile.id)));
        if (reviewRevisionRef.current !== activeReviewRevision || signal.aborted) return;
        undoneOrdinals.push(...changed.filter(tile => !skippedAsSent(tile, seq) || matchedTiles.some(item => item.id === tile.id)).map(tile => tile.ordinal));
        // A refused Undo says so; when several photos were targeted, name the ones left alone instead of hiding what was undone.
        const uniqueUndone = [...new Set(undoneOrdinals)].sort((a, b) => a - b);
        if (stoppedByStorage) {
          const remainingKept = matchedTiles.filter(tile => tilesRef.current.find(item => item.id === tile.id)?.status === 'kept').length;
          replyWith(
            matchedTiles.length > 1
              ? UNDO_ALL_COPY.replyUndoAllStorageFull(uniqueUndone.length, remainingKept, leftAlone)
              : refusedNote ?? COPY.noteUndoFailed,
            uniqueUndone.length > 0,
          );
        } else if (leftAlone.length > 0) {
          if (uniqueUndone.length > 0 || leftAlone.length > 1) {
            replyWith(UNDO_ALL_COPY.replyUndoneSome(uniqueUndone.length, leftAlone), uniqueUndone.length > 0);
          } else {
            replyWith(refusedNote ?? COPY.noteUndoRefused, false);
          }
        } else if (uniqueUndone.length > 0 || notUpdated.length > 0) {
          const line = uniqueUndone.length === 0
            ? ''
            : (action.last && uniqueUndone.length > 1) || uniqueUndone.length === tilesRef.current.length
              ? UNDO_ALL_COPY.replyUndoneAll(uniqueUndone.length)
              : COPY.replyUndoneTiles(uniqueUndone);
          replyWith(line, uniqueUndone.length > 0);
        } else if (isEngineOnlySetIntent(intent)) {
          reply?.(COPY.replyNothingToUndo, false);
        }
        return;
      }

    },
    [answerFirstThree, applySkipInclude, commitTiles, describeTiles, draftNote, engineHeld, engineStarted, intent, isAwaitingRetry, isEngineLockedTile, isTileFrozen, keepAllNow, open, runPreparation, scope, setWordsReach, skippedAsSent,
      syncTileWords, toggledSince, undoSingleTileInternal, unskipTiles, followUpLogRef, followUpStateRef, internalMapRef, pendingReferenceRef, preparingRef, reviewRevisionRef, tilesRef],
  );
  /**
   * Sorts a message the moment it is sent, against the set as the person sees it: not a set message (the host
   * handles it), silently swallowed (a non-number while a reference photo is awaited), or a set message to run.
   */
  const classifyFollowUp = useCallback(
    (text: string, singlePhotoOpen = false): 'unhandled' | 'silent' | 'run' => {
      if (!open || !intent || tilesRef.current.length === 0) return 'unhandled';
      if (answerFirstThree(text)) return 'run';
      const settled = isSettled();
      if (isSetKeepConfirmation(text, singlePhotoOpen)) return settled ? 'unhandled' : 'run';
      if (pendingReferenceRef.current?.referenceLook) return REFERENCE_ORDINAL_REPLY.test(text.trim()) ? 'run' : 'silent';
      const resolved = resolveSetFollowUp(text, describeTiles(Number.POSITIVE_INFINITY), followUpStateRef.current) ?? wholeSetChange(text, intent);
      if (!resolved) return 'unhandled';
      // Once every draft is kept, only an explicit Undo belongs to that set; any new wish starts fresh.
      if (settled) {
        if (resolved.kind !== 'resolved' || resolved.action.type !== 'undo') return 'unhandled';
        if (singlePhotoOpen && (resolved.action.last || resolved.targetedBy === 'focus')) return 'unhandled';
        return 'run';
      }
      // With one photo open in the editor, "it", "this", "the photo" and a wish without a "what" mean that photo.
      if (singlePhotoOpen) {
        if (resolved.kind === 'photo-area') return 'unhandled';
        if (resolved.kind === 'no-matching-tiles' && resolved.reason === 'no-prior-focus') return 'unhandled';
        if (resolved.kind === 'whole-set-adjust' && !EXPLICIT_SET_WHOLE_RE.test(text)) return 'unhandled';
        if (resolved.kind === 'clarify-once' && SINGLE_PHOTO_TARGET_RE.test(resolved.targetPhrase)) return 'unhandled';
        if (resolved.kind === 'resolved' && (resolved.targetedBy === 'focus' || (resolved.action.type === 'undo' && resolved.action.last))) return 'unhandled';
      }
      // On an engine-only set, or one with no ready drafts left (stopped or failed), a standalone whole-set
      // request ("make these brighter") starts a new on-device set, while relative steering ("a bit less") and per-tile
      // changes stay inside the set with a plain refusal.
      const hasReadyDrafts = tilesRef.current.some(tile => tile.status === 'ready');
      if ((isEngineOnlySetIntent(intent) || !hasReadyDrafts) && resolved.kind === 'whole-set-adjust' && creativeAssignmentFollowUpV1(resolved.words) === null) return 'unhandled';
      return 'run';
    },
    [answerFirstThree, describeTiles, intent, isSettled, open, followUpStateRef, pendingReferenceRef, tilesRef],
  );
  const runFollowUpRef = useRef(runFollowUp);
  runFollowUpRef.current = runFollowUp;
  const classifyFollowUpRef = useRef(classifyFollowUp);
  classifyFollowUpRef.current = classifyFollowUp;
  /**
   * One change at a time. A set message sent while a change is in progress (setBusy: a new set or the set itself
   * preparing included) is refused at once with one line and never recorded: `onAccepted` is not called, so the
   * composer keeps the text and the person sends it again once the change finishes. Otherwise `onAccepted` records
   * the message and clears the composer, and it runs at once. A handled message resolves true, so the host never
   * starts a new set from it.
   */
  const handleFollowUp = useCallback(
    (text: string, onAccepted?: () => AskSetReplyHandler | void, singlePhotoOpen = false): Promise<boolean> => {
      const sorted = classifyFollowUpRef.current(text, singlePhotoOpen);
      if (sorted === 'unhandled') return Promise.resolve(false);
      // A new set or scope is being prepared: the tiles on screen are the old set's, and so are the ordinals the
      // person read. The message is refused, never applied to the old tiles nor held for the new set.
      if (setBusy() === 'new-set') return Promise.resolve(refuseWhileBusy());
      if (sorted === 'silent') return Promise.resolve(true);
      if (refuseWhileBusy()) return Promise.resolve(true);
      const reply = onAccepted?.() ?? captureReply();
      // Going on starts the whole set and stopping ends it: neither is a change that runs inside this one.
      const answered = answerFirstThree(text);
      if (answered) { reply?.(FIRST_THREE_COPY.answered[answered.answer], false); answered.act(); return Promise.resolve(true); }
      const seq = ++followUpSeqRef.current;
      const turn = new AbortController();
      followUpTurnRef.current = turn;
      const finish = () => {
        if (followUpTurnRef.current === turn) followUpTurnRef.current = null;
      };
      return runFollowUpRef.current(text, reply, seq, turn.signal).then(() => {
        finish();
        return true;
      }, (error: unknown) => {
        finish();
        throw error;
      });
    },
    [answerFirstThree, captureReply, refuseWhileBusy, setBusy, followUpSeqRef, followUpTurnRef],
  );
  /** Words for exactly these photo numbers, as one change like any other: "undo that" takes them back. */
  const adjustOnly = useCallback((ordinals: readonly number[], words: string, reply: AskSetReplyHandler): Promise<void> => {
    const turn = new AbortController();
    followUpTurnRef.current = turn;
    return runFollowUpRef.current(words, reply, ++followUpSeqRef.current, turn.signal, ordinals).finally(() => { if (followUpTurnRef.current === turn) followUpTurnRef.current = null; });
  }, [followUpSeqRef, followUpTurnRef]);
  /** Whether words change this set's drafts; false for words the host would start a new set from. */
  const takesWords = useCallback((text: string, singlePhotoOpen = false) => classifyFollowUpRef.current(text, singlePhotoOpen) !== 'unhandled', []);
  return { handleFollowUp, takesWords, adjustOnly };
}
