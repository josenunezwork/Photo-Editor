import type { ReadableText } from '@/lib/text/readableText';
import { createId, findLayerById, type TextContent } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useRef } from 'react';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

export const READABLE_TEXT_COPY = {
  label: 'Readable',
  hint: 'Readable on any photo: a soft shadow round the words',
  strength: 'Strength',
  strengthLabel: 'Readable text strength',
  notNeeded: 'These words already stand out here. Turn it up for more.',
} as const;

/** Loaded when asked for: start-up code shows the switch. */
async function shadowNeeded(actions: Pick<CanvasActions, 'smallPhotoSource'> | null, layerId: string | undefined, text: TextContent): Promise<ReadableText> {
  const [{ photoUnderText }, { readableAsNeeded }] = await Promise.all([import('@/lib/text/photoUnderText'), import('@/lib/text/textStyleOnPhoto')]);
  const document = useEditorStore.getState().document;
  if (!document) return { strength: 0 };
  return readableAsNeeded(text, photoUnderText(document, layerId ?? null, actions?.smallPhotoSource?.()), findLayerById(document.layers, layerId)?.offset ?? { x: 0, y: 0 });
}

/**
 * Turning the words' shadow on and off and changing its strength, on the text being typed or on a text layer. A drag of
 * the strength is one Undo step: `end` closes it.
 */
export function useReadableText({ actions, draft, layerId, readable, runEdit, text }: {
  actions: Pick<CanvasActions, 'setInlineTextReadable' | 'smallPhotoSource'> | null;
  /** The words are being typed on the photo. */
  draft: boolean;
  layerId: string | undefined;
  readable: ReadableText | null;
  runEdit: (edit: () => void) => void;
  text: TextContent | null | undefined;
}) {
  const request = useRef(0);
  const gesture = useRef<string | null>(null);
  const change = (next: ReadableText | null) => {
    if (draft) { actions?.setInlineTextReadable?.(next); return; }
    if (!layerId) return;
    runEdit(() => useEditorStore.getState().setReadableText(layerId, next, gesture.current ? { coalesceKey: gesture.current } : undefined));
  };
  return {
    toggle: () => {
      gesture.current = null;
      const asked = ++request.current;
      if (readable) { change(null); return; }
      if (!text) return;
      const source = useEditorStore.getState().document;
      void shadowNeeded(actions, layerId, text).then((needed) => {
        if (request.current === asked && useEditorStore.getState().document === source) change(needed);
      }, () => undefined);
    },
    setStrength: (strength: number) => {
      if (!readable) return;
      gesture.current ??= createId('readable-strength');
      change({ ...readable, strength: Math.round(strength) });
    },
    end: () => { gesture.current = null; },
  };
}
