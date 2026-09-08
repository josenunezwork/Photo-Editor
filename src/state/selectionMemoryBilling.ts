import { documentPairSelectionBuffers } from '@/model/Selection';
import type { Document } from '@/model/Document';
import type { Command } from './history';

/**
 * Records every selection backing allocation retained by a document-pair
 * command. The history estimator bills one deduplicated Undo/Redo union, so a
 * Clear correctly retains its before mask without double-counting shared views.
 *
 * The command object is mutated rather than replaced on purpose: by the time
 * the published document is known, this exact object is already the active
 * history transaction and the key `publishedCommandsByDocument` will associate
 * with the published document. Replacing it here would break that identity.
 * The command object is mutated before the history estimator runs.
 */
export function billRetainedSelectionMask(
  command: Command,
  before: Document | null,
  after: Document | null,
): void {
  command.retainedSelectionBuffers = documentPairSelectionBuffers(before, after);
}
