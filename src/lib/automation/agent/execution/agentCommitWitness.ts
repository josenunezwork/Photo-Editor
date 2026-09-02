import type { Document } from '@/model/Document';
import { commandPublishedForDocument, type DocumentCommitWitness } from '@/state/editorStore';
import type { Command, HistoryState } from '@/state/history';

/**
 * Local-only proof for an agent mutation.  A store receipt alone is not an
 * authority: verify that the published model is the exact planned model
 * (apart from the store-owned revision increment) and that history appended
 * exactly one fresh, labelled command after an optionally trimmed prefix.
 */
export function isExactAgentCommitWitnessV1(input: Readonly<{
  witness: DocumentCommitWitness | null | undefined;
  before: Document;
  after: Document;
  published: Document | null;
  historyBefore: HistoryState;
  historyAfter: HistoryState;
  label: string;
}>): boolean {
  try {
    if (!isSafeWitness(input.witness, input.before) || !isPublishedAfter(input.before, input.after, input.published)) return false;
    if (input.historyAfter.redoStack.length !== 0 || input.historyAfter.undoStack.length === 0) return false;
    const newest = input.historyAfter.undoStack[input.historyAfter.undoStack.length - 1];
    // The editor's local-only weak-map is the final authority tying the exact
    // published Document object to the command that created it. A same-label
    // command substituted at the same revision cannot satisfy this proof.
    if (!newest || newest !== commandPublishedForDocument(input.published) || input.historyBefore.undoStack.includes(newest) || !commandHasExactLabel(newest, input.label)) return false;
    const retained = input.historyAfter.undoStack.slice(0, -1);
    if (retained.length > input.historyBefore.undoStack.length) return false;
    const suffix = input.historyBefore.undoStack.slice(input.historyBefore.undoStack.length - retained.length);
    return retained.every((command, index) => command === suffix[index]);
  } catch { return false; }
}

function isSafeWitness(witness: DocumentCommitWitness | null | undefined, before: Document): boolean {
  if (!witness || typeof witness !== 'object' || Array.isArray(witness)) return false;
  if (Object.getPrototypeOf(witness) !== Object.prototype && Object.getPrototypeOf(witness) !== null || Object.getOwnPropertySymbols(witness).length !== 0) return false;
  const keys = Object.keys(witness);
  if (keys.length !== 2 || !keys.includes('documentId') || !keys.includes('revision')) return false;
  const id = Object.getOwnPropertyDescriptor(witness, 'documentId'); const revision = Object.getOwnPropertyDescriptor(witness, 'revision');
  return !!id && !!revision && 'value' in id && 'value' in revision
    && id.value === before.id && revision.value === before.revision + 1;
}

function isPublishedAfter(before: Document, after: Document, published: Document | null): boolean {
  if (!published || published === before || Array.isArray(published) || Object.getOwnPropertySymbols(after).length !== 0 || Object.getOwnPropertySymbols(published).length !== 0) return false;
  const expectedKeys = Object.keys(after); const actualKeys = Object.keys(published);
  if (expectedKeys.length !== actualKeys.length || !expectedKeys.every((key) => actualKeys.includes(key))) return false;
  return expectedKeys.every((key) => {
    const expected = Object.getOwnPropertyDescriptor(after, key); const actual = Object.getOwnPropertyDescriptor(published, key);
    if (!expected || !actual || !('value' in expected) || !('value' in actual)) return false;
    return key === 'revision' ? actual.value === before.revision + 1 : actual.value === expected.value;
  });
}

function commandHasExactLabel(command: Command, label: string): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(command, 'label');
  return !!descriptor && descriptor.enumerable === true && 'value' in descriptor && descriptor.value === label;
}
