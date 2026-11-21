# ADR 0166 — Ask Keeps an Initial Refusal in the Conversation

Status — Accepted. This was decided by the planning session under the owner's delegation on 2026-11-20.

Before an on-device brief exists, a standalone request that Ask refuses stays in the
transcript. The next unrelated edit can start a clean brief and become a complete draft.
Unmet clauses in a compound request stay in the brief and remain visible and withdrawable
under **Still to Address**. This supersedes initial single-clause persistence in the
creative partner's CP1 contract. After Keep, Ask's inline Undo restores the draft for further
steering. Keyboard and menu Undo restore the exact photo and open Ask ready for a new edit.

The first screen offers engine starting points only while connected. Setup remains available
from More Options or an engine-bound request and can be dismissed. For a small corner mark,
Ask offers Healing Brush and Clone directly. For larger retouch requests such as promotional
text removal, it can also open a fresh Send review even when setup was remembered.

The [workspace host](../../src/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.tsx)
and [Ask browser journey](../../tests/e2e/cp-ask-experience.agent-run.browser.spec.ts)
cover the first refusal, the later Keep and Undo. The
[engine connection journey](../../tests/e2e/engine-connect.agent-run.agentic.browser.spec.ts)
covers setup and retouch handoff.
