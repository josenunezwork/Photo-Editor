# UX216 — Pristine Project Title

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and UX207/200/203.
Date: 2026-10-02. Clean engine baseline 6d450265a07d9d45fd156eb4e19af979d2b04d8c.
Root owns engine/records; a sole isolated Sol writer follows final indexed GOs.
Qualified main b2ddd3c1 stays fixed. All executable checks and new test material
are owner-deferred until the end. At initial indexing, no source approval had
been granted; final indexed GOs and actual receipts record the later grants.

## Evidence and goal

ProjectPanel.submitRename:183–190 starts asynchronous renameProject and closes
its dialog immediately. Window → Project Hub can open Detail with old name A
before that local IndexedDB mutation settles. libraryStore:663–670 later
publishes B for the same ID. ProjectsSection passes that project into mounted
Detail, whose [project.id] seed (:492–514) retains A. commitTitle:582–594 then
persists A on an untouched focus/Tab blur because A differs from canonical B.
This is a source-established delayed-write route; native timing is unrun.

Goal: pristine title follows canonical name and never writes untouched stale
text. Actual typing survives canonical updates; successful or refused current
submission releases edited ownership without replacing a newer draft.

## Ownership and suggested contract

1. Sole isolated writer owns only src/ui/projects/ProjectDetail.tsx title state,
   lifecycle, commit and input bindings. Root owns records/import. Preserve all
   UX200 ingest/Stop, UX203 snapshot feedback and UX207 composition. No store,
   persistence, Hub/disclosure/Notes/Cull/focus/layout/copy/public-API changes.
2. Add one initially false private edited ref beside the title state. Reset it
   in the existing project-ID layout setup; retain shown-project/generation
   setup/cleanup protection. Move only title seeding out of the ID-only passive
   disclosure effect into a title-only layout effect keyed [project.id,
   project.name], syncing only while pristine. Do not widen disclosure deps.
3. onChange claims edited ownership before its existing generation increment
   and queued draft update. Focus alone remains pristine. Preserve onFocus's
   suppression reset and native composing/229 guard as the first key handling.
4. commitTitle retains blur suppression and generation ordering. Read the live
   stored name, falling back to the shown name if that project is absent. A
   pristine commit adopts that name and returns without renameProject. Edited
   blank/equal trimmed text resets to canonical and becomes pristine. Other
   text retains the existing native rename call and target ID.
5. Use two-handler promise settlement so a thrown success-presentation callback
   is not classified as rejected native rename. On success, check shown project
   and exact generation, require the stored project still exists, release edited
   ownership outside the updater and use a guarded functional draft update with
   fresh stored name. New typing/navigation rejects older settlement.
6. Preserve current refusal message/toast and its guarded functional latest-name
   reset. Recheck shown project/generation after the observable toast before
   releasing ownership; release only when a live stored project exists. No ref
   mutation inside functional updaters. Keep the existing reader's literal
   latest-name lookup and guarded source-window shape intact.
7. Ordinary Escape keeps generation/suppression/preventDefault/stopPropagation/
   blur ordering, releases edited ownership and restores fresh stored canonical
   name (fallback shown name). Tagged composition remains untouched. No newly
   swallowed native exceptions or focus retry.
8. Cost one boolean ref, one title-only layout effect, one success callback per
   submitted rename and bounded canonical lookups. Existing useLayoutEffect,
   useRef and Library imports suffice. No new string state, resource, timer,
   listener, schema, authority or residency. Pixels/Undo/data/consent/provider/
   Stop/accounting/fixed bundle limits exact; emitted cost unknown. Rollback
   coherent title ownership/lifecycle/settlement changes.
9. Readers: ProjectDetail.test.ts:284 pins the current-refusal window and live
   lookup; interactions title focus/value, ProjectPanel async rename, Hub browser
   and UX14/207 sequences remain binding. No mandatory migration identified;
   final reviewers confirm. No reader/assertion/fixture/config/generated edits.
10. Independent final indexed architecture/adversarial-readers/matching UX GOs
    precede sole-writer branch/grant. Explicit return and actual frozen three-role
    CLEAR precede local commit/serial import/combined review. Falsified premises
    require dated DEVIATION and renewed GOs before reliance. Git hooks bypassed.

## Deferred acceptance and report

Unwritten/unrun: held Panel rename → Detail → untouched blur, canonical A/B/A,
typed ownership/equality, current success then external rename, older success/
refusal, missing project, observable toast reentry, navigation, Enter/Escape/IME,
focus/speech/fit/type/emitted output. At the authorized end run the frozen AGENTS
shared gate: typecheck/build/vitest/both Playwright suites, automation:check,
automation:artifacts:check and docs:check, plus native acceptance. No quick/test/
type/lint/docs/whitespace/build/browser/server/smoke/install/gate or new material
now. Report indexed/actual/combined receipts, exact diff/cost/readers/deviations,
commits and unrun limits. Source review never grants qualification/publication.

## Final indexed receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return final GO
at b0431b9eff6788292a2ba6719a2165d03b83bcff. No correction or mandatory migration.
Root records before branching/granting sole isolated Sol title writer. Preserve
current-refusal bounded source window as an actual implementation obligation.
Linear canonical-list reads and native scheduling/caret/IME/observer timing,
type/emitted/end qualification remain deferred. Explicit return and actual frozen
three-role CLEAR precede coherent local source commit and serial import.

## Actual source review and ownership return (2026-10-02)

Sole isolated GPT-6.1 Sol writer explicitly returns intake ownership at approval
25cb362ca716bce3df56ed256929a78a4911ef26, branch
codex/ux216-pristine-project-title. Root reads the complete ordinary diff:
ProjectDetail.tsx alone, +28/−5. Independent actual architecture,
adversarial/readers and matching UX return CLEAR without correction or mandatory
migration. The current-refusal literal lookup and bounded source window remain.

One initially false edited ref and a title-only layout effect implement pristine
sync without widening disclosure dependencies. Live-name commit, separate
success/refusal settlement, exact shown-ID/generation/existence guards and
post-toast ownership checks preserve newer drafts. Ordinary Escape restores the
fresh canonical name; the existing composition/229 guard remains first. No ref
mutations inside functional updaters. UX200/203, focus/markup/layout/copy and
native rename persistence stay exact.

Cost: one Boolean ref, one title layout effect, one success callback and linear
canonical-list reads. No imports, new string state/listeners/timers/resources/
schema/authority; emitted cost unknown. Held Panel rename, A/B/A scheduling,
caret/IME, reentry, stale settlement, missing projects, speech/fit/type/emitted/
end acceptance remain unrun. No tests/checks/new material. Root may commit the
returned local slice and serially import after all three actual CLEAR; combined
source and records review follow, without main/publication qualification.

## Combined source closeout (2026-10-02)

Root commits returned Title 808910e6 and serially imports as
882753fcff09fcbc1b0865f19a87d0b5cfa37ddf. Exact isolated comparison is empty.
Independent combined architecture returns SOURCE CLEAR at that immutable tree,
with Palette f2226f63 and Solo cf3b53a6 composed intact. Five products +53/−7
and corrected manual +9/−5; aggregate twenty-nine +581/−188 versus 9de9f76d,
broader twenty-five +555/−183 versus 9250a7e1. No correction or mandatory
migration. Source remains frozen for final records review. Owner-deferred
native/type/emitted/end qualification and new material stay unrun/unwritten;
main b2ddd3c1 fixed, both worktrees root-owned and broader loop ACTIVE.
