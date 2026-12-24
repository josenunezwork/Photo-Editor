/**
 * What a stored recovery copy says about itself, answered at once from the record. The storage it came from is
 * `sessionRecovery.ts`, which loads after the first screen; nothing here may import it for more than types.
 */
import { countNoun } from '@/lib/shell/copyFormat';
import { whenFragment, whenText } from '@/lib/shell/timeFormat';
import type { Document } from '@/model/Document';
import { assertEmbeddedSourceBindings, cloneEmbeddedSources } from '@/model/EmbeddedSource';
import { normalizeLayerTextStyles } from '@/model/Layer';
import { normalizeLayoutFrames } from '@/model/LayoutFrame';
import { cloneLutAssets } from '@/model/LutAsset';
import type {
  MigratedRecoveryDocumentMetadata, RecoveryCheckpointWitness, RecoveryDocumentMetadata, SessionRecoveryMeta, StoredSession, StoredTiledSession,
} from './sessionRecovery';

const TILED_DOCUMENT_PREFIX = 'recovery-v2/';
export const TILED_PAYLOAD_KIND = 'tiled-v2';

export function recoveryTileDocumentId(tabId: string): string {
  return TILED_DOCUMENT_PREFIX + encodeURIComponent(tabId);
}

export function isTiledRecoverySession(session: StoredSession): session is StoredTiledSession {
  return 'kind' in session && session.kind === TILED_PAYLOAD_KIND;
}

/** A checkpoint written after a save of the same tab holds edits newer than that save. */
export function recoveryCheckpointNewerThanSave(session: StoredSession): boolean {
  return isTiledRecoverySession(session)
    && typeof session.lastDocumentSaveAt === 'number'
    && Number.isFinite(session.lastDocumentSaveAt)
    && session.savedAt >= session.lastDocumentSaveAt;
}

/** Reads only the offered identity; this never adopts a checkpoint from storage. */
export function recoveryCheckpointWitnessFromOffer(session: StoredSession): RecoveryCheckpointWitness | null {
  if (!isTiledRecoverySession(session) || typeof session.checkpointId !== 'string'
    || session.checkpointId.length === 0) return null;
  try {
    if (session.tileDocumentId !== recoveryTileDocumentId(session.tabId)) return null;
  } catch {
    return null;
  }
  return { tabId: session.tabId, checkpointId: session.checkpointId, tileDocumentId: session.tileDocumentId };
}

/** Human summary of a recoverable session, e.g. "Untitled · 1600 × 1000 · 7 layers". */
export function recoverySummary(meta: SessionRecoveryMeta): string {
  const name = meta.name.trim() || 'Untitled';
  const layers = countNoun(meta.layerCount, 'layer');

  return name + ' · ' + meta.width.toString() + ' × ' + meta.height.toString() + ' · ' + layers;
}

/** How long ago a copy was saved, as it reads inside a sentence: "just now", "3 min ago", "yesterday", "Dec 3". */
export function recoveryAgeLabel(savedAt: number, now: number): string {
  return whenFragment(whenText(savedAt, now));
}

/** `createDocument`'s own default; a record without one predates per-document DPI. */
const RECOVERY_DEFAULT_DPI = 72;
/** Matches `recoverySummary`'s fallback, so a nameless record restores as it was listed. */
const RECOVERY_DEFAULT_NAME = 'Untitled';

/**
 * Additive recovery-field migration. A literal tiled-v2 checkpoint written
 * before layout frames is still a valid recovery record and must restore with
 * an empty guide-layout list rather than relying on an undefined UI field.
 */
export function recoveryLayoutFrames(document: Pick<Document, 'height' | 'width'> & { layoutFrames?: Document['layoutFrames'] }): Document['layoutFrames'] {
  return normalizeLayoutFrames(document.layoutFrames ?? [], { w: document.width, h: document.height });
}

/**
 * The one place a stored recovery document becomes a complete `Document`.
 * `restoreTiledSession` spreads this result straight into the editor and never
 * calls `createDocument`, so none of that constructor's defaults ever apply:
 * every field an older record can omit has to be filled in here.
 */
export function migrateRecoveryDocumentMetadata(document: RecoveryDocumentMetadata): MigratedRecoveryDocumentMetadata {
  const sources = cloneEmbeddedSources(document.originalEmbeddedSources);
  assertEmbeddedSourceBindings(document.layers, sources);
  return {
    ...document,
    activeLayerId: document.activeLayerId ?? null,
    annotations: document.annotations ?? [],
    dpi: document.dpi ?? RECOVERY_DEFAULT_DPI,
    embeddedColorProfile: document.embeddedColorProfile ?? null,
    guides: document.guides ?? [],
    layers: normalizeLayerTextStyles(document.layers),
    layoutFrames: recoveryLayoutFrames(document),
    // Present assets are already admitted by `normalizeStoredLutDocument` on the
    // load path; this only covers a record written before LUT assets existed.
    lutAssets: document.lutAssets ?? cloneLutAssets(null),
    originalEmbeddedSources: sources,
    name: document.name ?? RECOVERY_DEFAULT_NAME,
    revision: document.revision ?? 1,
    selection: document.selection ?? null,
  };
}
