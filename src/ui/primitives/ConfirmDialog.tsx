import { Dialog } from './Dialog';
import { DIALOG_FOOTER_CLASS } from './dialogLayout';

interface ConfirmDialogProps {
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  title: string;
}

export function ConfirmDialog({ body, confirmLabel, onConfirm, onOpenChange, open, title }: ConfirmDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title}>
      <div className="space-y-4">
        <div className="rounded border border-border bg-input px-3 py-2 text-[12px] leading-5 text-secondary">
          {body}
        </div>
        <div className={DIALOG_FOOTER_CLASS}>
          <button
            className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={() => onOpenChange(false)}
            type="button"
          >
            Cancel
          </button>
          <button
            className="focus-ring-danger h-8 rounded border border-danger bg-danger px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:brightness-110"
            onClick={() => {
              onConfirm();
              onOpenChange(false);
            }}
            type="button"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
