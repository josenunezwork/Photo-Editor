import type { ReadableText } from '@/lib/text/readableText';
import { createId, findLayerById, type TextContent } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useRef } from 'react';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

export const READABLE_TEXT_COPY = {
  label: 'Readable',
  hint: 'Readable on any photo: the ink that shows up here, and a soft shadow if it needs one',
  strength: 'Strength',
  strengthLabel: 'Readable text strength',
  notNeeded: 'These words already stand out here. Turn it up for more.',
} as const;

type Inked = Pick<TextContent, 'color' | 'runs' | 'y'>;
interface Readied { readonly readable: ReadableText; readonly text: TextContent }

/** Loaded when asked for: start-up code shows the switch. */
async function madeReadable(actions: Pick<CanvasActions, 'smallPhotoSource'> | null, layerId: string | undefined, text: TextContent): Promise<Readied> {
  const [{ photoUnderText }, { readableAsNeeded }] = await Promise.all([import('@/lib/text/photoUnderText'), import('@/lib/text/textStyleOnPhoto')]);
  const document = useEditorStore.getState().document;
  if (!document) return { readable: { strength: 0 }, text };
  const photo = photoUnderText(document, layerId ?? null, actions?.smallPhotoSource?.());
  return readableAsNeeded(text, photo, photo.place);
}

/** The ink Readable replaced, so turning it off gives it back while nobody has changed the words or their ink since. */
const inkBefore = new Map<string, { readonly before: TextContent; readonly chosen: TextContent }>();
const inkOf = ({ color, runs, y }: TextContent): Inked => ({ color, runs, y });
/** Words added since took the same ink; letters inked one by one are only known by the words they were in. */
const sameInk = (a: TextContent, b: TextContent) => a.color === b.color && (a.content === b.content || (!a.runs && !b.runs)) && JSON.stringify(a.runs) === JSON.stringify(b.runs);

/** Words made readable while they were typed become a layer of their own, which can still give their first ink back. */
export function carryReadableInk(draftId: string, layerId: string): void {
  const earlier = inkBefore.get(draftId);
  inkBefore.delete(draftId);
  if (earlier) inkBefore.set(layerId, earlier);
}

/** The words as they are now in the ink they had. Their place is worked out again: applying the ink moved the layer, not the text. */
async function inEarlierInk(text: TextContent, { color, runs }: TextContent): Promise<TextContent> {
  const { keepTextLinesInPlace } = await import('@/lib/text/textLinePlace');
  return keepTextLinesInPlace(text, { ...text, color, runs });
}

/**
 * Turning Readable on and off and changing the strength of its shadow, on the text being typed or on a text layer. On,
 * it may also change the words' ink, in the same Undo step. A drag of the strength is one Undo step: `end` closes it.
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
  const change = (next: ReadableText | null, ink?: Inked) => {
    if (draft) { actions?.setInlineTextReadable?.(next, ink); return; }
    if (!layerId) return;
    if (ink) {
      runEdit(() => {
        const { commitTextSplices, document } = useEditorStore.getState();
        const content = findLayerById(document?.layers, layerId)?.text?.content;
        if (!document || content === undefined) return;
        commitTextSplices(layerId, { baseContent: content, baseRevision: document.revision, documentId: document.id, expectedDocument: document,
          finalContent: content, layout: { color: ink.color, y: ink.y }, readable: next, runs: ink.runs ?? null, splices: [] });
      });
      return;
    }
    runEdit(() => useEditorStore.getState().setReadableText(layerId, next, gesture.current ? { coalesceKey: gesture.current } : undefined));
  };
  return {
    toggle: () => {
      gesture.current = null;
      const asked = ++request.current;
      if (!text) { if (readable) change(null); return; }
      const key = layerId ?? '';
      const earlier = inkBefore.get(key);
      const isInked = earlier !== undefined && sameInk(text, earlier.chosen);
      if (readable && !isInked) { change(null); return; }
      const source = useEditorStore.getState().document;
      const made: Promise<{ readonly readable: ReadableText | null; readonly text: TextContent }> = readable && earlier
        ? inEarlierInk(text, earlier.before).then((inked) => ({ readable: null, text: inked })) : madeReadable(actions, layerId, text);
      void made.then((next) => {
        if (request.current !== asked || useEditorStore.getState().document !== source) return;
        if (next.readable && next.text !== text) inkBefore.set(key, { before: text, chosen: next.text });
        change(next.readable, next.text === text ? undefined : inkOf(next.text));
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
