import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';

import { hasOp } from '@/engine/ops/registry';
import type { Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { stackMoveTarget } from '@/ui/panels/stackReorder';
import { effectStackResults } from './effectStackBrowserModel';
import { effectStackDragContextMatches, effectStackDragDestination, effectStackDragOwnsState, type EffectStackDragDestination, type EffectStackDragOwner } from './effectStackDragModel';
import { EFFECT_WORKSPACE_COPY, effectDragCompletedText, effectStackResultText, effectWorkspaceActionLabel, selectedEffectToggleOutcomeLabel } from './effectWorkspaceCopy';
import { useInspectorEffectUndo } from './useInspectorEffectUndo';
import type { GradientRamp, LevelsMap } from '@/model/AdjustmentNode';
import { boundedGradientRamp, gradientRampContextMatches, gradientRampOwnsState, gradientRampsEqual, type GradientRampApplyResult, type GradientRampReviewOwner } from './gradientRampReviewOwner';
import { GRADIENT_RAMP_REVIEW_COPY } from './gradientRampReviewCopy';
import { boundedLevels, levelsContextMatches, levelsOwnsState, levelsEqual, sameLevelsReviewFields, type LevelsApplyResult, type LevelsReviewOwner } from './levelsReviewOwner';
import { LEVELS_REVIEW_COPY } from './levelsReviewCopy';
import { effectColorContextMatches, effectColorOwnsState, storedEffectColor, type EffectColorApplyResult, type EffectColorReviewOwner } from './effectColorReviewOwner';
import { EFFECT_COLOR_REVIEW_COPY } from './effectColorReviewCopy';

type ToolbarAction = 'up' | 'down' | 'duplicate' | 'delete' | 'reset' | 'strength' | 'toggle' | 'selected-toggle';
interface BrowserContext {
  readonly active: boolean;
  readonly documentId: string | null;
  readonly layer: Layer | null;
  readonly selectedNodeId: string | null;
  readonly sectionRef: RefObject<HTMLDivElement>;
  readonly addRef: RefObject<HTMLButtonElement>;
}
interface FocusRequest {
  readonly documentId: string;
  readonly layerId: string;
  readonly nodeId: string | null;
  readonly destination: 'editor' | 'stack' | 'survivor' | 'add';
  readonly source: Element | null;
  readonly epoch: number;
}
interface DragCompletion {
  readonly document: WeakRef<Document>;
  readonly command: WeakRef<Command>;
  readonly layerId: string;
  readonly replacementEpoch: number;
}

function dragCompletionAvailable(completion: DragCompletion, state: ReturnType<typeof useEditorStore.getState>): boolean {
  const command = completion.command.deref();
  return command !== undefined && completion.document.deref() === state.document
    && completion.replacementEpoch === state.documentReplacementEpoch && completion.layerId === state.activeLayerId
    && state.history.undoStack[state.history.undoStack.length - 1] === command;
}

export function useEffectStackBrowser(context: BrowserContext) {
  const contextRef = useRef(context);
  contextRef.current = context;
  const [query, setQuery] = useState('');
  const queryRef = useRef(query);
  queryRef.current = query;
  const [activeResultId, setActiveResultId] = useState<string | null>(null);
  const [message, setMessageState] = useState('');
  const dragCompletionRef = useRef<DragCompletion | null>(null);
  const setMessage = useCallback((value: string) => {
    dragCompletionRef.current = null;
    setMessageState(value);
  }, []);
  const retireDragCompletion = useCallback(() => {
    if (!dragCompletionRef.current) return;
    dragCompletionRef.current = null;
    setMessageState('');
  }, []);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const focusEpoch = useRef(0);
  const pendingFocus = useRef<FocusRequest | null>(null);
  const [focusRevision, setFocusRevision] = useState(0);
  const undo = useInspectorEffectUndo({ active: context.active, documentId: context.documentId, layerId: context.layer?.id ?? null, rootRef: context.sectionRef });
  const rows = useMemo(() => effectStackResults(context.layer?.effects ?? [], query), [context.layer?.effects, query]);
  const activeResult = rows.find((row) => row.node.id === activeResultId) ?? rows[0] ?? null;
  const filtering = query.length > 0;

  const currentOwner = useCallback(() => {
    const expected = contextRef.current;
    const state = useEditorStore.getState();
    if (!expected.active || !expected.documentId || state.document?.id !== expected.documentId
      || state.activeLayerId !== expected.layer?.id) return null;
    const layer = findLayerById(state.document.layers, state.activeLayerId);
    return layer ? { state, layer } : null;
  }, []);

  useLayoutEffect(() => {
    pendingFocus.current = null;
    queryRef.current = '';
    setQuery('');
    setActiveResultId(null);
    setMessage('');
    if (!context.active || !context.documentId || !context.layer?.id) return;
    const supersede = () => { focusEpoch.current += 1; pendingFocus.current = null; };
    const unsubscribe = useEditorStore.subscribe((next, previous) => {
      if (!currentOwner()) supersede();
      const completion = dragCompletionRef.current;
      if (completion && (!dragCompletionAvailable(completion, previous) || !dragCompletionAvailable(completion, next)
        || !dragCompletionAvailable(completion, useEditorStore.getState()))) retireDragCompletion();
    });
    globalThis.document.addEventListener('focusin', supersede, true);
    globalThis.document.addEventListener('pointerdown', supersede, true);
    globalThis.document.addEventListener('keydown', supersede, true);
    globalThis.document.addEventListener('visibilitychange', supersede);
    window.addEventListener('blur', supersede);
    return () => {
      pendingFocus.current = null;
      dragCompletionRef.current = null;
      unsubscribe();
      globalThis.document.removeEventListener('focusin', supersede, true);
      globalThis.document.removeEventListener('pointerdown', supersede, true);
      globalThis.document.removeEventListener('keydown', supersede, true);
      globalThis.document.removeEventListener('visibilitychange', supersede);
      window.removeEventListener('blur', supersede);
    };
  }, [context.active, context.documentId, context.layer?.id, currentOwner, retireDragCompletion, setMessage]);

  useLayoutEffect(() => {
    const request = pendingFocus.current;
    if (!request) return;
    pendingFocus.current = null;
    const owner = currentOwner();
    const root = context.sectionRef.current;
    if (!owner || !root?.isConnected || request.epoch !== focusEpoch.current
      || owner.state.document?.id !== request.documentId || owner.layer.id !== request.layerId
      || owner.state.selectedEffectId !== request.nodeId) return;
    const focused = globalThis.document.activeElement;
    if (focused !== request.source && !(focused === globalThis.document.body && !request.source?.isConnected)) return;
    let target: HTMLElement | null = null;
    if (request.destination === 'editor') {
      target = root.querySelector<HTMLElement>('[data-effect-editor]');
    } else if (request.destination === 'add') {
      if (owner.layer.effects.length === 0) target = context.addRef.current;
    } else {
      target = [...root.querySelectorAll<HTMLButtonElement>('[data-effect-select-id]')]
        .find((button) => button.dataset.effectSelectId === request.nodeId)
        ?? (request.destination === 'survivor' ? root.querySelector<HTMLElement>('[data-effect-editor]') : searchRef.current);
    }
    target?.focus();
  }, [context.addRef, context.sectionRef, context.selectedNodeId, currentOwner, focusRevision, rows]);

  useLayoutEffect(() => {
    if (!activeResultId || !currentOwner() || globalThis.document.activeElement !== searchRef.current) return;
    const target = [...(context.sectionRef.current?.querySelectorAll<HTMLButtonElement>('[data-effect-select-id]') ?? [])]
      .find((button) => button.dataset.effectSelectId === activeResultId);
    target?.scrollIntoView({ block: 'nearest' });
  }, [activeResultId, context.sectionRef, currentOwner]);

  const requestFocus = useCallback((request: FocusRequest) => {
    pendingFocus.current = request;
    setFocusRevision((revision) => revision + 1);
  }, []);
  const admit = useCallback(() => {
    if (!currentOwner()) return false;
    if (!undo.settle()) {
      setMessage(EFFECT_WORKSPACE_COPY.finishAdjustment);
      return false;
    }
    if (!currentOwner()) return false;
    setMessage('');
    return true;
  }, [currentOwner, setMessage, undo]);

  const select = useCallback((nodeId: string) => {
    if (!admit()) return;
    const owner = currentOwner();
    if (!owner || !owner.layer.effects.some((node) => node.id === nodeId) || !owner.state.document) return;
    const request: FocusRequest = { documentId: owner.state.document.id, layerId: owner.layer.id, nodeId, destination: 'editor', source: globalThis.document.activeElement, epoch: focusEpoch.current };
    owner.state.selectEffect(nodeId);
    requestFocus(request);
  }, [admit, currentOwner, requestFocus]);

  const mutate = useCallback((nodeId: string, action: ToolbarAction) => {
    const selectedToggle = action === 'selected-toggle';
    const gestureOwner = selectedToggle ? currentOwner() : null;
    const gestureMatches = gestureOwner?.layer.effects.filter((effect) => effect.id === nodeId) ?? [];
    const gestureNode = gestureMatches[0];
    // Draft settlement can publish parameters and reenter; retain only the original toggle intent.
    const selectedIntent = gestureOwner?.state.document && gestureNode ? {
      documentId: gestureOwner.state.document.id,
      replacementEpoch: gestureOwner.state.documentReplacementEpoch,
      layerId: gestureOwner.layer.id,
      nodeId,
      enabled: gestureNode.enabled,
    } : null;
    if (selectedToggle) {
      if (!selectedIntent || gestureMatches.length !== 1 || gestureOwner?.state.selectedEffectId !== nodeId
        || contextRef.current.selectedNodeId !== nodeId) {
        setMessage(EFFECT_WORKSPACE_COPY.selectedTargetUnavailable);
        return;
      }
      try {
        if (!admit()) return;
      } catch {
        undo.retire();
        setMessage(EFFECT_WORKSPACE_COPY.selectedToggleUnconfirmed);
        return;
      }
    } else if (!admit()) return;
    const owner = currentOwner();
    if (!owner?.state.document) {
      if (selectedToggle) {
        undo.retire();
        setMessage(EFFECT_WORKSPACE_COPY.selectedTargetUnavailable);
      }
      return;
    }
    const index = owner.layer.effects.findIndex((node) => node.id === nodeId);
    const node = owner.layer.effects[index];
    if (selectedToggle && (!selectedIntent || owner.state.document.id !== selectedIntent.documentId
      || owner.state.documentReplacementEpoch !== selectedIntent.replacementEpoch || owner.layer.id !== selectedIntent.layerId
      || !node || node.enabled !== selectedIntent.enabled || owner.state.selectedEffectId !== selectedIntent.nodeId
      || contextRef.current.selectedNodeId !== selectedIntent.nodeId
      || owner.layer.effects.filter((effect) => effect.id === nodeId).length !== 1)) {
      undo.retire();
      setMessage(EFFECT_WORKSPACE_COPY.selectedTargetUnavailable);
      return;
    }
    if (!node || (action !== 'toggle' && owner.state.selectedEffectId !== nodeId)) return;
    if (selectedToggle && !node.enabled) {
      if (node.disabledReason === 'missing-lut-asset') {
        setMessage(EFFECT_WORKSPACE_COPY.missingLutHelp);
        return;
      }
      if (!hasOp(node.type)) {
        setMessage(EFFECT_WORKSPACE_COPY.selectedOperationUnavailable);
        return;
      }
    }
    if ((action === 'reset' || action === 'duplicate') && !hasOp(node.type)) {
      setMessage(EFFECT_WORKSPACE_COPY.unavailableHelp);
      return;
    }
    if (action === 'strength' && (node.opacity ?? 1) === 1) return;
    if (action === 'toggle' && node.disabledReason === 'missing-lut-asset' && !node.enabled) return;
    if ((action === 'up' || action === 'down') && queryRef.current.length > 0) {
      setMessage(EFFECT_WORKSPACE_COPY.reorderHelp);
      return;
    }
    const move = action === 'up' || action === 'down'
      ? stackMoveTarget(owner.layer.effects.map((effect) => effect.id), index, action) : null;
    if ((action === 'up' || action === 'down') && !move) return;
    const nextId = (owner.layer.effects[index + 1] ?? owner.layer.effects[index - 1])?.id ?? null;
    const expectedDocumentId = selectedIntent?.documentId ?? owner.state.document.id;
    const expectedLayerId = selectedIntent?.layerId ?? owner.layer.id;
    const source = globalThis.document.activeElement;
    const epoch = focusEpoch.current;
    const label = hasOp(node.type) ? effectStackResults([node], '')[0]?.label ?? node.type : node.type;
    const presentation = action === 'selected-toggle' ? selectedEffectToggleOutcomeLabel(label, node.enabled)
      : action === 'toggle' ? (node.enabled ? 'Disable ' : 'Enable ') + label
        : effectWorkspaceActionLabel(action, label);
    let selectedDispatched = false;
    let selectedRefusal: string | null = null;
    try {
      const published = undo.observeMutation(() => {
        const live = useEditorStore.getState();
        const liveNode = findLayerById(live.document?.layers, expectedLayerId)?.effects.find((effect) => effect.id === nodeId);
        if (selectedToggle) {
          const liveOwner = currentOwner();
          if (!selectedIntent || !liveOwner || live.document?.id !== selectedIntent.documentId
            || live.documentReplacementEpoch !== selectedIntent.replacementEpoch || live.activeLayerId !== selectedIntent.layerId
            || liveOwner.state !== live || live.selectedEffectId !== selectedIntent.nodeId || contextRef.current.selectedNodeId !== selectedIntent.nodeId
            || !liveNode || liveNode.enabled !== selectedIntent.enabled
            || liveOwner.layer.effects.filter((effect) => effect.id === nodeId).length !== 1) {
            selectedRefusal = EFFECT_WORKSPACE_COPY.selectedTargetUnavailable;
            return;
          }
          if (!liveNode.enabled && liveNode.disabledReason === 'missing-lut-asset') {
            selectedRefusal = EFFECT_WORKSPACE_COPY.missingLutHelp;
            return;
          }
          if (!liveNode.enabled && !hasOp(liveNode.type)) {
            selectedRefusal = EFFECT_WORKSPACE_COPY.selectedOperationUnavailable;
            return;
          }
          selectedDispatched = true;
          live.toggleEffect(expectedLayerId, nodeId);
          return;
        }
        if (!liveNode || live.document?.id !== expectedDocumentId || live.activeLayerId !== expectedLayerId) return;
        if (action === 'up' || action === 'down') {
          if (move && queryRef.current.length === 0) live.reorderEffect(expectedLayerId, nodeId, move.targetId, move.position);
        } else if (action === 'duplicate') {
          if (hasOp(liveNode.type)) live.duplicateEffect(expectedLayerId, nodeId);
        } else if (action === 'delete') live.deleteEffect(expectedLayerId, nodeId);
        else if (action === 'reset') {
          if (hasOp(liveNode.type)) live.resetEffectParams(expectedLayerId, nodeId);
        } else if (action === 'strength') {
          const current = findLayerById(live.document?.layers, expectedLayerId)?.effects.find((effect) => effect.id === nodeId);
          if (current && (current.opacity ?? 1) !== 1) live.setEffectOpacity(expectedLayerId, nodeId, 1);
        } else live.toggleEffect(expectedLayerId, nodeId);
      }, presentation);
      if (selectedToggle) {
        const after = currentOwner();
        const matches = after?.layer.effects.filter((effect) => effect.id === nodeId) ?? [];
        if (!selectedDispatched || !published || !selectedIntent || !after || after.state.document?.id !== selectedIntent.documentId
          || after.state.documentReplacementEpoch !== selectedIntent.replacementEpoch || after.layer.id !== selectedIntent.layerId
          || after.state.selectedEffectId !== selectedIntent.nodeId || contextRef.current.selectedNodeId !== selectedIntent.nodeId
          || matches.length !== 1 || matches[0]?.enabled !== !selectedIntent.enabled) {
          undo.retire();
          setMessage(selectedRefusal ?? EFFECT_WORKSPACE_COPY.selectedToggleUnconfirmed);
        }
        return;
      }
      if (action !== 'delete' || !published) return;
      const after = currentOwner();
      if (!after || after.state.document?.id !== expectedDocumentId || after.layer.id !== expectedLayerId
        || after.layer.effects.some((effect) => effect.id === nodeId)
        || (nextId !== null ? !after.layer.effects.some((effect) => effect.id === nextId) : after.layer.effects.length !== 0)
        || epoch !== focusEpoch.current
        || (globalThis.document.activeElement !== source && !(globalThis.document.activeElement === globalThis.document.body && !source?.isConnected))) return;
      after.state.selectEffect(nextId);
      requestFocus({ documentId: expectedDocumentId, layerId: expectedLayerId, nodeId: nextId, destination: nextId ? 'survivor' : 'add', source, epoch });
    } catch {
      undo.retire();
      setMessage(selectedToggle ? EFFECT_WORKSPACE_COPY.selectedToggleUnconfirmed : EFFECT_WORKSPACE_COPY.actionFailed);
    }
  }, [admit, currentOwner, requestFocus, setMessage, undo]);

  const reorder = useCallback((owner: EffectStackDragOwner, destination: EffectStackDragDestination, presented: () => boolean) => {
    const before = useEditorStore.getState();
    const target = effectStackDragDestination(owner, before, destination.nodeId, destination.position);
    const layer = findLayerById(before.document?.layers, owner.layerId);
    if (queryRef.current.length > 0 || !presented() || !target || target.index !== destination.index || !layer) {
      setMessage(EFFECT_WORKSPACE_COPY.dragUnavailable);
      return;
    }
    const expected = [...layer.effects];
    const [source] = expected.splice(expected.findIndex((node) => node.id === owner.sourceId), 1);
    if (!source) return;
    expected.splice(target.index, 0, source);
    const label = effectStackResults([source], '')[0]?.label ?? source.type;
    let dispatched = false;
    let interrupted = false;
    const unsubscribe = useEditorStore.subscribe((next, previous) => {
      if (!effectStackDragContextMatches(owner, previous) || !effectStackDragContextMatches(owner, next)
        || !effectStackDragContextMatches(owner, useEditorStore.getState()) || !presented()) interrupted = true;
    });
    try {
      const published = undo.observeMutation(() => {
        const live = useEditorStore.getState();
        if (interrupted || queryRef.current.length > 0 || !presented() || !effectStackDragOwnsState(owner, live)) return;
        dispatched = true;
        live.reorderEffect(owner.layerId, owner.sourceId, target.nodeId, target.position);
      }, EFFECT_WORKSPACE_COPY.reorderAction);
      const after = useEditorStore.getState();
      const effects = findLayerById(after.document?.layers, owner.layerId)?.effects;
      const command = commandPublishedForDocument(after.document);
      const confirmed = dispatched && published && !interrupted && presented() && queryRef.current.length === 0
        && command !== null && after.history.undoStack[after.history.undoStack.length - 1] === command
        && effectStackDragContextMatches(owner, after) && effects?.length === expected.length
        && expected.every((node, index) => effects[index] === node);
      if (confirmed && after.document && command) {
        // The positional message belongs only to this native publication; later messages discard its witnesses.
        dragCompletionRef.current = {
          document: new WeakRef(after.document), command: new WeakRef(command),
          layerId: owner.layerId, replacementEpoch: after.documentReplacementEpoch,
        };
        setMessageState(effectDragCompletedText(label, target.index + 1, expected.length));
      } else {
        undo.retire();
        setMessage(!dispatched ? EFFECT_WORKSPACE_COPY.dragUnavailable
          : !interrupted && after.document === before.document && after.history === before.history
            ? EFFECT_WORKSPACE_COPY.dragRefused : EFFECT_WORKSPACE_COPY.dragUnconfirmed);
      }
    } catch {
      undo.retire();
      setMessage(EFFECT_WORKSPACE_COPY.dragUnconfirmed);
    } finally {
      unsubscribe();
    }
  }, [setMessage, undo]);

  const applyReviewedRamp = useCallback((owner: GradientRampReviewOwner, candidate: GradientRamp, presented: () => boolean): GradientRampApplyResult => {
    const before = useEditorStore.getState();
    const original = owner.node.deref();
    const originalLayer = findLayerById(before.document?.layers, owner.layerId);
    if (!presented() || !contextRef.current.active || contextRef.current.selectedNodeId !== owner.sourceId
      || !gradientRampOwnsState(owner, before) || !original || !originalLayer || !boundedGradientRamp(original.params.gradient)
      || !boundedGradientRamp(candidate)) return 'refused';
    if (gradientRampsEqual(original.params.gradient, candidate)) return 'unchanged';
    let dispatched = false;
    let interrupted = false;
    let publishedDocument: Document | null = null;
    let publishedHistory: typeof before.history | null = null;
    const successor = (state: ReturnType<typeof useEditorStore.getState>) => {
      const layer = findLayerById(state.document?.layers, owner.layerId);
      const node = layer?.effects.find((effect) => effect.id === owner.sourceId);
      return gradientRampContextMatches(owner, state) && layer !== undefined && node !== undefined && node !== original
        // updateLayer owns the single revision; executeCommand publishes History afterward.
        && state.document?.revision === owner.revision + 1
        && boundedGradientRamp(node.params.gradient) && gradientRampsEqual(node.params.gradient, candidate)
        && node.enabled === original.enabled && node.opacity === original.opacity && node.disabledReason === original.disabledReason
        && Object.keys(node.params).length === Object.keys(original.params).length
        && Object.keys(original.params).every((key) => key === 'gradient' || node.params[key] === original.params[key])
        && layer?.effects.length === originalLayer.effects.length
        && originalLayer.effects.every((effect, index) => effect.id === owner.sourceId ? layer.effects[index] === node : layer.effects[index] === effect);
    };
    const available = (state: ReturnType<typeof useEditorStore.getState>) => gradientRampOwnsState(owner, state)
      || (dispatched && state.document === publishedDocument && successor(state)
        && (state.history === before.history || state.history === publishedHistory));
    const unsubscribe = useEditorStore.subscribe((next, previous) => {
      if (next.document !== previous.document) {
        if (!dispatched || publishedDocument || previous.document !== before.document
          || previous.history !== before.history || next.history !== before.history || !successor(next)) interrupted = true;
        else publishedDocument = next.document;
      }
      if (next.history !== previous.history) {
        const command = next.history.undoStack[next.history.undoStack.length - 1];
        const retained = next.history.undoStack.length - 1;
        const offset = before.history.undoStack.length - retained;
        if (!publishedDocument || publishedHistory || previous.history !== before.history
          || previous.document !== publishedDocument || next.document !== publishedDocument
          || !command || before.history.undoStack.includes(command) || before.history.redoStack.includes(command)
          || next.history.redoStack.length !== 0 || offset < 0
          || next.history.maxDepth !== before.history.maxDepth || next.history.maxMemoryBytes !== before.history.maxMemoryBytes
          || !next.history.undoStack.every((entry, index) => index === retained || entry === before.history.undoStack[offset + index])) interrupted = true;
        else publishedHistory = next.history;
      }
      if (!available(previous) || !available(next) || !available(useEditorStore.getState()) || !presented()) interrupted = true;
    });
    let result: GradientRampApplyResult = 'unconfirmed';
    try {
      const published = undo.observeMutation(() => {
        const live = useEditorStore.getState();
        if (interrupted || !presented() || !gradientRampOwnsState(owner, live)
          || contextRef.current.selectedNodeId !== owner.sourceId) return;
        dispatched = true;
        live.setEffectParam(owner.layerId, owner.sourceId, 'gradient', candidate);
      }, GRADIENT_RAMP_REVIEW_COPY.undoLabel);
      const after = useEditorStore.getState();
      // The native command witness is installed only after document and History notifications return.
      const command = commandPublishedForDocument(after.document);
      result = !dispatched ? 'refused'
        : published && !interrupted && presented() && successor(after)
          && after.document === publishedDocument && after.history === publishedHistory
          && command !== null && after.history.undoStack[after.history.undoStack.length - 1] === command
          && !before.history.undoStack.includes(command) && !before.history.redoStack.includes(command) ? 'applied' : 'unconfirmed';
    } catch {
      result = dispatched ? 'unconfirmed' : 'refused';
    } finally {
      unsubscribe();
    }
    if (result !== 'applied') undo.retire();
    setMessage(GRADIENT_RAMP_REVIEW_COPY[result]);
    return result;
  }, [setMessage, undo]);

  const applyReviewedLevels = useCallback((owner: LevelsReviewOwner, candidate: LevelsMap, presented: () => boolean): LevelsApplyResult => {
    const before = useEditorStore.getState();
    const original = owner.node.deref();
    const originalLayer = findLayerById(before.document?.layers, owner.layerId);
    if (!presented() || !contextRef.current.active || contextRef.current.selectedNodeId !== owner.sourceId
      || !levelsOwnsState(owner, before) || !original || !originalLayer || !boundedLevels(original.params.levels)
      || !boundedLevels(candidate)) return 'refused';
    if (levelsEqual(original.params.levels, candidate)) return 'unchanged';
    let dispatched = false;
    let interrupted = false;
    let publishedDocument: Document | null = null;
    let publishedHistory: typeof before.history | null = null;
    const successor = (state: ReturnType<typeof useEditorStore.getState>) => {
      const document = state.document;
      const layer = findLayerById(document?.layers, owner.layerId);
      const node = layer?.effects.find((effect) => effect.id === owner.sourceId);
      return levelsContextMatches(owner, state) && document !== null && layer !== undefined && node !== undefined && node !== original
        // updateLayer owns the single revision; executeCommand publishes History afterward.
        && document.revision === owner.revision + 1
        && boundedLevels(node.params.levels) && levelsEqual(node.params.levels, candidate)
        && document !== before.document && before.document !== null
        && sameLevelsReviewFields(before.document, document, ['layers', 'revision'])
        && sameLevelsReviewFields(originalLayer, layer, ['effects'])
        && sameLevelsReviewFields(original, node, ['params'])
        && sameLevelsReviewFields(original.params, node.params, ['levels'])
        && document.layers.length === before.document.layers.length
        && before.document.layers.every((entry, index) => entry === originalLayer ? document.layers[index] === layer : document.layers[index] === entry)
        && layer.effects.length === originalLayer.effects.length
        && originalLayer.effects.every((effect, index) => effect.id === owner.sourceId ? layer.effects[index] === node : layer.effects[index] === effect);
    };
    const available = (state: ReturnType<typeof useEditorStore.getState>) => levelsOwnsState(owner, state)
      || (dispatched && state.document === publishedDocument && successor(state)
        && (state.history === before.history || state.history === publishedHistory));
    const unsubscribe = useEditorStore.subscribe((next, previous) => {
      if (next.document !== previous.document) {
        if (!dispatched || publishedDocument || previous.document !== before.document
          || previous.history !== before.history || next.history !== before.history || !successor(next)) interrupted = true;
        else publishedDocument = next.document;
      }
      if (next.history !== previous.history) {
        const command = next.history.undoStack[next.history.undoStack.length - 1];
        const retained = next.history.undoStack.length - 1;
        const offset = before.history.undoStack.length - retained;
        if (!publishedDocument || publishedHistory || previous.history !== before.history
          || previous.document !== publishedDocument || next.document !== publishedDocument
          || !command || before.history.undoStack.includes(command) || before.history.redoStack.includes(command)
          || next.history.redoStack.length !== 0 || offset < 0
          || next.history.maxDepth !== before.history.maxDepth || next.history.maxMemoryBytes !== before.history.maxMemoryBytes
          || !next.history.undoStack.every((entry, index) => index === retained || entry === before.history.undoStack[offset + index])) interrupted = true;
        else publishedHistory = next.history;
      }
      if (!available(previous) || !available(next) || !available(useEditorStore.getState()) || !presented()) interrupted = true;
    });
    let result: LevelsApplyResult = 'unconfirmed';
    try {
      const published = undo.observeMutation(() => {
        const live = useEditorStore.getState();
        if (interrupted || !presented() || !levelsOwnsState(owner, live)
          || contextRef.current.selectedNodeId !== owner.sourceId) return;
        dispatched = true;
        live.setEffectParam(owner.layerId, owner.sourceId, 'levels', candidate);
      }, LEVELS_REVIEW_COPY.undoLabel);
      const after = useEditorStore.getState();
      // The native command witness is installed only after document and History notifications return.
      const command = commandPublishedForDocument(after.document);
      result = !dispatched ? 'refused'
        : published && !interrupted && presented() && successor(after)
          && after.document === publishedDocument && after.history === publishedHistory
          && command !== null && after.history.undoStack[after.history.undoStack.length - 1] === command
          && !before.history.undoStack.includes(command) && !before.history.redoStack.includes(command) ? 'applied' : 'unconfirmed';
    } catch {
      result = dispatched ? 'unconfirmed' : 'refused';
    } finally {
      unsubscribe();
    }
    if (result !== 'applied') undo.retire();
    setMessage(LEVELS_REVIEW_COPY[result]);
    return result;
  }, [setMessage, undo]);

  const applyReviewedColor = useCallback((owner: EffectColorReviewOwner, candidate: string, presented: () => boolean): EffectColorApplyResult => {
    const before = useEditorStore.getState();
    const original = owner.node.deref();
    const originalLayer = findLayerById(before.document?.layers, owner.layerId);
    if (!presented() || !contextRef.current.active || contextRef.current.selectedNodeId !== owner.sourceId
      || !effectColorOwnsState(owner, before) || !original || !originalLayer || !storedEffectColor(original.params[owner.parameter])
      || storedEffectColor(candidate) !== candidate) return 'refused';
    if (storedEffectColor(original.params[owner.parameter]) === candidate) return 'unchanged';
    let dispatched = false;
    let interrupted = false;
    let publishedDocument: Document | null = null;
    let publishedHistory: typeof before.history | null = null;
    const successor = (state: ReturnType<typeof useEditorStore.getState>) => {
      const document = state.document;
      const layer = findLayerById(document?.layers, owner.layerId);
      const node = layer?.effects.find((effect) => effect.id === owner.sourceId);
      return effectColorContextMatches(owner, state) && document !== null && layer !== undefined && node !== undefined && node !== original
        // updateLayer owns the single revision; executeCommand publishes History afterward.
        && document.revision === owner.revision + 1
        && node.params[owner.parameter] === candidate
        && document !== before.document && before.document !== null
        && sameLevelsReviewFields(before.document, document, ['layers', 'revision'])
        && sameLevelsReviewFields(originalLayer, layer, ['effects'])
        && sameLevelsReviewFields(original, node, ['params'])
        && sameLevelsReviewFields(original.params, node.params, [owner.parameter])
        && document.layers.length === before.document.layers.length
        && before.document.layers.every((entry, index) => entry === originalLayer ? document.layers[index] === layer : document.layers[index] === entry)
        && layer.effects.length === originalLayer.effects.length
        && originalLayer.effects.every((effect, index) => effect.id === owner.sourceId ? layer.effects[index] === node : layer.effects[index] === effect);
    };
    const available = (state: ReturnType<typeof useEditorStore.getState>) => effectColorOwnsState(owner, state)
      || (dispatched && state.document === publishedDocument && successor(state)
        && (state.history === before.history || state.history === publishedHistory));
    const unsubscribe = useEditorStore.subscribe((next, previous) => {
      if (next.document !== previous.document) {
        if (!dispatched || publishedDocument || previous.document !== before.document
          || previous.history !== before.history || next.history !== before.history || !successor(next)) interrupted = true;
        else publishedDocument = next.document;
      }
      if (next.history !== previous.history) {
        const command = next.history.undoStack[next.history.undoStack.length - 1];
        const retained = next.history.undoStack.length - 1;
        const offset = before.history.undoStack.length - retained;
        if (!publishedDocument || publishedHistory || previous.history !== before.history
          || previous.document !== publishedDocument || next.document !== publishedDocument
          || !command || before.history.undoStack.includes(command) || before.history.redoStack.includes(command)
          || next.history.redoStack.length !== 0 || offset < 0
          || next.history.maxDepth !== before.history.maxDepth || next.history.maxMemoryBytes !== before.history.maxMemoryBytes
          || !next.history.undoStack.every((entry, index) => index === retained || entry === before.history.undoStack[offset + index])) interrupted = true;
        else publishedHistory = next.history;
      }
      if (!available(previous) || !available(next) || !available(useEditorStore.getState()) || !presented()) interrupted = true;
    });
    let result: EffectColorApplyResult = 'unconfirmed';
    try {
      const published = undo.observeMutation(() => {
        const live = useEditorStore.getState();
        if (interrupted || !presented() || !effectColorOwnsState(owner, live)
          || contextRef.current.selectedNodeId !== owner.sourceId) return;
        dispatched = true;
        live.setEffectParam(owner.layerId, owner.sourceId, owner.parameter, candidate);
      }, EFFECT_COLOR_REVIEW_COPY.undoLabel);
      const after = useEditorStore.getState();
      // The native command witness is installed only after document and History notifications return.
      const command = commandPublishedForDocument(after.document);
      result = !dispatched || (!interrupted && after.document === before.document && after.history === before.history
        && effectColorOwnsState(owner, after)) ? 'refused'
        : published && !interrupted && presented() && successor(after)
          && after.document === publishedDocument && after.history === publishedHistory
          && command !== null && after.history.undoStack[after.history.undoStack.length - 1] === command
          && !before.history.undoStack.includes(command) && !before.history.redoStack.includes(command) ? 'applied' : 'unconfirmed';
    } catch {
      result = dispatched ? 'unconfirmed' : 'refused';
    } finally {
      unsubscribe();
    }
    if (result !== 'applied') undo.retire();
    setMessage(EFFECT_COLOR_REVIEW_COPY[result]);
    return result;
  }, [setMessage, undo]);

  const changeQuery = useCallback((value: string) => {
    queryRef.current = value;
    setQuery(value);
    setActiveResultId(null);
  }, []);
  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      const currentIndex = rows.findIndex((row) => row.node.id === activeResult?.node.id);
      const next = rows[Math.max(0, Math.min(rows.length - 1, currentIndex + (event.key === 'ArrowDown' ? 1 : -1)))];
      setActiveResultId(next?.node.id ?? null);
    } else if (event.key === 'Enter' && activeResult) {
      event.preventDefault();
      event.stopPropagation();
      select(activeResult.node.id);
    }
  };
  const backToStack = () => {
    if (!admit()) return;
    const owner = currentOwner();
    if (!owner?.state.document || !contextRef.current.selectedNodeId) return;
    requestFocus({ documentId: owner.state.document.id, layerId: owner.layer.id, nodeId: contextRef.current.selectedNodeId, destination: 'stack', source: globalThis.document.activeElement, epoch: focusEpoch.current });
  };

  const undoEffect = () => {
    retireDragCompletion();
    try {
      undo.undo();
    } catch {
      setMessage(EFFECT_WORKSPACE_COPY.actionFailed);
    }
  };

  return { browsing: activeResultId !== null || filtering, activeResultId: activeResult?.node.id ?? null, activeAnnouncement: activeResult ? effectStackResultText(activeResult.label, activeResult.index + 1, context.layer?.effects.length ?? 0) : '', admit, applyReviewedRamp, applyReviewedLevels, applyReviewedColor, backToStack, changeQuery, filtering, message, mutate, onSearchKeyDown, query, reorder, reportDrag: setMessage, rows, searchRef, select, undo, undoEffect };
}
