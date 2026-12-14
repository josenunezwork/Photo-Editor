import { useId, useLayoutEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

import { getOpDefinition } from '@/engine/ops/registry';
import { effectParamDisplayLabel } from '@/lib/effect/effectParamLabels';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { useEditorStore } from '@/state/editorStore';
import type { EffectSettingsReuseOwner, EffectSettingsReuseResult } from '@/ui/panels/properties/effectSettingsReuseOwner';
import { reuseOwnsState } from '@/ui/panels/properties/effectSettingsReuseOwner';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_BODY_CLASS, DIALOG_FOOTER_CLASS, DIALOG_HEADER_CLASS, DIALOG_TITLE_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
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
const BUTTON = 'focus-ring ' + DIALOG_ACTION_HEIGHT_CLASS + ' rounded border border-border bg-input px-3 py-1.5 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:opacity-50';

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
  const helpId = useId();
  const definition = getOpDefinition(owner.type);
  const enabled = available && !interactionRef.current.finished && draft.original !== null;
  const page = draft.sources;
  const closeMeta = dialogCloseMeta(COPY.title);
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
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
      <DialogPrimitive.Content className={dialogSurfaceClass({ widthClass: 'w-[min(760px,calc(100vw-24px))]' })}
        data-effect-settings-reuse-review={owner.token} data-gimpshop-focus-layer="true"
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
        <div className={DIALOG_HEADER_CLASS}>
          <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
          <Tooltip content={closeMeta.tooltip} side="bottom"><DialogPrimitive.Close asChild>
            <IconButton label={closeMeta.ariaLabel} size="lg"><X aria-hidden="true" className="h-4 w-4" /></IconButton>
          </DialogPrimitive.Close></Tooltip>
        </div>
        <div className={DIALOG_BODY_CLASS + ' space-y-4'}>
          <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">{COPY.description}</DialogPrimitive.Description>
          <p className="text-[12px] leading-5 text-primary [overflow-wrap:anywhere]">{COPY.destination(draft.destination)}</p>
          <p className="text-[12px] leading-5 text-secondary" id={helpId}>{COPY.preservation}</p>
          <section aria-label={COPY.sources} className="space-y-3">
            <label className="block space-y-1 text-[12px] text-secondary">{COPY.search}
              <input aria-describedby={helpId} autoComplete="off" className="focus-ring min-h-9 w-full rounded border border-control bg-input px-2 text-primary [@media(pointer:coarse)]:min-h-11"
                defaultValue="" aria-disabled={!enabled || undefined} readOnly={!enabled && !composing()} maxLength={128} ref={searchRef} type="search"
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
            {page.rows.length ? <fieldset className="space-y-2" disabled={!enabled}>
              <legend className="mb-2 text-[12px] font-medium text-primary">{COPY.sources}</legend>
              {page.rows.map((source) => <label className="flex min-h-9 items-center gap-2 rounded border border-border p-2 text-[12px] text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11"
                key={JSON.stringify([source.layerId, source.nodeId])}>
                <input checked={draft.source?.nodeId === source.nodeId && draft.source.layerId === source.layerId}
                  className="focus-ring h-4 w-4 accent-accent" name={owner.token + '-sources'} onChange={() => choose(source)} type="radio" />
                <span className="min-w-0 [overflow-wrap:anywhere]">{COPY.source(definition.label, source.name, source.position, source.layerPosition)}</span>
              </label>)}
            </fieldset> : <p className="text-[12px] leading-5 text-secondary">{draft.original ? COPY.empty : COPY.unsupported}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <button className={BUTTON} disabled={!enabled || draft.page === 0} onClick={() => {
                if (canChange()) setDraft((previous) => ({ ...previous, page: previous.page - 1, sources: reuseSourcePage(owner, previous.query, previous.page - 1, true) }));
              }} type="button">{COPY.previous}</button>
              <button className={BUTTON} disabled={!enabled || (draft.page + 1) * REUSE_PAGE_SIZE >= page.total} onClick={() => {
                if (canChange()) setDraft((previous) => ({ ...previous, page: previous.page + 1, sources: reuseSourcePage(owner, previous.query, previous.page + 1, true) }));
              }} type="button">{COPY.next}</button>
              {enabled ? <span className="text-[11px] text-secondary">{COPY.page(draft.page, page.total)}</span> : null}
            </div>
          </section>
          {draft.source && draft.values && draft.original ? <section aria-label={COPY.comparison} className="space-y-3">
            <h3 className="text-[12px] font-medium text-primary">{COPY.comparison}</h3>
            <p className="text-[12px] text-secondary [overflow-wrap:anywhere]">{COPY.source(definition.label, draft.source.name, draft.source.position, draft.source.layerPosition)}</p>
            {definition.params.map((spec) => {
              const original = draft.original![spec.name];
              const source = draft.values![spec.name];
              const selected = draft.fields.includes(spec.name);
              const result = selected ? source : original;
              const changed = !reuseValueEqual(original, source);
              const labels = Array.isArray(original) ? reuseArrayLabels(owner.type, original.length) : null;
              return <div className="space-y-2 rounded border border-border p-3" key={spec.name}>
                <label className="flex min-h-9 items-center gap-2 text-[12px] text-primary">
                  <input checked={selected} className="focus-ring h-4 w-4 accent-accent" disabled={!enabled || !changed}
                    onChange={(event) => {
                      if (!canChange()) return;
                      const checked = event.currentTarget.checked;
                      setDraft((previous) => ({ ...previous, fields: checked ? [...previous.fields, spec.name] : previous.fields.filter((field) => field !== spec.name) }));
                    }} type="checkbox" />{COPY.reuse(effectParamDisplayLabel(owner.type, spec))}
                  <span className="text-[11px] text-secondary">{selected ? COPY.appliedField : COPY.kept}</span>
                </label>
                <dl className="grid gap-2 text-[12px] sm:grid-cols-3">
                  {[{ label: COPY.current, value: original }, { label: COPY.from, value: source }, { label: COPY.result, value: result }].map((entry) => <div className="min-w-0" key={entry.label}>
                    <dt className="text-secondary">{entry.label}</dt><dd className="text-primary"><Value value={entry.value} /></dd>
                  </div>)}
                </dl>
                {Array.isArray(original) && Array.isArray(source) && Array.isArray(result) ? <details className="text-[12px] text-secondary">
                  <summary className="focus-ring min-h-9 cursor-pointer rounded py-2 hover:bg-hover">{COPY.array}</summary>
                  <div className="overflow-x-auto"><table className="w-full text-left text-[11px]">
                    <thead><tr><th scope="col">{effectParamDisplayLabel(owner.type, spec)}</th><th scope="col">{COPY.current}</th><th scope="col">{COPY.from}</th><th scope="col">{COPY.result}</th></tr></thead>
                    <tbody>{original.map((value, index) => <tr key={index}><th className="py-1 pr-2 font-normal" scope="row">{labels?.[index] ?? String(index + 1)}</th>
                      <td className="pr-2 text-primary"><Value value={value} /></td><td className="pr-2 text-primary"><Value value={source[index]} /></td><td className="text-primary"><Value value={result[index]} /></td>
                    </tr>)}</tbody>
                  </table></div>
                </details> : null}
              </div>;
            })}
          </section> : null}
          <p className="text-[12px] text-secondary">{COPY.selected(draft.fields.length)}</p>
          {message || feedback ? <p className="text-[12px] text-primary" role="status">{message || feedback}</p> : null}
          <div className={DIALOG_FOOTER_CLASS + ' flex flex-wrap justify-end gap-2'}>
            <button className={BUTTON} onClick={onClose} ref={closeRef} type="button">{enabled ? COPY.cancel : COPY.close}</button>
            <button aria-label={COPY.applyTo(draft.destination)} className={'focus-ring ' + DIALOG_ACTION_HEIGHT_CLASS + ' rounded border border-action-border bg-action px-3 py-1.5 text-[12px] text-white hover:bg-action-hover disabled:opacity-50'}
              disabled={!enabled || !draft.source || !draft.values} onClick={(event) => {
                if (!canChange() || !draft.source || !draft.values || !draft.original) return;
                interactionRef.current.finished = true;
                dispatch(owner, { source: draft.source, values: draft.values, original: draft.original, fields: draft.fields }, applyEffectSettingsReuse);
                if (globalThis.document.activeElement === event.currentTarget && globalThis.document.hasFocus()) closeRef.current?.focus({ preventScroll: true });
              }} type="button">{COPY.apply}</button>
          </div>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
