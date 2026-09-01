import { useEffect, useState } from 'react';

import { savedSelectionSummary, MAX_SAVED_SELECTIONS_PER_DOCUMENT, type SavedSelection } from '@/model/SavedSelection';
import type { SelectionCombineMode } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { Dialog, DialogButtons, Select, ToggleGroup } from '@/ui/primitives';

const EMPTY_SAVED_SELECTIONS: SavedSelection[] = [];

const COMBINE_ITEMS = [
  { ariaLabel: 'Replace the selection with the stored selection', label: 'Replace', value: 'replace' },
  { ariaLabel: 'Add the stored selection to the selection', label: 'Add', value: 'add' },
  { ariaLabel: 'Subtract the stored selection from the selection', label: 'Subtract', value: 'subtract' },
  { ariaLabel: 'Intersect the stored selection with the selection', label: 'Intersect', value: 'intersect' },
];

const SAVE_MESSAGES: Record<string, string> = {
  full: `Only ${MAX_SAVED_SELECTIONS_PER_DOCUMENT.toString()} selections can be stored per document. Delete one before saving another.`,
  'no-document': 'Open or create a document before saving a selection.',
  'no-selection': 'Make a selection before saving it.',
  'too-large': 'This selection is too large to store. Shrink it, or delete a stored selection first.',
};

const LOAD_MESSAGES: Record<string, string> = {
  empty: 'That stored selection no longer covers any pixels in this document.',
  'no-document': 'Open or create a document before loading a selection.',
  'not-found': 'That stored selection is no longer available.',
};

/**
 * Select ▸ Save Selection… / Load Selection… / Delete Saved Selection…, as one
 * surface with three modes.
 *
 * Unlike the other MenuBar dialogs this one owns its store access and reads its
 * open state from `savedSelectionDialog` rather than taking props. That is
 * deliberate: Lane B owns the rest of `MenuBar`, so this lane's footprint there
 * is one import and one self-contained element instead of a state hook, three
 * callbacks, and a props block.
 */
export function SavedSelectionDialog() {
  const mode = useEditorStore((state) => state.savedSelectionDialog);
  const hasDocument = useEditorStore((state) => state.document !== null);
  const hasSelection = useEditorStore((state) => Boolean(state.document?.selection?.bounds));
  const savedSelections = useEditorStore(
    (state) => state.savedSelections[state.document?.id ?? ''] ?? EMPTY_SAVED_SELECTIONS,
  );
  const closeDialog = useEditorStore((state) => state.openSavedSelectionDialog);

  const [name, setName] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [combineMode, setCombineMode] = useState<SelectionCombineMode>('replace');
  const [invert, setInvert] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!mode) {
      return;
    }

    setName('');
    setInvert(false);
    setCombineMode('replace');
    setMessage(null);
    setSelectedId(savedSelections[0]?.id ?? '');
    // Keyed on `mode` alone on purpose: only a fresh open reseeds the form, so
    // a store update while the dialog stays open cannot discard what the user
    // has already typed or picked.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Saved-selection updates while open must not reseed the operator's in-progress form.
  }, [mode]);

  if (!mode) {
    return null;
  }

  // The stored order is the slot order, and the slot number is the only handle
  // automation and Agent Run goals have on a stored selection — they never see
  // its name. Showing it here is what makes the number something a person can
  // read off rather than guess, and it is always the current one: deleting an
  // earlier entry renumbers the list, and this label renumbers with it.
  const options = savedSelections.map((entry, index) => ({
    label: 'Slot ' + (index + 1).toString() + ' · ' + entry.name + ' — ' + savedSelectionSummary(entry),
    value: entry.id,
  }));
  const selectedIndex = savedSelections.findIndex((entry) => entry.id === selectedId);
  const selected = selectedIndex === -1 ? null : savedSelections[selectedIndex];
  const title = mode === 'save'
    ? 'Save Selection'
    : mode === 'load' ? 'Load Selection' : 'Delete Saved Selection';
  const description = mode === 'save'
    ? 'Stores the current selection under a name so you can bring it back later.'
    : mode === 'load'
      ? 'Brings a stored selection back, on its own or combined with the current one.'
      : 'Deletes a stored selection. The current selection is unaffected.';
  const canSubmit = mode === 'save' ? hasDocument && hasSelection : selected !== null;

  const submit = () => {
    const store = useEditorStore.getState();

    if (mode === 'save') {
      const result = store.saveActiveSelection(name);

      if (result === 'saved') {
        closeDialog(null);
        return;
      }

      setMessage(SAVE_MESSAGES[result] ?? 'That selection could not be stored.');
      return;
    }

    if (!selected) {
      return;
    }

    if (mode === 'delete') {
      const result = store.deleteSavedSelection(selected.id);

      if (result === 'deleted') {
        closeDialog(null);
        return;
      }

      setMessage(LOAD_MESSAGES[result] ?? 'That stored selection could not be deleted.');
      return;
    }

    const result = store.loadSavedSelection(selected.id, { invert, mode: combineMode });

    if (result === 'loaded') {
      closeDialog(null);
      return;
    }

    setMessage(LOAD_MESSAGES[result] ?? 'That stored selection could not be loaded.');
  };

  return (
    <Dialog
      description={description}
      onOpenChange={(open) => closeDialog(open ? mode : null)}
      open
      title={title}
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();

          if (canSubmit) {
            submit();
          }
        }}
      >
        {mode === 'save' ? (
          <div className="grid grid-cols-[88px_1fr] items-center gap-2">
            <label className="text-[11px] text-muted" htmlFor="saved-selection-name">
              Name
            </label>
            <input
              className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
              id="saved-selection-name"
              onChange={(event) => setName(event.currentTarget.value)}
              placeholder="Selection name"
              value={name}
            />
          </div>
        ) : null}
        {mode === 'save' ? null : options.length === 0 ? (
          <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
            No selections are stored for this document yet. Make a selection, then use Select ▸ Save
            Selection….
          </div>
        ) : (
          <div className="grid grid-cols-[88px_1fr] items-center gap-2">
            <span className="text-[11px] text-muted">Source</span>
            <Select
              label="Stored selection"
              onChange={(value) => {
                setSelectedId(value);
                setMessage(null);
              }}
              options={options}
              value={selectedId}
            />
          </div>
        )}
        {mode === 'load' && options.length > 0 ? (
          <>
            <div className="grid grid-cols-[88px_1fr] items-center gap-2">
              <span className="text-[11px] text-muted">Combine</span>
              <ToggleGroup
                items={COMBINE_ITEMS}
                label="Stored selection combine mode"
                onValueChange={(value) => setCombineMode(value as SelectionCombineMode)}
                value={combineMode}
              />
            </div>
            <label className="flex items-center gap-2 text-[11px] text-secondary" htmlFor="saved-selection-invert">
              <input
                checked={invert}
                className="focus-ring h-3.5 w-3.5 rounded border border-border bg-input"
                id="saved-selection-invert"
                onChange={(event) => setInvert(event.currentTarget.checked)}
                type="checkbox"
              />
              Invert the stored selection before combining
            </label>
          </>
        ) : null}
        {mode === 'save' && !hasSelection ? (
          <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
            Make a selection before saving it.
          </div>
        ) : null}
        {selected ? (
          <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
            <div className="text-muted">Stored selection</div>
            <div className="numeric break-words text-primary">
              {'Slot ' + (selectedIndex + 1).toString() + ' · “' + selected.name + '” · ' + savedSelectionSummary(selected)}
            </div>
            {mode === 'load' ? (
              <div className="mt-1 text-muted">
                {'Automation and Agent Run goals address this as slot ' + (selectedIndex + 1).toString()
                  + '. Deleting an earlier stored selection renumbers the ones after it.'}
              </div>
            ) : null}
          </div>
        ) : null}
        {message ? (
          <div className="rounded border border-danger bg-input px-3 py-2 text-[11px] leading-5 text-primary" role="alert">
            {message}
          </div>
        ) : null}
        <DialogButtons
          actionLabel={mode === 'save' ? 'Save' : mode === 'load' ? 'Load' : 'Delete'}
          disabled={!canSubmit}
          onCancel={() => closeDialog(null)}
        />
      </form>
    </Dialog>
  );
}
