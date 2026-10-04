import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import type { LayerAlignBounds, LayerAlignKind, LayerAlignTarget } from '@/lib/layer/layerAlign';
import { LAYER_ALIGNMENT_KINDS, layerAlignmentBlock, layerAlignmentBounds, layerAlignmentMemberOffset } from '@/lib/layer/layerAlignment';
import { layerMoveDestinationPath, layerMovePathPart } from '@/ui/panels/layerMoveCopy';
import { LAYER_ALIGNMENT_REVIEW_COPY as COPY } from './layerAlignmentReviewCopy';

type Choices = Partial<Record<LayerAlignKind, Point>>;
export interface LayerAlignmentRow {
  readonly id: string;
  readonly path: string;
  readonly current: Point;
  readonly hidden: boolean;
  readonly collapsed: boolean;
  readonly transformed: boolean;
  readonly block: string | null;
  readonly choices: Readonly<Record<LayerAlignTarget, Choices | null>>;
}
export interface LayerAlignmentReview {
  readonly memberIds: readonly string[];
  readonly members: readonly LayerAlignmentRow[];
  readonly bounds: Readonly<Record<LayerAlignTarget, LayerAlignBounds | null>>;
  readonly reason: string | null;
}
export interface LayerAlignmentProposal {
  readonly positions: readonly (Point | null)[];
  readonly changedCount: number;
  readonly reason: string | null;
}

/** Keep detached scalar proposals; neither review choices nor paths retain native layers. */
export function buildLayerAlignmentReview(document: Document, selectedIds: readonly string[]): LayerAlignmentReview {
  const bounds = { canvas: layerAlignmentBounds(document, 'canvas'), selection: layerAlignmentBounds(document, 'selection') };
  const copyBounds = (value: LayerAlignBounds | null): LayerAlignBounds | null => value
    ? { x: value.x, y: value.y, w: value.w, h: value.h } : null;
  const targets = {
    canvas: copyBounds(bounds.canvas),
    selection: copyBounds(bounds.selection),
  };
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  const selected = new Set(selectedIds);
  const members: LayerAlignmentRow[] = [];
  const failed = (): LayerAlignmentReview => ({ memberIds: [...selectedIds], members, bounds: targets, reason: COPY.invalid });
  if (byId.size !== document.layers.length || selected.size !== selectedIds.length || selected.size === 0
    || selectedIds.some((id) => !id.trim() || !byId.has(id))) return failed();
  const siblings = new Map<string | null, Layer[]>();
  for (const layer of document.layers) {
    const group = siblings.get(layer.parentId) ?? [];
    group.push(layer);
    siblings.set(layer.parentId, group);
  }
  const pathParts = new Map<string, string>();
  for (const group of siblings.values()) {
    group.forEach((layer, index) => pathParts.set(layer.id, layerMovePathPart(layer.name, group.length - index)));
  }
  const append = (layer: Layer, hidden: boolean, collapsed: boolean, ancestryKnown = true) => {
    const reason = ancestryKnown ? layerAlignmentBlock(layer, byId) : 'ancestry';
    const parts = [pathParts.get(layer.id)!];
    let parentId = layer.parentId;
    while (ancestryKnown && parentId !== null) {
      const parent = byId.get(parentId)!;
      parts.unshift(pathParts.get(parentId)!);
      parentId = parent.parentId;
    }
    const choices = (target: LayerAlignTarget): Choices | null => {
      const reference = bounds[target];
      if (!reference || reason) return null;
      const offsets: Choices = {};
      for (const kind of LAYER_ALIGNMENT_KINDS) {
        const offset = layerAlignmentMemberOffset(layer, reference, kind);
        if (offset) offsets[kind] = { x: offset.x, y: offset.y };
      }
      return offsets;
    };
    members.push({ id: layer.id, path: ancestryKnown ? layerMoveDestinationPath(parts) : COPY.unknownAncestry(layer.name),
      current: { x: layer.offset.x, y: layer.offset.y }, hidden, collapsed,
      transformed: layer.rotation !== 0 || layer.quad !== undefined,
      block: reason ? COPY.block(reason) : null, choices: { canvas: choices('canvas'), selection: choices('selection') } });
  };
  const visited = new Set<string>();
  const pending = (siblings.get(null) ?? []).map((layer) => ({ layer, hidden: false, collapsed: false }));
  while (pending.length > 0) {
    const { layer, hidden, collapsed } = pending.pop()!;
    if (visited.has(layer.id)) continue;
    visited.add(layer.id);
    if (selected.has(layer.id)) append(layer, hidden || !layer.visible, collapsed);
    if (layer.type === 'group') {
      for (const child of siblings.get(layer.id) ?? []) {
        pending.push({ layer: child, hidden: hidden || !layer.visible, collapsed: collapsed || layer.collapsed });
      }
    }
  }
  if (members.length !== selected.size) {
    // Unreachable selected members keep their identity visible without inventing a valid tree path.
    for (let index = document.layers.length - 1; index >= 0; index -= 1) {
      const layer = document.layers[index]!;
      if (selected.has(layer.id) && !visited.has(layer.id)) append(layer, !layer.visible, false, false);
    }
    return failed();
  }
  return { memberIds: [...selectedIds], members, bounds: targets, reason: members.some((row) => row.block) ? COPY.blocked : null };
}

export function layerAlignmentReviewProposal(review: LayerAlignmentReview, kind: LayerAlignKind, target: LayerAlignTarget): LayerAlignmentProposal {
  const positions = review.members.map((member) => member.choices[target]?.[kind] ?? null);
  const changedCount = positions.filter((point, index) => point !== null
    && (point.x !== review.members[index]!.current.x || point.y !== review.members[index]!.current.y)).length;
  const reason = review.reason || (!review.bounds[target]
    ? target === 'selection' ? COPY.selectionUnavailable : COPY.canvasUnavailable
    : positions.some((point) => point === null) ? COPY.proposalInvalid : null);
  return { positions, changedCount, reason };
}
