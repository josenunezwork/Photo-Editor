# ADR 0176 — Stop Local Branches When the Result Is Ready

Status — Accepted, pending integration. This was decided by the planning session under the owner's delegation on 2026-11-20.

A streamed local branch can finish a parallel round early when the configured delivery
gate passes and the review records an observation for every supplied 100% crop pair.
The worker cancels and drains unfinished siblings before another edit can reserve
spending. A near miss or a worker that returns a joined batch still goes to sheet
review. Paid edits and CURRENT and REPAIR stay serial under
[ADR 0173](0173-branch-local-plans-and-retain-the-best-checked-draft.md).

A continuation forecast names the findings the next one to three rounds can resolve.
If a forecast misses with a flat best score, the next attempt needs a different
approach. A stop presents the best eligible checked result and names the remaining
issues. **Keep Going** can override a forecast stop within the remaining deadline,
turns and allowance. Engine Eval records one-round forecast calibration.

The implementation is at `625bbbedd`. Main at `00fbaf41d` still reviews joined
batches. Archived results lack streamed branch completions and crop acknowledgments,
so they cannot establish retrospective early exits or forecast calibration.
