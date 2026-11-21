import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { Document } from '@/model/Document';

/**
 * The caller-neutral transient-document preview lease.
 *
 * A caller hands the Canvas an already-derived speculative `Document` and the
 * exact source object it was derived from; the Canvas renders that object with
 * a negative transient revision and nothing else changes. This module is a
 * pure lifecycle helper: it imports no store, no executor, no editing
 * authority, and no React. It exists so `CanvasView` can host one speculative
 * frame without learning what produced it.
 *
 * The admission fence is deliberately stricter than "same id and revision":
 * an ABA source (a different `Document` object carrying the old id/revision)
 * must be refused, because the pixels it describes are no longer the pixels
 * the operator is looking at.
 */

export type TransientDocumentPreviewClearReason =
  | 'owner-cleared'
  | 'source-changed'
  | 'replaced'
  | 'renderer-unavailable';

export interface TransientDocumentPreviewPresentation {
  /** Native operations may render on a viewport grid without changing document units. */
  readonly previewAtViewport?: boolean;
  /** Opt-in for canvas-extension drafts (such as Extend to 1:1) whose preview changes canvas dimensions. */
  readonly allowDimensionChange?: boolean;
  /** Announced once when the lease ends. */
  readonly announceCleared: string;
  /** Announced once when the lease is admitted. */
  readonly announceShown: string;
  /** The visual-only Canvas chip text; never focusable, never read by AT. */
  readonly visualLabel: string;
}

export type TransientDocumentPreviewRequest =
  | Readonly<{
      kind: 'show';
      ownerToken: string;
      sourceDocument: Document;
      previewDocument: Document;
      affectedEffectNodeIds: readonly string[];
      presentation: TransientDocumentPreviewPresentation;
      onCleared?: (reason: TransientDocumentPreviewClearReason) => void;
    }>
  | Readonly<{
      kind: 'clear';
      ownerToken: string;
      leaseToken: string;
    }>;

export type TransientDocumentPreviewShowRequest = Extract<
  TransientDocumentPreviewRequest,
  { kind: 'show' }
>;

export interface TransientDocumentPreview {
  readonly ownerToken: string;
  readonly leaseToken: string;
  /** The exact object admission compared against; identity, not a fingerprint. */
  readonly sourceDocument: Document;
  readonly documentId: string;
  readonly baseRevision: number;
  readonly renderRevision: number;
  /** The compositor input: the derived document at the transient revision. */
  readonly previewDocument: Document;
  readonly affectedEffectNodeIds: readonly string[];
  readonly presentation: TransientDocumentPreviewPresentation;
  readonly onCleared?: (reason: TransientDocumentPreviewClearReason) => void;
}

/**
 * The closed result of one `previewTransientDocument` call.
 *
 * `occupied` means a human-owned view (History scrub, Before/After) holds the
 * canvas; `stale` means the fence refused; `unavailable` means there is no
 * renderer to show anything on.
 */
export type TransientDocumentPreviewActionResult =
  | Readonly<{ code: 'shown'; leaseToken: string }>
  | Readonly<{ code: 'cleared' | 'occupied' | 'stale' | 'unavailable' }>;

function uniqueStrings(values: readonly string[] | unknown): readonly string[] | null {
  try {
    if (!Array.isArray(values)) return null;
    const seen = new Set<string>();
    for (const value of values) {
      if (typeof value !== 'string' || value.length === 0 || seen.has(value)) return null;
      seen.add(value);
    }
    return Object.freeze([...values] as string[]);
  } catch {
    return null;
  }
}

function comparableDocuments(source: Document, preview: Document, allowDimensionChange: boolean): boolean {
  const dimensionsOk = allowDimensionChange
    ? Number.isSafeInteger(preview.width) && Number.isSafeInteger(preview.height) && preview.width > 0 && preview.height > 0
    : source.width === preview.width && source.height === preview.height;
  return source !== preview
    && source.id === preview.id
    && source.revision === preview.revision
    && dimensionsOk
    && source.dpi === preview.dpi;
}

/**
 * Admits one speculative frame, or refuses.
 *
 * `currentDocument` is what the Canvas is showing right now; it must be the
 * exact `sourceDocument` object the caller derived from. `leaseToken` is minted
 * per admission by the Canvas, never by the caller, so a late cleanup holding a
 * previous lease cannot clear a newer frame. `renderRevision` must already be a
 * transient revision (`< -1`; `-1` stays reserved for cache invalidation).
 */
export function createTransientDocumentPreview(
  currentDocument: Document | null,
  request: TransientDocumentPreviewShowRequest,
  leaseToken: string,
  renderRevision: number,
): TransientDocumentPreview | null {
  try {
    if (!currentDocument) return null;
    if (typeof leaseToken !== 'string' || leaseToken.length === 0) return null;
    if (typeof request.ownerToken !== 'string' || request.ownerToken.length === 0) return null;
    if (!isTransientRenderRevision(renderRevision)) return null;
    const source = request.sourceDocument;
    const preview = request.previewDocument;
    if (!source || !preview) return null;
    // Object identity, not id/revision equality: an ABA document carrying the
    // old id and revision describes pixels the operator has already replaced.
    if (currentDocument !== source) return null;
    const allowDimensionChange = request.presentation?.allowDimensionChange === true;
    if (!comparableDocuments(source, preview, allowDimensionChange)) return null;
    const affectedEffectNodeIds = uniqueStrings(request.affectedEffectNodeIds);
    if (!affectedEffectNodeIds) return null;
    const presentation = request.presentation;
    if (
      !presentation
      || typeof presentation.announceCleared !== 'string'
      || typeof presentation.announceShown !== 'string'
      || typeof presentation.visualLabel !== 'string'
    ) return null;
    return Object.freeze({
      ownerToken: request.ownerToken,
      leaseToken,
      sourceDocument: source,
      documentId: source.id,
      baseRevision: source.revision,
      renderRevision,
      // The compositor-only copy. Only the revision differs from the derived
      // after-shape, so the render path can never confuse it with a commit.
      previewDocument: { ...preview, revision: renderRevision },
      affectedEffectNodeIds,
      presentation: Object.freeze({
        previewAtViewport: presentation.previewAtViewport,
        ...(allowDimensionChange ? { allowDimensionChange: true } : {}),
        announceCleared: presentation.announceCleared,
        announceShown: presentation.announceShown,
        visualLabel: presentation.visualLabel,
      }),
      ...(typeof request.onCleared === 'function' ? { onCleared: request.onCleared } : {}),
    });
  } catch {
    return null;
  }
}

/**
 * True while the lease still describes what the Canvas is showing. Called on
 * every document commit and before every speculative render.
 */
export function transientDocumentPreviewIsCurrent(
  preview: TransientDocumentPreview | null,
  currentDocument: Document | null,
): boolean {
  return preview !== null
    && currentDocument !== null
    && currentDocument === preview.sourceDocument
    && currentDocument.id === preview.documentId
    && currentDocument.revision === preview.baseRevision
    && isTransientRenderRevision(preview.renderRevision);
}

/** Derive the compositor input; a stale lease is a referential no-op. */
export function documentForTransientDocumentPreview(
  document: Document,
  preview: TransientDocumentPreview | null,
): Document {
  return transientDocumentPreviewIsCurrent(preview, document)
    ? preview!.previewDocument
    : document;
}

/** Both tokens must match: an owner alone can never clear a re-admitted lease. */
export function transientDocumentPreviewMatchesLease(
  preview: TransientDocumentPreview | null,
  ownerToken: string,
  leaseToken: string,
): boolean {
  return preview !== null
    && preview.ownerToken === ownerToken
    && preview.leaseToken === leaseToken;
}
