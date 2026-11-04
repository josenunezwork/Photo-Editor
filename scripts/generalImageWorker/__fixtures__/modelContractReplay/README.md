# Model contract replay fixtures

Real model turns from the lean runner (`Photo Editor Research/20261103-lean/runs`), replayed by
`../../modelContract.replay.test.ts` with no network. Each file pairs the controller's worker-level
request (`controllers/<task>/model-request-N.json`) with the provider response
(`backend/<task>/model-N-response.json`) of the same call; pairing was checked by matching the backend
request's instructions to the controller's `model-contract-N.json`.

Shrinking: every `previews[].dataUrl` is the same 1x1 PNG. `parseGeneralImageModelRequest`,
`prepareGeneralImageModelContract` and `validateGeneralImageModelProposal` only check that a preview is a
well-formed PNG/JPEG/WebP data URL; the pixel and digest checks (`verifyGeneralImageQualityReviewContext`)
run elsewhere, asynchronously, and are out of scope. The saved requests carry no `rgbaBase64`. Responses keep
only `status`, `incomplete_details` and the message `output_text` parts; encrypted reasoning, usage and
billing are dropped.

Not replayable: critic turns that carry a continuation parent preview (`GENERAL_IMAGE_CONTINUATION_PARENT_ID`).
The worker binds that context in memory (`getVerifiedContinuationReview`), so a saved request throws in
`prepareGeneralImageModelContract`. For the same reason, the mask-boundary and partial-application review
branches are absent from every replayed critic turn. No saved run captured a `sheet-triage` view.

`expect: admit` turns must prepare, fit the HEAD response schema and validate with the recorded
`proposal.kind`. Verdicts are not asserted. `expect: invalid-json` turns must fail `JSON.parse`. Four
critiques that the runner recorded as `*-invalid-proposal.json` at older source heads validate at
024aa58ee, so they are kept as admitted turns. Two recorded a finding bbox outside its cited views, which
`sanitizeGeneralImageQualityEvidence` now clamps or drops; the other two recorded no structural cause. A change
that breaks a fixture on purpose is reported to the owner of this guard; the fixture is not edited
in the same change.

| File | Source run / task / call | sourceHead | Covers | Expect |
| --- | --- | --- | --- | --- |
| `w12-s05-01-apartment-mailboxes-5.json` | wave12-001 / s05-01-apartment-mailboxes / call 5 | `6218283e60c82ad3ef476684faf1042867469d0c` | routine compose | admit |
| `w13-fabric-blue-8.json` | wave13-001 / fabric-blue / call 8 | `7a0f1044422a0950209e1f682c1d2eed9c60f395` | repair region segment | admit |
| `w13-truck-deep-blue-7.json` | wave13-001 / truck-deep-blue / call 7 | `7a0f1044422a0950209e1f682c1d2eed9c60f395` | repair experiment repair-integration (localRepairInput) | admit |
| `w14-s01-02-cell-phone-storage-10.json` | wave14-001 / s01-02-cell-phone-storage / call 10 | `811a5792b2f06fcf513abaf67ee354f4585775f7` | repair inspect | admit |
| `w14-s01-02-cell-phone-storage-11.json` | wave14-001 / s01-02-cell-phone-storage / call 11 | `811a5792b2f06fcf513abaf67ee354f4585775f7` | repair experiment | admit |
| `w14-s01-02-cell-phone-storage-13.json` | wave14-001 / s01-02-cell-phone-storage / call 13 | `811a5792b2f06fcf513abaf67ee354f4585775f7` | critic inspect, 8 views (w14 s01 call 13) | admit |
| `w14-s01-02-cell-phone-storage-9.json` | wave14-001 / s01-02-cell-phone-storage / call 9 | `811a5792b2f06fcf513abaf67ee354f4585775f7` | critic revise, 8 views (w14 s01 call 9) | admit |
| `w14-s03-05-new-construction-16.json` | wave14-001 / s03-05-new-construction / call 16 | `811a5792b2f06fcf513abaf67ee354f4585775f7` | critic uncertain | admit |
| `w14-s04-06-private-postal-center-16.json` | wave14-001 / s04-06-private-postal-center / call 16 | `811a5792b2f06fcf513abaf67ee354f4585775f7` | repair inspect (localRepairInput) | admit |
| `w14-s06-03-mailbox-design-computers-17.json` | wave14-001 / s06-03-mailbox-design-computers / call 17 | `811a5792b2f06fcf513abaf67ee354f4585775f7` | repair image-edit on source with REPAIR input | admit |
| `w14-s08-04-multi-unit-mailboxes-15.json` | wave14-001 / s08-04-multi-unit-mailboxes / call 15 | `811a5792b2f06fcf513abaf67ee354f4585775f7` | critic accept, 10 views | admit |
| `w15-fabric-blue-1.json` | wave15-001 / fabric-blue / call 1 | `024aa58ee351e196591cf666b9f44f75332505ce` | routine plan, no initial action | admit |
| `w15-fabric-blue-2.json` | wave15-001 / fabric-blue / call 2 | `024aa58ee351e196591cf666b9f44f75332505ce` | routine inspect | admit |
| `w15-fabric-blue-3.json` | wave15-001 / fabric-blue / call 3 | `024aa58ee351e196591cf666b9f44f75332505ce` | routine image-edit | admit |
| `w15-fabric-blue-5.json` | wave15-001 / fabric-blue / call 5 | `024aa58ee351e196591cf666b9f44f75332505ce` | expert-critic inspect, 6 views | admit |
| `w15-fabric-blue-7.json` | wave15-001 / fabric-blue / call 7 | `024aa58ee351e196591cf666b9f44f75332505ce` | expert-critic revise, 6 views | admit |
| `w15-fabric-blue-8.json` | wave15-001 / fabric-blue / call 8 | `024aa58ee351e196591cf666b9f44f75332505ce` | repair image-edit on REPAIR (localRepairInput) | admit |
| `w15-s01-02-cell-phone-storage-11.json` | wave15-001 / s01-02-cell-phone-storage / call 11 | `024aa58ee351e196591cf666b9f44f75332505ce` | critic inspect, 8 views | admit |
| `w15-s01-02-cell-phone-storage-14.json` | wave15-001 / s01-02-cell-phone-storage / call 14 | `024aa58ee351e196591cf666b9f44f75332505ce` | repair diagnostic-candidate | admit |
| `w15-s01-02-cell-phone-storage-16.json` | wave15-001 / s01-02-cell-phone-storage / call 16 | `024aa58ee351e196591cf666b9f44f75332505ce` | repair image-edit on source | admit |
| `w15-s01-02-cell-phone-storage-3.json` | wave15-001 / s01-02-cell-phone-storage / call 3 | `024aa58ee351e196591cf666b9f44f75332505ce` | routine region segment | admit |
| `w15-s01-02-cell-phone-storage-7.json` | wave15-001 / s01-02-cell-phone-storage / call 7 | `024aa58ee351e196591cf666b9f44f75332505ce` | routine region derive | admit |
| `w15-s01-02-cell-phone-storage-9.json` | wave15-001 / s01-02-cell-phone-storage / call 9 | `024aa58ee351e196591cf666b9f44f75332505ce` | routine experiment | admit |
| `w15-s02-04-multi-unit-mailboxes-7.json` | wave15-001 / s02-04-multi-unit-mailboxes / call 7 | `024aa58ee351e196591cf666b9f44f75332505ce` | truncated output (max_output_tokens) must fail as invalid JSON | invalid-json |
| `w15-s03-05-new-construction-6.json` | wave15-001 / s03-05-new-construction / call 6 | `024aa58ee351e196591cf666b9f44f75332505ce` | critic inspect, 4 views | admit |
| `w15-s03-05-new-construction-9.json` | wave15-001 / s03-05-new-construction / call 9 | `024aa58ee351e196591cf666b9f44f75332505ce` | critic revise, 6 views | admit |
| `w15-s04-06-private-postal-center-18.json` | wave15-001 / s04-06-private-postal-center / call 18 | `024aa58ee351e196591cf666b9f44f75332505ce` | expert-critic revise, 10 views | admit |
| `w15-s05-01-apartment-mailboxes-8.json` | wave15-001 / s05-01-apartment-mailboxes / call 8 | `024aa58ee351e196591cf666b9f44f75332505ce` | critic accept, 4 views | admit |
| `w15-s06-03-mailbox-design-computers-11.json` | wave15-001 / s06-03-mailbox-design-computers / call 11 | `024aa58ee351e196591cf666b9f44f75332505ce` | critic revise, 10 views | admit |
| `w15-s06-03-mailbox-design-computers-12.json` | wave15-001 / s06-03-mailbox-design-computers / call 12 | `024aa58ee351e196591cf666b9f44f75332505ce` | repair image-edit (REPAIR input only) | admit |
| `w15-s07-02-cell-phone-storage-14.json` | wave15-001 / s07-02-cell-phone-storage / call 14 | `024aa58ee351e196591cf666b9f44f75332505ce` | repair region derive | admit |
| `w15-s08-04-multi-unit-mailboxes-17.json` | wave15-001 / s08-04-multi-unit-mailboxes / call 17 | `024aa58ee351e196591cf666b9f44f75332505ce` | expert-critic accept, 8 views | admit |
| `w15-truck-deep-blue-1.json` | wave15-001 / truck-deep-blue / call 1 | `024aa58ee351e196591cf666b9f44f75332505ce` | routine plan with initial region | admit |
| `w15-truck-deep-blue-6.json` | wave15-001 / truck-deep-blue / call 6 | `024aa58ee351e196591cf666b9f44f75332505ce` | expert-critic accept, 10 views | admit |
| `w2-s04-06-private-postal-center-16.json` | wave2-001 / s04-06-private-postal-center / call 16 | `b3f46045fd731f9d2d2f59bc5546346714a32a48` | critic critique rejected at its sourceHead, admitted at 024aa58ee | admit (rejected at its sourceHead: completed-billable-invalid-proposal-v1) |
| `w2-truck-deep-blue-15.json` | wave2-001 / truck-deep-blue / call 15 | `b3f46045fd731f9d2d2f59bc5546346714a32a48` | expert-critic uncertain | admit |
| `w3-truck-deep-blue-12.json` | wave3-002 / truck-deep-blue / call 12 | `eed14510477d878e327c9cf2973dbed1745cc351` | expert-critic critique rejected at its sourceHead, admitted at 024aa58ee | admit (rejected at its sourceHead: critic call 12 (expert-critic) invalid-proposal: localizedEvidence finding[2] (req-1) bbox [180.0,135.0,384.3x58.2] outside cited viewIds [quality-view-4,quality-view-5] sourceRect [180,97,384x96]) |
| `w5-s01-02-cell-phone-storage-23.json` | wave5-001 / s01-02-cell-phone-storage / call 23 | `8b961415dc749cee3cc50e3f3aca49d38458d6ff` | repair finish | admit |
| `w5-s02-04-multi-unit-mailboxes-13.json` | wave5-001 / s02-04-multi-unit-mailboxes / call 13 | `8b961415dc749cee3cc50e3f3aca49d38458d6ff` | critic critique rejected at its sourceHead, admitted at 024aa58ee | admit (rejected at its sourceHead: critic call 13 (critic) invalid-proposal: localizedEvidence finding[2] (req-2) bbox [443.1,197.9,253.1x420.1] outside cited viewIds [quality-view-6,quality-view-7] sourceRect [244,205,468x440]) |
| `w5-s03-05-new-construction-9.json` | wave5-001 / s03-05-new-construction / call 9 | `8b961415dc749cee3cc50e3f3aca49d38458d6ff` | expert-critic critique rejected at its sourceHead, admitted at 024aa58ee | admit (rejected at its sourceHead: critic call 9 (expert-critic) invalid-proposal: proposal.kind=critique rejected by validateGeneralImageModelProposal) |
