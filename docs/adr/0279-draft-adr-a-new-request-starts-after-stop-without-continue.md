# ADR 0279 — Draft ADR: a new request starts after Stop without Continue

Status: draft (mb-askstop). Product decision taken under the owner's delegation.

## Context

After Stop, Ask refused every new request until Continue, and Continue ran the stopped request again. A person who
stopped because they wanted something else had to run the thing they did not want first. Continue also restored the
sharing permission Stop had revoked, whatever had happened since.

## Decision

What was finished when Stop was pressed:

- A draft already visible on the photo is finished, even if it was still being checked. New words build on it, and
  Continue returns to it without rendering again.
- Only a draft that never became visible is dropped, with its part of the request. New words then start from what stood
  before that request, however many times it was stopped and continued.
- Words that had not started go back in the box, and their unanswered message leaves the conversation.

What may now happen:

- Words typed after Stop start a new request. If the stopped run, or a Keep, is still settling, they wait for it. If
  Stop is what ended the Keep, they build on the draft that was not kept.
- Ask says Stopped and offers Continue only when something was cut short. Stop with nothing running revokes the sharing
  permission and leaves Ask as it was. A Keep leaves nothing to continue: the photo is kept, or Keep is offered again.
- A new request, Discard, or a change of photo or project context ends what Continue would have gone back to.

What may not:

- After Stop, only the person starts anything. Ask's own alternatives, a part still to be marked and a request waiting
  behind an Undo end with it.
- Stop revokes the sharing permission. A new request never restores it, even with the same words: a sharing review is
  raised, and nothing is sent until it is approved.
- Continue restores a permission only for the request it was given to, and only while the provider, model, photo and
  words are still the ones it covered. Otherwise, and after a review was declined, the review is raised again.
- No count is reset. Requests, drafts, revisions, time and expiry carry over. When requests, drafts or working time are
  used up, Ask says so and raises no review.
- Nothing a stopped run returns late is shown, kept or used. A request already sent stays counted.

## Consequences

Continue no longer runs words typed while the stopped request was settling; they are in the box instead. Stop in More
Options on a finished draft shows no Stopped line.

Tests: `AskExperience.stopped.test.tsx`, `CreativePartnerWorkspaceHost.test.tsx`, `assignmentCoordinator.test.ts`,
`providerCoverage.test.ts`, `creativePartnerCanvasHost.providerCapture.test.ts`.
