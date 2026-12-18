import type { Size } from '@/lib/marketplace/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { reviseHandBuiltLook, type HandBuiltLookField } from '@/ui/projects/project-methods-lazy/handBuiltLookWords';
import type { HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';

/** The suggested look currently on the project page. */
export interface LookRequestRouteLook {
  readonly settings: HandBuiltMethodSettings;
  /** The photos' own size, needed when the person asks for "original size". */
  readonly photoSize?: Size;
  /** Number of sample photos the revised look will be tried on (defaults to 3). */
  readonly sampleCount?: number;
}

export interface LookRequestRouteInput {
  readonly words: string;
  /** The look on the page, or null when no suggested look is active. */
  readonly look: LookRequestRouteLook | null;
}

export type LookRequestRouteResult =
  | {
    readonly kind: 'revise';
    readonly settings: HandBuiltMethodSettings;
    readonly followsPhotos: boolean;
    readonly changed: readonly HandBuiltLookField[];
    /** One-line reply for the project conversation turn, e.g. "Light grey background. Trying it on the 3 samples." */
    readonly line: string;
  }
  | {
    readonly kind: 'hand-to-ask';
    /** The person's original words intact, with no refusal text. */
    readonly words: string;
  };

const DEFAULT_SAMPLE_COUNT = 3;

function tryingSamplesLine(sampleCount: number): string {
  return sampleCount > 0 ? `Trying it on the ${countNoun(sampleCount, 'sample')}.` : 'Trying it on the samples.';
}

/**
 * Routes a project request on this device before anything reaches Ask. When a look is on the page and
 * `reviseHandBuiltLook` understands the words as a change to that look, returns `revise` with the updated settings
 * and the turn reply line. Otherwise hands the words intact to project Ask with no refusal text.
 */
export function lookRequestRoute({ words, look }: LookRequestRouteInput): LookRequestRouteResult {
  if (!look) return { kind: 'hand-to-ask', words };
  const revision = reviseHandBuiltLook({ words, settings: look.settings, photoSize: look.photoSize });
  if (revision.kind !== 'change') return { kind: 'hand-to-ask', words };
  const sampleCount = look.sampleCount ?? DEFAULT_SAMPLE_COUNT;
  return {
    kind: 'revise',
    settings: revision.settings,
    followsPhotos: revision.followsPhotos,
    changed: revision.changed,
    line: `${revision.understood}. ${tryingSamplesLine(sampleCount)}`,
  };
}
