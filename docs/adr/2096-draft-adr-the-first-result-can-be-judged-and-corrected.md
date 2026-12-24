# ADR 2096 — Draft ADR — The first result can be judged and corrected before a second yes sends the rest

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
2. **A correction is a yes for one photo and for the words on screen.** "Say What's Wrong" takes the person's words and
   shows, before its button, every word that goes, what each round of this photo has cost so far (the estimate for one
   photo until that is known) and the most this one can cost. The press makes an approval of its own that names that
   photo and no other, under the group's receiver, limit and connection. Those must still be the ones the person agreed
   to, or the run stops as in ADR 0305 point 2. The photo's own open task is then given, once, the words it does not
   hold yet.
3. **When the open task cannot take it, the photo goes again from the start.** The button then reads "Send It Again from
   the Start", and the sentence tied to it and to the field says why, quotes all the words that go and says that this
   result is replaced. That sentence is a live region, because the reason can arise while the person types:
   - The task is within three minutes of its end. It ends twenty minutes after it starts, and a round cut off by that
     would be paid for and lost.
   - The task holds words that are no longer on screen: a correction that gave nothing new, or words the person changed
     or deleted since. A task forgets nothing it was told, so one more round would go on following them unseen.
   - The photo changed (point 8).

   A press that comes too late for the task sends nothing and says so; only a second press, on the button with the new
   meaning, sends the photo again.
4. **The rest go only on a new yes, with the words on screen.** This replaces "approves one named group once" in ADR
   0305 point 1. "Send the Other N" stands under the words, the receiver, what is shared and the most it can cost, and
   makes a new approval of them that names the group again. The words are the request, each correction that gave a new
   result, and the person's own edits. The reducer refuses a release under the approval the run already holds, or one
   that does not name every photo still to go. While a correction is typed and not sent, the rest cannot go. The first
   offer says the same from the start: its button sends one photo and names that photo's price, and the most for all of
   them is given as what a later yes can cost.
5. **The words shown are the words sent.** A group's photos now go with exactly the approved words. Before, a request
   with a part this device usually does went to the engine without that part, and nobody did it, while the card showed
   all of it. A photo sent again with words of its own keeps them for a later Try Again.
6. **The person can choose the photo that goes first.** The card names the fixed pick of ADR 0305 point 4 before the
   yes; choosing another changes only the order.
7. **Any result that came back takes the same correction,** in the grid: one photo for each press, one at a time, priced
   the same way, and only under the connection confirmed for the set. None is offered while a group waits on its first
   photo, whose card asks. While the rest are being sent, a result takes a further round of its own task; one that would
   have to start again waits, because it would take the engine from the photos already approved. What was typed, sent or
   said about a photo there belongs to one set: the same photo in the next one starts with none of it, except that it
   says once when a correction was not sent because the new request started.
8. **A photo goes again only as Before shows it.** Before is a picture of the version that was sent. When the photo is
   another version by the time of the press, that press sends nothing: Before is drawn again from the photo as it is
   now, the card says that the result beside it may come from an earlier version, and only another press sends it. A
   change between the press and the capture stops the send in the same way.
9. **With too little left for one photo, nothing offers to send one.** The card gives the reason and the step that
   helps, Review and Send…, where the limit is raised. A photo that a press named and the limit did not cover stays
   waiting, so a higher limit still sends it; it does not end as an error that cannot be tried again. Only other limits
   open a new allowance. Another connection confirmed on the same limits goes on with the one the set has, so the offer
   shows what is left of that one.
10. **A press is good for the set, the limit, the connection and the allowance it was given in, and until Stop.** Between
    a press and its send the photo is read, an approval is made, the engine is asked for its state and its spending
    record, and a place in the queue is waited for. A photo in a cloud folder can take seconds, and Stop, Ask's box and
    the engine's settings all stay in reach. So the press is asked again after those waits, right before the send. When
    one of the four is another by then, or Stop was pressed (the one in the set's own header too), nothing is sent and
    the photo or the card says which it was. A press also ends once its photo has gone some other way: the set's own Run
    sends every waiting photo, and Stop puts it back among them, where an older press must not send it a second time.
    Terms that change while two of the rest are out let those two finish, and the next two do not go.

## Consequences

- A correction stays on the photo's own task, so the project record gets no second `sent` row for it (ADR 0306). A photo
  sent again from the start by the group gets one, under its own approval.
- The `spent` row names the approval of the newest `sent` row, which is how its reader pairs them. A group whose words
  changed has two approvals, so a reader that counts photos by the newest one counts the rest and not the first.
- A photo sent again from the start loses the result it had; the card and the photo both say so before the press. It
  starts over more often than the clock alone would ask: after a correction that gave nothing new, the next one costs a
  photo from the start and not a further round.
- No default changes: the same photo data, receiver, limit, per-call holds and consent prompt. Nothing is resent
  without a press.
- What still may not happen: a send without a current approval, a send of a photo that was not named in it, a send after
  the run stopped, a send for a press that has ended (point 10), a correction that reaches a second photo, or an approval
  stored anywhere.
