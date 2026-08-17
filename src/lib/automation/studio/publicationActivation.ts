/** One-use, in-memory-only publication activation for a human-selected candidate. */
import { AUTOMATION_CORE_BUDGETS, digestCanonicalJson, readExactDataRecord, type Sha256Hex } from '../core';
import {
  CREATIVE_STUDIO_V1,
  digestCreativeStudioArtifactV1,
  parseDesignCandidateArtifactV1,
  parseDesignCandidateSpecV1,
  type DesignCandidateArtifactV1,
  type DesignCandidateSpecV1,
  type StudioDigest,
  type StudioPublishPortV1,
  type StudioSourceBindingV1,
} from './contracts';

export const STUDIO_PUBLICATION_ACTIVATION_V1 = 'studio-publication-activation-v1' as const;

export interface StudioPublicationActivationV1 {
  readonly version: typeof STUDIO_PUBLICATION_ACTIVATION_V1;
  readonly kind: 'studio-publication-activation';
  readonly source: StudioSourceBindingV1;
  readonly briefDigest: StudioDigest;
  readonly candidateDigest: StudioDigest;
  readonly previewDigest: StudioDigest;
  readonly expiresAtMs: number;
  readonly digest: Sha256Hex;
}

export interface StudioPublicationSelectionV1 {
  readonly source: StudioSourceBindingV1;
  readonly briefDigest: StudioDigest;
  readonly candidate: DesignCandidateSpecV1;
  readonly artifact: DesignCandidateArtifactV1;
}

/** Opaque runtime capability; never serialize or persist this object. */
export interface StudioPublicationActivationTokenV1 { readonly __studioPublicationActivationToken: unique symbol; }

interface ActivationCapability {
  readonly activation: StudioPublicationActivationV1;
  readonly candidate: DesignCandidateSpecV1;
  readonly artifact: DesignCandidateArtifactV1;
  used: boolean;
}
const capabilities = new WeakMap<object, ActivationCapability>();
const DIGEST = /^[a-f0-9]{64}$/u;

function digest(value: unknown): value is StudioDigest { return typeof value === 'string' && DIGEST.test(value); }
function finiteMs(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0; }

function unsigned(value: Omit<StudioPublicationActivationV1, 'digest' | 'version' | 'kind'>) {
  return { ...value, version: STUDIO_PUBLICATION_ACTIVATION_V1, kind: 'studio-publication-activation' as const };
}

export async function createStudioPublicationActivationV1(
  selection: StudioPublicationSelectionV1,
  nowMs: number,
  lifetimeMs: number,
): Promise<Readonly<{ activation: StudioPublicationActivationV1; token: StudioPublicationActivationTokenV1 }> | null> {
  const candidate = parseDesignCandidateSpecV1(selection.candidate);
  const artifact = parseDesignCandidateArtifactV1(selection.artifact);
  if (!candidate || !artifact || !finiteMs(nowMs) || !Number.isSafeInteger(lifetimeMs) || lifetimeMs < 1 || lifetimeMs > 15 * 60_000 || !digest(selection.briefDigest)) return null;
  if (candidate.briefDigest !== selection.briefDigest || candidate.source.sourceDigest !== selection.source.sourceDigest || candidate.source.sourceRevision !== selection.source.sourceRevision || artifact.candidateDigest !== await digestCreativeStudioArtifactV1(candidate) || artifact.source.sourceDigest !== candidate.source.sourceDigest || artifact.source.sourceRevision !== candidate.source.sourceRevision) return null;
  const base = unsigned({ source: candidate.source, briefDigest: selection.briefDigest, candidateDigest: artifact.candidateDigest, previewDigest: artifact.previewDigest, expiresAtMs: nowMs + lifetimeMs });
  const activation = Object.freeze({ ...base, digest: await digestCanonicalJson(base, AUTOMATION_CORE_BUDGETS.parser, { domain: STUDIO_PUBLICATION_ACTIVATION_V1 }) });
  const token = Object.freeze({}) as StudioPublicationActivationTokenV1;
  capabilities.set(token, { activation, candidate, artifact, used: false });
  return Object.freeze({ activation, token });
}

export function parseStudioPublicationActivationV1(value: unknown): StudioPublicationActivationV1 | null {
  const record = readExactDataRecord(value, { required: ['version', 'kind', 'source', 'briefDigest', 'candidateDigest', 'previewDigest', 'expiresAtMs', 'digest'] });
  if (!record || record.version !== STUDIO_PUBLICATION_ACTIVATION_V1 || record.kind !== 'studio-publication-activation' || !digest(record.briefDigest) || !digest(record.candidateDigest) || !digest(record.previewDigest) || !digest(record.digest) || !finiteMs(record.expiresAtMs)) return null;
  const source = readExactDataRecord(record.source, { required: ['sourceDigest', 'sourceRevision'] });
  const revision = source?.sourceRevision;
  return source && digest(source.sourceDigest) && typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0
    ? Object.freeze({ version: STUDIO_PUBLICATION_ACTIVATION_V1, kind: 'studio-publication-activation', source: Object.freeze({ sourceDigest: source.sourceDigest, sourceRevision: revision }), briefDigest: record.briefDigest, candidateDigest: record.candidateDigest, previewDigest: record.previewDigest, expiresAtMs: record.expiresAtMs, digest: record.digest }) : null;
}

export async function verifyStudioPublicationActivationV1(value: unknown): Promise<StudioPublicationActivationV1 | null> {
  const parsed = parseStudioPublicationActivationV1(value); if (!parsed) return null;
  const { digest: _digest, version: _version, kind: _kind, ...payload } = parsed;
  const expected = await digestCanonicalJson(unsigned(payload), AUTOMATION_CORE_BUDGETS.parser, { domain: STUDIO_PUBLICATION_ACTIVATION_V1 });
  return expected === parsed.digest ? parsed : null;
}

/** Consumes exactly once after checking current source identity and expiry. */
export async function consumeStudioPublicationActivationV1(input: Readonly<{
  token: StudioPublicationActivationTokenV1;
  activation: StudioPublicationActivationV1;
  nowMs: number;
  currentSource: StudioSourceBindingV1 | null;
  publish: StudioPublishPortV1;
}>): Promise<Readonly<{ code: 'published'; receiptDigest: StudioDigest }> | Readonly<{ code: 'activation-invalid' | 'activation-used' | 'activation-expired' | 'source-stale' | 'publish-failed' }>> {
  const capability = capabilities.get(input.token);
  const activation = await verifyStudioPublicationActivationV1(input.activation);
  if (!capability || !activation || capability.activation.digest !== activation.digest) return Object.freeze({ code: 'activation-invalid' });
  if (capability.used) return Object.freeze({ code: 'activation-used' });
  if (!finiteMs(input.nowMs) || input.nowMs > activation.expiresAtMs) return Object.freeze({ code: 'activation-expired' });
  if (!input.currentSource || input.currentSource.sourceDigest !== activation.source.sourceDigest || input.currentSource.sourceRevision !== activation.source.sourceRevision) return Object.freeze({ code: 'source-stale' });
  capability.used = true;
  try {
    const result = await input.publish.publishAsNewEditableDocument({ candidate: capability.candidate, artifact: capability.artifact, activationDigest: activation.digest });
    return result && digest(result.receiptDigest) ? Object.freeze({ code: 'published', receiptDigest: result.receiptDigest }) : Object.freeze({ code: 'publish-failed' });
  } catch { return Object.freeze({ code: 'publish-failed' }); }
}
