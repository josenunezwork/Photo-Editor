# ADR 0154 — Ask drafts on-device alternatives, undoes its own Keep; dropping photos makes a project

Status: Accepted — decided by the planning session under the owner's delegation, 2026-11-17.

[ADR 0165](0165-ask-uses-the-alpha-of-cutout-photos.md) extends the local path in decision 2
with square backdrop drafts for supported product photos. [ADR 0171](0171-ask-sets-follow-the-requested-photos-and-review.md)
updates decision 4 so a multi-photo Hub drop opens the full project grid.

## Decisions

1. **On-device draft for engine-only requests.** When no image engine is connected and a request needs it (replace
   the background, add directional light), Ask puts the on-device version on the photo — a white or blurred
   background, a warmth/brightness gradient from the named side — labelled "On-device version", never kept
   automatically, with Connect Image Engine as the secondary action.
2. **Extending the canvas never goes to the engine.** "Extend to square / 16:9 / a side" is a one-click canvas
   extension with an edge-sampled fill layer and exact Undo; the paid send card is never offered for it, because the
   engine's result must match the source size and the request would be paid for and then refused.
3. **Ask may undo its own newest Keep.** After Keep, "undo that" (or the Undo button) runs one expected-command History
   Undo that refuses unless the Keep is the top command and owns the current document, and the edit comes back as an
   unkept draft. Whether it returns as a draft is read from History (an earlier Ask Keep beneath it means no draft).
   This amends the MAGIC1 rule that stepping back a kept change is History's job alone.
4. **Dropping several photos makes a project.** Dropping two or more flat photos on Start or the Hub creates one new
   project (named from the folder or the date), saved only after its photos are read, and opens set Ask beside the Hub
   on the selection; "Open in tabs instead" keeps the earlier behaviour. A single photo, or any layered file, keeps the
   editor path. This amends ADR 0120.

## Reason

The 30-planner improvement round (2026-11-17) ranked these among the biggest gains in how magical Ask feels and how
projects start. Each landed with a read-only review (Codex gpt-6.2-sol or Claude Opus) and its findings fixed.

## Consequences

Follow-ups noted by review: a disk-read failure during a disk-backed Keep Undo is reported as "already kept"; commands
made while a full-size Keep renders can be counted as Ask Keeps (safe direction); History keeps each command's
preimage alive (memory). Safari/Firefox drop staging relies on explicit discard of saved pixels on every abort path.
