import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

import type { Command } from './history';

export interface StepDocuments { readonly before: Document; readonly after: Document }

// Weak: a step keeps its own documents for as long as Undo needs them, and this note must not keep them longer.
const noted = new WeakMap<Command, { readonly before: WeakRef<Document>; readonly after: WeakRef<Document> }>();

/** What decides a layer's stored pixels. A step that leaves all of it alone only changed how they are shown. */
const PIXEL_FIELDS = ['type', 'text', 'vector', 'smartObject', 'sourceProvenance', 'aiMade', 'hasMask'] as const satisfies readonly (keyof Layer)[];

function onlyShownDifferently(before: Document, after: Document): boolean {
  const later = new Map(after.layers.map((layer) => [layer.id, layer]));
  return before.width === after.width && before.height === after.height && before.layers.every((layer) => {
    const next = later.get(layer.id);
    return next !== undefined && PIXEL_FIELDS.every((field) => layer[field] === next[field])
      && layer.sourceSize.w === next.sourceSize.w && layer.sourceSize.h === next.sourceSize.h;
  });
}

/**
 * Notes the documents around a step the store ran through its closures: an added adjustment, a Look, a layer style.
 * A step that may have written pixels is left out, because its earlier document would then be drawn with later pixels.
 */
export function noteStepDocuments(command: Command, before: Document | null | undefined, after: Document | null): void {
  if (!before || !after || command.dispose || !onlyShownDifferently(before, after)) return;
  noted.set(command, { before: new WeakRef(before), after: new WeakRef(after) });
}

export function notedStepDocuments(command: Command): StepDocuments | null {
  const step = noted.get(command);
  const before = step?.before.deref(), after = step?.after.deref();
  return before && after ? { before, after } : null;
}
