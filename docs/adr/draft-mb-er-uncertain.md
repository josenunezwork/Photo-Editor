# ADR draft — An unconfirmed charge stops a spending limit, and the person may go on with what is left

Drafted by the uncertain lane (Claude Opus 5.6), 2026-12-22, from finding cliengine-5 as corrected by its skeptic (cut A). The planning
session decides product and money rules under the owner's delegation. It changes when money may be spent, so two
reviewers read it before it lands. Amends [ADR 0177](0177-image-sets-share-one-approved-allowance.md) and
[ADR 0241](0241-catalogue-release-a-last-on-device-outline-and-an-opt-in.md).

## Context

A set of photos shares one spending limit. The engine stops using that limit for good at the first call whose charge is
not known (ADR 0177). Three faults made that stop wider and less honest than it should be.

- The Antigravity and Claude Code planners reported a refusal that happened before anything was sent, such as a missing
  program or a sign-in failure, in the same way as a lost reply. One such refusal stopped the whole set.
- The next photo was refused as if the money had run out, although most of the limit could be left. In the set the next
  send did nothing at all, and said nothing.
- `catalogue:release --paid-outline` kept no record of a photo whose reply was lost, so each rerun sent and paid again.

## Decision

1. **A refusal gives its hold back only with proof that nothing was sent.** The planner adapters say so for: a provider
   already stopped, the wrong policy or route, an allowance too small for the call, no free slot, a request that could not
   be written, a program that is missing or not approved, a program that never became a process, and, for Antigravity, a
   turn refused before its prompt was written. A turn with several attempts qualifies only when none of them may have
   been sent.
2. **Everything else stays uncertain**: a timeout, an abort, an unproved cleanup, and any failure after the prompt was
   written. That includes a quota or sign-in refusal that answers the prompt itself. Antigravity had the photo by then,
   and its own answer is not proof about the charge.
3. **The stop has its own code, `model-allowance-unconfirmed`.** It keeps that code when the charge is settled late or
   cleared, because the limit stays stopped for the same reason. `model-budget-exhausted` is left for a limit that cannot
   cover the call and for a call that cost more than its hold.
4. **The Ask set says it, and offers Continue.** The set shows how many photos got no clear answer, the most they may have
   cost and what is left. Continue opens the usual send confirmation with what is left as its limit. Only the press on
   Send These Photos opens a new allowance. Its total is the smallest of what the engine's record says is left after the press,
   what the person was shown, and the limit it continues; its model and image parts are the smallest of what is left of each
   and that total. A settled, held, unconfirmed or cleared charge counts in full. The record does not say whether a cleared
   charge was for the model or for images, so it counts against both parts. So all of a set's continued allowances together
   stay inside the limit the person confirmed, and inside each part of it.
5. **Continue is not offered** when what is left of the total, the model part or the image part cannot cover one more photo;
   after a call that cost more than its hold; while a call is still out; when earlier spending is unknown; or inside a
   group's own run, which has its own approval (ADR 0305). In the first case the set says that a higher limit is needed.
   A photo that what is left cannot cover stays waiting, before and after a Continue, so a higher limit still sends it.
6. **A photo that may be paid for is sent again only by the person's own Try Again.** The photo itself remembers the tasks it
   was last sent as and on which allowance. Before any send, the engine's record of that allowance is read, whichever
   allowance the set is on by then. A call there that is unconfirmed, cleared or still held takes the photo out of the
   waiting ones, and it says that it may have been charged. If that record cannot be read, nothing is sent and the set says
   its spending status is unavailable. Stop does not put a photo that already failed back among the waiting ones. A task on
   the old allowance sends nothing more once the set has continued from it.
7. **A paid outline without a clear answer is recorded as `outcome-unknown`** with its full reservation. A rerun does not
   send that photo, nor one whose earlier run was killed during its call. Only an explicit `retryUnknown` sends it again,
   and both charges then count against the cap. A key wrapper that never started sent nothing and is charged nothing.

## What still may not happen

No price, cap, consent text or default changed. Nothing is sent or opened without a press. The engine's spend record is
unchanged, and a stopped allowance never starts again: "I checked my provider account: clear this" does not restart it.

## Open

- **Cut B.** Confirming different limits in the engine setup still opens a full new allowance for the same set, as before.
  Continue on group runs, and one record that links a set's allowances, belong with it.
- **The command-line flag for `retryUnknown`** is not wired: `release.ts` belongs to another lane now. Until it is, a photo
  with an unknown outcome is sent again only by a release into a new folder.
- The metered API adapter (`provider.ts`) was not reviewed for the same fault.
