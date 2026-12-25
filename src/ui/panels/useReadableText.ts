import { READABLE_TEXT_STRENGTH, type ReadableText } from '@/lib/text/readableText';
import { createId } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useRef } from 'react';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

export const READABLE_TEXT_COPY = {
  label: 'Readable',
  hint: 'Readable on any photo: a soft shadow round the words',
  strength: 'Strength',
  strengthLabel: 'Readable text strength',
} as const;

/**
 * Turning the words' shadow on and off and changing its strength, on the text being typed or on a text layer. A drag of
 * the strength is one Undo step: `end` closes it.
 */
export function useReadableText({ actions, draft, layerId, readable, runEdit }: {
  actions: Pick<CanvasActions, 'setInlineTextReadable'> | null;
  /** The words are being typed on the photo. */
  draft: boolean;
  layerId: string | undefined;
  readable: ReadableText | null;
  runEdit: (edit: () => void) => void;
}) {
  const last = useRef<ReadableText | null>(null);
  const gesture = useRef<string | null>(null);
  const change = (next: ReadableText | null) => {
    if (draft) { actions?.setInlineTextReadable?.(next); return; }
    if (!layerId) return;
    runEdit(() => useEditorStore.getState().setReadableText(layerId, next, gesture.current ? { coalesceKey: gesture.current } : undefined));
  };
  return {
    toggle: () => {
      gesture.current = null;
      if (readable) last.current = readable;
      change(readable ? null : last.current ?? { kind: 'shadow', strength: READABLE_TEXT_STRENGTH });
    },
    setStrength: (strength: number) => {
      if (!readable) return;
      gesture.current ??= createId('readable-strength');
      change({ ...readable, strength: Math.round(strength) });
    },
    end: () => { gesture.current = null; },
  };
}
