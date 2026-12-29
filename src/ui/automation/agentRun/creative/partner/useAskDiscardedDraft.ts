import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

/** Any bitmap or canvas frame resource that frees memory through `close()`. */
export interface AskDiscardedBitmap {
  close(): void;
}

/**
 * Memory-only snapshot of one discarded Ask draft (device or engine).
 * Never persisted and never entered into History; versions and selection stay opaque
 * to the slot so either surface can restore the same unkept draft without re-spending.
 */
export interface AskDiscardedDraft<
  TFrame = unknown,
  TVersions = unknown,
  TSelection = unknown,
  TPayload = unknown,
> {
  readonly draftId: string;
  readonly frame: TFrame;
  readonly bitmaps?: readonly AskDiscardedBitmap[];
  readonly versions?: TVersions;
  readonly selection?: TSelection;
  /** Surface-specific data needed to re-stage a device graph or unhide an engine candidate. */
  readonly payload?: TPayload;
  /** Runs only when the slot is released or replaced, never when `bringBack()` transfers ownership back. */
  readonly onRelease?: () => void;
}

export interface UseAskDiscardedDraftOptions {
  /** Releases the slot when Ask ends (`false`). Defaults to `true`. */
  readonly active?: boolean;
  /** Releases the slot whenever the open photo's revision changes. */
  readonly sourceKey?: unknown;
  /**
   * Releases the slot whenever another photo opens. Kept apart from `sourceKey`: two photos with no edits share an empty
   * revision key, and without this a draft discarded on one would be brought back onto the other.
   */
  readonly documentKey?: unknown;
  /** Releases the slot whenever a new request is sent. */
  readonly requestKey?: unknown;
}

export interface UseAskDiscardedDraftResult<
  TDraft extends AskDiscardedDraft = AskDiscardedDraft,
> {
  /** Currently held discarded draft, or `null` when the slot is empty. */
  readonly discarded: TDraft | null;
  /** The held draft as it is now, for a reader that cannot wait for the next render. */
  readonly held: () => TDraft | null;
  /** Stores one discarded draft, closing and releasing any previously held slot. */
  readonly discard: (draft: TDraft) => void;
  /** Returns and clears the held draft without closing its bitmaps, or `null` when empty. */
  readonly bringBack: () => TDraft | null;
  /** Clears the slot, closes any held bitmaps, and runs its optional `onRelease` cleanup. */
  readonly release: () => void;
}

function isCloseable(value: unknown): value is AskDiscardedBitmap {
  return typeof value === 'object'
    && value !== null
    && 'close' in value
    && typeof (value as AskDiscardedBitmap).close === 'function';
}

function releaseDiscardedDraft(draft: AskDiscardedDraft): void {
  const closed = new Set<AskDiscardedBitmap>();
  const closeOnce = (candidate: unknown) => {
    if (!isCloseable(candidate) || closed.has(candidate)) return;
    closed.add(candidate);
    candidate.close();
  };
  if (draft.bitmaps) {
    for (const bitmap of draft.bitmaps) closeOnce(bitmap);
  }
  closeOnce(draft.frame);
  if (typeof draft.frame === 'object' && draft.frame !== null && 'image' in draft.frame) {
    closeOnce((draft.frame as Readonly<{ image?: unknown }>).image);
  }
  draft.onRelease?.();
}

/**
 * Holds at most one discarded Ask draft in memory so a slip on Discard can be brought back
 * without touching History or spending again. Replacing the slot, sending a new request,
 * changing the source photo, ending Ask, or unmounting closes the held bitmaps.
 */
export function useAskDiscardedDraft<
  TDraft extends AskDiscardedDraft = AskDiscardedDraft,
>(options?: UseAskDiscardedDraftOptions): UseAskDiscardedDraftResult<TDraft> {
  const active = options?.active ?? true;
  const sourceKey = options?.sourceKey;
  const requestKey = options?.requestKey;
  const documentKey = options?.documentKey;

  const [discarded, setDiscarded] = useState<TDraft | null>(null);
  const heldRef = useRef<TDraft | null>(null);
  const mountedRef = useRef(true);
  const activeRef = useRef(active);
  activeRef.current = active;
  const prevKeysRef = useRef<Readonly<{ sourceKey: unknown; requestKey: unknown; documentKey: unknown }>>({
    sourceKey,
    requestKey,
    documentKey,
  });

  const held = useCallback(() => heldRef.current, []);

  const release = useCallback(() => {
    const held = heldRef.current;
    if (!held) return;
    heldRef.current = null;
    if (mountedRef.current) setDiscarded(null);
    releaseDiscardedDraft(held);
  }, []);

  const discard = useCallback((draft: TDraft) => {
    if (!activeRef.current) {
      release();
      releaseDiscardedDraft(draft);
      return;
    }
    const previous = heldRef.current;
    if (previous === draft) return;
    heldRef.current = draft;
    if (mountedRef.current) setDiscarded(draft);
    if (previous) releaseDiscardedDraft(previous);
  }, [release]);

  const bringBack = useCallback((): TDraft | null => {
    if (!activeRef.current) return null;
    const held = heldRef.current;
    if (!held) return null;
    heldRef.current = null;
    if (mountedRef.current) setDiscarded(null);
    return held;
  }, []);

  useLayoutEffect(() => {
    const previous = prevKeysRef.current;
    const sourceChanged = !Object.is(previous.sourceKey, sourceKey);
    const requestChanged = !Object.is(previous.requestKey, requestKey);
    const documentChanged = !Object.is(previous.documentKey, documentKey);
    prevKeysRef.current = { sourceKey, requestKey, documentKey };
    if (!active || sourceChanged || requestChanged || documentChanged) {
      release();
    }
  }, [active, sourceKey, requestKey, documentKey, release]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const held = heldRef.current;
      if (!held) return;
      heldRef.current = null;
      releaseDiscardedDraft(held);
    };
  }, []);

  return useMemo(
    () => ({ discarded, held, discard, bringBack, release }),
    [discarded, held, discard, bringBack, release],
  );
}
