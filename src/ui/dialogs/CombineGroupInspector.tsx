import { X } from 'lucide-react';

import type { SimilarityTransform } from '@/lib/combineGroup/alignGroupPhotos';
import type { GroupPhotoPick } from '@/lib/combineGroup/combineGroupProtocol';
import { Slider } from '@/ui/primitives';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { ShotLine, shortName } from './CombineGroupPickStage';
import { COMBINE_GROUP_COPY as COPY } from './combineGroupPhotosCopy';

export interface SpotThumbItem {
  readonly shotIndex: number;
  readonly name: string;
  readonly covered: boolean;
  readonly url: string;
}

export interface ShotDisplay {
  readonly index: number;
  readonly id: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly previewWidth: number;
  readonly previewHeight: number;
  readonly transform: SimilarityTransform;
  readonly sameScene: boolean;
  readonly thumbUrl: string;
}

/** Right-side inspector for Edit ▸ Combine Group Photos… (Base photo, active spot size/choices, Taken parts). */
export function CombineGroupInspector({
  activePickId,
  activePickNumber,
  activeShotIndex,
  activeSpotInBase,
  baseIndex,
  bestBaseIndex,
  leftOutNames,
  matchedShots,
  maxRadius,
  minDim,
  minRadius,
  onChooseSpotShot,
  onCloseSpot,
  onRemovePick,
  onResizeSpotInRef,
  onSelectPick,
  onSwitchBaseShot,
  picks,
  pickThumbs,
  shots,
  spotThumbs,
}: {
  readonly activePickId: string | null;
  readonly activePickNumber: number | null;
  readonly activeShotIndex: number;
  readonly activeSpotInBase: { readonly radius: number; readonly scale: number } | null;
  readonly baseIndex: number;
  readonly bestBaseIndex: number;
  readonly leftOutNames: readonly string[];
  readonly matchedShots: readonly ShotDisplay[];
  readonly maxRadius: number;
  readonly minDim: number;
  readonly minRadius: number;
  readonly onChooseSpotShot: (shotIndex: number, thumbUrl: string) => void;
  readonly onCloseSpot: () => void;
  readonly onRemovePick: (pickId: string) => void;
  readonly onResizeSpotInRef: (nextRadiusInRef: number) => void;
  readonly onSelectPick: (pick: GroupPhotoPick) => void;
  readonly onSwitchBaseShot: (baseIndex: number) => void;
  readonly picks: readonly GroupPhotoPick[];
  readonly pickThumbs: Readonly<Record<string, string>>;
  readonly shots: readonly ShotDisplay[];
  readonly spotThumbs: readonly SpotThumbItem[];
}) {
  return (
    <div className="flex max-h-[clamp(370px,calc(100vh-210px),552px)] min-w-0 flex-col gap-4 overflow-y-auto pr-0.5">
      {leftOutNames.length > 0 ? (
        <div className="shrink-0 rounded-floating bg-control-fill px-3 py-2 text-[12px] leading-4 text-secondary">
          {COPY.leftOut(leftOutNames)}
        </div>
      ) : null}

      {/* Base photo selector */}
      <div className="shrink-0 space-y-2">
        <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.basePhoto}</div>
        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={COPY.basePhoto}>
          {matchedShots.map((shot) => {
            const isBase = shot.index === baseIndex;
            return (
              <button
                aria-label={shortName(shot.name)}
                aria-pressed={isBase}
                className={'flex flex-col items-center gap-1 rounded-floating p-1.5 ' + choiceCard(isBase)}
                data-base-shot={shot.index}
                key={shot.id}
                onClick={() => onSwitchBaseShot(shot.index)}
                title={shot.name}
                type="button"
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[2px] bg-canvas">
                  <img alt="" className="block h-full w-full object-cover" draggable={false} src={shot.thumbUrl} />
                  {shot.index === bestBaseIndex ? (
                    <span className="absolute bottom-0.5 left-0.5 rounded bg-elevated px-1 text-[11px] font-medium leading-4 text-primary">
                      {COPY.bestBadge}
                    </span>
                  ) : null}
                </div>
                <ShotLine name={shot.name} />
              </button>
            );
          })}
        </div>
      </div>

      {/* Active spot controls: shot choices and area size stay in one place across Fit and 100%. */}
      {activeSpotInBase ? (
        <div className="shrink-0 space-y-3 rounded-floating bg-control-fill p-3" data-combine-spot-panel="">
          <div className="flex items-center justify-between gap-2">
            <span className={DIALOG_SECTION_LABEL_CLASS}>
              {activePickNumber !== null ? COPY.partNumber(activePickNumber) : COPY.thisSpot}
            </span>
            <div className="flex items-center gap-2">
              {activePickId ? (
                <button
                  className="focus-ring text-[11px] text-secondary underline-offset-2 hover:text-primary hover:underline"
                  onClick={() => onRemovePick(activePickId)}
                  type="button"
                >
                  {COPY.removePart}
                </button>
              ) : null}
              <button
                aria-label={COPY.closeSpot}
                className="focus-ring grid h-5 w-5 place-items-center rounded text-secondary hover:bg-elevated hover:text-primary"
                onClick={onCloseSpot}
                type="button"
              >
                <X aria-hidden size={12} />
              </button>
            </div>
          </div>

          {spotThumbs.length > 0 ? (
            <div className="grid grid-cols-3 gap-1.5" aria-label={COPY.spotTitle} role="group">
              {spotThumbs.map((thumb) => {
                const chosen = thumb.shotIndex === activeShotIndex;
                return (
                  <button
                    aria-label={shortName(thumb.name)}
                    aria-pressed={chosen}
                    className={
                      'focus-ring flex flex-col items-center gap-1 rounded p-1 transition-colors duration-[var(--mo-hover)] ease-pro '
                      + (chosen ? 'bg-accent-surface shadow-[inset_0_0_0_1.5px_var(--ask)]' : 'bg-elevated hover:bg-control-fill-hover')
                      + (!thumb.covered ? ' opacity-45' : '')
                    }
                    data-spot-shot={thumb.shotIndex}
                    disabled={!thumb.covered}
                    key={thumb.shotIndex}
                    onClick={() => onChooseSpotShot(thumb.shotIndex, thumb.url)}
                    type="button"
                  >
                    <img alt="" className="block aspect-square w-full rounded-[2px] object-cover" draggable={false} src={thumb.url} />
                    <ShotLine covered={thumb.covered} name={thumb.name} />
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-[11px]">
              <span className="text-secondary">{COPY.areaSize}</span>
              <span className="numeric text-primary">
                {Math.round((activeSpotInBase.radius / minDim) * 100)}%
              </span>
            </div>
            <Slider
              defaultValue={Math.round(minDim * 0.1)}
              label={COPY.areaSize}
              max={maxRadius}
              min={minRadius}
              onChange={(val) => onResizeSpotInRef(Math.round(val / (activeSpotInBase.scale || 1)))}
              step={Math.max(1, Math.round(minDim * 0.01))}
              value={Math.max(minRadius, Math.min(maxRadius, Math.round(activeSpotInBase.radius)))}
              valueText={`${Math.round((activeSpotInBase.radius / minDim) * 100).toString()}%`}
            />
          </div>
        </div>
      ) : null}

      {/* Taken parts list */}
      <div className="flex shrink-0 flex-col gap-2">
        <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.changesHeading}</div>
        {picks.length === 0 ? (
          <p className="text-[12px] leading-4 text-muted">{COPY.noPartsYet}</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {picks.map((pick, idx) => {
              const shot = shots[pick.shotIndex];
              const selected = activePickId === pick.id;
              const thumb = pickThumbs[pick.id];
              return (
                <div
                  className={
                    'flex items-center gap-2 rounded-floating p-1.5 transition-colors duration-[var(--mo-hover)] ease-pro '
                    + (selected ? 'bg-accent-surface shadow-[inset_0_0_0_1.5px_var(--ask)]' : 'bg-control-fill hover:bg-control-fill-hover')
                  }
                  key={pick.id}
                >
                  <button
                    className="focus-ring flex min-w-0 flex-1 items-center gap-2 text-left"
                    onClick={() => onSelectPick(pick)}
                    type="button"
                  >
                    {thumb ? (
                      <img alt="" className="h-8 w-8 shrink-0 rounded-[2px] object-cover" draggable={false} src={thumb} />
                    ) : (
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[2px] bg-canvas text-[11px] font-medium text-secondary">
                        {idx + 1}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12px] text-primary">{shortName(shot?.name ?? 'Photo')}</div>
                      <div className="text-[11px] text-secondary">{COPY.partNumber(idx + 1)}</div>
                    </div>
                  </button>
                  <button
                    aria-label={`${COPY.removePart} ${COPY.partNumber(idx + 1)}`}
                    className="focus-ring grid h-6 w-6 shrink-0 place-items-center rounded text-secondary hover:bg-elevated hover:text-primary"
                    onClick={() => onRemovePick(pick.id)}
                    title={COPY.removePart}
                    type="button"
                  >
                    <X aria-hidden size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
