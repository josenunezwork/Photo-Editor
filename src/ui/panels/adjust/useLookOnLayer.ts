import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { getPreset, type OpPreset } from '@/engine/ops/presets';
import { findLookAgain } from '@/lib/effect/findLookAgain';
import { getLooksPutOnVersion, lookHolder, lookLayers, lookOnLayer, sameLookPresetNodes, subscribeLooksPutOn } from '@/lib/effect/lookOnLayer';
import { lookStepWitness } from '@/lib/automation/recipe/lookStep';
import { putLookOn } from '@/lib/effect/putLookOn';
import type { SmallPhotoSource } from '@/lib/shell/smallPhotoPictures';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { useInspectorEffectUndo } from './useInspectorEffectUndo';

const NO_EFFECTS: readonly AdjustmentNode[] = [];

/** The Look seen on the layer, and which adjustments the panel lists: a Look's own effects only once a person asks for them. */
export function useLookOnLayer(document: Document | null, layer: Layer | null, selectedId: string | null, readSource: (() => SmallPhotoSource | null) | undefined) {
  const effects = layer?.effects ?? NO_EFFECTS;
  const customPresets = useEditorStore((state) => state.customPresets);
  const looksVersion = useSyncExternalStore(subscribeLooksPutOn, getLooksPutOnVersion, getLooksPutOnVersion);
  const [found, setFound] = useState(0);
  const layerId = layer?.id;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `found` and `looksVersion` track newly recognised, updated or forgotten looks
  const holder = useMemo(() => (document && layerId ? lookHolder(document, layerId) : null), [document, found, layerId, looksVersion]);
  const worn = holder?.effects ?? NO_EFFECTS;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- as above
  const rawLook = useMemo(() => lookOnLayer(worn), [found, looksVersion, worn]);
  // A saved look that was updated, undone or deleted no longer matches this layer: never hide hand-edited adjustments behind a ghost look.
  const look = useMemo(() => {
    if (!rawLook) return null;
    if (getPreset(rawLook.preset.id)) return rawLook;
    const live = customPresets.find((entry) => entry.id === rawLook.preset.id && sameLookPresetNodes(entry, rawLook.preset));
    return live ? { ...rawLook, preset: live } : null;
  }, [customPresets, rawLook]);
  /** Where a look could be found again, as text: the same after a change to anything else. A look has at least two effects. */
  const places = useMemo(() => {
    const layers = document && layerId ? lookLayers(document, layerId) : [];
    return layers.some((one) => one.effects.length > 1) ? JSON.stringify(layers.map((one) => one.effects)) : '';
  }, [document, layerId]);
  useEffect(() => {
    if (look || !layerId || !places) return undefined;
    let tries = 0;
    let timer = 0;
    // A photo just opened is still on its way to the GPU, and so is the code that measures it.
    const search = () => {
      if (findLookAgain(layerId, readSource)) setFound((count) => count + 1);
      else if ((tries += 1) < 5) timer = window.setTimeout(search, 200 * 2 ** tries);
    };
    timer = window.setTimeout(search);
    return () => window.clearTimeout(timer);
  }, [layerId, look, places, readSource]);
  // The panel opened on the first adjustment by itself, and that one turned out to be the look's.
  useEffect(() => {
    if (found > 0 && look?.nodes[0]?.id === selectedId) useEditorStore.getState().selectEffect(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when a look was just found, never when its effects are opened
  }, [found]);
  const [openedId, setOpenedId] = useState<string | null>(null);
  /** The photo whose look has a layer of its own, while that layer is chosen to show the look's effects. */
  const openedFrom = useRef<string | null>(null);
  const firstId = look?.nodes[0]?.id ?? null;
  const open = look !== null && holder?.id === layerId && (openedId === firstId || look.nodes.some(({ id }) => id === selectedId));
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
    /** Shows the Look's effects and returns the first one to choose, or folds them away. */
    toggle: (): string | null => {
      const { selectEffect, setActiveLayer } = useEditorStore.getState();
      setOpenedId(open ? null : firstId);
      if (open) {
        selectEffect(null);
        if (document?.layers.some(({ id }) => id === openedFrom.current)) setActiveLayer(openedFrom.current!);
        openedFrom.current = null;
        return null;
      }
      if (!holder || holder.id === layerId) return firstId;
      openedFrom.current = layerId ?? null;
      setActiveLayer(holder.id);
      selectEffect(firstId);
      return null;
    },
  };
}

/** `putLookOn` as a change made in this panel. True once done; a refusal says why instead. */
export function wearLook(preset: OpPreset | null, strength: number, label: string, undo: Pick<ReturnType<typeof useInspectorEffectUndo>, 'observeMutation' | 'retire'>): boolean | string {
  let refusal = '';
  try {
    // No label for the offer: its line would push the looks down from under the pointer.
    const published = undo.observeMutation(() => { refusal = putLookOn(preset, strength, label, undefined, lookStepWitness); }, '');
    return refusal || published;
  } catch {
    undo.retire();
    return false;
  }
}
