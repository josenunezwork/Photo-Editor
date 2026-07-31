import { ConfirmDialog } from '@/ui/primitives';

interface ProjectSnapshotFallbackDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

/** Explicit consent boundary for the only permitted editable→flattened fallback. */
export function ProjectSnapshotFallbackDialog({ open, onOpenChange, onConfirm }: ProjectSnapshotFallbackDialogProps) {
  return (
    <ConfirmDialog
      body="This will save one rendered layer. The original layers, masks, and effects will not remain separately editable in this Library snapshot."
      confirmLabel="Save Flattened Snapshot"
      onConfirm={onConfirm}
      onOpenChange={onOpenChange}
      open={open}
      title="Save Flattened Snapshot?"
    />
  );
}
