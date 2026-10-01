/**
 * A foreground-only, single-use handoff for a Jobs recovery checkpoint.
 *
 * The Automation panel can mount after Jobs has verified a checkpoint. One
 * request owns the redacted locator until a newer explicit recovery gesture
 * replaces it; the mounted Agent Run host consumes it once.
 */
export interface InteractiveAgentRunRecoveryLocator {
  readonly jobId: string;
  readonly checkpointDigest: string;
  readonly authorityGranted: false;
}

type RecoveryListener = (locator: InteractiveAgentRunRecoveryLocator) => void;
type QueuedRecovery = Readonly<{
  locator: InteractiveAgentRunRecoveryLocator;
  token: InteractiveAgentRunRecoveryRequestToken;
}>;

export type InteractiveAgentRunRecoveryRequestToken = object;

let queued: QueuedRecovery | null = null;
let listener: RecoveryListener | null = null;
let requestToken: InteractiveAgentRunRecoveryRequestToken | null = null;

function freezeLocator(locator: InteractiveAgentRunRecoveryLocator): InteractiveAgentRunRecoveryLocator {
  return Object.freeze({
    jobId: locator.jobId,
    checkpointDigest: locator.checkpointDigest,
    authorityGranted: false as const,
  });
}

/** Starts one explicit recovery gesture and retires any unconsumed predecessor. */
export function beginInteractiveAgentRunRecoveryRequest(): InteractiveAgentRunRecoveryRequestToken {
  const token = {};
  requestToken = token;
  queued = null;
  return token;
}

/** Returns the exact request the bridge is currently delivering or awaiting. */
export function readInteractiveAgentRunRecoveryRequestToken(): InteractiveAgentRunRecoveryRequestToken | null {
  return requestToken;
}

/** A recovery callback must still own the bridge before it publishes state. */
export function isInteractiveAgentRunRecoveryRequestCurrent(
  token: InteractiveAgentRunRecoveryRequestToken | null,
): boolean {
  return token !== null && requestToken === token;
}

/** Replaces an older unconsumed visit; tokenless callers begin an explicit visit. */
export function enqueueInteractiveAgentRunRecovery(
  locator: InteractiveAgentRunRecoveryLocator,
  token: InteractiveAgentRunRecoveryRequestToken | undefined = undefined,
): boolean {
  const owner = token ?? beginInteractiveAgentRunRecoveryRequest();
  if (!isInteractiveAgentRunRecoveryRequestCurrent(owner)) return false;
  const next = freezeLocator(locator);
  const current = listener;
  if (current) {
    current(next);
    return isInteractiveAgentRunRecoveryRequestCurrent(owner);
  }
  queued = { locator: next, token: owner };
  return true;
}

/** Installs the one mounted host and drains a prior Jobs visit once. */
export function subscribeInteractiveAgentRunRecovery(listenerForMount: RecoveryListener): () => void {
  listener = listenerForMount;
  const pending = queued;
  queued = null;
  if (pending && isInteractiveAgentRunRecoveryRequestCurrent(pending.token)) {
    listenerForMount(pending.locator);
  }
  return () => {
    if (listener === listenerForMount) listener = null;
  };
}

/** Test-only cleanup for module-level foreground state. */
export function clearInteractiveAgentRunRecoveryBridgeForTests(): void {
  queued = null;
  listener = null;
  requestToken = null;
}
