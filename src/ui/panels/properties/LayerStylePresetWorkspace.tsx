import { useId, useRef, type ReactNode } from 'react';
import { Layers, Type as TypeIcon } from 'lucide-react';
import { LAYER_STYLE_LABELS } from '@/lib/layer/layerStyleMeta';
import { countNoun } from '@/lib/shell/copyFormat';
import type { LayerStyleType } from '@/model/Layer';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import type { LayerStylePresetReview } from './useLayerStylePresetWorkflow';
import { STYLE_PRESET_COPY, STYLE_PRESET_REASON_COPY, savedStylePresetText, stylePresetPosition } from './stylePresetCopy';

interface StyleReview {
  readonly visit: number; readonly name: string; readonly stale: boolean; readonly phase: 'review' | 'writing' | 'result';
  readonly candidate: unknown; readonly message: string;
  readonly result: { code: 'stored'; preset: { id: string; label: string } }
    | { code: 'refused' | 'uncertain'; preset: { id: string; label: string } | null; reason: keyof typeof STYLE_PRESET_REASON_COPY } | null;
}
export interface StylePresetWorkspaceActions {
  readonly onNameChange: (name: string) => void; readonly onSave: () => void; readonly onRefresh: () => void;
  readonly onClose: () => void; readonly onShow: () => void;
}
interface WorkspaceProps extends StylePresetWorkspaceActions {
  readonly review: StyleReview | null; readonly title: string; readonly description: string; readonly showLabel: string; readonly settings: ReactNode;
  readonly kind: 'layer' | 'type'; readonly subtitle: string; readonly settingsLabel: string;
}

const NAME_FIELD_CLASS = 'focus-ring h-8 w-full min-w-0 rounded border-0 bg-control-fill px-2.5 text-[13px] text-primary '
  + 'transition-colors duration-150 ease-pro placeholder:text-muted hover:bg-control-fill-hover read-only:hover:bg-control-fill';

export function StylePresetWorkspace({ review, title, description, showLabel, settings, kind, subtitle, settingsLabel, onNameChange, onSave, onRefresh, onClose, onShow }: WorkspaceProps) {
  const nameRef = useRef<HTMLInputElement>(null);
  const reasonId = useId();
  const visit = review?.visit ?? null;
  const composition = useRef({ visit, active: false, implicitSubmitBlocked: false });
  if (composition.current.visit !== visit) composition.current = { visit, active: false, implicitSubmitBlocked: false };
  const stored = review?.result?.code === 'stored';
  const writing = review?.phase === 'writing';
  const canSave = Boolean(review && !writing && !stored && !review.stale && review.name.trim());
  const needsName = Boolean(review && !stored && !review.name.trim());
  const formId = `${reasonId}-form`;
  const footer = review ? <>
    <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} disabled={writing} onClick={onClose}>{stored ? STYLE_PRESET_COPY.done : STYLE_PRESET_COPY.cancel}</button>
    {stored
      ? <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={writing} onClick={onShow}>{showLabel}</button>
      : <button type="submit" form={formId} className={`${DIALOG_SUBMIT_BUTTON_CLASS} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`} aria-disabled={!canSave} aria-describedby={needsName ? reasonId : undefined}>
        {review.result ? STYLE_PRESET_COPY.retry : STYLE_PRESET_COPY.save}</button>}
  </> : null;
  return <Dialog open={Boolean(review)} onOpenChange={open => { if (!open && !writing) onClose(); }} title={title} icon={kind === 'type' ? TypeIcon : Layers} tone="tool" subtitle={subtitle} footer={footer}
    initialFocusRef={nameRef} dismissable={!writing} showCloseButton={!writing}>
    {review ? <form id={formId} className="grid gap-4" aria-busy={writing}
      onKeyDownCapture={event => { composition.current.implicitSubmitBlocked = composition.current.active || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229; }}
      onPointerDownCapture={() => { if (!composition.current.active) composition.current.implicitSubmitBlocked = false; }}
      onSubmit={event => { event.preventDefault(); if (canSave && !composition.current.active && !composition.current.implicitSubmitBlocked) onSave(); }}>
      <p className="text-[12px] leading-5 text-secondary">{description}</p>
      <label className="grid gap-1.5"><span className={DIALOG_SECTION_LABEL_CLASS}>{STYLE_PRESET_COPY.name}</span>
        <input ref={nameRef} className={NAME_FIELD_CLASS}
          onCompositionStart={() => { composition.current.active = true; }} onCompositionEnd={() => { composition.current.active = false; }}
          value={review.name} readOnly={Boolean(review.candidate) || writing} onChange={event => onNameChange(event.currentTarget.value)} />
      </label>
      <div className="grid gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className={DIALOG_SECTION_LABEL_CLASS}>{settingsLabel}</p>
          <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} disabled={writing || stored} onClick={onRefresh}>{STYLE_PRESET_COPY.refresh}</button>
        </div>
        <div className="max-h-64 overflow-y-auto overscroll-contain rounded-floating bg-control-fill">{settings}</div>
      </div>
      <div role="status" aria-live="polite" aria-atomic="true" className="text-[12px] leading-5 text-secondary">
        {review.stale && !stored ? <p>{STYLE_PRESET_COPY.stale}</p> : null}
        {review.message ? <p>{review.message}</p> : null}
        {review.result ? review.result.code === 'stored' ? <p data-saved-style-preset-id={review.result.preset.id}>{savedStylePresetText(review.result.preset.label)}</p>
          : <><p>{review.result.code === 'refused' ? STYLE_PRESET_COPY.refused : STYLE_PRESET_COPY.uncertain}</p><p>{STYLE_PRESET_REASON_COPY[review.result.reason]}</p></> : null}
      </div>
      {needsName ? <p id={reasonId} className="text-[12px] leading-5 text-secondary">{STYLE_PRESET_COPY.nameFirst}</p> : null}
    </form> : null}
  </Dialog>;
}

interface LayerStylePresetWorkspaceProps extends StylePresetWorkspaceActions {
  readonly review: LayerStylePresetReview | null;
  readonly paramLabel: (type: LayerStyleType, name: string) => string;
}
export function LayerStylePresetWorkspace({ review, paramLabel, ...actions }: LayerStylePresetWorkspaceProps) {
  const settings = <ol className="flex flex-col divide-y divide-hairline">{review?.definition.map((style, index) => <li key={index} className="px-3 py-2 text-[12px]">
    <p className="text-secondary">{stylePresetPosition(index)}</p><p className="text-primary">{LAYER_STYLE_LABELS[style.type]}</p>
    <p className="text-secondary">{style.enabled === false ? STYLE_PRESET_COPY.disabled : STYLE_PRESET_COPY.enabled}</p>
    <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2 text-secondary">{Object.entries(style.params).map(([name, value]) => <div key={name} className="contents">
      <dt className="break-words">{paramLabel(style.type, name)}</dt><dd className="break-words">{typeof value === 'boolean' ? value ? STYLE_PRESET_COPY.yes : STYLE_PRESET_COPY.no : String(value)}</dd>
    </div>)}</dl>
  </li>)}</ol>;
  return <StylePresetWorkspace {...actions} review={review} title={STYLE_PRESET_COPY.fxTitle} description={STYLE_PRESET_COPY.fxDescription} showLabel={STYLE_PRESET_COPY.showFX} settings={settings}
    kind="layer" subtitle={countNoun(review?.definition.length ?? 0, 'style')} settingsLabel="Styles" />;
}
