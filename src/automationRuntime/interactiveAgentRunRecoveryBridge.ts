/**
 * A foreground-only, single-use handoff for a Jobs recovery checkpoint.
 *
 * The Automation panel can be lazily mounted after Jobs has already verified
 * a checkpoint. Keep just one redacted locator in memory; it carries neither
 * a proposal nor execution authority and is consumed exactly once by the
 * mounted Agent Run host.
 */
export interface InteractiveAgentRunRecoveryLocator {
  readonly jobId: string;
  readonly checkpointDigest: string;
  readonly authorityGranted: false;
}

type RecoveryListener = (locator: InteractiveAgentRunRecoveryLocator) => void;

let queued: InteractiveAgentRunRecoveryLocator | null = null;
let listener: RecoveryListener | null = null;

function freezeLocator(locator: InteractiveAgentRunRecoveryLocator): InteractiveAgentRunRecoveryLocator {
  return Object.freeze({
    jobId: locator.jobId,
    checkpointDigest: locator.checkpointDigest,
    authorityGranted: false as const,
  });
}

/** Replaces any older, unconsumed visit; Jobs has one current recovery target. */
export function enqueueInteractiveAgentRunRecovery(locator: InteractiveAgentRunRecoveryLocator): void {
  const next = freezeLocator(locator);
  const current = listener;
  if (current) {
    current(next);
    return;
  }
  queued = next;
}

/** Installs the one mounted host and drains a prior Jobs visit once. */
export function subscribeInteractiveAgentRunRecovery(listenerForMount: RecoveryListener): () => void {
  listener = listenerForMount;
  const pending = queued;
  queued = null;
  if (pending) listenerForMount(pending);
  return () => {
    if (listener === listenerForMount) listener = null;
  };
}

/** Test-only cleanup for module-level foreground state. */
export function clearInteractiveAgentRunRecoveryBridgeForTests(): void {
  queued = null;
  listener = null;
}
