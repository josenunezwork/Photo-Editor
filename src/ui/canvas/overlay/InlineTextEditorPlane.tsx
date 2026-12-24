import { useState, type ComponentProps, type RefObject } from 'react';

import { applyHomography } from '@/lib/homography';
import { pointTextGrowthEligibleV1, pointTextHasClippedDependentsV1 } from '@/lib/text/pointTextSourcePlan';
import { textSourceViewportProjection, tryTextViewportToSourcePoint } from '@/lib/text/textGeometry';
import type { Viewport } from '@/model/EditorValueTypes';
import { findLayerById, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { InlineTextEditor } from './InlineTextEditor';

type InlineTextEditorProps = ComponentProps<typeof InlineTextEditor>;

/**
 * Deferred projective plane for an inline text edit.
 *
 * CanvasView owns the edit transaction, draft, history callbacks, and the
 * unwarped action toolbar. This plane owns only the first-use presentation
 * math: a source-sized wrapper projected through the layer's affine/quad
 * transform and the inverse pointer conversion for the source-space editor.
 */
export interface InlineTextEditorPlaneProps extends Omit<InlineTextEditorProps, 'frameHost' | 'pointerToSource' | 'projectFrame' | 'room' | 'zoom'> {
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly layer: Layer;
  readonly viewport: Viewport;
}

export function InlineTextEditorPlane({ containerRef, layer, text, viewport, ...editorProps }: InlineTextEditorPlaneProps) {
  const [frameHost, setFrameHost] = useState<HTMLElement | null>(null);
  const layers = useEditorStore(state => state.document?.layers);
  const projection = textSourceViewportProjection(layer, viewport);

  if (!projection) {
    return null;
  }

  // Applying an edit grows a click-made layer to wherever its words went; any other keeps them on its own pixels.
  const free = layers && findLayerById(layers, layer.id) && pointTextGrowthEligibleV1(layer, text, pointTextHasClippedDependentsV1(layer, layers));
  const room = free ? { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity }
    : { left: 0, top: 0, right: layer.sourceSize.w, bottom: layer.sourceSize.h };
  const screenScale = Math.max(0.05, viewport.zoom * (layer.size.w / Math.max(1, layer.sourceSize.w)));

  return <><div style={{ left: 0, position: 'absolute', top: 0, transform: projection.transform, transformOrigin: projection.transformOrigin }}>
    <div style={{ left: text.x, position: 'absolute', top: text.y }}>
      <InlineTextEditor
        {...editorProps}
        frameHost={frameHost}
        projectFrame={({ x, y }) => applyHomography(projection.sourceToViewport, { x: x + text.x, y: y + text.y })}
        room={room}
        pointerToSource={({ x, y }) => {
          const rect = containerRef.current?.getBoundingClientRect();
          if (!rect) return null;
          const source = tryTextViewportToSourcePoint(layer, viewport, { x: x - rect.left, y: y - rect.top });
          return source ? { x: source.x - text.x, y: source.y - text.y } : null;
        }}
        screenScale={screenScale}
        text={text}
        zoom={1}
      />
    </div>
  </div>
  {/* Outside the projected plane, so the outline and its handles are whole screen pixels at any zoom. */}
  <div ref={setFrameHost} style={{ left: 0, position: 'absolute', top: 0 }} /></>;
}
