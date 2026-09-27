# UX15 — Continuous user experience improvements

Read `AGENTS.md`, `PLAN.md`, and `docs/agents/spec-authoring.md` first.

## Owner instruction and baseline

**Current status (2026-09-27):** all seventeen implementation passes and their
qualification repairs are complete. The complete Node 24.20.0 landing gate is
green on `625188f6a9e5eb24474ccf5f4faaba40a44c4483`. The owner requested testing
and a push to `main` after pass 17. New UX slices are stopped and the improvement
heartbeat remains paused. The testing-deferral notes below describe the state
when each implementation pass was committed; the final qualification supersedes
those notes. Root owns the documentation closeout and direct publication.

The original 2026-09-26 instruction requested autonomous UX improvements in
repeated rounds using only GPT-6 subagents, with local commits and testing
deferred until requested. During that phase, source inspection and independent
code review were used, and no executable qualification was claimed.

The main checkout is `/Users/josenunez/Projects/Photo Editor`. It was clean on
`main` at `a40305be6a69398b5bc2e9c5b99aecc908116a3e` before this round. UX14 is
the preceding implementation and published baseline.

## Work organization

Eight GPT-6 Luna discovery lanes inspect navigation, panels, dialogs, projects,
Agent Run intake, Agent Run outcomes, canvas controls, and color/layers.
Bounded GPT-6 Sol implementation lanes use separate managed worktrees named
`ux-navigation`, `ux-panels`, `ux-dialogs`, `ux-projects`, `ux-agent-intake`,
`ux-agent-outcomes`, `ux-canvas`, and `ux-color-layers`. Each path is rooted at
`/Users/josenunez/.codex/worktrees/<name>/Photo Editor`.

The root owns serial integration, this spec, its index, `PLAN.md`, and
`CHANGELOG.md`. Each builder receives an exclusive source-file list. During
implementation, builders did not edit tests or run checks. Qualification now
permits focused tests and repairs within the same isolated ownership. Shared
documentation, budgets and dependency files remain root-owned. Source review
uses GPT-6 Sol or Astra.

## Product constraints

- Select source-supported, useful changes; discard speculative or already
  addressed findings before implementation.
- Preserve dark theme tokens, copy modules, keyboard access, responsive
  layouts, lazy-loading boundaries, and existing focus protections.
- Preserve document data, history/undo, checked mutations, consent, provider
  recipients, Stop, fixed budgets, and per-project Cloud opt-in boundaries.
- Prefer small existing surfaces and satellites over growth in large hosts.
- Commit coherent batches with hooks disabled for that invocation so the
  owner's deferred-testing instruction also covers automatic hooks.
- Record deferred qualification explicitly. Do not weaken tests or gate rules.

## Repeating work

The `Improve Photo Editor UX` heartbeat was scheduled every 20 minutes and is now paused.
It carries the GPT-6-only, no-input, no-testing, local-commit instructions.
When the owner asks for testing or end-of-day review, stop starting new slices
and follow that request with the current combined tree.

## Accepted slices and results

The source inspection selected these exclusive implementation slices:

| Lane | Owned surface | Intended improvement |
|---|---|---|
| Navigation | `lib/command/commandPalette.ts` | Search commands by their displayed shortcut and familiar modifier names. |
| Panels | `NavigatorPanel`, `HistoryPanel`, and a focused hook if needed | Frame transformed layer bounds; keep the current History state visible while respecting deliberate scrolling. |
| Dialogs | `SaveProjectAsDialog`, `ExportDialog`, and dedicated copy | Name downloaded copies accurately and explain unavailable export scopes inline. |
| Projects | `RecentsSection`, `ProjectCard`, `ContinueStrip`, and dedicated copy | Open a file from empty Recents, identify the selected project color, and reveal full Continue titles. |
| Agent intake | `PlanStepBoard`, `GoalComposer`, and dedicated copy | Enlarge plan review targets and make complete recent goals readable before selection. |
| Agent outcomes | `AgentRepairOfferCard`, `AgentRunHistoryPanel`, and dedicated copy | Distinguish missing readings from zero and summarize stored journal events in ordinary language. |
| Canvas | `AnnotationOverlay`, `NotificationCenter`, and focused helpers | Keep annotation editing within the canvas and make notification actions easier to tap. |
| Color | `ColorPanel` | Apply the existing coarse-pointer palette pattern to Recent and generated colors and enlarge FG/BG targets. |

Source evidence is in the named components: shortcut ranking omits the shortcut
field; Fit Layer uses offset and size without transformed bounds; History has
an oldest-first capped scroll area; export explanations depend on tooltips;
empty Recents omits its available picker callback; project colors lack checked
menu state; recent goals are shortened to 80 characters; repair detail uses a
null-to-zero fallback; annotation editors use a fixed offset; affected touch
controls retain desktop-sized targets.

Rejected candidates: New Document deliberately respects the selected DPI, so
its Print preset will not be changed to match the Hub's initial 300 DPI choice.
Tool Options row-height changes and Layers grid-width changes are deferred
because their layout contracts require a separate slice. No new command IDs,
automation capabilities, dependencies, or storage policy are introduced.

The first seventeen implementation passes are integrated and committed. The record
below names source-review corrections, commits, and checks deferred at the time.
The improvement loop remains paused after qualification.

## Second pass

The Agent intake builder reuses its free checkout for a separate small commit
owning `lib/shell/keymap.ts` and `PreferencesDialog.tsx`: document the existing
tab-strip arrow, Home/End, and close keys in the searchable shortcut guide;
associate the theme choices with a named group. Existing key handlers and
theme behavior remain unchanged. Source inspection found that these existing
controls were missing discoverability or programmatic context.

The Color builder reuses its checkout for `ToolOptionsBar.tsx` and dedicated
copy: add decorative visual swatches to the named gradient presets and explain
how to free a slot when the custom brush-tip library is full. The Dialogs
builder owns a separate `SizeOnlyDialog.tsx` change to expose the current
canvas-resize anchor using `aria-pressed`. These existing controls retain
their callbacks and data contracts.

## Deferred qualification notes

- The recent-goal display change intentionally removes ellipsis and title-only
  text. Two existing `GoalComposer.test.tsx` expectations still describe that
  previous presentation; update them when the owner requests testing.
- Command shortcut matches must carry their own match-source explanation,
  rather than falling back to the command's group. Source review identified
  this correction before integration.
- History following must preserve intent while an input temporarily suppresses
  scrolling. Source review identified a stale anchor after edits during typing.
  The integrated correction retains intent through typing, filtering and list
  removal, records layout-driven scroll changes, and uses stable command keys
  when interpreting subsequent scrolling. The final source recheck is clear.
- Full recent-goal text needs intrinsic-width wrapping for long unbroken URLs
  or file identifiers; ordinary word wrapping alone can expand its grid.
- Bounded annotation editors must stop wheel propagation to canvas zoom and
  keep the textarea readable while their outer content scrolls. Both source
  findings were corrected before integration.

## Integrated source review

Eight Luna scouts, eight Sol builders, and two Astra source reviewers worked
in bounded lanes. The root reviewed small follow-up diffs and integrated
accepted commits serially on `main`. Source review is not runtime proof.

| Slice | Integrated commits |
|---|---|
| Download wording and export explanations | `a8257b8d`, `fcff0abf` |
| Shortcut search and accurate match reason | `b0f8da5a`, `0780b08a` |
| Color touch controls | `108213ce` |
| Project navigation | `6fb795f7` |
| Agent repair and stored journal clarity | `330bf764` |
| Canvas Size selected anchor | `db8c8c7c` |
| Plan targets and full recent goals | `7b3e4584`, `f525e59f` |
| Tab shortcut help and Preferences theme context | `9a735e05` |
| Annotation positioning and notification touch controls | `780ccbd4`, `c2de3b4b` |
| Gradient previews and brush-tip capacity explanation | `5c32019b` |
| Navigator framing and History follow intent | `f7cc2fcf`, `ebf9460c`, `68c6e927` |

Tests, typechecking, lint, builds, browser checks, UI census, and bundle gates
remain unrun at the owner's request. Commit hooks were disabled per invocation.
One builder inspected whitespace with `git diff --check`; no executable
product verification was performed. Existing test expectations and all runtime
qualification are deferred to the owner's testing request. No budgets, test
assertions, dependencies, or execution-policy files were changed.

The managed worktrees remain attached for reuse by the ongoing loop. All work
must start from the current integrated tree before another source slice; do not
build a new batch on the old UX14 baseline. Retain one writer per checkout.

## Third pass — next workflow surfaces (2026-09-26)

The 16:44 PDT heartbeat starts from clean `main` at `c9778741`. All eight
attached implementation worktrees are clean; their previous work is integrated.
They now use `codex/ux15-pass3-<lane>` branches at this same baseline, preserving
the prior branches. The existing GPT-6 Sol builders first inspect separate
surfaces without writing: document tabs, Channels, export presets, project
document filtering, Steps, Jobs, selection controls, and font discovery.

The root selects bounded changes supported by the current source and records
exclusive ownership here before implementation. Independent source review and
serial integration remain required; all executable verification stays deferred.

### Accepted third-pass ownership

- **Dialogs:** `ExportDialog.tsx` and `exportBatchCopy.ts`. Describe completed
  batch items as browser download requests rather than confirmed saved files;
  allow the interrupted-batch footer to wrap on narrow screens. Source shows
  completion follows a synthetic anchor click, and the three-action footer is
  a single non-wrapping row inside a viewport-capped dialog.
- **Projects:** `ProjectDetail.tsx`. Offer Remove Rejects in the Rejects view,
  where its full affected set is visible, and enlarge document-filter, sort,
  and batch controls for coarse pointers. Existing confirmation, removal,
  selection, and persistence behavior remains intact.
- **Navigation:** `DocumentTabStrip.tsx`. Resolve bare tab navigation and close
  keys against the focused tab instead of a different tab activated elsewhere.
  Preserve busy handling, roving focus, and close recovery. Geometry-driven
  automatic scrolling is deferred to avoid adding a second intent heuristic.
- **Panels:** `state/slices/channelsSlice.ts`,
  `panels/properties/VectorSection.tsx`, and dedicated vector copy. Preserve RGB
  visibility while Alpha temporarily overrides its display; correct the
  multiple-shape notice and distinguish shape identities in anchor labels.
  Channel paint targets, document data and vector edit/undo callbacks stay intact.
- **Agent intake:** `ProcedureSkillLibraryPanel.tsx`,
  `ReviewedProcedureWorkspaceV3.tsx`, and dedicated copy. Preserve incomplete
  numeric drafts until valid input can be used for Load for Review; make V3
  role selects readable and reachable in narrow layouts. Skill instantiation,
  review, binding and grants remain unchanged.
- **Agent outcomes:** `AutomationJobsDialog.tsx`, `automationJobsCopy.ts`, and
  focused sibling UI/filter helpers. Add local History search without hiding
  operational sections or an explicitly targeted job. Distinguish empty data
  from unreadable records or a failed refresh. Storage and runner behavior
  remain unchanged.
- **Canvas:** the existing selection HUD region in `CanvasView.tsx`. Let its
  summary and actions wrap within the canvas and retain readable empty-mask
  copy. No new capture, crop, selection or execution semantics. Crop-strip
  sizing/placement is deferred as a separate slice.
- **Color/Inspector:** the Add effect picker in `PropertiesPanel.tsx` and
  dedicated copy. Match the visible primary action to the existing available
  adjustment-layer route when direct effects are unavailable; retain keyboard
  choice semantics and make alternate actions readable and reachable. Font
  chooser reuse is deferred until its loading boundary has been assessed.

### Third-pass review and qualification notes

- Source review corrected the multi-shape anchor list from a fixed coarse
  height to a minimum height so wrapped identity labels can expand.
- The Channels test that expects Alpha inspection to clear RGB visibility
  needs an intentional expectation update when testing resumes. The new view
  retains the prior RGB subset while Alpha overrides its display.
- The existing selection HUD wrap needs to retain separation from the Jobs
  launcher. The canvas lane also owns a narrowly scoped right-space reserve
  in `canvasCornerSeats.ts` for this correction; overlay z-order is unchanged.
- Jobs search receives a separate GPT-6 Astra source review of exact-target
  navigation, filtering and degraded empty states.
- All validation commands remain deferred. The source review and commits do
  not establish browser, type, accessibility, or bundle qualification.
- Percentage drafts now check own properties at render and load boundaries;
  source review found that a valid parameter named `constructor` could
  otherwise pick up an inherited value from an ordinary object.
- The Jobs filter helper has a distinct filename from its React component so
  extension resolution cannot confuse the two on a case-insensitive filesystem.
  The Jobs review also preserves focus handoffs for reviewed/resumed jobs that
  move into History while a search is active.

### Third-pass integration

All eight slices are committed on `main`. Eight existing GPT-6 Sol agents
handled discovery and isolated implementation; three GPT-6 Astra reviewers
inspected the completed source and corrections. Source review is clear for
the accepted scope. Runtime and all executable qualification remain deferred.

| Slice | Integrated commits |
|---|---|
| Export download count and responsive footer | `9c2a7c23` |
| Project filter actions and touch controls | `17975f35`, `4c0e7110` |
| Focused document-tab keyboard actions | `6971ef34` |
| Alpha view restoration and vector identities | `79c83e63`, `c5bdecac` |
| Effect picker destinations | `090ccb56` |
| Skill percentage drafts and role selectors | `5cdcac7b`, `b7f14638` |
| Selection HUD wrapping and Jobs clearance | `8e3cedd4`, `778150d4` |
| Jobs History search, empty states and focus | `9716a190`, `3d3719f8`, `ec800726` |

The next loop should start from the current integrated `main`, reuse the free
attached checkouts, and reassess deferred candidates before assigning them.
No test expectations, gate budgets, dependencies, storage policy, or execution
grants were changed. No push or deployment occurred.

## Fourth pass — editing and recovery (2026-09-26)

The 17:04 PDT heartbeat starts from clean `main` at `6a899065`. All eight
attached worktrees are clean and their previous slices are integrated. Fresh
`codex/ux15-pass4-<lane>` branches start at that same tree, preserving the
previous branches. Existing GPT-6 Sol agents inspect crop controls, offline
font choice, keyboard search, layer interactions, recovery, Cull, Ask input,
and provider configuration. Only concrete, bounded findings will be accepted.

The root owns this record, source review decisions, serial integration and
changelog updates. Executable verification, test edits, publication and
deployment remain outside this pass under the owner's current instruction.

### Fourth-pass accepted ownership

- Navigation: protect command-search composition and normalize full shortcut
  names/glyphs in shortcut-guide queries.
- Layers: protect inline rename composition and explain selected layers outside
  the filtered view without changing selection or operation targets.
- Dialogs: keep recent filenames readable at phone widths.
- Projects: retain a failed Cull write until Retry or explicit continuation
  without saving, preserving exact-target and request-epoch guards.
- Canvas: extract a crop action strip with eight closure props, measured
  placement, a scrolling field region and persistent Apply/Cancel controls.
- Text: reuse the existing offline font catalog in the text-layer dialog only.
- Ask: clear obsolete refusal feedback after accepted dispatch and preserve
  keyboard focus intent through session-start Retry.
- Provider: explain existing key requirements and distinguish checking or
  unreadable key metadata from a confirmed empty list.

All eight writers work in separate prepared checkouts. Recovery-dialog failure
feedback and project-notes autosave recovery remain candidates for a later
slice. CanvasView has one writer; no storage, execution or consent policies
are expanded. Source reviewers inspect completed diffs before integration.

### Fourth-pass review and deferred qualification

Eight reused GPT-6 Sol agents implemented these slices. Three GPT-6 Astra
reviewers inspected the source and correction diffs. Review is clear for the
accepted scope; no executable or browser qualification is claimed.

- The text dialog preserves an exact nonblank current font value when the
  catalog's trimmed value differs. The catalog receives no local font faces
  and introduces no font enumeration or permission request.
- Layers counts selected IDs against the complete filtered rows, which include
  descendants of collapsed groups. The notice keeps the existing selection
  and full Duplicate/Delete targets visible in its explanation.
- Ask retry focus cancellation observes pointer, keyboard and wheel events in
  capture phase so child propagation guards cannot hide a later interaction.
  Accepted saved-intention submissions also clear an obsolete host refusal.
- Provider copy describes trimming before validation and uses the shared count
  helper. Unknown listings retain known Forget actions and never claim absence.
- CropActionStrip has eight manually inspected closure props: rect, canvas
  size, document size, viewport, bottom-controls inset and three callbacks.
  CanvasView retains the crop mutation and cancellation paths. The satellite
  measures the strip and bottom view bar; tiny canvases, corner-overlay
  coexistence and native touch scrolling remain browser review items.
- `CanvasView.viewChrome.contract.test.ts` reads the former inline crop JSX.
  Its source-reader scope needs review for the extracted component while
  preserving parent wiring assertions. The crop-scroll case in
  `tests/e2e/ux12-canvas-hud.editor-canary.spec.ts` targets Apply's old scrolling
  parent; its intended scroll target is now `[data-crop-geometry-scroll]`.
- `CreativePartnerProviderControls.providerKey.test.tsx` expects `1 stored`
  and absence labels after an unreadable list. Those expectations need an
  intentional update for counted keys and an unknown listing. The confirmed
  empty-list expectation still applies.
- Cull retry/continuation, IME behavior, actual responsive layouts, focus
  transitions, types, bundle output and all repository gates remain unverified.
  Prior-pass deferred test expectations remain open. Tests and their assertions
  were left unchanged under the owner's instruction.

### Fourth-pass integration

The root integrated each reviewed lane serially on `main`, with hooks disabled.

| Slice | Integrated commits |
|---|---|
| Recent filenames on narrow screens | `c53ae0ca` |
| Offline text fonts and exact current value | `1b2b001b`, `3d3a89f9` |
| Palette composition and shortcut-guide search | `0e3557c6` |
| Layer rename composition and hidden selection notice | `5ecd8624` |
| Retained Cull failure and explicit continuation | `a9c5cfc3` |
| Crop strip sizing, placement and reachable actions | `0a094250`, `51dee0de` |
| Ask retry focus and settled refusal feedback | `dab491ae`, `731bd7a4` |
| Provider requirements and truthful listing state | `6aaad7fc`, `b788a310` |

No test, build, lint, typecheck, browser, repository gate, or commit-hook check
ran during this pass. No dependencies, budgets, execution grants, undo/data
semantics or Cloud policies were changed. No push or deployment occurred.
The loop remains active; the next slice begins from the integrated tree.

## Fifth pass — recoverable input and feedback (2026-09-26)

The 17:59 PDT heartbeat starts from clean `main` at `50a91f34`. The eight
attached worktrees are clean, their previous work is integrated, and fresh
`codex/ux15-pass5-<lane>` branches preserve the older branches. Historical
unattached worktrees and stale Git registrations are left untouched.

Eight existing GPT-6 Sol agents reassess project-notes recovery, inline session
recovery feedback, menu/tool controls, History snapshots, text input, canvas
overlays, reviewed Steps intake and Agent Run outcomes. Each discovery lane
may return no candidate. Findings need concrete source evidence before an
implementation assignment. CanvasView is reserved for the recovery-dialog
lane; the canvas lane is limited to independent overlay files.

The root retains shared docs and serial integration. All executable checks,
test edits, publication and deployment remain deferred. Independent source
review remains available; no runtime qualification is implied.

### Fifth-pass accepted ownership

- Recovery dialogs: CanvasView only. Show the existing zero-success restore
  outcome inside the reopened modal; clear stale errors on a new attempt or
  dismissal. Retain the existing checkpoint, restore and toast behavior.
- Navigation: useHorizontalOverflow only. Honor reduced motion in MenuBar
  paging while preserving ordinary scroll distances and overflow detection.
- History: HistoryPanel and dedicated copy. If a rename target was pruned,
  explain its absence on submit, close the obsolete dialog and restore focus
  to a surviving control. Keep snapshot and undo behavior unchanged.
- Fonts: FontBrowser only. Arrow keys from search reach filtered results
  without selecting a font or requesting local-font access.
- Steps: ProcedureSkillLibraryPanel and dedicated copy. Retry a failed local
  skills load through the existing hydrate action with truthful loading state.
- Canvas overlay: ContextualActionBar only. Enlarge the collapsed reopen
  control for coarse pointers within the existing phone seat reservation.
  Expanded-row sizing remains deferred pending rendered geometry review.
- Agent Run History: panel and dedicated copy. Distinguish an unreadable-only
  saved history from a confirmed empty one using the existing corrupt count.
- Project notes: ProjectDetail, dedicated copy and a small UI session helper.
  Retain one latest bounded draft per project across navigation, serialize
  saves and expose failure/Retry without automatic failure retries. A resolved
  store promise is insufficient: the current project must still exist with
  the submitted notes before a matching draft is cleared. Deletion discards
  entries with identity fences so late completions cannot revive them. This
  is tab-session memory, with no durable storage or Cloud policy change.

### Fifth-pass review and deferred qualification

Eight reused GPT-6 Sol agents implemented these slices; three GPT-6 Astra
reviewers inspected the designs, completed source and corrections. The root
reviewed the final notes-copy correction. The accepted scope is source-clear.

- Notes retains at most one latest 10,000-character draft per project, with a
  600 ms debounce and one in-flight save. Older completions cannot clear newer
  revisions. Failed drafts require Retry or a new text edit before another
  write; blur, pane cleanup and remount do not restart them. Empty-string
  drafts survive navigation, and confirmed deletion removes retained state
  with identity checks on late responses. The store's resolved-but-missing
  project case is treated as an unconfirmed save, preserving the draft.
- Notes copy explicitly limits retention to the open tab. No reload or durable
  draft guarantee is made. The new save-confirmation error lives in the copy
  module; save exceptions continue to reach the existing toast route.
- Font navigation uses fixed-selector lookup and exact dataset comparison.
  Source review found that interpolating a current font stack containing quotes
  into a CSS selector could throw in both the old and new keyboard paths.
- History rename handles a vanished target on submit, leaving active typing
  alone until then. Its existing dialog focus restoration respects the
  surviving-snapshot or New-button handoff.
- Skill Retry uses the existing hydrate operation. Keyboard focus intent is
  cancelled by capture-phase input events; success does not select, admit or
  load a procedure for review.
- Recovery reuses the actual zero-success message inside the dialog. Agent Run
  History uses the existing corrupt count to distinguish unreadable-only data
  from a confirmed empty list. Neither changes stored records.
- `ProjectDetail.test.ts` has a source-text assertion for the former inline
  autosave call. Review its new helper/wiring scope when testing resumes,
  preserving the rejection-handling assertion. The corrupt-only Agent Run
  History case has no existing focused coverage identified by source reading.
- Project-note races and persistence failures, remount/deletion behavior,
  History/skill/font focus, IME handling, reduced-motion behavior, touch target
  geometry and screen-reader feedback remain unverified at runtime. Types,
  bundle output and all repository gates are also deferred. Prior-pass test
  expectations remain open; no tests or assertions were changed.

### Fifth-pass integration

The root integrated reviewed slices serially on `main` with hooks disabled.

| Slice | Integrated commits |
|---|---|
| Reduced-motion MenuBar paging | `8039e17d` |
| Collapsed suggestion-bar touch target | `5b14f261` |
| Inline recovery failure | `a9df7b2c` |
| Unreadable-only Agent Run History | `ceff4ca0` |
| Local skill loading retry and focus | `e5a70ced` |
| Missing History rename target | `d7f5d448` |
| Font search keyboard handoff and safe lookup | `bde9ff18`, `78a8a871` |
| Retained project-note drafts and accurate copy | `ba6d950a`, `8b3fc3ca` |

No tests, builds, lint, typechecking, browser checks, repository gates or
commit-hook checks ran. No dependencies, budgets, editor mutation contracts,
provider/Stop grants or Cloud policies changed. No push or deployment occurred.
The loop remains active from the integrated tree.

## Sixth pass — editing input and operation feedback (2026-09-26)

The 18:19 PDT heartbeat starts from clean `main` at `076d935d`. All eight
attached worktrees are clean and their previous work is integrated. Fresh
`codex/ux15-pass6-<lane>` branches begin at that tree and preserve older work.
Eight reused GPT-6 Sol agents inspect Preferences, effect controls, document
setup, stored versions, attachment presentation, receipts, viewport controls
and color input. Each lane may return no worthwhile source-backed candidate.

The root owns shared documentation and serial integration. Source review is
allowed; tests, builds, lint, typechecking, browser sessions, gates and commit
hooks remain deferred. No publication or deployment is authorized.

### Sixth-pass accepted ownership

- Stored versions: ProjectDetail only. Return the restore promise to the
  existing ConfirmDialog so its pending/error/retry lifecycle retains the
  exact selected version on rejection. Preserve store and version semantics.
- Effect input: GradientRampWidget and its ParamControl call site. Buffer stop
  position/opacity through the existing DraftNumberInput; settle one bounded
  edit on blur/Enter and cancel with Escape instead of previewing empty text
  as zero. Keep normalization, stop IDs and undo semantics. Source review also
  permits the NodeEditor mount key in PropertiesPanel: document, layer and
  effect IDs together reset local drafts when their owner changes. Layer
  duplication retains effect IDs, so effect ID alone is insufficient.
- Dimension labels: SizeOnlyDialog only. Give the shared compact W/H inputs
  explicit accessible names including their pixel unit.
- Preferences: PreferencesDialog only. Expand the native accent and color
  picker targets for coarse pointers while preserving desktop density.
- Color input: ColorPanel only. Keep invalid nonempty HEX drafts available
  for correction after blur, and retain focus on invalid Enter.
- Canvas viewport: CanvasViewBar only. Isolate zoom-draft Escape from the
  global annotation/provenance placement cancellation listener.
- Attachments: AgentBriefAttachmentStrip and dedicated copy. Identify local
  completed runs by their retained goal and completion time. The worked-example
  attachment facts and provider payload remain unchanged.
- Receipts: AgentRunHistoryPanel only. Bind asynchronous copy feedback to the
  selected run and current action, suppressing obsolete completions after
  navigation or a newer receipt action.

### Sixth-pass review and deferred qualification

Eight reused GPT-6 Sol agents implemented the accepted slices. Three GPT-6
Astra reviewers inspected source and corrections before serial integration.
The accepted scope is clear by source review; runtime remains unverified.

- Gradient position and opacity drafts use the existing finite-value resolver,
  0–1 bounds and discrete effect mutation path. Typed edits settle on blur or
  Enter; Escape and an empty/invalid draft publish no change. The widget's
  unused preview/begin/commit props were removed from its sole caller.
- Source review found that an unkeyed effect editor could retain a numeric
  draft after its owner changed. The final key includes document, layer and
  effect IDs: cloned layers retain effect IDs. Stop row keys remain stable
  during reordering. No unmount rollback was added; existing live preview
  settlement during programmatic owner changes remains unqualified.
- Version restore now exposes rejected writes through ConfirmDialog's existing
  inline error and pending behavior, retaining the selected version. Existing
  API limit: the store returns `Promise<void>` for changed, no-op and missing
  results, so resolution alone does not prove that a restore occurred. This
  pass does not change that store contract.
- Nonempty invalid HEX text survives blur, and invalid Enter keeps focus.
  Existing valid commit, empty restore, Escape and target/color-reset paths
  remain in place. Zoom-field Escape stops before the separate global
  annotation/provenance cancellation listener.
- Local worked-example choices display the retained goal and completion time,
  with wrapping and an empty-goal fallback. Source comparison confirms the
  attachment candidate is unchanged: earlier goals and receipts remain
  excluded from attachment facts and provider payloads.
- Receipt copy success/error requires the current action generation and exact
  selected run. Navigation, refresh, newer receipt actions, confirmations,
  removal and unmount invalidate older feedback. Clipboard bytes are unchanged.
- The explicit dimension names affect `dialogNameInputs.test.tsx` and the
  dialog helper in `tests/e2e/rf2-geometry.editor-canary.spec.ts`, whose source
  currently looks up exact W/H names. Their expectations need an intentional
  update when testing resumes. The W/H crop locators and direct NumberInput
  primitive tests are separate and remain applicable.
- Gradient typing/undo/owner switching, invalid HEX recovery, native color
  pickers, restore rejection timing, delayed clipboard attribution, goal-list
  layout and assistive-technology behavior remain unverified. Types, bundles
  and every repository gate remain deferred. No test files were changed;
  earlier-pass deferred expectations remain open.

### Sixth-pass integration

| Slice | Integrated commits |
|---|---|
| Dimension input names | `70f173f3` |
| Zoom Escape isolation | `af4cd7f3` |
| Invalid HEX draft retention | `1d27e3da` |
| Version restore rejection recovery | `5fa739fb` |
| Preferences color touch targets | `76687aa9` |
| Identifiable local outcome choices | `662c267f` |
| Receipt copy feedback attribution | `30609db5` |
| Gradient numeric drafts and effect ownership | `1e7022b2`, `e266b89c` |

All commits are local on `main`, with hooks disabled. No tests, builds, lint,
typechecking, browser checks or repository gates ran. No dependencies, budgets,
editor mutation contracts, consent/provider/Stop grants or Cloud policies
changed. No push or deployment occurred; the improvement loop remains active.

## Seventh pass — saved choices and recovery controls (2026-09-26)

The 18:39 PDT heartbeat starts from clean `main` at `11ad7098`. The eight
attached worktrees are clean and their changes are integrated. Fresh
`codex/ux15-pass7-<lane>` branches preserve prior work. Existing GPT-6 Sol
agents inspect status controls, channels, saved selections, sync/results,
Ask context/activity, handoff fallback and color-range selection. A lane may
return no worthwhile source-backed finding.

Shared documentation and serial integration remain with the root. Source
review is allowed; all executable checks and test edits remain deferred.
No push, deployment, or expansion of data/consent/provider/Cloud authority
is included.

### Seventh-pass accepted ownership

- SavedSelectionDialog only: disable a known full-capacity Save while allowing
  replacement, and clear obsolete feedback when its name changes. Use existing
  predicted outcomes and preserve the saved-selection store and mask behavior.
- documentStats only: describe browser downloads as requests in persistent
  status and detail copy, preserving savepoints and actual disk-save labels.
- LayersPanel only: Shift-click toggles mask enablement without changing the
  selected layer or mask/pixel edit target; retain its undoable store command.
- SyncControls only: remote-only Cloud deletion uses the existing asynchronous
  confirmation lifecycle so rejected writes retain the exact target for retry.
- ProjectContextWorkspaceAdapter only: clear a prior written-intention refusal
  when its draft or explicit scope changes, preserving all save/use dispatch.
- ActivityPanel, dedicated copy and its two callers: distinguish checking,
  unavailable and partial saved activity from a confirmed empty result. The
  adjacent host status and its copy may distinguish a partial read with no
  cards, so it does not claim that reviews are shown.
- MenuBar only: bind handoff clipboard completion to the latest request and
  invalidate it on dismissal, so an old result cannot reopen the dialog.
- ColorRangeDialogHost and ColorRangeDialog: keep settings after failed
  sampling and show the existing failure message inside the retained dialog.
  Retain explicit retry/Cancel and the existing successful selection path;
  the reused sentence lives in a dedicated sibling copy module.

### Seventh-pass review and deferred qualification

Eight reused GPT-6 Sol agents implemented the bounded slices. Three GPT-6
Astra reviewers inspected source and corrections. Source review is separate
from runtime qualification; no executable check was run.

- Saved Selection uses the existing predicted outcome, whose normalized-name
  matching agrees with the store's replacement rule. A full list still accepts
  a replacement name; editing a name clears obsolete submission feedback.
- Browser download status and its shared detail describe the requested action
  and ask the user to check arrival. Dirty-state precedence, actual disk-save
  wording and savepoints are unchanged. Synthetic download-link activation
  cannot establish that the browser saved a file.
- Shift-click on a mask thumbnail keeps the event inside that control and
  calls the existing undoable mask toggle by layer ID. Removing layer
  activation preserves selection and the current pixel/mask edit target;
  ordinary mask clicks and existing lock behavior remain unchanged.
- Color Range sampling failure leaves settings and dialog open, with the
  existing failure sentence shown as an inline alert. Retry and setting changes
  clear the prior error; session matching prevents stale errors on reopening.
  Failed readbacks are not cached. The successful applySelection call and
  selection/history path remain unchanged.
- Remote-only Cloud deletion awaits the same backend call in ConfirmDialog.
  Pending controls prevent a duplicate confirmation, and rejection retains the
  exact target with inline feedback. Source review found that always mounting
  ConfirmDialog retained a rejected attempt's error across Cancel and reopen;
  conditional mounting now gives each new confirmation fresh local state.
  Success may remove the remote card before the close continuation runs.
- Written-intention text and scope changes clear only local refusal feedback.
  Save/use dispatch, pending guards and draft retention are unchanged. Activity
  distinguishes idle/loading, unavailable and partial reads from ready-empty
  results. Review found that Series can report ready alongside unknown records;
  its caller maps that combination to partial without changing the controller.
  The adjacent host notice only claims shown saved reviews when any exist.
- Handoff clipboard completion requires the current request generation.
  New attempts, dismissal and unmount invalidate older UI feedback. This does
  not cancel an already-started clipboard write; text and download paths are
  unchanged.
- Deferred test expectations: `documentStats.test.ts` retains the old download
  label/detail; `LayersPanel.test.tsx` expects Shift-click to select pixels;
  `SyncControls.test.tsx` expects deletion failure on the card rather than in
  its retained confirmation. `tests/e2e/hosted-projects-sync.spec.ts` uses the
  custom `data-remote-delete-confirm` attribute removed by reuse of ConfirmDialog.
  These require intentional updates when testing resumes. Earlier-pass deferred
  expectations remain open; no test files were edited.
- Pointer/focus behavior, mask undo, capacity/replacement interaction, Color
  Range readback recovery, async clipboard timing, Cloud failure/retry and
  assistive-technology announcements remain unverified. Types, bundles and all
  repository gates are deferred. No real Cloud action was performed.

### Seventh-pass integration

| Slice | Integrated commits |
|---|---|
| Honest browser download status | `b069e0cd` |
| Revised Ask intention feedback | `cf414dcd` |
| Handoff clipboard dismissal | `c7ceaef3` |
| Saved Selection capacity | `d55f780d` |
| Color Range recovery and copy | `84961a16`, `38db25d1` |
| Mask toggle target preservation | `e958d3dd` |
| Cloud deletion retry confirmation | `66bb596a`, `414974e9` |
| Accurate Activity read states | `f5d4f440`, `6bbe53da`, `bdf601e9` |

All commits are local on `main`, with hooks disabled. No tests, builds, lint,
typechecking, browser checks or repository gates ran. No dependencies, budgets,
editor mutation contracts, consent/provider/Stop grants or Cloud policies
changed. No push or deployment occurred; the improvement loop remains active.

## Eighth pass — focused interaction and recovery review (2026-09-26)

The 18:59 PDT heartbeat starts from clean `main` at `f3ba4c5b`. All eight
attached worktrees are clean, with their prior product changes integrated.
Fresh `codex/ux15-pass8-<lane>` branches reuse those worktrees. GPT-6 Sol
agents inspect independent surfaces for one concrete, worthwhile finding each;
no finding is required when the remaining ideas would be speculative churn.

Discovery covers shell navigation, panel editing, secondary dialogs, Library
management, Agent intake and result controls, canvas interaction and color
tools. Implementation requires bounded ownership recorded here first. The root
owns shared documentation and serial integration. Source review is allowed;
tests, test edits, builds, lint, typechecking, browser sessions, gates and hooks
remain deferred. Data, undo, consent, Stop, provider and Cloud boundaries stay
in place. No push or deployment is authorized.

### Eighth-pass accepted ownership

- statusBar only: use the established usable-quad predicate and document-space
  layer bounds to label a perspective layer's actual bounds in its status
  readout. Preserve affine fallback, empty handling and editor transforms.
- NewGuideDialog, its dedicated copy and MenuBar's New Guide lifecycle only:
  show existing guide refusals inside the retained modal, clearing
  them when its inputs change or the dialog starts a new attempt. Preserve guide
  creation, history and the existing duplicate check.
- ProjectDetail title lifecycle only: bind asynchronous rename-failure feedback
  to its submitted project and current edit generation, preserving newer drafts
  and new project titles. Suppress the blur caused by Escape cancellation.
  Keep the existing store API and persistence ordering.
- VectorSection numeric style fields and its PropertiesPanel mount key:
  buffer angle, width and dash typing until blur/Enter, cancel with Escape,
  and reset drafts when the document/layer owner changes. Preserve the existing
  vector mutation path and explicit angle normalization.
- ToolOptionsBar custom gradient opacity only: use the shared numeric draft
  input so clearing or incomplete typing does not immediately make a stop
  transparent. Preserve stop identity, normalization and tool-option updates.
- InlineTextEditor only: enable pointer drag selection using existing shaped
  caret mapping and textarea selection. Keep one captured pointer, complete
  its lifecycle, and preserve IME, text mutations, undo and transformed mapping.
- Review inbox attention navigation: agentReviewInbox, AgentReviewInboxPanel,
  agentReviewInboxNavigation and AutomationWorkspaceHost carry the named job
  to the existing exact-target Jobs handoff. Keep attention distinct from critic
  notification consumption; preserve verification, recovery, focus return and
  all job decisions and execution authority.
- ReviewedProcedureWorkspace JSON editing only: invalidate pending file/read
  admission attempts when the user types or pastes a newer draft. Keep explicit
  review, versioned admission, leases, grants and execution unchanged.

### Eighth-pass review and deferred qualification

Eight reused GPT-6 Sol agents implemented the accepted slices. Three GPT-6
Astra reviewers inspected source and the resulting corrections. No executable
qualification ran, and no test file was edited.

- Perspective status requires a raster layer with a usable invertible quad.
  The established document-space bounds helper supplies an axis-aligned box
  explicitly labeled as perspective bounds. Absent or invalid quads retain
  the affine readout; geometry, rendering and undo are unchanged.
- New Guide returns its existing bounds, duplicate and failed-add refusal
  messages to an inline alert. Input events clear the error before numeric
  settlement; commits, orientation changes and dismissal also clear it.
  The same checked addGuide path, history and toasts remain.
- Project rename rejection requires the submitted project and edit generation
  still to be current before showing feedback or restoring the stored name.
  Typing, new submits, Escape, project switching and unmount invalidate old
  responses. Escape suppresses its immediate blur submission. Store write
  ordering is unchanged: an earlier successful rename can still settle after
  a later local cancel; this slice does not serialize or cancel persistence.
- Vector angle, stroke width and dash drafts settle through existing mutation
  callbacks. Document/layer keys reset drafts when their owner changes. Angle
  retains modulo-360 normalization without input bounds; width and dash now
  enforce their previously advertised 0–512 bounds on typed commits. Review
  found that rounded value props falsely suppressed edits to fractional model
  values, so all three fields now receive and display exact model values.
- Custom gradient opacity preserves stop IDs and the same tool-options update
  path. Typed preview updates occur at commit. Source review found Radix's
  capture-phase dismissal could preempt draft Escape, so the popover now uses
  the shared active-draft Escape guard. Its value is the exact percentage,
  avoiding the same rounded equality issue. Arbitrary stored fractions may
  display additional decimals; native spinner behavior remains unqualified.
- Editing procedure JSON synchronously advances the existing admission
  generation. Pending file reads, envelope/policy admission and failure
  reporting retain their existing current-attempt checks. Only stale local
  failed-state feedback is cleared; leases, grants and execution are unchanged.
- Review attention rows carry the exact job ID through a distinct opener to
  the existing verified Jobs handoff. The host retains request source with
  its nonce, so resolving an attention request does not consume a critic
  notification. Existing missing/unverified recovery and focus return remain.
- Inline text pointer drags reuse shaped caret hit testing and the host's
  source-coordinate mapping. A single primary left pointer owns capture;
  move/up update native and visual selection, including backward direction.
  Matching up/cancel/lost capture ends the drag. Composition guards and parent
  event isolation retain text-input and canvas boundaries. Text mutations,
  history and keyboard callbacks are unchanged.
- Deferred expectations: `PropertiesPanel.vectorAnchors.test.tsx` expects
  immediate change rather than blur/Enter; `ProjectDetail.test.ts` source
  assertions expect the old unguarded rename refusal reset. The attention
  fixtures in `agentReviewInboxChannel.test.ts`, `agentReviewInbox.test.ts`,
  `AgentReviewInboxPanel.test.tsx` and `agentReviewInboxNavigation.test.ts`
  omit the now-required job ID, and the panel's event assertion expects the
  old generic opener. Update these intentionally when testing resumes.
- New coverage remains deferred for usable/invalid quad status, fractional
  numeric commits and owner changes, Escape-before-popover dismissal, New
  Guide refusal announcements, delayed rename/import races, exact attention
  navigation and critic-notice isolation, and forward/backward/outside/cancel
  pointer text selection. Touch, IME, native focus, rendered geometry, type
  safety, emitted bundles and repository gates remain unverified. Earlier-pass
  deferred expectations remain open.

### Eighth-pass integration

| Slice | Integrated commits |
|---|---|
| Perspective status bounds | `cb56c134` |
| New Guide inline refusals | `16d94fc0` |
| Project title draft protection | `3e546fe0` |
| Procedure JSON draft protection | `e2867a4b` |
| Exact Review attention job | `54298680` |
| Vector numeric drafts and exact values | `71a82a5e`, `601a997a` |
| Custom gradient opacity drafts and corrections | `ea495413`, `289576a7`, `53d92e00` |
| Inline text pointer selection | `ff71e295` |

All commits are local on `main`, with hooks disabled. No tests, builds, lint,
typechecking, browser checks or repository gates ran. No dependencies, budgets,
editor mutation contracts, consent/provider/Stop grants or Cloud policies
changed. No push or deployment occurred; the improvement loop remains active.

## Ninth pass — continued interaction review (2026-09-26)

The 19:19 PDT heartbeat starts from clean `main` at `85bfbf04`. The eight
attached worktrees are clean and prior product changes are integrated. Fresh
`codex/ux15-pass9-<lane>` branches reuse them. Eight GPT-6 Sol agents inspect
independent surfaces for at most one worthwhile source-backed finding each;
there is no quota when remaining ideas are speculative.

The root records accepted ownership before implementation, owns shared docs
and integrates serially after independent source review. All tests, test edits,
builds, lint, typechecking, browser sessions, gates and hooks remain deferred.
Data, undo, accessibility, consent, Stop, provider and Cloud boundaries stay
in place. No push or deployment is authorized.

### Ninth-pass accepted ownership

- Project card and Project Detail folder-drop entrypoints, plus folderScanCopy:
  report rejected source resolution/scans before ingest begins. Preserve
  successful ingest, existing partial-import policy, data and permissions.
- DemonstrationHistoryPanel only: reserve the no-edit instruction for an
  empty History without a refusal. Keep recovery/refusal routing and decisions.
- ProcedureSkillLibraryPanel only: bind asynchronous Load for Review results
  to their current version/parameter choice; invalidate obsolete attempts and
  feedback without changing instantiation, admission or execution gates.
- EditorHandoffFallbackDialog only: stack and wrap its footer at narrow widths
  so the file summary and all existing actions stay reachable.
- ProjectHub and its CanvasView activation callback only: close Continue
  editing after the exact requested tab is active. Guard superseded requests
  and dismissal/reopen, preserving tab-switch refusal and document boundaries.
- ToolOptionsBar Position X/Y only: buffer typed layer offsets until blur/Enter
  with Escape cancellation and document/layer ownership. Retain setLayerOffset.
- AnnotationOverlay only: separate a moved pin gesture from its following click
  so dragging does not open its editor. Preserve tap/keyboard opening, saved
  coordinates, onMove and history.
- PropertiesPanel font Size only: use an exact numeric draft keyed by document
  and layer; preserve advertised bounds and the existing text update callback.
  Keep the enclosing text-content draft lifecycle intact.

### Ninth-pass review and deferred qualification

Eight reused GPT-6 Sol agents implemented the accepted slices. Three GPT-6
Astra reviewers inspected source and corrections. No executable qualification
ran, and no tests were edited.

- Continue editing awaits the existing tab switch and compares the exact
  requested tab against the authoritative active-tab getter. Only a successful
  current request closes the Hub; newer clicks, dismissal and unmount revoke
  older completions. Refused or rejected activation leaves the Hub available.
  Current-tab Continue still returns to the editor. Tab switching, rollback,
  persistence and document authority remain unchanged.
- Layer Position X/Y and text Size use exact model values with the shared
  numeric draft primitive. Blur/Enter settles finite changes and Escape cancels.
  Document/layer keys discard obsolete drafts. Position retains the existing
  integer-rounding, lock and history path; Size enforces its advertised 6–400
  bounds through the same text mutation callback. The enclosing text-content
  editor is not remounted. Typed canvas previews now update at settlement.
- Project-card drop catches directory enumeration failure before ingest;
  detail-pane drop uses the source-resolution rejection callback separately
  from its existing ingest path. Both show the same actionable copy. Scanning,
  caps, permissions, file fallback and partial-import policy remain unchanged;
  an unreadable child still stops the batch before ingest.
- The handoff fallback footer stacks its summary below the small breakpoint
  and wraps its action group, preserving order, callbacks, target sizes and
  sticky placement. Rendered phone/zoom geometry remains unqualified.
- Follow This Edit suppresses the no-edit instruction when History has a
  refusal. It only deduplicates a review refusal with the same origin and
  reason, so a distinct History recovery failure remains visible. Empty
  History without refusal, selection locks and review/Stop decisions remain.
- Skill Load for Review captures a generation before asynchronous instantiation.
  Version/parameter edits, new loads, deletion intent, selected save results,
  selected-record replacement and unmount revoke earlier results before local
  feedback or review admission. Invalid percent drafts remain editable and
  retryable. Instantiation, role bindings, leases and execution are unchanged.
- Annotation dragging records movement of at least 4 CSS pixels and suppresses
  only its following pointer click; taps and keyboard activation still open the
  editor. Review found offscreen pin removal could strand the new drag guard.
  Layout cleanup now clears/releases capture when the pin becomes unrenderable
  or disappears, and unmount cleanup handles the whole overlay. Normal up
  retains click suppression; cancel/lost capture and the next press clear it.
  onMove coordinates, annotation storage and history are unchanged.
- Deferred expectation: `ToolOptionsBar.test.tsx` has a transform geometry case
  that expects Position X/Y writes immediately after change; it needs explicit
  blur/Enter settlement. ProjectHub's search/landing/Ask fixtures use generic
  onActivateTab mocks and need the new Promise<boolean> contract for activation
  coverage. No existing font Size interaction assertion was found in the
  targeted panel sources. Earlier-pass deferred expectations remain open.
- New coverage remains deferred for exact/refused/superseded Continue requests,
  numeric draft ownership and single-undo settlement, rejected folder scans,
  phone/zoom action wrapping, History refusal versus empty/review failures,
  delayed skill instantiation after choice changes, and annotation tap/drag/
  keyboard/cancel/offscreen lifetimes. Native pointer capture, touch, IME,
  focus, file API behavior, types, bundles and all repository gates remain
  unverified. No real provider or Cloud operation was performed.

### Ninth-pass integration

| Slice | Integrated commits |
|---|---|
| Layer Position drafts | `db1c6690` |
| History refusal presentation | `8fc14b2d` |
| Narrow handoff footer | `3cfaab98` |
| Text Size drafts | `343e3751` |
| Folder-drop failure feedback | `76d024cb` |
| Current skill-load intent | `ec3e4357` |
| Exact Continue activation | `f448a680` |
| Annotation drag/click and capture lifetime | `251c28df`, `94b61e8c` |

All commits are local on `main`, with hooks disabled. No tests, builds, lint,
typechecking, browser checks or repository gates ran. No dependencies, budgets,
editor mutation contracts, consent/provider/Stop grants or Cloud policies
changed. No push or deployment occurred; the improvement loop remains active.

## Tenth pass — continued workflow review (2026-09-26)

The 19:39 PDT heartbeat starts from clean `main` at `c651b4cc`. The eight
attached worktrees are clean and their prior product work is integrated.
Fresh `codex/ux15-pass10-<lane>` branches reuse them. Existing GPT-6 Sol agents
inspect independent surfaces for at most one worthwhile finding each; a lane
may close without changes rather than manufacture work.

The root records accepted ownership before editing and integrates serially
after independent source review. Tests, test edits, builds, lint, typechecking,
browser sessions, gates and hooks remain deferred. Data, undo, accessibility,
consent, Stop, provider and Cloud boundaries remain in place. No push or
deployment is authorized.

### Tenth-pass accepted ownership

- CanvasView's ProjectHub call only: pass the existing active tab ID so the
  Continue strip can render its current-document badge and aria-current state.
  Preserve activation and all document state.
- ProjectDetail, ProjectArchiveResultDialog and projectDetailCopy: describe
  complete and partial archive downloads as requests. Retain prepared partial
  archive results until intentional dismissal, with in-dialog request status and a
  deliberate retry action. Preserve archive bytes, filenames and download calls.
- AgentRunHistoryPanel and dedicated compare copy: distinguish comparison
  checkboxes by current list position and bounded goal/outcome context as well
  as relative completion time. Preserve comparison identity and evidence.
- PhotoActionDialog only: give Reset the shared touch target and wrap its
  explanatory row at narrow widths; keep reset/apply values and history intact.
- ToolOptionsBar BrushTipPicker only: guard delayed decode/import activation
  with the latest selection intent and current custom-tip membership, preventing
  an obsolete result from selecting or recaching a deleted tip.
- PropertiesPanel effect deletion only: restore focus from the focused Delete
  button to a surviving effect or existing Add control after removal, guarded
  by document/layer identity and intervening focus intent. Keep deletion/undo.
- AgentBriefAttachmentStrip and its existing outcome-choice copy module:
  refresh finished outcomes on deliberate chooser opening and ignore obsolete
  reads. Preserve attachment facts and existing goal/receipt sharing exclusions.
- PerfHud only: scope benchmark results and pending timer publication to the
  current document and resource bridge. Preserve measurement implementation
  and expose no new execution authority.

### Tenth-pass review and deferred qualification

Eight reused GPT-6 Sol agents implemented the accepted slices. Three GPT-6
Astra reviewers inspected source and corrections before serial integration.
No executable qualification ran, and no tests were edited.

- CanvasView supplies its subscribed active tab ID to ProjectHub. The existing
  Continue strip can now mark the exact current document visually and with
  aria-current. Tab activation and document state are unchanged.
- Complete project archive feedback reports a browser download request.
  Partial archives retain the exact prepared bytes after a request, show
  inline status, and offer Download Again. A synchronous request failure
  offers Retry Download. Close, Escape, outside dismissal and project changes
  release the retained result. Project and attempt identity prevent an older
  build from reopening a dialog or clearing a newer build's busy state.
  Review caught a required-prop mismatch in the shared import-result caller
  and an unnecessary Escape restriction. The status prop now defaults to
  ready, and ordinary dialog dismissal remains available. Archive construction,
  exclusions, filename rules and download transport remain unchanged. Browser
  APIs still cannot confirm a save; an explicit retry may create a duplicate.
- Stored-run comparison checkboxes include their position within the rendered
  list, status, bounded goal preview and relative completion time. This keeps
  names distinct when runs share the same time bucket. Selection stays keyed
  by stored ID, with the existing two-run limit and comparison evidence.
- Photo Action Reset uses the shared action height, and its explanation can
  wrap above the control. Reset and Apply retain their values and History path.
- Brush-tip decode completion requires the latest selection intent and the
  same stored custom-tip record. New choices, delete intent, tool changes and
  unmount invalidate pending activation. Requested imports may still finish
  saving to the local library, but only the latest intent selects the imported
  tip. Existing bitmap cleanup and library persistence are unchanged.
- Deleting an effect from its focused Delete button restores focus to an
  adjacent surviving Select control, or Add when none remain. Restoration
  requires the same document/layer and confirmed removal, and yields when
  another control takes focus. Store selection reconciliation and undo remain
  unchanged; the focused adjacent row can differ from the selected survivor.
- Browse Finished Outcomes starts a fresh local History read each time it
  opens. Closing, reopening, document/store changes and unmount invalidate
  stale results. Loading and unavailable states remain distinct from empty
  History. The unchanged unavailable sentence lives in the existing copy
  module. Worked-example payloads still exclude earlier goals and receipts.
- Performance HUD results and pending measurement timers belong to the exact
  document and resource bridge. Owner changes clear results and cancel pending
  timers; a delayed callback checks ownership before measuring and publishing.
  Copy checks the same owner. Review found that an A→B→A switch or HUD reopen
  could admit old clipboard feedback, so a local lifecycle/copy generation now
  suppresses it. Measurement implementation and the 16ms deferral are unchanged.
  No benchmark was run. A result remains the last measurement within the same
  document session; later edits do not automatically trigger another benchmark.
- Deferred expectation: `AgentRunHistoryPanel.compare.test.tsx` still asserts
  the earlier time-only checkbox names. Update those exact-label expectations
  when testing is authorized. Earlier-pass deferred expectations remain open.
- Deferred coverage includes the Current badge and accessibility state, shared
  archive import/export callers, failed/repeated download requests and dismissal,
  project-switch build races, duplicate comparison times, phone/zoom Reset
  layout, delayed tip decode/import/delete ordering, keyboard/pointer effect
  deletion and owner changes, reopened History after a finished run, and HUD
  timer/copy cancellation across owner changes or reopen. Native focus, touch,
  clipboard and file APIs, type safety, bundles and all repository gates remain
  unverified. No provider or Cloud operation was performed.

### Tenth-pass integration

| Slice | Integrated commits |
|---|---|
| Hub current document | `7889fbb8` |
| Touch-friendly filter Reset | `b2a0e543` |
| Distinct stored-run comparison names | `a65c3a63` |
| Refreshed finished outcomes and copy ownership | `5058990e`, `c4e7f8ed` |
| Current brush-tip choice | `aab0688e` |
| Effect deletion focus | `72fd1f09` |
| Performance HUD ownership and copy correction | `e53a35bf`, `9278de0d` |
| Retained partial archive and shared-dialog corrections | `926cf00e`, `548f3bf9` |

All commits are local on `main`, with hooks disabled. No tests, builds, lint,
typechecking, browser checks, benchmarks or repository gates ran. No dependencies,
budgets, editor mutation contracts, consent/provider/Stop grants or Cloud policies
changed. No push or deployment occurred; the improvement loop remains active.

## Eleventh pass — continued interaction review (2026-09-26)

The 19:59 PDT heartbeat starts from clean `main` at `9e200731`. All eight
attached worktrees are clean and their prior changes have been integrated.
Fresh `codex/ux15-pass11-<lane>` branches reuse them for independent GPT-6 Sol
source discovery. Each lane may propose at most one concrete, worthwhile
improvement; closing without a change is preferable to speculative churn.

The root records accepted ownership before implementation and owns shared
documentation and serial integration. Independent GPT-6 source review follows
implementation. No tests, test edits, builds, lint, typechecking, browser checks,
benchmarks, gates or hooks are authorized. Preserve document data, undo,
accessibility, consent, Stop, provider and Cloud boundaries. No push or
deployment is authorized.

### Eleventh-pass accepted ownership

- ShortcutsDialog only: return focus to the persistent search input when either
  clear-search control removes itself. Preserve filtering and modal dismissal.
- NavigatorPanel only: refresh and guard the cached thumbnail by document ID
  as well as revision and resource bridge. Preserve existing capture, pan and zoom.
- ProjectDetail only: await the existing Remove Document operation so rejection
  retains the exact confirmation target and inline retry. Reset errors on dismissal.
- TextLayerDialog only: enlarge Bold and Italic targets for coarse pointers while
  preserving desktop size, pressed state and text creation behavior.
- AgentRunHistoryPanel only: allow only the latest History read to publish,
  preserving Refresh, stored records, comparison and replay behavior.
- GoalComposer's helper disclosure only: refresh recent goals when deliberately
  opened, with obsolete-read guards and initial-only first-run auto-open behavior.
  Preserve the draft, choice ordering and sharing/consent boundaries.
- TransientCanvasMarksOverlay only: retire interrupted press-audition state
  without changing normal first-tap audition, review or activation authority.
- ColorPanel's SavedColorGrid only: restore focus after removal from its focused
  action to a surviving adjacent control or the existing palette Undo action.
  Preserve saved colors, undo receipts and deliberate focus elsewhere.

### Eleventh-pass review and deferred qualification

Eight reused GPT-6 Sol agents implemented the accepted slices, with three
GPT-6 Astra agents providing independent source review. The root integrated
each slice serially with hooks disabled. No executable checks ran and no tests
were edited.

- Both Keyboard Shortcuts clear controls focus the persistent search input
  before resetting the query and removing the clicked button. Filtering and
  modal dismissal are unchanged.
- Navigator's thumbnail records its document ID and resource bridge. A layout
  effect clears a previous owner's thumbnail before paint, and the capture
  effect includes document ID even when revisions and dimensions match.
  Scheduled capture checks ownership before and after sampling. Source review
  traced capture through the current document and the compositor's own ID-aware
  cache. Pan, zoom, document pixels and History remain unchanged.
- Remove Document returns the existing storage promise to ConfirmDialog.
  Rejection retains the exact target and inline error; fulfillment follows the
  existing close path. Conditional keyed mounting clears errors after dismissal,
  and project changes clear old targets before paint. The store's resolved
  missing/no-op behavior remains a completion-contract limitation; this change
  adds rejection recovery without changing deletion, snapshot or Cloud semantics.
- Add Text Layer Bold and Italic retain their 28px desktop size and gain a
  44px minimum target for coarse pointers. Existing wrapping, pressed state,
  labels, tooltips and creation callbacks remain in place.
- Agent Run History reads capture a generation and store identity. Only the
  latest mounted read can publish listed, unavailable or rejected outcomes.
  Refresh and Retry remain available. Older reads still execute but cannot
  replace the view; a latest read that never settles still leaves loading.
  Stored data, selected IDs, comparison and replay are unchanged.
- Starters & Recent Goals refreshes local History on later openings. Initial
  loading alone can request the session's first-run auto-open, which skips a
  duplicate read. Close, store changes and unmount invalidate obsolete reads;
  unavailable results clear stale recent choices. Review caught the optional
  uncontrolled mode bypassing the new handlers. Local fallback open state now
  routes both modes through the same guarded disclosure. Goal drafts, four-item
  deduplication/order, IME and provider-sharing behavior remain unchanged.
- Transient canvas pins retire press-audition state on a new press, cancellation
  or departure while pressed. An interrupted pointer click is suppressed, while
  a keyboard activation remains available. Normal first-tap focus followed by
  click still auditions without activating. Review found implicit touch/pen
  capture could hide an outside-and-back gesture from pointerleave and pointerup;
  held pointermove now checks bounds before hover handling. No display-only
  audition is promoted to mutation or review authority.
- Saved palette removal records focus intent only when its Remove button is
  focused and the existing mutation receipt confirms eviction. After actual
  removal, focus moves to the next, previous or other surviving Remove control,
  then Undo if the palette is empty. Another focused control cancels the
  handoff. Pointer removal without focused-button ownership schedules none.
  Saved colors, undo receipts and swatch actions are unchanged.
- Deferred coverage includes both shortcut clear paths, same-revision tab
  thumbnails and rapid owner changes, removal rejection/retry/dismissal/project
  changes, coarse-pointer text-style layout, out-of-order History reads and
  store replacement, controlled/uncontrolled goal disclosure reopening and
  first-run behavior, canceled/off-target pin presses under implicit capture,
  first-tap versus keyboard activation, and palette focus after first/middle/last
  removal or unrelated focus changes. Failure-toast and disclosure interaction
  expectations should be reviewed when testing resumes; no test files changed.
  Earlier-pass deferred expectations remain open. Native focus, touch/pen event
  ordering, GPU capture, storage failure behavior, types, bundles and repository
  gates remain unverified. No provider or Cloud operation was performed.

### Eleventh-pass integration

| Slice | Integrated commits |
|---|---|
| Shortcut search focus | `e48d313c` |
| Touch text styles | `7ca599db` |
| Current History read | `182f4880` |
| Document removal retry | `ab2081f1` |
| Current Navigator thumbnail | `1784ae00` |
| Saved palette focus | `cf5d1978`, `476fb149` |
| Interrupted pin presses and capture correction | `4f4e2e6a`, `3b18686a` |
| Recent-goal refresh and optional disclosure mode | `c9366812`, `aadb93c3` |

All commits are local on `main`, with hooks disabled. No tests, builds, lint,
typechecking, browser checks, benchmarks or repository gates ran. No dependencies,
budgets, editor mutation contracts, consent/provider/Stop grants or Cloud policies
changed. No push or deployment occurred; the improvement loop remains active.

## Twelfth pass — continued workflow review (2026-09-26)

The 20:19 PDT heartbeat starts from clean `main` at `60f5f125`. All eight
attached worktrees are clean and their prior product work is integrated.
Fresh `codex/ux15-pass12-<lane>` branches reuse them. GPT-6 Sol agents inspect
independent surfaces for at most one source-confirmed issue each, prioritizing
incorrect behavior or blocked workflows. There is no quota for changes.

The root records accepted scope before editing, owns shared documentation and
integrates serially after independent GPT-6 source review. Tests, test edits,
builds, lint, typechecking, browser checks, benchmarks, gates and hooks remain
deferred. Data, undo, accessibility, consent, Stop, provider and Cloud boundaries
remain in place. No push or deployment is authorized.

### Twelfth-pass accepted ownership

- MenuBar's Help items only: declare the existing Keyboard Shortcuts and About
  dialogs so the shared opener-restoration path handles them.
- ProjectsSection and an optional Cancel-disabled prop in dialogLayout only:
  keep New Project's pending write and its dialog lifecycle consistent, with
  existing success navigation and retained failure input.
- AgentRunHistoryPanel, RunHistoryDisclosure, AgentRunHistoryRegion and a small
  outcome-copy helper: report whether Use as New Goal drafted, queued or refused
  the request, using the existing execution paths and guarded async feedback.
- ColorPanel's saturation/value and hue drag starts only: require primary
  input before capture or color changes. Preserve normal drag and keyboard paths.
- NotificationCenter only: let its own panel or trigger handle Escape, respecting
  prior handling and focus in another surface. Keep its existing close/focus path.
- ProcedureRoleBindingsV2 and ReviewedProcedureWorkspaceV3 role presentation:
  treat only own selection properties as selected values, so legal imported
  prototype-named roles start unselected. Preserve parsing and binding authority.
- PropertiesPanel and effect preset copy/meta: use the store's existing supported
  node predicate for Save Look availability and counts, explain excluded effects,
  and prevent a changed document/layer target from being saved through an old dialog.
  Preserve preset serialization and the existing LUT exclusion.

The editor-dialog lane closes without edits: source review found no additional
blocked workflow strong enough to justify a change in its inspected surfaces.

### Twelfth-pass review and deferred qualification

Eight reused GPT-6 Sol agents inspected independent surfaces; seven implemented
accepted changes and the dialog lane closed without edits. Three GPT-6 Astra
reviewers inspected source and corrections before serial integration. No tests
or executable checks ran, and no test files were edited.

- Keyboard Shortcuts and About in Help now declare their existing dialog
  behavior, enabling the shared remembered-opener focus path. Their callbacks,
  shortcut and command IDs are unchanged. Both titles were already classified
  as requiring input, so derived automation metadata remains unchanged.
- Color spectrum saturation/value and hue controls reject nonprimary pointers
  and buttons before preventing default, capturing or changing color. Existing
  primary dragging, cancellation, keyboard control and recent-color commits
  retain their existing paths.
- New Project cannot be dismissed by Cancel, close, Escape or outside click
  while its storage write is pending. Existing duplicate-submit prevention,
  Creating status, success navigation and retained failure input remain.
  DialogButtons gains an optional Cancel-disabled prop that defaults to false.
  This does not cancel an IndexedDB write: external unmount can still leave
  the existing create-and-select continuation running. A pending write retains
  the modal until it resolves or rejects; storage timeout policy is unchanged.
- Notification History respects an already-handled Escape and handles Escape
  only when its panel or bell owns the event or focus. Closing its own surface
  still restores the bell. A recovery-opened dialog or control elsewhere keeps
  its own Escape path. Outside-click handling and modal primitives are unchanged.
- V2 role validation and selection display, plus the V3 select value, read only
  own properties of selection records. A valid role named constructor therefore
  starts unset instead of inheriting a function from an empty object. Candidate
  selection, parsers, binding checks and execution authority are unchanged.
- Use as New Goal now awaits a typed drafted, queued or refused result from
  the existing caller and uses truthful feedback for that outcome. Undefined,
  unrecognized or rejected callback results are unconfirmed. Mounted state,
  selected-run ID and action generation suppress obsolete feedback; opening
  Replay also invalidates a pending result. The existing enqueue payload,
  checkpoint notice, unlocked goal update and focus are unchanged. Review
  corrected queued copy to describe a completed enqueue because the pump may
  already have promoted the brief by the time the callback returns.
- Save Look uses the store's existing supported-node predicate for availability
  and counts. A LUT-only stack explains why it cannot be saved, and mixed stacks
  state the actual saved count and exclusions. The dialog belongs to its opening
  document/layer and rechecks the live owner on submit. A same-owner stack with
  no supported nodes disables Save. Review found that native groups can carry
  effects but the store refuses group presets; the action now explains that
  restriction, and opening, rendering and submission all honor it. Preset
  serialization, local LUT bytes and the existing exclusion remain unchanged.
- Deferred test expectation: ColorPanel's synthetic pointer helper creates a
  MouseEvent and supplies pointerId but no isPrimary. Existing successful-drag
  cases need a primary pointer when testing is authorized; add secondary-button
  and nonprimary-pointer refusal coverage. Run History's void callback mocks
  must return explicit presentation outcomes, and its panel/region assertions
  should cover all outcomes using copy constants, including late completions.
- Deferred coverage also includes both Help dialog focus returns, New Project
  pending dismissal and failure recovery, notification Escape after focus moves
  or a recovery dialog opens, legal prototype-named roles before/after selection,
  LUT-only/mixed/group Save Look availability and counts, owner changes, and
  same-owner stacks losing supported nodes. Earlier-pass deferred expectations
  remain open. Native focus, touch/pen input, modal propagation, storage and
  preset persistence, type safety, bundles and repository gates remain unverified.
  No real provider or Cloud operation was performed.

### Twelfth-pass integration

| Slice | Integrated commits |
|---|---|
| Help dialog opener restoration | `aff51974` |
| Primary color-spectrum input | `906ecdf6` |
| Pending New Project dialog | `80f81f8a` |
| Notification History Escape ownership | `2d1e92a7` |
| Own-property procedure role presentation | `74c27a2c` |
| Factual stored-goal outcome and copy correction | `0ae2792b`, `c21d0e04` |
| Supported Save Look counts and group correction | `76a0c94f`, `bb64c934` |

All commits are local on `main`, with hooks disabled. No tests, builds, lint,
typechecking, browser checks, benchmarks or repository gates ran. No dependencies,
budgets, editor mutation contracts, consent/provider/Stop grants or Cloud policies
changed. No push or deployment occurred; the improvement loop remains active.

## Thirteenth pass — continued workflow review (2026-09-26)

The 20:39 PDT heartbeat starts from clean `main` at `d865ef71`. All eight
attached worktrees are clean and prior changes are integrated. Seven worktrees
are reused on fresh `codex/ux15-pass13-<lane>` branches for GPT-6 Sol source
discovery. The dialog lane remains idle after its prior review found no further
worthwhile change. Each active lane may report one concrete issue or none.

The root records accepted ownership before editing, keeps shared documentation
and integrates serially after independent GPT-6 source review. Tests, test edits,
builds, lint, typechecking, browser checks, benchmarks, gates and hooks remain
deferred. Preserve data, undo, accessibility, consent, Stop, provider and Cloud
boundaries. No push or deployment is authorized.

### Thirteenth-pass accepted ownership

- NavigatorPanel minimap pointer start only: require a primary pointer and
  primary button before recentering or capture, preserving viewport math.
- ProjectDetail Add Current only: reserve the request before capacity assessment,
  prevent duplicate saves, and discard obsolete preflight/fallback results while
  preserving existing snapshot persistence and explicit flattened consent.
- Canvas image-paste listener only: respect already-handled paste, editable
  targets and automation targets using existing helpers. Preserve normal image I/O.
- LayersPanel and MenuBar Fit Layer handlers only: use existing transformed
  document-space bounds, matching Navigator's framing path.
- ProcedureSkillLibraryPanel only: preserve newer version/input intent while
  an earlier Save New Version finishes. Keep durable writes and reviewed admission.
- AutomationCurrentRun and sibling copy only: identify a cached job as last known
  state when refresh fails, preserving status values, controls and job storage.

The navigation lane closes without edits after source review found no further
issue strong enough to justify a change. The dialog lane remains idle.

### Thirteenth-pass review and deferred qualification

Seven reused GPT-6 Sol agents inspected independent surfaces; six implemented
accepted changes and the navigation lane closed without edits. Three GPT-6
Astra reviewers inspected source and the Navigator correction before serial
integration. No tests or executable checks ran, and no test files were edited.

- LayersPanel and MenuBar Fit Layer now use the existing layerDocumentBounds
  helper, matching Navigator for rotated and perspective layers. Existing
  document clipping, empty-intersection refusal, margins, zoom limits and
  group exclusions remain; only viewport state changes.
- Canvas image paste yields before reading clipboard files when the event is
  already handled, or its target belongs to an existing editable or automation
  boundary. Image extraction, open/place routing, errors and listener cleanup
  retain their paths. The suggested Hub guard was excluded because Hub paste
  may intentionally open an image; Hub routing remains unchanged.
- Current Batch Treatment identifies cached status and progress as last known
  values when Jobs refresh fails. A status notice points to Open Jobs and
  Refresh Jobs. Recorded job values, controls, polling and terminal status are
  unchanged; a successful refresh clears the existing error and this notice.
- Navigator minimap starts require primary input and button zero. Review found
  that browsers can implicitly capture a rejected second touch, so movement
  must also match the explicitly admitted pointer ID. Pointer up, cancel and
  lost capture clear only that identity; a captured admitted gesture cannot be
  replaced. Initial click recentering survives optional capture failure.
- Skill saves capture the save generation, procedure object and selected
  artifact identity. New saves, slug/parameter edits, selection changes, Load
  for Review, deletion, procedure replacement and unmount suppress stale UI
  completion. Durable writes still finish. Assignments reset only when the
  skill ID, version or artifact digest changes; same-content hydration keeps
  parameter values and percent drafts. The digest covers procedure source and
  parameter declarations, and stored records are checked during listing.
  Instantiation, review admission and execution authority are unchanged.
- Add Current reserves its request before asynchronous capacity assessment,
  retaining it through editable capture. Obsolete assessments cannot save or
  release a newer request after project/document identity or revision changes.
  Busy controls use the existing project-action explanation. A started capture
  still follows the existing store path and may finish for its original project
  after navigation. The flattened decision uses the existing modal to own
  consent instead of retaining the request reservation; source review found no
  ordinary duplicate trigger while that modal is open. Cancel clears the
  decision, and confirmation checks project, document object and revision.
  Confirmation still closes before capture; a failure uses the existing toast
  and an explicit retry through Add Current.
- Deferred test expectation: Navigator's synthetic pointer starts currently
  omit isPrimary. Successful interactions need explicit primary pointer data;
  add rejected-secondary implicit-capture moves and matching up/cancel/lost-
  capture assertions when testing is authorized. Test files remain untouched.
- Deferred coverage also includes transformed Fit Layer entrypoint parity and
  off-document bounds; native paste targeting and prior handling; stale/fresh
  cached-job notices; slow/out-of-order skill saves, rehydration, changed digests,
  procedure changes and unmount; rapid Add Current clicks, delayed capacity,
  context changes, flattened decisions, storage failures and busy recovery.
  Earlier deferred expectations remain open. Native pointer/focus behavior,
  React timing, storage, type safety, bundles and repository gates remain
  unverified. No real provider or Cloud operation was performed.

### Thirteenth-pass integration

| Slice | Integrated commits |
|---|---|
| Transformed Fit Layer entrypoints | `f681227f` |
| Image paste target boundaries | `fcb07b46` |
| Last-known Current Batch status | `4e921bef` |
| Primary Navigator input and admitted-pointer correction | `fc08d669`, `d28ea426` |
| Pending skill saves and stable parameter drafts | `d3b5d244` |
| Add Current capacity reservation and context checks | `ea8ac2e4` |

All commits are local on `main`, with hooks disabled. No tests, builds, lint,
typechecking, browser checks, benchmarks or repository gates ran. No dependencies,
budgets, editor mutation contracts, consent/provider/Stop grants or Cloud policies
changed. No push or deployment occurred; the improvement loop remains active.

## Fourteenth pass — focused workflow review (2026-09-26)

The 20:59 PDT heartbeat starts from clean `main` at `def77b29`. All eight
attached worktrees are clean, and prior accepted changes are integrated. Six
reused GPT-6 Sol lanes inspect panels, projects, Agent intake, Agent outcomes,
canvas controls and color/layers from fresh `codex/ux15-pass14-<lane>` branches.
Navigation and dialogs remain idle after their recent no-change reviews.

Discovery is source-only and may close without an edit. The root records
bounded ownership before implementation, owns shared documentation and integrates
serially after independent GPT-6 source review. No tests, test edits, builds,
lint, typechecking, browser checks, benchmarks, gates or hooks are authorized.
Data, undo, accessibility, consent, Stop, provider and Cloud boundaries remain.
No push or deployment is authorized.

### Fourteenth-pass accepted ownership

- AgentRunHistoryPanel only: expose the existing confirmed Clear All Stored
  Runs action when the ready list contains unreadable records but no readable
  entries. Preserve its existing confirmation, deletion path and empty-list state.
- ColorPanel only: bind delayed Pick/Paste results to the initiating target and
  input intent; discard obsolete completion after newer target/input/color
  changes. Preserve current completion, normalization and color history paths.
- CropActionStrip only: make the advertised Enter/Escape crop actions work
  from its geometry fields through existing callbacks, respecting composition,
  prior handling and invalid numeric input. Preserve geometry and history logic.
- HistoryPanel only: retain access to Clear filters when history commands are
  removed but the remaining baseline row still matches an active filter.
- ProjectDetail and folderScanCopy only: reserve a single import owner before
  asynchronous picker/scan preparation, expose preparing status and Stop, and
  discard obsolete results after cancellation or project change. Preserve scan
  limits, file permissions, persistence and existing file-boundary cancellation.

Agent intake closes without edits. Replacing an Ask local reference clears the
previous resource before admission, so a refused replacement loses the earlier
reference. Full failure-preserving replacement was deferred after tracing
referenceResources, referenceAdmission, both host consumers and ADR 0078: each
source and decoded image is capped at 8 MiB, and replacement releases the sole
admitted resource. Retaining it during another decode could double decoded
residency. A shared resource-policy change requires a separate design and
qualification; this pass does not widen that contract or add a partial workaround.

### Fourteenth-pass review and deferred qualification

Six reused GPT-6 Sol agents inspected independent surfaces; five implemented
accepted changes and Agent intake closed with a deferred resource-policy
finding. Navigation and dialogs remained idle. Three GPT-6 Astra reviewers
inspected source and corrections before serial integration. No tests or
executable checks ran, and no test files were edited.

- Stored Run History offers the existing Clear All Stored Runs action for a
  ready list containing readable or unreadable rows. Empty, unavailable,
  loading and detail states retain their previous behavior. The confirmation
  defaults to Keep Stored Runs; deletion, failure recovery and heading focus
  retain their existing paths. No storage or receipt data contract changes.
- Crop geometry fields handle unmodified Enter and Escape locally, respecting
  composition, prior handling and repeated keys. Escape calls the existing
  cancel callback. Enter requires a nonempty finite value without badInput;
  accepted finite values already pass through preview rounding and clamping.
  Existing Apply/Cancel buttons, global keys and checked crop mutation remain.
- Clear history filters remains reachable after clearing all commands if a
  File filter or search still matches the baseline row. Kind chips stay hidden
  without commands; the unfiltered baseline gains no additional controls.
  Existing filter state, selection, focus and undo logic are unchanged.
- Pick/Paste captures its color target and generation before awaiting a result.
  Target changes, HEX edits/Escape, newer requests, synchronous foreground or
  background store changes and unmount invalidate old completions. Success and
  failure feedback are guarded before mutation. A current success still writes
  through the target setter with recent-color publication, then updates HEX.
  Its own store notification does not interrupt the admitted success path.
- Import preparation and adding share one project-bound request/controller.
  Native picker calls and drop handle capture stay synchronous. Preparing status
  exposes Stop before file count is known; only the admitted request starts or
  publishes progress. Stop during preparation ignores late results. Once file
  ingest starts, stopping remains busy until the existing per-file boundary
  settles. Project changes and unmount abort and detach the owner, so old
  callbacks cannot clear or update another request. In-flight file persistence
  can still finish for the original project, and an unabortable directory scan
  can finish in the background after its result has been discarded.

Import review identified a fallback-picker context gap: reserving on change
avoids a Cancel deadlock, but must also retain an inert project context from
opening the chooser. The correction records project ID and layout epoch before
opening, invalidates them on project cleanup, consumes each change, and requires
the matching project, epoch and current input element. A project-keyed input
prevents reusing an older chooser element after A → B → A navigation. Cancel
does not reserve busy state; the next opening replaces the previous intent.
The ingest cap notice now describes reaching a scan limit without claiming
files were already added; its tab-opening variant remains unchanged. Status
copy lives in folderScanCopy, including the unchanged Adding count sentence.

Deferred assertions include unreadable-only and mixed History clear/cancel/error
states, confirmed-empty/detail absence, and focus return; crop native numeric,
IME, invalid draft and repeat handling; baseline-matching history filters after
Clear History; delayed/out-of-order clipboard and EyeDropper responses after
target changes, typing, color changes or unmount, and current-result recents.
Import assertions must cover concurrent scan/drop/picker requests, Stop before
and during ingest, project changes/unmount, old cleanup after a newer request,
fallback picker cancellation/context changes, progress and summary feedback.
folderScanCopy tests contain exact ingest-notice wording expectations, including
the custom-cap case; update these when testing is authorized. Synthetic fallback
change fixtures now need a preceding picker opening to establish intent. All
earlier deferred expectations remain open. Native picker, pointer/focus and IME
behavior, React timing, storage, type safety, bundles and repository gates remain
unverified. No real provider or Cloud operation was performed.

### Fourteenth-pass integration

| Slice | Integrated commits |
|---|---|
| Confirmed clear for unreadable stored runs | `2d4ae2dc` |
| Crop shortcuts within geometry fields | `6666d0fa` |
| Reachable History filter reset | `6c194d44` |
| Current-intent color Pick/Paste | `5e97effc` |
| Import lifecycle, copy and fallback chooser correction | `8d1313fc`, `900e8a2e`, `71fec2e0` |

All commits are local on `main`, with hooks disabled. No tests, builds, lint,
typechecking, browser checks, benchmarks or repository gates ran. No dependencies,
budgets, editor mutation contracts, consent/provider/Stop grants or Cloud policies
changed. No push or deployment occurred; the improvement loop remains active.

## Fifteenth pass — focused workflow review (2026-09-26)

The 21:19 PDT heartbeat starts from clean `main` at `c664bd1f`. All eight
attached worktrees are clean and prior changes are integrated. Six reused
GPT-6 Sol lanes inspect panels, projects, Agent intake, Agent outcomes, canvas
controls and color/layers from fresh `codex/ux15-pass15-<lane>` branches.
Navigation and dialogs remain idle. The deferred reference resource-policy
proposal remains excluded from this pass.

Each source-only discovery lane may report one concrete issue or none. The
root records bounded ownership before editing, owns shared documentation and
integrates serially after independent GPT-6 source review. No tests, test edits,
builds, lint, typechecking, browser checks, benchmarks, gates or hooks run.
Preserve data, undo, accessibility, consent, Stop, provider and Cloud boundaries.
No push or deployment is authorized.

### Fifteenth-pass accepted ownership

- CreativePartnerSharingReview only: give Send Reviewed Request and Cancel
  the existing 44 px minimum action target. Preserve explicit review identity,
  disabled state, callbacks, focus styling and provider sharing payloads.
- ProjectsSection, ProjectCard and projectCardCopy only: reserve per-project
  dropped-file imports before asynchronous source preparation, expose preparing
  status and Stop, and guard progress/cleanup by request identity. Preserve
  independent imports on other cards, scan limits and file-boundary persistence.
- AgentRunReplayDialog only: keep filmstrip keyboard focus on the frame selected
  by filmstrip navigation, without moving focus from other replay controls.
- VectorSection and dedicated vector copy only: use one anchor-list Tab stop
  with keyboard navigation to selected anchors, keeping nudge controls reachable.
  Preserve anchor identity, pointer selection, geometry and edit guards.
- CanvasView layer picker only: limit the Layers under pointer menu to available
  viewport height and enable vertical scrolling using existing tokens. Source
  review expands this to a local wheel boundary so portal events cannot reach
  the canvas zoom handler while the menu is scrolled.
- PropertiesPanel Save Layer Styles only: bind the dialog to its opening
  document/layer and recheck current owner/styles before saving a preset.
  Preserve serialization, names, modal controls and preset storage.

### Fifteenth-pass review and deferred qualification

Six reused GPT-6 Sol agents implemented accepted changes in their isolated
worktrees. Three GPT-6 Astra reviewers inspected source before serial integration,
including the layer-picker wheel correction. Navigation and dialogs remained
idle. No tests or executable checks ran, and no test files were edited.

- Send Reviewed Request and Cancel gain the established 44 px minimum target.
  Their wrapping container, focus styling, ready-state guard, review ID and
  callbacks remain. Sharing payloads and consent presentation are unchanged.
- Replay keyboard navigation moves focus to the clamped selected filmstrip mark
  only when the key starts in the filmstrip. Arrow, Home/End and Page boundary
  navigation share this path. Slider/text exclusions, other control focus,
  playback, initial dialog focus and receipt data remain unchanged. Ref indices
  match contiguous frame indices, and no deferred focus callback is introduced.
- Layers under pointer uses the shared dropdown's available-height limit and
  vertical scroll treatment. Review caught React portal wheel propagation to
  canvas zoom; Content now stops propagation while preserving default scrolling.
  Existing selection, pointer isolation, labels and close-focus behavior remain.
- Save Layer Styles records its opening document/layer, hides and closes after
  an owner change, and checks live ownership and a nonempty style stack again
  before submission. Its raster restriction matches the existing section.
  Same-owner style removal disables Save and retains the name/dialog. Disabled
  styles remain included, as required by the existing serializer. No preset
  serialization, storage, history or unrelated Inspector draft behavior changes.
- Vector anchors use one selected-or-first Tab stop. Up/Down/Home/End select
  and focus the exact flattened anchor reference through the originating list;
  external selection changes do not focus anything. All four arrow keys prevent
  default so the window canvas handler cannot also nudge geometry. Left/Right
  keep the current anchor. Pointer and Previous/Next actions retain their paths;
  locked layers remain navigable with existing edit guards. Instruction copy
  describes the keys. The handler changes transient selection, not history.
- Project cards reserve each project's import before asynchronous handle/file
  resolution or directory scanning. Same-card duplicates are refused while
  other cards remain independent. Preparing status is nonnumeric, with Stop;
  known counts appear on the progressbar and Stop remains a sibling. Stopping
  during adding disables repeated Stop and retains ownership until the existing
  file-boundary completion. Guards after awaits and inside queued React state
  updates suppress old progress, toasts and cleanup. Full project removal and
  section unmount abort/detach requests; filtering and opening Detail do not.
  Progress-only card callers retain their prior presentation through the
  optional phase prop. Scan limits, lazy loading and persistence stay intact.

An in-flight card file write may still finish after cancellation or removal;
the existing Promise<void> append API does not confirm whether a vanished
project received the reference. A final file completing before another abort
boundary may correctly yield a completed summary. Filtering a card or opening
Detail still hides its controls while the section/import remain mounted. Card
and detail request ownership remain separate existing UI lifetimes; this slice
does not introduce a global import coordinator or cancellation surface.

Deferred assertions include sharing target size and narrow wrapping; Replay
focus/selection parity across keys, bounds, shorter films, playback and reopen;
long layer lists at viewport edges with native wheel/trackpad and keyboard
scrolling; Save Styles owner changes, style removal and modal focus; vector
Tab/Shift+Tab, repeated/modified keys, multi-shape identities, locked edit guards,
screen-reader navigation and absence of geometry/history mutation. No test files
were edited. Card import assertions include delayed handles/scan/import loading,
Stop then same-card retry, duplicate drops, independent cards, project removal,
section unmount, queued state updates, preparing/stopping announcements and the
existing file-boundary result. All earlier deferred expectations remain open.
ProjectCard's current test reads processed text from the progressbar element;
that sentence is now its visible sibling. Move the processed/not-Added text
assertions to that visible container when testing is authorized, retaining the
bar's aria-valuetext/count assertions. Preparing and stopping states need new
coverage. These are source-identified expectations, not executed results.
Native input/focus, React timing, storage, type safety, bundles and repository
gates remain unverified. No real provider or Cloud operation was performed.

### Fifteenth-pass integration

| Slice | Integrated commits |
|---|---|
| Sharing review action targets | `d02b42b6` |
| Replay filmstrip keyboard focus | `e072683f` |
| Scrollable layer picker and wheel correction | `aa36389c`, `09a820fa` |
| Save Layer Styles owner binding | `9204867e` |
| Vector anchor keyboard navigation | `4b20d7b8` |
| Project-card import ownership and Stop | `7ec3b8ba` |

All commits are local on `main`, with hooks disabled. No tests, builds, lint,
typechecking, browser checks, benchmarks or repository gates ran. No dependencies,
budgets, editor mutation contracts, consent/provider/Stop grants or Cloud policies
changed. No push or deployment occurred; the improvement loop remains active.

## Sixteenth pass — focused workflow review (2026-09-26)

The 21:39 PDT heartbeat starts from clean `main` at `b9d9c958`. All eight
attached worktrees are clean and previous accepted changes are integrated.
Six reused GPT-6 Sol lanes inspect independent surfaces from fresh
`codex/ux15-pass16-<lane>` branches; navigation and dialogs remain idle.
The reference resource-policy proposal remains deferred. Each discovery lane
may return one source-supported issue or none, with no obligation to edit.

The root records accepted file ownership before implementation, owns shared
documentation and integrates serially after independent GPT-6 source review.
No tests, test edits, builds, lint, typechecking, browser checks, benchmarks,
gates or hooks run. Preserve data, undo, accessibility, consent, Stop, provider
and Cloud boundaries. No push or deployment is authorized.

### Sixteenth-pass accepted ownership

- ScopesPanel only: scope readback, canvas presentation and sample metadata to
  the current document/bridge, including equal-revision tab switches. Reject
  obsolete queued work and keep existing scope algorithms and mode choices.
- AutomationJobCriticDisclosure only: publish Pixel checks results and review
  notifications only for the current open read and job identity. Preserve
  explicit-open reads, current-result caching, thresholds and storage behavior.
- ReviewedProcedureWorkspaceV3 and focused copy only: distinguish role candidate
  labels with existing reviewer-safe path/ordinal information while preserving
  tokens, disabled choices, binding checks and consent/execution boundaries.
- LayerStyleSliderControl in PropertiesPanel only: buffer numeric typing through
  the existing DraftNumberInput, commit on blur/Enter and cancel with Escape.
  Preserve slider/scrub gestures, exact values, bounds and history semantics.
- ProjectDetail and projectDetailCopy only: distinguish saved versions with exact
  local saved time, optional title and a stable captured position in action and
  restore-confirmation copy. Preserve version IDs, storage and restore behavior.
- CanvasView provenance placement only: keep inspection armed after an
  out-of-document miss, consume that pointer gesture and retain existing valid
  image-click inspection. Preserve inspector bounds and mutation behavior.

### Sixteenth-pass review and deferred qualification

Six reused GPT-6 Sol agents implemented accepted changes in separate worktrees.
Three GPT-6 Astra reviewers inspected the source before serial integration.
Navigation and dialogs remained idle. No tests or executable checks ran, and
no test files were edited.

- Scopes binds sample metadata to document ID, resource bridge and mode. A
  document/bridge change clears its canvas in a layout effect before paint;
  document identity also triggers capture when revisions match. Queued frames
  check the live document and bridge before and after capture, and unavailable
  samples clear the canvas. Copy uses the selected summary and suppresses stale
  owner feedback. Scope calculations, sampling size and frame coalescing remain.
  This does not cancel an already-requested clipboard write or add a same-ID,
  same-revision document-object replacement signal.
- Pixel checks associates visible state with the job ID/update key and the
  digest's active/terminal projection. Completion requires the current read
  generation, matching key and open disclosure; obsolete reads cannot publish
  a digest, error or Review notification. Closing a pending read invalidates it
  and permits retry; successful same-key reads remain cached. Current failures
  remain retryable on reopening. Eligibility loss and unmount invalidate pending
  work. A closed disclosure performs no eager ledger read. Digest calculations,
  thresholds, database operations and authority remain unchanged.
- V3 role choices show the existing normalized reviewer-safe path and ordinal
  alongside name, type and availability. A wrapping selected-choice readout
  repeats the full identity visually and is hidden from assistive technology
  because the native option already has that text. Opaque values, unavailable
  options, own-property lookup, binding confirmation and execution guards remain.
  Root review moved the new template into a focused copy module.
- Layer Style numbers use the existing DraftNumberInput with exact model values
  and existing bounds/steps. Incomplete edits remain local; blur/Enter commits an
  actual changed value after ending any pointer gesture, and Escape cancels.
  The control is keyed by document/layer/style/parameter. Source review found
  that local gesture counters could repeat across remounts and merge separate
  undo entries. A unique mounted-control token now distinguishes those gestures
  while retaining the same key and original undo document throughout one drag.
  Slider/scrub behavior and store actions otherwise remain. Exact model values
  may display more decimal places than the prior three-decimal presentation.
- Saved versions show a list position, optional stored title and local date/time
  through seconds. Invalid dates use a fallback before formatting. The same
  description labels the row and actions; Restore captures it with the exact
  reference/version, so list changes cannot relabel the pending confirmation.
  The popover wraps long text and scrolls within viewport caps. Version IDs,
  Open Copy, awaited Restore, storage and pending/error dialog behavior remain.
  Existing resolved-no-op storage outcomes still do not confirm a restoration.
- Pixel provenance consumes an armed pointer gesture before rejecting nonfinite
  or out-of-document coordinates. A miss leaves placement armed and cannot
  reach an editing tool. Valid coordinates retain the existing one-shot disarm
  and inspection; the right and bottom bounds match available pixel coordinates.

Deferred assertions include equal-revision tab switches, stale queued frames,
bridge replacement, unavailable samples and delayed clipboard completion;
out-of-order Pixel checks success/error, immediate key changes, close/reopen,
eligibility loss, successful cache reuse, failure retry and terminal transitions;
duplicate role names/paths, locked choices, long labels and native select speech;
Layer Style partial/negative/fractional typing, no-op/blur/Enter/Escape, owner
changes, slider/scrub history, remounts and undo across separate gestures; saved
versions from the same minute/second, missing titles, invalid dates, locale and
narrow-screen formatting, keyboard scrolling and stable confirmation text;
provenance clicks at pan/zoom edges and overlay targets. No directly related
version-flow exact-label assertion was identified by source inspection; existing
tests and all new behavior remain unexecuted. All earlier deferred expectations
remain open. Native input, React timing, GPU readback, storage, accessibility,
type safety, bundles and repository gates remain unverified. No real provider
or Cloud operation was performed.

### Sixteenth-pass integration

| Slice | Integrated commits |
|---|---|
| Scopes document and bridge ownership | `138b6d5e` |
| Pixel provenance missed-click recovery | `82489dd1` |
| Saved version descriptions and confirmation identity | `caa476d8` |
| Pixel checks latest read and cache ownership | `dea21eae` |
| V3 role candidate identity and copy extraction | `841a207e`, `6a8c4193` |
| Layer Style numeric drafts and unique gesture keys | `3f5a4044`, `332fd88f` |

All commits are local on `main`, with hooks disabled. No tests, builds, lint,
typechecking, browser checks, benchmarks or repository gates ran. No test files,
dependencies, budgets, consent/provider/Stop grants or Cloud policies changed.
No push or deployment occurred; the improvement loop remains active.

## Seventeenth pass — focused workflow review (2026-09-26)

The 21:59 PDT heartbeat starts from clean `main` at `780df0c8`. All eight
attached worktrees are clean and accepted prior work is integrated. Six reused
GPT-6 Sol lanes inspect independent surfaces from fresh pass17 branches.
Navigation and dialogs remain idle. Each lane may return one concrete,
source-supported issue or none; speculative changes are excluded.

The root records accepted file ownership before implementation, owns shared
documentation and integrates serially after independent GPT-6 source review.
No tests, test edits, builds, lint, typechecking, browser checks, benchmarks,
gates or hooks run. Preserve data, undo, accessibility, consent, Stop, provider
and Cloud boundaries. No push or deployment is authorized.

### Seventeenth-pass accepted ownership

- CullMode and cullPersistenceCopy only: hold Close/Escape during a pending
  rating/flag save, close on current success and retain exact recovery on
  failure. Provide explicit Close Now while waiting, with copy that the save
  continues, so a stalled write cannot trap the user. Scope closure to the
  current request; preserve existing persistence and external-unmount behavior.
- RunRollbackControl and RunCheckpointList only: recover focus to an existing
  refusal explanation when an open confirmation becomes unavailable, only if
  that confirmation owned focus. Preserve refusal, plan and execution guards.
- CanvasView comparison divider only: accept primary left-button drags from
  one admitted pointer; release ownership on interruption. Preserve keyboard,
  reset and comparison behavior and isolate rejected events from canvas tools.
- ChannelsPanel only: enlarge visibility and selection targets to the existing
  44 px minimum on coarse pointers. Keep their distinct callbacks and targets.
- LayersPanel Delete/Merge Down confirmations only: bind each destructive
  confirmation to its opening document and reviewed targets, withdraw stale
  context and recheck live identity before invoking existing mutations.
- ReviewedProcedureWorkspace, ReviewedProcedureWorkspaceV3,
  ProcedureSkillLibraryPanel and a focused local focus helper if needed: carry
  an initiating intake control's focus into the successfully admitted V2/V3
  heading only when replacement leaves focus unclaimed and no later user
  interaction supersedes that intent. Preserve V1
  handoff, admission generations, skill provenance and authority boundaries.
  The library may expose an optional focus-intent callback before its await so
  a late result cannot mistake newer focus for the original Load action.

### Seventeenth-pass review and deferred qualification

Six reused GPT-6 Sol agents implemented accepted changes in their isolated
worktrees. Three GPT-6 Astra reviewers inspected source before serial
integration. Navigation and dialogs remained idle. No tests or executable
checks ran, and no test files were edited.

- Channels visibility buttons become 44 by 44 px on coarse pointers and
  selection rows gain a 44 px minimum height. Fine-pointer sizes stay intact.
  Sibling buttons retain separate visibility and paint-target callbacks,
  accessible names, pressed/current states and keyboard focus styling.
- The comparison divider admits one primary button-0 pointer. Move/up requires
  its exact ID and capture; cancel/lost capture clears matching ownership.
  Rejected contacts cannot take over the drag, and stale ownership from a
  remounted divider expires when the new element lacks capture. Pointer events
  remain local; keyboard controls, double-click reset and comparison display
  calculations remain unchanged. No document/history mutation is introduced.
- Delete and Merge Down confirmations capture the live document object, active
  layer, edit-target fields and ordered selected IDs after activation. Store
  subscription invalidation covers transient A-to-B-to-A changes; render gates
  hide stale summaries and Confirm independently checks the live state before
  the unchanged action. Document identity also binds the reviewed descendants
  and merge neighbor. Any document replacement withdraws the confirmation.
  Direct-merge fallback and mask mutations keep their existing paths.
- Rollback and checkpoint confirmation withdrawal focuses the refusal only
  when a disappearing confirmation control owned focus. Source review caught
  that React retains Rollback's outer section and removes its children before
  detaching that section's changed ref. The corrected ref belongs to the
  removed button-group subtree; checkpoint's replaced outer subtree already
  detaches in time. A layout effect consumes ownership before passive phase
  withdrawal. Cancel/execute transitions clear the flag; no deferred focus
  callback survives unmount. Refusal copy, checked execution and outcome paths
  remain unchanged.
- Cull queues Close/Escape for the exact pending rating/flag mutation and
  current request, document and selection epoch. Fulfillment closes before
  auto-advance; rejection clears the queued close and retains the exact
  Retry/Continue action, focusing Retry. Close Now remains available during the
  wait and explains that the started write continues. Review added a live store
  request check so a promise settling before React unmount cannot lose its
  failure toast or advance a departing/replacement view. Busy semantics now
  apply to rating, flag, navigation and filmstrip groups, leaving closing status
  and recovery outside those busy regions. Copy makes closure conditional on
  save success. Empty-document closure and external request/unmount behavior
  remain; a started store write still cannot be canceled. Store methods and
  their existing resolved-no-op limits are unchanged.
- Steps records the initiating Review button, the file input after picker
  selection and before file reading, or the library Load button before async
  instantiation. Intent is tied to the admission attempt and canceled by later
  focus, pointer, keyboard, wheel or window-blur activity, newer admission,
  failure, disallowed replacement, V1 admission, Clear or unmount. Successful
  V2/V3 admission focuses the new heading only when the trigger disconnected,
  the document has focus and no connected control owns it. A retained library
  button keeps focus. Optional heading refs and a before-load callback carry
  only presentation intent; V1 handoff, admission checks, skill provenance,
  payloads and authority remain unchanged. Native file-picker timing remains
  unqualified; focus intent begins at change rather than before opening it.

Deferred assertions include coarse-pointer dimensions and narrow Channels
layout; visibility versus paint-target taps; comparison right-button, pen,
multi-touch, implicit capture, interrupted drag and remount behavior; layer
confirmation withdrawal after document, active layer, mask target or selection
changes, transient switch-back, stale Confirm, valid undo and modal focus;
rollback/checkpoint Confirm/Cancel focus on withdrawal, external focus, cancel
and execution transitions, unmount and screen-reader output; Cull queued close
success/failure, retry, explicit Close Now immediately before settlement, stalled
writes, request replacement, empty lists, announcements and focus restoration;
Steps typed/file/library intake, delayed reads with later user input, retained
library controls, rejected/stale attempts, native picker and heading speech.

The existing CullMode.persistence test expects Escape during a pending write
to close immediately and later report failure by toast. When testing is
authorized, update that expectation for queued failure recovery and separately
cover explicit Close Now. Busy-state assertions must follow the affected
control groups rather than the root dialog. Pointer fixtures must provide
primary-pointer identity to exercise the divider's admitted path. No test
files were edited. All previous deferred expectations remain open. Native
input, React timing, undo behavior, storage, accessibility, type safety, bundles
and repository gates remain unverified. No real provider or Cloud operation
was performed.

### Seventeenth-pass integration

| Slice | Integrated commits |
|---|---|
| Channels touch targets | `5925fa2e` |
| Comparison divider pointer ownership | `2beb5c4a` |
| Run undo withdrawal focus and ref-order correction | `6639f7f6`, `5a5899dc` |
| Delete/Merge Down confirmation identity | `af58f187` |
| V2/V3 procedure admission focus | `dc48da0f` |
| Cull pending close, live ownership and clear copy | `e6c1da49`, `3dd781a2`, `8bfcf637` |

All commits are local on `main`, with hooks disabled. No tests, builds, lint,
typechecking, browser checks, benchmarks or repository gates ran. No test files,
dependencies, budgets, consent/provider/Stop grants or Cloud policies changed.
No push or deployment occurred; the improvement loop remains active.

## Qualification after pass 17

The owner requested “start testing and push to main”. The root paused the
heartbeat and stopped new UX slices. Qualification began at `aa5af5b1` on
`main`; all eight managed lane checkouts were clean and their implementation
commits were already integrated. The five surviving UX14 temporary checkouts
were clean and either ancestors or patch-equivalent to `main`. Fetch found no
remote-only commits; the tracked remote baseline was `a40305be`.

All commands use Node 24.20.0, matching the prior qualified baseline. The
initial frozen-tree diagnostic results were:

- `npm run verify`: stopped at app typechecking with four Review Inbox test
  fixtures missing the required exact `jobId` destination field.
- `npm run lint`: passed.
- `npm run test:parallel`: 23 files failed, 1,511 passed; 41 tests failed,
  19,374 passed and 32 skipped, in 207.66 seconds. Thirty-nine failures were
  expectations or input fixtures that had been intentionally left unchanged
  during the testing deferral. Two UI contract failures identified an invalid
  Project Detail border utility and insufficient contrast for an Inspector
  explanation.

Eight GPT-6 Sol lanes own focused regression coverage and repairs in their
existing isolated worktrees. Three GPT-6 Astra reviewers inspect their diffs.
Each lane uses a single unit-test worker; browser runs are serialized and the
root owns the complete frozen-tree landing gate. Gate rules, test assertions
about authority and data, bundle budgets and UI census floors remain binding.

### Focused qualification and repairs

| Lane | Integrated qualification commits | Focused evidence |
|---|---|---|
| Navigation | `c52de6ed` | 252 tests in nine files; 129 related tests in eight files. |
| Panels | `b5c258d2` | 70 tests in six files. |
| Dialogs | `a13507ab` | 111 tests in seven files; RF2 geometry 5/5 and hosted project sync 4/4 browser cases. |
| Projects | `65f20827` | 77 tests in eight files, including adding-phase progress, Stop and independent card ownership. |
| Agent intake | `f343e0db`, `bc2c7d29` | 176 tests in eight files, then an added V3 role case in a six-test pass; the query-option correction passed 16/16. |
| Agent outcomes | `d234da05` | 180 tests in twelve files. |
| Canvas | `780c3f5b`, `80aed1bf` | 46 tests in seven files; UX12 browser canary 5/5; canvas-size fixture correction passed 3/3. |
| Color/layers | `63480a9a`, `7d8a01de` | 134 tests in five files, then vector follow-up 16/16 in two files. |

These are overlapping focused runs, not an aggregate full-suite total. Initial
new-test harness errors were corrected before those passing runs. Root app
typechecking also caught an unsupported Testing Library query option and a
missing canvas device-pixel-ratio fixture field; both were corrected.

Qualification exposed and repaired these product issues:

- Project Hub search treated IME Enter/Escape as navigation. A new regression
  failed before the guard and passed afterward. Older source also lacks the
  guard, but no older-baseline execution was performed, so its introduction
  date is not established.
- V2 procedure review consumed its focus intent while the child still rendered
  a tracker placeholder. It now completes the guarded handoff when the actual
  review heading mounts.
- A disappeared History rename target returned focus through the generic
  canvas fallback. The regression includes the real fallback element; the
  explicit snapshot handoff now yields to later input and other claimed focus.
- Project notes Retry used a non-emitting border utility. The Inspector used
  a text token below the raised-panel prose contrast floor. Both now use
  established admitted tokens; the combined UI contract check passed.

Independent review caught the V2 callback-ref type, the History canvas
fallback race, and missing adding-phase import coverage. Their corrections
were reviewed and exercised before integration. No execution, provider,
consent, Cloud, storage or undo boundary was broadened.

The first combined gate on `65f20827` passed app and script typechecking, lint
and import checks, then stopped at the section-map rule for HistoryPanel.
The rule remained unchanged; an accurate section map was required before
restarting the complete gate. Later gate evidence supersedes this attempt.

### Full-suite findings and recovery

The second gate on `ad190257` passed `verify` in 1m15s and the complete unit
corpus in 7m33s: 1,541 files, 19,528 passing tests and 32 skipped. That is 113
additional cases over the initial corpus. The default browser suite finished
in 16m07s with 196 passed, two skipped and two failed. The existing CR8 runtime
guard skipped the warm clipping family after a 1,228 ms first trial projected
159,640 ms; its aggregate score case was also skipped. Those guards were not
changed. The gate stopped before Agent Run, the UI census and bundle budget.

- CP18 timed out waiting for the public Ask composer. Its trace shows the
  intended loading surface and an unfinished cold module graph, with no page
  error. Matched runs on `ad190257` and published baseline `a40305be` did not
  reproduce the timeout. Isolated click-to-ready times were 2.370s and 2.358s;
  matched three-worker CP18/AI Treatment/CR8 runs were 3.965s and 4.498s.
  Every matched run passed. No timeout or product change was made, and the
  original broad-suite failure remains recorded rather than called a flake.
- The strict text-treatment canary test pressed Escape after the canary had
  completed, so the non-busy dialog correctly closed. Its old 800 ms decode
  hook did not control this execution path. The replacement holds the exact
  required automation Web Lock until the pending-state assertions finish,
  then restores and releases the native method in `finally`. It preserves
  duplicate-click, Close, Escape, provider and result assertions. The focused
  browser case passed; integrated commit `d60cea6c` changes only the test.

A standalone bundle diagnostic against that built tree then found install
precache at 1,139.30 kB gzip versus the unchanged 1,126.00 kB limit. Other byte
and shape fences passed. The bundle investigation uses Node 24.20.0 and zlib
`1.3.2.1-motley-42c2f19`; no alternate runtime or budget increase qualifies it.
Resolving ag-psd to its shipped TypeScript ESM entry reduced the measured total
to 1,129.92 kB, with 73 PSD tests passing. Its published `dist-es` entry is
CommonJS. A separate Pako ESM alias was byte-neutral because the build already
used that entry. The remaining reduction is under qualification; no green
bundle or final gate is claimed by these intermediate results.


### Bundle recovery before the final gate

Integrated `4e2af4f7` shares exact package aliases between Vite and Vitest. The
PSD entry uses ag-psd's shipped ESM source, preserving reader/writer registration
side effects. Its sole bare Pako consumer now uses the existing fflate encoder
for the admitted synchronous byte-array call while retaining Pako's original
inflater and checksum validation. Unexpected encoder argument shapes are
refused. Compressed output bytes can differ; decoded layer and mask bytes are
the compatibility requirement. The adapter stays in the existing Photoshop
vendor chunk, with no new package, chunk family, offline exclusion or budget.

The final lane build measured 1,123.49 kB install precache: 15.81 kB below the
failing combined build and 2.51 kB inside the unchanged limit. Entry was
214.51 kB, boot 551.37 kB, Agent on demand 638.48 kB and non-Agent on demand
349.65 kB; all byte and shape fences passed. Source maps retain PSD reader,
writer, image-resource and additional-info registrations and Pako's inflater;
unused ABR/CSH and Pako encoder modules are absent. The emitted static graph
has no Photoshop/adapter cycle. Two independent Astra reviews found no
remaining source or artifact issue in this scope.

The lane passed 199 focused tests in seven files, script typechecking and
targeted lint on Node 24.20.0. Coverage includes compressed PSD layer/mask
round trips, an input larger than 32 KiB, subarrays, unchanged input bytes,
encoder interoperability, original decoder identity and corrupt checksum
rejection. These focused results do not replace the final combined gate.


### Third gate and UI census preflight

The third gate on `67e88b88` passed `verify` in 2m06s and the complete unit
corpus in 5m28s: 1,542 files, 19,536 passing tests and 32 skipped. The default
browser suite ran in 4m20s with 199 passed and one failed; no browser case was
skipped in this run. CP18 and the repaired strict text-treatment canary both
passed. The gate stopped before Agent Run, the census and the final budget.

The remaining failure was the first-character focus assertion in the Gemini
Rule Helper case. The textarea retained its entered `W` and remained mounted
in the same open dialog, but lost focus. The source contains an unconditional
heading focus after two animation frames; that code also exists at `a40305be`.
The saved trace timing supports this race; its failure screenshot shows the
heading focus ring above the textarea containing `W`. An isolated reproduction
attempt passed. Qualification
therefore targets a deterministic regression for the delayed focus callback,
rather than weakening or delaying the browser assertion.

A separate full UI census passed on the same source. Color-panel clipping
fell from 8 to 0 on tablet and 14 to 11 on phone; the baseline was left unchanged.
The tablet and phone screenshots were inspected. The report also exposes a
standing coverage gap: at phone and short-window sizes, editor Ask is captured,
but the subsequent click on Project Hub is blocked by the open modal sheet.
The script records `askError` and does not visit Hub Ask at those sizes. The
committed baseline omits the same surfaces and the earlier script uses the
same navigation sequence. This is a census coverage limit, not proof of a
new product failure. The separate passing CP18 browser case covers Ask across
breakpoints and 200% zoom. The census's empty page/console error arrays must
not be read as proof that every attempted navigation completed.


### Deferred mission focus repair

Integrated `f782b88e` makes the delayed Batch Treatment heading focus yield to
an already focused mission control or a newer pointer/keyboard interaction.
It still focuses the heading on untouched entry and cancels its frames and
capture listeners on cleanup. Controlled animation-frame tests failed on the
old code for typed-goal focus and newer outside-pointer focus, then passed
9/9 with the repair, including focus-only and unmount cases. Independent source
review found no blocking issue. The exact Gemini Rule Helper browser case then
passed on the combined tree in 10.6 seconds. The per-character focus assertion
and provider-consent assertions were retained.

The separate Agent Run preflight on `67e88b88` finished with 265 passed and one
failed in 11.5 minutes. Its phone change-mark case timed out while scrolling
the Pixel Provenance action into view. The root mistakenly started the next
default browser run before copying this trace, and the runner removed its
artifact directory; the full failure log remains at
`/private/tmp/ux15-agent-preflight.log`. A focused canvas-lane reproduction will
capture replacement evidence. This preflight does not establish a green
Agent Run suite or final release gate.


The phone case passed in isolation (1/1, 11.1s total) and in its complete
11-case touch file using the normal three-worker configuration (11/11,
40.7s total; the previously failing case took 3.3s). Both runs used Node
24.20.0 and preserved traces outside the test runner's output directory.
The original log narrows the stall to Playwright's pre-dispatch element
stability check. Relevant pin geometry, inset measurement and the scenario
are unchanged from `a40305be`; source review found no supported product repair.
No source, assertion or timeout was changed for this unreproduced failure.
The complete combined gate will decide release qualification.


## Final qualification — 2026-09-27

The fourth gate on `625188f6` passed verification, all 19,541 unit tests
(32 existing skips) and all 200 default browser cases, then suffered an
environmental interruption in Agent Run: 243 passed and 23 failed in 41m29s.
macOS recorded clamshell sleep at 00:15:43 PDT followed by repeated maintenance
sleep and DarkWake cycles. Independent review correlated every failed test
interval with recorded sleep. Unrelated `newPage`, `goto`, `evaluate` and click
operations resumed together after the same 415-second and 353-second sleep
intervals. All 23 final failures were timeout-related. The run remains red;
its traces are preserved in `/private/tmp/ux15-gate-4-agent-failures`.

The fifth gate reran the unchanged source with a process-scoped
`caffeinate -dimsu npm run gate` wrapper on Node 24.20.0 and zlib
`1.3.2.1-motley-42c2f19`. No timeout, assertion, budget or test selection changed.
The power log records entry into DarkWake at 01:35:42, but no subsequent deep
sleep/resume interval during the run. The wake hold ended with the command.

| Gate step | Result | Wall time |
|---|---|---|
| Verification | App/scripts types, lint, imports, docs, UI contracts, automation, hosted readiness, production build and comment checks passed. | 0m54s |
| Complete unit corpus | 1,542 files; 19,541 passed, 32 existing skips. | 3m12s |
| Default browser suite | 200 passed, none skipped. | 3m27s |
| Agent Run browser suite | 266 passed, none skipped, including the previously stalled phone provenance case. | 8m15s |
| UI census | All five contexts passed the existing baseline; Color-panel clipping remains improved from 8 to 0 on tablet and 14 to 11 on phone. | 2m35s |
| Bundle, shape, WASM and install precache | All unchanged fences passed. | 0m01s |
| **Complete gate** | **`GATE_RESULT=GREEN`** | **18m24s** |

Final gzip sizes are entry 214.51 kB, boot 551.36 kB, install precache
1,123.41 kB, Agent on demand 638.46 kB and non-Agent on demand 349.74 kB.
Install precache is 2.59 kB inside its unchanged 1,126 kB limit. WASM remains
18,702.12 kB raw / 5,697.77 kB gzip across the two approved artifacts. The shape
and path/hash guards and all 96 install-precache URLs passed.

The final development server started in 96 ms and served its entry at HTTP
200; it was stopped afterward. All eight managed lane worktrees are clean and
have no patches missing from `main`. The heartbeat stays paused, and no manual
deployment or live provider/Cloud operation was performed.

Evidence is preserved at `/private/tmp/ux15-qualification-625188f6/` as
`gate-green.log`, `power-events.log` and `ui-census-report.json`. The earlier
failed runs remain separately documented. The standing phone/short-window
Hub Ask census gap described above remains a coverage limit; passing emulated
browser input also does not establish native assistive-technology or physical
phone behavior. This documentation closeout changes no qualified product source.
