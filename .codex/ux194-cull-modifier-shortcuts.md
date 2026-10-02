# UX194 — Cull Modifier Shortcuts

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md; CullMode keyboard
listener, cullKeys mapping, libraryStore rating/flag setters and canonical libraryDb
project updates. Date: 2026-10-01. Clean engine baseline 9250a7e11ec20791d5a232b039f5164694c9ea17;
qualified main b2ddd3c1 remains fixed. Owner expands app areas/agents and keeps all
acceptance/new material deferred until the round ends.

## Evidence and goal

ProjectDetail:1329 admits Cull over the visible populated project; CanvasView:9790
mounts its overlay. Cull root focuses on mount (:669). Capture listener :588–655
maps event.key without modifiers. Native Cmd/Ctrl+P on its root/control maps p→Pick,
prevents default and calls applyFlag (:482), saving through libraryStore:782 and
libraryDb:781 before advancing. Cmd/Ctrl+0 can clear a rating through setter:756.
Canonical IndexedDB completion precedes acknowledgment. This is source reachability,
not observed native Print/zoom timing. Shift uppercase aliases are deliberate.

Goal: modifier chords do not enter Cull's bare-key metadata/navigation path, while
Escape retains its existing close boundary. Preserve mappings, bare/Shift behavior,
native controls, modal boundaries and writes.

## Ownership and suggested contract

Root solely owns src/ui/projects/CullMode.tsx, one early guard in onKeyDown, in
engine. Separate isolated UX195 Export writer owns only ExportDialog. Root owns
records/serial integration; no overlapping checkout writers. Preserve prior slices.

1. After the existing text-entry guard, return for event.metaKey || event.ctrlKey ||
   event.altKey only when event.key !== 'Escape', before mapping/consumption. Do not
   reject Shift. Modified Escape retains the original Cull close/pending/failure/
   higher-modal handling and never leaks into the underlying Hub handler.
2. Leave key mapper, native Space control exception, higher modal guard, completion,
   navigation, flag/rating admission/receipt/advance and mounted listener lifetime
   unchanged. Global keymap already rejects normal Print/zoom chords while Hub is
   open (keymap:670); this slice widens no editor command availability.
3. No import/copy/state/ref/allocation/API/schema/Cloud/authority/resource/accounting/
   limit change. Do not repair existing stored metadata. Rollback removes one guard.
4. Final indexed independent architecture/adversarial/readers/matching UX GOs precede
   source. Actual source review precedes local commit. Falsified premise/migration
   stops implementation; root records dated DEVIATION before corrective reliance.
   Suggested shape may vary only with evidence recorded in the closing report.
5. No tests/readers/scripts/config/packages/cases/assertions/fixtures or execution:
   tests/checks/scanners/diff-check/type/lint/docs/build/browser/server/install/gates
   remain owner-deferred. Local only; qualified main waits for the shared end gate.

Cost: one boolean guard, existing modifier/key reads. Emitted cost unmeasured. Matching
UX discovery GO; no mandatory migration in Cull persistence/preview/key mapping and
home-library browser readers. Bare keys/native Space/modal positives remain valid.

## Deferred acceptance and report

Unwritten/unrun: modified P/X/U/digits leave canonical metadata/current photo/pending
write/completion unchanged; actual Print/zoom/default delivery; bare/Shift persistence,
modal/text/native Space, focus/speech/typing/emitted fit. Owner-authorized frozen end
gate includes typecheck/build/vitest/both Playwright suites/automation:check/
automation:artifacts:check/docs:check plus AGENTS requirements. Report full diff,
indexed/actual receipts, cost/readers/migration/deviations/local commit, all deferred
witnesses. Source clearance is not native/runtime/typing/fit/landing qualification.

> **DEVIATION (implementation, 2026-10-02):** Pre-source indexed adversarial review
> falsifies the blanket modifier return's preservation premise. ProjectHub:434
> accepts unprevented modified Escape, clears only hubProjectId (libraryStore:1018),
> and can move focus behind Cull (ProjectsSection:450); a later Escape closes Hub
> and unmounts Cull without its pending/failure-aware close. No source was edited.
> The corrected suggested guard excludes Escape from the modifier return, retaining
> its exact existing mapped close path. Renewed indexed three-role GOs precede source.

## Corrected pre-source receipts (2026-10-02)

After transient model capacity errors, independent renewed architecture, adversarial/
readers and matching UX return final indexed GO at783b4b5def8d63d31b6111aacd7fb7ea5ac42876.
These supersede the earlier blanket-return GOs/NO-GO. Exact corrected key/modifier
predicate preserves Cull-owned Escape and queued/failure-aware close, rejecting other
modified mapped actions before consumption. No further correction/migration. Root
records before one engine guard; actual independent review follows. All acceptance
and new material stay deferred; no native/runtime/type/fit qualification.

## Source closeout (2026-10-02)

Root implements exactly one guard in CullMode after the text-entry exclusion and
before cullKeyAction: non-Escape Meta/Ctrl/Alt chords return without consumption.
Shift and every Escape retain their existing paths. Full actual one-line diff
against c1861dd9a44ad83e98aeac726a388172b4dc0105 receives independent architecture,
adversarial/readers and matching UX CLEAR. Source trace retains the underlying Hub's
defaultPrevented boundary, Cull's higher-modal/native-control handling, canonical
rating/flag completion and queued/failure-aware close. No further deviation or
mandatory reader migration. No import, state, ref, copy, allocation, native call,
schema, authority, accounting or limit change; emitted cost remains unmeasured.

Root remains sole engine writer. This local source slice is complete by inspection;
all modified-key/default-delivery, bare/Shift/native Space, Escape idle/pending/
failure/modal, canonical metadata/completion, focus/speech/typing/emitted-fit and
shared end-gate witnesses remain unwritten/unrun and unqualified. No tests, checks,
builds, browser/server work, installs or new acceptance material are run or added.
Qualified main remains fixed until the owner-authorized combined frozen end gate.
