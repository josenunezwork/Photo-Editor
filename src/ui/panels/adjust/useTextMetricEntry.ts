import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { TEXT_METRIC_ENTRY_COPY as COPY } from './textMetricEntryCopy';
import { applyTextMetric, captureTextMetricOwner, ownsTextMetric, parseTextMetricEntry, TEXT_METRIC_ENTRY_LIMIT,
  textMetricValue, type TextMetric, type TextMetricBounds, type TextMetricOwner } from './textMetricEntryModel';

interface Context { active: boolean; documentId: string | null; layerId: string; settled: () => boolean }
interface Entry {
  field: TextMetric; label: string; bounds: TextMetricBounds; input: WeakRef<HTMLInputElement>;
  owner: TextMetricOwner | null; text: string; composing: boolean; blurPending: boolean | 'queued'; dirty: boolean;
}
interface Snapshot { field: TextMetric | null; drafting: boolean; composing: boolean; invalid: boolean; message: string }
interface Runtime {
  mounted: boolean; entry: Entry | null; stop: (() => void) | null;
  observer: MutationObserver | null; ancestors: WeakSet<Node> | null; depart: (() => void) | null;
}

function presentationDeparted(records: MutationRecord[], ancestors: WeakSet<Node> | null): boolean {
  return records.some(record => record.type === 'attributes'
    || Array.from(record.removedNodes).some(node => ancestors?.has(node)));
}

function inputPresented(input: HTMLInputElement | undefined): input is HTMLInputElement {
  return !!input?.isConnected && document.visibilityState !== 'hidden' && document.hasFocus()
    && !input.closest('[hidden], [inert], [aria-hidden="true"], [data-essential-panel-content][data-state="inactive"], [data-narrow-panel-sheet="closed"]')
    && input.getClientRects().length > 0 && getComputedStyle(input).visibility !== 'hidden';
}
function displayedValue(field: TextMetric, value: number): string {
  if (field === 'fontSize') return String(value);
  const precision = field === 'lineHeight' ? 100 : field === 'letterSpacing' ? 10 : 1;
  return String(Math.round(value * precision) / precision);
}

/** One focused metric owns its native witnesses; departure consumes ownership even if the UI returns. */
export function useTextMetricEntry(context: Context) {
  const statusId = useId();
  const [snapshot, setSnapshot] = useState<Snapshot>({ field: null, drafting: false, composing: false, invalid: false, message: '' });
  const contextRef = useRef(context);
  const runtime = useRef<Runtime>({ mounted: false, entry: null, stop: null, observer: null, ancestors: null, depart: null });
  contextRef.current = context;
  const controller = useMemo(() => {
    const live = runtime.current;
    const expose = (message = '', invalid = false) => {
      const entry = live.entry;
      if (live.mounted) setSnapshot({ field: entry?.field ?? null, drafting: !!entry?.owner && (entry.dirty || entry.composing),
        composing: entry?.composing ?? false, invalid, message });
    };
    const stopObservation = () => {
      live.stop?.(); live.stop = null;
      live.observer?.disconnect(); live.observer = null;
      live.ancestors = null;
      live.depart?.(); live.depart = null;
    };
    const restore = (entry: Entry) => {
      const input = entry.input.deref();
      const layer = findLayerById(useEditorStore.getState().document?.layers, contextRef.current.layerId);
      if (input && layer?.text && !entry.composing) {
        input.value = displayedValue(entry.field, textMetricValue(layer, entry.field));
        input.setAttribute('aria-valuenow', input.value);
        input.setAttribute('aria-valuetext', input.value);
      }
    };
    const retire = (message: string = COPY.retired) => {
      const entry = live.entry;
      if (!entry?.owner) return;
      entry.owner = null; entry.text = ''; entry.dirty = false;
      stopObservation(); restore(entry); expose(message);
    };
    const presented = (entry: Entry): boolean => {
      if (presentationDeparted(live.observer?.takeRecords() ?? [], live.ancestors)) retire();
      const current = contextRef.current;
      return live.mounted && live.entry === entry && entry.owner !== null && current.active
        && current.documentId === entry.owner.documentId && current.layerId === entry.owner.layerId
        && current.settled() && inputPresented(entry.input.deref());
    };
    const validate = () => {
      const entry = live.entry;
      if (entry?.owner && (!presented(entry) || !ownsTextMetric(entry.owner, useEditorStore.getState()))) retire();
    };
    const observe = (entry: Entry) => {
      live.stop = useEditorStore.subscribe((next, previous) => {
        if (live.entry !== entry) return;
        const owner = entry.owner;
        if (owner && (!ownsTextMetric(owner, previous) || !ownsTextMetric(owner, next)
          || !ownsTextMetric(owner, useEditorStore.getState()) || !presented(entry))) retire();
      });
      const input = entry.input.deref();
      const ancestors = new WeakSet<Node>();
      const observer = new MutationObserver(records => {
        if (live.entry === entry && live.observer === observer && presentationDeparted(records, ancestors)) retire();
      });
      live.observer = observer;
      live.ancestors = ancestors;
      if (input) ancestors.add(input);
      for (let ancestor = input?.parentElement ?? null; ancestor; ancestor = ancestor.parentElement) {
        ancestors.add(ancestor);
        observer.observe(ancestor, { attributes: true, childList: true,
          attributeFilter: ['hidden', 'inert', 'aria-hidden', 'data-state', 'data-narrow-panel-sheet', 'style', 'class'] });
      }
      const depart = () => { if (live.entry === entry) retire(); };
      const hidden = () => { if (document.visibilityState === 'hidden') depart(); };
      window.addEventListener('blur', depart);
      window.addEventListener('pagehide', depart);
      document.addEventListener('visibilitychange', hidden);
      live.depart = () => {
        window.removeEventListener('blur', depart);
        window.removeEventListener('pagehide', depart);
        document.removeEventListener('visibilitychange', hidden);
      };
    };
    const owned = (input: HTMLInputElement): Entry | null => {
      const entry = live.entry;
      if (!entry || entry.input.deref() !== input || !entry.owner) return null;
      validate();
      return entry.owner ? entry : null;
    };
    const begin = (field: TextMetric, label: string, bounds: TextMetricBounds, input: HTMLInputElement) => {
      stopObservation();
      const entry: Entry = { field, label, bounds, input: new WeakRef(input), owner: null,
        text: '', composing: false, blurPending: false, dirty: false };
      live.entry = entry;
      const current = contextRef.current;
      if (!current.active || !current.settled()) { expose(COPY.unsettled); return; }
      const owner = captureTextMetricOwner(current.documentId, current.layerId);
      if (!owner || !inputPresented(input)) { expose(COPY.unavailable); return; }
      const layer = owner.layer.deref();
      if (!layer) { expose(COPY.unavailable); return; }
      const value = displayedValue(field, textMetricValue(layer, field));
      if (input.value !== value) input.value = value;
      entry.owner = owner;
      entry.text = input.value.slice(0, TEXT_METRIC_ENTRY_LIMIT);
      try { observe(entry); expose(); }
      catch { retire(COPY.unavailable); }
    };
    const bind = (field: TextMetric, input: HTMLInputElement | null, value: number) => {
      if (!input) return;
      const entry = live.entry;
      if (entry?.input.deref() === input && (entry.owner || entry.composing)) return;
      const displayed = displayedValue(field, value);
      if (input.value !== displayed) input.value = displayed;
      if (input.getAttribute('aria-valuenow') !== displayed) input.setAttribute('aria-valuenow', displayed);
      if (input.getAttribute('aria-valuetext') !== displayed) input.setAttribute('aria-valuetext', displayed);
    };
    const change = (input: HTMLInputElement) => {
      const entry = owned(input);
      if (!entry) {
        const retired = live.entry;
        if (retired?.input.deref() === input) restore(retired);
        return;
      }
      // The DOM owns composition and native input Undo. Oversize text is never copied into the draft.
      entry.text = input.value.length <= TEXT_METRIC_ENTRY_LIMIT ? input.value : '';
      entry.dirty = true;
      const tooLong = input.value.length > TEXT_METRIC_ENTRY_LIMIT;
      if (tooLong && !entry.composing) { entry.dirty = false; restore(entry); }
      if (!entry.composing && !tooLong) {
        const value = parseTextMetricEntry(entry.text);
        if (value === null) input.removeAttribute('aria-valuenow');
        else input.setAttribute('aria-valuenow', String(value));
        input.setAttribute('aria-valuetext', entry.text);
      }
      expose(tooLong ? COPY.tooLong : '', tooLong);
    };
    const cancel = (input: HTMLInputElement) => {
      const entry = owned(input);
      if (!entry || entry.composing) return;
      entry.dirty = false; entry.text = ''; restore(entry); expose(COPY.cancelled(entry.label));
    };
    const settle = (input: HTMLInputElement, blur: boolean) => {
      const entry = owned(input);
      if (!entry) return;
      if (entry.composing) { if (blur) entry.blurPending = true; return; }
      const value = parseTextMetricEntry(input.value);
      if (entry.dirty && value === null) {
        expose(input.value.length > TEXT_METRIC_ENTRY_LIMIT ? COPY.tooLong : COPY.invalid, true);
        if (!blur) return;
        entry.dirty = false; entry.text = ''; restore(entry); stopObservation(); entry.owner = null;
        expose(COPY.invalid);
        return;
      }
      if (!entry.dirty) {
        if (blur) {
          stopObservation(); live.entry = null;
          if (live.mounted) setSnapshot(previous => ({ ...previous, field: null, drafting: false, composing: false, invalid: false }));
        }
        return;
      }
      const owner = entry.owner!;
      // Native dispatch observes its own two publications in place of the focused-entry subscription.
      live.stop?.(); live.stop = null;
      entry.dirty = false;
      let result: ReturnType<typeof applyTextMetric>;
      try { result = applyTextMetric(owner, entry.field, value!, entry.bounds, () => presented(entry)); }
      catch { result = 'unconfirmed'; }
      if (live.entry !== entry || !live.mounted) return;
      if (result === 'unconfirmed' || result === 'refused' || !entry.owner) {
        retire(result === 'unconfirmed' ? COPY.unconfirmed : COPY.retired);
        expose(result === 'unconfirmed' ? COPY.unconfirmed : COPY.retired);
        return;
      }
      stopObservation();
      entry.owner = captureTextMetricOwner(owner.documentId, owner.layerId);
      entry.text = ''; restore(entry);
      if (blur) { entry.owner = null; live.entry = null; }
      else if (entry.owner) {
        try { observe(entry); }
        catch { stopObservation(); entry.owner = null; }
      }
      // A typed number outside the field's range is kept at the bound; say so in place of applied/unchanged.
      const kept = Math.min(entry.bounds.max, Math.max(entry.bounds.min, value!));
      expose(kept !== value ? COPY.clamped(entry.label, value!, kept)
        : result === 'applied' ? COPY.applied(entry.label) : COPY.unchanged(entry.label));
    };
    const compose = (input: HTMLInputElement, start: boolean) => {
      const entry = live.entry;
      if (!entry || entry.input.deref() !== input) return;
      if (start) {
        const admitted = owned(input);
        entry.composing = true; entry.dirty = admitted !== null;
        expose(admitted ? '' : COPY.unavailable);
      } else {
        entry.composing = false;
        if (!entry.owner) { restore(entry); expose(COPY.retired); return; }
        change(input);
        if (entry.blurPending === true) {
          entry.blurPending = 'queued';
          queueMicrotask(() => {
            if (live.entry !== entry || !entry.owner || entry.blurPending !== 'queued') return;
            const currentInput = entry.input.deref();
            entry.blurPending = false;
            if (currentInput) settle(currentInput, true);
          });
        }
      }
    };
    const step = (input: HTMLInputElement, direction: number) => {
      const entry = owned(input);
      if (!entry || entry.composing) return;
      const value = parseTextMetricEntry(input.value);
      // Native stepping supplies min-based grid alignment and treats incomplete drafts as empty.
      const stepper = input.ownerDocument.createElement('input');
      stepper.type = 'number';
      stepper.min = String(entry.bounds.min);
      stepper.max = String(entry.bounds.max);
      stepper.step = String(entry.bounds.step);
      stepper.value = value === null ? '' : String(value);
      stepper.stepUp(direction);
      if (stepper.value === '') return;
      input.value = stepper.value;
      change(input);
    };
    const dispose = () => { live.mounted = false; stopObservation(); live.entry = null; };
    return { begin, bind, change, cancel, settle, compose, step, validate, dispose };
  }, []);
  useLayoutEffect(() => { controller.validate(); });
  useLayoutEffect(() => {
    runtime.current.mounted = true;
    return controller.dispose;
  }, [controller]);
  return { controller, snapshot, statusId };
}
