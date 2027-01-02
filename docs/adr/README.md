# Architecture decision records

One file per numbered decision record, ordered by when its number was **assigned**, not when its
file was written. This index is a navigation aid; each record remains the authority for its own
status, scope, and acceptance history. `npm run docs:check` fails if a numbered ADR is missing
from this index. A lane writes its record as `docs/adr/draft-<lane>.md` and adds no row: at
landing, `scripts/adr-drafts.mjs` gives each draft the next number, renames it, rewrites links to
it and adds its row here, so two lanes never collide on a number or a row.

## Why there are gaps in the numbering

Missing numbers (0019, 0047–0055, 0059, 0063–0064) were reserved or proposed in program
schedules, but no corresponding record was minted. The decision or deferral is recorded where it
was made: 0019 was only a placeholder in an IMP21 specification; the IMP61 archive records why
0047 was not minted beside ADR 0026; AX8 declined 0059 (cost disclosure counts, never currency);
AX14 found 0063 unnecessary; and AX10 left 0064 (goal composition) unminted. A gap is an
intentional historical or scheduling outcome, not a lost file. Do not reuse its number.

Eight records left the repo on 25 December 2026, because a later one replaced them in full: 0087 and
0088 (now 0101), 0145, 0146, 0149 and 0153 (now 0162), and 0173 and 0176 (now 0179). Older records
still name them. `git ls-tree --name-only b97b12a577 docs/adr/` lists the files as they were, and
`git show b97b12a577:<path>` shows one.

## Start with these

| Question | Record |
|---|---|
| How does the app use AI, and where? | [0101](0101-ask-only-ai-surface.md) |
| When does a change reach the photo? | [0106](0106-drafts-preview-keep-applies.md), [0107](0107-engine-result-is-keepable-on-arrival.md) |
| Which image service makes paid pictures? | [0181](0181-paid-image-generation-default.md) |
| How does a browser use a person's own key? | [0046](0046-byo-key-browser-provider-transport.md) |
| How are colors kept right on the way out? | [0017](0017-color-managed-output.md) |
| Why are some files so large? | [0068](0068-deliberate-largeness.md) |
| When are the full checks run? | [0219](0219-draft-adr-land-first-verify-on-main.md) |

A record that says "draft" in its name or status keeps that status until somebody accepts it.

## Records

| # | Decision |
|---|---|
| 0001 | [Supabase Postgres for the hosted control plane](0001-hosted-control-plane-database.md) |
| 0002 | [Opt-in Cloud backup of Library projects to Supabase](0002-hosted-project-backup.md) |
| 0003 | [Bounded local model orchestration for AI Treatment and Project Intent planning](0003-ai-treatment-model-orchestration.md) |
| 0004 | [Bounded local Agent Runs](0004-agent-runs.md) |
| 0005 | [Reviewed Agent Procedures](0005-reviewed-agent-procedures.md) |
| 0006 | [Reviewed Procedure V2 Symbolic Authority](0006-reviewed-procedure-v2-symbolic-authority.md) |
| 0007 | [Adaptive Project Analysis and Procedure V3 Foundation](0007-adaptive-project-analysis-and-procedure-v3-foundation.md) |
| 0008 | [Graduated Agent Authority](0008-graduated-agent-authority.md) |
| 0009 | [Legible Agent Runs](0009-legible-agent-runs.md) |
| 0010 | [Session Operation Allowlists](0010-session-operation-allowlists.md) |
| 0011 | [RAW Ingest Through Decoder-Only Prebuilt WASM](0011-raw-ingest-wasm.md) |
| 0012 | [Optional Non-Destructive Layer Quad (Perspective / Skew Transform)](0012-layer-quad-transform.md) |
| 0013 | [Agent Run Plan Mode](0013-agent-plan-mode.md) |
| 0014 | [Tighten-Only Agent Operation Policy](0014-tighten-only-agent-policy.md) |
| 0015 | [MCP Endpoint On The Local Dev Companion](0015-mcp-companion-endpoint.md) |
| 0016 | [Incremental Compositing (Dirty-Region Replay for the Human Paint Path)](0016-incremental-compositing.md) |
| 0017 | [Color-Managed Output](0017-color-managed-output.md) |
| 0018 | [Agent Layer-Mask Authoring](0018-agent-layer-mask-authoring.md) |
| 0020 | [Agent Mutation-Budget Economics](0020-agent-mutation-economics.md) |
| 0021 | [Plan-Scoped Step Authority ("one rich goal")](0021-plan-scoped-step-authority.md) |
| 0022 | [Plan-Scoped Budgets](0022-plan-scoped-budgets.md) |
| 0023 | [Standing Preview Consent (plan-scoped)](0023-standing-preview-consent.md) |
| 0024 | [Keyless Agent Run Ships](0024-keyless-agent-run-ships.md) |
| 0025 | [Cost Budgets Are Not Authority Budgets](0025-cost-budgets-are-not-authority-budgets.md) |
| 0026 | [Repair Attempts Refund Mutation Authority On Proven Revert](0026-repair-attempts-refund-on-proven-revert.md) |
| 0027 | [Local Planner Clause Synthesis](0027-local-planner-clause-synthesis.md) |
| 0028 | [The Settled-Run → Jobs Bridge](0028-settled-run-to-jobs-bridge.md) |
| 0029 | [Hosted Agent Provider Proxy](0029-hosted-agent-provider-proxy.md) |
| 0030 | [Mint-Only Recipe Steps](0030-mint-only-recipe-steps.md) |
| 0031 | [Model-Facing Outcome/Policy Feedback And Baseline Persistence](0031-model-facing-outcome-and-policy-feedback.md) |
| 0032 | [Stable, Goal-Independent Tool Declarations](0032-stable-goal-independent-tool-declarations.md) |
| 0033 | [Multi-Image Verify Turns, Preview Manifest, And 1:1 Crops](0033-multi-image-verify-turns.md) |
| 0034 | [Shipped-Preset Plan Steps For Qualitative Goals](0034-shipped-preset-plan-steps.md) |
| 0035 | [Zero-Authority Creative Studio Data Grammar](0035-creative-studio-zero-authority-candidates.md) |
| 0036 | [User-Initiated File System Access Write-Back](0036-user-initiated-file-system-access-write-back.md) |
| 0037 | [Creative Studio Local Publication](0037-creative-studio-local-publication.md) |
| 0038 | [Local 3D LUT assets](0038-local-3d-lut-assets.md) |
| 0039 | [Rich text runs and the `.gimpshop` format version](0039-rich-text-run-project-format.md) |
| 0040 | [Design Spec Grammar v2](0040-design-spec-grammar-v2.md) |
| 0041 | [Council Provider Authority Is Propose-Only](0041-council-provider-propose-only-authority.md) |
| 0042 | [Brand Kit and Reference Board Are First-Class Local Assets](0042-brand-kit-and-reference-board-assets.md) |
| 0043 | [The Delivery Matrix, Declared Reflow, and the Production Manifest](0043-delivery-matrix-and-production-manifest.md) |
| 0044 | [Paragraph typography in the project format](0044-paragraph-typography-project-format.md) |
| 0045 | [Smart Objects — an embedded source, not a second transform model](0045-smart-objects.md) |
| 0046 | [BYO-Key Browser Provider Transport And The `agentic` Artifact](0046-byo-key-browser-provider-transport.md) |
| 0056 | [Bounded Transport Retry on Rate Limit](0056-bounded-transport-retry-on-rate-limit.md) |
| 0057 | [Layer-Mask Goal Grammar](0057-layer-mask-goal-grammar.md) |
| 0058 | [The Agent Assignment Record](0058-agent-assignment-record.md) |
| 0060 | [Per-Document Interactive Review](0060-per-document-interactive-review.md) |
| 0061 | [Segment-Scoped Preview Consent](0061-segment-scoped-preview-consent.md) |
| 0062 | [Pre-Authorized Repair in the Default Posture](0062-preauthorized-repair-default-posture.md) |
| 0065 | [Durable Trust Graduation](0065-durable-trust-graduation.md) |
| 0066 | [The Centaur Turn — a Scoped Human Edit Window Inside a Live Run](0066-centaur-turn-human-step.md) |
| 0067 | [Numeric Verification Evidence](0067-numeric-verification-evidence.md) |
| 0068 | [Deliberate largeness: the seven biggest files earn their size](0068-deliberate-largeness.md) |
| 0069 | [Gesture authorship — a handle release over an admissible proposal (keyless first)](0069-gesture-authored-proposal-strength.md) |
| 0070 | [Keyless Instant Sessions With Restore-Backed Review Windows](0070-keyless-instant-sessions.md) |
| 0071 | [Refusal Fan Candidate Admission](0071-refusal-fan-candidate-admission.md) |
| 0072 | [Gesture-Bound Local Look Suggestions](0072-gesture-bound-local-look-suggestions.md) |
| 0073 | [Reviewed Region Capability for Keyless Selection-Scoped Adjustments](0073-reviewed-region-masked-local-adjustments.md) |
| 0074 | [Critic Voices as Closed Local Copy](0074-critic-voices-as-closed-local-copy.md) |
| 0075 | [Counted Keyless Project-Look Rollout After a Kept Canary](0075-counted-keyless-project-look-rollout.md) |
| 0076 | [Exact Local Creative Correction and Bounded Instruments](0076-creative-local-correction.md) |
| 0077 | [Model-Authored Values for Closed Creative Candidate Templates](0077-creative-model-candidate-values.md) |
| 0078 | [Explicit Project-Local Creative Examples and Suggestion Memory](0078-creative-project-examples.md) |
| 0079 | [Reviewed Per-Target Creative Adaptation Manifests](0079-creative-adaptive-series.md) |
| 0080 | [Continuous Creative Partner Graphs and Exact Keep](0080-creative-partner-continuous-graphs.md) |
| 0081 | [Finite Covered Creative Exploration](0081-creative-partner-covered-exploration.md) |
| 0082 | [Composed Photographic Operations and Reviewed Regions](0082-creative-partner-operations-and-regions.md) — bounds amended by 0099 for on-device requests |
| 0083 | [Explicit Local Creative Context and Revocation](0083-creative-partner-local-context.md) |
| 0084 | [Detached Series Drafts and Exact Set Keep](0084-creative-partner-draft-series.md) |
| 0085 | [Explicit Bounded Manual Demonstration](0085-creative-partner-manual-demonstration.md) |
| 0086 | [Namespaced Process Coordination](0086-namespaced-process-coordination.md) |

| 0090 | [Optional Sandboxed Image Compute](0090-general-image-compute-worker.md) |
| 0091 | [General Image Assets and Native Candidates](0091-general-image-native-candidates.md) |
| 0092 | [General Image Model and Image Services](0092-general-image-services.md) |
| 0093 | [General Image Investigation and Repair Loop](0093-general-image-task-loop.md) |
| 0094 | [Bounded Image Collections and Explicit Delivery](0094-general-image-collections.md) — includes exact artifact revisions and immutable editions |
| 0095 | [Fixed Native SAM Selection](0095-fixed-native-sam-selection.md) |
| 0096 | [Task-Bound SAM Regions and Native Compositions](0096-task-bound-sam-regions.md) |
| 0097 | [Engine Connection Kept for the Tab and Offered by Link](0097-engine-connection-for-the-tab.md) |
| 0098 | [SAM 3.1 as the Only Segmenter](0098-sam-3-1-only-segmenter.md) — supersedes 0095's model choice |
| 0099 | [On-Device Ask Uses the Native Effect Ranges](0099-on-device-ask-uses-native-ranges.md) — amends 0082's bounds for person-typed, on-device requests |
| 0100 | [On-Device Ask Above an Existing Layer Stack](0100-on-device-ask-layered-backdrop.md) — opaque whole-photo S4 drafts preserve all baseline layers |
| 0101 | [Ask Is the AI Surface](0101-ask-only-ai-surface.md) — retires the reviewed-run workspace and Autopilot |
| 0102 | [On-Device Ask Finishing Operations](0102-on-device-ask-finishing-operations.md) — person-typed native finishing drafts; model grammar remains CP2 |
| 0103 | [On-Device Ask Reads the Photo](0103-on-device-ask-reads-the-photo.md) |
| 0104 | [On-Device Ask Subject and Background](0104-on-device-ask-subject-and-background.md) |
| 0105 | [Ask Opens with a Photo](0105-ask-opens-with-a-photo.md) |
| 0106 | [A Draft Previews; Keep Applies at Full Size](0106-drafts-preview-keep-applies.md) — amends 0082, 0099 and 0102; lifts the 3 MP policy envelope |
| 0107 | [An Engine Result Is Keepable When It Arrives](0107-engine-result-is-keepable-on-arrival.md) — amends 0091; model review becomes advice |
| 0108 | [Bounded Local Catalogue Tone](0108-bounded-local-catalogue-tone.md) — explicit local policies, native effects and failure-continuing headless candidates |
| 0109 | [Local Catalogue Candidate Preparation](0109-local-catalogue-conductor.md) — explicit local inputs, immutable attempts and listing-native exception records |
| 0110 | [Give the default Pro dock room for layers](0110-pro-dock-layer-room.md) |
| 0111 | [Ask Gives the Photo the Stage](0111-ask-gives-the-photo-the-stage.md) — temporary panel rail, transition fitting and one canvas control row |
| 0112 | [Graphite chrome for the dark editor](0112-graphite-theme.md) |
| 0113 | [Observe Ask on Local Photographs](0113-local-ask-photo-diagnostics.md) — bridge imports and real Ask controls, private diagnostic observations |
| 0114 | [Apply a Kept Ask Look to Open Photos](0114-kept-ask-look-on-open-photos.md) — local set previews, individual Undo, and recipe reuse |
| 0115 | [Find the Engine Beside Ask](0115-engine-discovery-and-send-estimates.md) — origin-bound discovery, explicit connect and honest estimates |
| 0116 | [Engine Follow-ups Refine the Shown Result](0116-engine-followup-chain.md) — memory-only previews, local strength and one shared allowance |
| 0117 | [A Person Chooses Their Image Options](0117-human-engine-candidates.md) — optional human candidates, multiplied spending and one Keep |
| 0118 | [The Engine’s Wait Happens on the Photo, and the Result Arrives Like a Reveal](0118-engine-wait-and-reveal-on-photo.md) — on-photo progress, display-only partial previews, reveal, away notice and plain failure actions |
| 0119 | [Area Edits Send a Padded Crop and Composite Back Through a Feathered Mask](0119-engine-area-edits-preserve-outside.md) — amends 0091 for padded area crops and full-resolution feathered Keep |
| 0120 | [Start the Project Hub with a Photo](0120-photo-first-project-hub.md) — shared photo entry, local illustrated samples and a spacious recent-project grid |
| 0121 | [Ask starting points compare the change](0121-ask-split-starting-points.md) |
| 0122 | [Engine Result Controls Leave the Photo Clear](0122-engine-result-chrome.md) — compact margin controls, one composer and changed-pixel partial treatment |
| 0123 | [Whole-Photo Engine Requests Scale Outbound Copies and Composite Back at Full Document Size](0123-whole-photo-engine-scaling.md) — amends 0091 for large whole-photo engine scaling, detail-preserving Keep and resolution disclosure |
| 0124 | [GPU-Reduced Native Identity and Complement Proof for Large Local Drafts](0124-gpu-native-identity-for-large-local-drafts.md) — amends 0106's large-photo native proof streaming and refines zoomed draft windows |
| 0125 | [On-Device Already-Satisfied Replies, Category Roll-Off and Cast Diagnostics](0125-on-device-already-satisfied-and-cast-diagnostics.md) — amends 0103 and 0113 |
| 0126 | [Choose Distinct Starting Points for the Photo](0126-photo-specific-starting-points.md) |
| 0127 | [Non-Blocking Full-Size Publication and GPU Residency Proof for Engine Keep](0127-non-blocking-full-size-engine-keep.md) — amends 0123 § 3 for parallel strip composition, async PBO readback, GPU residency proof and delayed photo progress |
| 0128 | [Perceptual Clipping Diagnostics and Mood Tonal Roll-Off](0128-perceptual-clipping-diagnostics-and-mood-rolloff.md) — amends 0103, 0113 and 0125 |
| 0129 | [Per-Version Working Subject Cutouts and Edge-Aware Full-Size Keep](0129-working-cutout-cache-and-edge-upsampling.md) — amends 0106 and extends 0124 for cached subject/background cutouts and halo-free full-size Keep |
| 0130 | [Retire the Unused Creative Session Gateway](0130-retire-unused-creative-session-gateway.md) — extends 0101 to the predecessor canvas gateway and its exclusive runtime |
| 0131 | [System Appearance and Neutral Light Chrome](0131-system-and-neutral-light-appearance.md) — completes the light palette deferred by 0112; amended: the ground round the photo is light in Light |
| 0132 | [Source-set catalogue measurements and local correction candidates](0132-local-catalogue-consistency-candidates.md) — local reports, bounded corrections, original preservation and no new browser authority |
| 0135 | [GPU-Reduced Mask Install Proof and Non-Blocking Local Keep](0135-gpu-checked-mask-install-for-local-keep.md) — extends 0127's GPU residency pyramid to local layer masks and amends 0129's synchronous cutout and mask readbacks |
| 0133 | [Conservative Enclosed Background and Attached Subject Details](0133-conservative-cutout-details.md) — extends 0129 for conservative hole recognition and working-size detail seeds |
| 0136 | [Page Inactive Photo Sources Locally for Ask Sets](0136-local-resource-paging-for-ask-sets.md) — exact local scratch pages retain independent History within the existing admission limits |
| 0134 | [Crop and Straighten Share One Geometry Command](0134-crop-straighten-geometry.md) |
| 0138 | [Responsive Raster Export and Honest Encoded Previews](0138-responsive-raster-export.md) |
| 0137 | [Photo Entry Before Unavailable Looks](0137-photo-entry-before-unavailable-looks.md) |
| 0139 | [Tone Curves and Split Toning for Cinematic and Moody](0139-mood-curves-for-cinematic-and-moody.md) — amends 0102 and 0128 for filmic shoulder/toe curves, teal-amber split toning and moody vignette |
| 0140 | [Background Starting Points Preview as Tiles on Any Size of Photo](0140-background-starter-tiles-at-any-photo-size.md) — amends 0121 and 0126; retires 0104's residual 3 MP UI starter cap |
| 0141 | [One-Click Local Subject and Background Selection](0141-one-click-local-subject-selection.md) |
| 0142 | [Concurrent Landing Proof with Exact Unit Shards](0142-concurrent-landing-gate.md) |
| 0143 | [Decisions Taken While Landing the MAGIC9 Lanes](0143-magic9-working-decisions.md) |
| 0144 | [Layer Mask Gestures Are Commands](0144-mask-commands-and-parameters.md) |
| 0147 | [Project Automation Keeps Its Results; Budgets for Project Work](0147-project-round-decisions-and-budgets.md) |
| 0148 | [Optional Review and Export Dialogs Load on First Use](0148-optional-review-surfaces-load-on-first-use.md) |
| 0150 | [Paid Image Requests Reserve the Cap and Record Actual Spend](0150-paid-images-reserve-the-cap.md) |
| 0151 | [`run-local-method`: A Saved Method Runs Locally from Automation and the Command Line](0151-run-local-method-command.md) |
| 0152 | [Project Thumbnails Live in Their Own Store; Projects Hold up to 5,000 Photos](0152-project-thumbnails-own-store.md) |
| 0154 | [Ask Drafts On-Device Alternatives, Undoes Its Own Keep; Dropping Photos Makes a Project](0154-ask-and-hub-round-decisions.md) |
| 0155 | [Catalogue Tone Matches Backdrops Across a Set and Products Only Within Their Own Group](0155-catalogue-tone-within-product-groups.md) |
| 0156 | [Every Provider Role Defaults to Its Newest Model and API Version](0156-every-provider-call-on-the-latest-model.md) |
| 0157 | [Saved Methods Can Try IS-Net on This Device](0157-on-device-object-segmentation.md) |
| 0158 | [Save Writes a Project Photo Back to Its Project](0158-save-writes-a-project-photo-to-its-project.md) |
| 0159 | [The Command Line Can Prepare a Saved Look, Never Keep It](0159-command-line-prepares-a-saved-look.md) |
| 0160 | [The On-Device Look Knows About Shared Logos, Overlay Text and Modest Enlargement](0160-brand-marks-and-modest-enlargement-in-the-on-device-look.md) |
| 0161 | [Engine-Written Capabilities Run in a Sandbox, and Are Not Wired In Yet](0161-engine-written-capabilities-run-in-a-sandbox.md) |
| 0162 | [Bundle Guards Protect Start-Up Time, First-Open Pause and Offline Storage](0162-experience-tied-bundle-guards.md) — supersedes the fixed size budgets of 0145, 0146, 0149 and 0153 |
| 0163 | [An Image-Model Edit Is Locked to the Area the Person Approved](0163-an-image-model-edit-is-locked-to-the-approved-area.md) |
| 0164 | [Person-Attached Reference Photos for Engine Edits](0164-person-attached-reference-photos.md) |
| 0165 | [Ask Uses the Alpha of Cutout Photos](0165-ask-uses-the-alpha-of-cutout-photos.md) |
| 0166 | [Ask Keeps an Initial Refusal in the Conversation](0166-ask-keeps-an-initial-refusal-in-the-conversation.md) |
| 0167 | [Configure the Image Service and Benchmark Judge Independently](0167-configure-the-image-service-and-benchmark-judge-independently.md) |
| 0168 | [Upgrade the Local Jobs Database to v7](0168-upgrade-the-local-jobs-database-to-v7.md) |
| 0169 | [Relight the Contents Before a Paid Glass Fallback](0169-relight-the-contents-before-a-paid-glass-fallback.md) |
| 0170 | [Check Photo Structure When Removing Overlay Text](0170-check-photo-structure-when-removing-overlay-text.md) |
| 0171 | [Ask Sets Follow the Requested Photos and Review](0171-ask-sets-follow-the-requested-photos-and-review.md) |
| 0172 | [Saved Looks Carry Proven Steps on This Device](0172-saved-looks-carry-proven-steps-on-this-device.md) |
| 0174 | [Local Finishing Preserves Photo Details](0174-local-finishing-preserves-photo-details.md) |
| 0175 | [Project Look Choices Carry Through Review and Export](0175-project-look-choices-carry-through-review-and-export.md) |
| 0177 | [Image Sets Share One Approved Allowance](0177-image-sets-share-one-approved-allowance.md) |
| 0178 | [Prepare Project Photos Off-Thread and Publish in Order](0178-prepare-project-photos-off-thread-and-publish-in-order.md) |
| 0179 | [Engine v3: One Layer Program and Legacy Loop Deletion](0179-engine-v3-unified-layer-program.md) |
| 0180 | [Mark Collar Requires Outline Evidence](0180-mark-collar-requires-outline-evidence.md) |
| 0181 | [Offer Paid Image Generation by Default](0181-paid-image-generation-default.md) |
| 0182 | [Keep Native Partial Surgical Repair](0182-keep-native-partial-surgical-repair.md) |
| 0183 | [Prepare Cleans Plain-Corner Vendor Marks](0183-prepare-clean-plain-corner-vendor-marks.md) |
| 0184 | [Per-Task Container Reuse for Host-Authored Layer Sources](0184-per-task-warm-layer-source-container.md) — draft |
| 0185 | [Exit Codes and Summary Counts for Catalogue Consistency and Fix](0185-catalogue-consistency-exit-codes.md) |
| 0186 | [Corner Vendor Logos Across the Catalogue Flow](0186-catalogue-corner-vendor-logo-policy.md) |
| 0187 | [Prepare Then Method Is the Catalogue Release Route](0187-catalogue-prepare-then-method.md) |
| 0188 | [Studio Shadows on Clipped White Floors](0188-studio-shadows-on-clipped-white-floors.md) — draft |
| 0189 | [Centre Products Above Kept Corner Logos](0189-centre-products-above-kept-corner-logos.md) |
| 0190 | [Remove Recurring Catalogue Margin Captions by Default](0190-catalogue-recurring-margin-captions.md) |
| 0191 | [Method Removes Corner Vendor Logos on the Catalogue Release Route](0191-catalogue-method-removes-corner-logos.md) |
| 0192 | [CSV Image Position Controls SKU Export Names](0192-csv-image-position-controls-sku-export-names.md) |
| 0193 | [A held photo is reported as held, not as ready to keep](0193-a-held-photo-is-reported-as-held.md) |
| 0194 | [Session-only continuity for the Projects list](0194-session-only-continuity-for-the-projects-list.md) |
| 0195 | [A detected recurring logo is removed by default on a new Look](0195-detected-recurring-logo-removed-by-default.md) |
| 0196 | [Hydrogen is the engine's default planner and critic, and image generation is on by default](0196-hydrogen-is-the-engine-s-default-planner-and-critic-and.md) |
| 0197 | [Prepared results are stored compressed](0197-prepared-results-are-stored-compressed.md) |
| 0198 | [Draft ADR: folder export conflict policy](0198-draft-adr-folder-export-conflict-policy.md) |
| 0199 | [A look is authored by the engine's own planner, Antigravity and Codex included](0199-a-look-is-authored-by-the-engine-s-own-planner-antigravity.md) |
| 0200 | [Prepared results that could be freed are reported, not freed](0200-prepared-results-that-could-be-freed-are-reported-not-freed.md) |
| 0201 | [Saved-Look digest changes are declared, not hashed, and the list covers output code only](0201-saved-look-digest-changes-are-declared-not-hashed-and-the.md) |
| 0202 | [A Look run's storage pause is recorded on the job record](0202-a-look-run-s-storage-pause-is-recorded-on-the-job-record.md) |
| 0203 | [Draft ADR: a Look run whose tab closed continues in the next tab](0203-draft-adr-a-look-run-whose-tab-closed-continues-in-the-next.md) |
| 0204 | [A person's fix is a recorded resolution that every later screen reads](0204-a-person-s-fix-is-a-recorded-resolution-that-every-later.md) |
| 0205 | [Local receipts of project exports in Recents](0205-local-receipts-of-project-exports-in-recents.md) |
| 0206 | [Draft ADR: eslint-disable directives are mechanically protected](0206-draft-adr-eslint-disable-directives-are-mechanically.md) |
| 0207 | [A wall-clock speed bench drives the real app headlessly, outside every gate](0207-a-wall-clock-speed-bench-drives-the-real-app-headlessly.md) |
| 0208 | [Draft ADR: file compatibility corpus and bench](0208-draft-adr-file-compatibility-corpus-and-bench.md) |
| 0209 | [Draft: lint and contract enforcement of four layering rules](0209-draft-lint-and-contract-enforcement-of-four-layering-rules.md) |
| 0210 | [One real-GPU compile check for every shader, and destructive git denied for Claude agents](0210-one-real-gpu-compile-check-for-every-shader-and-destructive.md) |
| 0211 | [Draft: instruction-doc enforcement in docs:check](0211-draft-instruction-doc-enforcement-in-docs-check.md) |
| 0212 | [Device-local brand kits that start a project from a saved look](0212-device-local-brand-kits-that-start-a-project-from-a-saved.md) |
| 0213 | [Draft ADR: PSB admitted, CMYK PSD imported composite-only](0213-draft-adr-psb-admitted-cmyk-psd-imported-composite-only.md) |
| 0214 | [Local record of which photo heads each project delivered](0214-local-record-of-which-photo-heads-each-project-delivered.md) |
| 0215 | [Buttons on panels lift; fields stay inset](0215-buttons-on-panels-lift-fields-stay-inset.md) |
| 0216 | [Draft ADR: post-encode qualification runs in a child per parallel Prepare slot](0216-draft-adr-post-encode-qualification-runs-in-a-child-per.md) |
| 0217 | [Draft ADR: compatibility corpus round 2, refusals as an outcome](0217-draft-adr-compatibility-corpus-round-2-refusals-as-an.md) |
| 0218 | [Draft ADR: one single-image file list, and an in-repo TIFF decoder](0218-draft-adr-one-single-image-file-list-and-an-in-repo-tiff.md) |
| 0219 | [Draft ADR: land first, verify on main](0219-draft-adr-land-first-verify-on-main.md) |
| 0220 | [Draft ADR: two-phase process controllers in the landing gate](0220-draft-adr-two-phase-process-controllers-in-the-landing-gate.md) |
| 0221 | [`--ask-glow` and the Ask composer surface](0221-ask-glow-and-the-ask-composer-surface.md) |
| 0222 | [Draft: prune the agent instructions to what no check can hold](0222-draft-prune-the-agent-instructions-to-what-no-check-can-hold.md) |
| 0223 | [Draft: npm run engine prefers the newest installed LaMa toolkit image](0223-draft-npm-run-engine-prefers-the-newest-installed-lama.md) |
| 0224 | [Draft ADR: a folder export removes the empty file it created when its write does not finish](0224-draft-adr-a-folder-export-removes-the-empty-file-it-created.md) |
| 0225 | [Draft: one next step per engine state (lane enginepanel)](0225-draft-one-next-step-per-engine-state-lane-enginepanel.md) |
| 0226 | [Draft ADR (perf-edit): a whole-layer filter transfers its readback; rollback is proven on the GPU](0226-draft-adr-perf-edit-a-whole-layer-filter-transfers-its.md) |
| 0227 | [A broken dialog fails inside its own frame, not as the whole editor](0227-a-broken-dialog-fails-inside-its-own-frame-not-as-the-whole.md) |
| 0228 | [Draft ADR (w3-flow2): a paid removal zone may cross a box hint, never a containment fence](0228-draft-adr-w3-flow2-a-paid-removal-zone-may-cross-a-box-hint.md) |
| 0229 | [Draft ADR (w6-edgeblend): a ground-composite product locks its eroded core and unmixes its 2 px rim](0229-draft-adr-w6-edgeblend-a-ground-composite-product-locks-its.md) |
| 0230 | [ADR draft (areaops): Ask may pixelate a marked area on the device](0230-adr-draft-areaops-ask-may-pixelate-a-marked-area-on-the.md) |
| 0231 | [ADR draft (arealayer): Ask may put a marked area on its own layer](0231-adr-draft-arealayer-ask-may-put-a-marked-area-on-its-own.md) |
| 0232 | [Draft ADR (markseg-core): on-device promptable object selection for Ask marks](0232-draft-adr-markseg-core-on-device-promptable-object-selection.md) |
| 0233 | [Draft: catalogue release holds detached islands and reports what it did not read](0233-draft-catalogue-release-holds-detached-islands-and-reports.md) |
| 0234 | [Draft: Method sets corner marks aside before counting products; Prepare's logo check resumes from its answers](0234-draft-method-sets-corner-marks-aside-before-counting.md) |
| 0235 | [Draft ADR — Energy: light only where Ask is working, in the photo's own colours](0235-draft-adr-energy-light-only-where-ask-is-working-in-the.md) |
| 0236 | [Draft ADR — Energy, second pass: explicit state, a quieter frame, and where Keep goes](0236-draft-adr-energy-second-pass-explicit-state-a-quieter-frame.md) |
| 0237 | [ADR — Draft: A placed graphic may be sent with its crop for one paid print, shown only when it passes](0237-adr-draft-a-placed-graphic-may-be-sent-with-its-crop-for-one.md) |
| 0238 | [Draft ADR: energy outside Ask (Look runs, Keep, samples being tried)](0238-draft-adr-energy-outside-ask-look-runs-keep-samples-being.md) |
| 0239 | [ADR — Draft: A turn may make more than one paid image call; the paid control shows the turn's maximum](0239-adr-draft-a-turn-may-make-more-than-one-paid-image-call-the.md) |
| 0240 | [ADR — Draft: Paid call slots: each extra call in a turn has its own hold, and the paid control shows the sum](0240-adr-draft-paid-call-slots-each-extra-call-in-a-turn-has-its.md) |
| 0241 | [catalogue release: a last on-device outline, and an opt-in paid outline](0241-catalogue-release-a-last-on-device-outline-and-an-opt-in.md) |
| 0242 | [ADR — Draft: A paid turn is shown as one image and its tries; its first call is held to the amount shown](0242-adr-draft-a-paid-turn-is-shown-as-one-image-and-its-tries.md) |
| 0243 | [Draft ADR: TIFF colour profiles and float samples in the decoder, and straight APNG readback](0243-draft-adr-tiff-colour-profiles-and-float-samples-in-the.md) |
| 0244 | [Draft ADR: the source mark clean runs in each parallel Prepare slot's child](0244-draft-adr-the-source-mark-clean-runs-in-each-parallel.md) |
| 0245 | [Draft: the automatic Gemini route gets the Gemini ceiling](0245-draft-the-automatic-gemini-route-gets-the-gemini-ceiling.md) |
| 0246 | [Draft ADR: the context-loss checkpoint keeps RGBA16F colour as half bits](0246-draft-adr-the-context-loss-checkpoint-keeps-rgba16f-colour.md) |
| 0247 | [ADR — Draft: The paid graphic print is on by default; only a turn that can send a graphic declares its retry](0247-adr-draft-the-paid-graphic-print-is-on-by-default-only-a.md) |
| 0248 | [Draft ADR: a kept Ask look is not clipped by a marquee drawn later](0248-draft-adr-a-kept-ask-look-is-not-clipped-by-a-marquee-drawn.md) |
| 0249 | [ADR draft (w7-nearmiss): a near-miss paid removal may get one focused second regional call](0249-adr-draft-w7-nearmiss-a-near-miss-paid-removal-may-get-one.md) |
| 0250 | [ADR — Draft: The paid graphic print asks for the graphic at its own size, asks differently the second time, and is judged against what a real print does](0250-adr-draft-the-paid-graphic-print-asks-for-the-graphic-at-its.md) |
| 0251 | [Draft ADR g-nearmissui: the near-miss second call is on in the product screens](0251-draft-adr-g-nearmissui-the-near-miss-second-call-is-on-in.md) |
| 0252 | [Draft ADR catnb3: the catalogue clean plate is a Nano Banana 3 hard-mask crop](0252-draft-adr-catnb3-the-catalogue-clean-plate-is-a-nano-banana-3-hard-mask-crop.md) |
| 0253 | [Draft ADR bannerprint: seller banners are removed only as a targeted step that keeps the product's print](0253-draft-adr-bannerprint-seller-banners-are-removed-only-as-a.md) |
| 0254 | [Draft ADR: the .gimpshop reader opens what the writer saves](0254-draft-adr-the-gimpshop-reader-opens-what-the-writer-saves.md) |
| 0255 | [Draft ADR: one platform seam for a desktop shell](0255-draft-adr-one-platform-seam-for-a-desktop-shell.md) |
| 0256 | [Draft ADR: share one IS-Net across Method workers; do not tile the subject stage](0256-draft-adr-share-one-is-net-across-method-workers-do-not-tile.md) |
| 0257 | [Draft: Ask turn memory for the planner (off by default)](0257-draft-ask-turn-memory-for-the-planner-off-by-default.md) |
| 0258 | [Draft — 8-bit selection masks in undo history](0258-draft-8-bit-selection-masks-in-undo-history.md) |
| 0259 | [Draft ADR: the desktop app pairs with the local image engine](0259-draft-adr-the-desktop-app-pairs-with-the-local-image-engine.md) |
| 0260 | Reserved, not minted (first camera RAW draft; reverted, re-landed as 0262) |
| 0261 | [Draft: sample trials run in a worker; the page admits the reply](0261-draft-sample-trials-run-in-a-worker-the-page-admits-the.md) |
| 0262 | [Draft ADR: camera RAW (DNG) through an in-repo Rust/WASM decoder](0262-draft-adr-camera-raw-dng-through-an-in-repo-rust-wasm.md) |
| 0263 | [Draft ADR: desktop bridge sections for wave 3 (keys, notify, models, files, memory, ai, photos, login)](0263-draft-adr-desktop-bridge-sections-for-wave-3-keys-notify.md) |
| 0264 | [Draft ADR: a standby layer-source container and a 120 s parked window](0264-draft-adr-a-standby-layer-source-container-and-a-120-s.md) |
| 0265 | [Draft ADR: provider keys on desktop live in the shell, encrypted with the system Keychain](0265-draft-adr-provider-keys-on-desktop-live-in-the-shell.md) |
| 0266 | [A faster, exact JPEG decoder for the CLI and Method pipelines](0266-a-faster-exact-jpeg-decoder-for-the-cli-and-method-pipelines.md) |
| 0267 | [Draft ADR: the person's own AI command-line tools as an Ask planner/critic source on the desktop](0267-draft-adr-the-person-s-own-ai-command-line-tools-as-an-ask.md) |
| 0268 | [Draft: a watched (hot) folder on desktop](0268-draft-a-watched-hot-folder-on-desktop.md) |
| 0269 | [Draft: desktop project photos linked by folder grant](0269-draft-desktop-project-photos-linked-by-folder-grant.md) |
| 0270 | [Draft: the engine may start without its sandbox (`sandbox: optional`)](0270-draft-the-engine-may-start-without-its-sandbox-sandbox.md) |
| 0271 | [ADR — Draft: Recorded Automations (record an edit once, repeat it on other photos)](0271-adr-draft-recorded-automations-record-an-edit-once-repeat-it.md) |
| 0272 | [Draft ADR: bridge channels for accounts, key hint and test, and engine setup](0272-draft-adr-bridge-channels-for-accounts-key-hint-and-test-and.md) |
| 0273 | [Draft ADR: the desktop app ships the image engine](0273-draft-adr-the-desktop-app-ships-the-image-engine.md) |
| 0274 | [Draft ADR: the desktop shell's accounts section, key hint and $0 key test](0274-draft-adr-the-desktop-shell-s-accounts-section-key-hint-and.md) |
| 0275 | [Draft ADR: a recorded automation may ask the person's own model to decide its undecided steps](0275-draft-adr-a-recorded-automation-may-ask-the-person-s-own.md) |
| 0276 | [Draft ADR: what the bundled image engine is set up with (planner, keys, sandbox, native models)](0276-draft-adr-what-the-bundled-image-engine-is-set-up-with.md) |
| 0277 | [Draft ADR: the desktop Accounts dialog](0277-draft-adr-the-desktop-accounts-dialog.md) |
| 0278 | [Draft ADR: Enter applies in Create Shape Selection and Edit Anchor](0278-draft-adr-enter-applies-in-create-shape-selection-and-edit.md) |
| 0279 | [Draft ADR: a new request starts after Stop without Continue](0279-draft-adr-a-new-request-starts-after-stop-without-continue.md) |
| 0280 | [Draft — What a background change takes back from the subject matte](0280-draft-what-a-background-change-takes-back-from-the-subject.md) |
| 0281 | [A newer model or one model's price change no longer stops the engine](0281-a-newer-model-or-one-model-s-price-change-no-longer-stops.md) |
| 0282 | [Content-Aware Fill and Smooth Fill finish at full size](0282-content-aware-fill-and-smooth-fill-finish-at-full-size.md) |
| 0283 | [Draft ADR — Prepare Image Sizes and Marketplace export use clamped linear-light Lanczos-3](0283-draft-adr-prepare-image-sizes-and-marketplace-export-use.md) |
| 0284 | [Draft ADR: noise reduction works on the photo's own pixels](0284-draft-adr-noise-reduction-works-on-the-photo-s-own-pixels.md) |
| 0285 | [Paid removal requests always name the object](0285-paid-removal-requests-always-name-the-object.md) |
| 0286 | [ADR — Draft — Sharpen and Clarity draw no coloured or dark outlines](0286-adr-draft-sharpen-and-clarity-draw-no-coloured-or-dark.md) |
| 0287 | [What works offline the first time, decided file by file](0287-what-works-offline-the-first-time-decided-file-by-file.md) |
| 0288 | [Draft ADR (mb-pasteback): a paid removal's paste zone travels as labels at every size, and can follow a lifted shadow](0288-draft-adr-mb-pasteback-a-paid-removal-s-paste-zone-travels.md) |
| 0289 | [ADR — Draft — A look asked for on an open crop or turn joins it, keeps to its area through the frame, and adds the white faces the flood missed](0289-adr-draft-a-look-asked-for-on-an-open-crop-or-turn-joins-it.md) |
| 0290 | [ADR — Draft: The app is cross-origin isolated, and on-device models use several threads where that is safe](0290-adr-draft-the-app-is-cross-origin-isolated-and-on-device.md) |
| 0291 | [ADR — Draft — Ask and the image engine share one drawn glyph family and one motion grammar, and never claim a draft that is not there](0291-adr-draft-ask-and-the-image-engine-share-one-drawn-glyph.md) |
| 0292 | [Ask is one panel beside the photo: it offers, it keeps one stack of steps, the draft is judged on the photo, and the image engine has one door](0292-ask-is-one-panel-beside-the-photo-it-offers-it-keeps-one.md) |
| 0293 | [Draft — Raise the first-use bundle ceilings](0293-draft-raise-the-first-use-bundle-ceilings.md) |
| 0294 | [A project keeps its own record on the device: seven empty stores in the runs database](0294-a-project-keeps-its-own-record-on-the-device-seven-empty.md) |
| 0295 | [Ask's own Keep again is Ask's Redo: the Keep comes back kept, with its Undo](0295-ask-s-own-keep-again-is-ask-s-redo-the-keep-comes-back-kept.md) |
| 0296 | [Results the keep worker builds itself reach the project record](0296-results-the-keep-worker-builds-itself-reach-the-project.md) |
| 0297 | [Draft ADR: measure review drafts at full size before calling them ready](0297-draft-adr-measure-review-drafts-at-full-size-before-calling.md) |
| 0298 | [A look run writes its first rows into the project record, and a deleted project takes its record with it](0298-a-look-run-writes-its-first-rows-into-the-project-record-and.md) |
| 0299 | [Keep refuses a draft made before the look was changed](0299-keep-refuses-a-draft-made-before-the-look-was-changed.md) |
| 0300 | [The person chooses which photos a look covers, and the record remembers it](0300-the-person-chooses-which-photos-a-look-covers-and-the-record.md) |
| 0301 | [Draft ADR: Keep Own Size and Smaller Result from the project page](0301-draft-adr-keep-own-size-and-smaller-result-from-the-project.md) |
| 0302 | [Forget a remembered choice, and Forget and Put Back](0302-forget-a-remembered-choice-and-forget-and-put-back.md) |
| 0303 | [Draft ADR: twelve versions of a look, never dropped while in use, and what deleting one costs](0303-draft-adr-twelve-versions-of-a-look-never-dropped-while-in.md) |
| 0304 | [Draft ADR: remembered choices are turned on by a tick, bound at run start, and used only for drafts](0304-draft-adr-remembered-choices-are-turned-on-by-a-tick-bound.md) |
| 0305 | [One approval per group sends project photos to the image engine, first one before the rest](0305-one-approval-per-group-sends-project-photos-to-the-image.md) |
| 0306 | [The project record says which photos went to the image engine, and what it cost](0306-the-project-record-says-which-photos-went-to-the-image.md) |
| 0307 | [Each export is written to the project's record: which files went out, by name](0307-each-export-is-written-to-the-project-s-record-which-files.md) |
| 0308 | [The Ask set controller may be split, so the set's scope rule has one owner](0308-the-ask-set-controller-may-be-split-so-the-set-s-scope-rule.md) |
| 0309 | [A look run without workers makes its photos with the worker's own procedure and rules](0309-a-look-run-without-workers-makes-its-photos-with-the-worker.md) |
| 0310 | [An Ask set belongs to the project on screen, and closes only when the person is in another project](0310-an-ask-set-belongs-to-the-project-on-screen-and-closes-only.md) |
| 0311 | [Draft ADR: one button system, separated by fill](0311-draft-adr-one-button-system-separated-by-fill.md) |
| 0312 | [Draft ADR: large lettering over a product goes to the paid regional edit](0312-draft-adr-large-lettering-over-a-product-goes-to-the-paid.md) |
| 0313 | [The accent is graphite, not a choice](0313-the-accent-is-graphite-not-a-choice.md) |
| 0314 | [A broken part of the editor fails in its own place, not as the whole app](0314-a-broken-part-of-the-editor-fails-in-its-own-place-not-as.md) |
| 0315 | [Draft ADR — The engine offers its helpers on whatever sandbox image is installed](0315-draft-adr-the-engine-offers-its-helpers-on-whatever-sandbox.md) |
| 0316 | [ADR — Draft — A look on a light backdrop waits for the product cutout, adds none of the white beside the product, and ends an added face at the product's edges](0316-adr-draft-a-look-on-a-light-backdrop-waits-for-the-product.md) |
| 0317 | [Ask's object finder asks before it downloads its model](0317-ask-s-object-finder-asks-before-it-downloads-its-model.md) |
| 0318 | [Flow builds up within one stroke](0318-flow-builds-up-within-one-stroke.md) |
| 0319 | [The look model downloads only on the person's yes, and its worker holds that rule](0319-the-look-model-downloads-only-on-the-person-s-yes.md) |
| 0320 | [Draft ADR: sharpening previews are drawn at the photo's size](0320-draft-adr-sharpening-previews-are-drawn-at-the-photo-s-size.md) |
| 0321 | [Content-Aware Fill runs its long loops natively and searches thin selections sparsely](0321-content-aware-fill-runs-its-long-loops-natively-and-searches.md) |
| 0322 | [Draft ADR (fin-pasteback): a followed shadow gets its light back, and stays off until nothing in it is lost](0322-draft-adr-fin-pasteback-a-followed-shadow-gets-its-light.md) |
| 0323 | [camera RAW opens in the editor (DNG, NEF, ARW)](0323-camera-raw-opens-in-the-editor-dng-nef-arw.md) |
| 0324 | [A deleted look goes to Recently deleted](0324-a-deleted-look-goes-to-recently-deleted.md) |
| 0325 | [An unfinished path takes Undo, and folding a group is not a History step](0325-an-unfinished-path-takes-undo-and-folding-a-group-is-not-a.md) |
| 0326 | [Draft ADR: pushes run the related tests, releases rest on the full run](0326-draft-adr-pushes-run-the-related-tests-releases-rest-on-the.md) |
| 0327 | [a catalogue batch finishes by itself](0327-a-catalogue-batch-finishes-by-itself.md) |
| 0328 | [the other batch commands continue by themselves too](0328-the-other-batch-commands-continue-by-themselves-too.md) |
| 0329 | [A brand kit holds a logo and two fonts](0329-a-brand-kit-holds-a-logo-and-two-fonts.md) |
| 0330 | [Draft ADR: project templates keep references, and the Projects list keeps its view](0330-draft-adr-project-templates-keep-references-and-the-projects.md) |
| 0340 | [Showing or hiding a layer is not a History step](0340-showing-or-hiding-a-layer-is-not-a-history-step.md) |
| 0341 | [Free Transform stores a perspective only when it bends the layer](0341-free-transform-stores-a-perspective-only-when-it-bends.md) |
| 0342 | [A 16-bit photo stays 16-bit in the project file, a duplicate and a recovery copy](0342-a-16-bit-photo-stays-16-bit-in-the-project-file.md) |
| 0343 | [A project knows its destinations, and what each one has](0343-a-project-knows-its-destinations-and-what-each-one-has.md) |
| 0344 | [Draft ADR: a project backup carries the project's own decisions, and nothing about the device](0344-draft-adr-a-project-backup-carries-the-project-s-own.md) |
| 0345 | [Draft ADR: photo crops take ordinary shop photos and supplied marks](0345-draft-adr-photo-crops-take-ordinary-shop-photos-and-supplied.md) |
| 0346 | [Show stored data this version cannot read, and let a person remove a look or collection of it](0346-show-stored-data-this-version-cannot-read-and-let-a-person.md) |
| 0347 | [Draft ADR: every command checks a photo file before decoding it](0347-draft-adr-every-command-checks-a-photo-file-before-decoding.md) |
| 0348 | [Draft: the catalogue fix clears backdrop its first field missed](0348-draft-the-catalogue-fix-clears-backdrop-its-first-field.md) |
| 0349 | [Draft ADR: hold a damaged photo, and never frame one that could not be cut out](0349-draft-adr-hold-a-damaged-photo-and-never-frame-one-that.md) |
| 0350 | [Draft ADR: supplied masks, one shape, and no tone change](0350-draft-adr-supplied-masks-one-shape-and-no-tone-change.md) |
| 2026 | [the sandbox recovers in place, and one large program at a time may use 1 GiB](2026-12-22-the-sandbox-recovers-in-place-and-one-large-program-at-a.md) |
| 2027 | [Draft ADR: a file from anywhere cannot freeze or exhaust the editor](2027-draft-adr-a-file-from-anywhere-cannot-freeze-or-exhaust-the.md) |
| 2028 | [Draft ADR — A brand kit's look is optional](2028-draft-adr-a-brand-kit-s-look-is-optional.md) |
| 2029 | [Draft ADR: one format for what happened in a run](2029-draft-adr-one-format-for-what-happened-in-a-run.md) |
| 2030 | [Draft ADR: one total of what was spent, counted but not capped](2030-draft-adr-one-total-of-what-was-spent-counted-but-not-capped.md) |
| 2031 | [Draft ADR: a saved Look run no longer holds the editor lock](2031-draft-adr-a-saved-look-run-no-longer-holds-the-editor-lock.md) |
| 2032 | [Draft ADR: a run refuses an effect it cannot draw](2032-draft-adr-a-run-refuses-an-effect-it-cannot-draw.md) |
| 2033 | [Scheduled runs start on any screen, and catch up once](2033-scheduled-runs-start-on-any-screen-and-catch-up-once.md) |
| 2034 | [Draft ADR: raising a spending limit needs a person's confirmation](2034-draft-adr-raising-a-spending-limit-needs-a-person-s.md) |
| 2035 | [`method run` retries a lost photo once and continues with the same command](2035-method-run-retries-a-lost-photo-once-and-continues-with-the.md) |
| 2036 | [Check Consistency measures a project on this device and fixes through set drafts](2036-check-consistency-measures-a-project-on-this-device-and.md) |
| 2037 | [Set Keep can crop and straighten](2037-set-keep-can-crop-and-straighten.md) |
| 2038 | [Draft ADR: the marketplace batch measures its own cutouts, and cuts along edges on a plain backdrop](2038-draft-adr-the-marketplace-batch-measures-its-own-cutouts-and.md) |
| 2039 | [Draft ADR: one shape finds the product itself and continues milder backdrops](2039-draft-adr-one-shape-finds-the-product-itself-and-continues.md) |
| 2040 | [Saved Looks depend only on the code that can alter their output](2040-saved-looks-depend-only-on-the-code-that-can-alter-their.md) |
| 2041 | [Draft ADR: a landing checks every build its change can break](2041-draft-adr-a-landing-checks-every-build-its-change-can-break.md) |
| 2042 | [Draft ADR: a batch run draws the adjustment the editor showed](2042-draft-adr-a-batch-run-draws-the-adjustment-the-editor-showed.md) |
| 2043 | [Draft ADR: adjustments in a row keep the range the editor keeps](2043-draft-adr-adjustments-in-a-row-keep-the-range-the-editor.md) |
| 2044 | [Draft ADR: Erase works from a list of every local store, and a deleted project takes its leftovers with it](2044-draft-adr-erase-works-from-a-list-of-every-local-store-and-a.md) |
| 2045 | [Draft ADR — Five batch commands answer photo by photo in one form, and keep every picture they replace](2045-draft-adr-five-batch-commands-answer-photo-by-photo-in-one.md) |
| 2046 | [Whitening the backdrop leaves the product alone](2046-whitening-the-backdrop-leaves-the-product-alone.md) |
| 2047 | [Draft ADR: a background change paints over only what the backdrop reaches](2047-draft-adr-a-background-change-paints-over-only-what-the.md) |
| 2048 | [Draft: package order, network doors and giant files are held by a check](2048-draft-package-order-network-doors-and-giant-files-are-held.md) |
| 2049 | [Draft ADR eng-secondtry: a removal's second try goes to whichever call needs it first](2049-draft-adr-eng-secondtry-a-removal-s-second-try-goes-to.md) |
| 2050 | [Draft ADR: an opening that took a smaller one whole is not surely a gap](2050-draft-adr-an-opening-that-took-a-smaller-one-whole-is-not.md) |
| 2051 | [Draft ADR mb-er-taughtkeep: "Keep N" takes what a taught step changed once 20 of its results were looked at and none was turned down](2051-draft-adr-mb-er-taughtkeep-keep-n-takes-what-a-taught-step.md) |
| 2052 | [An unconfirmed charge stops a spending limit, and the person may go on with what is left](2052-an-unconfirmed-charge-stops-a-spending-limit-and-the-person.md) |
| 2053 | [Draft ADR mb-er-originals: every settled photo goes out, by one rule](2053-draft-adr-mb-er-originals-every-settled-photo-goes-out-by.md) |
| 2054 | [Draft ADR mb-er-service-settings: saving one engine setting keeps the others](2054-draft-adr-mb-er-service-settings-saving-one-engine-setting.md) |
| 2055 | [ADR draft mb-er-engine-pick: a draft is no longer replaced because the other one "leaves less mark"](2055-adr-draft-mb-er-engine-pick-a-draft-is-no-longer-replaced.md) |
| 2056 | [Draft ADR mb-er-projects-seats: Review opens the photos it names, and Quick Look shows the result](2056-draft-adr-mb-er-projects-seats-review-opens-the-photos-it.md) |
| 2057 | [Draft ADR mb-er-looks-damage: a photo that cuts its own product off asks for a look](2057-draft-adr-mb-er-looks-damage-a-photo-that-cuts-its-own.md) |
| 2058 | [Draft ADR mb-er-looks-size: one answer finishes the photos of a Look run whose product is too small](2058-draft-adr-mb-er-looks-size-one-answer-finishes-the-photos-of.md) |
| 2059 | [Draft ADR mb-er-batch-line: a photo's line says the reason, the place and the one next step](2059-draft-adr-mb-er-batch-line-a-photo-s-line-says-the-reason.md) |
| 2060 | [Draft ADR mb-er-service-rejoin: one press on Connect brings a tab back to the engine](2060-draft-adr-mb-er-service-rejoin-one-press-on-connect-brings-a.md) |
| 2061 | [Draft ADR mb-er-projects-decide: one writer for a person's answers about held photos](2061-draft-adr-mb-er-projects-decide-one-writer-for-a-person-s.md) |
| 2062 | [Draft ADR — mb-er-ask-picture: an added image stays with its request, and words that mean one are not sent without it](2062-draft-adr-mb-er-ask-picture-an-added-image-stays-with-its.md) |
| 2063 | [Draft ADR mb-er-looks-keepdraft: a held photo keeps the picture that was made](2063-draft-adr-mb-er-looks-keepdraft-a-held-photo-keeps-the.md) |
| 2064 | [Draft ADR — A batch run says whether it lives, and one Ctrl+C stops it cleanly](2064-draft-adr-a-batch-run-says-whether-it-lives-and-one-ctrl-c.md) |
| 2065 | [ADR — Draft — A look said with a crop or turn keeps a white background unless that would leave a seam in the product](2065-adr-draft-a-look-said-with-a-crop-or-turn-keeps-a-white.md) |
| 2066 | [Draft ADR ask-wholestop: a marked-area request asks before the whole photo leaves, whatever it costs](2066-draft-adr-ask-wholestop-a-marked-area-request-asks-before.md) |
| 2067 | [Draft ADR: an adjustment belongs to the area it was made in](2067-draft-adr-an-adjustment-belongs-to-the-area-it-was-made-in.md) |
| 2068 | [In a follow-up chain, only the person's newest words may ask for a paid picture](2068-in-a-follow-up-chain-only-the-person-s-newest-words-may-ask.md) |
| 2069 | [Draft ADR — A font counts as there only when the device draws it](2069-draft-adr-a-font-counts-as-there-only-when-the-device-draws.md) |
| 2070 | [Draft ADR mb-er-desk-files: the desktop app's own page may use the files a person gives it](2070-draft-adr-mb-er-desk-files-the-desktop-app-s-own-page-may.md) |
| 2071 | [ADR draft (mb-er-paid-outline-look): a picture with a paid outline is a draft, never a release](2071-adr-draft-mb-er-paid-outline-look-a-picture-with-a-paid.md) |
| 2072 | [Draft ADR — the Mac app gives project work one memory budget from the Mac's real RAM](2072-draft-adr-the-mac-app-gives-project-work-one-memory-budget.md) |
| 2073 | [Draft ADR mb-er-shops-backdrop: a kept shadow is whole or left out, and backdrop is never kept as product](2073-draft-adr-mb-er-shops-backdrop-a-kept-shadow-is-whole-or.md) |
| 2074 | [Draft ADR: a long cast shadow does not decide where the product stands](2074-draft-adr-a-long-cast-shadow-does-not-decide-where-the.md) |
| 2075 | [ADR draft (mb-er-second-outline): a second outline is a draft, never a release](2075-adr-draft-mb-er-second-outline-a-second-outline-is-a-draft.md) |
| 2076 | [Draft ADR: a named reviewer may answer for stuck batch photos](2076-draft-adr-a-named-reviewer-may-answer-for-stuck-batch-photos.md) |
| 2077 | [ADR draft (mb-er-quality-choice): one answer per folder or project says whether its photos may be sent](2077-adr-draft-mb-er-quality-choice-one-answer-per-folder-or.md) |
| 2078 | [Draft: folders Chromium blocks in the Mac app, and Apply after the model question](2078-draft-folders-chromium-blocks-in-the-mac-app-and-apply-after.md) |
| 2079 | [ADR draft (mb-er-speed-batchstart): batch workers run from built files on a clean checkout](2079-adr-draft-mb-er-speed-batchstart-batch-workers-run-from.md) |
| 2080 | [Draft ADR: The Mac app runs the command line's folder batch in its own processes](2080-draft-adr-the-mac-app-runs-the-command-line-s-folder-batch.md) |
| 2081 | [Draft ADR: finding AI command-line tools installed with a version manager](2081-draft-adr-finding-ai-command-line-tools-installed-with-a.md) |
| 2082 | [Draft ADR: One screen says what drives the Mac app](2082-draft-adr-one-screen-says-what-drives-the-mac-app.md) |
| 2083 | [Draft ADR: one light may outlast 240 ms](2083-draft-adr-one-light-may-outlast-240-ms.md) |
| 2084 | [Draft ADR: Image edits through the person's own agy sign-in](2084-draft-adr-image-edits-through-the-person-s-own-agy-sign-in.md) |
| 2085 | [Draft ADR: the brush starts at Flow 100%](2085-draft-adr-the-brush-starts-at-flow-100.md) |
| 2086 | [Draft ADR: Crop starts its frame when it is picked](2086-draft-adr-crop-starts-its-frame-when-it-is-picked.md) |
| 2087 | [Draft ADR: a handle under the pointer is larger and tinted](2087-draft-adr-a-handle-under-the-pointer-is-larger-and-tinted.md) |
| 2088 | [Draft ADR: a sheet that changes the photo does not cover it](2088-draft-adr-a-sheet-that-changes-the-photo-does-not-cover-it.md) |
| 2089 | [Draft ADR: deleting a layer asks nothing and offers Undo](2089-draft-adr-deleting-a-layer-asks-nothing-and-offers-undo.md) |
| 2090 | [The Mac app says why it will not run a tool, and runs the copy it checked](2090-the-mac-app-says-why-it-will-not-run-a-tool-and-runs-the.md) |
| 2091 | [Draft ADR: a whole photo goes to Gemini at 2K in its own shape](2091-draft-adr-a-whole-photo-goes-to-gemini-at-2k-in-its-own.md) |
| 2092 | [Drift correction stops at the darkest tone the surround shows](2092-drift-correction-stops-at-the-darkest-tone-the-surround.md) |
| 2093 | [Draft ADR: Pictures for the paid image services are resized with a sharper filter](2093-draft-adr-pictures-for-the-paid-image-services-are-resized.md) |
| 2094 | [Draft ADR: dialogs move, and never blur the photo](2094-draft-adr-dialogs-move-and-never-blur-the-photo.md) |
| 2095 | [Menus arrive from their edge, filter as you type, and say why a row is off](2095-menus-arrive-from-their-edge-filter-as-you-type-and-say-why.md) |
| 2096 | [Draft ADR — The first result can be judged and corrected before a second yes sends the rest](2096-draft-adr-the-first-result-can-be-judged-and-corrected.md) |
| 2097 | [Draft ADR: When agy is full, used up, or too small for an edit](2097-draft-adr-when-agy-is-full-used-up-or-too-small-for-an-edit.md) |
| 2098 | [Options few people touch rest in More](2098-options-few-people-touch-rest-in-more.md) |
| 2099 | [Every value is direct: the slider and the number field](2099-every-value-is-direct-the-slider-and-the-number-field.md) |
| 2100 | [Draft ADR: after a Keep, a request uses the area marked now](2100-draft-adr-after-a-keep-a-request-uses-the-area-marked-now.md) |
| 2101 | [Filters are set on the photo](2101-filters-are-set-on-the-photo.md) |
| 2102 | [Draft: the Pro tool rail is one column of shared slots](2102-draft-the-pro-tool-rail-is-one-column-of-shared-slots.md) |
| 2103 | [The install JavaScript ceiling is 2,650 kB](2103-the-install-javascript-ceiling-is-2-650-kb.md) |
| 2104 | [The slider is drawn: a capsule, a track that says what it measures, a plate while dragging](2104-the-slider-is-drawn-a-capsule-a-track-that-says-what-it.md) |
| 2105 | [The giant canvas and menu files are split into named parts](2105-the-giant-canvas-and-menu-files-are-split-into-named-parts.md) |
| 2106 | [Draft ADR — The canvas is resized on the photo](2106-draft-adr-the-canvas-is-resized-on-the-photo.md) |
| 2107 | [Draft ADR: a removal's second paid try says what was wrong with the first](2107-draft-adr-a-removal-s-second-paid-try-says-what-was-wrong.md) |
| 2108 | [Draft ADR — With an area selected, the Move tool moves the pixels in it](2108-draft-adr-with-an-area-selected-the-move-tool-moves-the.md) |
| 2109 | [Draft ADR: a large photo's paid removal is masked from the paste zone's target](2109-draft-adr-a-large-photo-s-paid-removal-is-masked-from-the.md) |
| 2110 | [Draft ADR: The Mac app offers the person's own Antigravity for pictures](2110-draft-adr-the-mac-app-offers-the-person-s-own-antigravity.md) |
| 2111 | [Draft ADR: light an object threw beside itself may stay after a paid removal](2111-draft-adr-light-an-object-threw-beside-itself-may-stay-after.md) |
| 2112 | [Draft ADR — The Blur and Sharpen brushes follow the photo's size, not GIMP's 3×3 kernel](2112-draft-adr-the-blur-and-sharpen-brushes-follow-the-photo-s.md) |
| 2113 | [Draft ADR — A masked layer widens with the pixels moved out of it](2113-draft-adr-a-masked-layer-widens-with-the-pixels-moved-out-of.md) |
| 2114 | [Draft ADR — An arrow is a line whose stroke carries heads](2114-draft-adr-an-arrow-is-a-line-whose-stroke-carries-heads.md) |
| 2115 | [Draft ADR: a knob uncovered from under an opaque mark stays refused](2115-draft-adr-a-knob-uncovered-from-under-an-opaque-mark-stays.md) |
| 2116 | [Draft ADR — A shape's layer is as large as the shape](2116-draft-adr-a-shape-s-layer-is-as-large-as-the-shape.md) |
| 2117 | [Draft ADR — A badge is a group with one shape and one text](2117-draft-adr-a-badge-is-a-group-with-one-shape-and-one-text.md) |
| 2118 | [Draft ADR: the Mac app opens recent files by name, reads the clipboard on request and shares](2118-draft-adr-the-mac-app-opens-recent-files-by-name-reads-the.md) |
| 2119 | [A person arranges the Pro panels, and the column plans their heights](2119-a-person-arranges-the-pro-panels-and-the-column-plans-their.md) |
| 2120 | [Draft ADR — A style's pictures are as large as what the style covers](2120-draft-adr-a-style-s-pictures-are-as-large-as-what-the-style.md) |
| 2121 | [Draft ADR: an outline is checked against the photo before it is released](2121-draft-adr-an-outline-is-checked-against-the-photo-before-it.md) |
| 2122 | [Content-Aware Fill keeps enough of the photo to choose from](2122-content-aware-fill-keeps-enough-of-the-photo-to-choose-from.md) |
| 2123 | [The sizes of one picture stay linked, and a change goes over at one press](2123-the-sizes-of-one-picture-stay-linked-and-a-change-goes-over.md) |
| 2124 | [Draft ADR: a Look asks the object model before it holds a plain photo for old background](2124-draft-adr-a-look-asks-the-object-model-before-it-holds-a.md) |
| 2125 | [Shadows-Highlights goes by an area that stops at strong edges](2125-shadows-highlights-goes-by-an-area-that-stops-at-strong.md) |
| 2126 | [A file says when an image model painted a part of the picture](2126-a-file-says-when-an-image-model-painted-a-part-of-the.md) |
| 2127 | [A new file ends in .gates or .gatesproject, and every file keeps the ending it has](2127-a-new-file-ends-in-gates-or-gatesproject-and-every-file.md) |
| 2128 | [Draft ADR: a thing told by its edges is no longer found by contrast alone](2128-draft-adr-a-thing-told-by-its-edges-is-no-longer-found-by.md) |
| 2129 | [With transparent pixels locked, every painting tool changes colors only](2129-with-transparent-pixels-locked-every-painting-tool-changes.md) |
| 2130 | [Draft ADR: Ask works by hand on a photo that the person sends](2130-draft-adr-ask-works-by-hand-on-a-photo-that-the-person-sends.md) |
| 2131 | [Draft ADR: a program works by hand through strokes the app plays](2131-draft-adr-a-program-works-by-hand-through-strokes-the-app.md) |
| 2132 | [Draft ADR: a paid picture that a check doubts is shown, not thrown away](2132-draft-adr-a-paid-picture-that-a-check-doubts-is-shown-not.md) |
| 2133 | [Draft ADR: one sentence in Ask is one picture by Google, made from the whole photo at the press of Send](2133-draft-adr-one-sentence-in-ask-is-one-picture-by-google-made.md) |
| 2134 | [Draft ADR: a stroke may use one of the app's exact tools](2134-draft-adr-a-stroke-may-use-one-of-the-app-s-exact-tools.md) |
| 2135 | [Draft ADR (`neon48`): Natural colorization in Ask's hand (`tint` with `natural`)](2135-draft-adr-neon48-natural-colorization-in-ask-s-hand-tint.md) |
| 2136 | [Ask reads commands with learned weights, on the device](2136-ask-reads-commands-with-learned-weights-on-the-device.md) |
| 2137 | [Draft ADR: a local program may inspect layers and adjustments and choose layers](2137-draft-adr-a-local-program-may-inspect-layers-and-adjustments.md) |
| 2138 | [Draft ADR: layer opacity, blend mode, placement and rotation commands](2138-draft-adr-layer-opacity-blend-mode-placement-and-rotation.md) |
| 2139 | [Draft ADR: a program may change an adjustment or text layer that is already there](2139-draft-adr-a-program-may-change-an-adjustment-or-text-layer.md) |
| 2140 | [Draft ADR: a program may give words to the Layer menu](2140-draft-adr-a-program-may-give-words-to-the-layer-menu.md) |
| 2141 | [Draft ADR: cropping, straightening and selecting rectangles by numbers](2141-draft-adr-cropping-straightening-and-selecting-rectangles-by.md) |
| 2142 | [Draft ADR (neon154) — Ask's cut-out may ask the on-device object model](2142-draft-adr-neon154-ask-s-cut-out-may-ask-the-on-device-object.md) |
| 2143 | [Ask Corrects a Named Color Cast in Full](2143-ask-corrects-a-named-color-cast-in-full.md) |
| 2144 | [Draft ADR: a program may save a file with its own settings, go to another open photo, and select the sky](2144-draft-adr-a-program-may-save-a-file-with-its-own-settings-go.md) |
| 2145 | [Draft: a person shows the product of a held photo](2145-draft-a-person-shows-the-product-of-a-held-photo.md) |
| 2146 | [Ask Mends Haze, Faded Color, Lamp Light, Cut-off Light, and Shade by Measuring Them](2146-ask-mends-haze-faded-color-lamp-light-cut-off-light-and.md) |
| 2147 | [Draft ADR (`brushpick`): The app finds the places, the model picks one by its number](2147-draft-adr-brushpick-the-app-finds-the-places-the-model-picks.md) |
| 2148 | [ADR draft (pw-vaguewords): a vague request never darkens the photo open in Ask](2148-adr-draft-pw-vaguewords-a-vague-request-never-darkens-the.md) |
| 2149 | [Draft ADR (`neon125`): Brush stroke `"level"` for evening out blotches, creases and uneven skin](2149-draft-adr-neon125-brush-stroke-level-for-evening-out.md) |
| 2150 | [Draft ADR (neon161) — Menu cut-outs share Ask's on-device object model choice and cache](2150-draft-adr-neon161-menu-cut-outs-share-ask-s-on-device-object.md) |
| 2151 | [Draft ADR (u5-lamaapp) — A larger fill model runs on the graphics card with shaders of our own](2151-draft-adr-u5-lamaapp-a-larger-fill-model-runs-on-the.md) |
| 2152 | [Draft ADR (`neon175`): De-ghosted linear-radiance Exposure Fusion and 12-shot sharpest-anchor Less Noise](2152-draft-adr-neon175-de-ghosted-linear-radiance-exposure-fusion.md) |
| 2153 | [Draft ADR: a program may read a numbered map of the photo, and select by a sum over its numbers](2153-draft-adr-a-program-may-read-a-numbered-map-of-the-photo-and.md) |
| 2154 | [a program may show the product of a held photo](2154-a-program-may-show-the-product-of-a-held-photo.md) |
| 2155 | [Learn From a Pair works out the steps between a photo before and after its edit](2155-learn-from-a-pair-works-out-the-steps-between-a-photo-before.md) |
| 2156 | [Draft ADR (u5-headstart) — A photo is looked at while the person is still thinking](2156-draft-adr-u5-headstart-a-photo-is-looked-at-while-the-person.md) |
| 2157 | [ADR draft (u5-lightcolor3): "Fix this photo" looks for the fault itself, and leaves a good photo alone](2157-adr-draft-u5-lightcolor3-fix-this-photo-looks-for-the-fault.md) |
| 2158 | [ADR — A fill hides, and names, what a careless mark left out of the thing](2158-adr-a-fill-hides-and-names-what-a-careless-mark-left-out-of.md) |
| 2159 | [Draft ADR (neon193): Chained NGF Focus-Stack Alignment and Physics Bokeh Un-Compositing](2159-draft-adr-neon193-chained-ngf-focus-stack-alignment-and.md) |
| 2160 | [The install JavaScript ceiling is 2,680 kB](2160-the-install-javascript-ceiling-is-2-680-kb.md) |
| 2161 | [Ask shows a free tool before the paid way, and the windows only a person opens](2161-ask-shows-a-free-tool-before-the-paid-way-and-the-windows.md) |
| 2162 | [A photo is asked for a logo when its folder shares none](2162-a-photo-is-asked-for-a-logo-when-its-folder-shares-none.md) |
| 2163 | [Sky opens on Clear](2163-sky-opens-on-clear.md) |
| 2164 | [A cutout with a ragged or torn edge is held](2164-a-cutout-with-a-ragged-or-torn-edge-is-held.md) |
| 2165 | [A held photo comes with a first cut-out](2165-a-held-photo-comes-with-a-first-cut-out.md) |
| 2166 | [A Keep, a look's or Ask's, is one step of the project's Undo](2166-a-keep-is-one-step-of-the-projects-undo.md) |
| 2167 | [A cut-out is drawn on the photo's own edge at full size](2167-a-cut-out-is-drawn-on-the-photos-own-edge-at-full-size.md) |
| 2168 | ["Replace it" replaces only what the app wrote there itself](2168-replace-it-replaces-only-what-the-app-wrote-there.md) |
| 2169 | [Draft ADR: A Photoshop file opens as Photoshop shows it, one layer in memory at a time](2169-draft-adr-a-photoshop-file-opens-as-photoshop-shows-it-one.md) |
| 2173 | [The start may take 960 kB and the install 2,720 kB](2173-the-start-may-take-960-kb-and-the-install-2-720-kb.md) |
| 2175 | [What is open or running takes Undo, before any older step](2175-what-is-open-or-running-takes-undo-first.md) |
| 2176 | [CMYK TIFFs through their profile, and WebP by its Exif orientation](2176-cmyk-tiffs-through-their-profile-and-webp-by-its-exif.md) |
| 2177 | [A see-through photo opens the Export window on PNG](2177-a-see-through-photo-opens-the-export-window-on-png.md) |
| 2178 | [Command-Z in a project and on the Projects screen takes back the last thing done, or says why not](2178-command-z-in-a-project-and-on-the-projects-screen-takes-back.md) |
| 2179 | [Draft ADR: A Photoshop file never opens with other colors than its own finished picture](2179-draft-adr-a-photoshop-file-never-opens-with-other-colors.md) |
| 2180 | [A linked file must be the one its photo was added from](2180-a-linked-file-must-be-the-one-its-photo-was-added-from.md) |
| 2181 | [A project photo's picture is what its stored layers show, and Keep checks against that](2181-a-project-photo-s-picture-is-what-its-stored-layers-show-and.md) |
| 2182 | [One Watch Folder record per project](2182-one-watch-folder-record-per-project.md) |
| 2183 | [What a crash takes back from localStorage is made again from a diary](2183-what-a-crash-takes-back-from-localstorage-is-made-again-from.md) |
| 2184 | [One place writes localStorage](2184-one-place-writes-localstorage.md) |
| 2185 | ["Changed" is counted against the folder that was picked](2185-changed-is-counted-against-the-folder-that-was-picked.md) |
| 2186 | [A wish over ten photos is tried on three first, and a name that fits two things is asked about](2186-a-wish-over-ten-photos-is-tried-on-three-first-and-a-name.md) |
| 2187 | [Draft ADR: The start page stands beside the canvas, and the canvas loads after the first picture](2187-draft-adr-the-start-page-stands-beside-the-canvas-and-the.md) |
| 2188 | [Draft ADR (undonekeep): Undo of a Keep brings the ready result back](2188-draft-adr-undonekeep-undo-of-a-keep-brings-the-ready-result.md) |
| 2189 | [The safety copies folder carries everything of a person's work, and unsaved edits too](2189-the-safety-copies-folder-carries-everything-of-a-person-s.md) |
| 2190 | [Draft ADR — Destinations width sizing and persisted over-cap status](2190-draft-adr-destinations-width-sizing-and-persisted-over-cap.md) |
| 2191 | [Draft ADR (xnsets) — Finished photo sets give back journal room, full journals roll over, and damaged files stay untouched until the person sets them aside](2191-draft-adr-xnsets-finished-photo-sets-give-back-journal-room.md) |
| 2192 | [Draft ADR: Restoring a version keeps the photo's current name and Keep-forever pin](2192-draft-adr-restoring-a-version-keeps-the-photo-s-current-name.md) |
| 2193 | [Draft ADR: on macOS every Claude that Anthropic signed is approved](2193-draft-adr-on-macos-every-claude-that-anthropic-signed-is.md) |
| 2194 | [Fast exposure-bracket alignment, named stray-shot exclusion, and a Natural-to-Strong Exposure Fusion preview](2194-fast-exposure-bracket-alignment-and-a-live-hdr-preview.md) |
| 2195 | [Exposure Fusion lines up shots of a turning camera and carries highlights past a shot's border](2195-exposure-fusion-follows-a-turning-camera.md) |
| 2196 | [Ask: a new ground is no dark picture, a thing as large as it stays sharp, and one paid outline for one thing](2196-ask-a-new-ground-is-no-dark-picture-a-thing-as-large-as-it.md) |
| 2197 | [A thing is cut out by three looks, and the cut says itself whether it can be used](2197-a-thing-is-cut-out-by-three-looks-and-the-cut-says-itself.md) |
| 2198 | [A model the person has connected may write a program for a wish](2198-a-model-the-person-has-connected-may-write-a-program-for-a.md) |
| 2199 | [Ask is one bar under the photo](2199-ask-is-one-bar-under-the-photo.md) |
| 2200 | [Ask looks for a named thing itself before it asks for a tap](2200-ask-looks-for-a-named-thing-itself-before-it-asks-for-a-tap.md) |
| 2201 | [One wish over a folder of hundreds](2201-one-wish-over-a-folder-of-hundreds.md) |
| 2202 | [What a model may read when it writes a program for the program box](2202-what-a-model-may-read-when-it-writes-a-program-for-the.md) |
| 2203 | [What is taken over from a picture an image model drew](2203-what-is-taken-over-from-a-picture-an-image-model-drew.md) |
| 2204 | [Draft: a finished picture is looked at close before "Done"](2204-draft-a-finished-picture-is-looked-at-close-before-done.md) |
| 2205 | [What Ask may send is fixed in the press, and what a program finished is never lost](2205-what-ask-may-send-is-fixed-in-the-press-and-what-a-program.md) |
| 2206 | [A wish is told only what it needs](2206-a-wish-is-told-only-what-it-needs.md) |
| 2207 | [Draft: a mend starts from the best result, and a plain picture with a sign is looked at, too](2207-draft-a-mend-starts-from-the-best-result-and-a-plain-picture.md) |
| 2208 | [One wish, one program, and the program calls the photo tools](2208-one-wish-one-program-and-the-program-calls-the-photo-tools.md) |
| 2209 | [SAM says which thing is cut out, the free finder says where its rim is](2209-sam-says-which-thing-is-cut-out-the-free-finder-says-where.md) |
| 2210 | [One sentence for a whole set of photos](2210-one-sentence-for-a-whole-set-of-photos.md) |
| 2211 | [A person sees Ask work while it works](2211-a-person-sees-ask-work-while-it-works.md) |
| 2212 | [What a writer of programs is told without being asked, and what was tried and left out](2212-what-a-writer-of-programs-is-told-without-being-asked-and.md) |
| 2213 | [The new Ask has a setting in the Mac app](2213-the-new-ask-has-a-setting-in-the-mac-app.md) |
| 2214 | [A set works side by side, as far as the Mac allows](2214-a-set-works-side-by-side-as-far-as-the-mac-allows.md) |
| 2215 | [A program that Ask wrote may run in a closed box in the Mac app](2215-a-program-that-ask-wrote-may-run-in-a-closed-box-in-the-mac.md) |
| 2216 | [A cut is held against the colors of its ground before it calls itself good](2216-a-cut-is-held-against-the-colors-of-its-ground-before-it.md) |
| 2217 | [A cut leaves the old ground behind](2217-a-cut-leaves-the-old-ground-behind.md) |
| 2218 | [One shared place for the program box](2218-one-shared-place-for-the-program-box.md) |
| 2219 | [One look for a whole project, made with the person's own Claude](2219-one-look-for-a-whole-project-made-with-the-person-s-own.md) |
| 2220 | [A thing goes from an even ground without a model, and a thing that does not stand is named](2220-a-thing-goes-from-an-even-ground-without-a-model-and-a-thing.md) |
| 2221 | [One Ask: a photo, a set and a project take the same road](2221-one-ask-a-photo-a-set-and-a-project-take-the-same-road.md) |
| 2222 | [What fifteen jobs that Ask had never seen changed in it](2222-what-fifteen-jobs-that-ask-had-never-seen-changed-in-it.md) |
| 2223 | [One sentence for a whole project: the doubtful photos stand first on the grid](2223-one-sentence-for-a-whole-project-the-doubtful-photos-stand.md) |
| 2224 | [Ask keeps its word: one yes for what the card names, and nothing made is lost](2224-ask-keeps-its-word-one-yes-for-what-the-card-names-and.md) |
| 2225 | [Draft: a finished job that went wrong says so](2225-draft-a-finished-job-that-went-wrong-says-so.md) |
| 2226 | [No photo of a set is called good while something in it is plainly wrong](2226-no-photo-of-a-set-is-called-good-while-something-in-it-is.md) |
| 2227 | [What New Ask counts as paid, goes on with, and sends along after a Keep](2227-what-new-ask-counts-as-paid-goes-on-with-and-sends-along.md) |
| 2228 | [Ask cuts out in every Mac app, with the app's own model and engine, offered once a wish needs them](2228-ask-cuts-out-in-every-mac-app-with-the-app-s-own-model-and.md) |
| 2229 | [Draft: Ask follows every edge before it says done](2229-draft-ask-follows-every-edge-before-it-says-done.md) |
| 2230 | [Ask: a wish of one step comes out right more often, by better tools](2230-ask-a-wish-of-one-step-comes-out-right-more-often-by-better.md) |
| 2231 | [SAM goes first and gives way where it doubts itself most, and the measuring runners have it too](2231-sam-goes-first-and-gives-way-where-it-doubts-itself-most-and.md) |
| 2232 | [Ask's pictures may go through the person's own Antigravity](2232-ask-s-pictures-may-go-through-the-person-s-own-antigravity.md) |
| 2233 | [A chewed edge that every look passed is named by a measure](2233-a-chewed-edge-that-every-look-passed-is-named-by-a-measure.md) |
| 2234 | [Ask takes a thing off its ground with the app's own fill, protects what stands beside it, and gives out no filling that shows](2234-ask-takes-a-thing-off-its-ground-with-the-app-s-own-fill.md) |
| 2235 | [An outline that had to be drawn by hand is always named; the object finder behind Point is no second cutter](2235-an-outline-that-had-to-be-drawn-by-hand-is-always-named-the.md) |
| 2236 | [Draft: A set finishes more photos by itself, in less memory](2236-draft-a-set-finishes-more-photos-by-itself-in-less-memory.md) |
| 2237 | [The new Ask cuts out with BiRefNet V2 lite where the graphics card runs it; the finder of before stays the fallback](2237-the-new-ask-cuts-out-with-birefnet-v2-lite-where-the.md) |
| 2238 | [The photo tools take back what they give out, and a refusal of our own never costs a good result](2238-the-photo-tools-take-back-what-they-give-out-and-a-refusal.md) |
| 2239 | [Draft: What code made is checked a second way before "Done"](2239-draft-what-code-made-is-checked-a-second-way-before-done.md) |
| 2240 | [Draft: the conversation at the desk is read again, not anew](2240-draft-the-conversation-at-the-desk-is-read-again-not-anew.md) |
| 2241 | [The cut-out model of Ask starts with the wish, and the photo is made small where it lies](2241-the-cut-out-model-of-ask-starts-with-the-wish-and-the-photo.md) |
| 2242 | [A new color takes the light from around a pixel, and carries the stuff of the thing along](2242-a-new-color-takes-the-light-from-around-a-pixel-and-carries.md) |
| 2243 | [What the free runs did by hand over and over is one line in the kit](2243-what-the-free-runs-did-by-hand-over-and-over-is-one-line-in.md) |
| 2244 | [Draft: hard requests are worked on at a desk that the model leads](2244-draft-hard-requests-are-worked-on-at-a-desk-that-the-model.md) |
| 2245 | [The fourth round of the new Ask in one version](2245-the-fourth-round-of-the-new-ask-in-one-version.md) |
| 2246 | [Version C of the new Ask: what is joined, what is gone, and who may hand over many files](2246-version-c-of-the-new-ask-what-is-joined-what-is-gone-and-who.md) |
| 2247 | [One layered file is changed in one line, and nothing nobody named may differ](2247-one-layered-file-is-changed-in-one-line-and-nothing-nobody.md) |
| 2248 | [A logo is laid on a thing in the photo by the kit, free and on the device](2248-a-logo-is-laid-on-a-thing-in-the-photo-by-the-kit-free-and.md) |
| 2249 | [A wish is made in one first; when nothing came of it, step by step on one record, each step from a saved state](2249-a-wish-is-made-in-one-first-when-nothing-came-of-it-step-by.md) |
| 2250 | [A refused cut-out is handed over as a mask, and masks have tools of their own](2250-a-refused-cut-out-is-handed-over-as-a-mask-and-masks-have.md) |
| 2251 | [Draft: over many photos, a result belongs to the photo the app saw being read, and one photo or question costs itself alone](2251-draft-over-many-photos-a-result-belongs-to-the-photo-the-app.md) |
| 2252 | [Draft — Ask goes by the person's Claude plan or by their own API key](2252-draft-ask-goes-by-the-person-s-claude-plan-or-by-their-own.md) |
| 2253 | [Draft: Ask pays for its page once, and for no question whose answer is known](2253-draft-ask-pays-for-its-page-once-and-for-no-question-whose.md) |
| 2254 | [Draft: easy requests are shown as soon as they stand](2254-draft-easy-requests-are-shown-as-soon-as-they-stand.md) |
| 2255 | [What the shop owner says of their own goods is done without a question, and what broke off is not handed out as done](2255-what-the-shop-owner-says-of-their-own-goods-is-done-without.md) |
| 2256 | [An outline that had to be drawn by hand is always named; the object finder behind Point is no second cutter](2256-an-outline-that-had-to-be-drawn-by-hand-is-always-named-the.md) |
| 2257 | [Hard work on many photos is worked out once, on two of them](2257-hard-work-on-many-photos-is-worked-out-once-on-two-of-them.md) |
| 2258 | [A cut that is wrong in one place is mended there, and its writer hears of all faults at once](2258-a-cut-that-is-wrong-in-one-place-is-mended-there-and-its.md) |
| 2259 | [Hard work is done in an easier form of the photo, and only the edit comes back](2259-hard-work-is-done-in-an-easier-form-of-the-photo-and-only.md) |
| 2260 | [Ask's guide is sorted into groups, and a wish is told only of those it calls for](2260-ask-s-guide-is-sorted-into-groups-and-a-wish-is-told-only-of.md) |
| 2261 | [The closed box has the page for the next program ready](2261-the-closed-box-has-the-page-for-the-next-program-ready.md) |
| 2262 | [Many finished files come from one layered file by code, and each one is checked](2262-many-finished-files-come-from-one-layered-file-by-code-and.md) |
| 2263 | [The new Ask gives what is good, names what is not, and hands out no empty picture, no torn outline and no silent end](2263-the-new-ask-gives-what-is-good-names-what-is-not-and-hands.md) |
| 2264 | [Draft: a larger model takes over at the desk; it does not only advise](2264-draft-a-larger-model-takes-over-at-the-desk-it-does-not-only.md) |
| 2265 | [Taking a thing away gives the ground its own light back, and says what still shows](2265-taking-a-thing-away-gives-the-ground-its-own-light-back-and.md) |
| 2266 | [Draft: every picture and every place goes in at every door, and the guide teaches how to build](2266-draft-every-picture-and-every-place-goes-in-at-every-door.md) |
| 2267 | [ADR — Draft: fifteen runs in the app, and what came twice in them](2267-adr-draft-fifteen-runs-in-the-app-and-what-came-twice-in.md) |
| 2268 | [A finished picture is measured at full size before it may be saved by itself](2268-a-finished-picture-is-measured-at-full-size-before-it-may-be.md) |
| 2269 | [Draft: version C5 of the new Ask: what is decided anew](2269-draft-version-c5-of-the-new-ask-what-is-decided-anew.md) |
| 2270 | [ADR — Draft: One photo like another, hard places laid flat, and a color with its surface](2270-adr-draft-one-photo-like-another-hard-places-laid-flat-and-a.md) |
| 2271 | [A set is worked out group by group, each group with one line](2271-a-set-is-worked-out-group-by-group-each-group-with-one-line.md) |
| 2272 | [ADR — Draft: A wish in one line, with a guide that is the same for every wish](2272-adr-draft-a-wish-in-one-line-with-a-guide-that-is-the-same.md) |
| 2273 | [ADR — Draft: A second wish goes on where the first one ended](2273-adr-draft-a-second-wish-goes-on-where-the-first-one-ended.md) |
| 2274 | [A program says which front it was written for, and the app says front 3](2274-a-program-says-which-front-it-was-written-for-and-the-app.md) |
| 2275 | [The deep pixel library is handed into the box and never bundled into the app](2275-the-deep-pixel-library-is-handed-into-the-box-and-never.md) |
| 2276 | [What programs keep for each other lies on one shelf, with a limit](2276-what-programs-keep-for-each-other-lies-on-one-shelf-with-a.md) |
| 2277 | [A kept line runs again as a recipe with no model, and only a person keeps one](2277-a-kept-line-runs-again-as-a-recipe-with-no-model-and-only-a.md) |
| 2278 | [Many photos are one value, and above eight the host carries out the plan](2278-many-photos-are-one-value-and-above-eight-the-host-carries.md) |
| 2279 | [What code measured of a photo is kept by the print of its bytes](2279-what-code-measured-of-a-photo-is-kept-by-the-print-of-its.md) |
| 2280 | [Variants give a picture for each row, and a layered file only when asked](2280-variants-give-a-picture-for-each-row-and-a-layered-file-only.md) |
| 2281 | [A layered file can be made from nothing, and its words stay words](2281-a-layered-file-can-be-made-from-nothing-and-its-words-stay.md) |
| 2282 | [Ask on the command line has one first word for each thing a person does](2282-ask-on-the-command-line-has-one-first-word-for-each-thing-a.md) |
| 2283 | [The command line makes cards from a list and serves a page for review to this Mac alone](2283-the-command-line-makes-cards-from-a-list-and-serves-a-page.md) |
| 2284 | [Code holds a result against the wish before it goes out](2284-code-holds-a-result-against-the-wish-before-it-goes-out.md) |
| 2285 | [The large model looks over the whole of a finished picture](2285-the-large-model-looks-over-the-whole-of-a-finished-picture.md) |
| 2286 | [No remark about a result is dropped without a word](2286-no-remark-about-a-result-is-dropped-without-a-word.md) |
| 2287 | [A new ground keeps the shadow the thing has in the photo](2287-a-new-ground-keeps-the-shadow-the-thing-has-in-the-photo.md) |
| 2288 | [A cut-out knows hair, closed gaps and clear parts, and code calls it good only when they are clean](2288-a-cut-out-knows-hair-closed-gaps-and-clear-parts-and-code.md) |
| 2289 | [Clearing a thing away tells whose shadow is whose, and says when it only guessed](2289-clearing-a-thing-away-tells-whose-shadow-is-whose-and-says.md) |
| 2290 | [A thing cleared by its number goes with its handle, and a smear is never called good](2290-a-thing-cleared-by-its-number-goes-with-its-handle-and-a.md) |
| 2291 | [The desk hands over what was saved when its time ends, and says it is not finished](2291-the-desk-hands-over-what-was-saved-when-its-time-ends-and.md) |
| 2292 | [What the box refuses to save, and what the host refuses to believe](2292-what-the-box-refuses-to-save-and-what-the-host-refuses-to.md) |
| 2293 | [Three of Ask’s workers may be larger, and one new worker has a limit of its own](2293-three-of-ask-s-workers-may-be-larger-and-one-new-worker-has.md) |
| 2294 | [Front 4 is attacked in the real box, and each attack must be refused for its own reason](2294-front-4-is-attacked-in-the-real-box-and-each-attack-must-be.md) |
| 2295 | [A press costs what the thing pressed costs, and no limit drops a person’s work](2295-a-press-costs-what-the-thing-pressed-costs-and-no-limit-drops.md) |
| 2296 | [On the command line a model mends one photo at a time, and what a wish worked out is proposed as a recipe](2296-on-the-command-line-a-model-mends-one-photo-at-a-time-and.md) |
| 2297 | [Large reads from the graphics card go through a buffer, so the window goes on](2297-draft-adr-large-reads-go-through-a-buffer-so-the-window-goes.md) |
| 2298 | [On a Claude plan the strongest model leads a hard wish from its first program on](2298-on-a-claude-plan-the-strongest-model-leads-a-hard-wish-from.md) |
| 2299 | [Merge says what it cuts off, and a group takes the clip of its layers](2299-merge-says-what-it-cuts-off-and-a-group-takes-the-clip-of.md) |
| 2300 | [A limit or a doubt in Ask ends no wish, and fourteen rules that stopped good work are mended by that](2300-a-limit-or-a-doubt-in-ask-ends-no-wish-and-fourteen-rules.md) |
| 2301 | [What lies in a file beside its picture stays on the Mac when Ask works on it, and so do the person's own notes for Claude](2301-what-lies-in-a-file-beside-its-picture-stays-on-the-mac-when.md) |
| 2302 | [The checks by code have a Python twin, held to the app's own answers](2302-the-checks-by-code-have-a-python-twin-held-to-the-app-s-own.md) |
| 2303 | [On the Mac, Ask's hard work may run as Python in a locked process](2303-on-the-mac-ask-s-hard-work-may-run-as-python-in-a-locked.md) |
| 2304 | [A person's own coding agent may run its Python program at the desk, and nobody is asked for it](2304-a-person-s-own-coding-agent-may-run-its-python-program-at.md) |
| 2305 | [What a wish by a Python program sends is said whole, and its results never take a person's place](2305-what-a-wish-by-a-python-program-sends-is-said-whole-and-its.md) |
| 2306 | [iPhone photos, Excel lists and SVG drawings go into the Python desk](2306-iphone-photos-excel-lists-and-svg-drawings-go-into-the.md) |
| 2307 | [A thing that a program names at the Python desk is that thing, or nothing](2307-a-thing-that-a-program-names-at-the-python-desk-is-that.md) |
| 2308 | [A wish by a Python program may climb a ladder of models: the small one begins, and a larger one goes on where that is not enough](2308-a-wish-by-a-python-program-may-climb-a-ladder-of-models-the.md) |
| 2309 | [A program at the Python desk may print on things, find free room, set paragraphs and ready-made lettering, and give a new surface the old light](2309-a-program-at-the-python-desk-may-print-on-things-find-free.md) |
| 2310 | [From the command line, a model may do a wish by one Python program, stops to look only where it wants to, and writes again only what is certainly wrong](2310-from-the-command-line-a-model-may-do-a-wish-by-one-python.md) |
| 2311 | [A check at the Python desk speaks up when a part of a thing was left out of its cut-out](2311-a-check-at-the-python-desk-speaks-up-when-a-part-of-a-thing.md) |
| 2312 | [A cut-out in the Python desk brings its own colors at the rim, and one call lays it on a new ground](2312-a-cut-out-in-the-python-desk-brings-its-own-colors-at-the.md) |
| 2313 | [The Mac app carries the Python of the desk](2313-the-mac-app-carries-the-python-of-the-desk.md) |
| 2314 | [A program that is mended is not written whole again, and two results are compared while the new one is looked at](2314-a-program-that-is-mended-is-not-written-whole-again-and-two.md) |
| 2315 | [A program at the Python desk may call the app's tools for color, shadow, clearing, words and layered files](2315-a-program-at-the-python-desk-may-call-the-app-s-tools-for.md) |
| 2316 | [Ask may do one wish twice and keep the better result](2316-ask-may-do-one-wish-twice-and-keep-the-better-result.md) |
| 2317 | [Draft ADR smallfinish: a run that nobody answers finishes its small photos, and lists them apart](2317-draft-adr-smallfinish-a-run-that-nobody-answers-finishes-its.md) |
| 2318 | [Draft ADR: a click with Quick Selection looks a second time](2318-draft-adr-a-click-with-quick-selection-looks-a-second-time.md) |
| 2319 | [A thing on a plain new ground is set large and in the middle](2319-a-thing-on-a-plain-new-ground-is-set-large-and-in-the-middle.md) |
| 2320 | [The full check packs its test files by measured time, also in a fresh checkout](2320-the-full-check-packs-its-test-files-by-measured-time-also-in.md) |
| 2321 | [A new shadow is thrown by the light of its photo, and a light that cannot be mended ends no program](2321-a-new-shadow-is-thrown-by-the-light-of-its-photo-and-a-light.md) |
| 2322 | [The desk's guide says what decides a right result, and the look at the end is shown places and asked for places](2322-the-desk-s-guide-says-what-decides-a-right-result-and-the.md) |
| 2323 | [The Python desk clears a thing off uneven ground as the app does, and calls a place fine only where nothing of it shows](2323-the-python-desk-clears-a-thing-off-uneven-ground-as-the-app.md) |
| 2324 | [A program at the Python desk works on whole sets of photos, on layered files that are there, and makes a result for each row of a list](2324-a-program-at-the-python-desk-works-on-whole-sets-of-photos.md) |
| 2325 | [The cut-out model takes up to eight threads in a command, at most half the cores](2325-the-cut-out-model-takes-up-to-eight-threads-in-a-command-at.md) |
| 2326 | [ADR draft (logohold) — The finder also sees labels and names that the outline took in](2326-adr-draft-logohold-the-finder-also-sees-labels-and-names.md) |
| 2327 | [A place on any ground is filled at the Python desk by the app's large fill model, with the photo's own grain](2327-a-place-on-any-ground-is-filled-at-the-python-desk-by-the.md) |
| 2328 | [Draft ADR: large photos and layered files cost less time, with the same pixels](2328-draft-adr-large-photos-and-layered-files-cost-less-time-with.md) |
| 2329 | [A photo that lacks light is told by its brightest part, and one that is dark on purpose stays](2329-a-photo-that-lacks-light-is-told-by-its-brightest-part-and.md) |
| 2330 | [The window and the Python desk speak about a job in rows](2330-the-window-and-the-python-desk-speak-about-a-job-in-rows.md) |
| 2331 | [Ask's card can run a wish at the Python desk, behind a setting that is off](2331-ask-s-card-can-run-a-wish-at-the-python-desk-behind-a.md) |
| 2332 | [Python jobs of the Mac app run in a process of their own](2332-python-jobs-of-the-mac-app-run-in-a-process-of-their-own.md) |
| 2333 | [The Mac app's window reaches the Python desk, and the app asks Claude for it](2333-the-mac-app-s-window-reaches-the-python-desk-and-the-app.md) |
| 2334 | [The Python desk's store has a size, and lets the oldest answers go](2334-the-python-desk-s-store-has-a-size-and-lets-the-oldest.md) |
| 2335 | [The Python desk of the Mac app does a wish, by the ladder of the command line](2335-the-python-desk-of-the-mac-app-does-a-wish-by-the-ladder-of.md) |
| 2336 | [The result of the Python desk lies on the photo as a draft](2336-the-result-of-the-python-desk-lies-on-the-photo-as-a-draft.md) |
| 2337 | [ADR draft (logotaken) — A held photo says where the doubt lies, and a flat shape over the edge holds it](2337-adr-draft-logotaken-a-held-photo-says-where-the-doubt-lies.md) |
| 2338 | [Two networks on the Mac draw the edge of a cut-out hair by hair, and it is taken only where the photo speaks for it](2338-two-networks-on-the-mac-draw-the-edge-of-a-cut-out-hair-by.md) |
| 2339 | [Draft ADR: Ask from the command line gives freed memory back to the Mac](2339-draft-adr-ask-from-the-command-line-gives-freed-memory-back.md) |
| 2340 | [Draft ADR: large photos and layered files cost less time, with the same pixels](2340-draft-adr-large-photos-and-layered-files-cost-less-time-with.md) |
| 2341 | [Draft ADR: Vibrance guards skin from light to very dark alike](2341-draft-adr-vibrance-guards-skin-from-light-to-very-dark-alike.md) |
| 2342 | [with an API key, a wish is held to its amount whatever its words are](2342-with-an-api-key-a-wish-is-held-to-its-amount-whatever-its.md) |
| 2343 | [what the desk's card shows while it works and at its end](2343-what-the-desk-s-card-shows-while-it-works-and-at-its-end.md) |
| 2344 | [Draft ADR: A new shadow ends inside its picture, and a font keeps the baseline](2344-draft-adr-a-new-shadow-ends-inside-its-picture-and-a-font.md) |
| 2345 | [Draft ADR: A wide card made here puts its product beside its words](2345-draft-adr-a-wide-card-made-here-puts-its-product-beside-its.md) |
| 2346 | [The print of a thing outlives its new color, or is told as lost](2346-the-print-of-a-thing-outlives-its-new-color-or-is-told-as.md) |
| 2347 | [A new color adds a gleam as light, and the photo settles the edge](2347-a-new-color-adds-a-gleam-as-light-and-the-photo-settles-the.md) |
| 2348 | [A Gleam Is No Thing, and a Search That Broke Off Says So](2348-a-gleam-is-no-thing-and-a-search-that-broke-off-says-so.md) |
| 2349 | [The Python desk cuts out with the app's stronger model, settles by code what only one of two models saw, and says what it was made without](2349-the-python-desk-cuts-out-with-the-app-s-stronger-model.md) |
| 2350 | [Draft: Ask for many photos is one sheet](2350-draft-ask-for-many-photos-is-one-sheet.md) |
| 2351 | [Draft: Ask for one photo is a stage](2351-draft-ask-for-one-photo-is-a-stage.md) |
| 2352 | [Draft ADR — Layered files that a person gives go into the Python desk](2352-draft-adr-layered-files-that-a-person-gives-go-into-the.md) |
| 2353 | [Draft ADR — Gemini Helium (low) takes Sonnet’s place on Ask’s ladder](2353-draft-adr-gemini-helium-low-takes-sonnet-s-place-on-ask-s.md) |
