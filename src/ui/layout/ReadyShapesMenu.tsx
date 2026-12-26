import { X } from 'lucide-react';
import { useState } from 'react';
import { createId, findLayerById } from '@/model/Layer';
import type { VectorSubpath } from '@/model/VectorContent';
import { readMyShapes, removeMyShape, saveMyShapeFromPath, type MyShape, type MyShapeSaveResult } from '@/ui/layout/myShapes';
import { READY_SHAPE_GROUPS, type ReadyShapeKey } from '@/lib/vector/readyShapeNames';
import { installReadyShapesRuntime } from '@/lib/vector/readyShapeRuntime';
import { dragReadyShapeGrip, knobsOfReadyShape, readyShapeGrips, readyShapePath, readyShapes, retunedReadyShape, type ReadyShape } from '@/lib/vector/readyShapes';
import { parseSvgPathData, svgPathData } from '@/lib/vector/svgPathData';
import { useEditorStore } from '@/state/editorStore';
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
  });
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
  'nothing-closed': 'Only a closed path can be kept. Close it with the Pen first.',
  'too-complex': 'This shape has too many points to keep in My shapes.',
  full: 'My shapes is full. Remove one first.',
  'not-stored': 'The browser did not keep it. Try again.',
};

const TILE_CLASS = 'focus-ring flex size-11 items-center justify-center rounded-inner text-secondary transition-colors duration-[var(--mo-hover)] ease-pro hover:bg-control-fill-hover hover:text-primary aria-pressed:bg-control-fill-hover aria-pressed:text-primary';
const TEXT_BUTTON_CLASS = 'focus-ring rounded-inner px-1 text-left text-[11px] text-secondary underline-offset-2 hover:text-primary hover:underline disabled:cursor-not-allowed disabled:no-underline disabled:opacity-dim';
const REMOVE_TILE_CLASS = 'focus-ring absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full border border-hairline bg-elevated text-secondary opacity-0 transition-opacity duration-[var(--mo-hover)] ease-pro hover:text-primary focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100';

function ShapeTile({ armedKey, onPicked, shape }: { armedKey: string | null; onPicked: () => void; shape: Drawable }) {
  return (
    <button aria-label={shape.name} aria-pressed={armedKey === shape.key} className={TILE_CLASS} onClick={() => { pickShape(shape); onPicked(); }} title={shape.name} type="button">
      <svg aria-hidden="true" height="26" viewBox="0 0 26 26" width="26">
        <path d={thumbnailPath(shape, 26)} fill="currentColor" />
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
    ? { name: chosenLayer.name, subpaths: chosenLayer.vector.shapes.flatMap((shape) => shape.path.subpaths) } : null;
  const [mine, setMine] = useState(readMyShapes);
  const [said, setSaid] = useState<string | null>(null);
  const shapes = readyShapes();
  const myDrawables = mine.flatMap((shape) => myDrawable(shape) ?? []);
  return (
    <div className="flex w-[296px] flex-col gap-3">
      {READY_SHAPE_GROUPS.map((group) => (
        <section aria-label={group} className="flex flex-col gap-1.5" key={group}>
          <h3 className="px-1 text-[11px] text-secondary">{group}</h3>
          <div className="grid grid-cols-6 gap-1">
            {shapes.filter((shape) => shape.group === group).map((shape) => (
              <ShapeTile armedKey={armedKey} key={shape.key} onPicked={onPicked} shape={{ ...shape, readyKey: shape.key }} />
            ))}
          </div>
        </section>
      ))}
      <section aria-label="My shapes" className="flex flex-col gap-1.5">
        <h3 className="px-1 text-[11px] text-secondary">My shapes</h3>
        {myDrawables.length > 0 ? (
          <div className="grid grid-cols-6 gap-1">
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
        ) : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <button
            className={TEXT_BUTTON_CLASS}
            disabled={!chosenPath}
            onClick={() => {
              if (!chosenPath) return;
              const result = saveMyShapeFromPath({ subpaths: chosenPath.subpaths }, chosenPath.name, createId('my-shape'));
              setSaid(SAVE_WORDS[result]);
              setMine(readMyShapes());
            }}
            title={chosenPath ? undefined : 'Choose a Pen path or a placed SVG shape first.'}
            type="button"
          >
            Save as My Shape
          </button>
        </div>
        {said ? <p aria-live="polite" className="px-1 text-[11px] text-secondary">{said}</p> : null}
      </section>
      <p className="px-1 text-[11px] text-secondary">Drag on the photo to draw it. Hold Shift to change its proportions.</p>
    </div>
  );
}
