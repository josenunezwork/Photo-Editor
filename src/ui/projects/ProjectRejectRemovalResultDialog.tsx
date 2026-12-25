import { CircleCheck, TriangleAlert } from 'lucide-react';

import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogChecklist, DialogStatRow } from '@/ui/primitives/dialogParts';

import { rejectRemovalSummary, type RejectRemovalResult } from './rejectRemovalResultModel';
import { PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';

interface ProjectRejectRemovalResultDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  result: RejectRemovalResult;
  returnFocusFallback?: () => HTMLElement | null;
}

/** Says what a removal left behind. One that removed every reject says so in a notice instead. */
export function ProjectRejectRemovalResultDialog({ onOpenChange, open, result, returnFocusFallback }: ProjectRejectRemovalResultDialogProps) {
  const hasFailures = result.failed.length > 0;

  return (
    <Dialog
      dismissable
      icon={hasFailures ? TriangleAlert : CircleCheck}
      onOpenChange={onOpenChange}
      open={open}
      returnFocusFallback={returnFocusFallback}
      role="alertdialog"
      showCloseButton
      title={hasFailures ? 'Reject Removal Needs Attention' : 'Rejects Removed'}
      tone={hasFailures ? 'warn' : 'success'}
    >
      <div className="space-y-3">
        <p className="text-[12px] leading-5 text-secondary" role="status">{rejectRemovalSummary(result)}</p>
        <DialogStatRow
          label="Removal totals"
          stats={[
            { label: 'Removed', value: result.removed.toString() },
            { label: 'Needs attention', value: result.failed.length.toString() },
          ]}
        />
        {hasFailures ? <p className="text-[11px] leading-4 text-secondary">{PROJECT_DOCUMENT_SELECTION_COPY.rejectFailureNotice}</p> : null}
        {hasFailures ? (
          <DialogChecklist
            facts={result.failed.map((failure) => ({ label: `\u201C${failure.title}\u201D: ${failure.message}`, tone: 'warn' as const }))}
            label="Photos that could not be removed"
          />
        ) : null}
      </div>
      <div className="mt-4 flex justify-end"><button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => onOpenChange(false)} type="button">Close</button></div>
    </Dialog>
  );
}
