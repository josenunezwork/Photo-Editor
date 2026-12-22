import { useRef } from 'react';
import { FolderPlus } from 'lucide-react';

import { dimensionText } from '@/lib/shell/copyFormat';
import { DialogButtons, Dialog } from '@/ui/primitives';
import { TextField } from '@/ui/primitives/TextField';

import { NEW_GROUP_DIALOG_COPY } from './newGroupDialogCopy';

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
        <TextField
          id="new-group-name"
          inputRef={nameInputRef}
          label="Name"
          note={canCreate ? null : NEW_GROUP_DIALOG_COPY.blank}
          onChange={(event) => onNameChange(event.currentTarget.value)}
          value={name}
        />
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
