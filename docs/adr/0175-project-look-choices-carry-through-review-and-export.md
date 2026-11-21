# ADR 0175 — Project Look Choices Carry Through Review and Export

Status — Accepted, pending integration. This was decided by the planning session under the owner's delegation on 2026-11-20.

- **Samples and scope.** Continue carries the samples and check count the person saw into
  settings and Proof. A replacement can retry one checked sample while retaining the other
  comparisons. A whole-look logo setting reruns all samples. The chosen size group carries
  into the first Apply confirmation, which also lets the person choose all photos.
- **Waiting and review.** Only imports or replacements after a prior run are called new.
  Earlier eligible photos are waiting to try. Unresolved checks stay reachable by batch
  until a newer settled result matches the current saved photo and a compatible look.
  Review links focus the Ready, Need a Check, Kept and Undone sections. Bulk Keep moves
  each card after durable settlement and refreshes the project when it ends or stops.
- **Teach a Step.** A changed sample set clears metadata consent and preview opt-in.
  A different recipient requires fresh choices. Replacement stays in the selected sample
  or unseen-test group, and the unseen test stays on-device.
- **Export.** Configured export uses the saved project appearance for the reviewed scope.
  When linked originals are requested, the confirmation counts saved-copy fallbacks.
  Retry opens a fresh confirmation for the failed photos and records that scope and count.

The integrated code and browser fixtures for these decisions are at `42a79b19d`.
The catch-up baseline `00fbaf41d` already has the Teach entry and bulk Keep progress.
The review, consent reset, scope continuity and export changes above await integration.
