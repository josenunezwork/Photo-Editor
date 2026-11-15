# ADR 0126 — Choose Distinct Starting Points for the Photo

Status: Accepted

Decided by the planning session under the owner's delegation.

## Decision

Extend ADR 0121: render the existing local candidate set through the same GPU
sampler and planner used by a click. Compare signed display changes on a common
12 × 12 grid, before choosing the split crop. Ignore transparent RGB and changes
averaging fewer than two display levels at that scale. Rank by mean maximum
channel change, with lexical request text breaking ties. Reject a candidate
whose distance from an earlier choice is less than three display levels or half
the weaker candidate's change, whichever is greater.

Prefer the strongest distinct fix, mood and finishing touch, then other distinct
choices. Show three tiles together; the remaining choices live under More
Starting Points. Opening that disclosure renders the extra moods and ranks the
whole batch again. The primary families precede extra moods so opening the
disclosure does not replace the primary row. Publish the selected tile list
only when the batch finishes, avoiding reordering beneath a pointer or focus.

Keep eligible subject/background requests visible as labelled text choices beside
the row. Eligibility is the existing source-shape check, not a claim that a
subject was found. Subject finding still waits for a person's explicit request;
no invented background preview, provider request or new authority is introduced.

## Consequences

This replaces the fixed three groups of four visible thumbnails with a smaller,
photo-specific row, leaving more room for the photo and composer at 1280 × 720.
It is a thumbnail visibility and diversity heuristic, not a photographic quality
judge. Existing crop comparison, audition, Keep, Undo and on-device boundaries
remain unchanged. No command id or persisted format changes.
