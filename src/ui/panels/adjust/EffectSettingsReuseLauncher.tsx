import type { EffectSettingsReuseContext } from '@/ui/panels/effect-settings-reuse-lazy/useEffectSettingsReuse';
import { ReviewOnDemand } from '@/ui/panels/ReviewOnDemand';
import { EFFECT_SETTINGS_REUSE_COPY as COPY } from './effectSettingsReuseCopy';

const loadReview = async () => (await import('@/ui/panels/effect-settings-reuse-lazy/EffectSettingsReuseSession')).EffectSettingsReuseSession;

export function EffectSettingsReuseLauncher(context: EffectSettingsReuseContext) {
  return <ReviewOnDemand context={context} copy={COPY} load={loadReview}>{(open, busy) => <button aria-disabled={busy || undefined}
    className="btn btn-quiet focus-ring mo-press min-h-7 w-full rounded border border-transparent px-2 text-left text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover [@media(pointer:coarse)]:min-h-11"
    disabled={!context.active} onClick={(event) => open(event.currentTarget)} type="button">{COPY.launch}</button>}</ReviewOnDemand>;
}
