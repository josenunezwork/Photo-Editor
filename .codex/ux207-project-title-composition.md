# UX207 — Project Title Composition

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX15/200/203,
ProjectDetail title lifecycle, ProjectHub composition/Escape, native rename and
readers. Date: 2026-10-02. Clean engine baseline
57199654277273154a05ffe7a7258a2cc9c452b2. Root owns engine/records, serial with
distinct UX206 History; isolated UX205 owns Export. Qualified main b2ddd3c1
stays fixed. Initial index grants no source approval.

## Evidence and goal

ProjectDetail:1249 handles Enter/Escape without composition checks. Composing
Enter prevents default and blurs; onBlur invokes commitTitle:582 → renameProject
→ fresh-row IndexedDB mutation. Composing Escape resets/generates/suppresses and
blurs. LayersPanel:2318 and ProjectHub:319 establish native composition/229 guards.
Goal: composing keys settle through the input method before keyboard commit/
cancel. Operating-system composition behavior remains unwitnessed.

## Ownership and suggested contract

1. Root owns only src/ui/projects/ProjectDetail.tsx after final indexed
   architecture/adversarial/readers/matching UX GOs. Preserve UX200/203 exactly.
   No store/Hub/persistence/copy/test/DOM/command changes or source move.
2. At existing title onKeyDown start, if nativeEvent.isComposing or
   nativeEvent.keyCode === 229, stopPropagation only for Escape then return.
   Do not prevent input-method default. Ordinary Enter/Escape bodies,
   onBlur/onChange/onFocus, draft/generation/refusal/persistence stay exact.
   No new hook/ref/listener/composition state/timer/replay/fallback blur.
3. Guarded Escape cannot reach Hub navigation. Explicit scope is tagged/229
   events; no broader platform input guarantee or automatic rename authority.
4. Readers: ProjectDetail.test:284 current-refusal source window,
   projects-browser/culling/responsive/UX14 title focus/value, Hub/Layers native
   precedents. No mandatory migration found; final indexed review confirms.
   Falsified claims require dated DEVIATION and renewed GOs before reliance.
   Frozen actual independent review precedes local source commit.
5. Cost one event-time conditional; no pixels/data/Undo/provider/Stop/consent/
   resources/accounting/fixed-limit changes. Emitted cost unknown; rollback
   sole guard. Root owns records/serial integration; no overlapping writer.
6. No tests/readers/cases/assertions/fixtures/scripts/config/packages/generated
   files change. Every executable check/test/type/lint/docs/whitespace/build/
   browser/server/install/gate and new test material is deferred. Bypass Git
   hooks. Source review never grants landing/publication; main stays fixed.

## Deferred acceptance and report

Unwritten/unrun: native composing Enter/Escape/229, ordinary commit/cancel/blur,
async rename/refusal/Hub navigation, focus/speech/typing/fit/type/emitted output.
End gate includes typecheck/build/vitest/both Playwright suites,
automation:check/automation:artifacts:check/docs:check and AGENTS requirements.
Report exact indexed/actual receipts, diff/cost/readers/commit/deviations and
unrun witnesses. Loop remains ACTIVE.

## Pre-source receipts (2026-10-02)

Final independent architecture, adversarial/readers and matching UX return GO
for exact indexed 0f62f090518f7e7eeb1c4043bddf07584e6af5e0. No correction or
mandatory migration. Root records before sole title guard, serial with UX206;
isolated UX205 owns distinct Export. Tagged/229 input and bubbling Hub Escape
boundary match the native precedents. Frozen actual review precedes local commit.
All native/title/refusal/type/emitted/end acceptance remains deferred.

## Actual source receipts (2026-10-02)

Root freezes the sole ProjectDetail +4/0 delta against approval record
1a037d400a80a623bce70f4797cf3d0978fe2b11. Independent architecture,
adversarial/readers and matching UX return CLEAR; no correction or migration.
Early tagged/229 guard and composing-Escape propagation stop match exactly;
ordinary settlement/cancel/blur/generation/refusal/persistence and prior UX200/
203 remain unchanged. Cost one event-time conditional, no new hook/ref/allocation;
emitted cost unknown. Reviewed History commits first at ed6c4c20; title source
remains exact through that records/source commit. Root commits title locally.
Combined source/records review follows isolated Export return/import. Every
native/title/refusal/type/emitted/end witness remains deferred.

## Combined closeout receipt (2026-10-02)

Independent combined architecture returns SOURCE CLEAR for source freeze
9f1a54d07: the title guard composes with reviewed History and corrected Export,
preserving UX200/203 and the ordinary title lifecycle. No correction or mandatory
reader migration. Independent records review returns CLEAR at 9a47d91d. UX205's
combined receipt records exact aggregate counts, source identity and deferred
acceptance; final appended-records review follows. Root keeps source frozen,
both checkouts root-owned and main fixed. All native/title/refusal/type/emitted/
end-gate qualification remains deferred.
