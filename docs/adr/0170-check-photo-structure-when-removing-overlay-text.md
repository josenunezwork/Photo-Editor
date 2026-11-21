# ADR 0170 — Check Photo Structure When Removing Overlay Text

Status — Accepted, pending integration. This was decided by the planning session under the owner's delegation on 2026-11-21.

Overlay removal must preserve the photograph's structure even inside the area the person
approved. A candidate can erase all the coloured lettering and still move a seam, lock or
slot, or replace an original plate. The engine's delivery check compares native-grid source
edges outside the letters and their shadow and also checks edges visible through translucent
lettering. A candidate that fails the check cannot be delivered or kept. This extends
[ADR 0163](0163-an-image-model-edit-is-locked-to-the-approved-area.md) for overlay removal.

With the standalone OpenAI service, the planner tries local unmixing, residue cleanup and
plate recovery first. A paid attempt is still governed by the approved area and allowance.
Its mask intersects the original text footprint with remaining lettering and shadow when
repairing a prior result. Paid and local candidates face the same structure check.

At `00fbaf41d`, main still relies on scope protection and local overlay repair guidance.
The structural gate, paid mask and replay are implemented at `c8d4c67be`. The lane replay
rejected all nine recorded OpenAI mailbox failures even after clipping to the tighter
footprint. Local replays passed the structure check, and Mailbox 02 still showed grey
letter shadows at 200% inspection. Passing the gate establishes preservation within its
checks. Cleanup quality is a separate judgment.
