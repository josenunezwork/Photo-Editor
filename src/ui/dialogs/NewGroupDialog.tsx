import { useRef } from 'react';
import { FolderPlus } from 'lucide-react';

import { dimensionText } from '@/lib/shell/copyFormat';
import { DialogButtons, Dialog } from '@/ui/primitives';

import { NEW_GROUP_DIALOG_COPY } from './newGroupDialogCopy';

const TEXT_FIELD_CLASS =
  'focus-ring h-8 w-full min-w-0 rounded border-0 bg-control-fill px-2.5 text-[13px] text-primary '
  + 'transition-colors duration-150 ease-pro placeholder:text-muted hover:bg-control-fill-hover '
  + '[@media(pointer:coarse)]:min-h-11';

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
  const subtitle = documentWidth && documentHeight
    ? `${dimensionText(documentWidth, documentHeight)} · Empty folder`
    : 'Empty folder';

  return (
    <Dialog
      icon={FolderPlus}
      initialFocusRef={nameInputRef}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={subtitle}
      title="New Group"
      tone="tool"
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();

          if (canCreate) {
            onSubmit();
          }
        }}
      >
        <div className="space-y-1.5">
          <div className="grid grid-cols-[72px_1fr] items-center gap-2">
            <label className="text-[12px] text-secondary" htmlFor="new-group-name">Name</label>
            <input
              className={TEXT_FIELD_CLASS}
              id="new-group-name"
              onChange={(event) => onNameChange(event.currentTarget.value)}
              ref={nameInputRef}
              value={name}
            />
          </div>
          {!canCreate ? (
            <p className="pl-[80px] text-[11px] leading-4 text-muted">{NEW_GROUP_DIALOG_COPY.blank}</p>
          ) : null}
        </div>
        <DialogButtons
          actionLabel="Create Group"
          disabled={!canCreate}
          disabledReason={NEW_GROUP_DIALOG_COPY.blank}
          onCancel={() => onOpenChange(false)}
        />
      </form>
    </Dialog>
  );
}
