# IMP23 Lane F — browser truth: one rich goal

**Read `.codex/imp23-common.md` first**, then all three ADRs. You are the round's falsifier.
IMP22's browser lane found four real defects that three rounds of green Node tests had hidden —
your job is to do that again to THIS round's claims, keylessly, in a real browser.

You author specs against the **merged behavior contract** (C1–C5), knowing your worktree may not
contain the other lanes' code. Write the specs, mark what cannot pass pre-merge with `test.fail()`
plus a `// pre-merge: expected to flip at integration` comment, and make every assertion an
assertion (never a bare timeout — a `test.fail()` spec must fail by assertion, not by timing out).

## Ground rules (carried from IMP22)

- Config: `playwright.agent.config.ts`, project `chromium-agent-run`, port 4193,
  `npm run test:e2e:agent-run`. Check for a stale vite on 4193 before starting
  (`lsof -ti :4193`).
- Gate every poll on quiet ground BEFORE the click; no `waitForTimeout`.
- Keyless: the run must ride the local planner (lane E's recipes). If the planner path is not
  reachable pre-merge, the spec still encodes the contract and `test.fail()`s.
- Capability/consent copy derives from exported constants, not string literals.

## Specs to write (in `tests/e2e/agent-run.browser.spec.ts` or a sibling `agent-plan` spec file)

1. **One rich goal, one approval**: goal = lane E's R2 phrasing. Assert: plan card appears
   BEFORE any mutation; card rows name tool + operation for every step; approve once WITHOUT the
   consent checkbox → run executes all steps; count the operator interactions — exactly 1 plan
   approval + the per-generation preview consents; document revision advanced; undo stack can
   reverse the run.
2. **Standing consent tempo**: same goal, checkbox ticked at approval. Assert: zero further
   consent clicks; chip visible during the run; chip gone at completion; total operator
   interactions === 1.
3. **Revocation**: tick the checkbox, revoke via the chip mid-plan, assert the next preview asks
   per-generation and the run still completes.
4. **Drift teardown on operation**: drive the inbox/companion path (remember the
   `agent/inbox` zero-companion exemption) or the planner to produce an off-plan operation;
   assert teardown, not execution, and that the teardown is legible in the UI.
5. **Budget truth**: an 8-step plan's burndown shows 8; a planless run still shows 4.
6. **Negative space**: composite goal with a negation ("warm vintage look but do not touch the
   sky") must NOT produce a plan that executes; assert refusal/needs-user-input, not a silent
   partial run.

## Deliverables

- The spec file(s), with pre-merge `test.fail()` markers where honest.
- A `## Found defects` section in your final message: anything the browser contradicts about the
  other lanes' Node-level claims, with repro. Finding nothing is a claim too — say what you
  probed and how.

## Predicted parity delta

Zero (408 · 198 · 131 · 79).
