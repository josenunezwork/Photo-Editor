# UX213 — Pinned Readout Rename Cancellation

Read first: AGENTS.md, PLAN.md and docs/agents/spec-authoring.md.
Date: 2026-10-02. Engine baseline f2f9c8c3, clean codex/agent-engine-ux.
Root owns this product slice; isolated UX212 owns ProjectsSection after approval.
Qualified main b2ddd3c1 stays fixed. The owner's end-only testing instruction
defers every executable check and new test material; work remains local.

## Evidence and goal

PinnedColorReadoutRow's Escape (ColorPanel:1002–1005) queues the stored-name
reset, then synchronously blurs. commitName (:964–972) still captures the edited
nameDraft and invokes onRename. The real colorSamplerSlice.renamePinnedColorSampler
(:109) persists and publishes that changed name. Escape can therefore rename
“Sky tone” to the canceled “Temporary” draft. Native execution is unrun.

ColorPanel.test.tsx:998–1005 explicitly isolates its keyboard assertion from the
acknowledged blur-ordering defect by mocking blur. That reader does not qualify
native cancellation. Discovery and independent architecture confirm a private
synchronous suppression scope can preserve the existing normal rename paths.

Goal: Escape restores the stored name and leaves through the existing blur
without calling onRename for that canceled draft. Later edits retain ordinary
Enter/blur/blank behavior, including when the Escape blur is absent or throws.

## Ownership and suggested contract

Root alone owns private PinnedColorReadoutRow in src/ui/panels/ColorPanel.tsx.
No sibling writes engine. Root owns all records. Final indexed independent
architecture, adversarial/readers and matching UX GOs precede source; actual
frozen three-role CLEAR precedes coherent local commit and combined review.

1. Add one initially false boolean ref beside nameDraft using already imported
   useRef. commitName returns immediately while that ref is true.
2. Keep Escape's existing setNameDraft(record.name). Immediately before the
   existing synchronous blur, set the ref true. Wrap that blur in try/finally
   which always clears the ref. No persistent one-shot flag, focus/change
   handler or later-event cleanup. Do not swallow a thrown blur.
3. Preserve Enter, ordinary blur trimming/rename, blank-name restoration, key
   behavior and native focus departure. Existing record-ID keys and record.name
   synchronization effect remain exact. IME behavior is unchanged and unqualified;
   no new composing/key-code guard. No copy, label, layout or color/pixel change.
4. Cost: one ref plus constant-time guards per mounted row under the existing
   24-record cap. No imports, effects, state, listeners, timers, storage/schema,
   public API, authority, resource or residency changes. Pixels/algorithms,
   History/Undo, consent, Stop, provider/accounting and fixed bundle limits stay
   exact; emitted cost unknown. Existing persistence failure semantics remain
   untouched; no durability guarantee is added. Rollback the row ref/guard/wrapper.
5. Existing readers: pinned sequence ColorPanel.test.tsx, colorSamplers.test.ts,
   slices.test.ts, ColorPanel.rowWidth and NumberInput.widthBudget contracts,
   memoization/shared UI readers. No behavioral migration found. The mocked-blur
   reader's explanation becomes stale: record its existing-reader correction and
   native acceptance for the owner-authorized end; do not edit it now or treat
   its current pass as proof. Final independent review confirms readers.
6. Falsified premises require dated DEVIATION and renewed GOs before reliance.
   No reader/assertion/fixture/config/package/generated changes or new test
   material. All tests/checks/type/lint/docs/whitespace/build/browser/server/
   install/gates are deferred. Git mutations bypass hooks.

## Deferred acceptance and report

Unwritten/unrun: native Escape preserves stored name, missing/throwing blur,
later Enter/Tab rename, blank restoration, external name refresh, row replacement,
composition, native focus/speech, fit, typing and emitted cost. At the authorized
end, repair the stale existing-reader explanation and qualify the native sequence
with the frozen AGENTS shared gate, including typecheck/build/vitest/both
Playwright suites, automation:check, automation:artifacts:check and docs:check.
Report exact indexed/actual/combined receipts, diff/cost/readers/deviations,
local commit and unrun limits. Source review never implies native/runtime/type/
emitted/landing or publication qualification.

## Final indexed receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return final GO
at 27f03034. No design correction or behavioral migration. The stale existing
mocked-blur explanation remains an explicit deferred end repair. Root records
approval before its sole private-row edit; frozen actual three-role review
precedes local commit. Every native/type/emitted/end acceptance remains deferred.

## Actual source receipts (2026-10-02)

Root's sole private Color row delta is +8/−1 against approval f7d1b227.
Independent actual architecture, adversarial/readers and matching UX return CLEAR.
No source correction or behavioral migration. One initially false ref, early
commit guard and Escape try/finally match the contract; normal rename/blank/props/
labels/layout/IME/store paths stay exact. Cost one ref per row within 24, no
import/effect/resource change; emitted unknown. Root commits this coherent local
slice before serial UX212 import. Mocked-blur explanation repair and every
native/type/emitted/end acceptance remain deferred. No qualification is claimed.

## Local combined source receipt (2026-10-02)

Root commits the reviewed Color slice/records as f5ff1885. Serial UX212 import
317742e47 freezes the combined source; UX212 records exact aggregate counts and
import identity. The two changed products preserve their earlier independent
improvements; other twenty-three products remain exact. Combined independent
review follows. Existing mocked-blur explanation repair and all native/type/
emitted/end-gate acceptance/publication remain deferred; main stays fixed.

## Combined review receipt (2026-10-02)

Independent combined architecture returns SOURCE CLEAR at 317742e47. The Color
row's scoped suppression and preceding native sampler changes compose without
normal rename/blank/prop/record/cap changes. UX212 holds exact aggregate/import
metadata. Independent closeout records review is CLEAR at 27f46ea5; appended
receipt review follows with source frozen. Known existing-reader explanation
repair and every native/type/emitted/end acceptance/publication stay deferred.
