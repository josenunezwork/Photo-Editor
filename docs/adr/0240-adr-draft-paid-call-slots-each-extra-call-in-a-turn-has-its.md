# ADR 0240 — ADR — Draft: Paid call slots: each extra call in a turn has its own hold, and the paid control shows the sum

Written by the paidturns lane (Claude Fable 5.2), 2026-12-08, on the independent review of ADR 0239 and the
coordinator's round-two brief. Owner decision behind both: 2026-12-08, "one image gen per turn isn't needed".
Amends ADR 0239. Needs an independent review before landing: it changes what the paid control says.

## Context

ADR 0239 let a turn make the paid image calls its routes declare and showed "up to N images" with N times the
per-call hold. The review found four gaps. Planning used the whole-photo hold for every call, so with the default
$2.00 allowance and a $1.50 hold no second call was ever planned, although the calls that routes repeat are
crop-only calls that reserve $0.15 to $0.20. A charged reply without an image gave its place in the turn back, so
a turn shown as "up to N images" could send up to 2N calls. The automatic paid repair option raised the shown
count although the layer flow never sends that call. On an allowance shared by several tasks the plan read only
this task's own spend.

## Decision

- **Slots.** A turn is its own first call plus the extra call slots its routes declare
  (`declaredExtraPaidSlots` in `src/lib/automation/generalImage/paidTurnCalls.ts`). Each extra slot has a kind
  that fixes its worst-case hold: a regional (crop-only) slot holds the 2K regional reservation, $0.20, or the
  service's per-call hold when that is lower; a whole-photo slot holds the service's per-call hold. Today one
  route declares a slot: the paid graphic print's retry, regional. The ceiling stays three calls a turn.
- **What the person is shown.** The first call is shown exactly as a one-call turn always was. With extra slots
  the control shows the count as a maximum and the sum of the slot holds: "up to 2 images · up to $1.70 held".
  Slots are shown, in order, only while the first call's hold and every slot so far fit the remaining allowance.
- **What the engine may send.** The engine plans the same slots against the service's largest hold for the first
  call and its own remainder, so it never plans a slot that was not shown. The first plan fixes the turn; later it
  can only lose slots. The first call of a turn takes the turn's own place; any later call must fit a free extra
  slot's hold, checked by the spend ledger at the reservation, before anything is sent
  (`mayDispatchPaidCallThisTurn`). A whole-photo call therefore cannot use a regional slot.
- **Empty replies.** The one approved retry after a charged reply that carried no image is unchanged in a
  one-call turn (the place is given back once). In a turn with extra slots the place is not given back: the retry
  must fit a slot still free, so the turn sends no more calls than were shown.
- **Declared means sendable.** The automatic paid repair option is removed: it declared a call no route sends.
  A route's slot is declared only by the controller option that switches the route on.
- **Shared allowance.** When several tasks spend one allowance, extra slots are planned from a fresh reading of
  the worker's ledger for that allowance; without a reading no extra slot is planned. The worker's own ledger
  still refuses any reservation the shared allowance cannot cover.

## What did not change

The per-call hold amounts, the spending limits, the consent step and its default, settlement from reported usage,
and every sentence and hold of a one-call turn. No route is switched on by this change: the graphic print's
switch stays off in the app.

## Consequences

- With the default $2.00 allowance and a $1.50 whole-photo hold, a turn with one regional slot is shown and
  planned as "up to 2 images · up to $1.70 held", so a retry now fits the default configuration.
- The second paid removal draft (built behind an injected check, not declared here) gets its slot when its lane
  adds a regional slot for it; until then it stays inert in turns that declare none.
- An unbilled failure (never charged) still gives its place back, as before; it costs nothing and each route
  bounds its own asks.
