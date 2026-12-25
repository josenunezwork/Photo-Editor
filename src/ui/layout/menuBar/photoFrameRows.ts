import type { Document } from '@/model/Document';
import type { RectShape } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { PhotoFrameShape } from '@/state/slices/photoFrameSlice';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

import { MENU_ROW_NAMES } from './photoFrameCopy';

/** A new frame takes the selection's box; without one, the middle of the photo. */
function newFrameBox({ height, selection, width }: Document, shape: PhotoFrameShape): RectShape {
  const bounds = selection?.bounds;
  if (bounds && bounds.w >= 1 && bounds.h >= 1) return { x: Math.round(bounds.x), y: Math.round(bounds.y), w: Math.round(bounds.w), h: Math.round(bounds.h) };
  const short = Math.max(1, Math.round(Math.min(width, height) / 2));
  const w = shape === 'circle' ? short : Math.max(1, Math.round(width / 2)), h = shape === 'circle' ? short : Math.max(1, Math.round(height / 2));
  return { x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), w, h };
}

function addFrame(shape: PhotoFrameShape): void {
  const { addPhotoFrame, document, setActiveTool } = useEditorStore.getState();
  // In the hand at once, to be sized and put in its place.
  if (document && addPhotoFrame(shape, newFrameBox(document, shape))) setActiveTool('transform');
}

const SHAPES: readonly (readonly [shape: PhotoFrameShape, label: string])[] = [
  ['rectangle', 'New Rectangle Frame'], ['rounded', 'New Rounded Frame'], ['circle', 'New Circle Frame'],
];

/** Layer ▸ New Frame, and the layout its frames stand in. */
export function photoFrameRows({ hasDocument, hasPhotoLayout, noDocumentReason, openPhotoLayout }: {
  readonly hasDocument: boolean; readonly hasPhotoLayout: boolean; readonly noDocumentReason: string; readonly openPhotoLayout: () => void;
}): DropdownItem[] {
  return [
    {
      label: 'New Frame',
      children: SHAPES.map(([shape, label]) => ({
        label, commandId: `editor.layer.new-${shape}-frame`, humanOnly: true, sideEffect: 'reversible-edit', disabled: !hasDocument,
        disabledReason: hasDocument ? undefined : noDocumentReason, onSelect: () => addFrame(shape),
      })),
    },
    {
      label: MENU_ROW_NAMES.changeLayout + '…', commandId: 'editor.layer.change-photo-layout', humanOnly: true, opensDialog: true, sideEffect: 'reversible-edit',
      disabled: !hasPhotoLayout, disabledReason: !hasDocument ? noDocumentReason : hasPhotoLayout ? undefined : 'Needs a photo with two or more frames',
      onSelect: openPhotoLayout,
    },
  ];
}
