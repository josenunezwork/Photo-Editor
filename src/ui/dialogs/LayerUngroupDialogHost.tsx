import { Ungroup } from '@/ui/icons/moreIcons';
import { useEffect, useLayoutEffect, useRef } from 'react';

import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import type { Document } from '@/model/Document';
import { useEditorStore, type ActiveEditTarget } from '@/state/editorStore';
import type { HistoryState } from '@/state/history';
import { layerPanelOwnsControl } from '@/ui/panels/layerPanelControl';
import { Dialog } from '@/ui/primitives';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { LAYER_UNGROUP_COPY as COPY } from './layerUngroupCopy';
import { closeLayerUngroupReview, requestLayerUngroupReview, 
  useLayerUngroupReviewStore, type UngroupOrigin } from './layerUngroupReviewStore';
import { confirmLayerUngroupReview, ungroupFocusPublicationIsCurrent } from './layerUngroupReviewConfirm';

interface FocusClaim {
  readonly origin: UngroupOrigin;
  readonly button: HTMLButtonElement;
  readonly focused: WeakRef<HTMLElement> | null;
  readonly document: HTMLButtonElement['ownerDocument'];
  readonly model: WeakRef<Document>;
  readonly history: WeakRef<HistoryState>;
  readonly revision: number;
  readonly epoch: number;
  readonly activeLayerId: string | null;
  readonly activeEditTarget: ActiveEditTarget | null;
  readonly selectedLayerIds: readonly string[];
}

function visible(node: HTMLElement): boolean {
  const view = node.ownerDocument.defaultView;
  if (!view || !node.isConnected || node.getClientRects().length === 0) return false;
  for (let cursor: HTMLElement | null = node; cursor; cursor = cursor.parentElement) {
    const style = view.getComputedStyle(cursor);
    if (cursor.hidden || cursor.hasAttribute('inert') || cursor.getAttribute('aria-hidden') === 'true'
      || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  }
  return true;
}

/** The lazy host presents scalar facts; native mutation remains in the exact reviewed request store. */
export function LayerUngroupDialogHost() {
  const review = useLayerUngroupReviewStore((state) => state.review);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const connectedRef = useRef(false);
  const focusRef = useRef<FocusClaim | null>(null);
  useEffect(() => {
    connectedRef.current = true;
    return () => {
      connectedRef.current = false;
      focusRef.current = null;
      const visit = useLayerUngroupReviewStore.getState().review;
      queueMicrotask(() => {
        if (!connectedRef.current && useLayerUngroupReviewStore.getState().review === visit) closeLayerUngroupReview();
      });
    };
  }, []);
  useLayoutEffect(() => {
    const document = globalThis.document, view = document.defaultView;
    const retire = () => { focusRef.current = null; };
    document.addEventListener('focusin', retire, true);
    document.addEventListener('pointerdown', retire, true);
    document.addEventListener('keydown', retire, true);
    document.addEventListener('visibilitychange', retire);
    view?.addEventListener('blur', retire);
    return () => {
      retire();
      document.removeEventListener('focusin', retire, true);
      document.removeEventListener('pointerdown', retire, true);
      document.removeEventListener('keydown', retire, true);
      document.removeEventListener('visibilitychange', retire);
      view?.removeEventListener('blur', retire);
    };
  }, []);
  // Radix removes sibling aria-hidden during passive cleanup before this handoff checks visibility.
  useEffect(() => {
    const claim = focusRef.current;
    focusRef.current = null;
    if (!claim || review !== null) return;
    const { document, origin } = claim, panel = origin.panel.deref(), filters = origin.filters.deref();
    const state = useEditorStore.getState(), model = claim.model.deref();
    if (!model || state.document !== model || model.revision !== claim.revision || state.history !== claim.history.deref()
      || state.documentReplacementEpoch !== claim.epoch || state.activeLayerId !== claim.activeLayerId
      || state.activeEditTarget?.kind !== claim.activeEditTarget?.kind || state.activeEditTarget?.layerId !== claim.activeEditTarget?.layerId
      || state.selectedLayerIds.length !== claim.selectedLayerIds.length
      || state.selectedLayerIds.some((id, index) => id !== claim.selectedLayerIds[index])) return;
    if (!panel || !filters || !layerPanelOwnsControl(panel, filters) || panel.ownerDocument !== document || filters.ownerDocument !== document
      || document !== globalThis.document || !document.hasFocus() || document.visibilityState !== 'visible'
      || document.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR) || !visible(panel)
      || panel.getAttribute('data-layer-search-query') !== origin.query || panel.getAttribute('data-layer-color-filter') !== origin.color
      || panel.getAttribute('data-layer-filter-key') !== origin.filterKey) return;
    const focused = document.activeElement;
    if (focused !== null && focused !== document.body && focused !== document.documentElement && focused !== claim.button && focused !== claim.focused?.deref()) return;
    const replacement = [...panel.querySelectorAll<HTMLElement>('[data-layer-id]')].find((row) => row.dataset.layerId === claim.activeLayerId && visible(row));
    const destination = replacement ?? filters;
    if (destination === filters && filters.disabled) return;
    if (visible(destination)) {
      destination.focus({ preventScroll: true });
      const current = useEditorStore.getState();
      if (destination === replacement && document.activeElement === destination && destination.isConnected
        && current.document === model && current.history === claim.history.deref() && current.documentReplacementEpoch === claim.epoch
        && current.activeLayerId === claim.activeLayerId && current.activeEditTarget?.kind === claim.activeEditTarget?.kind
        && current.activeEditTarget?.layerId === claim.activeEditTarget?.layerId
        && current.selectedLayerIds.length === claim.selectedLayerIds.length
        && current.selectedLayerIds.every((id, index) => id === claim.selectedLayerIds[index])
        && !document.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR) && document.hasFocus() && document.visibilityState === 'visible'
        && panel.getAttribute('data-layer-search-query') === origin.query && panel.getAttribute('data-layer-color-filter') === origin.color
        && panel.getAttribute('data-layer-filter-key') === origin.filterKey) {
        destination.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
  });
  if (!review) return null;
  const { impact } = review;
  return <Dialog open={true} title={COPY.title} description={COPY.meaning} icon={Ungroup} tone="warn" initialFocusRef={cancelRef}
    onOpenChange={(open) => { if (!open) closeLayerUngroupReview(); }}>
    <div className="mt-3 space-y-3 break-words text-[12px] text-primary">
      <section><h3 className={DIALOG_SECTION_LABEL_CLASS + ' mb-1'}>{COPY.source}</h3><p>{impact.path}</p></section>
      <section><h3 className={DIALOG_SECTION_LABEL_CLASS + ' mb-1'}>{COPY.destination}</h3><p>{impact.destination}</p><p>{COPY.descendantCount(impact.descendants)}</p></section>
      <section><h3 className={DIALOG_SECTION_LABEL_CLASS + ' mb-1'}>{COPY.children}</h3>{impact.children.length ? <ol className="list-inside list-decimal">{impact.children.map((path, index) => <li key={index}>{path}</li>)}</ol> : <p>{COPY.noChildren}</p>}</section>
      <section><h3 className={DIALOG_SECTION_LABEL_CLASS + ' mb-1'}>{COPY.settings}</h3>{impact.settings.length ? <ul className="list-inside list-disc">{impact.settings.map((setting, index) => <li key={index}>{setting}</li>)}</ul> : <p>{COPY.plain}</p>}</section>
      {impact.inside.length ? <section><h3 className={DIALOG_SECTION_LABEL_CLASS + ' mb-1'}>{COPY.inside}</h3><ul className="list-inside list-disc">{impact.inside.map((change, index) => <li key={index}>{change}</li>)}</ul></section> : null}
      {impact.outside.length ? <section><h3 className={DIALOG_SECTION_LABEL_CLASS + ' mb-1'}>{COPY.outside}</h3><ul className="list-inside list-disc">{impact.outside.map((change, index) => <li key={index}>{change}</li>)}</ul></section> : null}
      <p role="status">{review.message ?? ''}</p>
      <div className={DIALOG_FOOTER_CLASS}>
        <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} ref={cancelRef} onClick={closeLayerUngroupReview}>{review.phase === 'applied' || review.phase === 'uncertain'
          ? review.phase === 'applied' && review.origin === null ? COPY.menuDone : COPY.close : COPY.cancel}</button>
        {review.phase === 'review' ? <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={confirmLayerUngroupReview}>{COPY.confirm}</button>
          : review.phase === 'refused' ? <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => requestLayerUngroupReview(review.groupId, review.origin)}>{COPY.reviewAgain}</button>
            : review.origin ? <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={(event) => {
              const focused = event.currentTarget.ownerDocument.activeElement;
              if (review.origin && event.currentTarget.closest('[role="dialog"]')?.contains(focused)
                && (review.phase === 'uncertain' || ungroupFocusPublicationIsCurrent())) {
                const state = useEditorStore.getState();
                if (state.document) focusRef.current = { origin: review.origin, button: event.currentTarget, focused: focused instanceof HTMLElement ? new WeakRef(focused) : null, document: event.currentTarget.ownerDocument,
                  model: new WeakRef(state.document), history: new WeakRef(state.history), revision: state.document.revision,
                  epoch: state.documentReplacementEpoch, activeLayerId: state.activeLayerId,
                  activeEditTarget: state.activeEditTarget ? { ...state.activeEditTarget } : null, selectedLayerIds: [...state.selectedLayerIds] };
              }
              closeLayerUngroupReview();
            }}>{review.phase === 'applied' ? COPY.done : COPY.inspect}</button> : null}
      </div>
    </div>
  </Dialog>;
}
