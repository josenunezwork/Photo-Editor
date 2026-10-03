import {
  MAX_SAVED_SELECTION_BYTES,
  MAX_SAVED_SELECTION_DOCUMENT_BYTES,
  MAX_SAVED_SELECTION_DOCUMENTS,
  MAX_SAVED_SELECTION_SESSION_BYTES,
  MAX_SAVED_SELECTIONS_PER_DOCUMENT,
  savedSelectionBuffers,
  savedSelectionRetainedBytes,
  savedSelectionsSessionRetainedBytes,
  type SavedSelection,
} from '@/model/SavedSelection';
import type { Command, HistoryState, RetainedSelectionBuffer } from './history';

export type SavedSelectionMetadataKind = 'save' | 'replace' | 'delete' | 'rename';

export interface SavedSelectionMetadataWitness {
  readonly documentId: string;
  before: SavedSelection[] | null;
  after: SavedSelection[] | null;
}

export interface SavedSelectionRetentionSources {
  readonly protectedDocumentIds: readonly string[];
  readonly histories: readonly HistoryState[];
  readonly commands: Iterable<Command>;
  readonly retainedTargets: readonly { readonly documentId: string; readonly entries: readonly SavedSelection[] }[];
}

/** Compressed records are owned by reachable commands, never by a second strong timeline registry. */
export function createSavedSelectionHistory() {
  const witnesses = new WeakMap<Command, SavedSelectionMetadataWitness>();

  const register = (command: Command, documentId: string, before: SavedSelection[], after: SavedSelection[]) => {
    witnesses.set(command, { documentId, before, after });
    command.retainedSavedSelectionBuffers = savedSelectionBuffers([...before, ...after]);
  };

  const dispose = (command: Command) => {
    const witness = witnesses.get(command);
    if (witness) {
      witness.before = null;
      witness.after = null;
      witnesses.delete(command);
    }
    command.retainedSavedSelectionBuffers = undefined;
  };

  const retainedCommands = (sources: SavedSelectionRetentionSources, proposed?: Command): Set<Command> => {
    const commands = new Set(sources.commands);
    for (const history of sources.histories) {
      for (const command of history.undoStack) commands.add(command);
      for (const command of history.redoStack) commands.add(command);
    }
    if (proposed) commands.add(proposed);
    return commands;
  };

  const plan = (
    current: Readonly<Record<string, SavedSelection[]>>,
    documentId: string,
    entries: SavedSelection[],
    sources: SavedSelectionRetentionSources,
    proposed?: Command,
    allowPrune = true,
  ): Record<string, SavedSelection[]> | null => {
    if (entries.length > MAX_SAVED_SELECTIONS_PER_DOCUMENT
      || savedSelectionBuffers(entries).some((descriptor) => descriptor.byteLength > MAX_SAVED_SELECTION_BYTES)
      || savedSelectionRetainedBytes(entries) > MAX_SAVED_SELECTION_DOCUMENT_BYTES) return null;
    const commands = retainedCommands(sources, proposed);
    const reserved = new Set<string>();
    const buffers: RetainedSelectionBuffer[] = [];
    for (const target of sources.retainedTargets) {
      if (target.entries.length > 0) reserved.add(target.documentId);
      buffers.push(...savedSelectionBuffers(target.entries));
    }
    for (const command of commands) {
      const witness = witnesses.get(command);
      if (witness?.before && witness.after) reserved.add(witness.documentId);
      for (const descriptor of command.retainedSavedSelectionBuffers ?? []) buffers.push(descriptor);
    }
    const protectedKeys = new Set([...sources.protectedDocumentIds, ...reserved, documentId]);
    const next: Record<string, SavedSelection[]> = { ...current };
    if (entries.length === 0) delete next[documentId];
    else next[documentId] = entries;
    const keys = new Set([...Object.keys(next), ...reserved]);
    for (const key of Object.keys(next)) {
      if (keys.size <= MAX_SAVED_SELECTION_DOCUMENTS) break;
      if (allowPrune && !protectedKeys.has(key)) {
        delete next[key];
        keys.delete(key);
      }
    }
    if (buffers.some((descriptor) => descriptor.byteLength > MAX_SAVED_SELECTION_BYTES)
      || Object.values(next).some((records) => savedSelectionBuffers(records).some((descriptor) => descriptor.byteLength > MAX_SAVED_SELECTION_BYTES))
      || keys.size > MAX_SAVED_SELECTION_DOCUMENTS
      || savedSelectionsSessionRetainedBytes(next, buffers) > MAX_SAVED_SELECTION_SESSION_BYTES) return null;
    return next;
  };

  return { register, dispose, plan, retainedCommands, witness: (command: Command) => witnesses.get(command) };
}
