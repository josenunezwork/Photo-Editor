import { useId, useRef } from 'react';

import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import type { Layer } from '@/model/Layer';

import { RENAME_LAYER_DIALOG_COPY } from './RenameLayerDialog.copy';

export function RenameLayerDialog({
  name,
  onNameChange,
  onOpenChange,
  onSubmit,
  open,
  sourceLayer,
}: {
  name: string;
  onNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  open: boolean;
  sourceLayer: Pick<Layer, 'name' | 'smartObject' | 'text' | 'type' | 'vector'> | null;
}) {
  const nameInputRef = useRef<HTMLInputElement>(null);
  const reasonId = useId();
  const trimmedName = name.trim();
  const unchanged = sourceLayer !== null && trimmedName === sourceLayer.name;
  const canRename = trimmedName.length > 0 && trimmedName !== sourceLayer?.name;

  return (
    <Dialog initialFocusRef={nameInputRef} open={open} onOpenChange={onOpenChange} title="Rename Layer">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();

          if (canRename) {
            onSubmit();
          }
        }}
      >
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <label className="text-[11px] text-muted" htmlFor="rename-layer-name">Name</label>
          <input
            className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
            id="rename-layer-name"
            onChange={(event) => onNameChange(event.currentTarget.value)}
            ref={nameInputRef}
            value={name}
          />
        </div>
        {/*
          * Nothing while the name is unchanged: the disabled Rename says so
          * through its accessible description. A blank name is a reason a
          * person must read to recover, so it shows; a real change shows the
          * name it replaces, which the field no longer does once edited.
          */}
        {sourceLayer && !trimmedName ? (
          <p className="text-[11px] text-secondary" id={reasonId}>{RENAME_LAYER_DIALOG_COPY.blank}</p>
        ) : sourceLayer && canRename ? (
          <p className="break-words text-[11px] text-secondary">{RENAME_LAYER_DIALOG_COPY.currentName(sourceLayer.name)}</p>
        ) : unchanged ? (
          <span className="sr-only" id={reasonId}>{RENAME_LAYER_DIALOG_COPY.unchanged}</span>
        ) : null}
        <div className={DIALOG_FOOTER_CLASS}>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => onOpenChange(false)} type="button">
            Cancel
          </button>
          <button
            aria-describedby={!canRename && sourceLayer && (unchanged || !trimmedName) ? reasonId : undefined}
            className={DIALOG_SUBMIT_BUTTON_CLASS}
            disabled={!canRename}
            type="submit"
          >
            Rename
          </button>
        </div>
      </form>
    </Dialog>
  );
}
