import type { ComponentProps, RefObject } from 'react';

import { textSourceViewportProjection, tryTextViewportToSourcePoint } from '@/lib/text/textGeometry';
import type { Viewport } from '@/model/EditorValueTypes';
import type { Layer, TextContent } from '@/model/Layer';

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
export interface InlineTextEditorPlaneProps extends Omit<InlineTextEditorProps, 'pointerToSource' | 'text' | 'value' | 'zoom'> {
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly layer: Layer;
  readonly text: TextContent;
  readonly value: string;
  readonly viewport: Viewport;
}

export function InlineTextEditorPlane({ containerRef, layer, text, value, viewport, ...editorProps }: InlineTextEditorPlaneProps) {
  const projection = textSourceViewportProjection(layer, viewport);

  if (!projection) {
    return null;
  }

  return <div style={{ left: 0, position: 'absolute', top: 0, transform: projection.transform, transformOrigin: projection.transformOrigin }}>
    <div style={{ left: text.x, position: 'absolute', top: text.y }}>
      <InlineTextEditor
        {...editorProps}
        pointerToSource={({ x, y }) => {
          const rect = containerRef.current?.getBoundingClientRect();
          if (!rect) return null;
          const source = tryTextViewportToSourcePoint(layer, viewport, { x: x - rect.left, y: y - rect.top });
          return source ? { x: source.x - text.x, y: source.y - text.y } : null;
        }}
        screenScale={viewport.zoom}
        maxBoxWidth={layer.sourceSize.w}
        maxBoxHeight={layer.sourceSize.h}
        text={text}
        value={value}
        zoom={1}
      />
    </div>
  </div>;
}
