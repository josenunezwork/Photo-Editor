import { useCropSession } from '@/tools/cropSession';
import { cropActionStripCopy as COPY } from '@/ui/canvas/overlay/cropActionStripCopy';

export function CropSessionOptions({ restart }: { restart: () => void }) {
  const session = useCropSession();
  const update = (patch: Partial<typeof session>) => { useCropSession.setState(patch); restart(); };
  const button = 'focus-ring h-7 shrink-0 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover';
  return <div className="flex shrink-0 items-center gap-1">
    <button aria-pressed={session.custom} className={button} onClick={() => update({ custom: !session.custom })} type="button">{COPY.custom}</button>
    {session.custom ? <>
      <input aria-label={COPY.customWidth} className="h-7 w-12 rounded border border-border bg-input px-1 text-[11px]" max="10000" min="0.01" onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value) && value >= .01 && value <= 10000) useCropSession.setState({ width: value }); }} onBlur={restart} step="0.1" type="number" value={session.width} />
      <span aria-hidden="true">:</span>
      <input aria-label={COPY.customHeight} className="h-7 w-12 rounded border border-border bg-input px-1 text-[11px]" max="10000" min="0.01" onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value) && value >= .01 && value <= 10000) useCropSession.setState({ height: value }); }} onBlur={restart} step="0.1" type="number" value={session.height} />
    </> : null}
    <button aria-pressed={session.flipped} className={button} onClick={() => update({ flipped: !session.flipped })} type="button">{COPY.flip}</button>
  </div>;
}
