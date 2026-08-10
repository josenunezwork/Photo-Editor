# IMP22 Lane F — Browser truth: make the agent-run e2e suite runnable, current, and run

**Read `.codex/imp22-common.md` first**, then `playwright.config.ts`,
`tests/e2e/agent-run.browser.spec.ts`, `tests/e2e/agent-run-evidence-ladder.browser.spec.ts`,
`tests/e2e/helpers.ts`, and the "Not verified, explicitly" paragraphs of `PLAN.md`'s IMP20 and
IMP21 closeouts. Branch: `imp22-f`.

## 1. Why this lane exists — a concrete defect, verified

Two consecutive rounds closed with the same recorded caveat: *"nothing in this round has been
exercised in a browser, and Playwright was not run."* Scoping this round found it is worse than
unrun:

```
$ npx playwright test tests/e2e/agent-run.browser.spec.ts --list
Error: No tests found.
```

`playwright.config.ts` defines three projects (`chromium-desktop`, `chromium-narrow`,
`chromium-hosted`) whose `testMatch` patterns match **none of the agent-run browser specs**.
`agent-run.browser.spec.ts`, `agent-run-evidence-ladder.browser.spec.ts`, and
`agent-run.live-gemini.spec.ts` are orphans — well-written coverage that cannot execute under
any project. Meanwhile IMP20+IMP21 added masks, Color Range, layer/adjustment-layer authoring,
53 effect ops, and 24 portable looks, none of which any browser has ever exercised. The GPU
paths behind them are invisible to Node (see memory: shaders pass tsc/build and fail only at
runtime).

## 2. What you are building

1. **Restore the project.** Add a `chromium-agent-run` project to `playwright.config.ts` whose
   `testMatch` covers `agent-run.*\.browser\.spec\.ts` (deliberately excluding
   `agent-run.live-gemini.spec.ts` — the live-key spec must stay out of the keyless project;
   check git history for how the project was previously defined, if it ever was, and say what
   you found). The dev server must boot with `GIMPSHOP_LOCAL_AI=1` and `GIMPSHOP_AGENT_RUNS=1`
   for the agent endpoints to exist — check how the config's `webServer` currently sets env and
   extend it for this project only if needed.
2. **Repair the orphans.** Two rounds of surface change have certainly drifted the existing
   specs (the mocked `/__gimpshop/local-ai/agent/turn` fixtures predate 5 new tools). Bring
   them current against today's protocol. Repair rules: no `waitForTimeout`; gate polls on
   quiet ground **before** the triggering click; no tree edits mid-suite; assert on the journal
   and receipts, not on incidental DOM.
3. **Extend over the new surface.** New spec(s) driving, through the real browser UI with the
   mocked turn endpoint: **(a)** a color-range selection → mask-from-selection → adjustment
   sequence — the flagship IMP20/21 workflow, end to end, with the post-mutation visual
   evidence visibly satisfied; **(b)** an adjustment-layer authoring proposal executing and
   appearing in the layers panel; **(c)** a portable look beyond the original three
   (`clarity-pop` is the historically meaningful choice) applying successfully; **(d)** one
   refusal rendering legibly in the workspace (unsupported look id, or an over-budget
   mutation). Each of these exercises GPU compositing paths no test has ever run.
4. **Run everything.** `npx playwright test --project=chromium-agent-run` must pass on your
   branch, and you must also run the existing `chromium-desktop` project to prove your config
   change did not disturb it. Paste the run summaries in your final message. If a spec fails
   for a **product** reason — a GPU path that renders wrong, a real regression — that is a
   finding, not a blocker: report it precisely, do not paper over it, and leave the spec
   failing with a comment if the product is genuinely wrong.

## 3. Boundaries

- **Mocked provider only** in `chromium-agent-run`. Zero live dispatches; no key, no network.
  The live-gemini spec stays excluded and untouched.
- **Read-only on the agent modules.** You consume `agentRunProtocol` exports in fixtures; you
  do not edit any `src/lib/automation/agent/*.ts` file. If a spec seems to require a product
  change, that is a report, not an edit — four other lanes own those files.
- Fixtures must be built through the real parsers (`parseAgentProposalV1` etc. imported into
  the spec, as the existing specs already do) so a protocol drift fails loudly at build time
  rather than silently mocking an impossible wire.
- **This lane adds no tool and no reachability.** Parity stays 408 · 170 · 159 · 79.

## 4. Files

**Own:** `playwright.config.ts` (the new project entry — keep it line-additive, other lanes do
not touch this file), `tests/e2e/agent-run*.browser.spec.ts`, new spec files, `tests/e2e/helpers.ts`
additions (additive only), `docs/AUTOMATION.md` (document what the browser suite proves and does
not prove — match the file's scrupulous voice), `CHANGELOG.md` (one bullet).

**Do not touch:** anything under `src/`, the parity table, other projects' testMatch patterns,
the live-gemini spec.

## 5. Verification

Six gates (they must stay green — you changed no `src/`, so a red gate means you broke a
fixture import), plus the two Playwright runs from §2.4. This lane is the round's exception to
"do not run Playwright" — running it is the deliverable.

Final message: what the git history said about the missing project, the repair diff summary for
the orphaned specs, both Playwright run summaries verbatim, and the honest statement of what is
now browser-proven versus still not (live provider behaviour, real pointer gestures the
synthetic-input catalog says are undriveable, deployment).
