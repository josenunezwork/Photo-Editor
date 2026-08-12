import { Dialog } from '@/ui/primitives';

import { rejectRemovalSummary, type RejectRemovalResult } from './rejectRemovalResultModel';

interface ProjectRejectRemovalResultDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  result: RejectRemovalResult;
}

/** Explicit, recoverable acknowledgement for an all-success or partial batch removal. */
export function ProjectRejectRemovalResultDialog({ onOpenChange, open, result }: ProjectRejectRemovalResultDialogProps) {
  const hasFailures = result.failed.length > 0;

  return (
    <Dialog
      dismissable
      onOpenChange={onOpenChange}
      open={open}
      role="alertdialog"
      showCloseButton
      title={hasFailures ? 'Reject Removal Needs Attention' : 'Rejects Removed'}
    >
      <div className={hasFailures ? 'rounded border border-danger bg-danger-surface p-3' : 'rounded border border-success-border bg-success-surface p-3'}>
        <p className="text-[12px] leading-5 text-secondary" role="status">{rejectRemovalSummary(result)}</p>
        {hasFailures ? <p className="mt-2 text-[11px] leading-4 text-secondary">The remaining rejected documents stayed in this project. Select Remove rejects again to retry only those documents.</p> : null}
      </div>
      {hasFailures ? <ul className="mt-3 max-h-40 space-y-2 overflow-y-auto rounded border border-border bg-input p-3 text-[11px] text-secondary" aria-label="Documents that could not be removed">{result.failed.map((failure) => <li key={failure.title}><span className="font-medium text-primary">“{failure.title}”</span>: {failure.message}</li>)}</ul> : null}
      <div className="mt-4 flex justify-end"><button className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary" onClick={() => onOpenChange(false)} type="button">Close</button></div>
    </Dialog>
  );
}
