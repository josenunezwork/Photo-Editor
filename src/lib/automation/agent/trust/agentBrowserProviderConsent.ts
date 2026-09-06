import type { AgentBrowserProviderV1 } from '@/lib/automation/provider/agentBrowserProviderTurn';
import { AUTOMATION_CORE_BUDGETS, digestCanonicalJson, readExactDataRecord } from '@/lib/automation/core/index';
import { MAX_AGENT_TURNS } from '@/lib/automation/agent/run/agentRunLimits';

/**
 * ADR 0046 — consent for a BYO-key browser provider run.
 *
 * Sending a goal and its bounded observations to a third party is an external
 * effect: once a request leaves the browser it cannot be recalled, and it
 * spends the operator's own provider quota. A stored key must therefore not be
 * consent by itself — it only makes a source *selectable*. This module keeps
 * the reviewed description public and the actual consent process-local, in the
 * same shape `agentExportAuthority.ts` uses for the other external effect the
 * agent can cause.
 *
 * The grant buys a bounded number of outbound turns in one run, not an open
 * channel. `maxTurns` is what the arming card promises the operator, and
 * exhausting it requires a fresh gesture rather than silently continuing — the
 * same reason the export grant carries `maxCount`.
 */
export const AGENT_BROWSER_PROVIDER_GRANT_V1 = 'agent-browser-provider-grant-v1' as const;

/**
 * The provider identity is the transport's, imported `type`-only so this module
 * — which the intake UI mounts long before any turn is dispatched — gains no
 * runtime edge to the transport and drags none of it into an eager chunk. A
 * second local union would be a second source of truth, and the two would drift
 * the first time a vendor is added.
 *
 * The runtime list is derived from an exhaustive `Record`, so adding a provider
 * to the transport without adding it here is a compile error rather than a
 * silently narrower validator. Anthropic is deliberately absent from both.
 */
export type { AgentBrowserProviderV1 };
const AGENT_BROWSER_PROVIDER_PRESENCE_V1: Readonly<Record<AgentBrowserProviderV1, true>> =
  Object.freeze({ gemini: true, openai: true });
export const AGENT_BROWSER_PROVIDERS_V1 = Object.freeze(
  Object.keys(AGENT_BROWSER_PROVIDER_PRESENCE_V1),
) as readonly AgentBrowserProviderV1[];

const HASH = /^[a-f0-9]{64}$/;
const DESCRIPTOR_KEYS = ['version', 'grantDigest', 'runId', 'documentId', 'provider', 'maxTurns'] as const;

/** Public, portable correlation data. Parsing it never creates consent. */
export interface AgentBrowserProviderGrantDescriptorV1 {
  readonly version: typeof AGENT_BROWSER_PROVIDER_GRANT_V1;
  readonly grantDigest: string;
  readonly runId: string;
  readonly documentId: string;
  readonly provider: AgentBrowserProviderV1;
  readonly maxTurns: number;
}

export interface AgentBrowserProviderConsumeContextV1 {
  readonly runId: string;
  readonly documentId: string;
  readonly provider: AgentBrowserProviderV1;
}

export type AgentBrowserProviderConsumeResultV1 =
  | Readonly<{ ok: true; remainingTurns: number }>
  | Readonly<{
    ok: false;
    reason: 'needs-human-provider-consent' | 'stale-run' | 'provider-mismatch' | 'grant-exhausted';
  }>;

interface GrantSecret {
  readonly descriptor: AgentBrowserProviderGrantDescriptorV1;
  remaining: number;
  revoked: boolean;
}
interface ReviewSecret { readonly descriptor: AgentBrowserProviderGrantDescriptorV1; }

const reviewTokens = new WeakMap<object, ReviewSecret>();
const grants = new WeakMap<object, GrantSecret>();

function isObject(value: unknown): value is object {
  return value !== null && (typeof value === 'object' || typeof value === 'function');
}
function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}
function safeString(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
    && !/[\u0000-\u001f\u007f]/.test(value) && value === value.normalize('NFC');
}
function isProvider(value: unknown): value is AgentBrowserProviderV1 {
  return typeof value === 'string'
    && AGENT_BROWSER_PROVIDERS_V1.includes(value as AgentBrowserProviderV1);
}

export function parseAgentBrowserProviderGrantDescriptorV1(
  value: unknown,
): AgentBrowserProviderGrantDescriptorV1 | null {
  const raw = readExactDataRecord(value, { required: DESCRIPTOR_KEYS });
  if (
    !raw
    || raw.version !== AGENT_BROWSER_PROVIDER_GRANT_V1
    || !HASH.test(String(raw.grantDigest))
    || !safeString(raw.runId, 128)
    || !safeString(raw.documentId, 256)
    || !isProvider(raw.provider)
    // One arming gesture can never authorize more outbound turns than a run can
    // legally take, so an inflated descriptor cannot outlive the wire ceiling.
    || !integer(raw.maxTurns, 1, MAX_AGENT_TURNS)
  ) return null;
  return Object.freeze({
    version: AGENT_BROWSER_PROVIDER_GRANT_V1,
    grantDigest: raw.grantDigest as string,
    runId: raw.runId as string,
    documentId: raw.documentId as string,
    provider: raw.provider,
    maxTurns: raw.maxTurns,
  });
}

/** Domain-separated public fingerprint. It does not confer a grant. */
export async function digestAgentBrowserProviderGrantDescriptorV1(
  value: AgentBrowserProviderGrantDescriptorV1,
): Promise<string> {
  const { grantDigest: _ignored, ...descriptor } = value;
  return digestCanonicalJson(
    { domain: 'gimpshop-web:agent-browser-provider-grant:v1', descriptor },
    AUTOMATION_CORE_BUDGETS.agentRunProtocol,
  );
}

/** Call only after a human has armed this run for this provider. */
export async function mintAgentBrowserProviderReviewTokenV1(
  input: { descriptor: unknown },
): Promise<object | null> {
  const descriptor = parseAgentBrowserProviderGrantDescriptorV1(input?.descriptor);
  if (!descriptor) return null;
  try {
    if (await digestAgentBrowserProviderGrantDescriptorV1(descriptor) !== descriptor.grantDigest) {
      return null;
    }
  } catch { return null; }
  const token = {};
  reviewTokens.set(token, { descriptor });
  return token;
}

function descriptorEqual(
  left: AgentBrowserProviderGrantDescriptorV1,
  right: AgentBrowserProviderGrantDescriptorV1,
): boolean {
  return left.grantDigest === right.grantDigest && left.runId === right.runId
    && left.documentId === right.documentId && left.provider === right.provider
    && left.maxTurns === right.maxTurns;
}

/** A review token is consumed even by an invalid mint attempt, preventing replay. */
export function mintAgentBrowserProviderGrantV1(
  input: { trustedHumanReviewToken: object; descriptor: unknown },
): object | null {
  if (!isObject(input?.trustedHumanReviewToken)) return null;
  const review = reviewTokens.get(input.trustedHumanReviewToken);
  if (!review) return null;
  reviewTokens.delete(input.trustedHumanReviewToken);
  const descriptor = parseAgentBrowserProviderGrantDescriptorV1(input.descriptor);
  if (!descriptor || !descriptorEqual(review.descriptor, descriptor)) return null;
  const grant = {};
  grants.set(grant, { descriptor, remaining: descriptor.maxTurns, revoked: false });
  return grant;
}

/**
 * Spends one outbound turn. Deliberately decremented BEFORE the request is
 * issued: a network failure must not hand the allowance back, because from the
 * operator's side the bytes may already have left.
 *
 * A run or document that no longer matches the armed one revokes the grant
 * outright rather than merely refusing this call — the operator consented to
 * sending *this* document's observations under *this* run, and a changed
 * binding means that consent no longer describes what would be sent.
 */
export function consumeAgentBrowserProviderGrantV1(
  grant: object | null | undefined,
  context: AgentBrowserProviderConsumeContextV1,
): AgentBrowserProviderConsumeResultV1 {
  if (!isObject(grant)) return { ok: false, reason: 'needs-human-provider-consent' };
  const secret = grants.get(grant);
  if (!secret || secret.revoked) return { ok: false, reason: 'needs-human-provider-consent' };
  if (!isObject(context) || !safeString(context.runId, 128) || !safeString(context.documentId, 256)) {
    secret.revoked = true;
    return { ok: false, reason: 'stale-run' };
  }
  if (context.runId !== secret.descriptor.runId || context.documentId !== secret.descriptor.documentId) {
    secret.revoked = true;
    return { ok: false, reason: 'stale-run' };
  }
  if (context.provider !== secret.descriptor.provider) {
    secret.revoked = true;
    return { ok: false, reason: 'provider-mismatch' };
  }
  if (secret.remaining < 1) return { ok: false, reason: 'grant-exhausted' };
  secret.remaining -= 1;
  return { ok: true, remainingTurns: secret.remaining };
}

/**
 * Voids a grant without spending it. The workspace calls this when the run
 * ends, the document changes, or the operator picks a different source — a
 * grant must never survive the conditions the operator armed it under.
 */
export function revokeAgentBrowserProviderGrantV1(grant: object | null | undefined): void {
  if (!isObject(grant)) return;
  const secret = grants.get(grant);
  if (secret) secret.revoked = true;
}

/** Remaining outbound turns, for display only; an unknown grant reads as zero. */
export function agentBrowserProviderGrantRemainingV1(grant: object | null | undefined): number {
  if (!isObject(grant)) return 0;
  const secret = grants.get(grant);
  return !secret || secret.revoked ? 0 : secret.remaining;
}

/**
 * Read-only validity of an already admitted in-flight request. Exhaustion after
 * its final dispatch is not revocation; this check never spends or grants a turn.
 */
export function agentBrowserProviderGrantIsCurrentV1(
  grant: object | null | undefined,
  context: AgentBrowserProviderConsumeContextV1,
): boolean {
  if (!isObject(grant)) return false;
  const secret = grants.get(grant);
  return !!secret && !secret.revoked
    && secret.descriptor.runId === context.runId
    && secret.descriptor.documentId === context.documentId
    && secret.descriptor.provider === context.provider;
}
