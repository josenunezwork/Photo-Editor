BLOCKED unchanged exclusion guard refuses all six mandatory locker removals

# Pre-mortem

Written before implementation or test/replay execution. Base: `42f9405572bd771d34216c3dd0891bc8eb66cb82` (the exact machine receipt below supersedes transcription). Clean branch `cx/methodlogo`; initial free space 25,461,040 KiB, above 4 GiB.

1. Existing successful photos change: caught by explicit-keep raster/hash controls and excluding Prepare-approved originals from the handoff. New behavior is scoped to catalogue release plus remove policy.
2. Offline proof misses the actual route: caught by ordinary Method worker/CLI tests and replaying the exact 142 census source bindings; layer-program is not the release route. No saved live planner fixture has yet been identified; any live claim requires the changed step to execute.
3. Guards disable ordinary removal: caught by counting helper entry, safe removal and each refusal in tests and replay. The brief's generic 52 cases are not a replacement for this card's 142 named photos.
4. Removal damages neighboring product: caught by original-bound support/product comparisons, thin/soft/detached neighbor fixtures, and native-render checks. Guard thresholds remain unchanged.
5. Bundled ideas hide the result: cannot happen because this card changes only guarded corner-logo removal and its necessary unsafe fallback/reporting; framing and caption algorithms stay fixed.
6. Predictions become pass bars: caught by paired same-input keep controls; historical 65 Prepare and 14 Method releases are comparison evidence, not promised candidate counts.
7. Model judgments fail for unrelated reasons: deterministic pixel/support checks decide this local operation; no model rubric supplies the safety verdict. Any required live check is routing evidence, not a statistically established gain.
8. Noise is called improvement: cannot happen because no noisy score difference is used as an acceptance claim. Changed outputs need native review and exact cleanup invariants.
9. Latency, packing or disk limits intervene: caught by reporting measured local runtime, checking disk before each brand, and inspecting whether any packed worker code changes. No new model call is planned.
10. Verdict/evidence is lost: caught by committing a verdict-first numeric handoff and explicit-path commits; no photo-derived image enters Git.
11. Held-out names/data leak: cannot happen in the planned harness because only exact census filenames are opened, prohibited path components are rejected before and after realpath, and no fixture directory is enumerated. Code search uses tracked source paths only.
12. A green guard never reaches the change: caught by explicit invocation counters for the new helper and integration tests that traverse ordinary Method; zero reach is not evidence.
13. The lane is too large: bounded to this one card, with the cheapest fail-first evidence before replay. Missing required evidence remains an unmet gate rather than a partial READY claim.
14. Browser port collides: caught by allocating an ephemeral free port and using strictPort; one final browser inspection only.
15. Private artifacts vanish: caught by archiving exact image/receipt files in the authorised private receipt directory before deleting only owned staging.
16. An opt-in score is presented as default: caught by documenting the release runbook and executing ordinary Method on Prepare holds. No alternate engine route is credited.
17. Script types fail landing: caught by both application and scripts typechecks.
18. Images leak into Git: caught by explicit staging and reviewing the staged name list; only code and numeric/Markdown receipts are committed.
19. Saved Look proofs silently change: caught by methodLocalCatalog.test.ts; behavior changes require a new digest and fresh qualification of the previous digest.
20. Tests discover fixtures: prevented by reading named test loaders and excluding projectMethodShare/methodLocalCapabilityParity and other directory-walking tests.
21. Paid proof exceeds authority: prevented by submitting only after the $0 gate, through bench-submit, with a $1 ledger cap and unchanged product hold. No direct paid execution.
22. Broad checks enumerate fixtures: prevented by avoiding gate, lint:imports, pins and full suites; the integrator owns those checks.

# Authority and decisions

The corrected card and current brief override the plan's older $0-only/no-external-archive restrictions. The current brief permits up to $1 for a qualifying live check after the $0 gate and authorises the private paid-receipts archive. ADR, CHANGELOG, PLAN and documentation-index edits remain integrator-owned.

# Execution

At pre-mortem creation: no product change, test, replay, provider request or background process.

Failing-first: `slot run --class test -- npx vitest run scripts/catalogue/methodLogoRelease.test.ts`, base above: 1 failed, 1 passed (2), 2.40 s. The remove test reached a checks-passed raster but observed zero calls to `applyCapabilityExclusionMask` (expected one). The explicit-keep regression control passed.

Exact census input validation: 142/142 originals present and SHA-256 matched; 0 missing/mismatched. No fixture directory enumeration. Named copies staged under `.tmp/methodlogo-replay/inputs`.


## Outcome and evidence

No product implementation was made. The unchanged original-pixel exclusion guard refuses all six named mandatory cases, so the plan's six-locker removal/framing gate cannot be claimed. This is a pre-implementation applicability probe, **not** the complete $0 release-route replay, a rendered quality comparison, or proof that removal is intrinsically unsafe.

The source bank binds 142 exact names and SHA-256s (43 mailboxes, 99 lockers) in `methodlogo-inputs.json`. All 142 original hashes matched before staging and again at closeout; all 142 staged copies also matched. No fixture directory was enumerated. The probe selects only the historical census's 77 Prepare-held rows; it does not treat those historical decisions as current-base Prepare execution.

| Historical held originals | Rows | Validated marks / guard calls | Applied | Guard refused | No validated mark |
| --- | ---: | ---: | ---: | ---: | ---: |
| Mailboxes | 11 | 8 | 4 | 4 | 3 |
| Lockers | 66 | 54 | 14 | 40 | 12 |
| Total | 77 | 62 | 18 | 44 | 15 |

All 44 refusals were `capability-mask-touched-product`. All 62 calls verified unchanged source-raster SHA-256 before/after. The remaining 15 did not reach the guard. The 18 applied returns are **not releases** and have not been visually or independently qualified for product preservation.

Lockers 81, 83, 85, 87, 89 and 91 each returned that refusal for the validated source box `{x:25,y:885,width:247,height:81}` with the required 2-pixel input padding. The guard itself remains responsible for its further growth. Immediate neighboring even-numbered lockers 80/82/84/86/88/90 applied, which demonstrates that this is not a never-entered or always-refusing probe. Numeric per-row evidence: `methodlogo-guard-probe.json`. Exact executed script and stdout: `methodlogo-evidence/guard-probe.ts.txt` and `guard-probe.log`.

The probe uses production `decodeSourceSrgb`, `buildLocalMethodMarkEvidence`, `validateLocalMethodMarkEvidence`, and `applyCapabilityExclusionMask`, on original raster bytes. Per-brand marks are learned from the same historical held cohort. Its learner uses the default maxEdge after `downscaleForBrandMarkLearning`; this second call returns the same already-bounded raster (`brandMarks.ts:526`), equivalent to ordinary Method's `maxEdge:null` on worker-downscaled rasters. No raster was cleaned before the guard.

### What the code contradicted

The planned guard was assumed sufficient for the six framing cases; direct execution shows it refuses them. `methodLocalSubject.ts:1509` protects foreground components, and line 1525 returns the observed refusal; the existing small-corner-component exemption is at line 1368. This report does not establish whether that classification is a true overlap or a false positive, and does not recommend loosening its thresholds without a separate safety proof.

Separately, ordinary Method currently reaches a checks-passed synthetic remove result with **zero** exclusion-guard calls. The failing-first test proves this on the unchanged base, and the isolated rerun reproduces it (1 failed, 1 skipped, 1.88 s). Explicit keep with/without the proposed extra option is identical on that one synthetic control (1 passed in the initial two-test run); it is not 142-photo keep parity.

I viewed the full native 1000 × 1000 source of locker 81. Its logo is visibly detached from the main locker, but that visual observation is insufficient to override the guard. No candidate output or 12 MP appearance qualification was performed.

### Verification and remaining work

- Application typecheck: exit 0.
- Scripts typecheck: exit 0.
- `methodLocalCatalog.test.ts`: 14/14 passed, exit 0. No closure source changed; no digest bump or repin is appropriate.
- New failing-first specification remains intentionally red: `scripts/catalogue/methodLogoRelease.test.ts:35` needs the original-pixel guarded catalogue route plus its structured receipt, not a weakened assertion. Commit `49435fb43` preserves that initial test and the pre-mortem.
- No `verify:quick`, full suites, lint, pins, build, gate, browser server, paid request, or benchmark job. `projectMethodShare.test.ts` and `methodLocalCapabilityParity.test.ts` remain integrator-only because they enumerate fixtures.
- No production worker or packed program changed: added production latency and packed bytes are zero. No Docker rehearsal was needed for this in-process local guard probe.
- Full current-base Prepare replay, baseline/candidate Method runs, native fallback qualification, report/resume changes, CLI/runbook changes, and source/digest migration are undone. Consequently zero accepted-worse, zero outside cleanup writes, zero product-detail damage, Prepare-output parity, and final release/hold/logo-kept counts are **unproven**. Historical census remains 65 Prepare releases, 14 Method releases, 79 total releases and 63 holds; there are no candidate counts.
- Paid live check was not submitted because its prerequisite $0 gate did not pass. Spend and provider requests: zero.

### Decisions for the integrator

No new product decision was taken and no ADR/CHANGELOG/PLAN/index was changed. The owner-approved remove intent is preserved in the brief, but the runbook has not been switched without the required proof.

The unresolved requirement is the combination of the plan's mandatory six removals and the unchanged exclusion guard's refusals. A follow-up must either prove a general safe mechanism that meets the existing guard contract on original pixels, or explicitly revise the acceptance gate to permit these six native-logo exceptions; this lane did neither.

Pre-mortem event actually observed: item 3, ordinary target cases refused by the required guard, caught before implementing the route or spending. Item 12 was addressed by logging all 62 actual guard calls; the failing-first integration test independently exposed the missing production call. No safety threshold was changed to obtain a passing number.

Closeout: private evidence archive verified file-for-file by SHA-256 at `/Users/josenunez/.gimpshop-tools/paid-receipts/methodlogo/preflight-49435fb43/`. All 142 owned staging copies and temporary logs/scripts were deleted after verification; committed non-image evidence remains. Every started command exited; no owned background process or server remains. Nothing was pushed.
