import { useEffect, useRef, useState } from 'react';

import type { SavedSelection } from '@/model/SavedSelection';
import type { SelectionCombineMode } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { Dialog, DialogButtons, Select, ToggleGroup } from '@/ui/primitives';

import {
  LOAD_MESSAGES,
  SAVE_MESSAGES,
  SAVED_SELECTION_DELETE_FAILURE,
  SAVED_SELECTION_LOAD_FAILURE,
  SAVED_SELECTION_NONE_STORED,
  SAVED_SELECTION_REPLACES_LABEL,
  SAVED_SELECTION_REPLACE_WARNING,
  SAVED_SELECTION_SAVE_FAILURE,
  SAVED_SELECTION_SAVES_AS_LABEL,
  SAVED_SELECTION_STORED_HEADING,
  SAVED_SELECTION_STORED_LABEL,
  savedSelectionAtCapacity,
  savedSelectionCapacityLabel,
  savedSelectionOptionLabel,
  savedSelectionSaveActionLabel,
  savedSelectionSaveOutcome,
  savedSelectionSavesAsLine,
  savedSelectionSlotAddressLine,
  savedSelectionSlotLine,
} from './savedSelectionDialogCopy';

const EMPTY_SAVED_SELECTIONS: SavedSelection[] = [];

const COMBINE_ITEMS = [
  { ariaLabel: 'Replace the selection with the stored selection', label: 'Replace', value: 'replace' },
  { ariaLabel: 'Add the stored selection to the selection', label: 'Add', value: 'add' },
  { ariaLabel: 'Subtract the stored selection from the selection', label: 'Subtract', value: 'subtract' },
  { ariaLabel: 'Intersect the stored selection with the selection', label: 'Intersect', value: 'intersect' },
];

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

  const nameInputRef = useRef<HTMLInputElement>(null);
  const sourceSelectRef = useRef<HTMLButtonElement>(null);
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
    label: savedSelectionOptionLabel(entry, index + 1),
    value: entry.id,
  }));
  const selectedIndex = savedSelections.findIndex((entry) => entry.id === selectedId);
  const selected = selectedIndex === -1 ? null : savedSelections[selectedIndex];
  // What Save would do with the name exactly as typed, derived through the same
  // normalization the store compares on, so the form cannot promise a new slot
  // while the store replaces an old one.
  const saveOutcome = savedSelectionSaveOutcome(name, savedSelections);
  const atCapacity = savedSelectionAtCapacity(saveOutcome, savedSelections.length);
  const title = mode === 'save'
    ? 'Save Selection'
    : mode === 'load' ? 'Load Selection' : 'Delete Saved Selection';
  const description = mode === 'save'
    ? 'Stores the current selection under a name so you can bring it back later.'
    : mode === 'load'
      ? 'Brings a stored selection back, on its own or combined with the current one.'
      : 'Deletes a stored selection. The current selection is unaffected.';
  const canSubmit = mode === 'save' ? hasDocument && hasSelection && !atCapacity : selected !== null;

  const submit = () => {
    const store = useEditorStore.getState();

    if (mode === 'save') {
      const result = store.saveActiveSelection(name);

      if (result === 'saved') {
        closeDialog(null);
        return;
      }

      setMessage(SAVE_MESSAGES[result] ?? SAVED_SELECTION_SAVE_FAILURE);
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

      setMessage(LOAD_MESSAGES[result] ?? SAVED_SELECTION_DELETE_FAILURE);
      return;
    }

    const result = store.loadSavedSelection(selected.id, { invert, mode: combineMode });

    if (result === 'loaded') {
      closeDialog(null);
      return;
    }

    setMessage(LOAD_MESSAGES[result] ?? SAVED_SELECTION_LOAD_FAILURE);
  };

  return (
    <Dialog
      description={description}
      // Without this the header close IconButton is the first focusable node, so
      // the one dialog whose job is to take a typed name opened on the button
      // that throws the typing away.
      initialFocusRef={mode === 'save' ? nameInputRef : sourceSelectRef}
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
          <>
            {/*
              * The stored list, read-only, ABOVE the field that can overwrite
              * one of its rows. Save mode used to gate this list out entirely,
              * so the names already taken were invisible on the only surface
              * that can take them.
              */}
            <section
              aria-labelledby="saved-selection-stored-heading"
              className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary"
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-muted" id="saved-selection-stored-heading">{SAVED_SELECTION_STORED_HEADING}</span>
                <span className="numeric text-muted">{savedSelectionCapacityLabel(savedSelections.length)}</span>
              </div>
              {options.length === 0 ? (
                <p className="mt-1">{SAVED_SELECTION_NONE_STORED}</p>
              ) : (
                <ul className="mt-1 space-y-0.5">
                  {options.map((option) => (
                    <li className="numeric break-words text-primary" key={option.value}>{option.label}</li>
                  ))}
                </ul>
              )}
            </section>
            <div className="grid grid-cols-[88px_1fr] items-center gap-2">
              <label className="text-[11px] text-muted" htmlFor="saved-selection-name">
                Name
              </label>
              <input
                className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
                id="saved-selection-name"
                onChange={(event) => {
                  setName(event.currentTarget.value);
                  setMessage(null);
                }}
                placeholder="Selection name"
                ref={nameInputRef}
                value={name}
              />
            </div>
            {/*
              * The outcome, stated before it happens. A same-name save replaces
              * that entry permanently and stored selections sit outside History,
              * so this line is the only warning there can be.
              */}
            <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary" role="status">
              <div className="text-muted">
                {saveOutcome.kind === 'replace' ? SAVED_SELECTION_REPLACES_LABEL : SAVED_SELECTION_SAVES_AS_LABEL}
              </div>
              <div className="numeric break-words text-primary">
                {saveOutcome.kind === 'replace'
                  ? savedSelectionSlotLine(saveOutcome.entry, saveOutcome.slot)
                  : savedSelectionSavesAsLine(saveOutcome.name)}
              </div>
              {saveOutcome.kind === 'replace' ? <div className="mt-1 text-muted">{SAVED_SELECTION_REPLACE_WARNING}</div> : null}
              {atCapacity ? <div className="mt-1 text-muted">{SAVE_MESSAGES.full}</div> : null}
            </div>
          </>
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
              triggerRef={sourceSelectRef}
              value={selectedId}
            />
          </div>
        )}
        {mode === 'load' && options.length > 0 ? (
          <>
            <div className="grid grid-cols-[88px_1fr] items-center gap-2">
              <span className="text-[11px] text-muted">Combine</span>
              <ToggleGroup
                coarse="floor"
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
            {SAVE_MESSAGES['no-selection']}
          </div>
        ) : null}
        {/*
          * Save mode has no Source picker, so `selectedId` there is just the
          * first stored entry the reset effect seeded — naming it "Stored
          * selection" claimed the user was acting on a row they never chose.
          * The save-mode readout above states the row the typed name touches.
          */}
        {mode !== 'save' && selected ? (
          <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
            <div className="text-muted">{SAVED_SELECTION_STORED_LABEL}</div>
            <div className="numeric break-words text-primary">
              {savedSelectionSlotLine(selected, selectedIndex + 1)}
            </div>
            {mode === 'load' ? (
              <div className="mt-1 text-muted">{savedSelectionSlotAddressLine(selectedIndex + 1)}</div>
            ) : null}
          </div>
        ) : null}
        {message ? (
          <div className="rounded border border-danger bg-input px-3 py-2 text-[11px] leading-5 text-primary" role="alert">
            {message}
          </div>
        ) : null}
        <DialogButtons
          actionLabel={mode === 'save'
            ? savedSelectionSaveActionLabel(saveOutcome)
            : mode === 'load' ? 'Load' : 'Delete'}
          disabled={!canSubmit}
          onCancel={() => closeDialog(null)}
        />
      </form>
    </Dialog>
  );
}
