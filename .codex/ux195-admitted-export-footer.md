# UX195 — Admitted Export Footer

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md; ExportDialog submit,
private exportProgress/partial recovery, MenuBar submitExport and native composite
export targets/progress contracts. Date: 2026-10-01. Engine baseline9250a7e11ec20791d5a232b039f5164694c9ea17;
qualified main b2ddd3c1 stays fixed. All executable acceptance/new material deferred.

## Evidence and goal

ExportDialog:759 captures runTargets and total before real onSubmit:784. MenuBar
passes those admitted target names into native encoding; native filename normalization
remains in place. Plain A.png retains that name. File name/size configuration remains
editable while encoding. Footer:1509–1511 instead derives name/count from current
downloadTargets. Single export A.png → held native encode → edit name B makes footer
say B while native still downloads A. Removing a batch target can similarly say
1 file while existing progress/aria still describe the admitted 2-file run.
These are source-backed native routes; native encode timing/visible delivery unrun.

Goal: while exporting, footer names/counts the admitted run; idle form, preview,
partial recovery and native export behavior remain unchanged.

## Ownership and suggested contract

One GPT-6.1 Sol writer solely owns src/ui/dialogs/ExportDialog.tsx in isolated
agent-intake-clarity, branched from explicit final indexed receipt SHA. Root owns
engine Cull/records, never edits isolated while writer owns it; writer must not
revert others and explicitly returns before root review/commit/serial import.

1. Extend the existing private exportProgress record with a nullable captured
   single-file name. Derive from admitted runTargets only for total===1. Preserve
   that scalar in initial and onProgress records. Retain no additional target array.
2. Footer while exporting uses admitted total/name from that existing record;
   preserve current draft name/count when idle. Do not substitute an edited draft
   name for a held admitted name. Exact helper/field spelling may vary with recorded
   evidence. No new hook/ref/effect/public prop/control/copy text or disabled behavior.
3. Preserve onSubmit targets/scope/metadata/bit depth/signal/progress, synchronous
   completed-ref semantics, Stop-at-file-boundary, exact outcome/partial fingerprints,
   Remaining/Restart, catch/finally/close and preview updates. Do not change encoding,
   transparent PNG, native save permissions, data/Undo/resources/accounting/limits.
4. Final indexed architecture/adversarial/readers/matching UX GOs precede source;
   actual independent three-role review follows explicit writer return, before local
   source-only commit/serial integration. Falsified premise or mandatory migration
   stops implementation; root records dated DEVIATION and renews review before reliance.
5. No tests/readers/scripts/config/packages/cases/assertions/fixtures, tests/checks/
   scanners/diff-check/type/lint/docs/build/browser/server/install/gates. Local only;
   qualified main waits for the owner-authorized combined frozen end gate.

Cost: one scalar on already allocated progress records and bounded footer projection;
no new state hook/owner/native work/array retention/schema/authority. Emitted cost
unmeasured. Existing progress, partial recovery and footer readers need final inventory;
initial discovery identifies no mandatory migration. Rollback is one dialog hunk,
without data repair/backfill. Architecture discovery completes before final approval.

## Deferred acceptance and report

Unwritten/unrun: single held native A export with B draft edit; batch target edits
while admitted count remains stable; progress callbacks, no-progress encode, Stop,
partial failure/Remaining/Restart, close, fresh export after failure, draft preview/
quality/scope changes, focus/speech/narrow fit/typing/emitted fit. Owner-authorized
shared end gate includes typecheck/build/vitest/both Playwright suites/automation:check/
automation:artifacts:check/docs:check plus AGENTS requirements. Report complete diff,
indexed/actual receipts, native target/presentation boundary, cost/readers/migration/
deviations/explicit return/local commit/import and every deferred witness.
Source review does not qualify native/runtime/typing/bundle fit or publication.

## Pre-source filename precision (2026-10-02)

Replacement architecture source trace confirms MenuBar passes admitted target.fileName,
while runCompositeExport retains normalizeExportFileName/canonicalExportFileName
before native download. Footer captures the submitted target name; this slice does
not promise byte-identical download names for unusual repeated extensions or alter
normalization. Plain A.png→B draft chronology remains supported. No source changed;
final indexed architecture and renewed matching/adversarial confirmation remain open.

## Narrowed pre-source receipts (2026-10-02)

Independent replacement architecture and renewed adversarial/readers/matching UX
return final indexed GO at783b4b5def8d63d31b6111aacd7fb7ea5ac42876 after transient
capacity errors. Nullable admitted single-file name is captured only for original
total1, carried in initial/every progress record; pending unknown name is omitted
with existing count wording, never replaced by edited draft name. Original batch
Remaining count and all lifecycle/native normalization boundaries stay exact. No
further correction or mandatory migration. Root records before an explicit isolated
receipt branch/sole GPT-6.1 Sol writer handoff; actual review follows explicit return.
Every native/executable/end witness remains deferred.

## Returned source review (2026-10-02)

The sole isolated writer explicitly returns ownership with HEAD still c1861dd9 and
only ExportDialog changed (+11/−6). Root reads the full frozen delta. Independent
actual architecture, adversarial/readers and matching UX reviews return CLEAR
against c1861dd9a44ad83e98aeac726a388172b4dc0105. The admitted singleFileName scalar
is captured for original total1, carried in initial/every callback record and used
only by the pending footer. Missing or empty names omit separator/name, with no
draft fallback. Original batch totals for Remaining and the exact idle expression
are preserved. Native filename normalization and all Stop, partial/fingerprint,
completed-ref, catch/finally/close, preview and resource paths stay unchanged.

No correction, deviation or mandatory reader migration. Existing progress/control/
copy forms and the load-bearing [open] effect reader remain compatible. Cost is one
existing-string reference in each existing progress record and bounded rendering;
no new hook/ref/effect/import/array/public prop/schema/authority/accounting/limit.
Emitted cost is unmeasured. Root owns both checkouts before local source-only commit
and serial import. All native/visible-delivery/focus/speech/narrow-fit/type/emitted-
fit/end-gate acceptance remains unwritten/unrun and unqualified. No tests, checks,
builds, browser/server work, installs or new acceptance material are run or added.

## Local integration (2026-10-02)

Root records actual clearance at118964d5 before source-only isolated commit
2e5641ac644ff35097eadcfd118057dee99c116d. Serial engine import is
ef04e471a7043f97c8cbf0a4044b22d0fab499a6; exact Export source comparison is empty.
Both checkouts are clean and root-owned at integration. Combined UX191–195 source
is frozen at ef04e471a across six products (+38/−11 versus9de9f76d); the broader
Cull/Export pair is +12/−6 versus9250a7e1. Independent combined source review follows
on that exact commit. All acceptance, emitted measurement, landing and publication
remain deferred; the primary qualified main stays fixed.

Independent combined architecture returns SOURCE CLEAR at exact ef04e471a: all six
product deltas compose with retained proof/Stop/uncertainty, canonical dedupe/MCP,
Cull Escape/Hub and native export/partial boundaries. No further correction or
mandatory migration. Prior four products equal50672e516; isolated Export equality
holds. No added native operation, retained target array, authority, resource owner
or limit. This source disposition qualifies no native/executable/type/fit/end gate.
