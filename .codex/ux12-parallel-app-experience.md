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
provider manual passes `docs:check`.

Open/Import exposes an explicit publication outcome. New-tab success, Recents,
opaque-token capture and warnings wait for final tab admission; rollback keeps
the original document and metadata. Place queues its observers until the exact
live commit witness advances revision and catches each observer separately.
A no-compositor Place reports one opener-owned refusal. Native image-family
picker descriptors and the HTML accept value share the supported-file contract.
Project archives retain their route before document-tab capacity checks.

Linked-file Project Detail and Project Panel callers leave the Hub and record
an open only after success. Transient image leases reject a refused open before
leasing the restored source. Bridge and Panel consumers stop before model or
recipe continuation, retain failed/idle terminal state, and suppress only a
second public error. Library automation uses the exact single-file outcome
before returning the current document's status.

The IO browser canary passes (1 case, 8.3 seconds): a mixed PNG/text drop opens
the image in a second tab and explains the omitted file; unsupported and corrupt
opens each report once; the corrupt open preserves document identity, revision,
history, layer count and both tabs; returning to the original tab preserves its
initial state. Low-level publication and rollback regressions cover deferred
Recents and a throwing Place observer. Publishing Recents before final admission
makes the rollback test fail. Mounted Panel refusal regressions fail with two
toasts on the old catch paths and pass with one error and no continuation on the
candidate; true-outcome controls still run. The Library Bridge false/true cases
cover real handle materialization and require the newly published result.
Restoring its outcome-blind `openFileList` call makes both Library regressions
fail, including the refused promise resolving with the old document's status.
Final IO integration `verify:quick` passes on Node 24 (6 changed files, 79 tests),
including all eight mounted consumer cases; the lifecycle suite passes 40 tests.

The first combined Node 24 gate on `b78642f9` stops at the unit stage:
static/build checks pass in 58 seconds; 1,526 unit files and 19,240 tests pass,
32 tests skip, and two crop contract cases fail before their assertions. Their
source-slice end locator used the adjacent file input's removed literal accept
string. The correction ends the slice at the crop conditional itself and keeps
all target-size, density and scroll assertions intact. No product edit is needed.
The receipt is `/private/tmp/ux12-gate.log` (4 minutes 23 seconds); browser,
census and bundle steps do not run after that failure. A fresh full gate follows
on the corrected frozen source.

The second full gate on `ffbaab18` passes static/build checks (57 seconds) and
all 1,527 unit files (19,242 passed, 32 skipped; 3 minutes 26 seconds), then
stops at editor browsers: 182 passed, two failed in 3 minutes 29 seconds.
All nine new UX12 editor canaries pass. The full receipt is
`/private/tmp/ux12-gate-repeat.log` (7 minutes 52 seconds); Agent Run, census
and bundle steps do not run.

- The wand canary retained keyboard focus on an options button while requesting
  Space-pan. The native-activation correction correctly leaves Space with that
  button, so the subsequent canvas press made an extra selection. The test now
  explicitly focuses the workspace before the pan and additionally proves view
  movement with no selection or undo entry. It passes three repeated browser
  runs in 11.8 seconds, retaining the final selection and one-undo assertions.
- The checkpoint canary's no-alert and unchanged store counts did not witness
  restoration. Independent trace review confirms the loss UI is a status, and
  the capture raced CanvasView's keyed canvas replacement. It now observes the
  actual native loss/restoration cycle and the existing renderer-health signal
  before its unchanged pixel-equality and GPU-backed undo checks. Three repeated
  browser runs pass in 16.3 seconds. No engine or recovery product code changes.

A fresh full gate follows on these test-only synchronization corrections.

The third full gate on `001c3ec0` passes static/build checks (59 seconds), then
stops at the unit stage (3 minutes 25 seconds): 1,526 files and 19,241 tests pass,
32 tests skip, and the unchanged Council concurrent-reservation test fails.
The receipt is `/private/tmp/ux12-gate-final.log` (4 minutes 24 seconds).
Its zero-delay timer did not establish that the first call had finished async
admission and reserved the round; the second caller could win and later time
out as cancelled. The test now waits for the first actual port dispatch before
issuing the concurrent call, retains exact budget/call-count/cancellation/drift
assertions, and aborts the held call in `finally`. Council product code and
budgets are unchanged. Final qualification follows on this corrected test.

## Final qualification

The unchanged Node 24.20.0 `npm run gate` is **green** on frozen source
`97b3860c4165dfaa525256a84d00368ceca4203b`. The full receipt is
`/private/tmp/ux12-gate-qualified.log`; it ends with `GATE_RESULT=GREEN`.

| Gate step | Result | Wall time |
| --- | --- | --- |
| Static checks and production build | All checks pass | 57 seconds |
| Complete unit corpus | 1,527 files; 19,242 passed, 32 skipped | 3 minutes 25 seconds |
| Editor browsers | 184 passed | 3 minutes 27 seconds |
| Agent Run browsers | 262 passed | 8 minutes 7 seconds |
| UI census | Five viewports; no baseline differences | 2 minutes 34 seconds |
| Bundle budget | Every existing limit and residency rule passes | 1 second |
| Total | Green | 18 minutes 31 seconds |

Measured gzip sizes are 208.31 kB entry, 543.64 kB boot, 1,113.95 kB install
precache, 632.30 kB on-demand Agent Run, and 347.08 kB non-Agent on-demand.
WASM remains within its existing limits and install precache admits 94 URLs.
No budget, retry count, pixel tolerance or baseline was relaxed for landing.
The test corrections above establish real focus and lifecycle signals while
retaining the original behavioral assertions.

All eight UX12 packets and the carried UX11 work are complete. The subsequent
commit records qualification only; it does not change executable source.
No remote push is requested or performed. Native VoiceOver, physical touch,
native browser zoom, native file-picker UI and live providers remain outside
this round's new qualification.
