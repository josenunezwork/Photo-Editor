# Compute-Only Image Sets

## Authority and baseline

Owner authorization: the eight-hour autonomous implementation campaign ending
2026-11-01 14:44 UTC, with feature freeze by 13:10 UTC. API ceilings remain
$100 OpenAI and $50 Gemini across the campaign. No push/deployment or automatic
export is authorized. Baseline `b2a1e82ee3654217b1e9df135a7ffcc916a64ee4` contains
V9 generative methods and fixed JPEG decoding; its live/provider and dependency
qualification remain separate. That implementation baseline used
`/private/tmp/photo-editor-gia-cohort`. Current integration and qualification are
recorded in [Model-Created Image Skills](gia-model-skills.md).
Each writer uses an exclusive checkout. Preserve other worktrees and main.

Read AGENTS.md, PLAN.md, ADRs 0093/0096, `gia-generative-methods.md` and the
root-reviewed design at `/private/tmp/photo-editor-cohort-design-20261101.md`.

## Reachable pilot and authority boundary

Add a lazy Edit a Set entry inside the existing General Image host. Admit at
most twelve explicitly selected PNG/JPEG/WebP files, 2 MP each and 12 MP total,
with two active items. Respect existing byte/dimension bounds and signatures.
Choose one saved source-only Python method or task-allowed-area image recipe,
one common visual outcome/criterion set and typed per-item parameters.
No implicit reference images, imported masks, native compositions or carried
region handles. A Python method may fail the canary if it needs unavailable
inputs; do not infer compatibility from program text.

Test First Photo freezes membership, canonical source identities, method and
invocations, requirements, sharing, recipients/context and aggregate allowances.
Run only the canary. Continue With This Method is an explicit taste checkpoint
before the remaining queue. Each item needs its own candidate checks and review.
States are queued, working, ready, needs-repair and unresolved. Good results
remain available while exceptions stop. No automatic authoring/repair loop or
automatic project-method save is included in this pilot.

Never manufacture document IDs/revisions or weaken GeneralImageCanvasPort.
Use a distinct compute-source binding and a finite method-item runner with no
canvas capture, Keep, compose, continuation or arbitrary planning interface.
Open Result is a new user gesture that opens the exact accepted PNG as a new
editable raster document through structured openFileByMode(..., 'open'). It
does not mutate the active document or export a file. The one-layer result
scope is explicit; native text/layer composition remains single-image work.

## Canonical identities and closed worker grants

Use one canonical source-pixel fingerprint helper shared byte-for-byte with
GeneralImageMethods and existing library evidence. Keep original-file SHA and
region raw-RGBA SHA as separate provenance; never compare different digest
domains to claim distinct-input reuse. Sequential preflight stores canonical
source PNGs through pngWriter and releases full RGBA buffers. Queued sources
are decoded/hash-checked again as slots open. Retain thumbnails, not every
decoded image, in UI state.

Peer protocol V10 introduces closed cohort admission and method-task grants.
The manifest binds bounded members, source hashes/dimensions, exact method and
invocations, visual requirements/goal, sharing, route policy, image recipient
and aggregate model/image/total allowances. Method tasks require their exact
method envelope, source, program/rendered prompt, context and requirement map.
Permit only that execution plus fresh critic/inspection turns. Reject planner
turns, omitted methods, other programs/prompts, regions and compositions.
Return actual grant receipts, never fabricated model-use/acceptance receipts.

Critics receive the current source/candidate and common visual criteria, without
code, canary acceptance, other-item verdicts or method history. Ready requires
local checks, perceptible change and complete current visual acceptance. A
confident rejection is an exception; only the existing explicit uncertainty
rule may request a single Sol review. Keep model calls and inspections bounded.

## Budget, storage and ownership

Browser and broker both enforce frozen aggregate allowances across all children,
including the combined total when model/image requests use the same provider.
Full conservative reservations suffice for this pilot. Retain dispatched
failures/unknowns; release only proven never-dispatched reservations. Record an
observed overage in full and stop; never clamp it to the reservation.
Hold the worst-case per-item capacity while it is active. A current conclusive
terminal commit may release only unused future-call capacity, retaining every
attempted call ceiling. Unknown, malformed, Stop and orphan outcomes retain the
full held amount. This is conservative accounting, not a provider invoice.
Persist broker admission/reservation/dispatch metadata before paid requests in
an operator-owned app-state journal, with exclusive ownership and bounded size.
It contains identities/counters, not pixels, code, raw prompts or credentials.
No journal path comes from a model or HTTP payload. Tests use an explicit temp
path; default CLI setup may create its own scoped local app-state directory.

Use a dedicated local cohort store, 128 MiB device-wide and two cohorts/project.
Count source/result/thumbnail/metadata bytes plus reserved future output. Reserve
storage before paid work and settle actual encoded size atomically. No eviction
or Cloud backup. Delete/Forget/Erase atomically remove owned rows and advance
epochs; commits recheck project incarnation, Forget epoch and cohort generation.
Capture an opaque lifecycle ticket from the current project-method fence before
file preprocessing or worker awaits. Creation rechecks that original ticket and
the exact saved method in its final transaction; it cannot adopt a newer project
lifecycle after Forget, Erase or Delete/recreate. Ready commits also recheck
item cancellation and deadline inside the final transaction.

Use an existing resourceScope-aware exclusive Web Lock. A second read-only tab
must not quarantine another live owner's work. Only an owner that acquires the
released lease may mark prior in-flight rows unresolved. Stop revokes current
execution, queued work and pending open permits, cancels children and retains
completed results. Reload never automatically resends. Initial recovery offers
New Set with a fresh disclosed grant; prior charges stay recorded.

Ready results remain openable after Stop through a fresh one-use permit that
rechecks row/lifecycle, source/candidate/PNG digests and review immediately before
opening. This never revives a worker task. Only structured opened:true marks an
opening successful; legacy void callbacks cannot certify success. Verify alpha
and low-alpha RGB through the reviewed PNG path, without a canvas2d round trip.

## Actual provider failure recovery

The captured Gemini HTTP 402 exposes a general recovery need. Add a closed,
sanitized image-service failure classification, distinct from raw SDK text.
Billing/auth/model-unavailable failures retain dispatched reservations and
disable further image calls for that task/assignment while local planning can
continue. Preserve the pinned recipient; never silently switch providers.
Expose the actionable reason once. A new explicit task may retry after setup
is fixed. A closed cohort's provider-blocked canary holds its queue; a later
failure preserves already-ready outputs. Do not falsely refund failed requests.

## Exclusive lanes and completion gates

- Contracts owns cohort types/parsers/digests/client, canonical source helper,
  V10 migration and closed image-failure vocabulary.
- Worker owns admission/grant routing, aggregate budget journal, exact method
  checks and classified adapter failures. One service.ts writer.
- Data engineer owns browser store/quota/CAS/lease helpers and Library DB,
  Delete/Forget/Erase integration. Coordinate frozen record shapes first.
- Runtime owns finite item runner, canary/two-slot queue, cancellation and
  ordinary task classified-failure handling. No canvas publication authority.
- UI/host owns lazy entry, file intake, disclosure, canary comparison/contact
  sheet and structured Open Result. Root owns specs/ADRs/integration/fences.

Verify substitutions before charging; closed-grant restrictions; failed canary
holding the queue; two accepted fresh uses plus an incompatible item; concurrent
budget/storage caps; ownership/reload/Stop with no resend; stale/open/delete
fences; original active document unchanged; and transparent result fidelity.
Use a few attributed fixtures and actual receipts, not another large benchmark.
Run required quick checks and final frozen project/browser/privacy gates. If
source/grant contracts cannot be coherent within 45 minutes of implementation,
cut scope to an honestly serial transient-document queue instead of fake ports.


The review-capacity reservation follows the runner's permitted route sequences.
For inspection limit I, routine ceiling C and expert ceiling E, a non-canary
holds max((I+1)C+E, IC+2E); the canary holds two expert ceilings. This covers
both model-price orderings and the runner's one-expert-inspection continuation.
Each attempted call still retains its full ceiling. Unused future capacity may
settle only through the existing conclusive, current terminal commit.

## Settled failure explanations

The observed transparent-photo trial received a valid negative visual review,
but the stored item retained only a generic acceptance failure. Preserve a
normalized, bounded reviewer summary in the existing 240-character reason field
for a valid revise, reject, or terminal uncertain verdict. Keep the generic
local explanation for malformed reviews and contradictory or incomplete accept
verdicts. This does not change acceptance, retained budgets, Stop, item states,
source/result storage, the frozen method, or grants.

Present retained reasons under neutral Details copy because this field also
contains local failures. Translate existing stopped and owner-released markers
into ordinary product copy. A settled failed item
can explain that a different individual edit or a new set needs a fresh Start;
this change does not open a source, launch repair, carry a grant, or resend work.
A complete individual-repair handoff is deferred because the current intake has
no checked source/method/private-feedback seed. No new endpoint, persistence
field, controller intake, or authority is introduced for these explanations.

Proof: valid negative findings survive bounded storage and escaped rendering;
whitespace-only or malformed reviews and incomplete accept remain generic;
local lifecycle markers receive readable copy; prior failed item states and
ready-result opening semantics remain unchanged.

## Reusable SAM preparation amendment

The owner's later implementation-first continuation adds source-only method V3
with one fixed SAM text preparation recipe, as bounded in
[the active eight-hour scope](gia-implementation-8h.md). It supersedes this pilot's
blanket exclusion of region-required recipes only for that closed form. General
region calls, references, native compositions, arbitrary action lists and carried
handles remain excluded. Membership, concurrency, pixel and storage caps do not
change.

Freeze the original parameter invocation in the manifest. A separate checked
preparation binds the current item's original source and method to a fresh
effective mask and resolved invocation. Only the exact issued result may execute.
Incomplete or ambiguous SAM results become an item exception before paid image
generation. Canary review includes mask support, then every remaining item repeats
fresh localization, protected-pixel checks and independent visual review. Stored
provenance is bounded and counted in the existing quota. Existing historical sets
remain readable without being rewritten or acquiring new execution authority.

Implementation and deferred qualification belong to the current scope; none of
these prospective changes claims that the existing pilot already performs SAM
preparation or that large unattended rebrands are qualified.
