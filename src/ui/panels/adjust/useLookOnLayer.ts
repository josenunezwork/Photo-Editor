import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { OP_PRESETS, type OpPreset } from '@/engine/ops/presets';
import { lookOnLayer } from '@/lib/effect/lookOnLayer';
import { putLookOn } from '@/lib/effect/putLookOn';
import { recogniseLook } from '@/lib/effect/recogniseLook';
import { measureLookPhoto } from '@/lib/shell/lookPhotoAdaptationLoader';
import type { SmallPhotoSource } from '@/lib/shell/smallPhotoPictures';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { useInspectorEffectUndo } from './useInspectorEffectUndo';

const NO_EFFECTS: readonly AdjustmentNode[] = [];

/** The Look on the layer, and which adjustments the panel lists: a Look's own effects only once a person asks for them. */
export function useLookOnLayer(layer: Layer | null, selectedId: string | null, readSource: (() => SmallPhotoSource | null) | undefined) {
  const effects = layer?.effects ?? NO_EFFECTS;
  const [found, setFound] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `found` counts the looks found again in a reopened project
  const look = useMemo(() => lookOnLayer(effects), [effects, found]);
  const layerId = layer?.id;
  useEffect(() => {
    if (look || !layerId || effects.length < 2) return undefined;
    let tries = 0;
    let timer = 0;
    // A photo just opened is still on its way to the GPU, and so is the code that measures it.
    const search = () => {
      const { customPresets, document } = useEditorStore.getState();
      const source = readSource?.();
      if (document && source && !source.isBusy() && recogniseLook(document, layerId, [...OP_PRESETS, ...customPresets],
        (before) => measureLookPhoto(() => source.renderer.captureCompositeSample?.(before, 256)))) setFound((count) => count + 1);
      else if ((tries += 1) < 5) timer = window.setTimeout(search, 200 * 2 ** tries);
    };
    timer = window.setTimeout(search);
    return () => window.clearTimeout(timer);
  }, [effects, layerId, look, readSource]);
  // The panel opened on the first adjustment by itself, and that one turned out to be the look's.
  useEffect(() => {
    if (found > 0 && look?.nodes[0]?.id === selectedId) useEditorStore.getState().selectEffect(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when a look was just found, never when its effects are opened
  }, [found]);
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

/** `putLookOn` as a change made in this panel. True once done; a refusal says why instead. */
export function wearLook(preset: OpPreset | null, strength: number, label: string, undo: Pick<ReturnType<typeof useInspectorEffectUndo>, 'observeMutation' | 'retire'>): boolean | string {
  let refusal = '';
  try {
    // No label for the offer: its line would push the looks down from under the pointer.
    const published = undo.observeMutation(() => { refusal = putLookOn(preset, strength, label); }, '');
    return refusal || published;
  } catch {
    undo.retire();
    return false;
  }
}
