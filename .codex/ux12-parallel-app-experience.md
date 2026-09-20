# UX12 — Parallel app experience improvements

Read `AGENTS.md`, `docs/agents/spec-authoring.md`,
`docs/agents/verify-baseline.md`, `docs/agents/e2e-discipline.md`, and ADR 0068.

## Objective and baseline

The owner asked to examine chunks of the app in parallel, with independent
lanes and as many bounded specialists as each lane needs. Six read-only Sol
UX leads, supported by focused scouts, examined Library, editor navigation,
panels, canvas interaction, document I/O, and the agent experience. Root selects
the implementation scope and judges the combined experience.

The read baseline is `76cfe535`, containing UX10 and UX11. Local main remains
clean at `fcc2eb41`; no push is requested. UX11's full qualification is pending:
two full gates passed all unit and editor tests, then stopped at the same
standing-brief browser interaction. Its exact evidence and semantic settlement
correction are in [UX11](ux11-agent-follow-through.md). Integration starts from
`7b08c87c` in `/private/tmp/pe-agent-experience-20260919`, branch
`codex/app-experience-lanes-20260919`. Writers start from `76cfe535` in separate
worktrees with copy-on-write dependencies. The final frozen gate qualifies the
combined UX11/UX12 source before local main advances.

## Exclusive implementation ownership

| Packet | Writer checkout | Owned surface |
| --- | --- | --- |
| Truthful Open/Import Outcomes | `/private/tmp/pe-ux12-open-import` | `useDocumentIO`, its action-result contract, Project Detail/Project Panel success bookkeeping, focused copy/accept helpers and tests |
| Inspector Add picker | `/private/tmp/pe-ux12-inspector` | `PropertiesPanel`, picker presentation/copy and tests |
| Canvas HUD interaction | `/private/tmp/pe-ux12-canvas-hud` | `CanvasView`, `CanvasViewBar`, selection HUD presentation/copy and tests |
| Quick Mask state | `/private/tmp/pe-ux12-quick-mask` | `ToolOptionsBar`, its copy/presentation and tests |
| Cull persistence | `/private/tmp/pe-ux12-cull-persistence` | `CullMode`, persistence feedback/copy and tests |
| Exact job navigation | `/private/tmp/pe-ux12-jobs-navigation` | `AutomationWorkspaceHost`, `AutomationJobsDialog`, target-focus helper/copy and tests |
| Provider locality disclosure | `/private/tmp/pe-ux12-provider-disclosure` | shared source presentation, Agent Run header/Settings, narrow workspace prop wiring and tests |
| Hub keyboard search | root integration checkout | `ProjectHub`, search copy/tests and responsive browser case |

> **DEVIATION (browser verification):** changing Clear search to standard click
> activation fixed Enter in Chromium, but Space still failed. The global canvas
> keyboard leaf prevented Space's default activation even on a native button.
> Root additionally owns `useCanvasKeyboardInteraction` and its focused test:
> Space on buttons, button roles and disclosure summaries remains with those
> controls, while canvas-origin Space still latches and releases panning. The
> hook regressions fail on the original leaf and the phone browser journey
> exercises both native activation keys.

Root owns this record, indexes, PLAN, changelog, manuals, serial integration,
browser processes, and final qualification. The I/O writer does not edit
`CanvasView`; root wires its shared accept descriptor only after the canvas
writer's commit has integrated. No two writers own the same product file.
Lane reviewers return for read-only review of their implemented surfaces.

## Acceptance

- Unsupported opens give one accurate refusal, cancellation stays silent,
  mixed-file drops retain their original multi-document intent, and handled
  failures are not reported twice. Linked-file failures preserve the Hub and
  never mark an unopened reference as opened.
- The Inspector Add picker keeps search and the full list reachable in short
  viewports, exposes the keyboard-active choice, and refuses an ineligible LUT
  target before asking for a file.
- Canvas HUD presses cannot invoke the active canvas tool. Empty selections
  explain their effect and expose recovery; coarse-pointer targets fit; wheel
  input over scrollable chrome does not become canvas zoom.
- Tool Options identifies Quick Mask's actual mask target or paused tool state
  before normal settings, including at phone widths.
- Cull advances only after a successful durable keyboard rating/flag write;
  failures retain the initiating photo and support an exact retry. Pending or
  late results cannot overtake newer input or navigate a replacement view.
- Review's View in Jobs handoff reveals the exact job once, preserves user
  focus, reports a missing target truthfully, and never invokes a job action.
- Header and Settings share the actual locked-or-draft run source. Direct API
  keys name the provider and network transfer; only the local planner claims
  on-device processing. No provider/consent/execution behavior changes.
- Hub Clear search works through keyboard and pointer activation; closing the
  mobile search field restores focus to its trigger.

Preserve exact pixels, originals, undo, user data, Stop, budgets, recipient
binding, review and publication gates. Use existing theme and copy conventions.
No generic execution, new external authority, schema change, codec replacement,
new dependency, broad refactor, or paid provider call is part of this round.

## Verification and evidence discipline

Each writer proves relevant regressions against unfixed source or meaningful
controlled mutations, runs focused unit tests and Node 24.20.0 `verify:quick`,
and commits a coherent slice. Root serializes browser canaries; writers do not
start browser or dev-server processes. No edits while a browser suite reads a
tree. Independent read-only reviews check the final implementation rather than
just the plan. Root runs the unchanged full `npm run gate` on the combined,
frozen tree and records every step and its final result before landing.

Other audit findings remain outside this packet: command-palette truncation
before group filtering, generic disabled-menu recovery copy, Ask Activity retry,
and the unverified narrow Export layout. These are separate follow-ups; this
record does not imply they were repaired. Native VoiceOver, physical touch,
native file-picker UI, and live provider quality require separate evidence.

## Outcome

Root's Hub keyboard packet passes 13 focused tests across two files and the
real Chromium phone journey (1 passed, 18.1 seconds). The corrected Hub
regressions failed three cases against the original component; the Space hook
regressions failed three controls while its canvas-panning control passed.
Independent Sol review found no blocking event or focus issue. Node 24
`verify:quick` passed (21 files, 160 tests), and `docs:check` passed.
The Hub section focus markers support the Jobs return path after its originating
session notice is consumed.

The six cleared UI packets and root keyboard work are integrated. Independent
Sol reviews cover their final source; root's additional cross-lane review found
and fixed late exact-job focus behind a portaled confirmation dialog and the
first companion probe incorrectly showing Offline. The mounted Jobs regression
fails without the portal guard; 46 focused Jobs tests pass with it. Provider
initial-probe and locked-route regressions cover their distinct display states.

Serialized Chromium evidence:

- Library/Cull: all eight existing journeys pass, including durable keyboard
  advance, real pointer controls and persisted metadata.
- Canvas HUD: four cases pass, including a document-scale pixel digest and
  unchanged history after the Bucket tool's selection-HUD Fit press, empty
  selection recovery, and phone crop/view-bar wheel isolation.
- Quick Mask: its 375 px case passes with the complete status pill visible at
  the initial horizontal scroll position.
- Inspector: three cases pass in 11.9 seconds, covering 360 × 420 and 720 × 420
  layouts, last-result reachability, local scrolling, active-choice announcement,
  keyboard application and ineligible LUT refusal. Popup bounds remain strict;
  active-row bounds allow one CSS pixel for native scroll rounding (the observed
  mismatch was 0.25 px). Root adds an 8 px popup collision inset.
- Jobs: all four CP15/exact-target cases pass in 12.9 seconds. Valid terminal
  records exercise a non-first History row, actual focus/reveal, notice
  consumption, unchanged job outcomes and return to the surviving Review rail.

Browser runs exposed fixture defects before they reached their intended checks:
the phone Inspector needed its drawer and internal tab, the hidden LUT input
must exist before registering an observer, and a disabled control is tested by
keyboard activation rather than a Playwright click that waits for enabled state.
The initial Jobs fixture was rejected by the real decoder; replacement terminal
records are decoder-validated and cannot be claimed by the runner. These setup
corrections do not establish product defects.

The artificial document-CSS-zoom experiment placed Radix's popup outside the
viewport; it is not native browser page zoom. The accepted browser evidence
uses reduced layout viewports directly and makes no native 200% zoom claim.
A root desktop visual review confirms the Inspector's contained list, fixed
search and preserved sample canvas. Native zoom, VoiceOver and physical touch
remain unqualified.

Node 24 integration `verify:quick` passes (22 files, 217 tests); the corrected
provider manual passes `docs:check`. Open/Import is still under final review,
and the frozen combined full gate remains pending.
