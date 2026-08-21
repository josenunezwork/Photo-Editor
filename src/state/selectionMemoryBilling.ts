import { documentPairSelectionBytes } from '@/model/Selection';
import type { Document } from '@/model/Document';
import type { Command } from './history';

/**
 * Bills a document-pair command for the selection mask it introduces, so the
 * history memory budget can see masks that until now were invisible to it (a
 * selection is a full-resolution `Float32Array` — 96 MB on a 6000 x 4000
 * document, against a 512 MB budget that counted it as zero).
 *
 * The command object is mutated rather than replaced on purpose: by the time
 * the published document is known, this exact object is already the active
 * history transaction and the key `publishedCommandsByDocument` will associate
 * with the published document. Replacing it here would break that identity.
 * `memoryBytes` is read only by the history estimator, which runs after this.
 */
export function billRetainedSelectionMask(
  command: Command,
  before: Document | null,
  after: Document | null,
): void {
  const bytes = documentPairSelectionBytes(before, after);

  if (bytes > 0) {
    command.memoryBytes = (command.memoryBytes ?? 0) + bytes;
  }
}
