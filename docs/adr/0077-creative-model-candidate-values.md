# ADR 0077: Model-Authored Values for Closed Creative Candidate Templates

## Status

**Accepted by the delegated implementing agent, 2026-09-06.** Assigned to CC-B by `.codex/north-star-creative-continuity.md` § Execution decision record, schedule commit `e8456821`. The user explicitly authorized all implementation waves and delegated decisions. This decision preserves product per-use provider and execution consent; no additional owner signoff is required for ordinary scoped implementation.

## Context and Decision

Creative reasoning can propose bounded numerical candidates without obtaining execution authority. ADR 0076 supplies exact local rendering/review. Existing provider consent supplies the selected transport and named observation parts; a stored API key alone is not consent (`agentBrowserProviderConsent.ts:6–19`). Numerical critics remain advisory.

## Closed Grammar

A request binds version, bounded request/session ID, current document/reference/mask generation, exact allowed template subset and maximum three candidates. A response contains only `{version,requestId,candidates:[TypedCandidate]}` with one to three entries. Unknown keys, duplicate candidate IDs if represented, nonfinite/out-of-range scalars, stale request IDs or unknown templates reject the whole response. No raw operation names, parameter bags, target IDs, source URLs, masks, budgets or authority supplied by the model are accepted.

Allowed discriminated scalar templates are:

- `temperature-v1`: `temperaturePermille`, integer −1000…1000; maps to Color Temperature, tint0.
- `exposure-v1`: `exposureMilliEv`, integer −2000…2000; maps to Exposure, blackLevel0.
- `exposure-temperature-v1`: both fields with those bounds; exactly Exposure then Color Temperature.
- `light-balance-v1`: `balanceMillistops` and `liftMillistops`, each integer −1000…1000, exactly ADR 0076's two-region algebra. Offered only when the human has explicitly enabled that instrument's two-sided scope; it cannot bypass a region-only preservation choice.

The harness fixes operation identity/order, supported target, region/ref binding and the admissible template subset. CC1 owns types and parsers; CC4 alone maps numerical values to the actual registry. Exposure EV and normalized temperature divide their integers by 1000. Fixed directions in ADR 0076 can be offered by their closed IDs with no extra numeric fields. No other effect follows from this decision. Regional admission of any template requires CC2's proven exact compositor/preservation path; otherwise the template is whole-photo only.

## Invariant Proof

One explicit planning request permits one outbound planning turn through an already reviewed provider route; there is no automatic tool loop or retry. Review/consent explicitly names all sent image parts and any allowed operator text. This ADR creates no new transport, storage, credential location, image upload scope or export path. Changing provider/content scope requires its existing product gesture.

Every valid response remains inert. Render actual candidates locally, prove currentness/preservation, let the person select the exact image, and require ADR 0076 Keep for publication. Responses cannot select themselves, retain themselves after cancellation, lower Ask policies, mint a mask or use a critic report as authority. Old responses cannot overwrite newer corrections. Invalid/unavailable remote work leaves the local correction route available.

## Receipt, Verification and Consequences

Ephemeral local receipt identifies request/provider correlation, response digest, admitted template/version/scalars, refusal reason and derived candidate digests. Raw prompts/output, pixels and keys are excluded from durable receipts; a receipt cannot recover a grant.

Required evidence: exact schema/range/unknown-key rejection, incorrect request identity, late responses, policy exclusions, one-turn accounting, no retry, actual-render selection and exact Keep, and named-parts consent. Recorded responses prove integration only; live provider performance and user preference are reported separately. General tool calling, arbitrary edit programs, critic-driven execution and automatic retries are rejected alternatives. Extensions require a further accepted catalog decision before use.

## Accepted Comparative Review Addendum — 2026-09-06

A separately initiated **Review Result** action may request one advisory comparative review through the same admitted provider port. Its consent lists the exact named before/after parts and bounded request clauses. This is a separate request kind, never an extra hidden planning turn. The host supplies at most four numbered request clauses and binds the selected candidate and both capture digests.

The only accepted reply is `{version:'creative-critique-v1',requestId,judgments:[{clauseId,verdict,observation}]}` with at most four judgments, known unique clause IDs, verdict in `supports | tradeoff | uncertain`, and observation text at most 500 characters. Unknown keys and stale correlation reject the reply. No tool, operation, scalar proposal, score, measured fact or execution direction is accepted in this reply. Render observations as escaped advisory text under Goal Judgments; numerical defects come exclusively from local measurements in a distinct section. Nothing in a review triggers a mutation, retry, candidate selection or Keep.

This root decision under delegated authority completes CC5's comparative critique scope without conflating it with candidate generation or expanding existing provider image consent. Real-model review quality remains separate evidence.
