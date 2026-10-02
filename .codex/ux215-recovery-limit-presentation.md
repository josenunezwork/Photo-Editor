# UX215 — Recovery Limit Presentation

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, autosaveStatus,
sessionRecovery, CanvasView autosave/notification consumers and the manual.
Date: 2026-10-02. Clean engine baseline 4dd89bd4d9e0696016873aba9dabf7e5d0b01c2f.
Root alone owns engine product/docs/records. The isolated Export writer owns a
distinct checkout/product. Qualified main b2ddd3c1 stays fixed; the owner's
end-only instruction defers all executable checks and new test material.
Initial index grants no source approval.

## Evidence and goal

CanvasView's recovery loop includes dirty background tabs and publishes the
writer's retained outcomes. autosaveStatus:46–76 selects the worst retained code;
tabCount counts only tabs carrying that code. StatusBar places the indicator
beside the active document, while CanvasView:4736 also reuses its tooltip in a
persistent notification. The limit branch (:202) says “Too large” and “This
document is larger ... no checkpoint was written”, incorrectly implying an
active-document size refusal.

sessionRecovery.tiledSessionFitsBudget:1063–1081 can refuse document/metadata,
per-record, shared count or aggregate limits, including other tiled/legacy
records. A refused update can retain an older checkpoint. Limits remain exactly
256 MiB per record, 512 MiB aggregate, 24 records and 4 MiB metadata.
Goal: truthful affected-tab scope and a clear Save remedy without inferring a
specific limit cause or claiming that no checkpoint exists.

## Ownership and suggested contract

1. Root alone owns src/lib/platform/autosaveStatus.ts and the two existing
   recovery-badge references in docs/manual/performance-and-privacy.md (:350,
   :580). All records root-owned. No writer/storage/schema/status-consumer edits.
2. Import countNoun from @/lib/shell/copyFormat. Within state.code === 'limit'
   only, derive the tab scope with countNoun(state.tabCount, 'tab'). Existing
   shared scope and every other status branch remain exact.
3. Exact limit copy:
   - label: 'Recovery limit'
   - ariaLabel: 'Crash recovery reached a limit in ' + tab scope +
     ' — in each affected tab, save the project to keep your work'
   - tooltip: 'A document or shared recovery limit prevented checkpoint updates in '
     + tab scope + ' — in each affected tab, save the project to keep your work'
   Preserve the current no-period tooltip contract and existing persistent
   notification reuse; no new alert, live region, navigation or action authority.
4. Align only three neighboring comment statements: the header's per-tab limit
   explanation, the limit type bullet and the severity description. Explain
   retained per-tab document/shared refusal and saving to protect work. Do not
   promise saving clears the badge, remeasure budgets or sweep unrelated history.
5. Manual table uses the exact Recovery limit label/tooltip with {tab scope};
   explain within that existing reference that scope is '1 tab' or 'N tabs'.
   Existing troubleshooting badge list replaces Too large with Recovery limit.
   Its explanation names affected-tab checkpoint updates and possible older
   checkpoints, instructing Save in each affected tab. Keep storage-full remedy
   and data-clearing warning. No other manual additions or acceptance material.
6. Preserve codes, severity, count, snapshot identity, diagnostic privacy,
   notification dedupe, cleanup, publication, captures, persistence and Save
   authority. No document names, freshness claim, limit-reason schema or new
   resources. Data/pixels/math/Undo, consent/provider/Stop/accounting and fixed
   bundle limits stay exact. Cost one existing helper import and a limit-only
   count format/copy replacement; copyFormat is already eager/import-free.
   Source residency unchanged; emitted cost unknown. Rollback copy/comments/manual.
7. Readers: autosaveStatus.test.ts:144 requires the retained Save remedy;
   AutosaveProtectionIndicator derives metadata; CanvasView guide contract pins
   its helper call; the quota literal assertion stays exact. No mandatory reader
   migration identified; final reviewers confirm. No reader/assertion/fixture/
   config/generated edits or new test material.
8. Independent final indexed architecture, adversarial/readers and matching UX
   GOs precede source. Frozen actual three-role CLEAR precedes local commit,
   serial Export integration and combined/source/records review. Falsified
   premises require dated DEVIATION and renewed GOs before reliance. All Git
   mutations bypass hooks.

## Deferred acceptance and report

Unwritten/unrun: background and mixed retained outcomes, document/shared limits,
older checkpoint retention, per-tab remedy, native speech/live region and
persistent notification, longer badge fit, type and emitted output. At the
authorized end, qualify with the frozen AGENTS shared gate including
typecheck/build/vitest/both Playwright suites, automation:check,
automation:artifacts:check and docs:check. No tests/quick/type/lint/docs/whitespace/
build/browser/server/smoke/install/gate runs before authorization. Report exact
indexed/actual/combined receipts, diff/cost/readers/deviations/local commits and
unrun limits. Source review never implies native/runtime/landing qualification.

## Final indexed receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return final GO
at 8082ed1ae969cb0a96267360abfafb30c8f0b305. No correction or mandatory reader
migration. Root records before its sole engine product/manual edit. Actual
frozen three-role CLEAR precedes source commit. Retained notifications keep their
transition-time count under unchanged dedupe; current indicator can update.
No freshness/navigation promise. Narrow shrink-0 badge fit, native speech and
notification timing, type/emitted/end acceptance remain deferred.

## Actual source receipts (2026-10-02)

Root's frozen delta against approval 6126b2a8 is one product +12/−8 and manual
+9/−4. Independent actual architecture, adversarial/readers and matching UX
return CLEAR. No correction or mandatory reader/data migration. Exact limit-only
count/copy, three comment statements and two manual references match the contract;
other codes/severity/count/snapshot/notifications/writer/storage stay exact.
Cost one eager import-free helper and limit formatting; emitted unknown.
Root commits this local slice before isolated Export's serial import. All native
background/mixed/retained-checkpoint, speech/notification/fit/type/emitted/end
acceptance remains deferred. No runtime or landing qualification.

## Local combined source checkpoint (2026-10-02)

Root commits Recovery product/manual/records ac255f83, then records Export actual
reviews and future discovery in 73557b52. Isolated Export 03be97a8 serially imports
101e2252dfe902ce0fabe0a96ea593f897119f9e, the immutable source freeze. UX214 records
exact scope/totals and empty isolated comparison. Both checkouts are root-owned
and clean; main remains clean b2ddd3c1. Combined source/records review follows.
No tests/checks/build/browser/type/emitted/end acceptance, new test material,
main integration or publication occurred. Existing Color mocked-blur explanation
repair remains owner-authorized end work; broader loop ACTIVE.

## Combined review receipt (2026-10-02)

Independent combined architecture returns SOURCE CLEAR at 101e2252d, including
empty Recovery product/manual comparison with ac255f83. The eager formatter and
limit-only copy/comments/manual compose without writer/count/snapshot/dedupe,
resources, data/Undo, consent/provider/Stop or fixed-limit change. UX214 holds
exact combined totals/import metadata. No correction or mandatory migration.

Records review at 307d27be finds only two initial PLAN grant clauses needing
historical wording; root corrects them and appends the combined receipt with
source frozen. Final appended-records review follows. Background/mixed/older
checkpoint, notification/speech/fit/type/emitted/end acceptance and publication
remain deferred. No executable qualification or new test material.
