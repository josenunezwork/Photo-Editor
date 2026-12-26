import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import * as Popover from '@radix-ui/react-popover';
import { clsx } from 'clsx';
import { Layers } from 'lucide-react';

import { opDisplayLabel, opFindsItsArea, type OpDefinition } from '@/engine/ops/registry';
import { opDescription, type OpCategoryGroup } from '@/lib/shell/adjustmentSearch';
import { isPhotoLayer, SELECT_PHOTO_LAYER_REASON } from '@/lib/shell/smoothSkinRequest';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { activeLayerOf } from '@/model/Layer';
import { Tooltip } from '@/ui/primitives';
import { adjustmentPickerNewLayerActionLabel, adjustmentPickerPrimaryActionLabel } from './addPickerCopy';
import { useAdjustmentPictures, type AdjustmentPictureFrame, type AdjustmentPicturesInput } from './useAdjustmentPictures';
import { useSmallPicture, type SmallPictureShelf } from './useSmallPhotoPictures';

/** Matches the grid's class below. */
const COLUMNS = 3;

/** The tile an arrow key reaches: rows stay inside their category, and leaving one keeps the column. */
export function adjustmentGridStep(
  categories: readonly OpCategoryGroup[],
  current: OpDefinition['type'] | null,
  key: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight',
): OpDefinition['type'] | null {
  const flat = categories.flatMap((category) => category.ops);
  const at = flat.findIndex((op) => op.type === current);
  if (at === -1) return flat[0]?.type ?? null;
  if (key === 'ArrowLeft' || key === 'ArrowRight') return flat[at + (key === 'ArrowRight' ? 1 : -1)]?.type ?? flat[at]!.type;
  const rows = categories.flatMap(({ ops }) => Array.from({ length: Math.ceil(ops.length / COLUMNS) }, (_, row) => ops.slice(row * COLUMNS, (row + 1) * COLUMNS)));
  const row = rows.findIndex((entries) => entries.some((op) => op.type === current));
  const column = rows[row]!.findIndex((op) => op.type === current);
  const next = rows[row + (key === 'ArrowDown' ? 1 : -1)];
  return next ? next[Math.min(column, next.length - 1)]!.type : flat[at]!.type;
}

/** The open photo with this adjustment on it; its line drawing until that lands, or when it cannot be drawn. */
function OpPicture({ active, documentWidth, frame, path, shelf, type }: { active: boolean; documentWidth: number; frame: AdjustmentPictureFrame | null; path: string | undefined; shelf: SmallPictureShelf; type: OpDefinition['type'] }) {
  const picture = useSmallPicture(shelf, type);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const context = picture ? canvas?.getContext('2d') : null;
    if (!canvas || !context || !picture || !frame) return;
    const scale = picture.width / documentWidth;
    canvas.width = Math.max(1, Math.round(frame.w * scale));
    canvas.height = Math.max(1, Math.round(frame.h * scale));
    const image = context.createImageData(picture.width, picture.height);
    image.data.set(picture.data);
    context.putImageData(image, -Math.round(frame.x * scale), -Math.round(frame.y * scale));
  }, [documentWidth, frame, picture]);

  return (
    <span aria-hidden="true" className={clsx(
      'relative grid aspect-[5/3] w-full place-items-center overflow-hidden rounded bg-button-fill text-secondary',
      'after:pointer-events-none after:absolute after:inset-0 after:rounded after:border',
      'group-focus-visible/face:after:border-2 group-focus-visible/face:after:border-accent',
      active ? 'after:border-2 after:border-accent' : 'after:border-hairline',
    )} data-op-picture={picture ? 'drawn' : 'glyph'}>
      {path ? <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.25} viewBox="0 0 16 16"><path d={path} /></svg> : null}
      {picture ? <canvas className="absolute inset-0 h-full w-full bg-panel-raised object-cover" ref={canvasRef}
        style={{ animation: 'wait-arrive var(--mo-swap) var(--ease-out) backwards' }} /> : null}
    </span>
  );
}

/** The Add list's results: this photo wearing each adjustment, over its name. */
export function AdjustmentPickerGrid({ activeRef, activeType, canAddAsAdjustment, canAddToLayer, categories, layerName, onLeave, onRest, onSubmit, pictures }: {
  activeRef: RefObject<HTMLButtonElement>;
  activeType: OpDefinition['type'] | null;
  canAddAsAdjustment: boolean;
  canAddToLayer: boolean;
  categories: readonly OpCategoryGroup[];
  layerName: string;
  /** The pointer left the pictures. */
  onLeave: () => void;
  /** The pointer or the keyboard came to this one. */
  onRest: (type: OpDefinition['type']) => void;
  onSubmit: (op: OpDefinition, asAdjustmentLayer: boolean) => void;
  pictures: Omit<AdjustmentPicturesInput, 'canAddToLayer'>;
}) {
  const { frame, shelf } = useAdjustmentPictures({ ...pictures, canAddToLayer });
  const [glyphs, setGlyphs] = useState<Partial<Record<AdjustmentOpType, string>>>({});
  useEffect(() => {
    let mounted = true;
    // A picker without its drawings still works, so a failed load says nothing.
    import('./opGlyphs').then((module) => { if (mounted) setGlyphs(module.OP_GLYPHS); }, () => undefined);
    return () => { mounted = false; };
  }, []);
  // Arrow keys scroll the list under a still pointer, and the browser reports that as entering a tile.
  const pointRef = useRef('');
  const moved = (event: { clientX: number; clientY: number }): boolean => {
    const point = String(event.clientX) + ',' + String(event.clientY);
    const changed = point !== pointRef.current;
    pointRef.current = point;
    return changed;
  };

  const hasPhotoLayer = isPhotoLayer(activeLayerOf(pictures.document));

  return <div className="space-y-3" onMouseLeave={onLeave}>{categories.map((category) => (
    <div key={category.category}>
      <div className="pb-1 text-[11px] text-secondary">{category.category}</div>
      <div className="grid grid-cols-3 gap-x-2 gap-y-1.5">
        {category.ops.map((op) => {
          const active = op.type === activeType;
          const label = opDisplayLabel(op.type);
          const newLayerLabel = adjustmentPickerNewLayerActionLabel(label);
          const needsPhoto = opFindsItsArea(op.type) && !hasPhotoLayer;
          const disabled = (!canAddToLayer && !canAddAsAdjustment) || needsPhoto;
          const tile = (
            <div
              className={clsx('relative min-w-0', needsPhoto && 'cursor-not-allowed')}
              key={op.type}
              onFocus={() => onRest(op.type)}
              onMouseMove={(event) => { if (moved(event)) onRest(op.type); }}
            >
              <Popover.Close asChild>
                <button
                  aria-current={active ? 'true' : undefined}
                  aria-label={needsPhoto ? `${label}. ${SELECT_PHOTO_LAYER_REASON}` : adjustmentPickerPrimaryActionLabel(label, layerName, opDescription(op), canAddToLayer)}
                  className="group/face mo-press block w-full min-w-0 text-left outline-none disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-dim"
                  disabled={disabled}
                  onClick={() => onSubmit(op, false)}
                  ref={active ? activeRef : undefined}
                  type="button"
                >
                  <OpPicture active={active} documentWidth={pictures.document?.width ?? 1} frame={frame} path={glyphs[op.type]} shelf={shelf} type={op.type} />
                  <span className={clsx('block truncate pt-1 text-[11px] leading-4 transition-colors duration-150 ease-pro', active ? 'font-medium text-primary' : 'text-secondary')}>{label}</span>
                </button>
              </Popover.Close>
              {/* On the active tile alone, so opening the list does not mount a tooltip for every tile. */}
              {active && canAddToLayer && canAddAsAdjustment && !needsPhoto ? (
                <Tooltip content={newLayerLabel} side="bottom"><Popover.Close asChild>
                  <button
                    aria-label={newLayerLabel}
                    className="focus-ring absolute right-1 top-1 grid h-6 w-6 place-items-center rounded bg-panel text-secondary transition-colors duration-150 ease-pro hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                    onClick={() => onSubmit(op, true)}
                    type="button"
                  >
                    <Layers aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                </Popover.Close></Tooltip>
              ) : null}
            </div>
          );
          return needsPhoto ? <Tooltip content={SELECT_PHOTO_LAYER_REASON} key={op.type} side="bottom">{tile}</Tooltip> : tile;
        })}
      </div>
    </div>
  ))}</div>;
}
