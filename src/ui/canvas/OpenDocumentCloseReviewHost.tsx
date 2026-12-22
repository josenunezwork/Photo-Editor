import { createPortal } from 'react-dom';
import type { SyntheticEvent } from 'react';

import type { useOpenDocumentCloseLauncher } from '@/ui/canvas/hooks/useOpenDocumentCloseLauncher';
import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { OPEN_DOCUMENT_CLOSE_COPY as COPY } from './openDocumentCloseCopy';

function keepReviewInput(event: SyntheticEvent): void { event.stopPropagation(); }
function keepReviewDrop(event: SyntheticEvent): void { event.preventDefault(); event.stopPropagation(); }

/** Mount beside Hub in CanvasView so a final native close retains its receipt. */
export function OpenDocumentCloseReviewHost({ launcher }: { launcher: ReturnType<typeof useOpenDocumentCloseLauncher> }) {
  const { visit, Body, message } = launcher;
  if (!visit && !message) return null;
  return createPortal(<div onBlur={keepReviewInput} onContextMenu={keepReviewInput}
    onDragEnter={keepReviewDrop} onDragLeave={keepReviewInput} onDragOver={keepReviewDrop} onDrop={keepReviewDrop}
    onKeyDown={keepReviewInput} onKeyUp={keepReviewInput} onPointerCancel={keepReviewInput}
    onPointerDown={keepReviewInput} onPointerLeave={keepReviewInput} onPointerMove={keepReviewInput}
    onPointerUp={keepReviewInput} onWheel={keepReviewInput}>
    {visit && Body ? <Body visit={visit} currentMethod={launcher.currentMethod}
    editIsActive={launcher.editIsActive} nativeCloseDialogOpen={launcher.nativeCloseDialogOpen}
    adopt={launcher.adopt} dismiss={launcher.dismiss} /> : (
    <section
      aria-label={COPY.title}
      className="fixed bottom-8 left-2 right-2 z-cover flex items-center justify-between gap-3 rounded-dialog bg-elevated px-4 py-3 text-[12px] text-primary [box-shadow:var(--shadow-dialog)] sm:left-auto sm:w-96"
      data-document-close-review={visit?.token}
    >
      <p aria-live="polite" className="min-w-0 flex-1 leading-5 text-secondary" role="status">{message}</p>
      <button
        className={`${DIALOG_CANCEL_BUTTON_CLASS} shrink-0`}
        onClick={() => launcher.dismiss(visit ?? undefined)}
        type="button"
      >
        {visit?.active ? COPY.stopLoading : COPY.dismiss}
      </button>
    </section>
  )}</div>, globalThis.document.body);
}
