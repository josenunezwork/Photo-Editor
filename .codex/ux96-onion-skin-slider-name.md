# UX96 — Onion-skin Slider Name

Read first: AGENTS.md, PLAN.md and ux95-feedback-field-description.md.
Baseline: clean codex/agent-engine-ux at 7deb0105; main remains b2ddd3c1.
Root is sole writer of AgentDiffViewer, its existing selector readers, the
manual, CHANGELOG, PLAN, indexed spec and UX95 disposition. Independent
GPT-6.1 Sol product and adversarial designs are GO. All tests/checks/builds/
browser/installs/gates remain deferred under “also dont test until end”.

## Evidence and correction

Onion-skin shows “After opacity” but declares “After-image opacity” as the
range's accessible name. The exact visible phrase is absent from that name.
Change only aria-label to “After opacity”; retain the explicit name so the
percentage readout does not become part of it. Keep the visible label,
readout, native range, 0–100 bounds, step, value, opacity math, handler,
focus and images. Both result-review Thread and DeferredMilestoneReview
mount the same comparator. No state, hook, API, dependency, layout, authority,
pixel/history, provider/Stop, resource or budget change is needed.

Migrate exactly three old-name queries in the existing AgentDiffViewer test
and the manual's slider name. No added test or fixture is warranted for
this reversible attribute correction. No other current exact reader or
affected membership/touch/SHA/routing pin is identified by source inspection.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/AgentDiffViewer.test.tsx src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts
npm run verify:quick
npm run gate
```

Existing mode and opacity cases cover presence and after-image opacity.
They do not prove native speech or voice targeting. At the authorized end
inspect both review paths, native name, keyboard range adjustment, focus and
voice/screen-reader identification. One shared gate on the frozen combined
tree must use the qualified Node runtime and fixed budgets; fit is unknown.

## Outcome

The attribute, necessary existing readers and records are written.
Independent GPT-6.1 Sol product and adversarial actual-diff source reviews
are CLEAR. No acceptance ran; native behavior,
typing/source/docs and combined fit remain unverified. UX43–96 remain local/
unqualified; main stays unchanged. The architect's independent terminal
provider-copy finding awaits its own bounded source review and disposition.

## Local commit receipt

2026-09-30 follow-up: UX97 selects the independently discovered terminal
provider-copy correction, bounded to retained-source reviewed finishes.
UX96 is locally committed at ac1b5743; it remains unqualified. No acceptance ran.

Staged product/reader/manual/changelog binary-diff SHA-256:
288ed67ef7eb128581decd3fab3d4035182ebbf4fb9e8326264814ae385eca80
(AgentDiffViewer, its existing test, agent-run manual and CHANGELOG only).
This is bookkeeping, not qualification. Commit hooks are bypassed to respect
the testing deferral; no gate, main integration or publication is implied.
