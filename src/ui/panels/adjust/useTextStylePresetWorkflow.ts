import { useLayoutEffect, useRef, useState } from 'react';
import { TEXT_STYLE_PRESETS, type TextStylePreset } from '@/lib/text/textStylePresets';
import { captureTextStylePreset } from '@/lib/text/textStylePresetCapture';
import { createId, findLayerById } from '@/model/Layer';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { customPresetLabel } from '@/state/editorStateHelpers';
import type { TextStylePresetSaveResult } from '@/state/slices/presetSlices';
import { STYLE_PRESET_COPY, STYLE_PRESET_REASON_COPY, defaultStylePresetName } from './stylePresetCopy';

export interface TextStylePresetReview {
  readonly visit: number;
  readonly name: string;
  readonly definition: TextStylePreset['patch'];
  readonly stale: boolean;
  readonly phase: 'review' | 'writing' | 'result';
  readonly candidate: TextStylePreset | null;
  readonly result: TextStylePresetSaveResult | null;
  readonly message: string;
}
interface PresetOwner { readonly documentId: string; readonly layerId: string; readonly epoch: number; source: WeakRef<Document> }
interface PresetReveal { readonly owner: PresetOwner; readonly presetId: string; readonly source: Element | null }
interface DeleteVisit { readonly visit: number; readonly id: string; readonly label: string }
function ownedSource(owner: PresetOwner) {
  const state = useEditorStore.getState();
  if (!state.document || state.document.id !== owner.documentId || state.activeLayerId !== owner.layerId
    || state.documentReplacementEpoch !== owner.epoch) return null;
  const layer = findLayerById(state.document.layers, owner.layerId);
  return layer && Boolean(layer.text) ? { state, document: state.document, layer } : null;
}

/** Detached definitions survive refusal; a scoped observer permanently retires departed visits. */
export function useTextStylePresetWorkflow(active: boolean, documentId: string | null, layerId: string, admit: () => boolean) {
  const [review, setReview] = useState<TextStylePresetReview | null>(null);
  const [notice, setNotice] = useState('');
  const [deletion, setDeletion] = useState<DeleteVisit | null>(null);
  const reviewRef = useRef(review);
  const deletionRef = useRef(deletion);
  const ownerRef = useRef<PresetOwner | null>(null);
  const observationRef = useRef<(() => void) | null>(null);
  const revealRef = useRef<PresetReveal | null>(null);
  const sequence = useRef(0);
  const unconfirmedRef = useRef<{ id: string | null; multiple: boolean }>({ id: null, multiple: false });
  const contextRef = useRef({ active, documentId, layerId });
  contextRef.current = { active, documentId, layerId };
  const publish = (next: TextStylePresetReview | null) => { reviewRef.current = next; setReview(next); };
  const close = () => {
    ownerRef.current = null; revealRef.current = null; observationRef.current?.(); observationRef.current = null;
    deletionRef.current = null; setDeletion(null); publish(null);
  };
  const current = () => {
    const owner = ownerRef.current;
    const context = contextRef.current;
    return owner && context.active && context.documentId === owner.documentId && context.layerId === owner.layerId ? ownedSource(owner) : null;
  };
  useLayoutEffect(() => { if (ownerRef.current && !current()) close(); });
  useLayoutEffect(() => { setNotice(''); }, [active, documentId, layerId]);
  useLayoutEffect(() => () => {
    ownerRef.current = null; revealRef.current = null; observationRef.current?.(); observationRef.current = null;
    reviewRef.current = null; deletionRef.current = null;
  }, []);
  const beginObservation = (owner: PresetOwner) => {
    close(); ownerRef.current = owner;
    observationRef.current = useEditorStore.subscribe(() => {
      if (ownerRef.current !== owner) return;
      const source = current();
      if (!source) { close(); return; }
      const reveal = revealRef.current;
      if (reveal && !source.state.customTextStylePresets.some(preset => preset.id === reveal.presetId)) { close(); return; }
      const captured = reviewRef.current;
      if (captured && !captured.stale && source.document !== owner.source.deref()) publish({ ...captured, stale: true });
    });
  };
  const ownerForContext = () => {
    const context = contextRef.current;
    const state = useEditorStore.getState();
    if (!context.active || !state.document || state.document.id !== context.documentId || state.activeLayerId !== context.layerId) return null;
    const owner: PresetOwner = { documentId: state.document.id, layerId: context.layerId, epoch: state.documentReplacementEpoch, source: new WeakRef(state.document) };
    return ownedSource(owner) ? owner : null;
  };
  const open = () => {
    if (!admit()) { setNotice(STYLE_PRESET_COPY.admissionRefused); return; }
    const owner = ownerForContext();
    const source = owner && ownedSource(owner);
    if (!owner || !source) return;
    const definition = captureTextStylePreset(source.layer.text!);
    if (!definition) { setNotice(STYLE_PRESET_COPY.captureUnavailable); return; }
    if (ownedSource(owner)?.document !== source.document) return;
    setNotice('');
    beginObservation(owner);
    publish({ visit: ++sequence.current, name: defaultStylePresetName(source.layer.name, 'type'), definition,
      stale: false, phase: 'review', candidate: null, result: null, message: unconfirmedRef.current.id !== null ? STYLE_PRESET_COPY.uncertainRefresh : '' });
  };
  const refuseAdmission = (visit: number) => {
    const latest = reviewRef.current;
    if (!current()) { close(); return; }
    if (latest?.visit === visit) publish({ ...latest, message: STYLE_PRESET_COPY.admissionRefused });
  };
  const refresh = () => {
    const captured = reviewRef.current;
    if (!captured || captured.phase === 'writing' || captured.result?.code === 'stored') return;
    if (!admit()) { refuseAdmission(captured.visit); return; }
    const source = current(); const owner = ownerRef.current;
    if (!source || !owner) { close(); return; }
    const definition = captureTextStylePreset(source.layer.text!);
    if (!definition) { publish({ ...captured, message: STYLE_PRESET_COPY.captureUnavailable }); return; }
    owner.source = new WeakRef(source.document);
    publish({ ...captured, definition, stale: false, phase: 'review', candidate: null, result: null,
      message: unconfirmedRef.current.id !== null ? STYLE_PRESET_COPY.uncertainRefresh : STYLE_PRESET_COPY.refreshed });
  };
  const changeName = (name: string) => {
    const captured = reviewRef.current;
    if (captured && !captured.candidate && captured.phase !== 'writing') publish({ ...captured, name });
  };
  const save = () => {
    const captured = reviewRef.current;
    if (!captured || captured.phase === 'writing' || captured.result?.code === 'stored' || !captured.name.trim()) return;
    if (!admit()) { refuseAdmission(captured.visit); return; }
    const source = current(); const owner = ownerRef.current;
    if (!source || !owner) { close(); return; }
    if (captured.stale || source.document !== owner.source.deref()) { publish({ ...captured, stale: true }); return; }
    const state = source.state;
    const candidate = captured.candidate ?? { id: createId('textstyle'), label: customPresetLabel(captured.name, [...TEXT_STYLE_PRESETS, ...state.customTextStylePresets]), patch: captured.definition };
    publish({ ...captured, candidate, phase: 'writing', message: '' });
    let result: TextStylePresetSaveResult;
    try { result = useEditorStore.getState().saveTextStylePreset(candidate); }
    catch { result = { code: 'uncertain', preset: candidate, reason: 'save-unconfirmed' }; }
    const latest = reviewRef.current;
    if (ownerRef.current !== owner || !latest || latest.visit !== captured.visit || !current()) return;
    const earlier = unconfirmedRef.current;
    if (result.code === 'uncertain') {
      unconfirmedRef.current = { id: candidate.id, multiple: earlier.multiple || (earlier.id !== null && earlier.id !== candidate.id) };
    } else if (result.code === 'stored' && earlier.id === candidate.id && !earlier.multiple) {
      unconfirmedRef.current = { id: null, multiple: false };
    }
    publish({ ...latest, candidate: result.preset ?? candidate, result, phase: 'result' });
  };
  const show = (reveal: (id: string) => boolean) => {
    const captured = reviewRef.current; const owner = ownerRef.current;
    if (!current()) { close(); return; }
    if (captured?.result?.code !== 'stored' || !owner) return;
    const request = { owner, presetId: captured.result.preset.id, source: globalThis.document.activeElement };
    revealRef.current = request;
    if (!reveal(request.presetId)) {
      if (revealRef.current !== request) return;
      revealRef.current = null; publish({ ...captured, message: STYLE_PRESET_COPY.showUnavailable });
    } else if (revealRef.current === request && ownerRef.current === owner && current()) publish(null);
  };
  const consumeReveal = () => {
    const request = revealRef.current;
    if (!request) return null;
    revealRef.current = null;
    const source = current();
    const eligible = ownerRef.current === request.owner && source?.state.customTextStylePresets.some(preset => preset.id === request.presetId);
    close();
    return eligible ? { presetId: request.presetId, source: request.source } : null;
  };
  const openDelete = (id: string) => {
    const owner = ownerForContext(); const source = owner && ownedSource(owner);
    const preset = source?.state.customTextStylePresets.find(entry => entry.id === id);
    if (!owner || !preset) return;
    beginObservation(owner);
    const next = { visit: ++sequence.current, id: preset.id, label: preset.label };
    deletionRef.current = next; setDeletion(next);
  };
  const confirmDelete = () => {
    const target = deletionRef.current; const source = current();
    if (!target || !source || !source.state.customTextStylePresets.some(preset => preset.id === target.id)) throw new Error(STYLE_PRESET_REASON_COPY.unavailable);
    let result;
    try { result = source.state.deleteCustomTextStylePreset(target.id); }
    catch { throw new Error(STYLE_PRESET_COPY.deleteUncertain); }
    if (result.code !== 'deleted') throw new Error(result.code === 'uncertain' ? STYLE_PRESET_COPY.deleteUncertain : STYLE_PRESET_REASON_COPY[result.reason]);
  };
  const closeDelete = (visit: number) => { if (deletionRef.current?.visit === visit) close(); };
  return { review, deletion, notice, open, close, closeDelete, refresh, changeName, save, show, consumeReveal, openDelete, confirmDelete };
}
