import type { Size } from '@/lib/marketplace/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { reviseHandBuiltLook, type HandBuiltLookField } from '@/ui/projects/project-methods-lazy/handBuiltLookWords';
import { HAND_BUILT_LOOK_WORDS_COPY as COPY } from '@/ui/projects/project-methods-lazy/handBuiltLookWordsCopy';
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

export interface LookRevision {
  readonly kind: 'revise';
  readonly settings: HandBuiltMethodSettings;
  readonly followsPhotos: boolean;
  readonly changed: readonly HandBuiltLookField[];
  /** One-line reply for the project conversation turn, e.g. "Light grey background. Trying it on the 3 samples." */
  readonly line: string;
}

export type LookRequestRouteResult =
  | LookRevision
  | {
    readonly kind: 'hand-to-ask';
    /** The person's original words intact, with no refusal text. */
    readonly words: string;
    /**
     * Only where the look follows some of the words and not all. They are Ask's, all of them; where Ask cannot be
     * reached, `line` says what was not followed, and `rest` is what the look could do once the person agrees.
     */
    readonly half?: { readonly line: string; readonly rest: LookRevision };
  };

const DEFAULT_SAMPLE_COUNT = 3;

function tryingSamplesLine(sampleCount: number): string {
  return sampleCount > 0 ? `Trying it on the ${countNoun(sampleCount, 'sample')}.` : 'Trying it on the samples.';
}

/**
 * Routes a project request on this device before anything reaches Ask. When a look is on the page and
 * `reviseHandBuiltLook` understands all of the words as a change to that look, returns `revise` with the updated
 * settings and the turn reply line. Otherwise hands the words intact to project Ask with no refusal text; words that
 * were only half understood go there whole, too.
 */
export function lookRequestRoute({ words, look }: LookRequestRouteInput): LookRequestRouteResult {
  if (!look) return { kind: 'hand-to-ask', words };
  const revision = reviseHandBuiltLook({ words, settings: look.settings, photoSize: look.photoSize });
  if (revision.kind !== 'change') return { kind: 'hand-to-ask', words };
  const sampleCount = look.sampleCount ?? DEFAULT_SAMPLE_COUNT;
  const revise: LookRevision = {
    kind: 'revise',
    settings: revision.settings,
    followsPhotos: revision.followsPhotos,
    changed: revision.changed,
    line: [`${revision.understood}.`, ...revision.notes, tryingSamplesLine(sampleCount)].join(' '),
  };
  return revision.notFollowed === null ? revise
    : { kind: 'hand-to-ask', words, half: { line: COPY.halfFollowed(revision.notFollowed, revision.understood.toLowerCase(), 'Send'), rest: revise } };
}
