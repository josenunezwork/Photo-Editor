/*
 * CR7 Cut 3 — the noun preflight's sentences.
 *
 * Every user-facing string the settled-noun readout can show lives here and is
 * interpolated at its render site (AGENTS.md § Copy conventions). The rule that
 * shapes all of it: say what the device can honestly do. It has a subject
 * aggregate, a background class and a top-edge sky heuristic. It has no face
 * class, so the face sentence offers three real alternatives instead of a
 * near-miss (cr7 § 3.6, § 9).
 */

/** The refusal. It names what IS available, and never a substitute for a face. */
export const CIRCLE_IT_FACE_REFUSAL_COPY =
  'Face matching is not available. Use Subject, Circle Region, or an existing selection.';

/** Face over a region the person drew themselves. The geometry is theirs. */
export const CIRCLE_IT_FACE_CURRENT_SELECTION_COPY =
  'Face matching is not available, so this will use your current selection.';

export const CIRCLE_IT_NOUN_DRAW_PROMPT_COPY =
  'Draw a ring around the area, then review the local match before using it.';

export const CIRCLE_IT_NOUN_SELECTION_PROMPT_COPY =
  'Review the local match for your current selection before using it.';

export const CIRCLE_IT_NOUN_UNAVAILABLE_COPY =
  'GIMPshop Web could not read this document, so it cannot offer a local region for it.';

/** Sky's label carries its own honesty; this is the sentence beside it. */
export const CIRCLE_IT_NOUN_SKY_EXPERIMENTAL_COPY =
  'Sky is an experimental local top-edge estimate, not a model class.';

/** The heading of the settled-noun readout. Title Case: it names a region. */
export const CIRCLE_IT_NOUN_HEADING_COPY = 'Local Region';

/**
 * The candidate labels, restated here on purpose.
 *
 * The identical constants live in `src/ui/canvas/segmentation-lazy/circleItCopy.ts`,
 * and importing them would make the Agent Run chunk a static importer of the
 * first-use segmentation root — every composer keystroke would then pay for a
 * root nobody has opened. Three words are cheaper than that coupling, and the
 * seam test in the segmentation root asserts the two tables agree.
 */
export const CIRCLE_IT_NOUN_CANDIDATE_LABELS: Readonly<Record<'subject' | 'background' | 'sky-estimate', string>> =
  Object.freeze({
    subject: 'Subject',
    background: 'Background',
    'sky-estimate': 'Sky Estimate (Experimental)',
  });

/** Announced once, when a settled noun first offers a region. */
export function circleItNounOfferAnnouncement(candidateLabel: string): string {
  return `${candidateLabel} can be matched locally. Review it before using it.`;
}
