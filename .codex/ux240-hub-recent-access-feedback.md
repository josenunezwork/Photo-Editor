# UX240 — Hub Recent Access Feedback

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, useDocumentIO,
openImportCopy, fsAccess, Hub Recent routes and project-hub manual. Date 2026-10-02.
Clean records baseline 9bd4b2b21e9f8f0759acadd0e0fd08984c79b68a; products f503b19c6.
Root owns records/manual/Git. One engine writer may own only useDocumentIO.ts and
openImportCopy.ts after indexed GOs. No initial source grant. Main b2ddd3c1 stays
fixed; all testing, checks, builds, browser work and new test material are deferred.

## Evidence and goal

Hub Recents cards with handles say Reopen; Hub search uses the same callback.
useDocumentIO.openRecentEntry silently falls through to openFilePicker when remembered
permission returns false or the handle/read path throws. The generic picker does not
explain why automatic reopening failed. File → Open Recent has a separate dialog/Menu
path and is outside this scope. Source evidence only; no native reproduction.
Goal: give one factual named notice for a current remembered-access failure while
preserving the existing open and picker behavior.

## Ownership and suggested contract

1. Sole engine writer owns src/ui/canvas/hooks/useDocumentIO.ts and its existing
   sibling openImportCopy.ts. Root owns one existing Chromium Recents paragraph in
   docs/manual/project-hub.md, records, Unreleased and Git after checkout return.
   Isolated UX241 has distinct products and serial import. No other writer in engine.
2. Existing copy module exports a formatter for: Could not reopen “{name}” automatically.
   Choose the file again. Use captured entry.name, curly quotes, terminal punctuation
   and info tone. Do not diagnose deletion, movement, corruption or permission denial.
3. Each Recent invocation installs a fresh private identity and captures the name
   before awaiting. A newer invocation, including no-handle, replaces the notice claim.
   One private ref and empty-dependency layout cleanup retire the claim at unmount.
   Finally clears only its own identity; an old completion cannot clear a newer claim.
4. Classification: no notice for no remembered handle, recognized thrown AbortError,
   successful read followed by resolved import success/refusal, or a later unexpected
   import throw. Permission false or non-abort exception before getFile succeeds may
   produce the notice. Reuse isFsAccessAbort from the existing fsAccess import edge.
5. Preserve the existing broad permission/read/open catch and fallback behavior. Set a
   local read-completed flag immediately after getFile returns successfully. This keeps
   unexpected later open exceptions on their old picker path without blaming access.
   One emission site immediately before the existing fallback picker requires exact
   current identity and an eligible failure. Wrap formatter and showToast together in
   a best-effort catch so presentation failure never prevents that picker.
6. Ownership controls only the new notice. Do not cancel/serialize/retry admitted opens
   or picker calls; a late old invocation may still invoke the picker under current
   behavior. Existing picker errors and quiet cancellation retain their own feedback.
   No stale-handle removal, stored deduplication, file access or consent expansion.
7. Cost: one ref, one layout cleanup, one token/captured name and classification scalars
   per invocation, one formatter and existing notification allocation/timer/history.
   Expected manual callback outer reads 4→8 including imported Library/permission/
   abort/copy bindings; layout cleanup reads 1. Price dependency entries separately.
   No new module, resource buffer, provider, port, schema or budget. Formal/emitted
   costs remain unknown. Existing info timer and 24-entry history remain exact.
8. Current source readers in useDocumentIO/Library-lazy/byte-admission wiring, Hub search,
   Recents and File → Open Recent remain relevant. No mandatory reader migration found
   in prior design; actual review confirms. One existing Hub paragraph must explain
   fallback feedback without claiming it is seen before native file selection. Native
   picker may cover the 5.2-second info toast; retained notifications remain available.
9. Preserve pixels, Undo, handle/open associations, lazy codecs, user data, provider/
   Cloud/Stop boundaries and fixed resource/bundle limits. No editor-command/parity
   change. Roll back the two products and owned paragraph; no schema or backfill.
10. Indexed architecture, adversarial/readers and matching UX GOs precede source grant.
    Explicit returned ownership and frozen actual three-role SOURCE CLEAR precede
    source commit; serial UX241 import, combined architecture and final records follow.
    Falsified premises receive dated DEVIATION here and renewed GOs before reliance.
    Every Git mutation disables hooks; no main integration or publication now.

## Deferred acceptance and report

Unwritten/unrun: permission false/non-abort/AbortError, no handle, successful/refused
import and unexpected post-read throw, picker cancellation/error, formatter/toast
failure, newer-attempt ordering, captured name, unmount/Strict lifetime, native speech/
visibility/focus/fit and handle association. At owner-authorized end, use one shared
frozen npm run gate per AGENTS (typecheck/build/vitest/both Playwright suites,
automation:check/automation:artifacts:check/docs:check) and native acceptance.
No test/check/scanner/type/lint/docs/whitespace/build/browser/server/install/gate/new
material now, including diff --check. Report exact source/captures/cost/readers/manual/
ownership/receipts/deviations/local commit/import and every unrun limit. Prior reader
obligations remain unmade. Source review does not qualify runtime or main. Loop ACTIVE.

## Final indexed receipts (2026-10-02)

Architecture /root/recent_fallback_design returns GO at cfe7e680 for the unchanged
contract. Adversarial/readers /root/native_controls_review and matching UX
/root/handoff_actual_ux return final GO at amended records 35cf3fd5. No correction
or mandatory reader migration; one existing Hub manual paragraph remains required.
Manual outer reads 4→8 and layout cleanup 1 are distinct from callback dependency
entries 2→3, adding showToast. Root records before one sole engine source grant.
Initial no-grant wording is historical after that grant; returned ownership and
all three actual-source clearances precede source commit. All qualification and
new test material remain deferred; main fixed and broader loop ACTIVE.

## Actual source receipts (2026-10-02)

Sole writer /root/export_stop_implementation returns the whole engine checkout and
both products at base 7934328266f0e7789dd3c0eabc9a6a5e6ccbc542. Root then aligns the
owned Hub paragraph. Frozen actual architecture /root/recent_fallback_design,
adversarial/readers /root/native_controls_review and matching UX
/root/handoff_actual_ux all return SOURCE CLEAR without correction or new deviation.

Actual products are +50/−16 (useDocumentIO +46/−16; openImportCopy +4/−0); the manual
is +4/−2. Exact notice identity, captured name, read-completed classification,
best-effort single emission, layout retirement and identity-bound finally match the
index. Picker/open behavior remains unchanged, including possible older late pickers.
Manual outer reads are 4→8, callback dependencies 2→3, layout cleanup 1. One ref,
cleanup, per-attempt token/name/scalars and formatter add no module edge or buffer;
existing notification allocation/timer/history remain real costs. No mandatory
reader migration identified. The polite status presentation and wrapping source
remain intact; native delivery and long-name fit are unverified.

Root owns both returned checkouts and local commits. Serial UX241 import and combined
architecture/final records follow. Source review does not qualify native behavior,
typing, formal captures, emitted cost or the end gate. All tests/checks/builds/browser
work/installations/new test material remain owner-deferred. Main fixed; loop ACTIVE.
