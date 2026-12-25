import { layerContentMovedTo, layerContentPosition, layerContentRotatedTo } from '@/lib/layer/layerContentGeometry';
import { evaluateNumberExpression } from '@/lib/shell/numberMath';
import { useId, useLayoutEffect, useRef, useState, type ChangeEvent, type CompositionEvent, type FocusEvent, type KeyboardEvent, type SyntheticEvent } from 'react';

import type { Document } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import type { HistoryState } from '@/state/history';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { normalizedDegrees } from './LayerTransformFields';
import { toolGeometryDraftCopy } from './toolGeometryDraftCopy';

type Field = 'x' | 'y' | 'angle';
type Editor = ReturnType<typeof useEditorStore.getState>;
type Tabs = ReturnType<typeof useDocumentTabsStore.getState>;

/** Retired composition owns only bounded display; ended input waits for a fresh editing gesture. */
interface GeometryComposition {
  readonly field: Field;
  readonly input: WeakRef<HTMLInputElement>;
  phase: 'composing' | 'retired' | 'ended';
}

interface GeometryDraft {
  readonly field: Field;
  readonly input: WeakRef<HTMLInputElement>;
  readonly document: WeakRef<Document>;
  readonly layer: WeakRef<Layer>;
  readonly history: WeakRef<HistoryState>;
  readonly selection: WeakRef<string[]>;
  readonly bridge: WeakRef<object> | null;
  readonly revision: number;
  readonly epoch: number;
  readonly layerId: string;
  readonly tool: Editor['activeTool'];
  readonly editKind: NonNullable<Editor['activeEditTarget']>['kind'] | undefined;
  readonly editLayerId: string | undefined;
  readonly tabId: string | null;
  readonly positionMethod: Editor['setLayerPosition'];
  readonly rotationMethod: Editor['setLayerRotation'];
  readonly canvasPredicate: (() => boolean) | undefined;
  text: string;
  phase: 'editing' | 'settling';
  observedDocument: WeakRef<Document>;
  observedHistory: WeakRef<HistoryState>;
  documentPublications: number;
  historyPublications: number;
  interrupted: boolean;
}

function available(state: Editor, tabs: Tabs, field: Field): boolean {
  const layer = activeLayerOf(state.document);
  return state.document !== null && state.document.revision >= 0 && !state.hubOpen && !state.zenMode
    && (state.activeTool === 'move' || state.activeTool === 'transform')
    && layer?.type === 'raster' && !layer.locked && state.activeLayerId === layer.id
    && (field !== 'angle' || state.activeTool === 'transform')
    && !state.effectDraft && !state.opacityDraft && !state.automationDocumentIsolationActive
    && !state.automationIsolationQuarantine && !state.studioPublicationTransitionQuarantine
    && !tabs.busy && !tabs.transitioning && tabs.automationLease === null && tabs.automationIsolation === null;
}

function sameContext(draft: GeometryDraft, state: Editor, tabs: Tabs): boolean {
  const selection = draft.selection.deref();
  return available(state, tabs, draft.field) && state.documentReplacementEpoch === draft.epoch
    && state.document?.id === draft.document.deref()?.id && state.activeLayerId === draft.layerId
    && state.document?.activeLayerId === draft.layerId && state.activeTool === draft.tool
    && state.activeEditTarget?.kind === draft.editKind && state.activeEditTarget?.layerId === draft.editLayerId
    && selection !== undefined && selection.length === state.selectedLayerIds.length
    && selection.every((id, index) => id === state.selectedLayerIds[index])
    && state.resourceBridge === (draft.bridge?.deref() ?? null) && tabs.activeTabId === draft.tabId
    && state.setLayerPosition === draft.positionMethod && state.setLayerRotation === draft.rotationMethod;
}

function ownsSource(draft: GeometryDraft, state: Editor, tabs: Tabs): boolean {
  return sameContext(draft, state, tabs) && state.document === draft.document.deref()
    && state.document?.revision === draft.revision && activeLayerOf(state.document) === draft.layer.deref()
    && state.history === draft.history.deref() && state.selectedLayerIds === draft.selection.deref();
}

/** The fields show one decimal; stored geometry stays exact. */
export function shownGeometry(value: number): number {
  return Math.round(value * 10) / 10;
}

function currentValue(field: Field): number {
  const layer = activeLayerOf(useEditorStore.getState().document);
  if (field === 'angle') return shownGeometry(normalizedDegrees((layer?.rotation ?? 0) * (180 / Math.PI)));
  return layer ? shownGeometry(layerContentPosition(layer)[field]) : 0;
}

function usableInput(input: HTMLInputElement): boolean {
  return input.isConnected && !input.disabled && input.ownerDocument.visibilityState === 'visible'
    && input.closest('[inert], [hidden], [aria-hidden="true"]') === null;
}

/** Compare the native edit without allocating a projected document or retaining another graph. */
function expectedGeometry(before: Document, after: Document, draft: GeometryDraft, value: number): boolean {
  if (after === before || after.revision !== before.revision + 1 || after.layers.length !== before.layers.length) return false;
  for (const key in before) {
    const property = key as keyof Document;
    if (property !== 'layers' && property !== 'revision' && before[property] !== after[property]) return false;
  }
  for (let index = 0; index < before.layers.length; index += 1) {
    const source = before.layers[index]!;
    const target = after.layers[index];
    if (!target) return false;
    if (source.id !== draft.layerId) {
      if (source !== target) return false;
      continue;
    }
    const expected = draft.field === 'angle' ? layerContentRotatedTo(source, value) : layerContentMovedTo(source, draft.field, value);
    for (const key in source) {
      const property = key as keyof Layer;
      if (property !== 'offset' && property !== 'quad' && property !== 'maskProperties'
        && expected[property] !== target[property]) return false;
    }
    if (target.rotation !== expected.rotation
      || (expected.offset === source.offset && target.offset !== source.offset)
      || target.offset.x !== expected.offset.x || target.offset.y !== expected.offset.y
      || JSON.stringify(target.quad) !== JSON.stringify(expected.quad)) return false;
    if (expected.maskProperties === source.maskProperties
      ? target.maskProperties !== source.maskProperties
      : JSON.stringify(target.maskProperties) !== JSON.stringify(expected.maskProperties)) return false;
  }
  return true;
}

function publishedEdit(draft: GeometryDraft, state: Editor, value: number): boolean {
  const before = draft.document.deref();
  const history = draft.history.deref();
  const after = state.document;
  const undo = state.history.undoStack;
  const command = undo[undo.length - 1];
  if (!before || !history || !after || !command || draft.interrupted
    || draft.documentPublications !== 1 || draft.historyPublications !== 1
    || draft.observedDocument.deref() !== after || draft.observedHistory.deref() !== state.history
    || !sameContext(draft, state, useDocumentTabsStore.getState())
    || !expectedGeometry(before, after, draft, value) || commandPublishedForDocument(after) !== command
    || command.label !== (draft.field === 'angle' ? 'Rotate layer' : 'Move layer')
    || history.undoStack.includes(command) || history.redoStack.includes(command)
    || state.history.redoStack.length !== 0 || undo.length - 1 > history.undoStack.length
    || state.history.maxDepth !== history.maxDepth || state.history.maxMemoryBytes !== history.maxMemoryBytes) return false;
  const prefixLength = undo.length - 1;
  for (let index = 0; index < prefixLength; index += 1) {
    if (undo[index] !== history.undoStack[history.undoStack.length - prefixLength + index]) return false;
  }
  return true;
}

/** Escape hands focus back to the canvas, like the W/H fields; blur when there is no canvas. */
function leaveField(input: HTMLInputElement) {
  const workspace = input.ownerDocument.getElementById('canvas-workspace');
  if (workspace instanceof HTMLElement) workspace.focus({ preventScroll: true });
  if (input.ownerDocument.activeElement === input) input.blur();
}

/** One bounded field owns source observation through synchronous native settlement. */
export function useToolGeometryDraft() {
  const xRef = useRef<HTMLInputElement>(null);
  const yRef = useRef<HTMLInputElement>(null);
  const angleRef = useRef<HTMLInputElement>(null);
  const inputs = { x: xRef, y: yRef, angle: angleRef };
  const draftRef = useRef<GeometryDraft | null>(null);
  const subscriptionsRef = useRef<(() => void)[]>([]);
  const mountedRef = useRef(false);
  const composingRef = useRef<GeometryComposition | null>(null);
  const predicate = useCanvasActions()?.isCanvasEditActive;
  const predicateRef = useRef(predicate);
  predicateRef.current = predicate;
  // `invalid` names the field whose last typed value was refused, until the next edit.
  const [view, setView] = useState<{ field: Field | null; text: string | null; notice: string | null; invalid?: Field }>({
    field: null, text: null, notice: null,
  });
  const noticeId = useId();

  const finish = (notice: string | null) => {
    const draft = draftRef.current;
    draftRef.current = null;
    const invalid = notice === toolGeometryDraftCopy.invalid ? draft?.field : undefined;
    for (const unsubscribe of subscriptionsRef.current) unsubscribe();
    subscriptionsRef.current = [];
    const composition = composingRef.current;
    const composingInput = composition?.input.deref();
    if (composition && composition.phase !== 'ended' && composingInput) {
      composition.phase = 'retired';
      if (mountedRef.current) setView({ field: composition.field, text: composingInput.value.slice(0, 32), notice, invalid });
      return;
    }
    const input = draft?.input.deref();
    if (draft && input) input.value = String(currentValue(draft.field));
    if (mountedRef.current) setView({ field: null, text: null, notice, invalid });
  };

  const endComposition = (input: HTMLInputElement) => {
    const composition = composingRef.current;
    if (!composition || composition.input.deref() !== input) return;
    // Keep the weak input guard through trailing composition input/change events.
    composition.phase = 'ended';
    input.value = String(currentValue(composition.field));
    if (mountedRef.current) setView((previous) => previous.field === composition.field
      ? { field: null, text: null, notice: previous.notice } : previous);
  };

  const beginFreshInput = (event: SyntheticEvent<HTMLInputElement>) => {
    const composition = composingRef.current;
    if (composition?.phase === 'ended' && composition.input.deref() === event.currentTarget) composingRef.current = null;
  };

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (draftRef.current) draftRef.current.interrupted = true;
      draftRef.current = null;
      composingRef.current = null;
      for (const unsubscribe of subscriptionsRef.current) unsubscribe();
      subscriptionsRef.current = [];
    };
  }, []);

  useLayoutEffect(() => {
    const composition = composingRef.current;
    const input = composition?.input.deref();
    if (composition && composition.phase !== 'ended'
      && (!input || inputs[composition.field].current !== input || !input.isConnected)) {
      composition.phase = 'ended';
      finish(toolGeometryDraftCopy.retired);
    }
    const draft = draftRef.current;
    if (!draft || predicate === draft.canvasPredicate) return;
    if (draft.phase === 'settling') draft.interrupted = true;
    else finish(toolGeometryDraftCopy.retired);
  });

  const observeEditor = (state: Editor, previous: Editor) => {
    const draft = draftRef.current;
    if (!draft) return;
    const tabs = useDocumentTabsStore.getState();
    const live = useEditorStore.getState();
    if (draft.phase === 'editing') {
      if (!ownsSource(draft, previous, tabs) || !ownsSource(draft, state, tabs) || !ownsSource(draft, live, tabs)) {
        finish(toolGeometryDraftCopy.retired);
      }
      return;
    }
    if (!sameContext(draft, previous, tabs) || !sameContext(draft, state, tabs)
      || !sameContext(draft, live, tabs) || state !== live
      || previous.document !== draft.observedDocument.deref() || previous.history !== draft.observedHistory.deref()) {
      draft.interrupted = true;
    }
    if (state.document !== draft.observedDocument.deref()) {
      draft.documentPublications += 1;
      if (state.document) draft.observedDocument = new WeakRef(state.document);
      else draft.interrupted = true;
    }
    if (state.history !== draft.observedHistory.deref()) {
      draft.historyPublications += 1;
      draft.observedHistory = new WeakRef(state.history);
    }
    if (draft.documentPublications > 1 || draft.historyPublications > 1) draft.interrupted = true;
  };

  const arm = (field: Field, input: HTMLInputElement): GeometryDraft | null => {
    const composition = composingRef.current;
    if (!mountedRef.current || !usableInput(input) || inputs[field].current !== input
      || (composition && (composition.phase === 'retired'
        || (composition.input.deref() === input && composition.phase === 'ended')
        || (composition.input.deref() !== input && composition.phase === 'composing')))
      || draftRef.current?.phase === 'settling') return null;
    if (draftRef.current) {
      if (draftRef.current.input.deref() === input) return draftRef.current;
      finish(toolGeometryDraftCopy.retired);
    }
    const state = useEditorStore.getState();
    const tabs = useDocumentTabsStore.getState();
    const document = state.document;
    const layer = activeLayerOf(document);
    if (!document || !layer || !available(state, tabs, field)) {
      input.value = String(currentValue(field));
      setView({ field: null, text: null, notice: toolGeometryDraftCopy.unavailable });
      return null;
    }
    const draft: GeometryDraft = {
      field, input: new WeakRef(input), document: new WeakRef(document), layer: new WeakRef(layer),
      history: new WeakRef(state.history), selection: new WeakRef(state.selectedLayerIds),
      bridge: state.resourceBridge ? new WeakRef(state.resourceBridge) : null,
      revision: document.revision, epoch: state.documentReplacementEpoch, layerId: layer.id,
      tool: state.activeTool, editKind: state.activeEditTarget?.kind, editLayerId: state.activeEditTarget?.layerId,
      tabId: tabs.activeTabId, positionMethod: state.setLayerPosition, rotationMethod: state.setLayerRotation,
      canvasPredicate: predicateRef.current, text: '', phase: 'editing',
      observedDocument: new WeakRef(document), observedHistory: new WeakRef(state.history),
      documentPublications: 0, historyPublications: 0, interrupted: false,
    };
    draftRef.current = draft;
    subscriptionsRef.current = [
      useEditorStore.subscribe(observeEditor),
      useDocumentTabsStore.subscribe((next, previous) => {
        if (draftRef.current !== draft) return;
        const stateNow = useEditorStore.getState();
        if (!sameContext(draft, stateNow, previous) || !sameContext(draft, stateNow, next)
          || !sameContext(draft, stateNow, useDocumentTabsStore.getState())) {
          if (draft.phase === 'settling') draft.interrupted = true;
          else finish(toolGeometryDraftCopy.retired);
        }
      }),
    ];
    return draft;
  };

  const settle = (input: HTMLInputElement) => {
    const draft = draftRef.current;
    if (!draft || draft.phase !== 'editing' || draft.input.deref() !== input) return;
    if (!mountedRef.current || inputs[draft.field].current !== input || !usableInput(input)
      || predicateRef.current !== draft.canvasPredicate
      || !ownsSource(draft, useEditorStore.getState(), useDocumentTabsStore.getState())) {
      finish(toolGeometryDraftCopy.retired);
      return;
    }
    // Arithmetic ("100+25", "*2", "+10") reads against the figure the field shows, like the W and H fields.
    const number = evaluateNumberExpression(draft.text, currentValue(draft.field));
    if ((composingRef.current?.input.deref() === input && composingRef.current.phase !== 'ended')
      || draft.text.length > 32 || input.value !== draft.text || number === null) {
      finish(toolGeometryDraftCopy.invalid);
      return;
    }
    const layer = draft.layer.deref();
    if (!layer) { finish(toolGeometryDraftCopy.retired); return; }
    // The field shows angles in (-180, 180]; store what it will show so 400 and 40 are one value.
    const degrees = draft.field === 'angle' ? normalizedDegrees(number) : number;
    const value = draft.field === 'angle' ? degrees * (Math.PI / 180) : number;
    const sameAngle = draft.field === 'angle' && degrees !== number
      ? toolGeometryDraftCopy.angleSame(number, Math.round(degrees * 10) / 10) : null;
    const noChange = draft.field === 'angle'
      ? Math.round(degrees * 10) / 10 === currentValue('angle') || Math.abs(layer.rotation - value) < 1e-6
      : number === currentValue(draft.field) || layerContentMovedTo(layer, draft.field, value) === layer;
    if (!Number.isFinite(value)) { finish(toolGeometryDraftCopy.invalid); return; }
    if (noChange) { finish(sameAngle); return; }
    // Consume before calling the human predicate: it is an external closure and can reenter.
    draft.phase = 'settling';
    let busy = true;
    try { busy = draft.canvasPredicate?.() !== false; } catch { busy = true; }
    if (busy || draft.interrupted || draftRef.current !== draft || !mountedRef.current
      || !ownsSource(draft, useEditorStore.getState(), useDocumentTabsStore.getState())) {
      if (draftRef.current === draft) finish(busy ? toolGeometryDraftCopy.unavailable : toolGeometryDraftCopy.retired);
      return;
    }
    let threw = false;
    try {
      if (draft.field === 'angle') draft.rotationMethod(draft.layerId, value);
      else draft.positionMethod(draft.layerId, draft.field, value);
    } catch { threw = true; }
    const after = useEditorStore.getState();
    const confirmed = publishedEdit(draft, after, value) && mountedRef.current && usableInput(input)
      && inputs[draft.field].current === input && predicateRef.current === draft.canvasPredicate;
    const unchanged = !draft.interrupted && draft.documentPublications === 0 && draft.historyPublications === 0
      && ownsSource(draft, after, useDocumentTabsStore.getState());
    if (draftRef.current === draft) finish(confirmed
      ? threw ? toolGeometryDraftCopy.appliedWithFailure : sameAngle
      : unchanged ? toolGeometryDraftCopy.refused : toolGeometryDraftCopy.uncertain);
  };

  const onChange = (field: Field, event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const composition = composingRef.current;
    if (composition?.input.deref() === input && composition.phase !== 'composing') {
      if (composition.phase === 'retired') {
        const text = input.value.slice(0, 32);
        setView((previous) => ({ field: composition.field, text, notice: previous.notice }));
      } else endComposition(input);
      return;
    }
    const draft = arm(field, input);
    if (!draft) return;
    if (input.value.length > 32) { finish(toolGeometryDraftCopy.invalid); return; }
    draft.text = input.value;
    setView({ field, text: draft.text, notice: null });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const composition = composingRef.current;
    // An open field tooltip consumes Escape in its document-capture listener; Escape still cancels the field.
    if ((event.defaultPrevented && event.key !== 'Escape') || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
      || (composition?.input.deref() === event.currentTarget && composition.phase !== 'ended')) return;
    if (event.key.length === 1 || event.key === 'Backspace' || event.key === 'Delete'
      || event.key === 'ArrowUp' || event.key === 'ArrowDown') beginFreshInput(event);
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      event.stopPropagation();
      const field = (Object.keys(inputs) as Field[]).find((name) => inputs[name].current === event.currentTarget);
      if (!field) return;
      const draft = arm(field, event.currentTarget);
      if (!draft) return;
      // Step from a typed expression's result, so "100+20" then Up reads 121.
      const value = evaluateNumberExpression(event.currentTarget.value, currentValue(field));
      if (value === null) return;
      draft.text = String(shownGeometry(value + (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 10 : 1)));
      setView({ field, text: draft.text, notice: null });
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || (event.key !== 'Enter' && event.key !== 'Escape')) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || draftRef.current?.phase === 'settling') return;
    if (event.key === 'Escape') {
      const input = event.currentTarget;
      finish(null);
      leaveField(input);
    // Leaving the field settles it, and hands the keyboard back as the W and H fields do.
    } else event.currentTarget.blur();
  };

  const field = (name: Field, value: number) => ({
    inputRef: inputs[name],
    value: view.field === name && view.text !== null ? view.text : value,
    'data-draft-active': view.field === name && draftRef.current?.field === name ? 'true' as const : undefined,
    'aria-describedby': view.notice ? noticeId : undefined,
    'aria-invalid': view.invalid === name ? true : undefined,
    form: '',
    onChange: (event: ChangeEvent<HTMLInputElement>) => onChange(name, event),
    onKeyDown,
    onPointerDown: beginFreshInput,
    onPaste: beginFreshInput,
    onCut: beginFreshInput,
    onBlur: (event: FocusEvent<HTMLInputElement>) => {
      settle(event.currentTarget);
      endComposition(event.currentTarget);
    },
    onCompositionStart: (event: CompositionEvent<HTMLInputElement>) => {
      if (composingRef.current && composingRef.current.phase !== 'ended') return;
      beginFreshInput(event);
      if (arm(name, event.currentTarget)) composingRef.current = {
        field: name, input: new WeakRef(event.currentTarget), phase: 'composing',
      };
    },
    onCompositionEnd: (event: CompositionEvent<HTMLInputElement>) => {
      const composition = composingRef.current;
      if (!composition || composition.input.deref() !== event.currentTarget) return;
      if (composition.phase !== 'composing') { endComposition(event.currentTarget); return; }
      composingRef.current = null;
      const draft = draftRef.current;
      if (!draft || draft.input.deref() !== event.currentTarget) {
        event.currentTarget.value = String(currentValue(name));
      } else if (draft.phase === 'editing') {
        if (event.currentTarget.value.length > 32) {
          finish(toolGeometryDraftCopy.invalid);
        } else {
          draft.text = event.currentTarget.value;
          setView({ field: name, text: draft.text, notice: null });
        }
      }
    },
  });

  return { field, notice: view.notice, noticeId };
}
