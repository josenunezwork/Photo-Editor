import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { createId, findLayerById } from '@/model/Layer';
import type { VectorSubpath } from '@/model/VectorContent';
import { readMyShapes, removeMyShape, saveMyShapeFromPath, type MyShape, type MyShapeSaveResult } from '@/ui/layout/myShapes';
import { READY_SHAPE_GROUPS, type ReadyShapeKey } from '@/lib/vector/readyShapeNames';
import { installReadyShapesRuntime } from '@/lib/vector/readyShapeRuntime';
import { dragReadyShapeGrip, knobsOfReadyShape, readyShapeGrips, readyShapePath, readyShapes, retunedReadyShape, type ReadyShape } from '@/lib/vector/readyShapes';
import { parseSvgPathData, svgPathData } from '@/lib/vector/svgPathData';
import { useEditorStore } from '@/state/editorStore';
import { Tooltip } from '@/ui/primitives';
import { armReadyShape, useReadyShapeArm } from './readyShapeArm';

// Register synchronously the moment this lazy chunk loads so handles and live sliders are ready with zero delay.
installReadyShapesRuntime({
  knobsOf: knobsOfReadyShape,
  retune: retunedReadyShape,
  grips: readyShapeGrips,
  dragGrip: dragReadyShapeGrip,
});

type Drawable = Pick<ReadyShape, 'aspect' | 'outline' | 'outlineFor' | 'knobs'> & { readonly key: string; readonly readyKey?: string; readonly name: string };

/** A drawing of the shape fitted into a square, for the menu. */
function thumbnailPath(shape: Drawable, side: number): string {
  const w = shape.aspect >= 1 ? side : side * shape.aspect;
  const h = shape.aspect >= 1 ? side / shape.aspect : side;
  return svgPathData(readyShapePath(shape, { x: (side - w) / 2, y: (side - h) / 2, w, h }));
}

/** Picking a shape arms it for the next drag; picking it again puts the plain kind back. */
function pickShape(shape: Drawable): void {
  const armed = useReadyShapeArm.getState().armed;
  // A line has no inside to fill; a ready shape is drawn with the closed kinds' Fill and Stroke.
  const store = useEditorStore.getState();
  if (store.toolOptions.shapeKind === 'line') store.updateToolOptions({ shapeKind: 'rect' });
  armReadyShape(armed?.key === shape.key ? null : {
    key: shape.key,
    ...(shape.readyKey ? { readyKey: shape.readyKey } : {}),
    name: shape.name,
    aspect: shape.aspect,
    knobs: shape.knobs,
    pathIn: (rect, values) => readyShapePath(shape, rect, values),
  }, store.activeLayerId);
}

/** Search Commands arms a shape by its key without opening the menu. */
export function pickReadyShapeByKey(key: ReadyShapeKey): void {
  const shape = readyShapes().find((each) => each.key === key);
  if (shape && useReadyShapeArm.getState().armed?.key !== key) pickShape({ ...shape, readyKey: shape.key });
}

function myDrawable(shape: MyShape): (Drawable & { readonly id: string }) | null {
  const outline: readonly VectorSubpath[] | null = parseSvgPathData(shape.d);
  return outline ? { id: shape.id, key: `my:${shape.id}`, name: shape.name, aspect: shape.aspect, outline, outlineFor: () => outline, knobs: [] } : null;
}

const SAVE_WORDS: Readonly<Record<MyShapeSaveResult, string>> = {
  saved: 'Kept in My shapes.',
  'nothing-closed': 'Close the path with the Pen first.',
  'too-complex': 'This shape has too many points to keep.',
  full: 'My shapes is full. Remove one first.',
  'not-stored': 'The browser did not keep it. Try again.',
};

const TILE_CLASS = 'focus-ring flex size-10 items-center justify-center rounded text-secondary transition-colors duration-[var(--mo-hover)] ease-pro hover:bg-control-fill-hover hover:text-primary aria-pressed:bg-control-fill-hover aria-pressed:text-primary aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-border';
const SAVE_BUTTON_CLASS = 'btn btn-quiet focus-ring mo-press flex h-7 w-full items-center justify-center gap-1.5 rounded bg-button-fill text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-dim aria-disabled:hover:bg-button-fill';
const REMOVE_TILE_CLASS = 'focus-ring absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full border border-hairline bg-elevated text-secondary opacity-0 transition-opacity duration-[var(--mo-hover)] ease-pro hover:text-primary focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100';

function ShapeTile({ armedKey, onPicked, shape }: { armedKey: string | null; onPicked: () => void; shape: Drawable }) {
  return (
    <button aria-label={shape.name} aria-pressed={armedKey === shape.key} className={TILE_CLASS} onClick={() => { pickShape(shape); onPicked(); }} title={shape.name} type="button">
      <svg aria-hidden="true" height="24" viewBox="0 0 24 24" width="24">
        <path d={thumbnailPath(shape, 24)} fill="currentColor" />
      </svg>
    </button>
  );
}

/** The Shape tool's picture menu, loaded the first time it opens. */
export default function ReadyShapesMenu({ onPicked }: { onPicked: () => void }) {
  const armedKey = useReadyShapeArm((state) => state.armed?.key ?? null);
  // The layer itself is selected, a stable reference; a fresh object here would re-render without end.
  const chosenLayer = useEditorStore((state) => findLayerById(state.document?.layers, state.activeLayerId));
  const chosenPath = chosenLayer?.vector
    ? { name: chosenLayer.name.replace(/\s+\d+$/, '') || chosenLayer.name, subpaths: chosenLayer.vector.shapes.flatMap((shape) => shape.path.subpaths) }
    : null;
  const [mine, setMine] = useState(readMyShapes);
  const [said, setSaid] = useState<string | null>(null);
  const shapes = readyShapes();
  const myDrawables = mine.flatMap((shape) => myDrawable(shape) ?? []);
  return (
    <div className="flex min-h-0 w-[264px] flex-1 flex-col">
      <div className="max-h-[calc(var(--radix-popover-content-available-height)-92px)] min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain pb-1">
        {READY_SHAPE_GROUPS.map((group) => (
          <section aria-label={group} className="flex flex-col gap-1" key={group}>
            <h3 className="px-1 text-[11px] font-medium text-muted">{group}</h3>
            <div className="grid grid-cols-6 gap-1">
              {shapes.filter((shape) => shape.group === group).map((shape) => (
                <ShapeTile armedKey={armedKey} key={shape.key} onPicked={onPicked} shape={{ ...shape, readyKey: shape.key }} />
              ))}
            </div>
          </section>
        ))}
        {myDrawables.length > 0 ? (
          <section aria-label="My shapes" className="flex flex-col gap-1">
            <h3 className="px-1 text-[11px] font-medium text-muted">My shapes</h3>
            <div className="grid grid-cols-6 gap-1 pt-0.5">
              {myDrawables.map((shape) => (
                <div className="group relative" key={shape.key}>
                  <ShapeTile armedKey={armedKey} onPicked={onPicked} shape={shape} />
                  <button
                    aria-label={`Remove ${shape.name}`}
                    className={REMOVE_TILE_CLASS}
                    onClick={() => {
                      if (!removeMyShape(shape.id)) {
                        setSaid('The browser did not remove it. Try again.');
                        return;
                      }
                      if (armedKey === shape.key) armReadyShape(null);
                      setMine(readMyShapes());
                      setSaid(null);
                    }}
                    title={`Remove ${shape.name}`}
                    type="button"
                  >
                    <X aria-hidden="true" className="size-2.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </div>
      <div className="mt-2 shrink-0 border-t border-hairline pt-2.5">
        {/* aria-disabled, not disabled: a disabled button takes no hover or focus, so its hint could not say why. */}
        <Tooltip content={chosenPath ? 'Keep the selected shape or Pen path for later.' : 'Select a Pen path or shape layer first.'} side="top">
          <button
            aria-disabled={!chosenPath ? 'true' : undefined}
            className={SAVE_BUTTON_CLASS}
            onClick={() => {
              if (!chosenPath) return;
              const result = saveMyShapeFromPath({ subpaths: chosenPath.subpaths }, chosenPath.name, createId('my-shape'));
              setSaid(SAVE_WORDS[result]);
              setMine(readMyShapes());
            }}
            type="button"
          >
            <Plus aria-hidden="true" className="h-3.5 w-3.5" /> Save as My Shape
          </button>
        </Tooltip>
        {said ? <p aria-live="polite" className="mt-1.5 px-0.5 text-[11px] text-secondary">{said}</p> : null}
        <p className="mt-1.5 px-0.5 text-[11px] text-muted">Drag to draw. Hold Shift to stretch.</p>
      </div>
    </div>
  );
}
