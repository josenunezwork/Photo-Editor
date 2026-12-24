import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';

import { OP_PRESETS } from '@/engine/ops/presets';
import type { SmallPhotoVariant } from '@/lib/shell/smallPhotoPictures';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useSmallPhotoPictures, useSmallPicture } from '@/ui/panels/adjust/useSmallPhotoPictures';

const TILE = { height: 20, width: 20 } as const;

/** This photo wearing a look, at the size of a button's drawing. */
export function StepLookPicture({ fallback, presetId }: { readonly fallback: ReactNode; readonly presetId: string }) {
  const document = useEditorStore((state) => state.document);
  const actions = useCanvasActions();
  const variants = useMemo((): readonly SmallPhotoVariant[] => OP_PRESETS.filter(({ id }) => id === presetId)
    .map((preset) => ({ key: presetId, kind: 'look', preset, strength: 1 })), [presetId]);
  const shelf = useSmallPhotoPictures({
    document, enabled: true, layerId: document?.activeLayerId, readSource: actions?.smallPhotoSource, tile: TILE, variants,
  });
  const picture = useSmallPicture(shelf, presetId);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const context = picture ? canvas?.getContext('2d') : null;
    if (!canvas || !context || !picture) return;
    canvas.width = picture.width;
    canvas.height = picture.height;
    const image = context.createImageData(picture.width, picture.height);
    image.data.set(picture.data);
    context.putImageData(image, 0, 0);
  }, [picture]);

  if (!picture) return fallback;
  return <canvas aria-hidden="true" className="h-5 w-5 rounded-[4px] object-cover ring-1 ring-border" data-step-look={presetId} ref={canvasRef} />;
}
