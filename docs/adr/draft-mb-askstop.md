# Draft ADR: a new request starts after Stop without Continue

Status: draft (mb-askstop). Product decision taken under the owner's delegation.

## Context

After Stop, Ask refused every new request until Continue, and Continue ran the stopped request again. A person who
stopped because they wanted something else had to run the thing they did not want first.

## Decision

What may now happen:

- Words typed after Stop start a new request. If the stopped run, or a Keep, is still settling, they wait for it.
- The new request starts from what stood before the stopped run. The stopped run's unfinished draft and its parts of the
  request are dropped, and an earlier draft it had replaced is shown again. A draft that was already finished stays.
- Continue belongs to the stopped work. It runs the newest words that were stopped, and is gone once a new request starts.

What still may not:

- Stop revokes the sharing allowance. A new request never restores it, even when its words are the ones the allowance
  covered: a request for a provider raises a sharing review, and nothing is sent until that review is approved.
- Continue no longer passes a sharing review that has not been approved. Before, a direct Continue during the review
  could restore the older allowance.
- Approving the new review resets no count. Requests, drafts, revisions, time and expiry carry over. When the allowance
  is used up, Ask says so and raises no review.
- Nothing a stopped run returns late is shown, kept or used. A request already sent stays counted.

## Consequences

Continue after Stop is unchanged: it still restores the existing allowance, as the person's explicit choice to go on.
Tests: `AskExperience.stopped.test.tsx`, `assignmentCoordinator.test.ts`,
`creativePartnerCanvasHost.providerCapture.test.ts`.
