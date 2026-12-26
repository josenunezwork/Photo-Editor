import { useState, type ComponentProps, type RefObject } from 'react';

import { applyHomography } from '@/lib/homography';
import { pointTextGrowthEligibleV1, pointTextHasClippedDependentsV1 } from '@/lib/text/pointTextSourcePlan';
import { textSourceViewportProjection, tryTextViewportToSourcePoint } from '@/lib/text/textGeometry';
import type { Document } from '@/model/Document';
import type { Viewport } from '@/model/EditorValueTypes';
import { findLayerById, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { InlineTextEditor } from './InlineTextEditor';
import type { TextOriginRoom } from './InlineTextFrame';
import { useTextMoveSnap } from './useTextMoveSnap';

type InlineTextEditorProps = ComponentProps<typeof InlineTextEditor>;

/**
 * Deferred projective plane for an inline text edit.
 *
 * CanvasView owns the edit transaction, draft, history callbacks, and the
 * unwarped action toolbar. This plane owns only the first-use presentation
 * math: a source-sized wrapper projected through the layer's affine/quad
 * transform and the inverse pointer conversion for the source-space editor.
 */
export interface InlineTextEditorPlaneProps extends Omit<InlineTextEditorProps, 'frameHost' | 'moveSnap' | 'pointerToSource' | 'projectFrame' | 'room' | 'zoom'> {
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly layer: Layer;
  readonly viewport: Viewport;
}

/** A box is pulled as far as the photo goes, or its own pixels where those reach further or are turned. */
function boxRoom(layer: Layer, photo: Document, own: TextOriginRoom): TextOriginRoom {
  if (layer.rotation !== 0) return own;
  const across = own.right / layer.size.w, down = own.bottom / layer.size.h;
  return {
    left: Math.min(0, Math.ceil(-layer.offset.x * across)), top: Math.min(0, Math.ceil(-layer.offset.y * down)),
    right: Math.max(own.right, Math.floor((photo.width - layer.offset.x) * across)), bottom: Math.max(own.bottom, Math.floor((photo.height - layer.offset.y) * down)),
  };
}

export function InlineTextEditorPlane({ containerRef, layer, text, viewport, ...editorProps }: InlineTextEditorPlaneProps) {
  const [frameHost, setFrameHost] = useState<HTMLElement | null>(null);
  const document = useEditorStore(state => state.document);
  const projection = textSourceViewportProjection(layer, viewport);
  const moveSnap = useTextMoveSnap(layer, viewport.zoom);

  if (!projection) {
    return null;
  }

  // Applying an edit grows a layer to wherever its words went; one that cannot grow keeps them on its own pixels.
  const own = { left: 0, top: 0, right: layer.sourceSize.w, bottom: layer.sourceSize.h };
  const free = document && findLayerById(document.layers, layer.id) && pointTextGrowthEligibleV1(layer, pointTextHasClippedDependentsV1(layer, document.layers));
  const room = !free ? own : text.boxWidth === undefined ? { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity } : boxRoom(layer, document, own);
  const screenScale = Math.max(0.05, viewport.zoom * (layer.size.w / Math.max(1, layer.sourceSize.w)));

  return <><div style={{ left: 0, position: 'absolute', top: 0, transform: projection.transform, transformOrigin: projection.transformOrigin }}>
    <div style={{ left: text.x, position: 'absolute', top: text.y }}>
      <InlineTextEditor
        {...editorProps}
        frameHost={frameHost}
        moveSnap={moveSnap}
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
