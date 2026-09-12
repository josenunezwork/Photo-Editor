# UI and UX improvements — 2026-09-12

## Read first

Read `AGENTS.md`, `PLAN.md`, `docs/agents/e2e-discipline.md`, and
`docs/agents/spec-authoring.md`. Preserve ADR 0068's cohesive editor boundaries.

## Baseline and goal

Starting checkout: `/Users/josenunez/Projects/Photo Editor`, clean `main` at
`f1107299d5c4600f5b9cb4499213d554ea34987f`. The owner requested UI/UX improvements
with many subagents. Five independent read-only reviews cover Home, editor
navigation, panel contents, shared controls, and verification routing.

The initial live browser inspection at 1280 × 720 showed five equal Start tiles,
expanded tours and presets, and the project action below them. At 375 × 812 the
five stacked tiles occupy most of the available height. In the Pro editor at
1280 × 720, Layers controls leave roughly one visible layer row in the split dock.
These observations motivate clearer first actions and more room for actual work.
Implementation must validate each source-audit finding before changing behavior.

## Ownership and constraints

1. Home builder: `src/ui/hub/StartSection.tsx`, related Home tests and copy only;
   worktree `/private/tmp/photo-ux-home-20260912`.
2. Navigation builder: bounded document-tab / command-palette files and their
   tests after review; `/private/tmp/photo-ux-navigation-20260912`.
3. Panels builder: Layers / History presentation and associated copy/tests after
   review; `/private/tmp/photo-ux-panels-20260912`.
4. Controls builder: confirmed shared primitive defects and focused tests;
   `/private/tmp/photo-ux-controls-20260912`.
5. Root owns this spec, its index, the changelog and plan, serial integration,
   final review, and browser checks. All builders report their exact file set
   before expanding it. One writer per checkout; independent cloned dependencies.
6. Home responsive builder: `ContinueStrip.tsx`, header touch-target styling in
   `ProjectHub.tsx`, and related tests; worktree
   `/private/tmp/photo-ux-hub-responsive-20260912`.

Preserve the dark-theme tokens, existing tool and workflow availability,
Essentials/Pro distinction, document/history semantics, accessible action names
where practical, lazy-loading boundaries, budgets, and all consent gates. Use
copy constants for added prose. Do not alter the processing engine, authority,
provider transports, dependencies, command IDs, or publishing behavior.

## Acceptance and evidence

Each lane runs relevant mounted interaction tests and reports changed files,
commands, outcomes, and limitations. Integrate coherent verified lane commits
serially. On the quiet integrated tree run `npm run verify`, full serial Vitest,
the default and Agent Run Playwright suites sequentially, and the bundle check.
Use real browser checks for Home hierarchy, keyboard interactions, and constrained
viewport behavior. Native assistive-technology testing is a separate proof stream.
The pre-existing Node 24 non-Agent bundle failure is recorded in `PLAN.md`; do not
raise the budget or use Node 26 compression to claim Node 24 qualification.

## Outcome

Implementation is integrated; shared verification is in progress. The accepted scope is:

- Clear Open File priority, concise Start introduction, compact secondary actions.
- Bounded Continue editing row and usable Home header touch targets.
- Explicit Tool Options overflow navigation and an accessible region name.
- Compact Layers summary/filter disclosure and honest filtered-group expansion.
- Numeric drafts that do not overwrite external updates after untouched focus;
  labelled, ready-to-type name dialogs; distinguishable text metrics; close-dialog
  action labels that fit narrow viewports.

Recent-file search, arbitrary keyboard layer reparenting, Inspector section jumps,
command-palette unavailable shortcuts, and document-tab busy feedback remain
unselected proposals, not completed work.

### Fresh baseline evidence

Before any product changes were integrated, Node 24.20.0 `npm run build` passed.
The unchanged bundle checker measured 351.50 kB against its 351.00 kB non-Agent
on-demand aggregate limit, reproducing the existing open qualification issue.
Logs and the baseline artifact are under `/private/tmp/photo-ux-evidence-20260912/`.
The final artifact will be compared using the same runtime and unchanged budgets.

### Integrated lane evidence

Five builders used separate worktrees, supported by five audit/review leads and
their bounded read-only helpers. Root integrated each lane serially. Focused lane
tests passed: Home 16, Tool Options 25, Layers 99, shared dialogs/number inputs 16,
and Home responsive 24; its browser cases passed 2/2. These are focused evidence,
not the shared final gate.

Review corrected duplicate Home headings, truncated phone action names, stale
numeric drafts after disabling, post-clear filter focus loss, false active-filter
counts, Tool Options observer loops, stale scroll positions and overflow feedback.
The Layers lane measured exactly three complete rows within the clipping ancestors
at 1280 × 720, compared with one in the original inspection. Seven rendered rows
were initially mistaken for seven visible rows; that claim was corrected before
integration and the panel spacing was adjusted to reach three complete rows.
