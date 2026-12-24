# Draft ADR — The first result can be judged and corrected before a second yes sends the rest

## Status

Proposed by the pq-first-sample lane, 2026-12-24. The integrator numbers it. Guarded change: it decides when a photo
that was already sent may be sent again, and what a yes for the rest of a group covers. It amends ADR 0305 points 1, 2
and 4. Decided under the owner's delegation.

## Context

ADR 0305 sends one photo of a group first, so that a bad request does not run through all of them. The card showed that
result as a small square with nothing beside it, and offered two buttons: send the rest, or stop. A result that was
nearly right could not be put right, although the engine's task on that photo stays open and takes a correction, and the
rest could only go with the words that had just produced it. The person could not choose which photo went first, and
could not see what the engine itself had doubted.

## Decision

1. **The first result stands beside its original,** large enough to judge an edge: side by side where the card is wide,
   one frame the width of the card with a Before button where it is narrow. When the engine did not pass the result as
   ready, the card says so and quotes the engine's own note. The sentence is "The image engine says to check this one"
   and not "unfinished", because that state covers a finished result it has a doubt about as well as an unfinished one.
2. **A correction is a yes for one photo.** "Say What's Wrong" takes the person's words and shows, before its button,
   what each round of this photo has cost so far (the estimate for one photo until that is known) and the most this one
   can cost. The press makes an approval of its own that names that photo and no other, and hands the words once to the
   photo's own open task, under the group's receiver, limit and connection. Those must still be the ones the person
   agreed to, or the run stops as in ADR 0305 point 2.
3. **A task takes corrections until three minutes before it ends.** A task ends twenty minutes after it starts, and a
   round cut off by that would be paid for and lost. From then on the button reads "Send It Again from the Start": the
   card says that this result is replaced, and quotes all the words that go. A press that comes too late for the task
   sends nothing and says so; only a second press, on the button with the new meaning, sends the photo again.
4. **The rest go only on a new yes, with the words on screen.** This replaces "approves one named group once" in ADR
   0305 point 1. "Send the Other N" stands under the words, the receiver, what is shared and the most it can cost, and
   makes a new approval of them that names the group again. The words are the request, each correction that gave a new
   result, and the person's own edits. The reducer refuses a release under the approval the run already holds, or one
   that does not name every photo still to go. While a correction is typed and not sent, the rest cannot go.
5. **The words shown are the words sent.** A group's photos now go with exactly the approved words. Before, a request
   with a part this device usually does went to the engine without that part, and nobody did it, while the card showed
   all of it. A photo sent again with words of its own keeps them for a later Try Again.
6. **The person can choose the photo that goes first.** The card names the fixed pick of ADR 0305 point 4 before the
   yes; choosing another changes only the order.
7. **Any result that came back takes the same correction,** in the grid: one photo for each press, one at a time, priced
   the same way, and only under the connection confirmed for the set. None is offered while a group waits on its first
   photo, whose card asks. While the rest are being sent, a result takes a further round of its own task; one that would
   have to start again waits, because it would take the engine from the photos already approved.

## Consequences

- A correction stays on the photo's own task, so the project record gets no second `sent` row for it (ADR 0306). A photo
  sent again from the start by the group gets one, under its own approval.
- The `spent` row names the approval of the newest `sent` row, which is how its reader pairs them. A group whose words
  changed has two approvals, so a reader that counts photos by the newest one counts the rest and not the first.
- A photo sent again from the start loses the result it had; the card and the photo both say so before the press.
- No default changes: the same photo data, receiver, limit, per-call holds and consent prompt. Nothing is resent
  without a press.
- What still may not happen: a send without a current approval, a send of a photo that was not named in it, a send after
  the run stopped, a correction that reaches a second photo, or an approval stored anywhere.
