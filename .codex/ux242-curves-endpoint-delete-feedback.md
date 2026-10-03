# UX242 — Curves Endpoint Delete Feedback

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, ToneWidgets,
toneWidgetsCopy and inspectorPrimitives. Date 2026-10-02. Baseline 598c46f7;
prior immutable products 2e2c51bff. Root owns records and Git. No initial source
grant; primary main b2ddd3c1 stays fixed. Fast/priority is configured for agents.
Tests, checks, builds, browser work, installations and new test material are deferred.

## Evidence and goal

ToneWidgets.tsx's Curves selected-point row renders a disabled native Delete button
for the first and last control points. It explains neither the endpoint constraint
nor the available next action, and keyboard traversal skips it. deleteSelectedPoint
and graph Delete/Backspace already preserve endpoints. Source evidence, not a browser
witness. Goal: expose the existing constraint through the shared Inspector tooltip
control without changing curve math, actions or layout geometry.

## Ownership and suggested design

1. A sole engine writer owns only src/ui/panels/properties/ToneWidgets.tsx and its
   existing sibling toneWidgetsCopy.ts. Root owns specs/index/PLAN/Unreleased and Git
   after whole-checkout return. UX243 runs in the isolated intake with serial import.
2. Replace only the selected-point Delete control with sibling TooltipButton. Retain
   visible Delete, the exact endpoint disabled predicate, deleteSelectedPoint callback,
   selected-point conditional, grid seat, 28px height, padding and border geometry.
   Add centered inline-flex alignment for the shared span/button paths.
3. Add copy constants in toneWidgetsCopy: enabled label/tooltip “Delete selected curve
   point”; disabled tooltip “Curve endpoints cannot be deleted · select an interior
   point to delete it”. The disabled accessible label includes Delete and that reason.
   Use existing TooltipButton props; do not change the shared primitive.
4. The shared disabled span is focusable, role button and aria-disabled; it has no
   activation handler. Its inherited opacity differs from the old disabled button.
   Preserve existing graph keys/pointers, numeric handlers, normalization, point IDs,
   64-point limit, Undo transactions and pixel algorithms. Add no toast or key handler.
5. The additional tab stop can blur a numeric input and finish its existing draft.
   Do not claim the gesture cannot commit that pending edit. Add no focus restoration,
   autofocus, new refs/effects/listeners or identity machinery. Enabled deletion still
   changes the conditional row through its existing path; native focus needs end review.
6. Cost: one sibling import edge to inspectorPrimitives; copy edge already exists.
   One Tooltip instance includes its existing Radix state/timers/listeners. No custom
   hook/controller/buffer or budget change. deleteSelectedPoint outer reads remain 5;
   price render bindings and actual source delta, with formal/emitted costs unknown.
7. Initial source review identifies six initial Curves renders and three rerenders in
   ToneWidgets.test.tsx needing its already imported TooltipProvider at the authorized
   end. Preserve behavior assertions and review any accessible-name expectations then.
   Do not edit readers or create tests now. Existing manual endpoint description is
   accurate; no initial required manual migration.
8. No command ID/parity/authority/provider/Cloud/schema/resource change. Rollback is
   the two products only; no data repair. Fixed bundle limits remain exact.
9. Final indexed architecture/adversarial-readers/matching UX GOs precede source grant.
   Writer returns files and whole checkout; frozen actual three-role SOURCE CLEAR
   precedes local source commit. Serial UX243 import, combined architecture and final
   records follow. Record falsified premises as dated DEVIATION here and obtain renewed
   GOs before reliance. Every Git mutation disables hooks; no main integration or push.

## Deferred acceptance and report

Unwritten/unrun: endpoint hover/focus/explanation, disabled pointer/Enter/Space refusal,
interior deletion, graph keyboard actions, channel changes, numeric draft blur, narrow
fit, speech/focus and TooltipProvider readers. At owner-authorized end, run one shared
frozen npm run gate per AGENTS (typecheck/build/vitest/both Playwright suites,
automation:check/automation:artifacts:check/docs:check) and native acceptance.
No tests/checks/scanners/type/lint/docs/whitespace/build/browser/server/install/gate
or new test material now, including diff --check. Report actual scope/cost/readers,
receipts/deviations/ownership/commit/import and every unknown. Prior UX241 four reader
files and UX226/UX236/UX229/UX213 obligations remain unmade. Loop ACTIVE.

## Indexed approvals (2026-10-02)

Architecture /root/history_admission_design, adversarial/readers
/root/native_controls_review and matching UX /root/handoff_actual_ux return GO at
1d08494a7ece6d0afd58a9c6464375672360eccb. No falsified premise or required correction.
Six initial Curves renders and three rerenders need deferred TooltipProvider alignment;
no existing Delete-name locator adds a migration. Role-button Space handling is
already excluded from canvas panning. Root records before sole engine grant to an
explicitly routed GPT-6.1 Sol worker with Fast/priority configured. Initial no-grant
wording becomes historical only after that grant. Actual review remains required.

## Actual source review (2026-10-02)

Sole GPT-6.1 Sol worker /root/curves_implementation returns both products and the
entire engine checkout at base 21c0feb3e4242ca8419e24fded5a166098db0a32. Frozen
ToneWidgets +14/−5 and toneWidgetsCopy +6/−0 receive SOURCE CLEAR from architecture
/root/history_admission_design, adversarial/readers /root/native_controls_review
and matching UX /root/handoff_actual_ux. No correction or deviation.

Visible Delete, endpoint predicate, callback, conditional row and geometry remain
exact. Four copy exports and TooltipButton add five bindings to the changed control
(3→8 distinct render reads). Deletion callback reads stay 5. One new sibling edge
and inherited Tooltip machinery; no custom hook/ref/effect/listener/handler. Shared
disabled opacity and numeric-draft blur consequence match the index. Six initial
and three rerender provider migrations remain unmade; no additional reader/manual
migration. Native focus/speech/fit, typing and formal/emitted costs remain unknown.
Root owns source commit and serial integration, then combined architecture/final
records. Source review does not qualify runtime or main; loop ACTIVE.

## Local integration and freeze (2026-10-02)

Root commits Curves plus records at 7b60cd09a30baaa79f9da65de2d67b37c698ae61,
then serially imports cleared Context source as e35d93bf96912021deaac983ad9a21b462a0443c.
That immutable product freeze contains three files +28/−8 against 21c0feb3, with
no manual edits. Context matches isolated 6bc0bd0d76ae8a096669143fc30bcc597735bf94
exactly. Aggregate src metadata: 53 files +1225/−347 against 9de9f76d and 49 files
+1199/−342 against 9250a7e1. No executable fit or runtime qualification is implied.
Hooks are disabled for all mutations; root owns both checkouts, main unchanged.
Combined architecture and independent final records follow this freeze.

## Combined source review (2026-10-02)

/root/combined_source_architecture returns SOURCE CLEAR for e35d93bf9 against
21c0feb3: three products +28/−8, no manuals, isolated Context comparison empty.
No correction, new deviation or migration. The existing AppShell TooltipProvider
and role-button Space exclusion compose with the new control; six initial/three
rerender provider migrations remain unmade. Context retains exact refusal guards
and inherited limits. Aggregate source counts match the integration record.
Independent final records follows; all owner-deferred qualification stays open.

Final /root/checkpoint_records_review returns RECORDS CLEAR for the frozen three-record
+76/−0 delta over e35d93bf9, with no correction or new migration. Root appends this
receipt only; product/manual freeze is intact. Local source checkpoint closes with
all native/type/formal/emitted/end acceptance deferred and the broader loop ACTIVE.
