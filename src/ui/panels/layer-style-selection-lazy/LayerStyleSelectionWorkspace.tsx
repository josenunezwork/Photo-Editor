import { useId, useRef, useState, type CSSProperties } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Paintbrush, Search, X } from 'lucide-react';

import { getLayerStylePreset, type LayerStylePreset } from '@/engine/layerStylePresets';
import { filterLayerStylePresets, LAYER_STYLE_LABELS } from '@/lib/layer/layerStyleMeta';
import type { LayerStyleSelectionChoice } from '@/lib/layer/layerStyleSelection';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { useEditorStore } from '@/state/editorStore';
import { DIALOG_BODY_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_HEADER_RICH_CLASS, DIALOG_PINNED_FOOTER_CLASS, DIALOG_RICH_TITLE_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBTITLE_CLASS, dialogSurfaceClass, DIALOG_OVERLAY_CLASS } from '@/ui/primitives/dialogLayout';
import { useQuietCloseTooltip } from '@/ui/primitives/Dialog';
import { DIALOG_SECTION_LABEL_CLASS, DialogChecklist, DialogDetails, DialogIconTile, DialogPreviewStrip, type DialogFact } from '@/ui/primitives/dialogParts';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';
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
const BUTTON = 'btn btn-ghost focus-ring mo-press min-h-8 rounded px-2 text-[12px] font-medium text-secondary hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11';
const TARGET_PAGE_SIZE = 10;
const PRESET_PAGE_SIZE = 12;
const STYLE_PAGE_SIZE = 8;
const STRIP_MAX = 6;
const CARD = 'relative flex min-h-11 min-w-0 cursor-pointer items-center gap-2.5 rounded-floating bg-control-fill p-2.5 text-left shadow-[inset_0_0_0_1px_var(--hairline)] '
  + 'transition-[background-color,box-shadow] duration-150 ease-pro hover:bg-control-fill-hover '
  + 'has-[:checked]:bg-accent-surface has-[:checked]:shadow-[inset_0_0_0_1.5px_var(--accent)] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent '
  + 'has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-40';

type SwatchStyle = { readonly type: LayerStylePreset['styles'][number]['type']; readonly params?: Record<string, number | string | boolean> };
const colorOf = (style: SwatchStyle, key: string, fallback: string) => {
  const value = style.params?.[key];
  return typeof value === 'string' && /^#[0-9a-f]{3,8}$/i.test(value) ? value : fallback;
};

/** A small CSS picture of a preset: fill, ring, shadow and glow by style type. Decorative; the label names the preset. */
export function layerStyleSwatchCss(styles: readonly SwatchStyle[]): CSSProperties {
  const shadows: string[] = [];
  let background = 'linear-gradient(160deg, #c9ccd3, #8b9099)';
  for (const style of styles) {
    switch (style.type) {
      case 'color-overlay': background = colorOf(style, 'color', '#6b8afd'); break;
      case 'gradient-overlay': background = `linear-gradient(135deg, ${colorOf(style, 'color1', '#6b8afd')}, ${colorOf(style, 'color2', '#f472b6')})`; break;
      case 'stroke': shadows.unshift(`0 0 0 2px ${colorOf(style, 'color', '#101014')}`); break;
      case 'drop-shadow': shadows.push(`2px 3px 5px ${colorOf(style, 'color', '#000000')}99`); break;
      case 'outer-glow': shadows.push(`0 0 8px 1px ${colorOf(style, 'color', '#22e0ff')}`); break;
      case 'inner-shadow': shadows.push(`inset 2px 2px 4px ${colorOf(style, 'color', '#000000')}99`); break;
      case 'inner-glow': shadows.push(`inset 0 0 6px ${colorOf(style, 'color', '#fff3b0')}`); break;
      case 'bevel-emboss': shadows.push('inset 1px 1px 0 rgba(255,255,255,.7)', 'inset -1px -1px 0 rgba(0,0,0,.45)'); break;
    }
  }
  return { background, boxShadow: shadows.join(', ') || undefined };
}

function StyleSwatch({ styles }: { styles: readonly SwatchStyle[] }) {
  return <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-inset" data-style-swatch="true">
    <span className="h-5 w-5 rounded-[5px]" style={layerStyleSwatchCss(styles)} />
  </span>;
}

function Pager({ page, total, change }: { page: number; total: number; change: (page: number) => void }) {
  if (total <= 1) return null;
  return <div className="flex flex-wrap items-center gap-2 text-[12px] text-secondary">
    <button aria-disabled={page === 0} className={BUTTON} onClick={() => { if (page > 0) change(page - 1); }} type="button">{COPY.previous}</button>
    <span aria-live="polite" className="tabular-nums">{COPY.page(page, total)}</span>
    <button aria-disabled={page + 1 >= total} className={BUTTON} onClick={() => { if (page + 1 < total) change(page + 1); }} type="button">{COPY.next}</button>
  </div>;
}

function Styles({ styles }: { styles: readonly (LayerStylePreset['styles'][number] & { readonly id?: string })[] }) {
  const [page, setPage] = useState(0);
  const total = Math.max(1, Math.ceil(styles.length / STYLE_PAGE_SIZE));
  const current = Math.min(page, total - 1);
  return <div className="space-y-2">
    {styles.length === 0 ? <p className="p-6 text-center text-[12px] text-secondary">{COPY.noStyles}</p> : <ol className="flex flex-col divide-y divide-hairline rounded-floating bg-control-fill" start={current * STYLE_PAGE_SIZE + 1}>
      {styles.slice(current * STYLE_PAGE_SIZE, (current + 1) * STYLE_PAGE_SIZE).map((style, index) => <li className="min-w-0 px-3 py-2" key={style.id ?? index}>
        <div className="flex items-center gap-2">
          <StyleSwatch styles={[style]} />
          <div className="min-w-0 flex-1">
            <p className="break-words font-medium text-primary">{LAYER_STYLE_LABELS[style.type]}</p>
            <p className="break-words text-[11px] text-muted">{COPY.ordered(current * STYLE_PAGE_SIZE + index)} · {style.enabled === false ? COPY.disabled : COPY.enabled}
              {style.id !== undefined ? <span className="sr-only"> · {COPY.styleIdentity(style.id)}</span> : null}</p>
          </div>
        </div>
        <dl className="mt-1.5 grid min-w-0 grid-cols-2 gap-x-3 gap-y-0.5 text-[11px]">
          {Object.entries(style.params).map(([name, value]) => <div className="flex min-w-0 justify-between gap-2" key={name}>
            <dt className="min-w-0 break-words text-muted">{COPY.params[name] ?? name}</dt>
            <dd className="min-w-0 break-words tabular-nums text-primary">{typeof value === 'boolean' ? value ? COPY.yes : COPY.no : String(value)}</dd>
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
  const thumbnails = useEditorStore((state) => state.layerThumbnails);
  const enabled = phase === 'ready';
  const options = filterLayerStylePresets(review.options, search);
  const presetPages = Math.max(1, Math.ceil(options.length / PRESET_PAGE_SIZE));
  const choicePage = Math.min(presetPage, presetPages - 1);
  const targetPages = Math.max(1, Math.ceil(review.members.length / TARGET_PAGE_SIZE));
  const memberPage = Math.min(targetPage, targetPages - 1);
  const blocked = !enabled || Boolean(review.reason) || !review.preset;
  const closeMeta = dialogCloseMeta(COPY.title);
  const closeTooltip = useQuietCloseTooltip(true);
  const close = () => { if (!composingRef.current) onClose(); };
  const facts: DialogFact[] = review.members.map((member) => member.block
    ? { label: COPY.blockedRow(member.path, member.block), tone: 'danger' }
    : { label: member.path, value: review.preset ? COPY.stack(member.styles.length, review.preset.styles.length) : undefined, tone: review.preset ? 'success' : 'muted' });
  const status = message || review.reason || (review.preset ? COPY.appends(review.preset.styles.length, review.memberIds.length) : COPY.chooseFirst);
  return <DialogPrimitive.Root open onOpenChange={(open) => { if (!open && !composingRef.current) onClose(); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={DIALOG_OVERLAY_CLASS + ' backdrop-blur-[2px]'} />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(680px,calc(100vw-24px))]' })}
        data-gimpshop-focus-layer="true" data-layer-style-selection-dialog="true"
        onKeyDownCapture={closeTooltip.wake}
        onPointerMove={closeTooltip.wake}
        ref={bindContent}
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
        <div className={DIALOG_HEADER_RICH_CLASS}>
          <div className="flex min-w-0 items-center gap-3">
            <DialogIconTile icon={Paintbrush} tone="tool" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <DialogPrimitive.Title className={DIALOG_RICH_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className={DIALOG_SUBTITLE_CLASS}>{COPY.description}</DialogPrimitive.Description>
            </div>
          </div>
          <Tooltip content={closeMeta.tooltip} {...closeTooltip.tooltip} side="bottom">
            <IconButton label={closeMeta.ariaLabel} onClick={close} size="sm"><X aria-hidden="true" className="h-4 w-4" /></IconButton>
          </Tooltip>
        </div>
        <div className={DIALOG_BODY_CLASS + ' space-y-4 pt-1'}>
          <section aria-labelledby={fieldId + '-targets'} className="space-y-2">
            <h3 className={DIALOG_SECTION_LABEL_CLASS + ' break-words normal-case tracking-normal'} id={fieldId + '-targets'}>{COPY.targets(review.memberIds.length, documentName)}</h3>
            {review.members.slice(0, STRIP_MAX).every((member) => thumbnails[member.id]?.layer)
              ? <DialogPreviewStrip images={review.members.slice(0, STRIP_MAX).map((member) => ({ src: thumbnails[member.id]?.layer ?? '', alt: member.path }))}
                label={COPY.members(review.memberIds.length)} max={STRIP_MAX} total={review.memberIds.length} />
              : <ul aria-label={COPY.members(review.memberIds.length)} className="flex flex-wrap items-center gap-1.5" data-style-member-chips="">
                {review.members.slice(0, STRIP_MAX).map((member) => <li className="max-w-full truncate rounded-full bg-control-fill px-2.5 py-1 text-[12px] text-secondary" key={member.id} title={member.path}>{member.path}</li>)}
                {review.memberIds.length > STRIP_MAX ? <li className="numeric px-1 text-[12px] text-muted">+{review.memberIds.length - STRIP_MAX}</li> : null}
              </ul>}
          </section>
          <fieldset className="min-w-0 space-y-2" disabled={!enabled}>
            <legend className={DIALOG_SECTION_LABEL_CLASS + ' mb-2'}>{COPY.choose}</legend>
            <label className="sr-only" htmlFor={fieldId + '-search'}>{COPY.searchLabel}</label>
            <div className="relative flex items-center gap-2">
              <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted" />
              <input className="focus-ring h-8 w-full rounded bg-control-fill pl-8 pr-3 text-[13px] text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(pointer:coarse)]:h-11"
                id={fieldId + '-search'} onChange={(event) => { setSearch(event.currentTarget.value); setPresetPage(0); }}
                placeholder={COPY.search} ref={firstChoiceRef} type="search" value={search} />
              {search ? <button className={BUTTON + ' shrink-0'} onClick={() => { if (!composingRef.current) { setSearch(''); setPresetPage(0); firstChoiceRef.current?.focus(); } }} type="button">{COPY.clear}</button> : null}
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3">
              {options.slice(choicePage * PRESET_PAGE_SIZE, (choicePage + 1) * PRESET_PAGE_SIZE).map((option, index) => <label className={CARD}
                key={option.source + ':' + option.id + ':' + index}>
                <input aria-describedby={option.valid ? undefined : fieldId + '-invalid'} aria-label={COPY.option(option.label, option.source === 'builtin' ? COPY.builtIn : COPY.custom, option.count)}
                  checked={review.choice?.source === option.source && review.choice.id === option.id} className="peer sr-only"
                  disabled={!option.valid} name={fieldId + '-preset'} onChange={() => { if (enabled && !composingRef.current && option.valid) onChoose({ source: option.source, id: option.id }); }}
                  type="radio" value={option.source + ':' + option.id} />
                <StyleSwatch styles={(option.source === 'builtin' ? getLayerStylePreset(option.id)?.styles : undefined) ?? option.styles} />
                <span aria-hidden="true" className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-primary">{option.label}</span>
                  <span className="block truncate text-[11px] text-muted">{COPY.optionHint(option.source === 'builtin' ? COPY.builtIn : COPY.custom, option.count)}</span>
                </span>
              </label>)}
            </div>
            {options.some((option) => !option.valid) ? <p className="text-[11px] text-muted" id={fieldId + '-invalid'}>{COPY.unavailablePreset}</p> : null}
            {options.length === 0 ? <p className="p-6 text-center text-[12px] text-secondary">{COPY.noPresets}</p> : null}
          </fieldset>
          <Pager change={(page) => { if (!composingRef.current) setPresetPage(page); }} page={choicePage} total={presetPages} />
          <section aria-labelledby={fieldId + '-result'} className="space-y-2">
            <h3 className={DIALOG_SECTION_LABEL_CLASS} id={fieldId + '-result'}>{COPY.members(review.memberIds.length)}</h3>
            <DialogChecklist facts={facts} label={COPY.targetList} />
          </section>
          <DialogDetails summary={COPY.howItWorks}>
            <div className="space-y-2 leading-5"><p>{COPY.behavior}</p><p>{COPY.complete}</p><p>{COPY.lockPolicy}</p></div>
          </DialogDetails>
          {review.preset ? <DialogDetails summary={COPY.presetStyles(review.preset.styles.length)}>
            <p className="mb-2 break-words text-primary">{COPY.appended}: {review.preset.label}</p>
            <Styles key={review.choice?.source + ':' + review.preset.id} styles={review.preset.styles} />
          </DialogDetails> : null}
          <DialogDetails summary={COPY.layerDetails(review.memberIds.length)}>
            <ol className="space-y-3" start={memberPage * TARGET_PAGE_SIZE + 1}>
              {review.members.slice(memberPage * TARGET_PAGE_SIZE, (memberPage + 1) * TARGET_PAGE_SIZE).map((member, index) => <li className="min-w-0 space-y-1.5" key={member.id + ':' + index}>
                <p className="break-words font-medium text-primary" title={COPY.identity(member.id)}>{member.path}</p>
                {member.block ? <p className="rounded bg-danger-surface px-2 py-1 leading-5 text-primary">{member.block}</p> : null}
                {member.hidden ? <p className="text-muted">{COPY.hidden}</p> : null}
                {member.collapsed ? <p className="text-muted">{COPY.collapsed}</p> : null}
                {member.locked ? <p className="text-muted">{COPY.locked}</p> : null}
                <h4 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.current}</h4>
                <Styles styles={member.styles} />
              </li>)}
            </ol>
            <Pager change={(page) => { if (!composingRef.current) setTargetPage(page); }} page={memberPage} total={targetPages} />
          </DialogDetails>
          <p aria-atomic="true" className={'min-h-5 break-words rounded-floating px-3 py-2 text-[12px] leading-5 text-primary ' + (message || review.reason ? 'bg-warn-surface' : 'bg-accent-surface')} role="status">
            {status}
          </p>
        </div>
        <div className={DIALOG_PINNED_FOOTER_CLASS}>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={close} type="button">{enabled ? COPY.close : COPY.done}</button>
          <button aria-disabled={blocked} className={DIALOG_SUBMIT_BUTTON_CLASS}
            onClick={() => { if (!blocked && !composingRef.current) onApply(); }} type="button">{COPY.apply}</button>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
