# UX219 — Linked Batch Export Names

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and the native
batchExport/ProjectPanel/ProjectDetail resolution paths and DT7 readers.
Date: 2026-10-02. Clean engine baseline fac9c8f880785237fb940487ba3379320fe47359.
Root alone owns engine products/manual/records; an isolated Sol writer owns
distinct UX220. Qualified main b2ddd3c1 stays fixed. All executable checks and
new test material are owner-deferred. Historical initial indexing issued no source grant.

## Evidence and goal

ProjectPanel.resolveDocumentFile:212–223 and ProjectDetail's matching resolver
return permission-granted handle.getFile unchanged. Snapshot refs instead reach
projectDocumentToFile and PNG encoding. runProjectExport:168–205 nevertheless
passes either File to download under the planner's .png name. Bulk ingest admits
JPEG/WebP/PSD/PSB/ORA/native project handles as well as PNG. Manual saving-and-export
:478–483 explicitly describes original linked bytes under .png, and Panel's
enabled tooltip :491 incorrectly promises PNG. This is source-established
naming/copy mismatch, not missing conversion; native downloads remain unrun.

Goal: keep original linked File bytes and name their download with a safe suffix
from the resolved File. Snapshots keep their real PNG names. Do not promise MIME
inspection, transcoding or confirmed disk persistence.

## Ownership and suggested contract

1. Root owns src/lib/library/batchExport.ts, the export tooltip/accessible-name
   seam and corresponding header claim in src/ui/panels/ProjectPanel.tsx, new
   import-free src/ui/projects/projectBatchExportCopy.ts, and four existing
   claims in docs/manual/saving-and-export.md (:478–483, :500) and
   docs/manual/project-hub.md (:399, :746). No resolver, store, export encoder, format,
   resource, command ID, interface, dependency/config/pin or reader changes.
2. Preserve public batchExportBaseName, planUniqueExportNames, planProjectExport,
   BatchExportPlanEntry, dependencies and summaries exactly. The project planner
   stays the PNG-bound wrapper; DT7 PDF/SVG/multipart-extension callers unchanged.
   Preserve sanitized unique stems, case-insensitive collision ordinals/order.
3. Add one private linked suffix helper. Read only the final suffix after the
   last dot in resolved File.name. Accept 1–16 ASCII alphanumeric characters,
   preserving case; reject absent/empty/long suffixes and every non-ASCII,
   whitespace/control/separator/punctuation/trailing character. No trimming,
   MIME/title/stored metadata inference. Prefer an explicit length bound and
   negative-character check over an end anchor that can accept a final newline.
   Return the dot plus admitted suffix; otherwise .bin. A nonempty fallback is
   binding: dropping it could collide when one planned stem ends in another's
   extension. The existing unique-stem rule plus one safe final suffix retains
   uniqueness across mixed formats.
4. Only after successful resolution, ref.source.kind === 'handle' replaces the
   final planned .png suffix with that result; snapshot/other paths keep their
   planned name. Pass the same File object to the same download callback. Retain
   null/failure collection, sequential awaits, permission behavior, totals and
   request-completion count; do not claim disk arrival. No decoding, new await,
   retry, rename of stored references or mutation of source files.
5. Export PROJECT_BATCH_EXPORT_COPY with tooltip 'Export all documents' and a
   label(projectName: string) template returning byte-identical existing
   'Export all documents in ' + projectName. Import through @/ and read the same
   object in BOTH tooltip fallback and refusedProjectControlName's first arg.
   Preserve busy/empty refusal expressions and disabled/onClick/type/layout.
   This retains check-ui-contract Rule 12's identifier-set contract, rather than
   moving only one literal and changing its signals. No new success/error copy.
6. Update only the two corresponding module header claims and the four manual
   passages: original linked format suffix, real PNG snapshots, .bin for an
   absent/unsafe suffix and neutral Panel export label. Source suffix is naming
   metadata, not format validation. No blanket filesystem collision/persistence
   promise; retain per-request failure summary and existing local permission
   boundaries. No unrelated comment sweep or prose reflow.
7. Cost one private helper, one per-resolved-handle filename selection and a
   small import-free copy object/import. Work is linear in native File.name
   length with an admitted suffix of at most 16; no retained state/resources,
   timer/listener/schema/authority/Undo change. Existing lazy ProjectPanel path
   gains a small leaf; emitted placement/bytes unknown, fixed budgets unchanged.
   Pixels/math/data/consent/Stop/provider/accounting remain exact. Rollback naming,
   copy and manual coherently; no data migration.
8. Readers: batchExport snapshot/planner/control-flow, ProjectPanel tooltip/name,
   Rule 12 signal inventory, ProjectDetail/Cull download and DT7 planners. No
   mandatory migration found in discovery; final reviewers confirm. No tests,
   assertions, fixtures, source scanners, generated/config or new acceptance material.
9. Final indexed architecture/adversarial-readers/matching UX GOs precede sole
   engine implementation. Frozen actual three-role CLEAR precedes source commit;
   serial import/combined review follows. Falsified premises require a dated
   DEVIATION and renewed GOs before reliance. All Git mutations bypass hooks.

## Deferred acceptance and report

Unwritten/unrun: linked PNG/JPEG/WebP/PSD/PSB/ORA/native bytes and suggested names,
mixed snapshots, unusual/unsafe/newline/long suffixes, uniqueness, permissions,
partial failures, browser filename adjustment, tooltip speech/fit/type/emitted.
At the authorized end run the frozen AGENTS shared gate: typecheck/build/vitest/
both Playwright suites, automation:check, automation:artifacts:check, docs:check
and native acceptance. No quick/test/type/lint/docs/whitespace/build/browser/
server/smoke/install/gate or new test material now. Report exact scope/cost/
readers/deviations, approval/actual/combined receipts, local commits and unrun
limits. Source review does not qualify runtime, main or publication; loop ACTIVE.

> **DEVIATION (implementation, 2026-10-02):** Initial manual inventory omitted
> project-hub.md:399's “one PNG each” promise for Export picks/shown. Matching UX
> traces the same ProjectDetail runProjectExport/handle resolver to that passage.
> Root expands only the manual scope to this fourth existing claim before any
> source grant. It must describe original linked suffixes and real PNG snapshots;
> product ownership and admission remain unchanged. Renewed final indexed GOs
> must cover all four passages before implementation.

## Final indexed receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX return renewed
final GO at 5b98392ec522a46732cffde63ffe1a7d99c9fff2. All four manual claims
are covered after the dated inventory deviation; no further correction or
mandatory reader migration. Root records before sole engine naming/copy/manual
implementation. Same File, exact public planners/stems, suffix full-admission,
Rule 12 copy signals and request-only accounting remain binding. Actual frozen
three-role CLEAR precedes local source commit. Native/type/emitted/end acceptance
and new material remain deferred; main fixed and loop ACTIVE.

## Actual source receipts (2026-10-02)

Independent architecture, adversarial/readers and matching UX each return SOURCE
CLEAR for the frozen implementation against approval c5904a3b. Three products
+32/−7, including the explicitly read four-line import-free copy leaf; two manuals
+13/−11 across all four owned claims. No further correction or mandatory reader
migration. The only premise deviation remains the dated fourth-manual inventory.
The same resolved File, unchanged public planners and stems, full suffix admission,
nonempty .bin fallback, Rule 12 signals, permissions/order/failures and request-only
accounting remain exact. Filename work is linear in resolved File.name; no retained
state/resources, new await, decoding, schema or authority. Emitted cost unknown.
Root retains sole engine ownership, records these verdicts before local commit,
and awaits serial UX220 import/combined source and records review. All native,
speech/fit/type/emitted/end qualification and new material remain deferred.

Local source commit 00fa9660 precedes Properties e51088a0 and serial handoff import
f53e4cb2e. Combined source is frozen there: seven products +53/−11, manuals
+13/−11 versus fac9c8f8. Combined architecture and final records review remain;
main untouched. Future UX222/223 are indexed only, without source approval.

Independent combined architecture returns SOURCE CLEAR at immutable f53e4cb2e.
Earlier Title/palette/Solo and adjustment manual stay exact; intended Properties
composition preserves their consumers. No mandatory correction/migration. Root
freezes final records for independent review; all qualification stays deferred.
