# IMP21 Lane F — Keyless agent coverage via the local planner

**Read `.codex/imp21-common.md` first**, then `AGENTS.md`,
`docs/adr/0013-agent-plan-mode.md`, and the IMP19 + IMP20 sections of `PLAN.md`.
Branch: `imp21-f`.

## 1. Why this lane exists

The agent harness's end-to-end behaviour is, today, only fully exercisable with a **live Gemini
key**. The consequences are recorded across two rounds:

- IMP19's cassette corpus **ships empty**; `npm run automation:cassette-replay` "warns and skips
  rather than failing." Lane G's evidence tier is inert.
- IMP19 **workstream I** (plan-mode / policy → parity-promotion candidates) is *"blocked on the
  live-key cassette recording, carried forward"* — still blocked.
- IMP18 left Plan Mode **inert on a local-planner run**; IMP20-F3 disabled the toggle there and
  fenced the wire, which was the honest fix but not the capable one.

Meanwhile `agentLocalPlanner.ts` already exists and already refuses at the same boundaries a
well-behaved provider would — its own comment says it emits `budget-exhausted` "at the same
boundaries a well-behaved provider would." It is the natural keyless driver, and it is
underpowered relative to the tool surface it could exercise.

The prize: **CI-grade coverage of the whole agent loop with no credential**, which is worth more
than any single capability this round adds, because every future lane inherits it.

## 2. What you are building

Raise the local planner to cover the current tool surface, and make it drive a keyless end-to-end
canary.

1. **Survey the gap first.** Enumerate which `AGENT_TOOL_NAMES` entries the local planner can
   currently propose versus the full list (18 today, and lanes A/B/C are adding to the surface
   concurrently — write against what exists at your branch point and say so). Write the gap down
   before coding.
2. **Extend the planner to propose the missing tools**, deterministically. The local planner is
   not an AI: it is a fixed, inspectable decision procedure. Keep it that way — no heuristics
   that are hard to predict, no randomness, no hidden state.
3. **Make Plan Mode work on a local-planner run**, closing the IMP18 defect properly. IMP20-F3
   disabled the toggle; the real fix is for the planner to emit a `plan-proposal` with 2–4 steps
   per `AGENT_PLAN_MIN_STEPS_V1` / `AGENT_PLAN_MAX_STEPS_V1` and honour the arming gesture. Read
   ADR 0013 for the bounds: a plan step carries a canonical tool plus a target kind, and
   deliberately **no handle, no parameter, no coordinate, no free text**. Re-enable the toggle
   only where it now genuinely does something, and update F3's disabled-reason copy accordingly.
4. **Add a keyless end-to-end canary** — an npm script in the `automation:*` family that drives a
   full local run (observe → propose → execute → review → terminal outcome) with **zero provider
   dispatches**, and asserts on the journal, the receipt, and the terminal outcome code. It must
   fail loudly on a real regression and must not silently skip.

## 3. Boundaries — the planner must not become a way around anything

- **The local planner has no more authority than a provider does.** Every proposal it makes goes
  through the same parser, the same execution policy, the same review gates, the same budget, and
  the same consent. If you find yourself adding a path that skips one, stop.
- **Do not weaken any fail-closed guard to make a canary pass.** A canary that needs a guard
  relaxed is testing the wrong thing.
- **No provider transport, no credential, no network.** That is the entire point. The canary must
  work with no key present and must not reach for one.
- **Do not fabricate cassettes.** IMP19 was explicit: the corpus "ships empty and is never
  fabricated." This lane makes the corpus *less load-bearing*; it does not forge one. If your
  work reduces what the corpus needs to cover, say so — that is a legitimate outcome to record.
- The planner is **not** a product feature being promoted here. Do not change its
  availability/authority in the capability catalog. If the catalog's prose about the local
  planner becomes inaccurate, fix the prose only.

## 4. Parity

**This lane adds no tool and no new reachability.** The parity gate must report unchanged counts
at your branch point (408 · 143 · 186 · 79). If it moves, you have widened something outside your
lane — stop and report it.

## 5. Files

**Own:** `src/lib/automation/agent/agentLocalPlanner.ts` and its tests; the new canary script
under `scripts/` and its test; the `package.json` script entry.

**Edit (minimal):** `AgentRunWorkspace.tsx` — only the Plan Mode toggle's `disabled` /
`disabledReason` that IMP20-F3 added, and only if the planner now genuinely supports it. Keep the
footprint to those lines; lane E is restructuring shared registries and several lanes are
inserting elsewhere. `docs/AUTOMATION.md` (document the canary and what it does **and does not**
prove — the file's existing voice is scrupulous about this and yours must match: a passing
keyless canary establishes harness behaviour, not image quality, provider availability, cost, or
deployment). `CHANGELOG.md` (one bullet).

**Do not touch:** `agentEffect.ts` (lane B), `agentLayerStack.ts` (lane A), `aiTreatmentPlan.ts`
(lane C), budget constants (lane D), the parity table, the capability catalog's availability or
authority fields.

No new ADR unless you change ADR 0013's plan bounds — and you should not need to.

## 6. Verification

Six gates plus your scoped tests plus your new canary. If you touched anything on the tool
surface, RULE 1's two files are mandatory.

Tests must include:
- the planner refusing at each budget boundary exactly as before your change (pin the existing
  behaviour before extending it);
- a Plan Mode test proving the armed gesture reaches the planner **through the path a real run
  takes** — IMP20-F3 added a workspace-level fence for the Gemini path; add the local equivalent,
  and verify it fails when the wire is removed, then restore it and say so;
- the canary asserting **zero provider dispatches** — not merely that no key was configured.

In your final message: the tool-coverage gap table (before and after), what the canary proves,
what it explicitly does not prove, and whether workstream I is now unblockable without a live key
in your assessment. That last judgement is the reason this lane exists — give it plainly, with
your evidence, and do not overstate it.
