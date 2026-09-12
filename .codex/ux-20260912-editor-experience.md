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
2. Navigation builder: Tool Options overflow controls, copy and tests after review;
   `/private/tmp/photo-ux-navigation-20260912`.
3. Panels builder: Layers summary, filtering and associated copy/tests after
   review; `/private/tmp/photo-ux-panels-20260912`.
4. Controls builder: confirmed number-input and dialog defects and focused tests;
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

Implementation, scoped verification and documentation are complete. The accepted scope is:

- Clear Open File priority, concise Start introduction, compact secondary actions.
- Bounded Continue editing row and usable Home header touch targets.
- Explicit Tool Options overflow navigation and an accessible region name.
- Compact Layers summary/filter disclosure and honest filtered-group expansion.
- Numeric drafts that do not overwrite external updates after untouched focus;
  labelled, ready-to-type name dialogs; distinguishable text metrics; close-dialog
  action labels and text-alignment choices that fit narrow viewports.

Recent-file search, arbitrary keyboard layer reparenting, Inspector section jumps,
command-palette unavailable shortcuts, and document-tab busy feedback remain
unselected proposals, not completed work.

### Fresh baseline evidence

Before any product changes were integrated, Node 24.20.0 `npm run build` passed.
The unchanged bundle checker measured 351.50 kB against its 351.00 kB non-Agent
on-demand aggregate limit, reproducing the existing open qualification issue.
Logs and the baseline artifact are under `/private/tmp/photo-ux-evidence-20260912/`.
The final `faf62fea` artifact measures 351.53 kB with the same runtime and unchanged
budgets: an increase of 0.03 kB from this round's baseline, and 0.53 kB over the
limit. The checker exits 1 for this aggregate; it reports no other failed guard.
This UI round does not close the existing bundle qualification follow-up.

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

### Integrated verification

All executable checks used Node 24.20.0. The complete serial unit corpus ran at
`ebd1300c`: `npx vitest run --no-file-parallelism` passed 1,407 files with
17,684 tests passed, 32 skipped, and zero failures in 582.34 seconds (exit 0).

The subsequent actual-component phone inspection found clipped text-alignment
choices. Commit `faf62fea` moves that radio group to a full second line below
`md`, preserving the compact desktop row. Its four affected dialog/number-input
test files passed all 16 tests in 2.45 seconds. The complete unit corpus was not
repeated after this CSS layout follow-up; the affected checks and browser runs
provide the final-change evidence.

`npm run verify` passed again at `faf62fea`, including typechecks, full ESLint,
import conventions, documentation and UI contracts, command/automation checks,
and the production build. Vite completed in 11.16 seconds; its usual large-chunk
advisory is separate from the additional failing bundle-budget check above.

Default Playwright at `faf62fea`, `npm run test:e2e -- --workers=2`, passed all
149 cases in 5.0 minutes (exit 0). Agent Run Playwright,
`npm run test:e2e:agent-run -- --workers=2`, then passed all 235 cases in
11.5 minutes (exit 0) against the same executable source. Neither browser suite
needed a rerun. Logs are in
`/private/tmp/photo-ux-evidence-20260912/`: `vitest.log`, `final-dialog-tests.log`,
`final-verify.log`, `default-e2e.log`, `agent-e2e.log`, and
`final-bundle-node24.log`.

### Browser and interaction evidence

Root inspected the integrated app with the bundled sample document. At
1280 × 720, Open File leads the Home actions and the Start h2 follows the Hub h1.
At 375 × 812, all six actions retain their complete names, with the secondary
actions stacked at a minimum height of 40px. Existing recovered browser data was
preserved. A separate touch-capable Playwright case keeps all 12 open-document
cards reachable in one row and checks the larger header controls.

Intersecting the Layers treegrid with every clipping ancestor gives a visible
vertical range of 304–453px. Three rows fit completely at 305–353.5,
353.5–402, and 402–450.5px; the fourth is partly clipped. Filtering by Red,
collapsing the filter controls and clearing the filter preserves the active
indication and restores focus to the stable Filters trigger. At 375px, Enter
on the next Tool Options button advances the row; changing tools restores its
start position. At 1280px the Move controls fit and the arrows disappear.

An independent Chromium fixture mounted the actual Text Layer and Close Document
components, Radix controls and application CSS. Settled screenshots at 320 × 568,
375 × 812 and 1280 × 720 confirm every alignment choice is inside the dialog;
each is pointer-clickable and becomes checked. Close actions wrap without
clipped labels, Cancel receives initial focus and resolves cancellation, the
Text name field receives initial focus, and all three numeric metrics have
distinct accessible names. The fixture exited 0 with no page errors.

Detailed observations and screenshots are beside the logs in
`integrated-browser.md` and `dialog-visual-recheck.md`.

Native VoiceOver, Safari, physical touch and operating-system 200% zoom were not
newly qualified. Coverage floors, shipped standalone/agentic browser suites,
live providers and remote hosted services were not run in this UI round. Mocked
hosted browser cases are part of the default suite, not remote-service proof.
No push or deployment is included in this request.

All turn-owned implementation worktrees were removed after their commits were
integrated and their checks completed. Pre-existing performance worktrees were
preserved. Product source is frozen at `faf62fea`; subsequent closeout edits are
documentation only. The local preview is served at `http://127.0.0.1:5188/`.
