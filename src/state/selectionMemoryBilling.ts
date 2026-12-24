import { retainedBufferBytes } from '@/lib/retainedBufferBytes';
import { documentAdjustmentAreaRecords } from '@/model/adjustmentAreaRecords';
import { documentPairSelectionBuffers, selectionRetainedBuffer, type SelectionRetainedBuffer } from '@/model/Selection';
import type { SelectionHistoryEndpoint } from '@/model/selectionMask8';
import type { Document } from '@/model/Document';
import type { Command } from './history';

interface SelectionCommandEndpoints {
  /** Null when the Undo endpoint is a document no selection command produced; it is then held as is. */
  readonly before: SelectionHistoryEndpoint | null;
  readonly after: SelectionHistoryEndpoint;
}

const endpointsByCommand = new WeakMap<Command, SelectionCommandEndpoints>();

/** Marks a selection history command whose endpoints may be held as 8-bit snapshots (selectionMask8.ts). */
export function registerSelectionCommandEndpoints(command: Command, endpoints: SelectionCommandEndpoints): void {
  endpointsByCommand.set(command, endpoints);
}

/** A wrapper published in place of a registered command bills from the same endpoints. */
export function inheritSelectionCommandEndpoints(command: Command, published: Command): void {
  const endpoints = endpointsByCommand.get(command);
  if (endpoints && published !== command) endpointsByCommand.set(published, endpoints);
}

/** Coverage of the adjustment areas only one of the two documents uses: the step itself is what keeps those. */
function areaBuffersHeldByStep(before: Document | null, after: Document | null): SelectionRetainedBuffer[] {
  const old = documentAdjustmentAreaRecords(before), next = documentAdjustmentAreaRecords(after);
  return [...old.filter((record) => !next.includes(record)), ...next.filter((record) => !old.includes(record))]
    .map(({ data }) => ({ buffer: data.buffer, byteLength: retainedBufferBytes(data.buffer) }));
}

export function documentPairRetainedBuffers(before: Document | null, after: Document | null): readonly SelectionRetainedBuffer[] {
  return [...documentPairSelectionBuffers(before, after), ...areaBuffersHeldByStep(before, after)];
}

/**
 * Records every selection backing allocation retained by a document-pair
 * command. The history estimator bills one deduplicated Undo/Redo union, so a
 * Clear correctly retains its before mask without double-counting shared views.
 *
 * A selection command that holds its endpoints through `SelectionHistoryEndpoint`
 * bills what those endpoints retain (the Uint8 snapshot once compacted), and is
 * re-billed by the endpoint when it compacts later.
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
  const endpoints = endpointsByCommand.get(command);
  if (endpoints && endpoints.after.holds(after) && (endpoints.before ? endpoints.before.holds(before) : true)) {
    command.retainedSelectionBuffers = [
      endpoints.before ? endpoints.before.retainedBuffer() : selectionRetainedBuffer(before?.selection),
      endpoints.after.retainedBuffer(),
    ].filter((buffer): buffer is NonNullable<typeof buffer> => buffer !== null);
    endpoints.before?.trackBilledCommand(command);
    endpoints.after.trackBilledCommand(command);
    return;
  }
  command.retainedSelectionBuffers = documentPairRetainedBuffers(before, after);
}
