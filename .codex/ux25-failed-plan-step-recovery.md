# UX25 — Failed Plan Step Recovery

Date: 2026-09-28
Status: investigation — behavioral proof precedes implementation
Baseline: `1200b431ef7d5eedc19a6d91f62b029a2aa783fa`
Checkout: attached `agent-engine-ux`, branch `codex/agent-engine-ux`.

## Evidence and intended behavior

Source review identifies a reachable hypothesis: an approved provider plan can
select all, then propose a document exposure adjustment. Plan matching advances
the second step before execution. The adjustment executor refuses a live
selection without changing the document; the run may continue, while the plan
still appears complete. A following completed response could therefore receive
completed-plan review relief using the preceding selection's visual evidence.

Prove the mounted sequence before changing production code. A refused edit must
not consume a completed plan step. Preserve the failed attempt and its cost;
only a proven successful action can support completion. The exact recovery
semantics will be recorded after independent architecture and safety review.

## Scope and invariants

- Bounded ordinary run plan-cursor recovery after a proven uncommitted refusal.
- Preserve actual mutation accounting, failed journal entries, provider turns,
  fixed budgets, persisted policy, Stop revocation, exact document identity,
  History/Undo and provider boundaries.
- Use the existing exact checkpoint and cursor-restore contract if its safety
  requirements hold. A stale or changed document/cursor must fail closed.
- No stop-list expansion, protocol change, new execution authority, generic
  retries, dependency change or bundle-budget increase.
- Do not fold in the independent terminal continuation layout finding: eligible
  runs currently show Continue plus a disabled Ask control. That remains a
  separate presentation follow-up with no claimed functional blockage.

## Ownership and verification

One writer per checkout, serial integration. Root owns scope/index/PLAN and
landing records. Architect and reviewer validate the trigger and bounded
repair read-only. One builder owns implementation and focused regressions after
root releases the checkout. Verifier owns the final frozen gate.

- Capture a behavioral baseline red at the settled plan outcome. Fixture/type
  failures are separate diagnostics, never proof of the product defect.
- Prove a first committed step remains one mutation/history entry, the refused
  final step does not complete the plan, and a subsequent finish requires review.
- Check exact-state recovery, unchanged consent/Stop and successful-plan behavior.
  Select browser acceptance from the actual affected path after reproduction.
- Pinned Node 24.20.0/npm 11.16.0 for checks; quick before each commit and docs
  check for documentation changes. Never edit during browser or gate execution.
- Final combined frozen tree: npm install, one shared npm run gate, standalone
  privacy inspection and own local dev/HTTP smoke. Preserve failed evidence.
- Docs-only closeout, executable parity, local main fast-forward and main quick.
  Keep publication local.

Scratch evidence: `/private/tmp/ux25-qualification/`.
