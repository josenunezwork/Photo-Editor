import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { summarizeTextFormat, textFormatRangeFailure, type TextFormatRange, type TextFormatSummary, type TextRunFormatChange } from '@/lib/text/textRunFormatting';
import type { Document } from '@/model/Document';
import { findLayerById, type TextContent } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { SELECTED_TEXT_FORMAT_COPY as COPY, selectedTextFormatOutcome } from './selectedTextFormattingCopy';

type EditorState = ReturnType<typeof useEditorStore.getState>;
type FormatEditor = typeof import('@/ui/panels/text-format-lazy/SelectedTextFormatEditor').SelectedTextFormatEditor;
interface SelectionOwner extends TextFormatRange {
  readonly document: WeakRef<Document>;
  readonly text: WeakRef<TextContent>;
  readonly history: WeakRef<EditorState['history']>;
  readonly bridge: WeakRef<NonNullable<EditorState['resourceBridge']>>;
  readonly documentId: string;
  readonly layerId: string;
  readonly epoch: number;
  readonly revision: number;
  readonly direction: 'forward' | 'backward' | 'none';
  readonly experienceMode: EditorState['experienceMode'];
  readonly showPanels: boolean;
}
export interface SelectedTextFormatReview {
  readonly owner: SelectionOwner;
  readonly summary: TextFormatSummary;
  readonly phrase: string;
  readonly layerName: string;
  readonly phase: 'loading' | 'review' | 'applying' | 'retired' | 'result' | 'load-failed';
  readonly message: string;
  readonly Editor: FormatEditor | null;
}
interface Context {
  readonly active: boolean;
  readonly documentId: string | null;
  readonly layerId: string;
  readonly textarea: RefObject<HTMLTextAreaElement | null>;
  readonly settled: () => boolean;
}

function ownsSelection(owner: SelectionOwner, state: EditorState): boolean {
  const layer = findLayerById(state.document?.layers, owner.layerId);
  return state.document !== null && state.document === owner.document.deref()
    && state.document.revision === owner.revision && state.documentReplacementEpoch === owner.epoch
    && state.activeLayerId === owner.layerId && Boolean(layer?.text) && layer?.text === owner.text.deref() && !layer?.locked
    && state.history === owner.history.deref() && state.resourceBridge === owner.bridge.deref()
    && !state.hubOpen && !state.zenMode && state.experienceMode === owner.experienceMode && state.showPanels === owner.showPanels
    && (state.experienceMode === 'essentials' ? state.activeEssentialPanel === 'properties' : !state.collapsedPanels.properties)
    && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine;
}

/** One captured selection expires on divergence; loading never recaptures or dispatches an edit. */
export function useSelectedTextFormatting(context: Context) {
  const [review, setReview] = useState<SelectedTextFormatReview | null>(null);
  const [notice, setNotice] = useState('');
  const reviewRef = useRef(review);
  const contextRef = useRef(context);
  const observationRef = useRef<{ stop: () => void; drawer: Element | null; observer: MutationObserver | null } | null>(null);
  contextRef.current = context;
  const publish = (next: SelectedTextFormatReview | null) => { reviewRef.current = next; setReview(next); };
  const stopObservation = () => {
    observationRef.current?.stop(); observationRef.current?.observer?.disconnect(); observationRef.current = null;
  };
  const close = () => { stopObservation(); publish(null); };
  const retire = () => {
    const current = reviewRef.current;
    if (!current || (current.phase !== 'loading' && current.phase !== 'review')) return;
    stopObservation(); publish({ ...current, phase: 'retired', message: COPY.stale });
  };
  const inspectDrawer = (records: MutationRecord[] = []) => {
    const drawer = observationRef.current?.drawer;
    if (drawer && (drawer.getAttribute('data-narrow-panel-sheet') !== 'open'
      || drawer.getAttribute('aria-hidden') === 'true'
      || records.some(record => record.oldValue === 'closed' || record.oldValue === 'true'))) retire();
  };
  useLayoutEffect(() => {
    const current = reviewRef.current;
    if (current && (!context.active || context.documentId !== current.owner.documentId || context.layerId !== current.owner.layerId)) close();
  });
  useLayoutEffect(() => { setNotice(''); }, [context.active, context.documentId, context.layerId]);
  useLayoutEffect(() => () => {
    reviewRef.current = null;
    observationRef.current?.stop(); observationRef.current?.observer?.disconnect(); observationRef.current = null;
  }, []);

  const launch = () => {
    if (reviewRef.current) return;
    const current = contextRef.current;
    if (!current.settled()) { setNotice(COPY.unsettled); return; }
    const state = useEditorStore.getState();
    const document = state.document;
    const layer = findLayerById(document?.layers, current.layerId);
    const node = current.textarea.current;
    if (!current.active || !document || document.id !== current.documentId || !layer?.text || layer.locked
      || state.activeLayerId !== layer.id || !node || node.value !== layer.text.content || !state.resourceBridge) {
      setNotice(COPY.unavailable); return;
    }
    const range = { start: node.selectionStart, end: node.selectionEnd };
    const failure = textFormatRangeFailure(layer.text.content, range);
    if (failure) { setNotice(selectedTextFormatOutcome(failure)); return; }
    const owner: SelectionOwner = {
      ...range, document: new WeakRef(document), text: new WeakRef(layer.text), history: new WeakRef(state.history),
      bridge: new WeakRef(state.resourceBridge), documentId: document.id, layerId: layer.id,
      epoch: state.documentReplacementEpoch, revision: document.revision, direction: node.selectionDirection,
      experienceMode: state.experienceMode, showPanels: state.showPanels,
    };
    if (!ownsSelection(owner, state)) { setNotice(COPY.unavailable); return; }
    const drawer = node.closest('[data-narrow-panel-sheet]');
    if (drawer && (drawer.getAttribute('data-narrow-panel-sheet') !== 'open' || drawer.getAttribute('aria-hidden') === 'true')) {
      setNotice(COPY.unavailable); return;
    }
    const previewEnd = Math.min(range.end, range.start + 160);
    const phrase = layer.text.content.slice(range.start, previewEnd).replace(/[\uD800-\uDBFF]$/, '') + (previewEnd < range.end ? '…' : '');
    publish({ owner, summary: summarizeTextFormat(layer.text, range), phrase, layerName: layer.name,
      phase: 'loading', message: COPY.loading, Editor: null });
    setNotice('');
    const observer = drawer ? new MutationObserver(inspectDrawer) : null;
    if (drawer) observer?.observe(drawer, { attributes: true, attributeOldValue: true, attributeFilter: ['data-narrow-panel-sheet', 'aria-hidden'] });
    const stop = useEditorStore.subscribe((next, previous) => {
      if (!ownsSelection(owner, previous) || !ownsSelection(owner, next) || !ownsSelection(owner, useEditorStore.getState())) retire();
    });
    observationRef.current = { stop, drawer, observer };
    void import('@/ui/panels/text-format-lazy/SelectedTextFormatEditor').then(module => {
      const latest = reviewRef.current;
      if (latest?.owner !== owner || latest.phase !== 'loading') return;
      inspectDrawer(observationRef.current?.observer?.takeRecords());
      if (reviewRef.current?.phase !== 'loading') return;
      if (!ownsSelection(owner, useEditorStore.getState())) { retire(); return; }
      publish({ ...latest, phase: 'review', message: '', Editor: module.SelectedTextFormatEditor });
    }, () => {
      const latest = reviewRef.current;
      if (latest?.owner !== owner || latest.phase !== 'loading') return;
      stopObservation(); publish({ ...latest, phase: 'load-failed', message: COPY.loadFailed });
    });
  };

  const apply = (change: TextRunFormatChange) => {
    inspectDrawer(observationRef.current?.observer?.takeRecords());
    const current = reviewRef.current;
    if (!current || current.phase !== 'review') return;
    const state = useEditorStore.getState();
    const owner = current.owner;
    const expectedDocument = owner.document.deref();
    const expectedText = owner.text.deref();
    if (!contextRef.current.active || !contextRef.current.settled() || !ownsSelection(owner, state) || !expectedDocument || !expectedText) {
      retire(); return;
    }
    stopObservation(); publish({ ...current, phase: 'applying', message: '' });
    let message: string;
    try {
      message = selectedTextFormatOutcome(state.commitTextRunStyle(owner.layerId, {
        start: owner.start, end: owner.end, expectedDocument, expectedText, replacementEpoch: owner.epoch,
        revision: owner.revision, change,
      }));
    } catch { message = selectedTextFormatOutcome('publication-unconfirmed'); }
    if (reviewRef.current?.owner === owner) publish({ ...current, phase: 'result', message });
  };
  return { review, notice, launch, close, apply };
}
