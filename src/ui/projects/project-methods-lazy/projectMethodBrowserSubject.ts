import type { CapabilityDefinition } from '@/lib/automation/generalImage/capability/capabilityProtocol';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { resolveMethodSubject } from '@/lib/automation/generalImage/methodLocalSam';
import { methodRequiresSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import type { GeneralImageMethodRecipeArtifact } from '@/lib/automation/generalImage/methodRecipeTypes';
import { noteAnsweredWithoutModel, wasAnsweredWithoutModel } from '@/lib/segmentation/objectModelChoice';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { ProjectMethodExecutionPorts } from '@/lib/automation/project/jobs/projectMethodExecutor';

type Evidence = NonNullable<LocalMethodSource['evidence']>;
type MemoSource = Pick<LocalMethodSource, 'width' | 'height' | 'rgba' | 'markEvidence'>;

/** Entries kept: one sample set (three photos) plus one. */
const MEMO_ENTRIES = 4;
/** Bytes kept across entries; an entry is about its matte (width x height bytes) plus small fields. */
const MEMO_BYTES = 64 * 1024 * 1024;

interface MemoEntry {
  readonly promise: Promise<Evidence>;
  readonly controller: AbortController;
  waiters: number;
  settled: boolean;
  bytes: number;
}

/**
 * Page-session memo of on-device subject evidence, never persisted. Trying a Look again on the same samples (the
 * automatic sizing fix, a size or margin change, Fill More) reads the same photos with the same subject settings, so
 * the evidence the first pass measured is returned as the same object instead of being measured again.
 */
const memo = new Map<string, MemoEntry>();

/** Clears the memo; tests only. */
export function clearBrowserSubjectEvidenceMemo(): void {
  for (const entry of memo.values()) if (!entry.settled) entry.controller.abort();
  memo.clear();
}

function typedArrayJson(_key: string, value: unknown): unknown {
  return ArrayBuffer.isView(value) && !(value instanceof DataView)
    ? { typed: value.constructor.name, values: Array.from(value as unknown as ArrayLike<number>).join(',') }
    : value;
}

/**
 * Every input `resolveMethodSubject` reads on a call without a segmenter, prepared reader, photo analysis, subject
 * override or capability: the photo's pixels and size, its brand-mark evidence, and from the Look only the frame
 * edge handling, the logo policy and mark, the approved margin marks, the saved subject noun and the background it fills
 * in (the outline is checked on it). Size, margin and every other setting are not read, so changing them keeps the key.
 */
async function evidenceKey(artifact: GeneralImageMethodRecipeArtifact, source: MemoSource): Promise<string> {
  const pixelDigest = await sha256Bytes(source.rgba);
  return sha256Text(JSON.stringify([
    source.width, source.height, pixelDigest, source.markEvidence ?? null,
    artifact.helpers.find(h => h.op === 'frame-subject')?.edgeClipped ?? null,
    artifact.logos ?? null, artifact.marginText ?? null, artifact.subjectPrompt ?? null,
    artifact.helpers.some(h => h.op === 'background-fill') ? artifact.targetProfile.background : null,
  ], typedArrayJson));
}

function evidenceBytes(evidence: Evidence): number {
  let bytes = 1024;
  for (const value of Object.values(evidence)) if (ArrayBuffer.isView(value)) bytes += value.byteLength;
  return bytes + (evidence.outline && evidence.outline.mask !== evidence.alpha ? evidence.outline.mask.byteLength : 0);
}

/** A model that could not load says nothing about the photo, so an answer reached without it is measured again next time. */
function transient(evidence: Evidence): boolean {
  return wasAnsweredWithoutModel(evidence) || Boolean(evidence.refusalReason?.includes('-unavailable'));
}

function trim(): void {
  let total = 0;
  for (const entry of memo.values()) if (entry.settled) total += entry.bytes;
  for (const [key, entry] of memo) {
    if (memo.size <= MEMO_ENTRIES && total <= MEMO_BYTES) break;
    if (!entry.settled) continue;
    memo.delete(key);
    total -= entry.bytes;
  }
}

function waitFor(entry: MemoEntry, key: string, signal: AbortSignal | undefined): Promise<Evidence> {
  entry.waiters += 1;
  if (!signal) return entry.promise;
  return new Promise<Evidence>((resolve, reject) => {
    const leave = () => {
      entry.waiters -= 1;
      if (!entry.settled && entry.waiters === 0) {
        entry.controller.abort(signal.reason);
        if (memo.get(key) === entry) memo.delete(key);
      }
      reject(signal.reason);
    };
    signal.addEventListener('abort', leave, { once: true });
    entry.promise.then(
      evidence => { signal.removeEventListener('abort', leave); resolve(evidence); },
      error => { signal.removeEventListener('abort', leave); reject(error); },
    );
  });
}

async function memoisedSubjectEvidence(artifact: GeneralImageMethodRecipeArtifact, source: MemoSource,
  signal: AbortSignal | undefined): Promise<Evidence> {
  const key = await evidenceKey(artifact, source);
  signal?.throwIfAborted();
  const found = memo.get(key);
  if (found) {
    if (found.settled) { memo.delete(key); memo.set(key, found); }
    return waitFor(found, key, signal);
  }
  const controller = new AbortController();
  const run = controller.signal;
  const promise = resolveMethodSubject(artifact, source, {
    signal: run,
    getObjectModel: async () => (await import('@/ui/canvas/segmentation-lazy/localObjectEvidence')).browserLocalObjectModel(run),
  }).then(({ evidence, record }) => { noteAnsweredWithoutModel(evidence, record.attempts); return evidence; });
  const entry: MemoEntry = { promise, controller, waiters: 0, settled: false, bytes: 0 };
  memo.set(key, entry);
  promise.then(evidence => {
    entry.settled = true;
    if (memo.get(key) !== entry) return;
    if (run.aborted || transient(evidence)) { memo.delete(key); return; }
    entry.bytes = evidenceBytes(evidence);
    trim();
  }, () => {
    entry.settled = true;
    if (memo.get(key) === entry) memo.delete(key);
  });
  return waitFor(entry, key, signal);
}

/** Scoped Jobs supply only subject inference that runs inside the browser. */
export const browserProjectMethodSubjectEvidence: NonNullable<ProjectMethodExecutionPorts['browserSubjectEvidence']> = async (definition, source, signal, options) => {
  if (definition.schema !== 'general-image-method-v6' || !methodRequiresSubject(definition.artifact) || source.evidence) return source.evidence;
  const hasCapabilities = Boolean(definition.artifact.capabilities?.length);
  // A capability runs sandboxed code and a prepared reader reads stored mattes; neither is a function of the key.
  if (!hasCapabilities && !options?.readClassical && !options?.capabilitySessions && !options?.openCapabilitySandbox) {
    signal?.throwIfAborted();
    return memoisedSubjectEvidence(definition.artifact, source, signal);
  }
  const openCapabilitySandbox = options?.openCapabilitySandbox
    ?? (hasCapabilities && !options?.capabilitySessions && typeof document !== 'undefined'
      ? async (def: CapabilityDefinition) => (await import('@/lib/automation/generalImage/capability/capabilityBrowserSandbox')).openBrowserCapabilitySandbox(def)
      : undefined);
  const { evidence, record } = await resolveMethodSubject(definition.artifact, source, {
    signal,
    getObjectModel: async () => (await import('@/ui/canvas/segmentation-lazy/localObjectEvidence')).browserLocalObjectModel(signal),
    ...(options?.readClassical ? { readClassical: options.readClassical } : {}),
    ...(options?.capabilitySessions ? { capabilitySessions: options.capabilitySessions } : {}),
    ...(openCapabilitySandbox ? { openCapabilitySandbox } : {}),
  });
  noteAnsweredWithoutModel(evidence, record.attempts);
  return evidence;
};
