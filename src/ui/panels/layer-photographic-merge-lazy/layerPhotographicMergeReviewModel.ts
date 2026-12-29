import { MAX_RGBA8_BUFFER_BYTES } from '@/lib/dimensions';
import { estimateMultiLayerMergeBytes, multiLayerMergeMemoryBlocked, multiLayerMergeSummary, MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES, type MultiLayerMergeKind } from '@/lib/multiLayerMerge';
import { workingRoomBytes } from '@/lib/platform/workingRoom';
import type { Document } from '@/model/Document';
import { layerMoveDestinationPath } from '@/ui/panels/layerMoveCopy';
import { LAYER_PHOTOGRAPHIC_MERGE_REVIEW_COPY as COPY } from './layerPhotographicMergeReviewCopy';

export interface PhotographicMergeMember {
  readonly id: string;
  readonly path: string;
  readonly block: string | null;
  readonly inputIndex: number | null;
  readonly filtered: boolean;
  readonly collapsed: boolean;
  readonly ancestorHidden: boolean;
  readonly locked: boolean;
  readonly mask: boolean;
  readonly maskEnabled: boolean;
  readonly styleCount: number;
  readonly effectCount: number;
  readonly clipped: boolean;
}
export interface PhotographicMergeProposal {
  readonly name: string;
  readonly above: string;
  readonly parent: string;
}
export interface LayerPhotographicMergeReview {
  readonly members: readonly PhotographicMergeMember[];
  readonly proposals: Readonly<Record<MultiLayerMergeKind, PhotographicMergeProposal | null>>;
  readonly width: number;
  readonly height: number;
  readonly frameBytes: number;
  readonly inputBytes: number;
  readonly workingBytes: number;
  readonly workingBytesByKind: Readonly<Record<MultiLayerMergeKind, number>>;
  readonly memoryBlockedByKind: Readonly<Record<MultiLayerMergeKind, boolean>>;
  readonly inputLimit: number;
  readonly workingLimit: number;
  readonly reason: string | null;
}

/** Detached scalar rows preserve complete membership; no Document, layer or pixels survive projection. */
export function buildLayerPhotographicMergeReview(document: Document, ids: readonly string[], displayed: ReadonlySet<string>): LayerPhotographicMergeReview {
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  let invalid = byId.size !== document.layers.length || new Set(ids).size !== ids.length;
  const paths = new Map<string, string>();
  const members = ids.map((id): PhotographicMergeMember => {
    const layer = byId.get(id);
    let parentId = layer?.parentId ?? null;
    const parts = layer ? [layer.name] : [id];
    const visited = new Set([id]);
    let collapsed = false, ancestorHidden = false, ancestryInvalid = false;
    while (parentId !== null) {
      const parent = byId.get(parentId);
      if (!parent || parent.type !== 'group' || visited.has(parentId)) { ancestryInvalid = true; invalid = true; break; }
      visited.add(parentId); parts.unshift(parent.name);
      collapsed ||= parent.collapsed; ancestorHidden ||= !parent.visible;
      parentId = parent.parentId;
    }
    const path = layerMoveDestinationPath(parts);
    paths.set(id, path);
    const block = !layer || !id.trim() || ancestryInvalid ? COPY.invalid : layer.type !== 'raster' ? COPY.unsupported : !layer.visible ? COPY.hidden : null;
    return { id, path, block, inputIndex: null, filtered: !displayed.has(id), collapsed, ancestorHidden,
      locked: layer?.locked ?? false, mask: layer?.hasMask ?? false, maskEnabled: layer?.maskEnabled ?? false,
      styleCount: layer?.styles.filter((style) => style.enabled).length ?? 0,
      effectCount: layer?.effects.filter((effect) => effect.enabled).length ?? 0, clipped: layer?.clipToBelow ?? false };
  });
  const fusion = multiLayerMergeSummary(document, ids, 'exposure-fusion');
  const stack = multiLayerMergeSummary(document, ids, 'focus-stack');
  const people = multiLayerMergeSummary(document, ids, 'take-people-away');
  const noise = multiLayerMergeSummary(document, ids, 'less-noise');
  const frameBytes = document.width * document.height * 4;
  const inputBytes = ids.length * frameBytes;
  const workingBytesByKind: Readonly<Record<MultiLayerMergeKind, number>> = {
    'exposure-fusion': estimateMultiLayerMergeBytes(ids.length, document.width, document.height, 'exposure-fusion'),
    'focus-stack': estimateMultiLayerMergeBytes(ids.length, document.width, document.height, 'focus-stack'),
    'take-people-away': estimateMultiLayerMergeBytes(ids.length, document.width, document.height, 'take-people-away'),
    'less-noise': estimateMultiLayerMergeBytes(ids.length, document.width, document.height, 'less-noise'),
  };
  const workingBytes = workingBytesByKind['exposure-fusion'];
  const workingLimit = workingRoomBytes(MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES);
  const memoryBlockedByKind: Readonly<Record<MultiLayerMergeKind, boolean>> = {
    'exposure-fusion': multiLayerMergeMemoryBlocked('exposure-fusion', ids.length, document.width, document.height, workingLimit),
    'focus-stack': multiLayerMergeMemoryBlocked('focus-stack', ids.length, document.width, document.height, workingLimit),
    'take-people-away': multiLayerMergeMemoryBlocked('take-people-away', ids.length, document.width, document.height, workingLimit),
    'less-noise': multiLayerMergeMemoryBlocked('less-noise', ids.length, document.width, document.height, workingLimit),
  };
  const proposal = (summary: typeof fusion): PhotographicMergeProposal | null => {
    if (!summary) return null;
    const parentParts: string[] = [], visited = new Set<string>();
    let parentId = summary.parentId;
    while (parentId !== null) {
      const parent = byId.get(parentId);
      if (!parent || parent.type !== 'group' || visited.has(parentId)) { invalid = true; return null; }
      visited.add(parentId); parentParts.unshift(parent.name); parentId = parent.parentId;
    }
    return { name: summary.layerName, above: paths.get(summary.layerIds.at(-1)!) ?? summary.layerIds.at(-1)!,
      parent: parentParts.length ? layerMoveDestinationPath(parentParts) : COPY.root };
  };
  const proposals = {
    'exposure-fusion': proposal(fusion),
    'focus-stack': proposal(stack),
    'take-people-away': proposal(people),
    'less-noise': proposal(noise),
  };
  const eligibleKinds = (Object.keys(proposals) as MultiLayerMergeKind[]).filter((k) => proposals[k] !== null);
  const activeSummary = fusion ?? stack ?? people ?? noise;
  const allEligibleMemoryBlocked = eligibleKinds.length > 0 && eligibleKinds.every((k) => memoryBlockedByKind[k]);
  const reason = invalid ? COPY.invalid : members.some((member) => member.block) ? COPY.blocked
    : !activeSummary || activeSummary.layerIds.length !== ids.length ? COPY.count
    : allEligibleMemoryBlocked ? COPY.memoryLimit : null;
  return { members: members.map((member) => ({ ...member, inputIndex: member.block ? null :
    activeSummary?.layerIds.includes(member.id) ? activeSummary.layerIds.indexOf(member.id) + 1 : null })),
    proposals, width: document.width, height: document.height, frameBytes, inputBytes, workingBytes,
    workingBytesByKind, memoryBlockedByKind,
    inputLimit: MAX_RGBA8_BUFFER_BYTES, workingLimit, reason };
}
