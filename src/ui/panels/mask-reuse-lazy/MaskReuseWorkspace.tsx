import { useId, useMemo, useRef, useState } from 'react';

import type { Document } from '@/model/Document';
import { Dialog, SearchInput } from '@/ui/primitives';
import type { MaskReuseReview } from '@/ui/panels/useMaskReuseWorkflow';
import { MASK_REUSE_COPY as COPY } from './maskReuseCopy';
import { maskReuseDestinations } from './maskReuseModel';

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
  const rows = useMemo(() => {
    const document = readDocument();
    return document ? maskReuseDestinations(document, review.sourceId) : [];
    // One visit keeps scalar path facts even after its weak native owner retires.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Native notifications change review phases, not this visit's captured destination metadata.
  }, [review.visit, review.sourceId]);
  const visible = rows.filter((row) => row.path.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const selected = visible.find((row) => row.id === destinationId && !row.reason);
  const choosing = review.phase === 'destination';
  const buttonClass = 'focus-ring min-h-11 rounded border border-control bg-input px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50 md:min-h-9 [@media(pointer:coarse)]:min-h-11';

  return (
    <Dialog
      description={COPY.description}
      initialFocusRef={closeRef}
      onOpenChange={(open) => { if (!open) onClose(); }}
      open={true}
      surfaceWidthClass="w-[min(560px,calc(100vw-24px))]"
      title={COPY.title}
    >
      <div className="mt-3 min-w-0 space-y-3" data-mask-reuse-workspace="true" ref={bindContent}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
        }}>
        <div className="min-w-0 rounded border border-border bg-input p-3 text-[12px]">
          <p className="text-secondary">{COPY.source}</p>
          <p className="break-words text-primary">{review.documentName}</p>
          <p className="break-words text-primary">{review.sourcePath}</p>
          <p className="mt-1 text-secondary">{review.sourceEnabled ? COPY.enabled : COPY.disabled}</p>
        </div>
        <p className="text-[12px] leading-5 text-secondary">{COPY.replacement}</p>
        <p className="text-[12px] leading-5 text-secondary">{COPY.conversion}</p>
        <p className="text-[12px] leading-5 text-secondary">{COPY.history}</p>
        <button className={buttonClass} disabled={review.phase !== 'source'} onClick={onMakeSelection} type="button">{COPY.make}</button>
        {choosing ? (
          <div className="min-w-0 space-y-3">
            <SearchInput clearLabel={COPY.clear} inputRef={searchRef} label={COPY.search}
              onChange={setQuery} onClear={() => { setQuery(''); searchRef.current?.focus({ preventScroll: true }); }}
              placeholder={COPY.placeholder} value={query} />
            <fieldset className="min-w-0">
              <legend className="mb-1 text-[12px] text-secondary">{COPY.destinations}</legend>
              <p className="mb-2 text-[12px] text-secondary">{COPY.choose}</p>
              <div className="max-h-60 space-y-1 overflow-y-auto rounded border border-border bg-input p-1">
                {visible.map((row) => (
                  <label className={'focus-ring-within flex min-h-9 items-start gap-2 rounded border p-2 text-[12px] [@media(pointer:coarse)]:min-h-11 '
                    + (destinationId === row.id ? 'border-accent bg-accent-surface' : 'border-transparent')
                    + (row.reason ? ' cursor-not-allowed text-muted' : ' cursor-pointer text-primary hover:bg-hover')} key={row.id}>
                    <input aria-describedby={row.reason ? radioName + '-' + row.id : undefined} aria-label={row.path} checked={destinationId === row.id} className="mt-0.5 shrink-0"
                      disabled={Boolean(row.reason)} name={radioName} onChange={() => setDestinationId(row.id)} type="radio" value={row.id} />
                    <span className="min-w-0 break-words">{row.path}{row.reason ? <span className="mt-1 block text-secondary" id={radioName + '-' + row.id}>{row.reason}</span> : null}</span>
                  </label>
                ))}
                {visible.length === 0 ? <p className="p-2 text-[12px] text-secondary" role="status">{COPY.noResults}</p> : null}
              </div>
            </fieldset>
            <p className="text-[12px] leading-5 text-secondary">{COPY.activation}</p>
            {selected ? <p className="break-words text-[12px] text-primary">{COPY.destination}: {selected.path}</p> : null}
            <button className={buttonClass} disabled={!selected} onClick={() => { if (selected) onAddMask(selected.id, selected.path); }} type="button">{COPY.add}</button>
          </div>
        ) : null}
        {review.destinationPath ? <p className="break-words text-[12px] text-primary">{COPY.destination}: {review.destinationPath}</p> : null}
        <p aria-atomic="true" className="min-h-5 break-words text-[12px] leading-5 text-secondary" role="status">{review.message ?? ''}</p>
        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
          <button className={buttonClass} onClick={() => onClose()} ref={closeRef} type="button">{COPY.close}</button>
          {review.phase === 'complete' ? <button className={buttonClass} onClick={() => onClose(true)} type="button">{COPY.return}</button> : null}
        </div>
      </div>
    </Dialog>
  );
}
