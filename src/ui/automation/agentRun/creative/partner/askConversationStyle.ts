/**
 * E1-3: the conversation's two shapes, in a leaf module so the decision slot and the experience can share them
 * without importing the conversation component.
 */

/** The person's words: a quiet right-aligned raised bubble in Body type. */
export const ASK_REQUEST_BUBBLE_CLASS = 'ml-auto w-fit min-w-0 max-w-[85%] rounded-floating bg-panel-raised px-3 py-2 text-[13px] leading-5 text-primary';

/** A quiet action beside a settled line (Export, Undo after Keep): words only, so the line it follows stays the calm one. */
export const ASK_QUIET_ACTION_CLASS = 'btn btn-ghost focus-ring mo-press inline-flex h-6 items-center rounded px-1.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11';

/** A follow-up or answer chip under Ask's line: small, round as chips are, a quiet fill and no outline, with the coarse-pointer floor kept. */
export const ASK_CHIP_CLASS = 'btn btn-quiet focus-ring inline-flex h-6 items-center justify-center rounded-full border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 mo-press ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';

/** A composer tool that is on: the Ask tint and an Ask glyph. The box round it draws the only Ask outline. */
export const ASK_TOOL_ON_CLASS = 'bg-[color-mix(in_srgb,var(--ask)_18%,transparent)] text-primary [&_svg]:text-ask';

/** The picture in a row or tile that offers one: hover or keyboard focus on the `group` lifts it a pixel off the panel, a press sets it down. Under reduced motion only the shadow answers. */
export const ASK_LIFT_CLASS = 'transition-[transform,box-shadow] duration-150 ease-pro group-hover:-translate-y-px group-hover:shadow-[0_3px_8px_var(--shadow-floating)] group-focus-visible:-translate-y-px group-focus-visible:shadow-[0_3px_8px_var(--shadow-floating)] group-active:translate-y-0 group-active:shadow-none motion-reduce:transform-none motion-reduce:transition-none';
