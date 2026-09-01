import { projectFileNamePreview } from '@/lib/project/gimpshop';
import { Dialog, DialogButtons } from '@/ui/primitives';

export function SaveProjectAsDialog({
  fileName,
  onFileNameChange,
  onOpenChange,
  onSubmit,
  open,
}: {
  fileName: string;
  onFileNameChange: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  open: boolean;
}) {
  const fileNamePreview = projectFileNamePreview(fileName);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Save Project As">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="grid grid-cols-[88px_1fr] items-center gap-2">
          <span className="text-[11px] text-muted">File name</span>
          <div className="min-w-0">
            <input
              aria-describedby="save-project-file-name-preview"
              className="focus-ring h-8 w-full rounded border border-border bg-input px-2 text-[12px] text-primary"
              onChange={(event) => onFileNameChange(event.currentTarget.value)}
              value={fileName}
            />
            <div className="mt-1 min-w-0 text-[11px] text-muted" id="save-project-file-name-preview">
              <span className="numeric block truncate text-secondary">{fileNamePreview.note}</span>
            </div>
          </div>
        </div>
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          Project archives keep layers, masks, selections, and document state for offline editing.
        </div>
        <DialogButtons actionLabel="Save" onCancel={() => onOpenChange(false)} />
      </form>
    </Dialog>
  );
}
