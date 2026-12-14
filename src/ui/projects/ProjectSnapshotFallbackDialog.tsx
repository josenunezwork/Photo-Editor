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
      body="This saves the photo as one layer. Its layers, masks, and effects won’t stay separately editable in this version."
      confirmLabel="Save Flattened"
      onConfirm={onConfirm}
      onOpenChange={onOpenChange}
      open={open}
      title="Save Flattened Version?"
    />
  );
}
