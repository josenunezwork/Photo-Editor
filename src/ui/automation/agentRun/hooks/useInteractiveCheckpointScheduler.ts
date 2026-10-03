import { useCallback, useLayoutEffect, useRef } from 'react';

export interface InteractiveCheckpointRequest {
  readonly bindings: Readonly<{
    goal: string;
    source: string;
    catalog: string;
    engine: string;
  }>;
  readonly epoch: number;
  readonly stopped: boolean;
  readonly previewGeneration: number;
  readonly providerGeneration: number;
  readonly turns: number;
  readonly mutations: number;
  readonly visuals: number;
  readonly journalLength: number;
}

export function interactiveCheckpointRequestsMatch(
  saved: InteractiveCheckpointRequest,
  current: InteractiveCheckpointRequest | null,
): boolean {
  return current !== null &&
    saved.bindings === current.bindings && saved.epoch === current.epoch &&
    saved.stopped === current.stopped && saved.turns === current.turns &&
    saved.previewGeneration === current.previewGeneration &&
    saved.providerGeneration === current.providerGeneration &&
    saved.mutations === current.mutations && saved.visuals === current.visuals &&
    saved.journalLength === current.journalLength;
}

interface InteractiveCheckpointSchedulerCallbacks {
  readonly readRequest: () => InteractiveCheckpointRequest | null;
  readonly isCurrent: (request: InteractiveCheckpointRequest) => boolean;
  readonly write: (
    request: InteractiveCheckpointRequest,
    isCurrent: () => boolean,
    coversCurrent: () => boolean,
  ) => Promise<boolean>;
}

interface InteractiveCheckpointWriter {
  owner: InteractiveCheckpointRequest;
  readonly promise: Promise<InteractiveCheckpointRequest | null>;
  retired: boolean;
}

function checkpointOwnersMatch(
  left: InteractiveCheckpointRequest,
  right: InteractiveCheckpointRequest,
): boolean {
  return left.bindings === right.bindings && left.epoch === right.epoch &&
    left.stopped === right.stopped;
}

/**
 * Coalesces safe-boundary checkpoint requests without retaining their journals.
 * A retired writer keeps its physical slot until settlement, while a distinct
 * owner may wait in the pending scalar marker. Still-owned pending work survives
 * transient inadmissibility; settlement and committed source restoration wake
 * it through fresh admission. Failed requests terminate without being retried;
 * only a separately admitted, distinct pending marker may survive that failure.
 * The native writer in AgentRunWorkspace owns admission and prefix accounting.
 */
export function useInteractiveCheckpointScheduler(
  callbacks: InteractiveCheckpointSchedulerCallbacks,
) {
  const callbacksRef = useRef(callbacks);
  const pendingRef = useRef<InteractiveCheckpointRequest | null>(null);
  const writerRef = useRef<InteractiveCheckpointWriter | null>(null);
  const lifetimeRef = useRef(0);
  const mountedRef = useRef(false);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      lifetimeRef.current += 1;
      pendingRef.current = null;
      if (writerRef.current) writerRef.current.retired = true;
    };
  }, []);

  const coversCurrent = useCallback((saved: InteractiveCheckpointRequest) =>
    mountedRef.current && callbacksRef.current.isCurrent(saved) &&
    interactiveCheckpointRequestsMatch(saved, callbacksRef.current.readRequest()),
  []);

  const request = useCallback(function schedule(): Promise<InteractiveCheckpointRequest | null> {
    const next = mountedRef.current ? callbacksRef.current.readRequest() : null;
    if (!next || !callbacksRef.current.isCurrent(next)) return Promise.resolve(null);
    const occupied = writerRef.current;
    if (occupied) {
      if (occupied.retired || !callbacksRef.current.isCurrent(occupied.owner)) {
        occupied.retired = true;
        if (checkpointOwnersMatch(occupied.owner, next)) return Promise.resolve(null);
      }
      pendingRef.current = next;
      return occupied.promise;
    }

    pendingRef.current = next;
    const lifetime = lifetimeRef.current;
    const isCurrent = (owner: InteractiveCheckpointRequest) =>
      mountedRef.current && lifetimeRef.current === lifetime &&
      writerRef.current?.retired === false &&
      callbacksRef.current.isCurrent(owner);
    // Defer invocation until the promise occupies the slot, including synchronous
    // reentry from the native writer's status publication.
    const writer = Promise.resolve().then(async () => {
      let terminated: InteractiveCheckpointRequest | null = null;
      try {
        const active = writerRef.current;
        if (!active || !isCurrent(active.owner)) return null;
        let current = callbacksRef.current.readRequest();
        if (!current || !isCurrent(current) ||
          !checkpointOwnersMatch(active.owner, current)) return null;
        while (isCurrent(current)) {
          active.owner = current;
          const dispatched = current;
          pendingRef.current = null;
          terminated = dispatched;
          const saved = await callbacksRef.current.write(
            dispatched,
            () => isCurrent(dispatched),
            () => isCurrent(dispatched) && interactiveCheckpointRequestsMatch(
              dispatched, callbacksRef.current.readRequest(),
            ),
          );
          if (!saved || !isCurrent(current)) return null;
          terminated = null;
          const pending = pendingRef.current;
          if (!pending) return current;
          if (!isCurrent(pending)) return null;
          const latest = callbacksRef.current.readRequest();
          if (!latest || !isCurrent(latest) ||
            !checkpointOwnersMatch(pending, latest)) return current;
          if (interactiveCheckpointRequestsMatch(current, latest)) {
            pendingRef.current = null;
            return current;
          }
          current = latest;
        }
        return null;
      } catch {
        return null;
      } finally {
        const active = writerRef.current;
        writerRef.current = null;
        const pending = pendingRef.current;
        if (pending && (!mountedRef.current || !callbacksRef.current.isCurrent(pending) ||
          (active?.retired && checkpointOwnersMatch(active.owner, pending)) ||
          (terminated && interactiveCheckpointRequestsMatch(terminated, pending)))) {
          pendingRef.current = null;
        }
        const retained = pendingRef.current;
        if (retained) {
          const latest = callbacksRef.current.readRequest();
          if (terminated && interactiveCheckpointRequestsMatch(terminated, latest)) {
            pendingRef.current = null;
          } else if (latest && callbacksRef.current.isCurrent(latest) &&
            checkpointOwnersMatch(retained, latest)) {
            void schedule();
          }
        }
      }
    });
    writerRef.current = { owner: next, promise: writer, retired: false };
    return writer;
  }, []);

  useLayoutEffect(() => {
    callbacksRef.current = callbacks;
    const pending = pendingRef.current;
    if (pending && !callbacks.isCurrent(pending)) pendingRef.current = null;
    const writer = writerRef.current;
    if (writer && !callbacks.isCurrent(writer.owner)) writer.retired = true;
    if (writer?.retired && pendingRef.current &&
      checkpointOwnersMatch(writer.owner, pendingRef.current)) pendingRef.current = null;
    // AgentRunWorkspace already observes document identity. Its restoration
    // commit wakes only retained requests, so a failed write cannot be retried.
    if (!writer && pendingRef.current) void request();
  });

  return { request, coversCurrent };
}
