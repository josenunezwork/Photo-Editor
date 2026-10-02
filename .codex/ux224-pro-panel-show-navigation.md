# UX224 — Pro Panel Show Navigation

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX222/223 receipts,
MenuBar panelItem/openProPanel, workspaceSlice visibility and AppShell mount paths.
Date: 2026-10-02. Product baseline 9a1656fa5fc811b8c9cda6abdf889ff0c5d2a2c0.
Root owns records/Git; one isolated GPT-6.1 Sol writer owns the sole MenuBar product
after final indexed GOs and UX222–223 combined source/records closeout. No source
grant at indexing. Main b2ddd3c1 stays fixed; all executable acceptance and new test
material remain owner-deferred. Separate Automation Show is excluded.

## Evidence and goal

Native Pro editor path: collapse Color, View → Hide Panels, then Window → Panels →
Show Color Panel. panelItem labels Show from collapsedPanels but only calls
togglePanel. workspaceSlice.togglePanel changes/persists collapse while retaining
showPanels:false. AppShell consequently keeps the restore button instead of the
dock, although the menu now offers Hide Color Panel. The global Show panels
control is a recovery path; no data loss is established. Source chronology is
evidence, not an executed native witness.

The existing openProPanel(panel,false) reads fresh store state, restores global
visibility and opens a collapsed panel. Goal: make the displayed generic Pro Show
action restore a globally hidden dock through that existing route in an ordinary editor.
Hub, Zen and active Ask presentation remain governed by existing mount policy.

## Ownership and suggested contract

1. Sole isolated writer owns only panelItem's generic Pro return in
   src/ui/layout/MenuBar.tsx. Root owns spec/index/PLAN/changelog/Git and serial
   import. Preserve UX223 sampled Save and all siblings. No shared helper, store,
   AppShell/PanelDock, Automation event, Focus, Essentials, layout or copy edits.
2. Retain the exact current labels/aliases/ids and snapshot condition that labels
   Show versus Hide. Suggested onSelect uses that same collapsedPanels[panel]
   condition: Show calls openProPanel(panel,false); Hide calls togglePanel(panel).
   This reuses the helper's fresh visibility/collapse admission. Do not request
   DOM focus, hide Automation, collapse siblings or switch Hub/Zen/Ask presentation.
3. Keep Essentials pro-only/open and Focus Dock branches, explicit Focus commands,
   visible global layout, ordinary menu focus restoration and memo dependencies.
   Registered commands and Search Commands retain their native onSelect route.
   An already visible narrow dock with its sheet closed retains its existing
   behavior; this slice does not promise drawer reopening or target focus. A stale
   Pro Show reaching Essentials retains the helper's existing Pro promotion/toast.
4. Existing eight toggle-panel ids (layers, properties, history, color, scopes,
   navigator, channels, project) remain reviewed-local workspace chrome in
   agentCommandParityDecisions.ts. No command addition/re-key/pin/parity migration
   or new agent authority. Automation is a separate event/mount-lifetime design.
5. Cost one existing Boolean branch and helper call in the existing callback;
   no imports/module/state/hook/ref/listener/timer/resource/schema or budget change.
   Closure/emitted costs remain unmeasured. Preserve pixels/math/data/Undo/consent/
   Stop/provider/resource accounting. Rollback the sole callback; no data migration.
6. Readers: MenuBar memoDeps/menu-tree/catalog pins/aliases/native Focus and Ask
   contracts, menu→palette registration, workspaceSlice/editorStore collapse,
   AppShell hidden/narrow restoration and PanelDock. Existing manual Show routes
   in history-and-undo, canvas-and-view and preferences-and-shell already describe
   the intended behavior; discovery finds no mandatory prose migration. Final
   readers review confirms. No new tests/assertions/fixtures/generated material.
7. Final indexed independent architecture, adversarial/readers and matching UX
   GOs precede sole isolated grant. Explicit ownership return and actual frozen
   three-role CLEAR precede coherent commit/import and combined review. False
   premises require dated DEVIATION and renewed GOs before reliance. Root serializes
   Git with hooks disabled; one writer per checkout.

## Deferred acceptance and report

Unwritten/unrun: native hidden-global Pro Show via Window menu and Search Commands,
wide/narrow reveal, each generic panel, already-visible Show, unchanged Hide,
Essentials/Focus/Ask/Hub/Zen behavior, stale callback freshness, layout persistence,
menu focus/speech/zoom/touch fit/type/emitted cost. At owner-authorized end use the
frozen AGENTS shared gate (typecheck/build/vitest/both Playwright suites,
automation:check, automation:artifacts:check/docs:check) and native acceptance.
No quick/check/test/type/lint/docs/whitespace/build/browser/server/smoke/install/gate
or new acceptance material now. Report chronology/scope/cost/readers/deviations/
receipts/ownership/commits/unrun limits. Source CLEAR does not qualify runtime,
main or publication. Broader loop ACTIVE.

> **DEVIATION (implementation, 2026-10-02):** The initial goal wording could
> imply every Show command opens a narrow drawer. Independent architecture confirms
> openProPanel restores global visibility, while AppShell's false→true visibility
> effect opens the narrow Inspector sheet. When global visibility is already true
> and the sheet is closed, that transition does not occur. The bounded goal is
> therefore global-hidden Pro Show; drawer reopening and target focus remain
> outside this slice. A stale Pro Show reaching Essentials uses the existing
> helper's promotion/toast. No helper or presentation change is substituted.
> Final indexed GOs must include this clarification; native acceptance is unrun.

## Final indexed receipts (2026-10-02)

Independent architecture /root/sample_save_design, adversarial/readers
/root/handoff_actual_review and matching UX /root/handoff_actual_ux each return
final indexed GO at 2a6fb833d9ac5c6f3e8cfe08233313bb6b0b7424, including the
dated global-hidden goal clarification. No further correction or mandatory
reader/data/manual migration. The rendered Show condition and existing helper's
fresh entry admission, narrow visibility/collapse effects, focus/presentation
limits and stale Essentials promotion remain binding. Source inspection inventories
four outer callback values and eleven factory values; formal/emitted measurement
remains deferred. Preference and observer/toast failures retain existing semantics.

UX222–223 combined source CLEAR and Records CLEAR close the prerequisite in
7d9c964f. Later UX225 indexing changes no UX224 contract/product. Root records all
receipts before sole isolated GPT-6.1 Sol branch/grant. Explicit ownership return,
actual frozen three-role CLEAR and serial commit/import/combined review follow;
every executable/native/type/emitted/end qualification remains deferred.
