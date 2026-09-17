import { fireEvent, render } from '@testing-library/react';

/*
 * ── OAS M4 (ADR 0088, root's decision 16) — the one pace step ────────────────
 *
 * The one Agent Run intake has one seat, and its label follows the rung. The
 * default pace is `dont-stop` (decision 8), so a freshly mounted workspace
 * offers "Make It". A suite that exercises ADR 0004/0024's REVIEWED tempo —
 * Prepare Exact Preview, consent, Run, approve each mutation — is exercising
 * rung B, and rung B is what the pace control selects.
 *
 * So the reviewed suites gain exactly one step, here, in their shared render
 * helper, for the same reason the browser specs gain it inside their shared
 * openers: every assertion after it stays byte-identical, and the step is
 * written down once rather than forty-three times.
 *
 * This is a person's click on a radio, not a test seam: there is no way to
 * set the pace that a person does not have.
 */
export function selectReviewedIntakePace(scope: ParentNode = document): void {
  fireEvent.click(intakePaceRadio('review', scope));
}

/**
 * OAS M6 (root's decision 18) — the pace has three positions and ADR 0013's
 * Plan Mode is the middle one, "Review the plan, then run". A suite that used
 * to tick the Plan Mode checkbox before preparing a preview takes this step
 * instead, and every assertion after it stays byte-identical: the seat is the
 * same Prepare Exact Preview → consent → plan card tempo.
 */
export function selectPlanIntakePace(scope: ParentNode = document): void {
  fireEvent.click(intakePaceRadio('plan', scope));
}

/** The radio for one pace position; throws when the one intake is not on screen. */
export function intakePaceRadio(
  pace: 'dont-stop' | 'plan' | 'review',
  scope: ParentNode = document,
): HTMLInputElement {
  const radio = scope.querySelector<HTMLInputElement>(
    `[data-agent-run-pace="${pace}"]`,
  );
  if (!radio)
    throw new Error(
      'the one Agent Run intake rendered no pace control to select',
    );
  return radio;
}

/**
 * Render a tree that contains the one Agent Run intake, then take the one
 * pace step above. Every assertion after it is byte-identical to the one the
 * suite made before this milestone, because the seat the step selects IS the
 * Prepare Exact Preview → Run tempo it made them against.
 */
export function renderWithReviewedIntakePace(
  ...args: Parameters<typeof render>
): ReturnType<typeof render> {
  const rendered = render(...args);
  selectReviewedIntakePace();
  return rendered;
}
