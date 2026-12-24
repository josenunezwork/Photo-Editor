import type { Document as EditorDocument } from '@/model/Document';
import type { PickedColorReadout, ToolId, ToolOptionsState, Viewport } from '@/model/EditorValueTypes';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import type { GuideDragSession } from '@/ui/canvas/hooks/interactionTypes';
import type { GuideSnapMark } from '@/lib/shell/guideSnap';
import type { CanvasInk } from '@/ui/canvas/overlay/canvasInk';
import type { HoveredHandle } from '@/ui/canvas/overlay/hoveredHandle';

/**
 * What the overlay's loop in `CanvasView` hands each painter, made once per loop. `viewport`, `canvasInk`,
 * `snapMarks` and `hovered` are getters over values the loop replaces between frames: a painter reads them when it is
 * called and never keeps them, and a plain copy here would paint with the pan, zoom and ink the loop started with.
 */
export interface OverlayPaintFrame {
  readonly context: CanvasRenderingContext2D;
  readonly document: EditorDocument | null;
  readonly activeTool: ToolId;
  readonly toolOptions: ToolOptionsState;
  readonly canvasSize: { readonly width: number; readonly height: number };
  readonly viewport: Viewport;
  readonly canvasInk: CanvasInk;
  readonly toScreen: (point: LocalPoint) => LocalPoint;
  readonly showGuides: boolean;
  readonly guideDraft: GuideDragSession | null;
  readonly selectedGuideId: string | null;
  readonly snapMarks: readonly GuideSnapMark[] | null;
  readonly hovered: HoveredHandle | null;
  /** The ref itself: the pointer moves without a new loop. */
  readonly brushCursorRef: { readonly current: LocalPoint | null };
  readonly lastPickedColor: PickedColorReadout | null;
}
