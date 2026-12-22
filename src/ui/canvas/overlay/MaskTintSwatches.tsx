import { chooseMaskTint, MASK_TINTS, useMaskTintStore } from '@/lib/layer/maskTint';
import { Tooltip } from '@/ui/primitives/Tooltip';

/** The mask color, beside whatever shows it: red says nothing over a red subject. */
export function MaskTintSwatches() {
  const chosen = useMaskTintStore((state) => state.tint);
  return (
    <div aria-label="Mask color" className="pointer-events-auto flex shrink-0 items-center" role="group">
      {MASK_TINTS.map((tint) => (
        <Tooltip content={`${tint.label} mask color`} key={tint.id} side="bottom">
          <button
            aria-label={tint.label}
            aria-pressed={tint === chosen}
            className="focus-ring group inline-flex h-6 w-6 items-center justify-center rounded text-primary"
            onClick={() => chooseMaskTint(tint)}
            type="button"
          >
            <span
              className="h-3.5 w-3.5 rounded-full ring-1 ring-inset ring-[var(--canvas-ink-casing)] group-aria-pressed:outline group-aria-pressed:outline-2 group-aria-pressed:outline-offset-1 group-aria-pressed:outline-current"
              style={{ backgroundColor: `rgb(${tint.rgb.join(' ')})` }}
            />
          </button>
        </Tooltip>
      ))}
    </div>
  );
}
