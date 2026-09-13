# UI and UX round 2 — workflow clarity (2026-09-12)

## Read first

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`, and
`docs/agents/e2e-discipline.md`. The preceding round is recorded in
`ux-20260912-editor-experience.md`; preserve its implemented behavior.

## Baseline and request

The owner requested another UI/UX improvement round with the existing parallel
agent workflow. The checkout starts clean on `main` at `452ae409`, with 30 local
commits ahead of the cached `origin/main` ref. This is local tracking information,
not a fresh remote inspection or publication request.

The first round improved Home hierarchy, Continue tabs, Tool Options overflow,
Layers density and filters, and common name/number dialogs. This round rechecks
remaining Library search/recovery, command discovery, Inspector/dock navigation,
document-tab feedback and export-dialog friction. Audit findings are proposals
until their concrete behavior is confirmed and selected below.

## Coordination and constraints

Five independent read-only audit leads inspect those five areas. Root owns this
spec, its index, PLAN, changelog/manual updates, integration and final evidence.
Each selected implementation receives a separate worktree, explicit file ownership
and cloned dependencies. Agents must not revert other work. No writer shares a
checkout with another writer; no dev servers share symlinked `node_modules`.

1. Preserve the first round's UI and accessible names unless a verified problem
   requires a bounded correction.
2. Retain theme tokens, Essentials/Pro availability and existing workflow access.
3. Keep document/history/resource semantics, command IDs, consent and execution
   gates unchanged. Presentation does not grant new file, provider or agent authority.
4. Do not alter image algorithms, dependency versions, lazy routing or bundle limits.
5. Validate source-only accessibility findings against the intentional disabled
   explanation pattern and relevant history before changing them.
6. Root integrates verified lane commits serially, then freezes executable source
   for the shared final checks. No implementation edits during browser suites.

## Selected implementation

Pending bounded audit results. Each accepted slice will record its user scenario,
source evidence, file ownership and focused acceptance before implementation.

## Verification

Lane owners run focused behavioral tests, scoped lint and typecheck. Independent
review checks regressions before integration; actual browser inspection checks
keyboard/focus and constrained layouts where JSDOM cannot prove them.

On the integrated source run Node 24 `npm run verify`,
`npx vitest run --no-file-parallelism`, then full default and Agent Run Playwright
sequentially with `--workers=2`. Confirm new browser specs collect through the
configured suffix routing. Compare the final bundle with this round's baseline
using the same runtime and unchanged budgets. The preceding Node 24 non-Agent
aggregate failure remains a separate open gate; do not use Node 26 compression
or a larger fence as a substitute for qualification.

Record exact test totals, skips, exits, source revisions, browser observations,
scope exclusions and remaining qualification limits. Evidence logs belong under
`/private/tmp/photo-ux2-evidence-20260912/`. Final completion includes updated
user-facing documentation and a clean local commit; no push or deployment is
requested.

## Outcome

Audit and baseline measurement are in progress.
