# UX265 — Workflow Reach and Control

## Read first and baseline

Read AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and relevant current subsystem specs.
Start from clean integration `f65a809b6925077fd5fec7a35cd142fd819a1a35` on
`codex/agent-engine-ux`. UX255–UX264 are locally integrated with source review only.
Qualified published main remains `94eb32eaf2e58707d911c5d3901d878ed872cf7e`; UX254 records
its shared gate. Primary and integration trees are clean; no owned agent/test/build/browser
process remains. The unrelated remote exec-server is outside this batch.

## Owner constraints and coordination

Only GPT-6.1 Sol and GPT-6 Astra leaf agents, explicit `service_tier="default"`, no recursive
dispatch, priority routes, Luna/Terra or global setting changes. Work broadly on complete useful
workflows. One writer per isolated checkout with explicit file ownership and return; root owns
Git, specs, PLAN, manuals, ADR0068, routing and serial integration.

All testing and new test material remain deferred by the owner: no tests, quick/type/lint/docs/
whitespace checks, builds, browser/app execution, smoke, dependency installs, automated scanners
or landing gates. Source searches/reads/diffs and ordinary Git metadata are allowed.
Disable hooks for local commits. Main remains unchanged; no fetch, push or deployment.
Source review is not runtime qualification.

Preserve user data, Undo, exact pixel algorithms, accessibility, focus/IME, consent, Stop,
provider/Cloud boundaries, native resource accounting and approved size caps. No generic
execution or implicit authority. Protected-parent capture costs must be recorded in ADR0068
before import; optional heavy surfaces require the existing routing policy consumers.

## Discovery and admission

Eight independent source-only specialist lanes cover navigation, Layers, Properties/effects,
Hub/Library, export/save, History/recovery, Agent Run/durable jobs and Ask. Each must identify
one substantial coherent workflow with concrete source evidence, native-operation reuse,
before/after behavior, precise ownership, costs, reader debt and deferred acceptance, or
decline if only speculation/churn remains. Inspect UX255–UX264 and avoid repeating completed work.
Root admits packages below before implementation and records falsified assumptions and
material deviations. Suggested designs may adapt with evidence; no repeated planning loop for
routine details.

## Pending acceptance

At the next owner-authorized closeout, freeze the combined UX255 onward tree and run one
shared repository gate, including typecheck/build/unit/contracts, both browser suites,
automation/artifact/docs checks, native Undo/resource/persistence/export and accessibility
acceptance, and emitted/offline budgets. Keep live-provider and publication receipts separate.
No acceptance is run or claimed in this batch.

