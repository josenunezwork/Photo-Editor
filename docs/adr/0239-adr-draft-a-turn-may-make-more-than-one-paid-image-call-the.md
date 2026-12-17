# ADR 0239 — ADR — Draft: A turn may make more than one paid image call; the paid control shows the turn's maximum

Decided by the owner on 2026-12-08 ("one image gen per turn isn't needed"). Written by the paidturns lane
(Claude Fable 5.2). The owner's word covers removing the count limit. It does not cover hiding spend, so the
disclosure rule below is this lane's reading of the kept rule that a paid send happens only by the person's
visible choice, within their limit. Needs an independent review before landing: it changes what the paid control
says.

Amends the Retry paragraph of ADR 0237 (the paid graphic print), which gave one extra call only to tasks with
the `paidGraphicPrint` switch and left the limit of one in place for everything else.

## Context

Every turn was held to one paid image call. The limit was more than a counter: the image count and the hold shown
beside each paid control were computed from it. A route with a good reason to ask again (the graphic print after
a rejected reply, a second removal draft after a guard refuses the first) could not.

## Decision

- **Routes declare.** A turn begun by Start or a continuation may make as many paid image calls as its routes
  declare: one, plus one for each declared reason (`declaredPaidCallsPerTurn` in
  `src/lib/automation/generalImage/paidTurnCalls.ts`). Today the reasons are the automatic paid repair option and
  the graphic print's retry. A route that declares nothing gets no second call. A correction, and a repair the
  person asks for, declare one.
- **Ceiling.** No turn makes more than three paid image calls, whatever is declared
  (`GENERAL_IMAGE_MAX_PAID_CALLS_PER_TURN`). It is a runaway stop, not a target.
- **What the person is shown.** Before agreeing, the paid control shows the turn's planned calls and their
  worst-case hold: "up to 2 images · up to $3.00 held". The planned calls are the declared number cut down to how
  many per-call holds the remaining allowance covers, and never below one. A turn of one call is shown with
  exactly the sentence it had before.
- **What the engine may send.** When the turn starts the engine plans it the same way, against the largest hold
  the service may take for one call and its own remainder, so it never plans more calls than were shown. The plan
  can only go down, and is fixed once the first call is reserved: a call that settles below its hold does not
  buy another.
- **Every call is still reserved first.** Each call reserves its own hold before it is sent and settles from the
  usage the provider reports; unused reservation is released. The check a route makes before another call in the
  same turn is `mayDispatchPaidCallThisTurn` (the same file): the call is inside the planned calls and its hold
  is covered now. The spend ledger refuses a call beyond the planned calls at the reservation point even when a
  route did not ask.

## What did not change

The per-call hold amounts. The task and assignment spending limits. The consent step and its default. Settlement
from reported usage, and what is booked when usage is missing. The automatic retry after an empty or unbilled
reply (it reuses the same call's place and was never a second planned call). Three-option batches. The rule that
a draft the review rejects does not buy a second whole-photo draft on its own: the layer flow still asks its
repair ladder with image services off.

## Consequences

- Nothing in the app declares a second call yet (the graphic print's switch is off and no screen sets it), so
  every paid control reads as before until a route is switched on. When one is, Start, Send, Retry, Start again
  and Continue show "up to N images" with N holds.
- The plan is conservative: a second call needs room for two of the service's largest per-call holds when the turn
  starts, even if the calls the route makes reserve less. With a $2.00 allowance and a $1.50 hold a turn is
  planned, and shown, with one call.
- Adding a second call to a route is a visible change: its line in `declaredPaidCallsPerTurn` raises what the
  person is shown, and the policy tests fail if a turn sends more calls, or reserves more, than was shown.
