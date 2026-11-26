# ADR 0173 — Branch Local Plans and Retain the Best Checked Draft

Status — Superseded by Engine v3 (`LayerProgram` single-program flow). Originally decided by the planning session under the owner's delegation on 2026-11-20.

Glass realism and composite grounding can start a parallel round. An initial hard-check,
delivery-gate or substantial review failure can also trigger branching. The planner's own
initial difficulty rating is opt-in and off by default. A parallel round runs two or three
bounded Python proposals from the source, with two when a third would exceed transport limits.
It reviews a common sheet with native detail crops for at most two candidates. Paid edits and
CURRENT and REPAIR continuations use the serial approval and spending paths. An uncertain
paid draft can use one bounded on-device repair on its recovery turn.

Review starts with the overview. For downsampled text removal, glass and edge work, the
critic needs paired source and candidate crops at native scale before it can accept.
A clear defect can trigger revision from the overview. A small photo shown at full
resolution already provides native evidence. The worker assembles overview sheets from
the existing preview payload under the task's sharing choice.

The controller retains a running best across attempts and applies the same eligibility and
ranking when a repair or paid call stops. The interface can still select a gate-passing
result for inspection when every candidate has a severe introduced flaw and none qualifies
for delivery. Relaxed acceptance is opt-in and requires at least two repairs or exhausted
repair capacity, with no open visible artifact. The 150-second post-candidate repair cap
allows one more turn after the first timeout when there is no gate-passing draft or no
repair has completed. Integrity checks still govern Keep on arrival under
[ADR 0107](0107-engine-result-is-keepable-on-arrival.md).

A reviewed source-rooted Python result can be the parent of a bounded repair. Local repair
uses an eligible finding footprint by default when it covers at most 35% of the parent
mask. Read-only helper masks leave the write boundary intact. A typed full-mask request
can use the inherited mask when the repair needs the whole region.

See the removed branching policy (`src/lib/automation/generalImage/multiPlanPolicy.ts`, deleted when Engine v3 replaced the legacy multi-plan loop),
[task controller](../../src/automationRuntime/generalImage/generalImageTaskController.ts)
and [finding footprint](../../src/lib/automation/generalImage/findingScopedFootprint.ts).
