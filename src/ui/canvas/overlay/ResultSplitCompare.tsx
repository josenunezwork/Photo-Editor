import { useCallback, useLayoutEffect, useState } from 'react';

import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { CanvasSplitCompareSurface } from './CanvasSplitCompareSurface';
import { RESULT_SPLIT_COMPARE_COPY as COPY } from './resultSplitCompareCopy';

/** The photo without the result, as a picture of the whole photo. The caller owns `image` and may close it once replaced. */
export interface ResultSplitCompareBefore {
  readonly image: ImageBitmap;
  readonly width: number;
  readonly height: number;
  /** True while the picture still shows the photo as it is. Asked once, when the picture is handed over. */
  isCurrent(): boolean;
}

interface AcceptedPicture {
  readonly before: ResultSplitCompareBefore;
  /** The photo the picture was read from; a different object means the photo has changed since. */
  readonly document: Document;
}

/**
 * The canvas is the reply: a divider on the photo itself, with the photo as it was on its left and the result on its
 * right. It rests at the photo's left edge, so nothing covers the result until the person drags it, presses it, or
 * moves it with the arrow keys.
 */
export function ResultSplitCompare({ before, paused = false, peek = false, onPeek, labelsWhenOpen = false }: Readonly<{
  before: ResultSplitCompareBefore | null;
  /** Another before view owns the photo for now (Before is held, or the arrival wipe is playing). */
  paused?: boolean;
  /** Open to 35 % and back once, the first time the divider shows, so the person sees what it does. */
  peek?: boolean;
  /** The peek has started; the caller records that it was shown. */
  onPeek?: () => void;
  /** Show the Before and After pills only while the divider is off the edge; at rest the photo carries no badge. */
  labelsWhenOpen?: boolean;
}>) {
  const document = useEditorStore((state) => state.document);
  const [accepted, setAccepted] = useState<AcceptedPicture | null>(null);

  useLayoutEffect(() => {
    if (!before) { setAccepted(null); return; }
    const live = useEditorStore.getState().document;
    if (live && before.isCurrent()) setAccepted({ before, document: live });
  }, [before]);

  const picture = accepted && document !== null && accepted.document === document ? accepted.before : null;
  const handleDrawError = useCallback(() => {
    setAccepted((current) => (current?.before === picture ? null : current));
  }, [picture]);

  if (!picture || paused) return null;

  return (
    <CanvasSplitCompareSurface
      accentColor="var(--ask)"
      afterLabel={COPY.after}
      beforeHeight={picture.height}
      beforeImage={picture.image}
      beforeLabel={COPY.before}
      beforeWidth={picture.width}
      gripVariant="ask"
      handleLabel={COPY.handle}
      handleTitle={COPY.handleTitle}
      initialFraction={0}
      labelsWhenOpen={labelsWhenOpen}
      mode="result"
      onDrawError={handleDrawError}
      onPeek={onPeek}
      peek={peek}
      regionLabel={COPY.region}
      restAtLeftEdge
      valueText={(percent) => (percent <= 0 ? COPY.valueRest : percent >= 100 ? COPY.valueAll : COPY.value(percent))}
    />
  );
}
