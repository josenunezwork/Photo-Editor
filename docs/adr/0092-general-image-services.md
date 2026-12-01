# 0092 — General Image Model and Image Services

## Status

Accepted for implementation under the owner’s 2026-10-25 instruction. GIA-C is assigned 0092 by the [General Image Agent program schedule](../../.codex/north-star-general-image-agent.md). Implementation and qualification status are recorded in PLAN.md; this record does not certify runtime availability.

## Decision and invariants

The owner selected optional external image services with sharing and cost shown. The worker brokers network requests outside the no-network compute container. Credentials remain worker environment configuration; no credential enters a program, input directory, browser asset, receipt or project. Recipient/model configuration is fixed for the worker instance and returned during pairing.

Start identifies the planner recipient/model, prompt and metadata being shared, the explicit preview-sharing choice, selected image assets, and the fixed request ceiling. Preview opt-in is scoped to that submitted task; omitted previews remain omitted on every turn and critic call. Image services separately disclose the recipient, source/mask payload and maximum monetary allowance. [ADR 0181](0181-paid-image-generation-default.md) supersedes this decision’s original off-by-default rule. The operator can set the per-call maximum; unknown pricing disables image-service execution. Configuration is an allowance, not a promise of exact provider billing.

The browser reserves the disclosed upper bound before each service call, never refunds uncertain failures and never retries a billed call automatically. The worker enforces the same ceiling. Responses report an upper bound or known actual charge honestly; estimates are not labeled invoices. Generated code cannot reach the service broker. Model proposals are closed inert actions; provider text is never editor authority.

Network adapters must use current primary provider documentation, timeouts, abort and bounded response parsing. Sharing tests inspect the actual outbound request, not copy alone. Live paid/provider evidence remains separate from deterministic fixtures. No Cloud backup or general hosted pixel processing is introduced.

## Investigation amendment — 2026-10-25

The owner authorized the review-follow-up implementation. Start discloses that visual-evidence sharing permits previews, bounded requested close-ups of the same admitted source/reference/candidate buffers, and bounded program findings to the planner. The existing sharePreviews flag records that choice for V2. When off, no program reports or crops leave the device. The critic never receives author programs, reports or previous verdicts. Recipient, inputs and sharing cannot widen mid-run. Billing, image-service retry and credential authority are unchanged.

Implementation and qualification follow [the feedback milestone](../../.codex/gia-feedback-investigation.md).


## Assignment sharing and allowance amendment — 2026-10-25

The owner authorized explicit continuation of an assignment on the same document. Each
Continue gesture captures its current composite under the original sharing choices and
same paired provider. New references, masks, recipients or broader sharing require a new
assignment. Source continuity keys and step-history receipts never enter provider payloads.
The model disclosure states at most 24 requests per task and eight tasks (192 requests) per
assignment; continuation has its own explicit submit gesture. Image allowance remains one
fixed assignment total. Reservations occur before dispatch, survive unknown/aborted outcomes
and cannot be refunded by stale results. A new task receives only the remaining allowance.
The earlier live canary remains deferred. See the [assignment contract](../../.codex/gia-multitask-assignments.md).


## Mid-task steering amendment — 2026-10-25

The owner-authorized [steerable assignment](../../.codex/gia-steerable-assignment.md) sends
mid-task directions to the same paired provider under the task's fixed sharing choices,
exactly as corrections do. No recipient, payload class, budget or allowance is added.
Local activity timestamps, intent revisions, hold state and kept-step previews never leave
the device. Holding does not notify the worker or change grant expiry.


## Bounded attempt feedback amendment — 2026-10-25

The [continuation refinement](../../.codex/gia-requirement-continuation.md) may send a bounded
projection of earlier task outcomes to the same paired planner only under visual-evidence
sharing. This includes pixel-derived counts, equality/no-change findings and resulting
progress summaries. With sharing off the new projection is absent; existing same-provider
code resend and admitted fixed diagnostics remain unchanged. Local timestamps, hold state,
intent revisions, source continuity keys and kept receipts stay on the device. The critic,
experiment and image-service payloads acquire no attempt-ledger field or authority.


## Stage routing amendment — 2026-10-31

The owner authorized stage-specific routing and subsequently requested looser,
configurable limits that favor speed and quality with parallel independent model
requests. A worker now discloses a fixed routing policy containing routine and
repair models, per-call token/reservation ceilings, repair-call allowance and
independent-task concurrency. Both models use the same disclosed provider and
existing payload classes. No new native or external authority is granted.

Start separately grants a model allowance, defaulting to $5 per assignment (lowered to $1.50 on 2026-11-12 after live
tasks finished inside it; see `.codex/gia-rough-edges.md`), and
any optional image-service allowance. Every actual model request reserves its
ceiling before dispatch. Known completed receipts may reconcile only to validated
preflight reservations; uncertain calls retain the ceiling. Continue carries
remaining assignment allowance, and corrections or steering renew neither spend
nor deadlines. A model/policy change requires a new Start.

Routine planning and criticism use Luna — latest; checked repair evidence can
select Terra — latest, with eight repair calls per task by default. The policy is
operator-configurable and resolved once per worker session, then pinned by exact
configuration fingerprint. Unknown pricing or availability fails explicitly and
never silently substitutes another model. Independent tasks may overlap their
model calls; same-task dependencies and shared local inference remain ordered.
See [the routing specification](../../.codex/gia-model-routing.md).

## Private intermediate auxiliary sharing amendment — research implementation

**Withdrawn 2026-11-12.** The private-intermediate feature this amendment authorized was removed; see [the harness reduction spec](../../.codex/gia-harness-reduction.md). The text below is kept as the record of what was authorized; its specifications were deleted with the feature.

The owner-authorized private intermediate scope
permits a separately disclosed, explicit initial auxiliary image-computation grant
on the ordinary task's selected source. The auxiliary synthesis envelope and the
final mutation support have distinct exact pixel digests. Auxiliary synthesis may
change a private artifact beyond final mutation support only within that envelope;
it never changes the document's final permission. The same fixed recipient,
selected source, original task deadline and assignment allowances remain binding.
A prompt, model proposal or parsed grant cannot establish this authority. Absent
the explicit grant, existing image-service behavior remains unchanged.

The first executable scope is source-only Node research execution, with one
artifact, one generation, at most two independent use reviews and one consumption.
It excludes CURRENT, external references, methods, collections and browser
publication. The capability is not advertised to ordinary planners until its
host admission, closed dispatch and review surfaces are implemented. Its evidence
sharing explicitly includes matched source/intermediate previews and exact
intended-use support for the same disclosed critic recipient; no author program
or prior verdict enters independent review.

Generation reserves the existing image ceiling before dispatch. Uncertain or
failed dispatch never refunds that reservation; isolated consumption cannot charge
a second image call. Review uses existing model ceilings and consumption uses an
existing local-work slot. Pending review holds no scheduler slot and extends no
deadline. No automatic billed retry, recipient substitution, new assets, filesystem
or credential authority is introduced. Implementation and visual qualification
remain separate; the research contract does not certify an ordinary product flow.


## Same-task image variants cross-reference — 2026-11-03

The owner-authorized [ADR 0093 variant amendment](0093-general-image-task-loop.md#optional-same-task-image-variants-amendment--2026-11-03)
permits two or three disclosed sends to the same fixed image recipient over one
immutable ordinary-task ORIGINAL and original mask. Browser and worker reserve
the aggregate image ceilings, required first reviews and one restricted selector
call/ceiling before any send, within
existing task/assignment money, call and deadline limits. Per-arm uncertain charges
remain held; no billed retry, replacement arm, new sharing or recipient fallback
is implied. The amendment grants no additional allowance, pixels or publication
authority; independent canonical review and explicit Keep remain required.

Two or more canonically accepted, current variants permit one restricted selector
request to the same admitted model recipient, under existing visual sharing. Its
shuffled candidate evidence excludes author prompts, submitted order, model/cost
attribution and has no acceptance authority. Zero or one eligible result releases
the unused selector hold. Invalid or unknown selection cannot trigger an automatic
paid retry or widen the grant.
