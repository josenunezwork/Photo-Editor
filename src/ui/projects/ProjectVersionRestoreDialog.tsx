import { RotateCcw } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogPreviewStrip, DialogStatRow } from '@/ui/primitives/dialogParts';
import { PROJECT_DETAIL_COPY as COPY } from './projectDetailCopy';
import { PROJECT_PHOTO_TAB_COPY } from '@/lib/library/projectPhotoTabCopy';

type OtherTabRefusal = keyof typeof PROJECT_PHOTO_TAB_COPY;

export interface ProjectVersionRestoreTarget {
  readonly projectId: string;
  readonly ref: Readonly<{ id: string; title: string }>;
  readonly version: Readonly<{ id: string }>;
  readonly description: string;
  /** Thumbnail of the saved version, shown when the caller has one. */
  readonly thumbnailSrc?: string;
}

export type ProjectVersionRestoreOutcome =
  | { readonly status: 'changed' | 'busy' | 'retired' | OtherTabRefusal }
  | { readonly status: 'unconfirmed' | 'not-restored'; readonly reason?: string };
export type ProjectVersionViewOutcome = 'shown' | 'busy' | 'unavailable';

interface RestorePresentation {
  phase: 'review' | 'pending' | 'not-restored' | 'unconfirmed' | 'busy' | OtherTabRefusal;
  reason?: string;
  view?: Exclude<ProjectVersionViewOutcome, 'shown'>;
}

/** Short cards from the version description ("Version 2 of 5 · “title” · 3 Dec"); a description without that shape adds no card. */
function restoreStats(target: ProjectVersionRestoreTarget): { label: string; value: string }[] {
  const stats = [{ label: 'Photo', value: target.ref.title }];
  const position = /^Version (\d+ of \d+)/.exec(target.description)?.[1];
  if (position) stats.push({ label: 'Version', value: position });
  const parts = target.description.split(' · ');
  const saved = parts.length > 1 ? parts[parts.length - 1] : undefined;
  // The date alone is the card; the time stays in the sentence above.
  const day = saved ? /^.*?\b\d{4}\b/.exec(saved)?.[0] ?? saved : undefined;
  if (day) stats.push({ label: 'Version saved', value: day });
  return stats;
}

/** A captured-target visit owns feedback; retiring it does not cancel native restore. */
export function ProjectVersionRestoreDialog({ target, restore, close, viewVersions }: {
  target: ProjectVersionRestoreTarget;
  restore: (target: ProjectVersionRestoreTarget) => Promise<ProjectVersionRestoreOutcome>;
  close: (target: ProjectVersionRestoreTarget, focusOwner?: Element | null) => void;
  viewVersions: (target: ProjectVersionRestoreTarget) => ProjectVersionViewOutcome | Promise<ProjectVersionViewOutcome>;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const mounted = useRef(false);
  const attempt = useRef<object | null>(null);
  const [presentation, setPresentation] = useState<RestorePresentation>({ phase: 'review' });
  useLayoutEffect(() => {
    mounted.current = true;
    attempt.current = null;
    setPresentation({ phase: 'review' });
    return () => { mounted.current = false; attempt.current = null; };
  }, [target]);

  const pending = presentation.phase === 'pending';
  const review = presentation.phase === 'review';
  const otherTabNotice = presentation.phase === 'open-in-other-tab' || presentation.phase === 'peer-tab'
    ? PROJECT_PHOTO_TAB_COPY[presentation.phase] : undefined;
  const confirm = async (focusOwner: Element | null) => {
    if (attempt.current || !review || !mounted.current) return;
    const request = {};
    attempt.current = request;
    setPresentation({ phase: 'pending' });
    try {
      const outcome = await restore(target);
      if (!mounted.current || attempt.current !== request) return;
      if (outcome.status === 'changed') close(target, focusOwner);
      else if (outcome.status !== 'retired') setPresentation({ phase: outcome.status,
        ...('reason' in outcome && outcome.reason ? { reason: outcome.reason } : {}) });
    } catch {
      if (mounted.current && attempt.current === request) setPresentation({ phase: 'unconfirmed' });
    } finally { if (attempt.current === request) attempt.current = null; }
  };

  return <Dialog description={COPY.restoreVersionBody(target.description, target.ref.title)}
    descriptionClassName="text-[12px] leading-5 text-secondary"
    icon={RotateCcw} tone="danger"
    dismissable={false} escapeDismissable={!pending} initialFocusRef={cancel}
    onOpenChange={open => { if (!open && !pending) close(target, document.activeElement); }} open role="alertdialog" showCloseButton={false} title={COPY.restoreVersionTitle}>
    <div aria-busy={pending} className="mt-3 space-y-2 text-[12px] leading-5 text-secondary">
      {target.thumbnailSrc ? <DialogPreviewStrip images={[{ alt: '', src: target.thumbnailSrc }]} label="Version to restore" /> : (
        <DialogStatRow label="Version to restore" stats={restoreStats(target)} />
      )}
      <p aria-live="polite" aria-atomic="true">{pending ? COPY.restoreVersionWorking : null}</p>
      {!review && !pending ? <div className="rounded border border-danger bg-danger-surface p-2 text-primary" role="alert">
        <p>{otherTabNotice ?? (presentation.phase === 'not-restored' ? COPY.restoreVersionNotRestored
          : presentation.phase === 'busy' ? COPY.restoreVersionBusy : COPY.restoreVersionUnconfirmed)}</p>
        {presentation.reason ? <p className="mt-1 break-words">{presentation.reason}</p> : null}
      </div> : null}
      {!review && !pending ? <p>{COPY.restoreVersionViewNotice}</p> : null}
      {presentation.view ? <p role="alert">{presentation.view === 'busy' ? COPY.restoreVersionViewBusy : COPY.restoreVersionViewUnavailable}</p> : null}
    </div>
    <div className={DIALOG_FOOTER_CLASS + ' mt-4'}>
      <button aria-disabled={pending} className={DIALOG_CANCEL_BUTTON_CLASS + ' aria-disabled:opacity-50'}
        onClick={event => { if (!pending) close(target, event.currentTarget); }} ref={cancel} type="button">
        {review ? COPY.restoreVersionCancel : COPY.restoreVersionClose}
      </button>
      <button className={'focus-ring rounded border px-3 text-[12px] aria-disabled:opacity-50 ' + DIALOG_ACTION_HEIGHT_CLASS
        + (review || pending ? ' border-danger bg-danger-action text-white hover:bg-danger-action-hover' : ' border-border bg-input text-secondary hover:bg-hover')}
        aria-disabled={pending} onClick={event => {
          if (pending) return;
          if (review) void confirm(event.currentTarget.ownerDocument.activeElement);
          else {
            void Promise.resolve(viewVersions(target)).then(outcome => {
              if (mounted.current && outcome !== 'shown') setPresentation(current => ({ ...current, view: outcome }));
            });
          }
        }} type="button">{pending ? COPY.restoreVersionWorking : review ? COPY.restoreVersionTitle : COPY.restoreVersionView}</button>
    </div>
  </Dialog>;
}
