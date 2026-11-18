import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { methodRequiresSubject, resolveLocalObjectSubject, type LocalObjectModelPorts } from '@/lib/automation/generalImage/methodLocalObject';
import { deriveClassicalSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import { readLocalSegmentationSelectionCandidateAlpha8 } from '@/lib/automation/spatial/localSegmentation';
import { LocalSegmentationRuntime } from './localSegmentationRuntime';
import { ObjectSegmentationRuntime } from './objectSegmentationRuntime';

let objectRuntime: ObjectSegmentationRuntime | null = null;
let personRuntime: LocalSegmentationRuntime | null = null;

/** Releases both models; the next method run loads them again (the object model from this browser's cache). */
export function releaseLocalObjectEvidence(): void {
  objectRuntime?.dispose(); objectRuntime = null;
  personRuntime?.dispose(); personRuntime = null;
}

function browserPorts(signal?: AbortSignal): LocalObjectModelPorts {
  return {
    segmentObject: source => (objectRuntime ??= new ObjectSegmentationRuntime()).segment(source, signal),
    segmentPeople: async working => {
      const runtime = (personRuntime ??= new LocalSegmentationRuntime());
      const identity = Object.freeze({});
      const binding = { source: identity, document: identity, documentId: 'project-method', revision: 0, generation: 0, sourceDigest: await sha256Bytes(working.rgba), width: working.width, height: working.height };
      const [found] = await runtime.segmentSelectionSet({ binding, rgba: working.rgba, kinds: ['subject'], ...(signal ? { signal } : {}) });
      return found ? readLocalSegmentationSelectionCandidateAlpha8(found.candidate) : null;
    },
  };
}

/**
 * Subject evidence from the on-device object model for one project photo, or undefined to leave the runner on its
 * classical routes. It is consulted only where the classical routes refused in a way the model may answer; a refusal
 * or an unavailable model also returns undefined, so the photo keeps exactly the refusal it has today.
 */
export async function resolveLocalObjectEvidence(definition: unknown, source: LocalMethodSource, ports: LocalObjectModelPorts = browserPorts()): Promise<LocalMethodSource['evidence']> {
  if (!methodRequiresSubject(definition)) return undefined;
  const classical = deriveClassicalSubject(source);
  const outcome = await resolveLocalObjectSubject(source, classical, ports);
  if (outcome?.status !== 'admitted') return undefined;
  return { width: source.width, height: source.height, pixelDigest: await sha256Bytes(source.rgba), alpha: outcome.alpha, confidence: outcome.confidence, route: outcome.attempt.route };
}
