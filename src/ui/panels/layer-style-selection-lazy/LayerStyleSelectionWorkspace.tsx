import { useId, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';

import type { LayerStylePreset } from '@/engine/layerStylePresets';
import { filterLayerStylePresets, LAYER_STYLE_LABELS } from '@/lib/layer/layerStyleMeta';
import type { LayerStyleSelectionChoice } from '@/lib/layer/layerStyleSelection';
import { DIALOG_BODY_CLASS, DIALOG_HEADER_CLASS, DIALOG_TITLE_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
import type { LayerStyleSelectionPhase } from '@/ui/panels/useLayerStyleSelectionWorkflow';
import type { LayerStyleSelectionReview } from './layerStyleSelectionReviewModel';
import { LAYER_STYLE_SELECTION_REVIEW_COPY as COPY } from './layerStyleSelectionReviewCopy';

export { buildLayerStyleSelectionReview, chooseLayerStyleSelectionPreset, layerStyleSelectionReviewMatches } from './layerStyleSelectionReviewModel';
export { LAYER_STYLE_SELECTION_COMMAND_LABEL, layerStyleSelectionSuccessorMatches, layerStylePresetDefinitionMatches, resolveLayerStyleSelectionPreset } from '@/lib/layer/layerStyleSelection';

export interface LayerStyleSelectionWorkspaceProps {
  readonly review: LayerStyleSelectionReview;
  readonly documentName: string;
  readonly phase: LayerStyleSelectionPhase;
  readonly message: string;
  readonly bindContent: (node: HTMLElement | null) => void;
  readonly onPresent: () => boolean;
  readonly onChoose: (choice: LayerStyleSelectionChoice) => void;
  readonly onApply: () => void;
  readonly onClose: () => void;
}
const BUTTON = 'focus-ring min-h-11 rounded border border-control bg-input px-3 text-[12px] text-primary hover:bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50 md:min-h-9 [@media(pointer:coarse)]:min-h-11';
const TARGET_PAGE_SIZE = 10;
const PRESET_PAGE_SIZE = 12;
const STYLE_PAGE_SIZE = 8;

function Pager({ page, total, change }: { page: number; total: number; change: (page: number) => void }) {
  if (total <= 1) return null;
  return <div className="flex flex-wrap items-center gap-2 text-[12px] text-secondary">
    <button aria-disabled={page === 0} className={BUTTON} onClick={() => { if (page > 0) change(page - 1); }} type="button">{COPY.previous}</button>
    <span aria-live="polite">{COPY.page(page, total)}</span>
    <button aria-disabled={page + 1 >= total} className={BUTTON} onClick={() => { if (page + 1 < total) change(page + 1); }} type="button">{COPY.next}</button>
  </div>;
}

function Styles({ styles }: { styles: readonly (LayerStylePreset['styles'][number] & { readonly id?: string })[] }) {
  const [page, setPage] = useState(0);
  const total = Math.max(1, Math.ceil(styles.length / STYLE_PAGE_SIZE));
  const current = Math.min(page, total - 1);
  return <div className="space-y-2">
    {styles.length === 0 ? <p className="text-secondary">{COPY.noStyles}</p> : <ol className="space-y-2" start={current * STYLE_PAGE_SIZE + 1}>
      {styles.slice(current * STYLE_PAGE_SIZE, (current + 1) * STYLE_PAGE_SIZE).map((style, index) => <li className="min-w-0 rounded border border-border p-2" key={style.id ?? index}>
        <p className="break-words text-secondary">{COPY.ordered(current * STYLE_PAGE_SIZE + index)}</p>
        <p className="break-words font-medium text-primary">{LAYER_STYLE_LABELS[style.type]}</p>
        <p className="text-secondary">{style.enabled === false ? COPY.disabled : COPY.enabled}</p>
        {style.id !== undefined ? <p className="break-words text-secondary">{COPY.styleIdentity(style.id)}</p> : null}
        <dl className="mt-2 grid min-w-0 grid-cols-2 gap-x-3 gap-y-1">
          {Object.entries(style.params).map(([name, value]) => <div className="contents" key={name}>
            <dt className="min-w-0 break-words text-secondary">{COPY.params[name] ?? name}</dt>
            <dd className="min-w-0 break-words font-mono text-primary">{typeof value === 'boolean' ? value ? COPY.yes : COPY.no : String(value)}</dd>
          </div>)}
        </dl>
      </li>)}
    </ol>}
    <Pager change={setPage} page={current} total={total} />
  </div>;
}

/** Pagination changes mounted rows only; the complete captured selection remains the apply target. */
export function LayerStyleSelectionWorkspace({ review, documentName, phase, message, bindContent, onPresent, onChoose, onApply, onClose }: LayerStyleSelectionWorkspaceProps) {
  const [search, setSearch] = useState('');
  const [presetPage, setPresetPage] = useState(0);
  const [targetPage, setTargetPage] = useState(0);
  const firstChoiceRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);
  const fieldId = useId();
  const enabled = phase === 'ready';
  const options = filterLayerStylePresets(review.options, search);
  const presetPages = Math.max(1, Math.ceil(options.length / PRESET_PAGE_SIZE));
  const choicePage = Math.min(presetPage, presetPages - 1);
  const targetPages = Math.max(1, Math.ceil(review.members.length / TARGET_PAGE_SIZE));
  const memberPage = Math.min(targetPage, targetPages - 1);
  const blocked = !enabled || Boolean(review.reason) || !review.preset;
  return <DialogPrimitive.Root open onOpenChange={(open) => { if (!open && !composingRef.current) onClose(); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55" />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(800px,calc(100vw-24px))]' })}
        data-gimpshop-focus-layer="true" data-layer-style-selection-dialog="true" ref={bindContent}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (onPresent()) {
            if (enabled && firstChoiceRef.current) firstChoiceRef.current.focus({ preventScroll: true });
            else if (event.target instanceof HTMLElement) event.target.focus({ preventScroll: true });
          }
        }}
        onCompositionStart={() => { composingRef.current = true; }} onCompositionEnd={() => { composingRef.current = false; }}
        onEscapeKeyDown={(event) => { if (composingRef.current || event.isComposing || event.keyCode === 229) event.preventDefault(); }}>
        <div className={DIALOG_HEADER_CLASS}>
          <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
          <button className={BUTTON} onClick={() => { if (!composingRef.current) onClose(); }} type="button">{enabled ? COPY.close : COPY.done}</button>
        </div>
        <div className={DIALOG_BODY_CLASS + ' space-y-4'}>
          <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">{COPY.description}</DialogPrimitive.Description>
          <p className="break-words text-[12px] text-primary">{documentName}</p>
          <p className="text-[12px] leading-5 text-secondary">{COPY.behavior}</p>
          <p className="text-[12px] leading-5 text-secondary">{COPY.complete}</p>
          <p className="text-[12px] leading-5 text-secondary">{COPY.lockPolicy}</p>
          <fieldset className="min-w-0 space-y-2" disabled={!enabled}>
            <legend className="mb-2 text-[12px] font-medium text-primary">{COPY.choose}</legend>
            <label className="sr-only" htmlFor={fieldId + '-search'}>{COPY.searchLabel}</label>
            <input className="focus-ring min-h-11 w-full rounded border border-control bg-input px-3 text-[12px] text-primary placeholder:text-muted"
              id={fieldId + '-search'} onChange={(event) => { setSearch(event.currentTarget.value); setPresetPage(0); }}
              placeholder={COPY.search} ref={firstChoiceRef} type="search" value={search} />
            {search ? <button className={BUTTON} onClick={() => { if (!composingRef.current) { setSearch(''); setPresetPage(0); firstChoiceRef.current?.focus(); } }} type="button">{COPY.clear}</button> : null}
            <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
              {options.slice(choicePage * PRESET_PAGE_SIZE, (choicePage + 1) * PRESET_PAGE_SIZE).map((option, index) => <label
                className="flex min-h-11 min-w-0 cursor-pointer items-start gap-2 rounded border border-control bg-input p-3 text-[12px] text-primary hover:bg-hover has-[:checked]:border-accent has-[:checked]:bg-accent-surface has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
                key={option.source + ':' + option.id + ':' + index}>
                <input checked={review.choice?.source === option.source && review.choice.id === option.id} className="focus-ring mt-1 shrink-0 accent-accent"
                  disabled={!option.valid} name={fieldId + '-preset'} onChange={() => { if (enabled && !composingRef.current && option.valid) onChoose({ source: option.source, id: option.id }); }}
                  type="radio" value={option.source + ':' + option.id} />
                <span className="min-w-0 break-words">{COPY.option(option.label, option.source === 'builtin' ? COPY.builtIn : COPY.custom, option.count)}
                  {!option.valid ? <span className="mt-1 block text-secondary">{COPY.unavailablePreset}</span> : null}</span>
              </label>)}
            </div>
            {options.length === 0 ? <p className="text-[12px] text-secondary">{COPY.noPresets}</p> : null}
          </fieldset>
          <Pager change={(page) => { if (!composingRef.current) setPresetPage(page); }} page={choicePage} total={presetPages} />
          <section className="space-y-2 text-[12px]">
            <h3 className="font-medium text-primary">{COPY.appended}</h3>
            {review.preset ? <><p className="break-words text-primary">{review.preset.label}</p><Styles key={review.choice?.source + ':' + review.preset.id} styles={review.preset.styles} /></>
              : <p className="text-secondary">{COPY.chooseFirst}</p>}
          </section>
          <section className="space-y-2 text-[12px]">
            <h3 className="font-medium text-primary">{COPY.members(review.memberIds.length)}</h3>
            <ol className="space-y-3" start={memberPage * TARGET_PAGE_SIZE + 1}>
              {review.members.slice(memberPage * TARGET_PAGE_SIZE, (memberPage + 1) * TARGET_PAGE_SIZE).map((member, index) => <li className="min-w-0 space-y-2 rounded border border-border bg-input p-3" key={member.id + ':' + index}>
                <p className="break-words font-medium text-primary">{member.path}</p>
                <p className="break-words text-secondary">{COPY.identity(member.id)}</p>
                {member.block ? <p className="rounded border border-warn-border bg-warn-surface p-2 leading-5 text-primary">{member.block}</p> : null}
                {member.hidden ? <p className="text-secondary">{COPY.hidden}</p> : null}
                {member.collapsed ? <p className="text-secondary">{COPY.collapsed}</p> : null}
                {member.locked ? <p className="text-secondary">{COPY.locked}</p> : null}
                {review.preset ? <p className="text-primary">{COPY.stack(member.styles.length, review.preset.styles.length)}</p> : null}
                <h4 className="font-medium text-primary">{COPY.current}</h4>
                <Styles styles={member.styles} />
              </li>)}
            </ol>
            <Pager change={(page) => { if (!composingRef.current) setTargetPage(page); }} page={memberPage} total={targetPages} />
          </section>
          <p aria-atomic="true" className="min-h-5 break-words text-[12px] leading-5 text-primary" role="status">
            {message || review.reason || (review.preset ? COPY.appends(review.preset.styles.length, review.memberIds.length) : COPY.chooseFirst)}
          </p>
          <div className="sticky bottom-0 -mx-4 -mb-4 flex flex-wrap justify-end gap-2 border-t border-border bg-panel px-4 py-3">
            <button className={BUTTON} onClick={() => { if (!composingRef.current) onClose(); }} type="button">{enabled ? COPY.close : COPY.done}</button>
            <button aria-disabled={blocked} className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 text-[12px] text-white hover:bg-action-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50 md:min-h-9 [@media(pointer:coarse)]:min-h-11"
              onClick={() => { if (!blocked && !composingRef.current) onApply(); }} type="button">{COPY.apply}</button>
          </div>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
