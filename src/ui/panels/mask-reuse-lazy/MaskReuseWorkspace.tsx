import { useId, useMemo, useRef, useState } from 'react';

import { Check, Layers } from 'lucide-react';

import type { Document } from '@/model/Document';
import { Dialog, SearchInput } from '@/ui/primitives';
import type { MaskReuseReview } from '@/ui/panels/useMaskReuseWorkflow';
import { MASK_REUSE_COPY as COPY } from './maskReuseCopy';
import { maskReuseDestinations } from './maskReuseModel';
import { ChoiceControl } from '@/ui/primitives/Checkbox';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogChecklist, DialogDetails, type DialogFact } from '@/ui/primitives/dialogParts';

export interface MaskReuseWorkspaceProps {
  review: MaskReuseReview;
  onClose: (returnToLayers?: boolean) => void;
  onMakeSelection: () => void;
  onAddMask: (id: string, path: string) => void;
  bindContent: (node: HTMLElement | null) => void;
  readDocument: () => Document | null;
}

/** Rows contain metadata only; destination drafts never activate a native layer. */
export function MaskReuseWorkspace({ review, onClose, onMakeSelection, onAddMask, bindContent, readDocument }: MaskReuseWorkspaceProps) {
  const [query, setQuery] = useState('');
  const [destinationId, setDestinationId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const radioName = useId();
  const destinationsLabelId = radioName + '-destinations-label';
  const rows = useMemo(() => {
    const document = readDocument();
    return document ? maskReuseDestinations(document, review.sourceId) : [];
    // One visit keeps scalar path facts even after its weak native owner retires.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Native notifications change review phases, not this visit's captured destination metadata.
  }, [review.visit, review.sourceId]);
  const visible = rows.filter((row) => row.path.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const selected = visible.find((row) => row.id === destinationId && !row.reason);
  const choosing = review.phase === 'destination';
  const complete = review.phase === 'complete';

  const facts: DialogFact[] = [
    { label: review.sourceEnabled ? COPY.enabled : COPY.disabled, tone: review.sourceEnabled ? 'success' : 'muted' },
    { label: COPY.replacement, tone: 'warn' },
    { label: COPY.conversion, tone: 'muted' },
    { label: COPY.history, tone: 'muted' },
  ];

  const footer = (
    <>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => onClose()} ref={closeRef} type="button">
        {complete ? COPY.close : COPY.cancel}
      </button>
      {complete ? (
        <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => onClose(true)} type="button">{COPY.return}</button>
      ) : choosing ? (
        <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={!selected} onClick={() => { if (selected) onAddMask(selected.id, selected.path); }} type="button">{COPY.add}</button>
      ) : (
        <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={review.phase !== 'source'} onClick={onMakeSelection} type="button">{COPY.make}</button>
      )}
    </>
  );

  return (
    <Dialog
      description={COPY.description}
      footer={footer}
      icon={Layers}
      initialFocusRef={closeRef}
      onOpenChange={(open) => { if (!open) onClose(); }}
      open={true}
      subtitle={COPY.subtitle(review.documentName, review.sourcePath)}
      surfaceWidthClass="w-[min(560px,calc(100vw-24px))]"
      title={COPY.title}
      tone="tool"
    >
      <div className="min-w-0 space-y-4" data-mask-reuse-workspace="true" ref={bindContent}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
        }}>
        {choosing ? (
          <div className="min-w-0 space-y-3">
            <div className="flex items-center gap-2 text-[12px] text-secondary">
              <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-success" strokeWidth={2} />
              <span>{COPY.selectionMade}</span>
            </div>
            <SearchInput clearLabel={COPY.clear} inputRef={searchRef} label={COPY.search}
              onChange={setQuery} onClear={() => { setQuery(''); searchRef.current?.focus({ preventScroll: true }); }}
              placeholder={COPY.placeholder} value={query} />
            <fieldset className="flex min-w-0 flex-col gap-2">
              <legend className={DIALOG_SECTION_LABEL_CLASS} id={destinationsLabelId}>{COPY.destinations}</legend>
              <p className="text-[12px] text-secondary">{COPY.choose}</p>
              <div className="flex max-h-60 flex-col gap-0.5 overflow-y-auto rounded-floating bg-control-fill p-1 shadow-[inset_0_0_0_1px_var(--hairline)]">
                {visible.map((row) => (
                  <ChoiceControl aria-describedby={row.reason ? radioName + '-' + row.id : undefined} aria-label={row.path} checked={destinationId === row.id}
                    className={'focus-ring-within !flex w-full rounded px-2.5 transition-colors duration-150 ease-pro '
                      + (destinationId === row.id ? 'bg-accent-surface shadow-[inset_0_0_0_1px_var(--accent)]'
                        : row.reason ? 'text-muted' : 'text-primary hover:bg-control-fill-hover')} disabled={Boolean(row.reason)} key={row.id}
                    label={<span className="block min-w-0 break-words text-[13px] font-medium">{row.path}{row.reason ? <span className="mt-0.5 block text-[12px] font-normal text-secondary" id={radioName + '-' + row.id}>{row.reason}</span> : null}</span>}
                    name={radioName} onChange={() => setDestinationId(row.id)} rowClassName="min-h-8 w-full py-1.5 [@media(pointer:coarse)]:min-h-11" type="radio" value={row.id} />
                ))}
                {visible.length === 0 ? <p className="px-3 py-4 text-center text-[12px] text-secondary" role="status">{COPY.noResults}</p> : null}
              </div>
            </fieldset>
            <DialogDetails summary={COPY.moreDetails}>
              <p className="text-[12px] leading-5 text-secondary">{COPY.activation}</p>
            </DialogDetails>
            {selected ? <p className="break-words text-[12px] text-primary">{COPY.destination}: {selected.path}</p> : null}
          </div>
        ) : complete ? (
          <DialogChecklist facts={[{ label: COPY.selectionMade, tone: 'success' }, { label: COPY.maskAdded, tone: 'success' }]} label={COPY.title} />
        ) : (
          <div className="min-w-0 space-y-2">
            <DialogChecklist facts={facts} label={COPY.consequences} />
            <DialogDetails summary={COPY.moreDetails}>
              <div className="space-y-2 leading-5">
                <p>{COPY.replacementDetail}</p>
                <p>{COPY.conversionDetail}</p>
                <p>{COPY.historyDetail}</p>
              </div>
            </DialogDetails>
          </div>
        )}
        {review.destinationPath ? <p className="break-words text-[12px] text-primary">{COPY.destination}: {review.destinationPath}</p> : null}
        <p aria-atomic="true" className="break-words text-[12px] leading-5 text-secondary empty:hidden" role="status">{review.message ?? ''}</p>
      </div>
    </Dialog>
  );
}
