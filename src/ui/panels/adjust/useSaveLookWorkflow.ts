import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { OpPreset } from '@/engine/ops/presets';
import { effectsOnPartOnly, effectsSeenOn } from '@/lib/effect/lookOnLayer';
import { captureLookPreset, includedLookNodes, type LookCaptureRow } from '@/lib/effect/lookPresetCapture';
import { createId, findLayerById } from '@/model/Layer';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { LookPresetSaveResult } from '@/state/slices/presetSlices';
import { SAVE_LOOK_COPY, defaultLookName } from './saveLookCopy';

export interface SaveLookReview {
  readonly visit: number;
  readonly name: string;
  readonly rows: readonly LookCaptureRow[];
  readonly included: ReadonlySet<string>;
  /** Rows that a mask or a selected area keeps to a part of this photo. */
  readonly partOnly: ReadonlySet<string>;
  readonly stale: boolean;
  readonly phase: 'review' | 'writing' | 'result';
  readonly candidate: OpPreset | null;
  readonly result: LookPresetSaveResult | null;
  readonly message: string;
}
interface LookOwner {
  readonly documentId: string;
  readonly layerId: string;
  readonly replacementEpoch: number;
  source: WeakRef<Document>;
}
interface LookRevealRequest {
  readonly owner: LookOwner;
  readonly presetId: string;
  readonly source: Element | null;
}

function ownedLookSource(owner: LookOwner) {
  const state = useEditorStore.getState();
  if (!state.document || state.document.id !== owner.documentId || state.activeLayerId !== owner.layerId
    || state.documentReplacementEpoch !== owner.replacementEpoch) return null;
  const layer = findLayerById(state.document.layers, owner.layerId);
  return layer && layer.type !== 'group' ? { state, document: state.document, layer } : null;
}

/** What a look can hold of this layer. What changed only part of the photo waits for the person's tick, unless there is nothing else. */
function captureRows(document: Document, layerId: string): Pick<SaveLookReview, 'rows' | 'included' | 'partOnly'> {
  const rows = captureLookPreset(effectsSeenOn(document, layerId));
  const partOnly = effectsOnPartOnly(document, layerId);
  const portable = rows.filter(row => row.node);
  const whole = portable.filter(row => !partOnly.has(row.id));
  return { rows, partOnly, included: new Set((whole.length ? whole : portable).map(row => row.id)) };
}

/** Review owns detached parameters; synchronous observation permanently retires departed owners. */
export function useSaveLookWorkflow(active: boolean, documentId: string | null, layerId: string | null, admit: () => boolean) {
  const [review, setReview] = useState<SaveLookReview | null>(null);
  const reviewRef = useRef(review);
  const ownerRef = useRef<LookOwner | null>(null);
  const observationRef = useRef<(() => void) | null>(null);
  const revealRef = useRef<LookRevealRequest | null>(null);
  const sequence = useRef(0);
  const contextRef = useRef({ active, documentId, layerId });
  contextRef.current = { active, documentId, layerId };
  const publish = (next: SaveLookReview | null) => { reviewRef.current = next; setReview(next); };
  const close = () => {
    revealRef.current = null;
    ownerRef.current = null;
    observationRef.current?.();
    observationRef.current = null;
    publish(null);
  };
  const current = () => {
    const owner = ownerRef.current;
    const context = contextRef.current;
    if (!owner || !context.active || context.documentId !== owner.documentId || context.layerId !== owner.layerId) return null;
    return ownedLookSource(owner);
  };
  useLayoutEffect(() => {
    if (ownerRef.current && (!active || !current())) close();
  });
  useLayoutEffect(() => () => {
    revealRef.current = null;
    ownerRef.current = null;
    observationRef.current?.();
    observationRef.current = null;
    reviewRef.current = null;
  }, []);

  const beginObservation = (owner: LookOwner) => {
    close();
    ownerRef.current = owner;
    observationRef.current = useEditorStore.subscribe(() => {
      if (ownerRef.current !== owner) return;
      const source = current();
      if (!source) { close(); return; }
      const reveal = revealRef.current;
      if (reveal && !source.state.customPresets.some(preset => preset.id === reveal.presetId)) { close(); return; }
      const captured = reviewRef.current;
      if (captured && !captured.stale && source.document !== owner.source.deref()) publish({ ...captured, stale: true });
    });
  };
  const open = () => {
    if (!contextRef.current.active || !admit()) return;
    const state = useEditorStore.getState();
    const layer = findLayerById(state.document?.layers, state.activeLayerId);
    if (!state.document || !layer || layer.type === 'group' || state.document.id !== contextRef.current.documentId
      || layer.id !== contextRef.current.layerId) return;
    const captured = captureRows(state.document, layer.id);
    if (!captured.included.size) return;
    beginObservation({ documentId: state.document.id, layerId: layer.id,
      replacementEpoch: state.documentReplacementEpoch, source: new WeakRef(state.document) });
    publish({ visit: ++sequence.current, name: defaultLookName(layer.name),
      ...captured, stale: false,
      phase: 'review', candidate: null, result: null, message: '' });
  };
  const openRef = useRef(open);
  openRef.current = open;
  const saveLookDockRequest = useEditorStore((state) => {
    const request = state.panelDockFocusRequest;
    return request?.panel === 'properties' && request.target?.kind === 'disclosure'
      && request.target.id === 'looks' && request.target.openSaveLook
      ? request : null;
  });
  useEffect(() => {
    const target = saveLookDockRequest?.target;
    if (!active || !saveLookDockRequest || target?.kind !== 'disclosure'
      || target.documentId !== documentId || target.layerId !== layerId) return;
    useEditorStore.getState().acknowledgePanelDockFocus(saveLookDockRequest.generation);
    openRef.current();
  }, [active, documentId, layerId, saveLookDockRequest]);
  const refresh = () => {
    const captured = reviewRef.current;
    if (!captured || captured.phase === 'writing' || captured.result?.code === 'stored') return;
    if (!admit()) {
      const latest = reviewRef.current;
      if (!current()) { close(); return; }
      if (latest && latest.visit === captured.visit) publish({ ...latest, message: SAVE_LOOK_COPY.admissionRefused });
      return;
    }
    const source = current();
    const owner = ownerRef.current;
    if (!source || !owner) { close(); return; }
    owner.source = new WeakRef(source.document);
    publish({ ...captured, ...captureRows(source.document, source.layer.id), stale: false,
      phase: 'review', candidate: null, result: null, message: SAVE_LOOK_COPY.refreshed });
  };
  const changeName = (name: string) => {
    const captured = reviewRef.current;
    if (captured && !captured.candidate && captured.phase !== 'writing') publish({ ...captured, name });
  };
  const toggle = (id: string) => {
    const captured = reviewRef.current;
    if (!captured || captured.candidate || captured.phase === 'writing' || !captured.rows.some(row => row.id === id && row.node)) return;
    const included = new Set(captured.included);
    if (included.has(id)) included.delete(id); else included.add(id);
    publish({ ...captured, included });
  };
  const save = () => {
    const captured = reviewRef.current;
    if (!captured || captured.phase === 'writing' || captured.result?.code === 'stored' || !captured.name.trim()) return;
    if (!admit()) {
      const latest = reviewRef.current;
      if (!current()) { close(); return; }
      if (latest && latest.visit === captured.visit) publish({ ...latest, message: SAVE_LOOK_COPY.admissionRefused });
      return;
    }
    const source = current();
    const owner = ownerRef.current;
    if (!source || !owner) { close(); return; }
    if (captured.stale || source.document !== owner.source.deref()) { publish({ ...captured, stale: true }); return; }
    const nodes = includedLookNodes(captured.rows, captured.included);
    if (!nodes.length) return;
    const candidate = captured.candidate ?? { id: createId('preset'), label: captured.name, nodes };
    publish({ ...captured, candidate, phase: 'writing', message: '' });
    let result: LookPresetSaveResult;
    try { result = useEditorStore.getState().saveLookPreset(candidate); }
    catch { result = { code: 'uncertain', preset: candidate, reason: 'save-unconfirmed' }; }
    const latest = reviewRef.current;
    if (ownerRef.current !== owner || !latest || latest.visit !== captured.visit || !current()) return;
    publish({ ...latest, candidate: result.preset, result, phase: 'result' });
  };
  /** The name of the look it went to, or null when there is no confirmed save to show. */
  const show = (reveal: (presetId: string) => boolean): string | null => {
    const captured = reviewRef.current;
    if (!current()) { close(); return null; }
    const owner = ownerRef.current;
    if (captured?.result?.code !== 'stored' || !owner) return null;
    const request: LookRevealRequest = { owner, presetId: captured.result.preset.id, source: globalThis.document.activeElement };
    revealRef.current = request;
    if (!reveal(request.presetId)) {
      if (revealRef.current !== request) return null;
      revealRef.current = null;
      publish({ ...captured, message: SAVE_LOOK_COPY.showUnavailable });
      return null;
    }
    if (revealRef.current !== request || ownerRef.current !== owner || !current()) return null;
    publish(null);
    return captured.result.preset.label;
  };
  const consumeReveal = () => {
    const request = revealRef.current;
    if (!request) return null;
    revealRef.current = null;
    const source = current();
    const eligible = ownerRef.current === request.owner && source?.state.customPresets.some(preset => preset.id === request.presetId);
    close();
    return eligible ? { presetId: request.presetId, source: request.source } : null;
  };
  return { review, open, close, refresh, changeName, toggle, save, show, consumeReveal };
}
