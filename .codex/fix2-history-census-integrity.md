# FIX2 — Stored History and UI Census Integrity

Date: 2026-09-27
Status: in progress; testing authorized by the owner
Baseline: `4069873156e5d71ee43775b6b06c3f576e720914` on `main`

## Request and confirmed defects

The owner requested fixes for the two actionable findings from the code-quality
and architecture audit. The audit report is retained locally at
`/private/tmp/photo-editor-quality-40698731/REPORT.md`.

1. Stored run journal summaries assume a string tool name although persisted
   journals are opaque plain objects. Missing, null and numeric tool values
   survive storage decoding and then throw during summary rendering.
2. UI census tour failures and missing contexts/surfaces are warnings. A green
   census omits Hub Ask at phone and short-window sizes because editor Ask blocks
   the navigation click.

The earlier document-open navigation suggestion was rejected as a confirmed
regression. Shared open transactions deliberately enter the editor and make
chrome inert while admitted. It is outside this repair.

## Ownership

- History lane: existing `ux-agent-outcomes` worktree, branch
  `codex/fix-history-journal`. Own the stored journal summary and its targeted
  persistence/render regressions. Do not change persisted receipt contents,
  execution, consent, replay, rollback or provider authority.
- Census lane: existing `ux-navigation` worktree, branch
  `codex/fix-census-coverage`. Own census tour/comparison and regression tests,
  `docs/agents/ui-census.md`, and related `scripts/README.md` entries. Root owns
  measured baseline additions after the repaired tour succeeds.
- Root: specification/index, PLAN, changelog, serial integration, combined
  qualification and final local commits. Read-only GPT-6 review follows edits.

Only GPT-6 agents are used. One writer owns each checkout. No deployment or
new UX slices are part of this repair. The UX heartbeat remains paused.

## Required behavior

### Stored History

- Valid rows keep their current summaries and technical evidence.
- Unsupported persisted scalar fields cannot throw during summary rendering.
- Unknown status/error codes use safe generic copy, including names inherited
  from Object.prototype.
- Preserve opaque stored bytes and all execution/data boundaries.

### Census

- Close editor Ask and wait for its close before Project Hub navigation.
- Define expected measurement coverage for each supported viewport. Preserve
  deliberate phone exclusions; do not silently excuse failed measurements.
- A required missing context/surface or non-success measurement fails even when
  no counter baseline exists. A previously baselined surface cannot disappear
  and still produce a green verdict.
- Explicit subset tours remain useful diagnostics and cannot masquerade as full
  five-context qualification. Offline baseline imports must not accept broken
  coverage.
- Add newly reached Hub Ask measurements from real successful tours. Preserve
  existing baseline limits; do not raise counters or weaken assertions.

## Verification plan

Each lane adds meaningful regressions and records red-before/green-after
behavior. Run focused unit tests and per-commit quick checks on Node 24.20.0.
Root runs the repaired census, reviews new surfaces, and adds only measured
missing baseline coverage. After serial integration and review, run the full
repository gate once on the combined frozen source. Long browser commands use
a process-scoped wake assertion. Preserve failure evidence before further runs.

No paid providers, live Cloud operations or deployment checks are implied.

## Evidence

Implementation, review, commands, results and qualification limits will be
recorded here as work completes.
