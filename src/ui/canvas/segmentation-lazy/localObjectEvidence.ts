import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { readLocalSegmentationSelectionCandidateAlpha8 } from '@/lib/automation/spatial/localSegmentation';
import { LocalSegmentationRuntime } from './localSegmentationRuntime';
import { ObjectSegmentationRuntime } from './objectSegmentationRuntime';

let objectRuntime: ObjectSegmentationRuntime | null = null;
let personRuntime: LocalSegmentationRuntime | null = null;

export function browserLocalObjectModel(signal?: AbortSignal, cachedOnly = false): LocalObjectModelPorts {
  return {
    segmentObject: source => (objectRuntime ??= new ObjectSegmentationRuntime()).segment(source, signal, cachedOnly),
    segmentPeople: async working => {
      const runtime = (personRuntime ??= new LocalSegmentationRuntime());
      const identity = Object.freeze({});
      const binding = { source: identity, document: identity, documentId: 'project-method', revision: 0, generation: 0, sourceDigest: await sha256Bytes(working.rgba), width: working.width, height: working.height };
      const [found] = await runtime.segmentSelectionSet({ binding, rgba: working.rgba, kinds: ['subject'], ...(signal ? { signal } : {}) });
      return found ? readLocalSegmentationSelectionCandidateAlpha8(found.candidate) : null;
    },
  };
}
