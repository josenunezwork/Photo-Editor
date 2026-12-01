/** The retained-buffer fields of a history command, kept structural so worker-reachable modules need not import `@/state`. */
interface RetainedBufferDescriptor {
  readonly buffer: ArrayBufferLike;
  readonly byteLength: number;
}

interface CommandRetainedBuffers {
  readonly retainedSelectionBuffers?: readonly RetainedBufferDescriptor[];
  readonly retainedSavedSelectionBuffers?: readonly RetainedBufferDescriptor[];
}

/**
 * Bytes of one backing allocation that `estimateRetainedMemory` already bills
 * for these stacks (its deduplicated maximum claim), or 0 when no command
 * retains it. Callers that also bill the live document use this to charge the
 * live selection mask once instead of once in history and once in the document.
 */
export function historyRetainedBufferBytes(
  undoStack: readonly CommandRetainedBuffers[],
  redoStack: readonly CommandRetainedBuffers[],
  buffer: ArrayBufferLike,
): number {
  let billed = 0;
  for (const stack of [undoStack, redoStack]) {
    for (const command of stack) {
      for (const descriptor of [...(command.retainedSelectionBuffers ?? []), ...(command.retainedSavedSelectionBuffers ?? [])]) {
        if (descriptor.buffer === buffer && Number.isSafeInteger(descriptor.byteLength) && descriptor.byteLength > billed) {
          billed = descriptor.byteLength;
        }
      }
    }
  }
  return billed;
}
