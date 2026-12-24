import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { OpPreset } from '@/engine/ops/presets';
import { lookNodes, lookOnLayer, rememberLook, replaceLook } from '@/lib/effect/lookOnLayer';
import { measureLookPhoto } from '@/lib/shell/lookPhotoAdaptationLoader';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { activeLayerOf, type Layer } from '@/model/Layer';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import type { useInspectorEffectUndo } from './useInspectorEffectUndo';

const NO_EFFECTS: readonly AdjustmentNode[] = [];

/** The Look on the layer, and which adjustments the panel lists: a Look's own effects only once a person asks for them. */
export function useLookOnLayer(layer: Layer | null, selectedId: string | null) {
  const effects = layer?.effects ?? NO_EFFECTS;
  const look = useMemo(() => lookOnLayer(effects), [effects]);
  const [openedId, setOpenedId] = useState<string | null>(null);
  const firstId = look?.nodes[0]?.id ?? null;
  const open = look !== null && (openedId === firstId || look.nodes.some(({ id }) => id === selectedId));
  const listed = useMemo(
    () => (look && !open ? effects.filter((node) => !look.nodes.some(({ id }) => id === node.id)) : effects),
    [effects, look, open],
  );
  // A look whose effects were shown takes their settings away with it, from above the looks.
  const held = useRef<{ readonly tile: Element; readonly top: number } | null>(null);
  useLayoutEffect(() => {
    const { tile, top } = held.current ?? {};
    held.current = null;
    let box = tile?.parentElement;
    while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    if (box && tile?.isConnected) box.scrollTop += tile.getBoundingClientRect().top - top!;
  }, [look]);
  return {
    /** Keeps a pressed look's tile under the pointer through the change it makes. */
    holdStill: (tile: Element | null | undefined) => {
      held.current = tile ? { tile, top: tile.getBoundingClientRect().top } : null;
      // A refused press changes nothing; its place must not wait for a later Undo.
      window.setTimeout(() => { held.current = null; });
    },
    look, open, listed,
    selected: effects.find(({ id }) => id === selectedId) ?? listed[0] ?? null,
    /** Shows the Look's effects and returns the first one, or folds them away. */
    toggle: (): string | null => {
      setOpenedId(open ? null : firstId);
      if (!open) return firstId;
      useEditorStore.getState().selectEffect(null);
      return null;
    },
  };
}

function putLookOn(preset: OpPreset | null, strength: number, label: string): string | null {
  flushPendingRasterCommit();
  const state = useEditorStore.getState();
  const before = state.document;
  const layer = activeLayerOf(before);
  if (!before || !layer || layer.type === 'group') return null;
  const photo = preset ? lookOnLayer(layer.effects)?.photo ?? measureLookPhoto(() => state.resourceBridge?.captureCompositeSample(256)) : null;
  const placed = replaceLook(before, layer.id, preset ? lookNodes(before, layer.id, preset, photo, strength) : []);
  if (!placed.ok) return placed.message;
  if (preset) rememberLook({ preset, strength, photo, nodes: placed.nodes });
  // The selected adjustment stays selected, so nothing above the Looks opens, closes or moves.
  state.commitDocumentChange(label, before, { ...placed.document, revision: before.revision });
  return null;
}

/**
 * Puts a Look on the active layer in one History step, or takes the one there off. `current` is false when the person
 * was on another layer or photo by the end, so nothing is said there.
 */
export function wearLook(
  preset: OpPreset | null, strength: number, label: string, undo: Pick<ReturnType<typeof useInspectorEffectUndo>, 'observeMutation' | 'retire'>,
): { readonly published: boolean; readonly refusal: string | null; readonly current: boolean } {
  const owner = useEditorStore.getState();
  let refusal: string | null = null;
  let published = false;
  try {
    // No label for the offer: its line would push the looks down from under the pointer.
    published = undo.observeMutation(() => { refusal = putLookOn(preset, strength, label); }, '');
  } catch {
    undo.retire();
  }
  const state = useEditorStore.getState();
  return { published, refusal, current: state.document?.id === owner.document?.id && state.activeLayerId === owner.activeLayerId
    && state.documentReplacementEpoch === owner.documentReplacementEpoch };
}
