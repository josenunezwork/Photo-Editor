/**
 * `size`: over a limit the reader enforces. `content`: the reader would refuse the document's own description.
 */
export type DocumentFileRefusalReason = 'size' | 'content';

/**
 * A save or export refused because the finished file could not be opened again. It is thrown before any byte leaves
 * the writer, and its message is written for the person. Keep this module small: the save flow
 * imports it at start-up, and the sentences live beside the writers in `documentFileRefusalCopy.ts`.
 */
export class DocumentFileRefusal extends Error {
  readonly reason: DocumentFileRefusalReason;

  constructor(reason: DocumentFileRefusalReason, message: string) {
    super(message);
    this.name = 'DocumentFileRefusal';
    this.reason = reason;
  }
}
