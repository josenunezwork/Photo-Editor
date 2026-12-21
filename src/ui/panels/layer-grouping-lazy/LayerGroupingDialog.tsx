import { useId, useLayoutEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ArrowRight, ChevronsRight, EyeOff, Folder, FolderPlus, Image as ImageIcon, Lock, X, type LucideIcon } from 'lucide-react';

import { DIALOG_BODY_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_HEADER_RICH_CLASS, DIALOG_RICH_TITLE_CLASS, DIALOG_SUBMIT_BUTTON_CLASS,
  dialogSurfaceClass, DIALOG_OVERLAY_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails, DialogIconTile } from '@/ui/primitives/dialogParts';
import { IconButton } from '@/ui/primitives/IconButton';
import type { GroupingPhase } from '@/ui/panels/useLayerGroupingWorkflow';
import { LAYER_GROUPING_REVIEW_COPY as COPY } from './layerGroupingReviewCopy';
import type { GroupingReview } from './layerGroupingReviewModel';

export { buildGroupingReview, groupingSuccessorMatches } from './layerGroupingReviewModel';

export interface LayerGroupingDialogProps {
  readonly review: GroupingReview;
  readonly reviewToken: object;
  readonly documentName: string;
  readonly phase: GroupingPhase;
  readonly message: string;
  readonly bindContent: (node: HTMLElement | null) => void;
  readonly onPresent: () => boolean;
  readonly onApply: (name: string) => void;
  readonly onRefresh: () => void;
  readonly onClose: () => void;
}

const FIELD = 'focus-ring h-8 w-full rounded border-0 bg-control-fill px-2.5 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover disabled:cursor-default disabled:text-muted disabled:hover:bg-control-fill [@media(pointer:coarse)]:h-11';

function Chip({ icon: Icon, children }: { icon: LucideIcon; children: string }) {
  return <span className="inline-flex items-center gap-1 rounded-full bg-control-fill px-2 py-0.5 text-[11px] text-secondary">
    <Icon aria-hidden="true" className="h-3 w-3 shrink-0" />{children}
  </span>;
}

export function LayerGroupingDialog({ review, reviewToken, documentName, phase, message, bindContent, onPresent, onApply, onRefresh, onClose }: LayerGroupingDialogProps) {
  const [draft, setDraft] = useState({ token: reviewToken, name: review.suggestedName });
  const inputRef = useRef<HTMLInputElement>(null);
  const successCloseRef = useRef<HTMLButtonElement>(null);
  const refreshRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (phase === 'applied') {
      const button = successCloseRef.current;
      if (!button) return;
      const dom = button.ownerDocument;
      if (dom.activeElement === dom.body || button.closest('[data-layer-grouping-dialog]')?.contains(dom.activeElement)) {
        button.focus({ preventScroll: true });
      }
      return;
    }
    // A retired or uncertain review disables the field and Apply; rescue only focus that was stranded by that.
    const button = refreshRef.current;
    if (phase === 'ready' || !button) return;
    const dom = button.ownerDocument, active = dom.activeElement;
    if (active === dom.body || (active instanceof HTMLElement && active.matches(':disabled')
      && button.closest('[data-layer-grouping-dialog]')?.contains(active))) {
      button.focus({ preventScroll: true });
    }
  }, [phase]);
  const fieldId = useId();
  const name = draft.token === reviewToken ? draft.name : review.suggestedName;
  const enabled = phase === 'ready' && !review.reason;
  return <DialogPrimitive.Root onOpenChange={(open) => { if (!open) onClose(); }} open>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={DIALOG_OVERLAY_CLASS} />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(520px,calc(100vw-24px))]' })}
        data-gimpshop-focus-layer="true" data-layer-grouping-dialog="true" ref={bindContent}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (onPresent()) {
            if (phase === 'applied') successCloseRef.current?.focus({ preventScroll: true });
            else if (enabled) { inputRef.current?.focus({ preventScroll: true }); inputRef.current?.select(); }
            else if (event.target instanceof HTMLElement) event.target.focus({ preventScroll: true });
          }
        }}
        onEscapeKeyDown={(event) => { if (event.isComposing || event.keyCode === 229) event.preventDefault(); }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
        }}>
        <div className={DIALOG_HEADER_RICH_CLASS}>
          <div className="flex min-w-0 items-center gap-3">
            <DialogIconTile icon={FolderPlus} tone="tool" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <DialogPrimitive.Title className={DIALOG_RICH_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="truncate text-[12px] leading-4 text-secondary">{COPY.subtitle(review.roots.length)}</DialogPrimitive.Description>
            </div>
          </div>
          <IconButton label={phase === 'ready' ? COPY.close : COPY.done} onClick={onClose} size="sm"><X aria-hidden="true" className="h-4 w-4" /></IconButton>
        </div>
        {phase === 'applied' ? <div className={DIALOG_BODY_CLASS + ' space-y-4 pt-1'}>
          <p className="flex items-start gap-2 rounded-floating bg-success-surface px-3 py-2.5 text-[13px] leading-5 text-primary" role="status">{message}</p>
          <div className={DIALOG_FOOTER_CLASS}>
            <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={onClose} ref={successCloseRef} type="button">{COPY.done}</button>
          </div>
        </div> : <div className={DIALOG_BODY_CLASS + ' space-y-4 pt-1'}>
          <div className="space-y-1.5">
            <label className={DIALOG_SECTION_LABEL_CLASS + ' block'} htmlFor={fieldId}>{COPY.name}</label>
            <input aria-describedby={fieldId + '-hint'} className={FIELD}
              disabled={!enabled} form="" id={fieldId} onChange={(event) => setDraft({ token: reviewToken, name: event.currentTarget.value })}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
                  || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                event.preventDefault();
                if (enabled) onApply(name);
              }} ref={inputRef} type="text" value={name} />
            <p className="break-words text-[11px] text-muted" id={fieldId + '-hint'}>{COPY.suggested(review.suggestedName)}</p>
          </div>
          <section className="space-y-2">
            <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.roots}</h3>
            <ol className="overflow-hidden rounded-floating bg-control-fill ring-1 ring-inset ring-hairline">
              {review.roots.map((row) => <li className="flex min-w-0 items-center gap-3 border-t border-hairline px-3 py-2.5 text-[12px] first:border-t-0" key={row.id}>
                <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-inset text-secondary">
                  {row.descendants > 0 ? <Folder className="h-3.5 w-3.5" /> : <ImageIcon className="h-3.5 w-3.5" />}
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="break-words text-[13px] font-medium text-primary">{row.path}</p>
                  {row.descendants > 0 || row.hidden || row.collapsed || row.locked ? <div className="flex flex-wrap gap-1">
                    {row.descendants > 0 ? <Chip icon={Folder}>{COPY.includes(row.descendants)}</Chip> : null}
                    {row.hidden ? <Chip icon={EyeOff}>{COPY.hidden}</Chip> : null}
                    {row.collapsed ? <Chip icon={ChevronsRight}>{COPY.collapsed}</Chip> : null}
                    {row.locked ? <Chip icon={Lock}>{COPY.locked}</Chip> : null}
                  </div> : null}
                </div>
              </li>)}
            </ol>
          </section>
          {!review.reason && review.consequences.length > 0 ? <section className="space-y-2">
            <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.consequences}</h3>
            {review.consequences.map((row) => (
              <article className="min-w-0 rounded-floating bg-warn-surface px-3 py-2.5 text-[12px]" key={row.id}>
                <h4 className="break-words font-medium text-primary">{row.path}</h4>
                <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <p className="break-words text-secondary">{COPY.before}: {row.before}</p>
                  <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-warn" />
                  <p className="break-words text-primary">{COPY.after}: {row.after}</p>
                </div>
              </article>
            ))}
          </section> : null}
          <DialogDetails summary={COPY.details}>
            <div className="space-y-3 leading-5">
              <p className="break-words">{COPY.image(documentName)}</p>
              <p>{COPY.nameHint} {COPY.order}</p>
              {!review.reason ? <section className="space-y-1 rounded-floating bg-control-fill p-3 text-[12px]">
                <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.destination}</h3>
                <p className="break-words text-primary">{review.destination}</p>
                <p className="text-secondary">{COPY.position(review.position, review.siblings)}</p>
                {review.above ? <p className="break-words text-secondary">{COPY.above(review.above)}</p> : null}
                {review.below ? <p className="break-words text-secondary">{COPY.below(review.below)}</p> : null}
                {review.destinationHidden ? <p className="text-secondary">{COPY.hidden}</p> : null}
                {review.destinationCollapsed ? <p className="text-secondary">{COPY.collapsed}</p> : null}
              </section> : null}
              <p className="text-[12px] leading-5 text-secondary">{COPY.behavior}</p>
              {review.consequences.length === 0 ? <p>{COPY.unchanged}</p> : null}
            </div>
          </DialogDetails>
          <p aria-atomic="true" className={'break-words text-[12px] leading-5 text-primary empty:hidden'
            + (message || review.reason ? ' rounded-floating bg-warn-surface px-3 py-2' : '')} role="status">{message || review.reason}</p>
          <div className={DIALOG_FOOTER_CLASS + ' flex-wrap items-center'}>
            <button className={DIALOG_CANCEL_BUTTON_CLASS + ' mr-auto'} onClick={onRefresh} ref={refreshRef} type="button">{COPY.refresh}</button>
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{phase === 'ready' ? COPY.close : COPY.done}</button>
            <button className={DIALOG_SUBMIT_BUTTON_CLASS}
              disabled={!enabled} onClick={() => onApply(name)} type="button">{COPY.apply}</button>
          </div>
        </div>}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
