import { useId, useLayoutEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ArrowRight, Copy, Layers, Search, X } from 'lucide-react';

import { getOpDefinition } from '@/engine/ops/registry';
import { effectParamDisplayLabel } from '@/lib/effect/effectParamLabels';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { useEditorStore } from '@/state/editorStore';
import type { EffectSettingsReuseOwner, EffectSettingsReuseResult } from '@/ui/panels/properties/effectSettingsReuseOwner';
import { reuseOwnsState } from '@/ui/panels/properties/effectSettingsReuseOwner';
import { ChoiceControl } from '@/ui/primitives/Checkbox';
import { useQuietCloseTooltip } from '@/ui/primitives/Dialog';
import {
  DIALOG_BODY_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_HEADER_RICH_CLASS,
  DIALOG_RICH_TITLE_CLASS,
  DIALOG_SCROLL_HINT_STYLE,
  DIALOG_SPLIT_FOOTER_CLASS,
  DIALOG_SUBTITLE_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  dialogSurfaceClass,
} from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails, DialogEmptyState, DialogIconTile } from '@/ui/primitives/dialogParts';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { applyEffectSettingsReuse, type EffectSettingsReuseApply } from './effectSettingsReuseApply';
import { boundedReuseName, captureReuseValues, REUSE_PAGE_SIZE, reuseArrayLabels, reuseSourceCurrent, reuseSourcePage, reuseValueEqual,
  type ReuseRequest, type ReuseSource, type ReuseValue, type ReuseValues } from './effectSettingsReuseModel';
import { REUSE_REVIEW_COPY as COPY, reuseValueText } from './effectSettingsReuseCopy';

export interface EffectSettingsReuseProps {
  readonly owner: EffectSettingsReuseOwner;
  readonly available: boolean;
  readonly message: string;
  readonly onClose: () => void;
  readonly onPresent: (owner: EffectSettingsReuseOwner) => boolean;
  readonly opener: WeakRef<HTMLElement>;
  readonly dispatch: (owner: EffectSettingsReuseOwner, request: ReuseRequest, apply: EffectSettingsReuseApply) => EffectSettingsReuseResult;
}
interface ReviewDraft {
  readonly original: ReuseValues | null;
  readonly destination: string;
  readonly sources: ReturnType<typeof reuseSourcePage>;
  readonly source: ReuseSource | null;
  readonly values: ReuseValues | null;
  readonly fields: readonly string[];
  readonly query: string;
  readonly page: number;
}

const PAGE_BUTTON =
  'focus-ring rounded bg-control-fill px-2.5 py-1 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 [@media(pointer:coarse)]:min-h-11';

function Value({ value }: { readonly value: ReuseValue }) {
  return <span className="break-words tabular-nums [overflow-wrap:anywhere]">{Array.isArray(value) ? value.map(reuseValueText).join(' / ') : reuseValueText(value)}</span>;
}

/** Search stays mounted and uncontrolled so comparison choices never replace composing text or native text Undo. */
export function EffectSettingsReuse({ owner, available, message, onClose, onPresent, opener, dispatch }: EffectSettingsReuseProps) {
  const [draft, setDraft] = useState<ReviewDraft>(() => {
    const node = owner.node.deref();
    const original = node ? captureReuseValues(node) : null;
    return { original, destination: COPY.source(getOpDefinition(owner.type).label, boundedReuseName(owner.layer.deref()?.name ?? ''),
      (owner.layer.deref()?.effects.findIndex((entry) => entry.id === owner.sourceId) ?? -1) + 1,
      (owner.document.deref()?.layers.findIndex((layer) => layer.id === owner.layerId) ?? -1) + 1),
      sources: reuseSourcePage(owner, '', 0, original !== null), source: null, values: null, fields: [], query: '', page: 0 };
  });
  const [feedback, setFeedback] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const focusedControlRef = useRef<WeakRef<HTMLElement> | null>(null);
  const interactionRef = useRef<{ presented: boolean; finished: boolean; composing: boolean; searchStart: string | null }>({
    presented: false, finished: false, composing: false, searchStart: '',
  });
  const baseId = useId();
  const helpId = `${baseId}-help`;
  const searchId = `${baseId}-search`;
  const definition = getOpDefinition(owner.type);
  const enabled = available && !interactionRef.current.finished && draft.original !== null;
  const page = draft.sources;
  const closeMeta = dialogCloseMeta(COPY.title);
  const closeTooltip = useQuietCloseTooltip(true);
  const composing = () => interactionRef.current.composing;
  const canChange = () => {
    if (!enabled || interactionRef.current.finished) return false;
    if (composing()) { setFeedback(COPY.composing); return false; }
    if ((searchRef.current?.value.length ?? 0) > 128) { setFeedback(COPY.longDraft); return false; }
    if (!reuseOwnsState(owner, useEditorStore.getState())) { setFeedback(COPY.stale); return false; }
    return true;
  };
  const choose = (source: ReuseSource) => {
    if (!canChange()) return;
    const document = useEditorStore.getState().document;
    const node = source.node.deref();
    const values = node && captureReuseValues(node);
    if (!document || !values || !reuseSourceCurrent(source, document, owner.type) || !draft.original) {
      setFeedback(COPY.stale); return;
    }
    const original = draft.original;
    setDraft((previous) => ({ ...previous, source, values,
      fields: definition.params.filter((spec) => !reuseValueEqual(original[spec.name], values[spec.name])).map((spec) => spec.name) }));
    setFeedback('');
  };
  useLayoutEffect(() => {
    if (enabled || !interactionRef.current.presented) return;
    const active = globalThis.document.activeElement;
    const dialog = closeRef.current?.closest('[data-effect-settings-reuse-review]');
    const focusedControl = focusedControlRef.current?.deref();
    // The focus handler also covers Radix restoring container focus after this layout effect.
    if (globalThis.document.hasFocus() && active instanceof HTMLElement && dialog?.contains(active)
      && (active.matches(':disabled') || (active === dialog && focusedControl?.matches(':disabled')))) {
      closeRef.current?.focus({ preventScroll: true });
    }
  }, [enabled]);

  return <DialogPrimitive.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(700px,calc(100vw-24px))]' }) + ' data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out'}
        data-effect-settings-reuse-review={owner.token} data-gimpshop-focus-layer="true"
        onKeyDownCapture={closeTooltip.wake}
        onPointerMove={closeTooltip.wake}
        onFocusCapture={(event) => {
          if (!enabled && interactionRef.current.presented && event.target === event.currentTarget
            && globalThis.document.hasFocus() && focusedControlRef.current?.deref()?.matches(':disabled')) {
            closeRef.current?.focus({ preventScroll: true });
          } else if (event.target instanceof HTMLElement && event.target !== event.currentTarget) {
            focusedControlRef.current = new WeakRef(event.target);
          }
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (!onPresent(owner)) return;
          interactionRef.current.presented = true;
          closeRef.current?.focus({ preventScroll: true });
        }} onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!interactionRef.current.presented || globalThis.document.visibilityState !== 'visible' || !globalThis.document.hasFocus()) return;
          const active = globalThis.document.activeElement;
          if (active instanceof HTMLElement && active.isConnected && active !== globalThis.document.body
            && active !== globalThis.document.documentElement && !active.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]')) return;
          const target = opener.deref();
          if (target?.isConnected && target.getClientRects().length > 0 && getComputedStyle(target).visibility === 'visible'
            && !target.closest('[hidden], [inert], [aria-hidden="true"]')) target.focus({ preventScroll: true });
        }} onEscapeKeyDown={(event) => {
          if (event.isComposing || event.keyCode === 229 || composing() || escapeBelongsToActiveDraft(event.target)) event.preventDefault();
        }}>
        <div className={DIALOG_HEADER_RICH_CLASS}>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <DialogIconTile icon={Copy} tone="tool" />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <DialogPrimitive.Title className={DIALOG_RICH_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
              <p className={DIALOG_SUBTITLE_CLASS + ' [overflow-wrap:anywhere]'} title={draft.destination}>{COPY.destination(draft.destination)}</p>
            </div>
          </div>
          <Tooltip content={closeMeta.tooltip} {...closeTooltip.tooltip} side="bottom"><DialogPrimitive.Close asChild>
            <IconButton label={closeMeta.ariaLabel} size="lg"><X aria-hidden="true" className="h-4 w-4" /></IconButton>
          </DialogPrimitive.Close></Tooltip>
        </div>
        <div className={DIALOG_BODY_CLASS + ' dialog-scroll-hint space-y-4 pt-1'} style={DIALOG_SCROLL_HINT_STYLE}>
          <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">{COPY.description}</DialogPrimitive.Description>
          <span className="sr-only" id={helpId}>{COPY.preservation}</span>

          <section aria-label={COPY.sources} className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.sources}</h3>
              {enabled ? <span className="text-[11px] tabular-nums text-muted">{COPY.page(draft.page, page.total)}</span> : null}
            </div>
            <label className="focus-ring-within flex h-9 items-center gap-2 rounded bg-control-fill px-2.5 text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(pointer:coarse)]:min-h-11" htmlFor={searchId}>
              <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
              <input aria-describedby={helpId} aria-disabled={!enabled || undefined} aria-label={COPY.search} autoComplete="off"
                className="h-full min-w-0 flex-1 bg-transparent text-[12px] text-primary outline-none placeholder:text-muted"
                defaultValue="" id={searchId} maxLength={128} placeholder={COPY.search} readOnly={!enabled && !composing()} ref={searchRef} type="search"
                onFocus={(event) => { interactionRef.current.searchStart = event.currentTarget.value.length <= 128 ? event.currentTarget.value : null; event.currentTarget.removeAttribute('data-draft-active'); }}
                onBlur={(event) => { event.currentTarget.removeAttribute('data-draft-active'); }}
                onCompositionStart={(event) => { interactionRef.current.composing = true; event.currentTarget.setAttribute('data-draft-active', 'true'); }}
                onCompositionEnd={(event) => {
                  interactionRef.current.composing = false;
                  if (!enabled || interactionRef.current.finished) { event.currentTarget.readOnly = true; return; }
                  if (event.currentTarget.value.length > 128) { setFeedback(COPY.longDraft); return; }
                  const query = event.currentTarget.value;
                  setDraft((previous) => ({ ...previous, query, page: 0, sources: reuseSourcePage(owner, query, 0, true) }));
                  if (query === interactionRef.current.searchStart) event.currentTarget.removeAttribute('data-draft-active');
                  setFeedback('');
                }} onInput={(event) => {
                  if (!enabled || interactionRef.current.finished) return;
                  if (event.currentTarget.value !== interactionRef.current.searchStart) event.currentTarget.setAttribute('data-draft-active', 'true');
                  else event.currentTarget.removeAttribute('data-draft-active');
                  if (composing()) return;
                  if (event.currentTarget.value.length > 128) { setFeedback(COPY.longDraft); return; }
                  const query = event.currentTarget.value;
                  setDraft((previous) => ({ ...previous, query, page: 0, sources: reuseSourcePage(owner, query, 0, true) })); setFeedback('');
                }} onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composing()) return;
                  if (event.key === 'Escape' && escapeBelongsToActiveDraft(event.currentTarget)) {
                    event.preventDefault(); event.stopPropagation();
                    const restored = interactionRef.current.searchStart;
                    if (event.currentTarget.value.length > 128 || restored === null) {
                      event.currentTarget.setAttribute('data-draft-active', 'true');
                      setFeedback(COPY.longDraft);
                      return;
                    }
                    event.currentTarget.value = restored;
                    event.currentTarget.removeAttribute('data-draft-active');
                    if (enabled && !interactionRef.current.finished) {
                      setDraft((previous) => ({ ...previous, query: restored, page: 0, sources: reuseSourcePage(owner, restored, 0, true) }));
                      setFeedback('');
                    }
                  } else if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); }
                }} />
            </label>
            {page.rows.length ? <fieldset className="space-y-1.5" disabled={!enabled}>
              <legend className="sr-only">{COPY.sources}</legend>
              {page.rows.map((source) => {
                const chosen = draft.source?.nodeId === source.nodeId && draft.source.layerId === source.layerId;
                return <ChoiceControl checked={chosen}
                  className={
                    'flex w-full rounded-floating px-3 transition-[background-color,box-shadow] duration-150 ease-pro ' +
                    (chosen
                      ? 'bg-accent-surface shadow-[inset_0_0_0_1.5px_var(--accent)]'
                      : 'bg-control-fill hover:bg-control-fill-hover')
                  }
                  key={JSON.stringify([source.layerId, source.nodeId])}
                  label={<span className="min-w-0 text-[12px] font-medium [overflow-wrap:anywhere]">{COPY.source(definition.label, source.name, source.position, source.layerPosition)}</span>}
                  name={owner.token + '-sources'} onChange={() => choose(source)} rowClassName="min-h-9 w-full py-1.5 [@media(pointer:coarse)]:min-h-11" type="radio" />;
              })}
            </fieldset> : <DialogEmptyState icon={Layers} message={draft.original ? COPY.empty : COPY.unsupported} />}
            {page.total > REUSE_PAGE_SIZE ? <div className="flex flex-wrap items-center gap-2">
              <button className={PAGE_BUTTON} disabled={!enabled || draft.page === 0} onClick={() => {
                if (canChange()) setDraft((previous) => ({ ...previous, page: previous.page - 1, sources: reuseSourcePage(owner, previous.query, previous.page - 1, true) }));
              }} type="button">{COPY.previous}</button>
              <button className={PAGE_BUTTON} disabled={!enabled || (draft.page + 1) * REUSE_PAGE_SIZE >= page.total} onClick={() => {
                if (canChange()) setDraft((previous) => ({ ...previous, page: previous.page + 1, sources: reuseSourcePage(owner, previous.query, previous.page + 1, true) }));
              }} type="button">{COPY.next}</button>
            </div> : null}
          </section>

          {draft.source && draft.values && draft.original ? <section aria-label={COPY.comparison} className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.comparison}</h3>
              <span className="truncate text-[11px] text-muted [overflow-wrap:anywhere]">{COPY.source(definition.label, draft.source.name, draft.source.position, draft.source.layerPosition)}</span>
            </div>
            <div className="divide-y divide-hairline overflow-hidden rounded-floating bg-control-fill">
              {definition.params.map((spec) => {
                const original = draft.original![spec.name];
                const source = draft.values![spec.name];
                const selected = draft.fields.includes(spec.name);
                const result = selected ? source : original;
                const changed = !reuseValueEqual(original, source);
                const labels = Array.isArray(original) ? reuseArrayLabels(owner.type, original.length) : null;
                return <div className="space-y-2 px-3 py-2.5" key={spec.name}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ChoiceControl checked={selected} disabled={!enabled || !changed}
                      label={<span className="inline-flex items-center gap-2">
                        <span className="font-medium">{COPY.reuse(effectParamDisplayLabel(owner.type, spec))}</span>
                        <span className={selected
                          ? 'rounded-full bg-accent-surface px-2 py-0.5 text-[10px] font-medium text-accent'
                          : 'rounded-full bg-control-fill-hover px-2 py-0.5 text-[10px] font-medium text-muted'}>
                          {selected ? COPY.appliedField : COPY.kept}
                        </span>
                      </span>}
                      onChange={(event) => {
                        if (!canChange()) return;
                        const checked = event.currentTarget.checked;
                        setDraft((previous) => ({ ...previous, fields: checked ? [...previous.fields, spec.name] : previous.fields.filter((field) => field !== spec.name) }));
                      }} rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" type="checkbox" />
                    <dl className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                      <div className="flex items-baseline gap-1.5">
                        <dt className="text-muted">{COPY.current}</dt>
                        <dd className="text-secondary"><Value value={original} /></dd>
                      </div>
                      <ArrowRight aria-hidden="true" className="h-3 w-3 shrink-0 text-muted" />
                      <div className="flex items-baseline gap-1.5">
                        <dt className="text-muted">{COPY.from}</dt>
                        <dd className="text-secondary"><Value value={source} /></dd>
                      </div>
                      <ArrowRight aria-hidden="true" className="h-3 w-3 shrink-0 text-muted" />
                      <div className="flex items-baseline gap-1.5">
                        <dt className="text-muted">{COPY.result}</dt>
                        <dd className={selected ? 'font-medium text-primary' : 'text-secondary'}><Value value={result} /></dd>
                      </div>
                    </dl>
                  </div>
                  {Array.isArray(original) && Array.isArray(source) && Array.isArray(result) ? <DialogDetails summary={COPY.array}>
                    <div className="overflow-x-auto rounded bg-elevated p-2">
                      <table className="w-full text-left text-[11px]">
                        <thead><tr className="text-muted"><th className="pb-1 font-medium" scope="col">{effectParamDisplayLabel(owner.type, spec)}</th><th className="pb-1 font-medium" scope="col">{COPY.current}</th><th className="pb-1 font-medium" scope="col">{COPY.from}</th><th className="pb-1 font-medium" scope="col">{COPY.result}</th></tr></thead>
                        <tbody className="divide-y divide-hairline">{original.map((value, index) => <tr key={index}><th className="py-1 pr-2 font-normal text-secondary" scope="row">{labels?.[index] ?? String(index + 1)}</th>
                          <td className="pr-2 text-secondary"><Value value={value} /></td><td className="pr-2 text-secondary"><Value value={source[index]} /></td><td className="font-medium text-primary"><Value value={result[index]} /></td>
                        </tr>)}</tbody>
                      </table>
                    </div>
                  </DialogDetails> : null}
                </div>;
              })}
            </div>
          </section> : null}

          <DialogDetails summary="Details">
            <p className="text-[11px] leading-4 text-muted">{COPY.preservation}</p>
          </DialogDetails>

          {message || feedback ? <p className="rounded-floating bg-warn-surface px-3 py-2 text-[12px] text-primary" role="status">{message || feedback}</p> : null}

          <div className={DIALOG_SPLIT_FOOTER_CLASS + ' flex-wrap items-center'}>
            <span className="text-[11px] tabular-nums text-muted">{COPY.selected(draft.fields.length)}</span>
            <div className="flex flex-wrap items-center gap-2">
              <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} ref={closeRef} type="button">{enabled ? COPY.cancel : COPY.close}</button>
              <button aria-label={COPY.applyTo(draft.destination)} className={DIALOG_SUBMIT_BUTTON_CLASS}
                disabled={!enabled || !draft.source || !draft.values} onClick={(event) => {
                  if (!canChange() || !draft.source || !draft.values || !draft.original) return;
                  interactionRef.current.finished = true;
                  dispatch(owner, { source: draft.source, values: draft.values, original: draft.original, fields: draft.fields }, applyEffectSettingsReuse);
                  if (globalThis.document.activeElement === event.currentTarget && globalThis.document.hasFocus()) closeRef.current?.focus({ preventScroll: true });
                }} type="button">{COPY.apply}</button>
            </div>
          </div>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
