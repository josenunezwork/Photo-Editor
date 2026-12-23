# ADR 2061 — Draft ADR mb-er-projects-decide: one writer for a person's answers about held photos

Status: draft (lane mb-er-projects-decide, 2026-12-23), decided by the engine round's manager under the owner's delegation.
Amends ADR 2053 (who writes an answer; its reading rules stand), ADR 0301 (what reaches the project record) and ADR 0304
(what counts as a choice).

## Context

ADR 2053 gave every reader of **Use the Original** and **Leave Out** one rule. The writing stayed in four places that
disagreed:

- Full Review compared the run by object identity before it saved. The page reads its jobs again every 8 seconds, so a
  confirmation the person read for a moment was refused as "The photos in this group changed" about half the time.
  Export Reviewed Selection had the same comparison.
- Full Review's group buttons saved the delivery decision only, not the Fix ledger. Nothing pressed in Full Review
  reached the project record, from which the page offers **Remember This**.
- The one-photo menu ignored a delivery decision that could not be saved. What was left in the ledger reads as an
  answer taken back, so the answer was lost without a word.
- Undo and Redo changed both places but not the record. The page went on learning from answers the person took back.
- At 1,000 records the Fix ledger dropped its oldest ones, among them answers on Ready cards, which are saved nowhere
  else.

## Decision

- **One writer.** `src/ui/projects/decide/answers.ts` saves a press and takes one back. The page's buttons, Full
  Review's group buttons, its one-photo menu, every Undo, and Redo call it. A press is saved in the Fix ledger and as a
  delivery decision, both or neither. A refused or failed press says so and leaves nothing behind.
- **A press is checked by value.** The run by its id, epoch and status (`src/lib/automation/project/decide`), and each
  photo by its saved head. A run read again is the same run; one that was taken up again is not.
- **Taking an answer back is one more row in the project record.** It is a `choice-made` row with the outcome
  `undone`, which the record's format already had, so an older build reads it. For each photo of a run the newest row
  stands. Offers, the question asked again, "you changed N photos" and what a remembered choice still covers all count
  standing choices only. Redo adds the choice again.
- **The record's choice rows are written in order**, one project at a time, a press in one write (at most 250 photos
  each). A write that fails is shown under the photos until a later one succeeds. The answer itself is saved either way.
- **Full Review's presses join the project's Undo order**, so Cmd+Z and Redo on the page act on them too. Full Review
  keeps its own Undo. That one never brings an earlier answer back: its photos wait for the person (ADR 2053).
- **The ledger drops first what a delivery decision repeats**, oldest first, and only then its oldest other records.
  The records of the press being saved count as repeated, because their decision is saved next. So a press of any size
  never pushes out an answer on a Ready card or a hand or Ask fix; what does not fit is the press's own, and every
  reader takes that from its decision. Presses taken back newest first leave the ledger with exactly the answers it held
  before them.
- **An undo brings back a record that a decision repeated only while that decision stands.** The person may have taken
  that answer back while its record was out of the ledger, and then its photos wait. This also holds for Ask's Undo of a
  Keep on a photo that had an answer.
- A tool or a model may suggest an answer. Only a person's press becomes one, and only through this writer.

## What a person will notice

A choice confirmed in Full Review is saved however long they read the question. What they choose in Full Review counts
toward **Remember This**. An answer they took back no longer does.

## Not changed

- No new store and no new format. The ledger, the decisions and the record stay where they are.
- An answer on a Ready card is saved in the ledger alone and does not reach the record: it is about a result, not about
  a held photo. An answer in the one-photo menu while the run is still going is in the ledger alone too, and it does
  reach the record.
- The digest of the picture that was on screen is not saved with an answer. The photo's saved head is.
- Full Review's own export still leaves out a photo whose result is gone from the run: it lists that photo as needing a
  check, whatever was decided about it.

## Known gaps of ADR 2053

Closed here:

- An answer whose ledger record was dropped at the bound is read from its delivery decision, and that is now the first
  to be dropped.
- "Chosen in the one-photo menu before the run ended, answered again with a group button, and only the second undone":
  the group button now writes the ledger too, so Full Review's Undo clears both.

Still open, as listed there: the exports that read no answers, the "Kept" word on a photo left out later, a Leave Out
undone in Full Review before ADR 2053, answers to the same photo in two or three runs, and an answer that comes back when
a Keep is undone.

New or still true:

- More than 1,000 answers that only the ledger holds still push the oldest one out.
- At the ledger's bound, presses taken back in another order than newest first can leave a photo without the answer its
  press had replaced. It waits for the person.
- A record write that failed is not tried again. The line stays until a later write succeeds.
- Answers taken back before this change have no `undone` row, so they still count until the person answers those photos
  again.
- A hand or Ask fix that a press replaced comes back with the page's Undo and with Cmd+Z, not with Full Review's.
