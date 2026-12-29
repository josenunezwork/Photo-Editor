import type { Document } from '@/model/Document';
import {
  combineSelections,
  invertSelection as invertSelectionMask,
  type Selection,
  type SelectionCombineMode,
} from '@/model/Selection';
import {
  createSavedSelection,
  EMPTY_SAVED_SELECTIONS,
  nextSavedSelectionName,
  normalizeSavedSelectionName,
  savedSelectionToSelection,
  MAX_SAVED_SELECTIONS_PER_DOCUMENT,
  type SavedSelection,
} from '@/model/SavedSelection';
import type { DocumentTransitionToken } from '@/state/editorStore';
import type { SavedSelectionMetadataKind } from '@/state/savedSelectionHistory';

type SetState<State> = (
  partial: Partial<SavedSelectionSliceState> | ((state: State) => Partial<SavedSelectionSliceState>),
) => void;

export type SavedSelectionDialogMode = 'save' | 'load' | 'delete' | 'manage';

export interface SavedSelectionDialogRequest {
  readonly token: object;
  readonly mode: SavedSelectionDialogMode;
  readonly documentId: string;
  readonly documentReplacementEpoch: number;
  readonly document: WeakRef<Document>;
  readonly entries: WeakRef<SavedSelection[]>;
}

export interface SavedSelectionSliceState {
  document: Document | null;
  documentReplacementEpoch: number;
  savedSelections: Record<string, SavedSelection[]>;
  savedSelectionDialog: SavedSelectionDialogMode | null;
  savedSelectionDialogRequest: SavedSelectionDialogRequest | null;
}

export type SavedSelectionMetadataResult = 'committed' | 'refused' | 'stale' | 'too-large' | 'unconfirmed';
export type SaveSelectionResult = 'saved' | 'no-document' | 'no-selection' | 'empty' | 'full' | 'too-detailed' | Exclude<SavedSelectionMetadataResult, 'committed'>;
export type LoadSavedSelectionResult = 'loaded' | 'no-document' | 'not-found' | 'empty' | 'stale';
export type DeleteSavedSelectionResult = 'deleted' | 'no-document' | 'not-found' | Exclude<SavedSelectionMetadataResult, 'committed'>;
export type RenameSavedSelectionResult = 'renamed' | 'unchanged' | 'empty-name' | 'name-collision' | 'no-document' | 'not-found' | Exclude<SavedSelectionMetadataResult, 'committed'>;

export interface LoadSavedSelectionOptions {
  /** Apply the stored coverage inverted, Photoshop's Load Selection "Invert" box. */
  invert?: boolean;
  mode?: SelectionCombineMode;
  reviewRequest?: SavedSelectionDialogRequest;
}

export interface SavedSelectionSlice {
  savedSelections: Record<string, SavedSelection[]>;
  savedSelectionDialog: SavedSelectionDialogMode | null;
  savedSelectionDialogRequest: SavedSelectionDialogRequest | null;
  openSavedSelectionDialog(mode: SavedSelectionDialogMode | null, expectedRequest?: SavedSelectionDialogRequest): void;
  /** Saving under a name in use replaces that entry; another `mode` joins the active selection to what it holds. */
  saveActiveSelection(name?: string, request?: SavedSelectionDialogRequest, mode?: SelectionCombineMode): SaveSelectionResult;
  loadSavedSelection(id: string, options?: LoadSavedSelectionOptions): LoadSavedSelectionResult;
  deleteSavedSelection(id: string, request?: SavedSelectionDialogRequest): DeleteSavedSelectionResult;
  renameSavedSelection(id: string, name: string, request?: SavedSelectionDialogRequest): RenameSavedSelectionResult;
  /** Replace one document's stored selections wholesale (project load). */
  hydrateSavedSelections(documentId: string, records: readonly SavedSelection[], transitionToken?: DocumentTransitionToken): void;
  savedSelectionsForDocument(documentId?: string | null): SavedSelection[];
}

export interface SavedSelectionPorts<State extends SavedSelectionSliceState> {
  set: SetState<State>;
  get: () => State;
  createId(prefix: string): string;
  applySelection(selection: Selection, mode: SelectionCombineMode, label: string): void;
  admitMetadata(document: Document, entries: SavedSelection[], kind: SavedSelectionMetadataKind, request?: SavedSelectionDialogRequest): 'admitted' | 'refused' | 'stale';
  commitMetadata(document: Document, entries: SavedSelection[], next: SavedSelection[], kind: SavedSelectionMetadataKind, request?: SavedSelectionDialogRequest): SavedSelectionMetadataResult;
  hydrateMetadata(documentId: string, records: readonly SavedSelection[], transitionToken?: DocumentTransitionToken): void;
}

export function savedSelectionRequestIsCurrent(request: SavedSelectionDialogRequest, state: SavedSelectionSliceState): boolean {
  const document = state.document;
  return state.savedSelectionDialogRequest === request && state.savedSelectionDialog === request.mode
    && document !== null && document.id === request.documentId
    && state.documentReplacementEpoch === request.documentReplacementEpoch
    && request.document.deref() === document
    && request.entries.deref() === (state.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS);
}

const SAVED_SELECTION_LABELS: Record<SelectionCombineMode, string> = {
  add: 'Add saved selection',
  intersect: 'Intersect saved selection',
  replace: 'Load saved selection',
  subtract: 'Subtract saved selection',
};

export function createSavedSelectionSlice<State extends SavedSelectionSliceState>(
  ports: SavedSelectionPorts<State>,
): SavedSelectionSlice {
  const entriesFor = (documentId: string | null | undefined): SavedSelection[] => (
    documentId ? ports.get().savedSelections[documentId] ?? EMPTY_SAVED_SELECTIONS : EMPTY_SAVED_SELECTIONS
  );

  return {
    savedSelections: {},
    savedSelectionDialog: null,
    savedSelectionDialogRequest: null,
    openSavedSelectionDialog: (mode, expectedRequest) => {
      const state = ports.get();
      if (expectedRequest && state.savedSelectionDialogRequest !== expectedRequest) return;
      const document = state.document;
      const request = mode && document ? Object.freeze({ token: Object.freeze({}), mode,
        documentId: document.id, documentReplacementEpoch: state.documentReplacementEpoch,
        document: new WeakRef(document), entries: new WeakRef(entriesFor(document.id)) }) : null;
      ports.set({ savedSelectionDialog: request?.mode ?? null, savedSelectionDialogRequest: request });
    },
    saveActiveSelection: (name, request, mode = 'replace') => {
      const state = ports.get();
      const document = state.document;

      if (!document) {
        return 'no-document';
      }

      const selection = document.selection;

      if (!selection?.bounds) {
        return 'no-selection';
      }

      const existing = state.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS;
      const admission = ports.admitMetadata(document, existing, 'save', request);
      if (admission !== 'admitted') return admission;
      const requestedName = name?.trim()
        ? normalizeSavedSelectionName(name)
        : nextSavedSelectionName(existing);
      // Saving over a name the user already used replaces that entry, exactly
      // like re-saving a file. Otherwise a repeated "Save Selection" with the
      // same name would silently exhaust the count cap with duplicates.
      const replacedIndex = existing.findIndex((entry) => entry.name === requestedName);

      if (replacedIndex < 0 && existing.length >= MAX_SAVED_SELECTIONS_PER_DOCUMENT) {
        return 'full';
      }

      let kept: Selection | null = selection;
      if (replacedIndex >= 0 && mode !== 'replace') {
        const stored = savedSelectionToSelection(existing[replacedIndex]!, document.width, document.height);
        // Null: what was stored lies outside the canvas by now, so only adding to it leaves anything.
        if (!stored && mode !== 'add') return 'empty';
        kept = combineSelections(stored, selection, mode, document.width, document.height);
      }
      if (!kept?.bounds) return 'empty';

      const record = createSavedSelection({
        id: ports.createId('saved-selection'),
        name: requestedName,
        selection: kept,
      });

      // It has bounds, so only its own size can refuse it here: no room made elsewhere would help.
      if (!record) {
        return 'too-detailed';
      }

      const next = replacedIndex < 0
        ? [...existing, record]
        : existing.map((entry, index) => (index === replacedIndex ? record : entry));

      Object.freeze(next);
      const result = ports.commitMetadata(document, existing, next, replacedIndex < 0 ? 'save' : 'replace', request);
      return result === 'committed' ? 'saved' : result;
    },
    loadSavedSelection: (id, options) => {
      const state = ports.get();
      const document = state.document;

      if (!document) {
        return 'no-document';
      }

      if (options?.reviewRequest && (options.reviewRequest.mode === 'manage'
        || !savedSelectionRequestIsCurrent(options.reviewRequest, state))) return 'stale';

      const record = (state.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS)
        .find((entry) => entry.id === id);

      if (!record) {
        return 'not-found';
      }

      const restored = savedSelectionToSelection(record, document.width, document.height);

      if (!restored) {
        return 'empty';
      }

      const invert = options?.invert === true;
      const selection = invert
        ? invertSelectionMask(restored, document.width, document.height)
        : restored;

      if (!selection.bounds) {
        return 'empty';
      }

      const mode = options?.mode ?? 'replace';
      const current = ports.get();
      if (current.document !== document || (options?.reviewRequest && !savedSelectionRequestIsCurrent(options.reviewRequest, current))) return 'stale';
      ports.applySelection(selection, mode, SAVED_SELECTION_LABELS[mode] + (invert ? ' (inverted)' : ''));
      return 'loaded';
    },
    renameSavedSelection: (id, name, request) => {
      const state = ports.get();
      const document = state.document;
      if (!document) return 'no-document';
      const existing = state.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS;
      const admission = ports.admitMetadata(document, existing, 'rename', request);
      if (admission !== 'admitted') return admission;
      const index = existing.findIndex((entry) => entry.id === id);
      if (index < 0) return 'not-found';
      if (!name.trim()) return 'empty-name';
      const normalized = normalizeSavedSelectionName(name);
      const record = existing[index];
      if (normalized === record.name) return 'unchanged';
      if (existing.some((entry) => entry.id !== id && entry.name === normalized)) return 'name-collision';
      // Metadata History shares coverage and bounds; Rename never decodes or re-encodes them.
      const renamed = Object.freeze({ ...record, name: normalized });
      const next = existing.map((entry, position) => position === index ? renamed : entry);
      Object.freeze(next);
      const result = ports.commitMetadata(document, existing, next, 'rename', request);
      return result === 'committed' ? 'renamed' : result;
    },
    deleteSavedSelection: (id, request) => {
      const state = ports.get();
      const document = state.document;

      if (!document) {
        return 'no-document';
      }

      const existing = state.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS;
      const admission = ports.admitMetadata(document, existing, 'delete', request);
      if (admission !== 'admitted') return admission;

      if (!existing.some((entry) => entry.id === id)) {
        return 'not-found';
      }

      const filtered = existing.filter((entry) => entry.id !== id);
      const next = filtered.length === 0 ? EMPTY_SAVED_SELECTIONS : filtered;
      Object.freeze(next);
      const result = ports.commitMetadata(document, existing, next, 'delete', request);
      return result === 'committed' ? 'deleted' : result;
    },
    hydrateSavedSelections: (documentId, records, transitionToken) => ports.hydrateMetadata(documentId, records, transitionToken),
    savedSelectionsForDocument: (documentId) => (
      entriesFor(documentId === undefined ? ports.get().document?.id ?? null : documentId)
    ),
  };
}
