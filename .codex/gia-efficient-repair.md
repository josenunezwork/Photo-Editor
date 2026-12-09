# Efficient Image Repair

## Scope and baseline

Owner-authorized continuation on 2026-11-01 after the eight-hour campaign.
Baseline is `1b6daa865ddd86d5c152599441e5d317a2e72ee2`; tracked main is clean
and unrelated `.artifacts/` remain untouched. Implementation uses independent
worktrees, integrated in `/private/tmp/photo-editor-gia-next-20261101`.
The prior qualified sources and mixed visual results remain historical evidence.
This document does not claim the next implementation has passed qualification.

Root owns this spec, ADR amendments, integration and final gates. One builder
owns provider guidance; another owns controller progress and method affordability;
the repair handoff has a separate owner after its document-identity contract is
settled. Read AGENTS.md and the automation, browser and bundle playbooks first.

## Required behavior

1. Appearance edits preserve object identity, geometry, topology, lettering and
   parts unless the request changes them. Prefer applicable existing masked
   adjustments, then bounded local processing; synthesis remains available when
   appropriate. A mask bounds editable support, not permission to redesign.
   Independent criticism checks internal identity separately from exact exterior
   preservation. Saved method content remains immutable; no extra model turn.
2. Two unsuccessful reviewed candidates for the same unmet criteria and observed
   operation family inform the next ordinary planner turn. Method/version changes
   do not reset this evidence. Guidance is advisory and sharing-gated, never sent
   to the independent critic. Only strict incumbent coverage improvement without
   regression or genuinely changed intent clears the relevant plateau. No new
   advisor request, grant, allowance, automatic restart or operation ban.
3. Immediately before computing an automatically reviewed unqualified method,
   check current capacity for one mandatory expert review after asynchronous
   preparation and malformed-response repair. Use a pure qualification lookup;
   candidate-bound qualificationRoute still runs only after computation. Include
   task/model slots, expert limits, task and assignment allowances. Preserve
   qualified ordinary review, manual review, no-preview and one-off paths. This
   check neither reserves funds nor guarantees a later provider response.
4. A settled failed set item can open its checked original source into a new
   document and stage an individual repair. Original goal and visual criteria
   remain unchanged; previous failure/method hints are advisory planner context.
   Opening alone makes no provider request. Ordinary Start creates a fresh grant;
   the old set grant cannot publish or fund the repair. Preserve exact newly
   opened document identity across asynchronous capture. If opening succeeds but
   capture fails, retain and disclose the document and start nothing. No automatic
   retry, export, old-row mutation or fabricated document witness.

## Verification and accounting

Run focused behavioral tests and verify:quick for each coherent change. Review
the combined patch independently, freeze it for the unchanged product gate and
affected built-browser/privacy checks, then boot the actual delivered checkout.
Do not widen coverage, retry, time, startup or privacy gates to force success.
Any intentional first-use feature-byte increase needs measured attribution and
an explicit root decision in the executable checker and fence history.
Provider visual quality, exact protected pixels and local behavior remain separate.

API limits remain cumulative: $100 OpenAI and $50 Gemini. Retain earlier policy
holds ($89.19 and $4.50 respectively), all errors and the unknown OpenAI outcome.
No budget reset follows this continuation. Provider calls require current ledger
admission; no API work is needed for source implementation. The project-specific
Gemini credential remains in Keychain, with no shared-key fallback.

## Status

All four packages are implemented in the isolated integration branch. Independent
source review resolved changed-source plateau carryover, the per-method example
cap, explicit manual-review holds, post-await cancellation, permanent-document
publication honesty and stale canvas-generation captures. The UI preserves the
known worker address, prevents navigation during a pending repair and hands focus
to the new intake. Original goal/visual criteria remain open requirements; failure
history is planner-only and sharing-gated.

Final controller verify:quick passed 870 tests across 61 files; final backend
verify:quick passed 2,037 tests across 145 files. The combined qualification below
is separate from prior campaign results and live-provider quality. No new paid
provider calls have run. Earlier Gemini key access timed out before any request;
the installed credential session subsequently loaded both project keys without
a provider call. Prior ledger holds remain unchanged.

The first built browser attempt exposed an eager import from the optional repair
graph. Closed reason codes removed that dependency; a regression test now fences
both eager callers. The rebuilt artifact passed all 42 agentic browser cases.
The repair callback measures five closure ports, below ADR 0068's twelve-port
threshold. The image-task chunk grows 2,849 gzip bytes and the Agent aggregate
grows about 2.87 kB. Root assigns 841 kB for this reachable first-use feature;
the measured rationale is in fence-history section 14. No startup or source-shape
exception is granted. The extended Start/review/Keep browser assertion passed at
`9935e9d15` against unchanged production bytes with a mocked provider; it proves
new-document publication and old-set isolation, not real image quality.

The unchanged landing gate passed at `859ad2696` in 18m33s: 21,503 unit tests,
32 census skips, 212 default browser cases, 282 Agent Run cases, UI census and
bundle checks. Built standalone browser tests passed 21/21; standalone and
agentic privacy inspections passed. The actual main checkout booted the canvas
and image-task surface at this source with zero browser errors or external
requests. The retained evidence lives under
`.artifacts/retained/gia-efficient-repair-20261101/`. Subsequent closeout changes
are prose only. Coverage-floor acceptance, live visual improvement and large
heterogeneous production batches remain unqualified. No push or deployment.

## Local credential reuse

The reviewed login-session helper is installed at
your own key wrapper's session folder and starts through the per-user LaunchAgent
`com.gimpshop.credential-session`. Fixed shared and Photo Editor profiles remain
separate; the project profile has no shared or environment fallback. Concurrent
requests share a single Keychain read, successful reads stay in process memory,
and failures remain cached until explicit retry or clearing. Stop and Forget
invalidate pending reads. No secret is stored in files, command arguments or logs.
The socket directory is 0700 and its socket 0600; the trust boundary is the same
macOS user. Local shell tracing and Node diagnostic leaks are fenced.

Both project keys loaded successfully. Four independent concurrent client
launches reused them in 0.103 seconds without further prompts or provider calls.
Five fake-credential tests passed and independent security review found no
remaining material issue. Existing shared launchers and the three external
Photo Editor test launchers use the helper. Future launchers should import
`getSessionCredentials` from the installed `client.mjs`, or use the sanitized
`session-node` CLI wrapper described in its README, instead of reading Keychain
on each launch. Status reveals only aliases and states. Credential reuse does
not establish provider availability, billing eligibility or permission to reset
campaign ledgers. The $100 OpenAI and $50 Gemini cumulative caps remain fixed.
