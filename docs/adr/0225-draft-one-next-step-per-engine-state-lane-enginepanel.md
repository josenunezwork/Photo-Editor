# ADR 0225 — Draft: one next step per engine state (lane enginepanel)

Decided by the lane under the owner's delegation of product decisions, 2026-12-07.

## What changed

- After Stop, when the request can continue, the box's one button continues it ("Continue Request" when empty,
  "Continue With Direction" when a direction is typed). The stopped card no longer offers Start Again beside it.
  This replaces the stopped-panel test ruling 6 ("plain Start Again when Keep is shown; Start Again is the accent
  without a keepable draft"): Keep This Result is the one accent when there is a result to keep, otherwise the
  box's button is. Start Again stays where it is the only retry (a stop that cannot continue, a failure without
  Try Again).
- "Continue With Remaining Requirements" shows only when part of the request is met and part remains.
- Try Again's consent after a failure is two sentences under its hold line: the recipient and what is sent
  (request, photo name and size, whether previews are shared), then the model limit and, with image services on,
  that an image costs what the service reports and an empty reply may retry once. No fact was dropped; the per-image
  hold is said once, in the hold line.

## What still holds

Every paid control keeps its cost line beside it (the paid-disclosure policy test is unchanged). Nothing new is sent
and no spending rule changed.
