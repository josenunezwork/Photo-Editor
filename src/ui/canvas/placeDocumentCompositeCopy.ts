import { sha256Bytes } from '@/lib/automation/core/digest';
import { reviewedExportSourceFitsBound } from './compositeSnapshotIdentity';

/** Cross-document copies intentionally have a stricter fixed readback ceiling. */
export function placeDocumentCompositeCopyFitsReadbackBound(width: number, height: number): boolean {
  return reviewedExportSourceFitsBound(width, height, 16_000_000) && width * height * 4 <= 64 * 1024 * 1024;
}

/** A caller's final-copy fence can only revoke. A broken predicate is revoked. */
export function placeDocumentCompositeCopyIsCurrent(assertCurrent: (() => boolean) | undefined): boolean {
  if (!assertCurrent) return true;
  try { return assertCurrent() === true; } catch { return false; }
}

/** A provisional layer must never outlive a revoked final-copy review. */
export function retainPlacedDocumentCompositeResource(
  assertCurrent: (() => boolean) | undefined,
  dispose: () => void,
): boolean {
  if (placeDocumentCompositeCopyIsCurrent(assertCurrent)) return true;
  try { dispose(); } catch { /* best-effort cleanup cannot authorize publication */ }
  return false;
}

/** The review witness and commit path share this exact raw-pixel digest domain. */
export function digestPlacedDocumentCompositePixels(pixels: Uint8Array): Promise<string> {
  return sha256Bytes(pixels, { domain: 'gimpshop-place-document-composite-v1' });
}
