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

1. **Library search and recovery.** `ProjectHub` exposes search for recent-only
   profiles but `hubSearch` returns only project/document results. Add local recent
   results through the existing `onOpenRecent` callback. `ProjectsSection` can
   retain color filters after the last matching tag disappears, hiding the reset
   controls; reconcile stale selections and give filtered-empty states an explicit
   recovery action. Expose truthful processed-file progress in `ProjectCard`.
   Owner: Hub builder; `hubSearch` and tests, `ProjectHub`, `ProjectsSection`,
   `ProjectCard`, supporting copy/metadata and focused Hub tests. Preserve Library
   persistence, opening authority and the preceding Home layout.
2. **Command explanations.** `hubPaletteCommandAvailability` overwrites intrinsic
   prerequisites with “Continue editing…” even without a document. Preserve
   specific reasons and use context-aware fallback copy with unchanged availability.
   Unavailable Favorite/Recent chips lose keyboard access to their explanation;
   expose focusable `aria-disabled` controls while retaining the guarded execution
   path. Owner: palette builder; `menuCommands`, `CommandPalette`, command metadata
   and their tests/copy. Root alone wires document presence in `MenuBar`.
3. **Document-tab focus and visibility.** `DocumentTabStrip` moves focus before an
   asynchronous switch settles; after refusal, focus and active document disagree.
   Closing a focused tab has no surviving focus target. Follow the committed active
   tab after strip-initiated operations, and keep newly active tabs visible without
   stealing focus for external changes. Give overflow and busy state an observable
   indication. Owner: tabs builder; `DocumentTabStrip`, copy and focused unit/browser
   tests. Preserve lifecycle APIs and the actual 24-tab cap; the prior 12-tab browser
   setup was a fixture, not a limit.
4. **Panel focus.** Window Focus Panel commands reveal state but do not transfer
   DOM focus. Add a bounded explicit focus request consumed after panel render;
   preserve ordinary Show/Toggle behavior and existing drawer focus boundaries.
   Owner: dock builder; `PanelDock`, focused workspace focus plumbing and tests.
   Root alone owns necessary `MenuBar` wiring. Verify both workspaces and the Radix
   close/focus ordering in the real browser.
5. **Save and export drafts.** Save Project As closes before asynchronous save
   success and loses the typed name after a failure. Preserve the existing boolean
   outcome through the canvas action and retain the dialog/name on false; expose
   pending state and prevent duplicate submission. Export Scale/Width/Height commit
   partial keystrokes and reset blank input to full size; use the existing draft
   number input with the current scale helpers. Owner: export builder; save/export
   dialogs, the narrow `CanvasActionsContext`/`CanvasView` result plumbing and their
   tests/copy. Root alone owns `MenuBar` submit wiring. No codec or IO policy change.

All builders use separate `/private/tmp/photo-ux2-<lane>-20260912` worktrees.
`MenuBar.tsx` has one writer, root, despite three lanes needing small integrations.
Each lane must test its refusal/disabled path as well as successful interaction.
Further Inspector picker announcements remain an unselected proposal this round.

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

The five selected lanes are implemented and independently reviewed. Changes were
integrated serially from five isolated worktrees, which were removed after clean
handoffs. Pre-existing performance worktrees remain untouched. The final executable
source is `bb65e6b9`; `89ea728f` changes only an existing browser test to exercise the
new export-input commit behavior. Final closeout changes are documentation-only.

### Delivered behavior

- Library search includes recent filenames and types through the existing reopen
  callback, with stable result IDs and distinct same-name contexts. Stale project
  color filters reconcile, empty matches offer Show All Projects, and project cards
  expose processed-file progress with accessible busy and progress metadata.
- Command search preserves specific prerequisites and explains document-dependent
  Hub availability accurately. Unavailable Favorite and Recent controls remain
  keyboard-accessible for their explanations, with guarded activation that neither
  executes nor records a command.
- Document tabs follow the committed active document after asynchronous switches
  and closes, including refused operations and real dirty-document discard. They
  preserve focus deliberately moved elsewhere and keep externally activated tabs
  visible without stealing focus. Overflow controls, busy feedback, reduced motion
  and title-width observation improve narrow layouts. The tab cap remains 24.
- Explicit Focus Panel commands move keyboard focus to Pro panel headers or
  Essentials tabs and open a closed narrow drawer even when that panel is already
  selected. Generation-matched requests cancel stale waits. Ordinary Show/Toggle
  behavior remains. Automation keeps its existing Agent Run workspace route and
  availability; opt-out builds retain their legacy reveal behavior.
- Save Project As waits for success, blocks duplicate submission and dismissal
  while pending, and retains the attempted filename on false or rejected results.
  Pending status and retry controls receive focus at the appropriate time. Export
  Scale, Width and Height preserve partial drafts, commit on Enter or blur, and
  revert on Escape without disturbing the linked dimensions while typing.

### Integration corrections

> **DEVIATION (implementation, 2026-09-12):** Automation is a distinct
> Focus Panel route: `MenuBar` already opens the Agent Run workspace in the
> default build. It retains that route and its existing availability; only
> ordinary dock panels use the new request/acknowledgment focus mechanism.
> The legacy opt-out route keeps reveal behavior and normal menu focus return.

Real browser inspection found that palette dismissal could overwrite a requested
panel's focus with the launcher. Explicit, one-close focus ownership now prevents
that race while ordinary Escape and unmarked dialog commands retain their existing
return behavior. Opening a dialog does not itself grant focus ownership.

Save As pointer verification found that disabling every control could leave focus
on the page body. The final local blocked-interaction callback restores the pending
status only while saving and only when the body owns focus. An intermediate shared
recapture approach caused a nested recovery-dialog focus loop and was removed;
the nested Stay Blocked focus path is now covered by an integration test.

The first full unit run exposed the expected menu-tree pin drift from repeatable
Focus commands: 17,730 passed, 32 skipped and one failed. Root regenerated and
reviewed exactly 21 removals of disabled metadata, preserving labels, command IDs,
ordering and Automation behavior; both menu/catalog pin suites then passed all
eight tests. The final complete corpus below includes that correction.

The initial full default browser run passed 149 cases and failed one PSD export
assertion that expected Width typing to commit immediately. The corrected test
first checks that linked Height and queue dimensions retain their committed values,
then presses Enter before checking the new dimensions. No codec or application
source changed for that correction; the initial failure artifacts are preserved.

### Verification evidence

Evidence is retained under `/private/tmp/photo-ux2-evidence-20260912/`.

| Check | Source and outcome | Evidence |
| --- | --- | --- |
| Node 24.20.0 `npm run verify` | `bb65e6b9`, exit 0; typechecks, lint, contracts, docs and production build passed | `verify-qualified.log` |
| Complete serial unit corpus | `bb65e6b9`, 17,731 passed, 32 skipped across 1,413 files; 520.49 seconds, exit 0 | `vitest-final.log` |
| Full default Playwright, two workers | `89ea728f`, 150 passed; 4.1 minutes, exit 0 | `default-qualified.log` |
| Full Agent Run Playwright, two workers, after default | `89ea728f`, 235 passed; 9.6 minutes, exit 0 | `agent-qualified.log` |
| Standalone built-client privacy | Passed | `privacy-qualified.log` |
| Matched Node 24 bundle comparison | Baseline `452ae409` and final `bb65e6b9` both report 351.52 kB across 17 non-Agent on-demand chunks versus 351.00 kB; gate remains red | `baseline-bundle.log`, `bundle-qualified.log` |
| Browser-test correction | `89ea728f`, scoped ESLint and scripts typecheck passed | Root command results |
| Final documentation and whitespace checks | `npm run docs:check` and `git diff --check` passed | Root command results |

Root browser checks confirmed Pro menu/palette focus, Essentials palette focus,
the already-selected panel in a closed narrow drawer, ordinary palette Escape,
Save As initial filename focus, and a recent-only Hub search result. See
`integrated-browser-observations.md`.

An independent fixture using the actual Save As component, Radix Dialog and
production Tailwind CSS passed real outside-pointer, Tab, Shift+Tab and Escape
checks at 320×568, 375×812 and 1280×720. False/rejected outcomes retained the name
and retry focus; a successful retry closed the dialog. A matched earlier-module
negative control reproduced body focus with the same overlay and CSS. Fixture
setup errors were corrected before that comparison. See
`save-dialog-focus-final.md` and its machine-readable results and screenshots.

Both full browser suites passed sequentially against quiet source. Lane-focused
behavioral tests and independent reviews also passed. The manuals and Unreleased changelog
describe the new behavior, including Automation's distinct focus route.

### Limits and delivery

This completes the selected UI/UX scope. The existing Node 24 bundle-budget failure
remains an open qualification gate; budgets and routing were not changed. Native
VoiceOver, Safari, physical touch, OS-level 200% zoom, coverage floors,
shipped-artifact browser suites, the opt-out Agent Run artifact, and live provider
or hosted services were not newly qualified. The Save As fixture used controlled
Promise outcomes; it did not exercise a native OS picker, real filesystem download
or downloaded archive bytes. Further Inspector picker announcements
remain outside this round's selected scope.

Delivery is committed locally on `main`; no push or deployment was requested or
performed. Algorithms, command IDs, provider authority, persistence schemas and
dependency versions are unchanged.
