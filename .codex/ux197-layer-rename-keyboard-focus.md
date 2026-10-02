# UX197 — Layer Rename Keyboard Focus

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md; LayersPanel rename,
row keyboard/filter/focus paths, editorStore setLayerName/documentReplacementEpoch,
lib/shell/focusLayer and existing Layers/UX14 readers. Date: 2026-10-02. Source
baseline ef04e471a inherits UX191–195; root engine records7fe81fdc currently own the
frozen separately reviewed CloseDocumentDialog delta. Qualified main b2ddd3c1 stays
fixed. Owner broadens app areas/agents and defers all acceptance/new test material.

## Evidence and goal

PanelDock mounts normal/Essential Layers. Native F2 on the name button starts rename
(LayersPanel:2779); replacement input uses autoFocus (:2702). Non-IME Enter/Escape
(:2227) commits/cancels and clears renamingLayerId (:1508/:1524), removing focused
input without a row focus handoff. Row navigation requires the row itself to be
the event target (:1343). Native focus loss is inferred from that removal, not
observed in a browser. Existing focusLayerRow schedules an unguarded frame against
the latest list; it is not an appropriate owner for this new handoff.

Goal: explicit keyboard rename exits may focus their still-current row immediately
after replacement, preserving subsequent row navigation. If exact ownership or
eligibility cannot be established, decline once. Blur keeps its chosen destination.

## Ownership and suggested contract

One GPT-6.1 Sol writer solely owns src/ui/panels/LayersPanel.tsx in attached isolated
intake, branched from an explicit final indexed approval-record SHA. Root owns engine
Close/records and serial integration. Writer is not alone, preserves other edits,
and explicitly returns before root reads/commits/imports actual source. No source
until final independent architecture/adversarial/readers/matching UX indexed GOs.

1. Add one private nullable rename-exit claim ref and one no-dependency layout effect;
   no state tick, frame, timer, listener, polling, mount callback or Row prop/ref API.
   Reuse OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR through its existing import boundary.
2. Only existing non-IME Enter/Escape may supply event.currentTarget for a claim.
   Capture exact input, layer/row, panel/list nodes and native replacement epoch
   before commit/cancel. Require input native focus and rendered document identical
   to current native document for claim admission. Failure declines focus only;
   existing rename behavior still runs. Retire any earlier claim before attempting
   another exit, and when startRename or ordinary blur occurs.
   Install the validated capture object in the sole slot before native rename work.
   Its exact identity must survive retirement for the outer call to arm it.
3. After existing synchronous rename/cancel work succeeds, arm with the exact native
   post-command document only if input ownership and replacement epoch remain current,
   immediately before clearing renamingLayerId. A thrown command arms nothing. Preserve
   renameCancelledRef's current blur suppression, trimmed/unchanged/empty handling
   and exact single reversible command. Ordinary setLayerName does not bump the
   replacement epoch; actual replacement/restoration does (editorStore:1559/:4247).
   Arm requires slot === captured candidate and consumes it before its existing
   post-command guards. The cancellation-suppression early return and native-command
   catch clear only that exact surviving candidate; catch rethrows the identical
   error without closing/resetting rename or changing native recovery. A pre-closure
   layout consumes and declines the capture; outer arm cannot reconstruct or retry it.
4. Consume the sole slot at the first committed layout evaluation, before every
   final check. Require rename closed, input detached, captured current/connected
   panel/list and exact originating visible layer row still present; rendered and
   native documents both equal captured post-document and native epoch matches.
   Same originating DOM document, foreground/visible document, fresh null/body focus,
   visible root/destination and no hidden/inert/aria-hidden ancestry or open app
   focus layer are mandatory. Focus once; every failed check permanently declines.
   Never wait for a later commit, visibility change, row remount or returned focus.
5. Focus changes no selection/active layer/filter/expansion/History. Keep existing
   focusLayerRow, reveal/scroll, pointer/Tab blur, IME, public input/row contracts,
   copy/geometry and store actions unchanged. No schema/native pixel/capability/
   provider/consent/Stop/resource/accounting/limit change. One private claim/type/
   guard, one ref/layout hook and small selector edge; references retain no copied
   pixel bytes. Emitted cost unmeasured. Rollback removes one panel focus delta.
6. Suggested shape may vary only with justified recorded evidence. Falsified premise
   or mandatory migration stops source; root records dated DEVIATION before correction
   and renews approvals. Actual independent three-role review follows explicit return,
   before coherent local source-only commit/serial import.
7. Existing F2 trimmed commit/Escape cancellation, unfinished rename under external
   active-layer change, row navigation/reveal and row-width readers require no
   mandatory migration in initial inventory. Do not add/edit readers, tests, cases,
   assertions, fixtures, scripts, config or packages. No tests/checks/scanners/diff-
   check/type/lint/docs/build/browser/server/install/gates. Git mutations bypass hooks.
   Local only; qualified main waits for owner-authorized combined frozen end gate.

## Deferred acceptance and report

Unwritten/unrun: Enter/Escape followed by row arrows, unchanged/empty/trimmed names,
exact History/Redo, ordinary pointer/Tab blur, IME, filter-removal decline, active-layer
changes, exact document replacement/ABA, hidden docks/open focus layer, competing
focus/window loss, Strict/unmount/layout replay and focus reentry. Focus/speech/fit/
typing/emitted cost and shared end gate remain deferred. End gate includes typecheck/
build/vitest/both Playwright suites/automation:check/automation:artifacts:check/
docs:check plus AGENTS requirements. Report full diff, native source/owner/lifetime
proof, indexed/actual receipts, costs/readers/migrations/deviations/explicit return,
local commit/import and every unrun witness. Source clearance is not qualification.

## Pre-source receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return final indexed
GO at cefcc94128098b3a323618949df8113a5e29c6ed. No correction or mandatory migration.
Post-command document capture, unchanged replacement epoch, exact originating DOM
ownership, first-layout consumption and fresh focus/visibility guards are approved;
native focus loss remains inferred. Root records before isolated branch/handoff.
CloseDocumentDialog source is independently CLEAR and locally committed at a3ac3bf3;
the isolated writer receives that inherited source through the explicit approval
record base. Root owns engine records, writer owns only isolated LayersPanel until
explicit return. All native/executable/new-material acceptance remains deferred.

> **DEVIATION (implementation, 2026-10-02):** Actual adversarial review falsifies
> retirement completeness in the returned +86/−5 delta. Capture returns a local
> pre-command candidate while the sole slot remains null; blur/start/new exit retire
> only that slot. Synchronous native rename notification can blur and restore the
> same input before the outer command returns, allowing arm to revive the retired
> local candidate. Prior actual architecture/matching UX CLEAR is superseded; root
> holds commit/import and leaves source frozen. The proposed correction stores the
> capture identity in the existing slot and requires surviving exact identity before
> arming. Pre-closure layout and thrown-command cleanup are independently reviewed
> before corrected indexed GOs and renewed sole-writer handoff. No correction is
> implemented yet; all native reentry/executable/end witnesses remain deferred.

## Corrected proposed contract (2026-10-02)

Independent architecture identifies the minimum surviving identity fix: capture
installs its exact candidate, arm requires and consumes that identity before current
post-command checks, and the early cancellation return/native-command catch clear
only their matching candidate. Same-error propagation and all existing rename order
remain exact. No extra ref/generation/phase/state/listener is added. First pre-closure
layout may conservatively decline; no retry or revived focus debt. Source stays
frozen at the original returned +86/−5 pending renewed corrected indexed three-role
GOs and sole-writer handoff. Prior actual CLEAR dispositions remain superseded.

## Corrected pre-source receipts (2026-10-02)

Renewed independent architecture, adversarial/readers and matching UX return final
indexed GO at 4739d0b9ed78c0aebf816d7ece143bb6219806ab. No further correction or
mandatory migration. Root records before updating the isolated approval-record base
while preserving its original frozen dirty Layers delta. Sole writer receives only
the scoped surviving-identity/early-return/same-error correction and explicitly
returns before renewed actual three-role review. Original +86/−5 source remains
uncommitted and NO-GO until corrected. Current engine includes separately cleared
local slider Undo commit 05e54703; all acceptance/new material remains deferred.

## Corrected actual-source receipts (2026-10-02)

The sole isolated writer explicitly returns ownership at fixed HEAD
5f6e9ad786cc731b59b35e2b3bcd6cb3ce8f6410 with only LayersPanel changed, full corrected
delta +97/−7. Root reads the complete diff. Fresh independent architecture,
adversarial/readers and matching UX reviews all return ACTUAL CLEAR for that full
corrected source. No further correction or mandatory migration is identified.
These receipts supersede the initial actual dispositions for the original +86/−5
candidate; that candidate was never committed or imported.

Capture installs its validated object before native rename work. Arm requires its
surviving exact identity and consumes it before post-command guards. Ordinary blur,
new rename/exit and pre-closure layout therefore retire it permanently. The early
cancelled return and native-command catch clear only their matching candidate;
the same error is rethrown without closing/resetting rename. All original document/
epoch/DOM/focus/visibility guards and native rename, Row API, IME, selection/filter/
History behavior remain exact. First layout consumes once, with no reconstruction,
retry or asynchronous handoff.

The full slice retains one private claim/type, visibility guard, ref/layout hook,
capture/arm helpers and existing selector import. Two short-lived records share
existing DOM/model references in one slot and copy no pixel bytes. Empty layouts
read/clear the slot; eligible claims perform bounded DOM/ancestor-style checks.
No additional state/generation/phase/listener/timer, public API, data migration,
authority/resource/accounting/limit change is introduced. Emitted cost is unmeasured.
Root owns both checkouts and records these actual receipts before a source-only
isolated commit and serial import. Every native reentry/blur/throw/layout/focus/IME/
filter/replacement/Strict/accessibility/type/fit/end-gate witness remains deferred.
Source clearance does not qualify runtime behavior or authorize landing.

## Local integration (2026-10-02)

Actual receipts are recorded at f0adc01a before isolated source-only commit
cb449172075f7fc286da81512c0aef87548d66de and serial engine import
8e701bf43816e40f376572e3cb6d35d06c58759d. Exact isolated/engine Layers comparison is
empty. Both checkouts return clean to root; no original +86/−5 commit exists.
Final independent combined architecture returns SOURCE CLEAR on immutable
8e701bf43816e40f376572e3cb6d35d06c58759d: nine products +153/−22 versus 9de9f76d,
with the prior eight product deltas unchanged and Layers added as the ninth.
The previous six remain equal to ef04e471a.
No correction or mandatory migration. All native/executable/accessibility/type/
fit/end-gate acceptance remains deferred; no main integration/publication occurs.
