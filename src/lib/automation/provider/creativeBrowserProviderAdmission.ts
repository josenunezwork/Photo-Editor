import type {
  CreativeCritiqueRequestV1,
  CreativePlanningRequestV1,
  CreativeSourceStampV1,
} from '@/lib/automation/agent/creative/creativeSessionTypes';
import {
  parseCreativeCritiqueRequestV1,
  parseCreativePlanningRequestV1,
} from '@/lib/automation/agent/creative/creativeCandidateProposal';
import {
  AUTOMATION_CORE_BUDGETS,
  canonicalStableJson,
  digestCanonicalJson,
  readDenseDataArray,
  readExactDataRecord,
  sha256Bytes,
} from '@/lib/automation/core/index';
import { probeAiExampleEncodedDimensions } from '@/lib/image/encodedDimensions';
import { agentBrowserProviderGrantRemainingV1 } from '@/lib/automation/agent/trust/agentBrowserProviderConsent';
import {
  AGENT_BROWSER_PROVIDER_MODELS_V1,
  agentBrowserProviderTurnAvailable,
  type AgentBrowserProviderV1,
} from './agentBrowserProviderTurn';

/** Capture payload is ephemeral. The manifest in CC1 contains no encoded image. */
export interface CreativeBrowserProviderCaptureV1 {
  readonly partId: string;
  readonly candidateId: string | null;
  readonly source: CreativeSourceStampV1;
  readonly dataUrl: string;
}
export type CreativeBrowserProviderRequestV1 = CreativePlanningRequestV1 | CreativeCritiqueRequestV1;
export const CREATIVE_BROWSER_PREVIEW_MAX_BYTES_V1 = 1_048_576;
export const CREATIVE_BROWSER_PREVIEW_MAX_EDGE_V1 = 1024;

export interface CreativeBrowserProviderReviewV1 {
  readonly token: object;
  readonly provider: AgentBrowserProviderV1;
  readonly model: string;
  readonly request: CreativeBrowserProviderRequestV1;
  readonly requestDigest: string;
}
interface Secret {
  readonly request: CreativeBrowserProviderRequestV1;
  readonly requestJson: string;
  readonly provider: AgentBrowserProviderV1;
  readonly runId: string;
  readonly providerGrant: object;
  readonly isCurrent: () => boolean;
  readonly controller: AbortController;
  captures: readonly CreativeBrowserProviderCaptureV1[];
  state: 'review' | 'approved' | 'spent' | 'revoked';
}
const secrets = new WeakMap<object, Secret>();
const leases = new WeakMap<object, Secret>();

/** Immutable data projection only; no mutable authority or controller escapes. */
export interface CreativeBrowserProviderLeaseSnapshotV1 {
  readonly request: CreativeBrowserProviderRequestV1;
  readonly provider: AgentBrowserProviderV1;
  readonly runId: string;
  readonly providerGrant: object;
  readonly captures: readonly CreativeBrowserProviderCaptureV1[];
  readonly signal: AbortSignal;
}

function current(secret: Secret): boolean {
  try { return !secret.controller.signal.aborted && secret.isCurrent() === true; } catch { return false; }
}
function requestSnapshot(value: unknown): CreativeBrowserProviderRequestV1 | null {
  return parseCreativePlanningRequestV1(value) ?? parseCreativeCritiqueRequestV1(value);
}
function canonical(value: unknown): string {
  return canonicalStableJson(value, AUTOMATION_CORE_BUDGETS.parser);
}

/** Stricter than manifest syntax: reference means this source, never an attachment. */
function admittedRoles(request: CreativeBrowserProviderRequestV1): boolean {
  if (request.version === 'creative-critique-request-v1') {
    return request.images.length === 2
      && request.images[0]?.role === 'reference'
      && request.images[0]?.candidateId === request.referenceCandidateId
      && request.images[1]?.role === 'candidate'
      && request.images[1]?.candidateId === request.candidateId;
  }
  if (request.mode === 'initial') {
    return request.images.length === 1 && request.images[0]?.role === 'current'
      && request.images[0]?.candidateId === null;
  }
  return request.parentCandidateId !== null
    && request.images.length >= 1 && request.images.length <= 2
    && request.images[0]?.role === 'candidate'
    && request.images[0]?.candidateId === request.parentCandidateId
    && (request.images.length === 1 || (request.referenceCandidateId !== null
      && request.images[1]?.role === 'reference'
      && request.images[1]?.candidateId === request.referenceCandidateId));
}

async function validatedCaptures(
  input: unknown,
  request: CreativeBrowserProviderRequestV1,
): Promise<readonly CreativeBrowserProviderCaptureV1[] | null> {
  const rows = readDenseDataArray(input, 2);
  if (!rows || rows.length !== request.images.length) return null;
  // Snapshot all caller properties before the first digest await.
  const captures: CreativeBrowserProviderCaptureV1[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = readExactDataRecord(rows[index], { required: ['partId', 'candidateId', 'source', 'dataUrl'] });
    const part = request.images[index];
    if (!row || !part || row.partId !== part.partId || row.candidateId !== part.candidateId
      || typeof row.dataUrl !== 'string' || row.dataUrl.length > 64 + Math.ceil(CREATIVE_BROWSER_PREVIEW_MAX_BYTES_V1 / 3) * 4
      || canonical(row.source) !== canonical(request.source)) return null;
    captures.push(Object.freeze({ partId: part.partId, candidateId: part.candidateId, source: request.source, dataUrl: row.dataUrl }));
  }
  for (let index = 0; index < captures.length; index += 1) {
    const capture = captures[index]!;
    const part = request.images[index]!;
    const match = /^data:image\/png;base64,([A-Za-z0-9+/]*={0,2})$/.exec(capture.dataUrl);
    if (!match || match[1]!.length % 4 !== 0) return null;
    const decoded = atob(match[1]!);
    if (decoded.length < 24 || decoded.length > CREATIVE_BROWSER_PREVIEW_MAX_BYTES_V1) return null;
    const bytes = Uint8Array.from(decoded, (character) => character.charCodeAt(0));
    const dimensions = await probeAiExampleEncodedDimensions(new Blob([bytes]), 'image/png');
    if (dimensions.width !== part.width || dimensions.height !== part.height
      || dimensions.width > CREATIVE_BROWSER_PREVIEW_MAX_EDGE_V1 || dimensions.height > CREATIVE_BROWSER_PREVIEW_MAX_EDGE_V1
      || await sha256Bytes(bytes) !== part.digest) return null;
  }
  return Object.freeze(captures);
}

/**
 * Prepare exact review data without reading a key or dispatching. The trusted
 * canvas host supplies currentness and captures; a descriptor is not consent.
 * Initial and selected-candidate captures are kept separate by CC1's mode.
 */
export async function prepareCreativeBrowserProviderReviewV1(input: {
  readonly request: CreativeBrowserProviderRequestV1;
  readonly captures: readonly CreativeBrowserProviderCaptureV1[];
  readonly provider: AgentBrowserProviderV1;
  readonly runId: string;
  readonly providerGrant: object;
  readonly isCurrent: () => boolean;
}): Promise<CreativeBrowserProviderReviewV1 | null> {
  try {
    const { provider, runId, providerGrant, isCurrent } = input;
    if (!agentBrowserProviderTurnAvailable() || (provider !== 'openai' && provider !== 'gemini')
      || typeof runId !== 'string' || runId.length < 1 || runId.length > 128
      || /[\p{Cc}\p{Cf}]/u.test(runId) || runId !== runId.normalize('NFC')
      || agentBrowserProviderGrantRemainingV1(providerGrant) < 1 || isCurrent() !== true) return null;
    const request = requestSnapshot(input.request);
    if (!request || !admittedRoles(request)) return null;
    const captures = await validatedCaptures(input.captures, request);
    if (!captures || isCurrent() !== true) return null;
    const requestJson = canonical(request);
    const requestDigest = await digestCanonicalJson({ provider, runId, request }, AUTOMATION_CORE_BUDGETS.parser);
    if (isCurrent() !== true) return null;
    const token = Object.freeze({});
    secrets.set(token, {
      request, requestJson, captures, provider, runId,
      providerGrant, isCurrent,
      controller: new AbortController(), state: 'review',
    });
    return Object.freeze({ token, provider, model: AGENT_BROWSER_PROVIDER_MODELS_V1[provider], request, requestDigest });
  } catch { return null; }
}

/** Call only from the explicit human action that approved these exact parts/text. */
export function approveCreativeBrowserProviderReviewV1(reviewToken: object): object | null {
  const secret = secrets.get(reviewToken);
  if (!secret || secret.state !== 'review' || !current(secret)) return null;
  secret.state = 'approved';
  const admission = Object.freeze({});
  secrets.set(admission, secret);
  // The review token can revoke but can never consume the approved request.
  approvals.add(admission);
  return admission;
}
const approvals = new WeakSet<object>();

/** Revocation also aborts a request already in flight; no reusable approval survives. */
export function revokeCreativeBrowserProviderAdmissionV1(token: object): void {
  const secret = secrets.get(token);
  if (!secret) return;
  secret.state = 'revoked';
  secret.captures = [];
  secret.controller.abort();
}

/** @internal Only the dedicated runner consumes; not a feature transport API. */
export function consumeCreativeBrowserProviderAdmissionV1(token: object, value: unknown): object | null {
  const secret = secrets.get(token);
  if (!approvals.has(token) || !secret || secret.state !== 'approved' || !current(secret)) return null;
  // Every attempt burns the one-use admission, including a mismatched payload.
  secret.state = 'spent';
  try {
    const request = requestSnapshot(value);
    if (!request || canonical(request) !== secret.requestJson) return null;
    const lease = Object.freeze({});
    leases.set(lease, secret);
    return lease;
  } catch { return null; }
}

/** @internal Recheck across key lookup, dispatch and response validation awaits. */
export function creativeBrowserProviderAdmissionIsCurrentV1(lease: object): boolean {
  const secret = leases.get(lease);
  return !!secret && secret.state === 'spent' && current(secret);
}

/** @internal Frozen request/captures are owned copies, never the registry record. */
export function snapshotCreativeBrowserProviderLeaseV1(lease: object): CreativeBrowserProviderLeaseSnapshotV1 | null {
  const secret = leases.get(lease);
  if (!secret || secret.state !== 'spent' || !current(secret)
    || secret.captures.length !== secret.request.images.length) return null;
  return Object.freeze({
    request: secret.request,
    provider: secret.provider,
    runId: secret.runId,
    providerGrant: secret.providerGrant,
    captures: Object.freeze([...secret.captures]),
    signal: secret.controller.signal,
  });
}

/** @internal Drop encoded captures after settlement while retaining revocation state. */
export function releaseCreativeBrowserProviderAdmissionV1(lease: object): void {
  const secret = leases.get(lease);
  if (!secret) return;
  secret.captures = [];
  leases.delete(lease);
}
