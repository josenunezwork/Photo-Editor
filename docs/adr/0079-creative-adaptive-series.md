# ADR 0079: Reviewed Per-Target Creative Adaptation Manifests

## Status

**Accepted by the delegated implementing agent, 2026-09-06.** Assigned to CC-D by `.codex/north-star-creative-continuity.md` § Execution decision record, schedule commit `e8456821`, using the user's explicit all-wave implementation/decision delegation. This is architectural acceptance; the person still explicitly accepts the actual per-target product manifest before mutation.

## Context and Decision

Applying one recipe uniformly differs from deriving distinct decisions for different photographs. ADR 0079 permits those bounded decisions only for fully enumerated reviewed targets. A kept source canary, accepted representative, model suggestion or critic report is insufficient authority for differing target plans.

## Closed Grammar and Numerical Bounds

One manifest binds version, assignment/project/intent, ordered target IDs and source heads, exact group/anchor IDs, target dispositions, candidate/proof/preview digests and exact selected count. Maximum 23 additional targets plus the kept canary, 24 photos total; at most three explicitly confirmed lighting groups/anchors. Anchors are selected members, not hidden extra targets. One immutable decision per target, at most two new adjustment nodes, no inferred future targets.

Document-scoped nodes are Exposure then Color Temperature. Fields are `exposureMilliEv` integer −750…750 in steps of50 and `temperatureOffsetPermille` integer −100…100 in steps of10; blackLevel/tint fixed0. Divide values by1000. Temperature is a bounded additional node relative to the witnessed target rendering, not replacement of arbitrary existing white balance. No spatial edits, segmentation, relighting, tint editing, arbitrary parameters, exports or new image egress.

Ratify these initial engineering exception rules from CC7, subject to numerical implementation verification:

- Sample alpha≥.99 and linear luminance .01… .95. Require 1024 valid samples and10% valid coverage.
- Exposure is `log2(anchorMedian/targetMedian)`, quantized .05 EV. Outside±.75 is exception, not clipping; magnitude below.05 is no-op.
- Temperature requires explicit neutral-patch evidence; absent evidence leaves balance unchanged. Require256 valid patch samples. Search−.10…+.10 by.01, choose smallest absolute qualifying offset with mean C*ab≤3 and absolute lightness change≤2 L*. Signed lower value breaks a remaining tie. No qualifying patch/candidate is exception.
- At least95% valid samples with C*ab<3 implies probable monochrome and exposure-only. Intentional warm/cool mood and explicit exclusions override neutralization. Clipping-share increase above.1 percentage point blocks a target.

CC1 owns exact types/parser and manifest identity. CC4 alone maps registry values; CC7 owns target derivation and exceptions; CC9 owns checked jobs/publication. Registry evidence at baseline `811cc8c4`: Exposure `registry.ts:195–200`, Color Temperature `:357–362`. These numerical guards make no guarantee about skin identity, scene meaning or taste.

## Invariant Proof and Product Approval

Prepare each actual target candidate, not only anchors. Display the complete inspectable review sheet, exact values, source, group/intent and disposition. Exceptions and no-ops are visible and excluded from mutation count. One explicit acceptance may cover the displayed complete eligible set or an exact chosen subset. The one-use grant binds complete ordered manifest digest, selected count, every source head/candidate/proof, policy and exclusions.

Validate all included heads before dispatch and each target at publication. Changed source/intent/selection/value/manifest invalidates unspent approval. Track expected successors of manifest-owned commits separately so earlier successful targets do not falsely stale remaining work. Missing preservation/postcondition evidence is refusal, not automatic approval. Full-size machine proof is required; thumbnails aid inspection and do not certify fine detail.

One failed/stale target stops remaining execution; completed receipts stay truthful and are not silently rolled back. Resume requires a newly reviewed remaining manifest. No autonomous retry, subjective auto-Keep or cross-document atomic rollback. Existing expected-head/version recovery remains mandatory and never overwrites foreign work.

## Receipt, Durability and Verification

Before mutation persist the bounded reviewed decision/source/intent digests through the existing checked job path. Record target eligibility, exact values, acceptance binding, commit/skip/failure and expected successor. Persisted rows are evidence, never replayable grants; reload requires fresh review. ADR0078 is optional for cross-session context and does not supply execution authority.

Required evidence: every target inspectable, one-set approval and exact subset approval, exclusions, group counts, numerical oracle/ties, source/head drift before/during rollout, tampered manifest, no-op count, partial failure/Stop/resume, expected-head restore and no unapproved egress. Real-model/human quality is separate from functional proof. Uniform copy may remain a separate existing route but cannot be labelled adaptive without real per-target decision evidence.

Rejected alternatives: representative-only approval, implicit batch consent from canary Keep, arbitrary per-target recipes, whole-image gray-world neutralization overriding explicit mood, and unattended retries.

## Measurement and anchor clarification — 2026-09-06

The delegated implementing agent accepts a bounded, deterministic grid of at most 65,536 evenly spaced pixels for luminance/chroma statistics. The valid-coverage denominator is this sampled domain; the existing minimum counts and proportions still apply. This sampling does not replace proof: source alpha and candidate clipping-share checks cover every full-size pixel. No thumbnail certifies publication.

Neutral-patch lightness change is measured against the same patch rendered with the accepted exposure adjustment only, isolating the additional temperature adjustment. The chroma threshold is measured on the full proposed exposure-then-temperature result; clipping-share change remains relative to the original target rendering. This prevents an intentional exposure correction from being mistaken for a color-balance lightness violation.

The kept canary may be newer than its saved Library version. The explicit “Save Kept Example and Prepare Plans” action must capture and save the exact current kept image through existing checked Library publication, then bind the resulting saved head as the anchor. It never silently substitutes the older version. Saving/preparing does not grant target execution; the complete actual manifest still receives its own explicit acceptance. Source drift refuses the save or preparation without overwriting unrelated work.

## Review after Stop — 2026-09-06

The delegated implementing agent accepts result review for a stopped creative-series job whose durable status is `interrupted` and whose execution lease is absent. This is a narrow extension of the existing completed-job review gate, not a new execution or resume permission. Only items with an exact committed Library receipt may be kept or put back, using the unchanged expected-head/version transaction checks. Uncommitted targets are identified as not run and cannot acquire a result or restore claim from missing metadata. Running, queued, paused and unrelated interrupted jobs retain their existing gates.

Stopping withdraws the old execution grant. Continuing requires a fresh, complete review of the remaining targets and current source heads, with a new exact subset acceptance. Completed items and explicit exclusions stay outside that remaining set. The interface must not label an automatic restart of the old manifest as review or resume.

For this fresh review, the person may explicitly reuse the originally saved canary through “Use Saved Example and Review Remaining”. Its exact saved head must still be the current Library head, and its original Assignment must still be current. This re-inspects the already explicitly retained asset; it does not reconstruct a live Keep witness from durable metadata or silently save a newer canvas. A changed or missing anchor refuses this continuation and needs an ordinary new series review. Every remaining target is rendered and proved afresh, receives new manifest identity and current source evidence, and requires a new exact acceptance. Only the old selected membership can contribute remaining targets. Any committed or put-back item stays excluded; unresolved publication blocks retry until reconciliation. The original grant and private render artifacts are never reused.
