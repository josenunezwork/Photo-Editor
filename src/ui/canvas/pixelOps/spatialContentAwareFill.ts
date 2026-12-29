/** Source-document raster sessions must finish before a transient document replaces their resources. */
export function sourceRasterEditSessionBlocksTransientDocument(
  stroke: { layerId: string } | null,
  clone: { layerId: string } | null,
  liquify: { layerId: string } | null,
): boolean {
  return stroke !== null || clone !== null || liquify !== null;
}

/** Source snapshots/drafts must not survive a transient-document tab switch. */
export function sourceDocumentDraftBlocksTransientDocument(input: {
  effectDraft: boolean;
  move: boolean;
  opacityDraft: boolean;
  transform: boolean;
}): boolean {
  return input.move || input.transform || input.opacityDraft || input.effectDraft;
}

/** Never dispose the live session unless it is provably the transient document. */
export function liveSessionIsTransientDocument(
  liveDocumentId: string | null | undefined,
  transientDocumentId: string,
): boolean {
  return liveDocumentId === transientDocumentId;
}
