import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type {
  AgentRunHistoryAppendResult,
  AgentRunHistoryStore,
} from '@/lib/automation/agent/run/agentRunHistoryStore';

type RetentionStore = Pick<AgentRunHistoryStore, 'append'>;

interface RetentionPresentationOwner {
  readonly runKey: string;
  readonly store: RetentionStore;
  readonly presentation: object;
}

interface RetentionAttempt extends RetentionPresentationOwner {
  readonly attempt: object;
}

interface RetentionPublication extends RetentionPresentationOwner {
  readonly startingEpoch: number;
}

/**
 * Observes already-admitted History writes without owning their receipts.
 * A separate presentation identity survives Autopilot settlement cleanup;
 * retiring it suppresses feedback while the admitted append still finishes.
 * AgentRunWorkspace supplies the native replacement and admission boundaries.
 */
export function useAgentRunHistoryRetention(store: RetentionStore) {
  const storeRef = useRef(store);
  storeRef.current = store;
  const lifetimeRef = useRef({
    mounted: false,
    runKey: null as string | null,
    store,
    presentation: {},
    attempt: null as object | null,
    publication: null as {
      readonly owner: RetentionPublication;
      replacementEpoch: number | null;
    } | null,
  });
  const [failure, setFailure] = useState<RetentionAttempt | null>(null);

  const retire = useCallback(() => {
    const lifetime = lifetimeRef.current;
    lifetime.runKey = null;
    lifetime.presentation = {};
    lifetime.attempt = null;
    lifetime.publication = null;
    if (lifetime.mounted) setFailure(null);
  }, []);

  useLayoutEffect(() => {
    const lifetime = lifetimeRef.current;
    lifetime.mounted = true;
    lifetime.store = store;
    retire();
    return () => {
      lifetime.mounted = false;
      lifetime.runKey = null;
      lifetime.presentation = {};
      lifetime.attempt = null;
      lifetime.publication = null;
    };
  }, [retire, store]);

  const beginRun = useCallback((runKey: string) => {
    retire();
    const lifetime = lifetimeRef.current;
    lifetime.runKey = runKey;
    lifetime.store = storeRef.current;
  }, [retire]);

  const captureAttempt = useCallback((runKey: string, recipient: RetentionStore): RetentionAttempt | null => {
    const lifetime = lifetimeRef.current;
    if (!lifetime.mounted || lifetime.runKey !== runKey ||
      lifetime.store !== recipient || storeRef.current !== recipient) return null;
    const attempt = {};
    lifetime.attempt = attempt;
    return { runKey, store: recipient, presentation: lifetime.presentation, attempt };
  }, []);

  const ownsPresentation = useCallback((owner: RetentionPresentationOwner | null): owner is RetentionPresentationOwner => {
    const lifetime = lifetimeRef.current;
    return owner !== null && lifetime.mounted &&
      lifetime.runKey === owner.runKey && lifetime.store === owner.store &&
      storeRef.current === owner.store && lifetime.presentation === owner.presentation;
  }, []);

  const isCurrent = useCallback((owner: RetentionAttempt | null): owner is RetentionAttempt =>
    ownsPresentation(owner) && lifetimeRef.current.attempt === owner.attempt,
  [ownsPresentation]);

  const beginOutputPublication = useCallback((runKey: string, startingEpoch: number): RetentionPublication | null => {
    const lifetime = lifetimeRef.current;
    const owner = { runKey, store: lifetime.store, presentation: lifetime.presentation, startingEpoch };
    if (!ownsPresentation(owner)) return null;
    lifetime.publication = { owner, replacementEpoch: null };
    return owner;
  }, [ownsPresentation]);

  const observeReplacement = useCallback((previousEpoch: number, nextEpoch: number) => {
    const publication = lifetimeRef.current.publication;
    // The pending tab changes metadata only. Exactly one native replacement
    // may await the publisher's existing receipt proof; another retires it.
    if (publication && ownsPresentation(publication.owner) &&
      publication.replacementEpoch === null && previousEpoch === publication.owner.startingEpoch &&
      nextEpoch === previousEpoch + 1) {
      publication.replacementEpoch = nextEpoch;
      return;
    }
    retire();
  }, [ownsPresentation, retire]);

  const finishOutputPublication = useCallback((
    owner: RetentionPublication | null,
    disposition: 'prepared' | 'unpublished' | 'uncertain',
    proven: boolean,
    currentEpoch: number,
  ) => {
    const lifetime = lifetimeRef.current;
    const publication = lifetime.publication;
    if (!owner || !ownsPresentation(owner) || publication?.owner !== owner) return;
    const publishedExactly = disposition === 'prepared' && proven &&
      publication.replacementEpoch !== null && currentEpoch === publication.replacementEpoch &&
      currentEpoch === owner.startingEpoch + 1;
    const remainedUnpublished = disposition === 'unpublished' && !proven &&
      publication.replacementEpoch === null && currentEpoch === owner.startingEpoch;
    if (!publishedExactly && !remainedUnpublished) {
      retire();
      return;
    }
    lifetime.publication = null;
  }, [ownsPresentation, retire]);

  const reportFailure = useCallback((owner: RetentionAttempt | null) => {
    if (!isCurrent(owner)) return;
    setFailure(previous => isCurrent(owner) ? owner : previous);
  }, [isCurrent]);

  const observeAppend = useCallback(async (
    owner: RetentionAttempt | null,
    append: () => Promise<AgentRunHistoryAppendResult>,
  ): Promise<void> => {
    try {
      const result = await append();
      if (result.status !== 'stored' && result.status !== 'duplicate') reportFailure(owner);
    } catch {
      reportFailure(owner);
    }
  }, [reportFailure]);

  return {
    beginRun,
    beginOutputPublication,
    captureAttempt,
    finishOutputPublication,
    observeAppend,
    observeReplacement,
    retire,
    retentionFailed: isCurrent(failure),
  };
}
