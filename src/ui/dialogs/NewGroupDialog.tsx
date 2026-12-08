import { useRef } from 'react';

import { DialogButtons, Dialog } from '@/ui/primitives';
import { newGroupSetupSummary } from '@/lib/layer/layerMeta';

export function NewGroupDialog({
  documentHeight,
  documentWidth,
  name,
  onNameChange,
  onOpenChange,
  onSubmit,
  open,
}: {
  documentHeight: number | null;
  documentWidth: number | null;
  name: string;
  onNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  open: boolean;
}) {
  const nameInputRef = useRef<HTMLInputElement>(null);
  const canCreate = name.trim().length > 0;
  const setupSummary = newGroupSetupSummary(name, documentWidth, documentHeight);

  return (
    <Dialog initialFocusRef={nameInputRef} open={open} onOpenChange={onOpenChange} title="New Group">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();

          if (canCreate) {
            onSubmit();
          }
        }}
      >
        <div className="grid grid-cols-[72px_1fr] items-center gap-2">
          <label className="text-[11px] text-muted" htmlFor="new-group-name">Name</label>
          <input
            className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
            id="new-group-name"
            onChange={(event) => onNameChange(event.currentTarget.value)}
            ref={nameInputRef}
            value={name}
          />
        </div>
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">New group</div>
          <div className="numeric text-primary">{setupSummary}</div>
        </div>
        <DialogButtons actionLabel="Create Group" disabled={!canCreate} onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}
