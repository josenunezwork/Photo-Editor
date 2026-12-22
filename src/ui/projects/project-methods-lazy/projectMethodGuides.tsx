import type { GeneralImageMethodDefinition, GeneralImageMethodScalar } from '@/lib/automation/generalImage/methodTypes';
import { HAND_BUILT_MAX_MARGIN, validHandBuiltBackground } from '@/lib/automation/generalImage/methodHandBuiltLimits';

/** What Review can draw over a result to show the Look's framing: the margin band and the floor line. */
export interface ProjectMethodGuides {
  /** Fraction of each output edge the Look keeps clear (frame-subject's margin). */
  readonly margin: number;
}

/**
 * Reads the framing the Look asked for, preferring the value its sample proof ran with.
 * Returns null for a Look that does not frame the product, so no guide claims a margin the Look never set.
 */
export function projectMethodGuidesOf(definition: GeneralImageMethodDefinition | null | undefined,
  proofParameters?: Readonly<Record<string, GeneralImageMethodScalar>>): ProjectMethodGuides | null {
  if (definition?.schema !== 'general-image-method-v6') return null;
  const frame = definition.artifact.helpers.find(helper => helper.op === 'frame-subject');
  const binding = frame?.margin;
  if (binding === undefined) return null;
  const name = typeof binding === 'number' ? null : binding.parameter;
  const margin = name === null ? binding : (proofParameters && Object.hasOwn(proofParameters, name) ? proofParameters[name] : undefined)
    ?? definition.parameters.find(parameter => parameter.name === name)?.default;
  return typeof margin === 'number' && margin > 0 && margin <= HAND_BUILT_MAX_MARGIN ? { margin } : null;
}

/** The Look's backdrop as a CSS colour, or null when it is not a plain colour. */
export function projectMethodBackdropOf(definition: GeneralImageMethodDefinition | null | undefined): string | null {
  if (definition?.schema !== 'general-image-method-v6') return null;
  const { background } = definition.artifact.targetProfile;
  return validHandBuiltBackground(background) ? background : null;
}

const pct = (value: number) => `${Math.round(value * 10000) / 100}%`;

/** Presentation only: a margin box and a baseline in percent of the output frame the parent fills. */
export function ProjectMethodGuideLines({ guides }: { readonly guides: ProjectMethodGuides }) {
  const inset = pct(guides.margin);
  return <div aria-hidden="true" className="pointer-events-none absolute inset-0" data-method-guides="true">
    <div className="absolute border border-dashed border-accent shadow-[0_0_0_1px_var(--mark-casing)]" data-method-guide="margin"
      style={{ left: inset, top: inset, right: inset, bottom: inset }} />
    <div className="absolute left-0 right-0 border-t border-warn shadow-[0_0_0_1px_var(--mark-casing)]" data-method-guide="baseline"
      style={{ top: pct(1 - guides.margin) }} />
  </div>;
}
