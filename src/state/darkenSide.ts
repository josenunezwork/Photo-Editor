/**
 * Dark where words stand: one Exposure adjustment over the photo and under the words, strongest at one edge of the page
 * and gone past its middle. Its slider makes it more or less; it is hidden, moved and deleted like any other layer.
 */
import { newNodeForPhoto } from '@/lib/effect/patternSize';
import { layerDocumentCorners } from '@/lib/layer/layerTransform';
import { openNewAdjustmentLayer } from '@/lib/shell/toneAdjustmentEntry';
import { unitRectMap } from '@/model/AdjustmentArea';
import { adjustmentAreaFor, rememberAdjustmentArea } from '@/model/adjustmentAreaRecords';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, type Layer } from '@/model/Layer';
import { insertionIndexAboveClippingRun } from '@/model/LayerClipping';
import { createSavedSelection } from '@/model/SavedSelection';
import { createSelectionFromNormalizedMask } from '@/model/Selection';

import { flushPendingRasterCommit, useEditorStore } from './editorStore';
import { insertLayer } from './layerStateHelpers';

export type PageSide = 'top' | 'bottom' | 'left' | 'right';

/** Enough for white words on a white sky. */
const STOPS = -2.5;
/** How much of the page the dark reaches over before it is gone. */
const REACH = 0.6;
/** A picture over this much of the page is what the words stand on. */
const FILLS_PAGE = 0.8;

/** The groups around a layer, the nearest first. */
function groupsAround(document: Document, layer: Layer): Layer[] {
  const groups: Layer[] = [];
  for (let parentId = layer.parentId; parentId; parentId = groups.at(-1)!.parentId) {
    const group = document.layers.find(({ id }) => id === parentId);
    if (!group || groups.includes(group)) break;
    groups.push(group);
  }
  return groups;
}

/** The topmost picture that fills most of the page, else the largest: what the dark goes over. */
function pictureUnderWords(document: Document): Layer | null {
  const covered = (along: readonly number[], page: number) => Math.max(0, Math.min(page, Math.max(...along)) - Math.max(0, Math.min(...along))) / page;
  const pictures = document.layers.filter((layer) => layer.type === 'raster' && layer.visible && groupsAround(document, layer).every((group) => group.visible))
    .map((layer) => {
      const corners = layerDocumentCorners(layer);
      return { layer, share: covered(corners.map(({ x }) => x), document.width) * covered(corners.map(({ y }) => y), document.height) };
    });
  return (pictures.filter(({ share }) => share >= FILLS_PAGE).at(-1) ?? pictures.sort((a, b) => b.share - a.share)[0])?.layer ?? null;
}

/** The dark from edge to middle as one row or column of the page: every other one is the same. */
function fade(side: PageSide, length: number) {
  const coverage = new Float32Array(length);
  for (let at = 0; at < length; at += 1) {
    const from = (side === 'top' || side === 'left' ? at + 0.5 : length - at - 0.5) / length;
    const left = Math.max(0, 1 - from / REACH);
    coverage[at] = left * left * (3 - 2 * left);
  }
  const upright = side === 'top' || side === 'bottom';
  return createSelectionFromNormalizedMask(upright ? 1 : length, upright ? length : 1, coverage);
}

/** One step in History. False when no picture is there to darken. */
export function darkenSide(side: PageSide, name: string): boolean {
  flushPendingRasterCommit();
  const { commitDocumentChange, document } = useEditorStore.getState();
  const picture = document && pictureUnderWords(document);
  if (!document || !picture) return false;
  const selection = fade(side, side === 'top' || side === 'bottom' ? document.height : document.width);
  const record = createSavedSelection({ id: `area-${crypto.randomUUID()}`, name: 'Area', selection, maxBytes: Infinity });
  if (!record) return false;
  const node = {
    ...newNodeForPhoto('exposure', document),
    area: adjustmentAreaFor(rememberAdjustmentArea(record), unitRectMap(0, 0, selection.width, selection.height)),
  };
  node.params.exposure = STOPS;
  // Nothing goes into a locked group: over the outermost one the picture under it is just as dark.
  const beside = groupsAround(document, picture).filter((group) => group.locked).at(-1) ?? picture;
  const parentId = beside.parentId ?? null;
  const layer = createAdjustmentLayer({ name, width: document.width, height: document.height, effects: [node], parentId });
  const after = insertLayer(document, layer, insertionIndexAboveClippingRun(document.layers, beside.id, parentId));
  openNewAdjustmentLayer(() => {
    if (commitDocumentChange(name, document, after, { selectedLayerIdsAfter: [layer.id] })) useEditorStore.getState().selectEffect(node.id);
  });
  return true;
}
