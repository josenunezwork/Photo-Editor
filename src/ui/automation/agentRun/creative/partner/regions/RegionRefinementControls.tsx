import type { RegionReviewControllerV1, RegionReviewViewV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';
import { RadiusGlyph } from '@/ui/panels/properties/custom/RadiusGlyph';
import type { EffectGesture } from '@/ui/panels/properties/useEffectDraftGesture';
import { REGION_REVIEW_COPY as COPY } from './regionCopy';

const CONTROL = 'btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium leading-4 text-primary hover:bg-button-fill-hover';
const TOGGLE = 'btn focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-transparent px-3 text-[12px] font-medium leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary aria-pressed:bg-accent-surface-strong aria-pressed:text-primary aria-pressed:hover:bg-accent-surface-strong [@media(prefers-contrast:more)]:aria-pressed:border-control';
export function RegionRefinementControls({ controller, view }: {
  readonly controller: RegionReviewControllerV1;
  readonly view: RegionReviewViewV1;
}) {
  const state = view.refinement;
  if (view.phase !== 'refining' || !state) return null;
  /** The brush as the controller holds it now, so two sliders touched in a row never write each other's old value. */
  const setBrush = (change: { size?: number; softness?: number }) => {
    const settings = controller.getView().refinement?.settings ?? state.settings;
    controller.configureBrush({ ...settings, ...change });
  };
  /** A live brush change: the glyph previews it on the controller, and a cancel puts the starting value back. */
  const brushGesture = (field: 'size' | 'softness'): EffectGesture<number> | null => {
    if (state.activeStroke) return null;
    const start = state.settings[field];
    return { preview: value => { setBrush({ [field]: value }); return true; }, commit: () => true, cancel: () => { setBrush({ [field]: start }); return true; } };
  };
  return <div className="grid gap-3">
    <div className="flex gap-2">
      {(['add', 'subtract'] as const).map(mode => <button key={mode} type="button" className={TOGGLE}
        aria-pressed={state.settings.mode === mode} disabled={state.activeStroke}
        onClick={() => controller.configureBrush({ ...state.settings, mode })}>{COPY[mode]}</button>)}
    </div>
    {/* While a stroke is down the brush is fixed: no gesture opens, and the tile is dimmed and ignores the pointer. */}
    <div className={state.activeStroke ? 'pointer-events-none opacity-dim' : undefined} data-brush-control="size">
      <RadiusGlyph createGesture={() => brushGesture('size')} label={COPY.brushSize} min={1} max={256} step={1}
        onSet={size => { if (!state.activeStroke) setBrush({ size }); }} value={state.settings.size} variant="size" suffix="px" />
    </div>
    <div className={state.activeStroke ? 'pointer-events-none opacity-dim' : undefined} data-brush-control="softness">
      <RadiusGlyph createGesture={() => brushGesture('softness')} label={COPY.edgeSoftness} min={0} max={100} step={1}
        onSet={softness => { if (!state.activeStroke) setBrush({ softness }); }} value={state.settings.softness} variant="blur" suffix="%" />
    </div>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={CONTROL} disabled={!state.canUndo} onClick={() => controller.undoBoundary()}>{COPY.undoBoundary}</button>
      <button type="button" className={CONTROL} disabled={!state.canRedo} onClick={() => controller.redoBoundary()}>{COPY.redoBoundary}</button>
      <button type="button" className={CONTROL} disabled={state.activeStroke} onClick={() => controller.resetBoundary()}>{COPY.resetBoundary}</button>
      <button type="button" className={CONTROL} onClick={() => controller.cancelRefinement()}>{COPY.cancelRefinement}</button>
    </div>
    <p className="text-[12px] text-secondary">{COPY.keyboardRefinement}</p>
  </div>;
}
