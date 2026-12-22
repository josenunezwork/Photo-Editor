import { useRef } from 'react';

import { FileStack } from 'lucide-react';

import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogChecklist } from '@/ui/primitives/dialogParts';

import { OVERSIZED_FILE_COPY as COPY } from './oversizedFileCopy';
import { closeOversizedFileReview, useOversizedFileStore } from './oversizedFileStore';

/** Offers a copy of a file too large to open, and later lists what that copy holds. */
export function OversizedFileDialogHost() {
  const review = useOversizedFileStore((state) => state.review);
  // Keeps the words on screen through the closing animation.
  const lastRef = useRef(review);
  if (review) lastRef.current = review;
  const closeRef = useRef<HTMLButtonElement>(null);
  const shown = review ?? lastRef.current;
  if (!shown) return null;

  const onOpenChange = (open: boolean) => { if (!open) closeOversizedFileReview(); };
  const { mode, facts: { copyName, facts, reason } } = shown;
  const list = <div className="mt-3"><DialogChecklist facts={facts} label={COPY.list} /></div>;

  return mode === 'ask' ? (
    <ConfirmDialog
      body={COPY.askBody(reason, copyName)}
      confirmLabel={COPY.open}
      icon={FileStack}
      onConfirm={() => { shown.settle(true); }}
      onOpenChange={onOpenChange}
      open={Boolean(review)}
      title={COPY.askTitle}
      tone="tool"
    >
      {list}
    </ConfirmDialog>
  ) : (
    <Dialog
      description={COPY.detailsBody(copyName)}
      descriptionClassName="text-[13px] leading-5 text-secondary"
      footer={<button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={closeOversizedFileReview} ref={closeRef} type="button">{COPY.close}</button>}
      icon={FileStack}
      initialFocusRef={closeRef}
      onOpenChange={onOpenChange}
      open={Boolean(review)}
      title={COPY.detailsTitle}
    >
      {list}
    </Dialog>
  );
}
