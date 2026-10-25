# 0093 — General Image Investigation and Repair Loop

## Status

Accepted for implementation under the owner’s 2026-10-25 instruction. GIA-D is assigned 0093 by the [General Image Agent program schedule](../../.codex/north-star-general-image-agent.md). Implementation and qualification status are recorded in PLAN.md; this record does not certify runtime availability.

## Decision and invariants

The general-task coordinator accepts an outcome, source and reference assets, optional mask, sharing choices and fixed limits. A planner proposes experiments or an explicit clarification; an independent critic evaluates candidates against the outcome and measured preservation checks. The planner receives failed checks and can revise its method. This mechanism supports diverse tasks without a logo-specific command grammar.

The closed proposal grammar is experiment (bounded Python program), image-edit (bounded prompt and admitted asset IDs), question (one question and bounded options), finish (complete/partial/unsupported plus unmet criteria), and critique (accept/revise/reject plus issues). Planner and critic roles have disjoint admissible responses. No action publishes, opens files, downloads packages, installs tools or grants authority.

A memory-only controller owns all counters, cancellation, source binding, selected candidate and the journal. Counters are reserved before asynchronous work; limits and an overall deadline survive clarification and correction. Stop revokes the run, aborts transports, requests worker cancellation and rejects every late continuation. Concurrent starts, answers, corrections and Keep calls cannot duplicate execution. An accepted critic result is advisory: measured mask containment and native currentness still gate Keep. A finish claim cannot turn an unreviewed candidate into a verified result.

Follow-up corrections retain explicitly submitted assets and task context within the original budget. New assets or sharing scope require a new Start. Journals and candidates are bounded. A candidate may be displayed with failed checks but cannot masquerade as successful. Exhaustion yields partial/unsupported/failed with factual unmet criteria. Publication uncertainty prohibits retry; a fresh source capture is required.

The surface is loaded on demand from the existing Ask workspace. Opening it neither captures pixels nor connects to a worker. Setup, task activity, candidate comparison, correction, Stop and Keep are available without navigating to another application. Tests cover successful experiments, failed-critic repair, questions, Stop at each await, counter exhaustion, malformed outputs, preservation failures and double publication.

## Investigation amendment — 2026-10-25

The owner authorized the review-follow-up implementation. V2 adds read-only inspect for planner or critic: at most two native-resolution crops per request,512 pixels per edge, wholly inside admitted source/reference/current-candidate buffers, four requests/task. Original visual-sharing opt-in is mandatory; no selection/mutation authority is granted. Planner receives permitted untrusted program reports and fixed diagnostics; critic receives direct user requirements and independent browser/image evidence. No images means skip critic and retain unreviewed for explicit human review. One corrective turn may repair incomplete/malformed proposals, spending the same call budget/deadline. Transport uncertainty, Stop/expiry and image-service calls never enter that retry path.

Implementation and qualification follow [the feedback milestone](../../.codex/gia-feedback-investigation.md).

The V2 planner receives its previous generated program in a separate bounded field,
to the same paired model provider whether or not visual evidence sharing is enabled;
the critic must receive null. The owner explicitly authorized this code-only resend on
2026-10-25. Only the admitted planner program is retained; a new task clears it.
Model transport rejects redirects, and re-pairing creates a fresh controller. Images,
crops and local program findings retain their separate evidence-sharing requirement. Expired tasks retain viewable
evidence but offer no correction or Keep action.
