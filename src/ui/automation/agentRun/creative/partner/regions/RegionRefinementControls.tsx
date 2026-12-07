import type { RegionReviewControllerV1, RegionReviewViewV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';
import { REGION_REVIEW_COPY as COPY } from './regionCopy';

const CONTROL = 'focus-ring min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-border px-3 text-[12px] text-primary hover:bg-hover disabled:opacity-50';
export function RegionRefinementControls({ controller, view }: {
  readonly controller: RegionReviewControllerV1;
  readonly view: RegionReviewViewV1;
}) {
  const state = view.refinement;
  if (view.phase !== 'refining' || !state) return null;
  return <div className="grid gap-3">
    <div className="flex gap-2">
      {(['add', 'subtract'] as const).map(mode => <button key={mode} type="button" className={CONTROL}
        aria-pressed={state.settings.mode === mode} disabled={state.activeStroke}
        onClick={() => controller.configureBrush({ ...state.settings, mode })}>{COPY[mode]}</button>)}
    </div>
    <label className="grid gap-1 text-[12px] text-secondary">{COPY.brushSize}
      <input className="focus-ring min-h-7 [@media(pointer:coarse)]:min-h-11" type="range" min="1" max="256" step="1" value={state.settings.size} disabled={state.activeStroke}
        onChange={event => controller.configureBrush({ ...state.settings, size: Number(event.target.value) })} />
    </label>
    <label className="grid gap-1 text-[12px] text-secondary">{COPY.edgeSoftness}
      <input className="focus-ring min-h-7 [@media(pointer:coarse)]:min-h-11" type="range" min="0" max="100" step="1" value={state.settings.softness} disabled={state.activeStroke}
        onChange={event => controller.configureBrush({ ...state.settings, softness: Number(event.target.value) })} />
    </label>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={CONTROL} disabled={!state.canUndo} onClick={() => controller.undoBoundary()}>{COPY.undoBoundary}</button>
      <button type="button" className={CONTROL} disabled={!state.canRedo} onClick={() => controller.redoBoundary()}>{COPY.redoBoundary}</button>
      <button type="button" className={CONTROL} disabled={state.activeStroke} onClick={() => controller.resetBoundary()}>{COPY.resetBoundary}</button>
      <button type="button" className={CONTROL} onClick={() => controller.cancelRefinement()}>{COPY.cancelRefinement}</button>
    </div>
    <p className="text-[12px] text-secondary">{COPY.keyboardRefinement}</p>
  </div>;
}
