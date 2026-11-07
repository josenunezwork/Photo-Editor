# ISP1 — Local Image Size Pack

Read AGENTS.md, CLAUDE.md, PLAN.md, docs/agents/spec-authoring.md,
docs/agents/e2e-discipline.md and docs/agents/bundle-audit.md first.

## Prospective scope — 2026-11-06

The ordinary graphics pack CLI already provides exact scalar contain rendering;
PLAN's Bulk campaign production record explicitly leaves browser dispatch open.
This lane makes a bounded local workflow reachable through File → Prepare Image
Sizes… and Project Hub with no open document. Worktree `astra-image-size-pack-ui`,
branch `codex/image-size-pack-ui-20261106`, base `a62997a43`.
Astra is the sole product writer. Other worktrees and all existing CLI producers,
fingerprints and evidence remain byte-exact. Root owns integration PLAN/changelog.

Own `src/lib/export/pngSizePack/**`, `src/ui/projects/image-size-pack-lazy/**`,
a small lazy owner, menu/catalog and Hub wiring, necessary residency contracts,
narrow tests, this spec and `docs/IMAGE_SIZE_PACK.md`. No packages, WASM, native
code, provider, upload, agent tools, Library handles or persistent permits.
The new `editor.file.prepare-image-sizes` command is **manual-only**: its file
choice, review and delivery gestures belong to this surface. The parity decision
is data only in `agentCommandParityDecisions.ts`, never execution authority.

## Contracts

1. Keep File references; serially hash/admit/decode one source inside a dedicated
   terminable Worker. Canonical opaque RGBA8 noninterlaced PNG only, strictly
   IHDR/IDAT/IEND, CRC/order/end and complete bounded zlib stream verification.
   A plain user sRGB-intent assertion is required; no inferred profile.
2. Copy the small scalar `scripts/graphicsPack/render.ts:planFit` adapter locally,
   prove direct parity without editing that producer, call existing linear-light
   tent `resampleComposite` and `encodeRgba8Png`. No crop/stretch/upscale/canvas.
3. Maximum 24 sources, 8 distinct targets, 192 outcomes; every source × target
   stays visible, including invalid/unsupported/resource-held pairs. CLI source,
   target/work/weight/scratch caps are upper bounds. Reserve ≤64 MiB for encoded
   results plus one decoded preview conservatively; account worker scratch,
   transfer, preview Blob and ZIP copies separately in the guide and receipt.
4. Generation revocation is synchronous on any input/target/intent change, Stop,
   close or unmount; terminate worker, discard late completion, clear review,
   selections and export authority. Results bind source bytes/hash, target config,
   generation and output hash. Duplicate names/content remain explicit outcomes.
5. Selection starts empty. After current preparation settles, explicit Select All
   Ready binds the exact generation/result set; Clear Selection and individual
   toggles are available. Held, failed, unfinished and stale rows are excluded, and
   later arrivals never acquire selection. Fit/Native inspection is optional and
   independent; only real visits are recorded, with no visual-approval inference.
   Show selected exact filenames/count/bytes and omitted/held counts beside delivery.
   Accessible Radix modal, focus restoration, 390px scrolling and persistent phase
   actions/status remain required, including recoverable cold lazy-load failure.
6. A one-operation delivery snapshot binds generation and selected hashes. The
   destination gesture creates a unique fresh child directory, rejects existing
   entries, writes serially and byte-verifies readback. Failures report saved,
   uncertain and unwritten files; cancellation never promises rollback. Retry
   creates a fresh intent/directory. ZIP fallback means download requested only.

## Qualification and freeze

Use only copies of the frozen three canonical camera photographs. Run ordinary
CLI help and generate 3 × 3 legal targets, compare browser Worker output pixels
and deterministic PNG bytes, independent placement/sample oracle. Retain source
hashes before/after. Cover CRC/trailing stream/chunks/alpha/JPEG/upscale/thin
frame/resource/duplicate cases, late worker, Stop/replacement/unmount, stale
selection/delivery, double-click, permission/write/close/readback failures.
Run narrow Vitest, source lint, app/scripts typecheck and required changed
residency/catalog checks; baseline errors reported separately. Owner instruction
and HANDOFF-2026-11-06 override full-gate repetition with focused checks.
Normal UI proof uses one private Vite port/native Chromium: both entries, file
picker, actual worker, two source reviews, selected delivery, reopened byte
comparison, 1440/390 screenshots and keyboard traversal. Distinguish real FS
capability from mocks and downloads. Preserve failed attempts externally beneath
`Photo Editor Research/image-size-pack-20261106/qualification/implementation`.
Emit early NORMAL-ENTRY.md; commit tested coherent work, freeze clean for Claude
and independent QA. No completion claim if the normal entry fails.

> **DEVIATION (implementation, 2026-11-06):** Chromium caches a failed dynamic
> module import. Re-importing the same optional surface did not recover in the
> normal browser failure test. The failed shell therefore provides an explicit
> Reload App action and tells the user to close and save open work first. It
> never reloads automatically or promises that another identical import retries.

## Prospective bulk-selection amendment — 2026-11-06

Owner authorized before this follow-up is measured or published. The explicit
bulk choice supersedes the original two-visit selection precondition in contract
5; earlier qualification receipts remain historical evidence without alteration.
No authority contract requires two view visits per deterministic resized output.
The ordinary graphicsPack CLI and marketplace delivery already permit bulk output
after complete technical verification. This amendment grants no Ask/provider,
agent, persistent filesystem, upload or other authority.

Frozen base `dd753ec0510e84e8f01577119e66bf3e521408a1`; separate worktree
`sol-image-size-pack-bulk-selection`, branch
`codex/image-size-pack-bulk-selection-20261106`. Standard-tier GPT-6.1 Sol CLI owns
only size-pack UI/model/copy/tests, this amendment and guide. Other writers are
active in separate worktrees. Preserve all earlier raw receipts and producer code.

Source, target and processing changes revoke selection synchronously before
asynchronous work. Preview mode preserves selection. Delivery captures one exact
selected-hash snapshot and destination operation; keep single-flight, Stop,
stale-operation refusal, complete technical checks, readback and truthful partial
writes. Do not change pixels, codecs, input/resource admission, worker cancellation,
source binding, generation checks, caps or registrations. A narrow shared target
validation result with parity tests is allowed if needed for field-level feedback.

Within one dialog, phase action/status stay reachable at 390px: Prepare in setup;
progress and Stop during processing; ready/held/selected counts and delivery after.
Compact source/format detail accessibly. Disable mutating setup during processing
or delivery; keep Stop and race revocation. Preserve invalid typed target values,
show specific name/dimension/duplicate errors and focus the first invalid field on
Prepare. Source/aspect-specific holds remain results. Completion scroll/focus is
allowed only for the current invocation with original focus ownership, never after
dismissal, another action or backgrounding.

Qualification uses one private server and fresh append-only attempts under
`/Users/josenunez/Projects/Photo Editor Research/image-size-pack-20261106/qualification/bulk-selection`.
Normal mixed ready/held UI: select all ready, deselect one, ZIP and supported
directory exact-subset membership/bytes; selection before inspection with truthful
visits; preview preservation, source/size invalidation, Stop and late messages;
1440/390 keyboard/counts and validation correction. Reproduce nine real-photo
outputs through the ordinary worker against the first lane retained CLI hashes.
Measure actual actions only; optional inspection separately from required actions.
Retain before/after screenshots, failed attempts, raw gates and exact source pins.

Final gates use Node 24.20.0 at
`/Users/josenunez/.npm/_npx/387698761821791d/node_modules/node/bin`; record zlib.
Compare frozen-base and final bundles on that same runtime, distinct from the
first lane Node 26 measurements. Existing bundle hold remains root's later decision;
no unrelated reclamation or raised budgets. External user-chosen folder writes
remain unqualified unless actual chosen-folder persistence/readback is completed;
OPFS substituted picker evidence must be labeled accordingly. Root independently
reviews final UX/quality before publication; local freeze is not publication.

## Local qualification receipt — 2026-11-06

External evidence root:
`/Users/josenunez/Projects/Photo Editor Research/image-size-pack-20261106/qualification/implementation/astra-20261106T183529`.
`NORMAL-ENTRY.md` in its parent gives the normal launch and restart instructions.
The final local commit is pinned in the external `freeze.json`; this spec does
not assert integration or independent frozen-commit acceptance.

- Ordinary `npm run graphics:pack -- --help` and manifest production generated
  nine references from copies of angular-architecture, mountain-primary-summit
  and orange-label-pouch. Targets: 600 × 600, 800 × 600 and 600 × 800 px.
- `normal-parity-04.json`: normal Hub/File entry, actual file chooser and worker,
  nine Fit/Native reviews and keyboard selections, real ZIP download/reopen,
  **9/9 encoded PNG byte equality**, 1,748,672 bytes, 55 scripted actions and
  zero human/client approval claims. External directory capability is absent by
  test substitution in this fallback run. File Escape returns focus to File.
- `independent-oracle-final/`: 9/9 full decoded RGBA and dimension equality,
  independent placement/white-padding checks, 81 direct two-dimensional linear
  tent samples with maximum channel error 0. Original and copied hashes match.
- `browser-lifecycle-03.json`: actual worker Stop retains all 24 held outcomes,
  replacement/unmount clears authority, late lazy resolution stays closed, and
  explicit reload recovers an aborted cold module load.
- `directory-opfs-mobile-01.json`: real Chromium origin-private filesystem,
  substituted destination picker, two selected outputs written/read back exactly;
  double-click invokes one operation. 390px native preview scrolls by keyboard,
  no page overflow. `directory-failure-ui-04.json`: injected close rejection after
  real persistence reports uncertain/unwritten files; retry creates a fresh child,
  preserves the first file and verifies both outputs. Target edits revoke delivery.
- Native external destination picker opened, but two native-control attempts
  timed out. **External user-chosen folder persistence is unqualified.** Unit
  contracts separately cover permission/write/close/readback/size/hash failures,
  existing entries, cancellation, stale completion and duplicate delivery.
- 1440px/390px screenshots and read-only UX/source specialist reports accompany
  the receipts. They do not constitute human visual approval. All failed attempts
  remain in the evidence directory.

Focused Vitest: 184 passed, one pre-existing collision-list failure (expected
164, actual 175) independently reproduced on `a62997a43`. Changed-file ESLint,
import guard and agent parity pass. App/scripts typechecks retain exactly the
37/43 baseline diagnostics; no introduced diagnostic remains. Docs gate stops
at unchanged General Image section-map debt. UI contract retains six unchanged
General Image/marketplace findings. Direct `npx vite build` passes; this bypasses
the separately reported baseline TypeScript failure, not a passing full build.
The new UI and both workers are first-use only, absent from preload and install
precache. Producer/source hashes and runtime versions are retained externally.

**Integration hold — bundle budget.** The same-runtime base build passes with
non-Agent on-demand **509.21 kB** gzip. This tree measures **529.70 kB**, exceeding
the unchanged **510.00 kB** limit by **19.70 kB**. The added surface and workers
cost about **20.49 kB** together; this is introduced growth, not baseline debt.
Per `docs/agents/bundle-audit.md` §5, the measurement is escalated to the integration
owner before landing. No budget is raised, no unrelated code is evicted, and no
main integration is claimed. Local freeze is for read-only Claude/independent QA.

## Bulk-selection implementation receipt — 2026-11-06

Uncommitted local follow-up on `codex/image-size-pack-bulk-selection-20261106`,
base `dd753ec0510e84e8f01577119e66bf3e521408a1`. Root retains the final review,
commit/freeze and integration decision. The earlier receipt above is preserved
byte-for-byte. Fresh evidence and append-only attempts are under
`/Users/josenunez/Projects/Photo Editor Research/image-size-pack-20261106/qualification/bulk-selection/sol-20261106T1920`;
`../HANDOFF.md` provides the integration handoff.

- UI-local `model.ts:resultBinding` binds selection to the settled generation and
  complete result set, including output hashes, source hashes, names, dimensions
  and byte lengths. `selectedOutputs` refuses a different binding. Selection
  starts empty; Select All Ready, Clear Selection and per-row checkboxes require
  no preview. Running/pending/held/incomplete rows cannot acquire selection.
- `ImageSizePack:canSelect` checks the live session synchronously, including
  before capturing delivery. Existing source/target/intent/Stop revocation stays
  synchronous before awaits. Delivery still captures exact hashes once and uses
  unchanged technical verification, single-flight, worker termination and
  directory readback/partial-write contracts. Preview modes preserve selection;
  visit flags come only from connected, current-generation image load events.
- The footer keeps phase actions, progress, counts and selected bytes reachable
  at 390px. Selected filenames start expanded in a bounded scrolling list. Source
  lists and format detail use accessible details. All mutating setup is disabled
  during processing/delivery; Stop remains visible and explains the transition.
  Text target drafts preserve invalid input. Field errors use the existing
  `targetReason`/limits, with model parity tests, and Prepare focuses the first
  invalid field. Pair-specific holds remain results. No shared contract changed.
- **Focus choice:** completion never scrolls or focuses. Persistent live status
  reports completion; the explicit View Results gesture scrolls/focuses results.
  This avoids asynchronously claiming focus after dismissal, another action or
  backgrounding. `lifecycle01/receipt.json` covers current-focus preservation,
  visibility-signal substitution, Stop, replayed late completion and dismissal.
  The test uses a real worker with only final-done delivery delayed; it does not
  claim native operating-system tab backgrounding.
- `attempt05/qualify-05.json`: normal Hub/File entry, actual chooser and worker,
  three retained real photos × three targets, 9/9 encoded-byte equality with the
  retained first-lane CLI outputs, 1,748,672 bytes. All nine initially show both
  visits absent. Required Hub-to-ZIP sequence: **15 measured gestures**, including
  14 through bulk selection and one download gesture; optional Fit/Native
  inspection adds **2** gestures. The larger qualification scenario measures
  39 gestures, not a general user-effort estimate or approval claim.
- Mixed normal UI produces nine ready and three held outcomes. Bulk-select nine,
  keyboard-deselect one, then actual ZIP and OPFS directory delivery produce the
  identical eight-file subset, **1,485,652 bytes**, independently read from disk.
  A directory double-click invokes the substituted picker once. `partial01/`
  injects close rejection after actual OPFS persistence: uncertain/unwritten
  accounting is truthful; retry creates a second directory and preserves the
  first file. **External user-chosen folder persistence remains unqualified.**
- Desktop1440/phone390 screenshots, keyboard Native scrolling, live counts,
  negative/fractional input preservation, duplicate-name/dimension feedback and
  keyboard correction are retained. A first-lane before screenshot is copied
  with exact provenance. Failed qualification attempts 01–03 remain: premature
  evidence readback and an Escape dispatched before surface readiness were
  corrected in the scripts. Attempts04 and05 complete. Screenshots are mechanical
  evidence; no human visual approval is asserted.
- Final focused sweep: **190 pass, one baseline collision-list failure**, 191
  total; all 33 owned/core tests pass. The identical collision test at frozen
  base is 44 pass/one failure. `mutation-binding.json` records that removing the
  selection binding guard fails the model test, then restores the source hash
  exactly. Changed-source ESLint, import guard and agent parity pass.
- `verify:quick` and `npm run build` remain red at existing TypeScript debt.
  App37/scripts43 diagnostics match root's Node24 baseline exactly. Docs retains
  the same General Image section-map finding after checkout-path normalization;
  UI contract retains the identical six existing findings. No unrelated repair
  is included. Final direct `npx vite build` passes; this bypasses the reported
  TypeScript failure and is not a passing full build/gate.
- Final Node **24.20.0**, zlib **1.3.2.1-motley-42c2f19** measurements versus root's
  same-runtime frozen base: entry272,069→272,067 B; boot637,966→637,964 B;
  install1,445,824→1,445,847 B; Agent732,989→732,990 B;
  non-Agent530,184→**531,546 B** gzip (**+1,362 B**). The unchanged510,000 B cap
  is exceeded by **21,546 B**. The existing hold remains; this follow-up adds
  measured bytes. No Node26/24 causal byte comparison is claimed. Size-pack UI
  is8,100 B gzip; both emitted workers are byte-identical to the Node24 base.
  All three remain absent from preload/install precache; other shape checks pass.
- Renderer, codecs, admission, limits, session/delivery code and ordinary CLI
  producers are unchanged and pinned in `renderer-codec-source-pins-final.json`.
  No dependency, cap, registration, main, PLAN or changelog change; no provider,
  push, deployment or commit. Private Vite PID15584 on strict port5541 is stopped;
  browser processes close in script finally blocks. Root independently reviews
  the uncommitted result before freezing or publishing.

## Root final local review and freeze receipt — 2026-11-06

The standard-tier GPT-6.1 Sol CLI implements the seven-file follow-up; a second
bounded Sol pass resolves root's delivery emphasis and settled-copy findings.
Root independently reviews the source, final 1440/390 screenshots and three
square photographic outputs, reopens all nine normal-worker PNGs against retained
ordinary CLI bytes (9/9, 1,748,672 B), and runs a fresh normal mixed ready/held UI
scenario. Keyboard bulk selection and deselection precede inspection; Fit/Native
visits remain absent on uninspected rows. Optional preview changes preserve the
selected set. Reopened ZIP and independent real OPFS readback have identical
selected filename, hash and 270,069 B. This supplements the eight-file mixed
subset, Stop/late-message and partial-write qualification in the Sol receipt.
External user-chosen folder persistence remains unqualified.

Root's maximum-set phone run admits 24 tiny opaque sources × 8 sizes: 192 ready
outputs; keyboard bulk-select then deselect the last gives 191 selected, one
omitted, 14,347 B, with all 192 visit pairs still absent. Exact selected filenames
are open by default in a bounded list. Phase actions remain inside the 390px
viewport. Results receive focus only on explicit View Results; no asynchronous
completion focus or scroll can steal ownership.

The comparable recorded required action segments are **50 → 15**, 35 fewer:
13 setup/preparation actions unchanged; 18 Fit/Native visit gestures, 9 individual
selection gestures and 9 keyboard Tab gestures become one bulk-selection gesture;
one ZIP gesture remains. The first full 55-action receipt additionally includes
one optional Fit gesture and four close/reopen/focus actions. New optional
single-output inspection is two gestures, recorded separately. This partitions
actual retained scripted actions, not a hypothetical human-usability estimate.

Final Node **24.20.0**, zlib **1.3.2.1-motley-42c2f19**: focused tests **192 passed,
one frozen-base collision-list failure**; all 35 owned/core tests pass. Scoped
ESLint and diff whitespace checks pass. App 37/scripts 43 TypeScript diagnostics
match the same-runtime frozen base exactly. `verify:quick` and full npm build
remain red at that existing TypeScript debt; no passing full-gate claim. Earlier
docs/UI failures remain separate unchanged baseline findings.

Final direct Vite build passes. Gzip base → final: entry 272,069 → 272,055 B;
boot 637,966 → 637,952; install 1,445,824 → 1,445,818; Agent 732,989 → 732,989;
non-Agent 530,184 → **531,579** (+1,395). Both emitted workers are byte-identical;
all size-pack artifacts remain absent from preload/install precache. The unchanged
510,000 B non-Agent budget still holds publication by **21,579 B**. Root's later
integration budget decision remains outstanding; no cap or registration changes.

Fresh root evidence: `root-final-ui-03/receipt.json`, `root-max-set-ui-02/receipt.json`,
`root-output-review/receipt.json`, `root-final-gates/`,
`root-interaction-comparison.json`, `root-preservation-final.json`. Failed root
harness attempts are retained: URL decoding before browser launch and a visit
assertion before the actual load/status event settled; corrected signal-based
checks pass. All 752 pinned immutable sources and 241 prior evidence files remain
unchanged. Root's private server is stopped. The final clean local commit/source
pins are bound in external `freeze.json` and `FINAL-HANDOFF.md`; this is local
qualification, with the bundle and external-folder limitations above, not
publication or independent integration-owner acceptance.

## Prospective worker-packaging consolidation — 2026-11-06

Owner authorizes only worker packaging/session loading, the ZIP request boundary,
focused tests and this guide/spec note on frozen bulk-selection base
`5949d4369116945faae7cee7f9e48a6c07c089c9`, private branch
`codex/image-size-pack-worker-packaging-20261106`. Core PNG admission, processing,
resampling, hashing, ZIP storage algorithm and delivery membership remain intact.
One entry artifact serves explicit closed `process` / `zip` messages; factories
create distinct, named, single-operation workers with separate termination and
phase checks. Malformed current messages fail closed; stale generation/intent
messages cannot publish. No pooling, UI-thread processing or new authority.

Qualify baseline/candidate on Node24.20.0 with the same installed dependencies;
retain npm-build/typecheck failures separately from direct Vite emission. Record
all five budget families, startup residency, worker source attribution, preload
and install-precache membership without changing caps/routing. Repeat nine-photo
normal-UI exact CLI byte parity, real selected ZIP download/reopen, cancellation
and focused hostile-message tests. Fresh append-only receipts live under
`Photo Editor Research/image-size-pack-20261106/qualification/worker-packaging`.
Root owns budget allocation, integration and independent qualification; the
launcher owns the subsequent fresh Claude read-only review. External chosen-folder
write/readback remains unqualified unless actually completed.

## Worker-packaging local qualification — 2026-11-06

Private Sol CLI branch above; source-tree baseline is the final bulk-selection
commit, not the earlier diagnostic on `dd753ec05`. Fresh raw commands, failures,
source hashes, emitted artifacts and receipts are under the prospective evidence
root above; `HANDOFF.md` and `freeze.json` there identify the local frozen commit.
No integration, publication or independent acceptance is implied.

- Both factories now construct the same `sizePack.worker.ts` URL with different
  fixed names. Each request explicitly declares `process` or `zip`; the worker
  refuses the other phase and a second operation. Instance ownership, synchronous
  termination, generation and delivery-intent binding remain separate. The only
  UI edits are at the ZIP message boundary: its task tag and malformed-reply
  refusal. Core `process.ts`, admission, limits, pixel math, codecs, hash helpers,
  ZIP level-zero storage and directory delivery are byte-unchanged.
- Focused worker/session/model/UI/delivery tests: **66 passed**. They cover fresh
  instances/one URL, processing identity/transfers, malformed and wrong-phase
  requests/replies, source/target identity, premature/duplicate results, Stop,
  stale generation/intent, exact subset membership and hash tamper. Removing the
  request phase check fails the focused test; restoration is byte-exact.
- `ui-attempt01/qualify-01.json` runs the emitted production artifact through the
  ordinary Hub/File UI, actual chooser and workers in native Chromium. All nine
  retained real-photo PNGs equal the frozen CLI bank byte-for-byte: **1,748,672 B**.
  Actual nine-file and eight-file selected ZIPs download and reopen with exact
  membership/bytes. The eight-file subset totals **1,485,652 B**. OPFS destination
  substitution additionally writes/reads back that subset; **external user-chosen
  folder persistence remains unqualified**. Mobile/desktop screenshots and real
  optional inspection are retained without a human-approval claim.
- `cancel-ui-attempt03/receipt.json`: two fresh processing workers terminate before
  any reply. Two real ZIP results are held at the browser callback boundary,
  delivery is stopped and those exact late replies replay without any download.
  This proves pending-delivery revocation, not timing inside synchronous ZIP
  compression. Each instance terminates and every instance uses the same URL.
  Failed cancellation attempt01 used an incorrect plural in its status locator;
  it and all earlier diagnostic attempts remain unchanged.
- Node **24.20.0**, zlib **1.3.2.1-motley-42c2f19**, identical installed packages:
  baseline workers **9,187 + 4,670 = 13,857 B gzip** become one **10,962 B** entry,
  saving **2,895 B** at the worker artifacts. UI chunk **8,153 → 8,443 B** includes
  the explicit transport checks. Full emitted non-Agent aggregate falls
  **531,706 → 529,066 B**, a measured **2,640 B** saving, including reference/hash
  churn. The earlier Node26 diagnostic saving is not the qualification result.
- Other budget families, baseline → candidate gzip bytes: entry
  **272,052 → 272,065**; boot **637,960 → 637,973**; install precache
  **1,445,963 → 1,445,965**; Agent **733,022 → 733,023**. Startup inventory is
  **1,030,487 → 1,030,498 B**, 42 chunks in both; no size-pack UI/worker is in
  startup residency, preload or install precache. Source maps attribute one
  shared `fflate`/hashing worker graph; all routing and caps remain unchanged.
- The existing bundle checker still fails only the non-Agent **510,000 B** cap:
  remaining overage **19,066 B**. **Root allocation/integration hold remains.**
  Residency/source guard sweep: **213 passed, one existing collision-list
  failure** (175 actual versus 164 expected, outside the owned files).
- Baseline `npm run build` fails before emission. Direct Vite builds of both
  baseline and candidate pass; this is not a passing npm build/full gate.
  `verify:quick` stops at the identical **37** baseline app diagnostics; scripts
  typecheck retains the identical **43** diagnostics. Changed-source ESLint and
  import guard pass. Docs retains the unchanged General Image section-map
  failure; UI contract retains six findings in unchanged sources. No unrelated
  cleanup, cap change, provider call, dependency change or main integration.

The path-inventory source-reader sweep additionally reports **197 passed and the
same one collision-list failure**. `collision-parity.stdout.log` reproduces the
existing collision predicate against the frozen Git tree and current filesystem:
**175 → 175, exact mapping equality**, with the pin configuration byte-unchanged.


## Prospective common-input and Fit amendment — 2026-11-06

Private single-writer branch `codex/image-size-pack-common-inputs-20261106`
starts at `f5c1f14a255e891faa41fc4d3a1ace5d2df19e82`. Own only
`src/lib/export/pngSizePack/**`, the specified ImageSizePack component/copy/tests,
necessary decoder subpath declarations, this spec and the guide. Root owns
changelog/PLAN, byte allowances, integration and later independent review.
Preserve all producers, native pins and earlier failed trials. No main merge,
publication, dependency, provider, paid-service or WASM change is authorized.

Add only metadata-free RGB8/noninterlaced PNG to the existing strict PNG
container gate and browser-safe baseline JPEG admission mirrored from frozen
`graphicsPack/decode.ts:jpegInfo` and `jpegAdmission.ts:JpegTables`. Full marker,
table, scan/end and source-bound checks precede decoder allocation. JPEG uses
only the pinned 0.4.4 decoder subpath with typed arrays, RGBA, strict decoding,
8 MP and the CLI-equivalent 256 MiB decoder bound, inside the terminable worker.
An explicit separate JPEG reservation accounts for the decoder, encoded copies
and output; it does not consume or raise the 64 MiB retained-result reservation
or the existing resampler/encoder limits. EXIF, ICC, Adobe, unknown APP,
progressive, malformed and trailing JPEGs remain held. Bytes override filename
and MIME. Existing linear-light scalar placement, exact encoding and delivery
membership remain unchanged.

Fit sizes its stage from the actual setup/results scroll viewport, including
footer expansion and viewport resizing. Explicit inspection may scroll the
stage into view after layout; completion never moves focus. Preserve Native
1:1 scrolling, exact filenames, optional real visits and selection.

Read-only cohort `qualification/common-inputs/cohort/cohort.json` SHA-256
`80766ef34a553f9e45bead0bed434edc87155367db769e385b6d39e78e47ee14`
fixes all 43 sources in 22/21 batches and row fingerprint
`bb8a268b4aa4c9c0e3838020312bafa174dfde39123c429927112722c891d288`.
Rehash before/after; qualify actual workers, CLI decoded bytes and deterministic
PNG bytes at square/landscape/portrait dimensions with exact padding. Retain
progressive+ICC and real-001/002 holds, separate canonical PNG controls and
native/LittleCMS receipts. New evidence is append-only under
`qualification/common-inputs/writer-20261106` in Photo Editor Research.

Run pack/session/worker/delivery/selection, malformed/parity/allocation and
worker-only/Stop JPEG regressions; original nine-photo parity and selected ZIP;
normal UI mixed inputs, keyboard deselection, ZIP reopen and real OPFS with
substituted picker (external-folder persistence remains unqualified). Cover
phone portrait/landscape expanded/collapsed, desktop and dynamic resizing.
Compare Node24.20.0 base/candidate type/lint diagnostics and full bundle families,
residency/preload/precache/source attribution without changing limits or routing.
Freeze a clean local commit and exact pins for subsequent Claude and independent
UI/pixel qualification. A failed gate remains a reported limit.


The amendment supersedes only the input part of contract 1. The CLI adapter
retains semantic parity on its shared baseline JFIF domain, with the browser's
8 MP bound and an additional explicit JFIF requirement for grayscale (the CLI
also admits unlabelled grayscale). The separate JPEG reservation is
`256 MiB + 2 × encoded bytes + 4 × source pixels`, at most 350.52 MiB under the
existing source caps. The decoder counter is not a whole-process memory bound;
JS object/GC overhead and the existing resampler/encoder/preview/ZIP accounting
remain explicit in the guide. PNG processing avoids a redundant full CRC pass.

## Common-input local qualification and freeze

Raw evidence is in `qualification/common-inputs/writer-20261106`, never the
root/architect-owned cohort directory. `freeze.json` and `HANDOFF.md` there bind
the final clean local commit, exact input/source/output pins, commands, results,
failed attempts and remaining limits. The final emitted artifacts are measured
again after this source freeze; root owns allowance and integration. No cap,
registration, producer/native pin, dependency, provider or main edit is included.

The local qualification includes all 43 sources' decoded RGBA and 129 ordinary
CLI PNG comparisons through real workers; the original nine-photo UI and exact
ZIPs; a mixed 15-ready/12-held normal-UI run with 14-file ZIP/OPFS readback; and
full phone/desktop Fit geometry in both orientations with expanded/collapsed
selection. Completion preserves current focus, Native retains 1:1 CSS pixels,
and optional inspection never implies approval. The real JPEG Stop proof uses a
qualification-only debugger statement inside the pinned decoder to pause a
worker deterministically before activating the ordinary UI Stop control; it is
separate from uninstrumented production-worker parity. External-folder
persistence, fresh Claude review and independent UI/pixel acceptance remain
outside this local freeze. Earlier native/LittleCMS receipts and all failures
remain untouched.

## Prospective Full HD target amendment — 2026-11-06

Root explicitly authorizes `targetPixels: 2_073_600` on frozen common-input base
`45039711079474aa5d603903af76d8daa61ad42f`, private worktree
`sol-image-size-pack-full-hd`, branch `codex/image-size-pack-full-hd-20261106`.
This is a new target capability: 1920 × 1080 and 1080 × 1920 px pass dimension
validation; 1921 × 1080 and 1080 × 1921 px remain held. Ownership is limited to
the cap, existing core/model tests, explanatory copy and this spec/guide.
Root retains changelog/PLAN, native source pins, bundle policy and integration.

All other limits remain: target side 4096; source side 8192, 8,000,000 pixels and
32 MiB encoded; 24 sources, eight targets, 192 outcomes; 64 MiB retained outputs
including one preview reservation; 256 MiB resampling scratch, 96 MiB weights;
100,000,000 work units per pair and 400,000,000 per batch. JPEG/RGB admission,
source identities/dimensions, pixel math, encoder, worker lifecycle, Stop,
selection and delivery remain unchanged. No main, provider/native-service call,
dependency, source-pin or bundle-cap edit is authorized.

`planFit` continues to derive `scale = min(dw/sw, dh/sh)` and
`span = ceil(2/scale)+1`. Weight bytes are `8*(dw+dh)*span + 12*(dw+dh)`;
scratch is `weightBytes + 32*sw + 12*sw*sh + 40*dw*dh + sourceBytes`.
With `activeW = min(dw,ceil(sw*scale)+1)`, the analogous `activeH`,
`nx = min(sw,span)` and `ny = min(sh,span)`, work is
`activeH*ny*sw + activeW*nx*activeH + (dw+dh)*span + 9*nx*ny`.
No-upscale and projected-frame checks precede these allocations. `processPack`
still reserves `5*dw*dh+65,536` per admitted output plus the largest valid
target's `4*dw*dh` preview, and admits cumulative work only within the batch cap.

Full HD output reservation is 10,433,536 B; preview is 8,294,400 B. Five maximum
outputs plus preview fit at 60,462,080 B; six require 70,895,616 B and the sixth
is held. Two sources × (Full HD landscape, Full HD portrait, 1080-square) reserve
61,823,616 B including preview, subject to actual source-specific planning/work.
Never infer that arbitrary two-source/three-target batches fit.

Fresh append-only evidence is under
`/Users/josenunez/Projects/Photo Editor Research/image-size-pack-20261106/qualification/full-hd`.
`HANDOFF.md` and `freeze.json` there bind the clean local commit, commands,
diagnostics, allocations, source/output hashes and emission measurements.
Qualification uses Node 24.20.0 and zlib 1.3.2.1-motley-42c2f19. Root independently
runs the prospective six-source cohort on final integrated source; fresh Claude
review follows this freeze. Earlier receipts and failed outputs remain intact.

## Full HD local qualification receipt

The actual uninstrumented emitted production worker processes one qualified
2500 × 2191 baseline JPEG in both Full HD orientations. Both complete PNGs
equal fresh ordinary CLI bytes: landscape 717,412 B and portrait 563,770 B,
1,281,182 B total. Source hashes match before/after, decoded hashes match and
18 CLI oracle samples have maximum channel error 0. This small trial supplements
the frozen base's 43-source/129-output qualification; it does not repeat it.

All 156 focused tests pass: 97 pack/UI, 12 exact-PNG-writer and 47 ordinary CLI
tests. They exercise both Full HD boundaries, legacy dimensions, exact limits,
name/count/side/duplicate/source/alpha guards, scalar CLI parity, no-upscale,
work/weight/scratch refusal, the sixth-output memory hold and cumulative-work
holds at Full HD. Worker/session/UI/delivery contracts remain in the sweep.
Same-runtime baseline/candidate emission retains lazy startup/preload/precache
residency. Ordinary npm build and quick verification retain the 37 app TypeScript
diagnostics; scripts retain 43. Exact diagnostics and unchanged comparisons are
external. Direct Vite emission succeeds. The existing non-Agent bundle overage
remains a root integration hold; no budget is increased. Local qualification
does not establish publication, fresh Claude acceptance, the independent
six-source cohort or user-chosen external-folder persistence.


## Combined integration qualification — 2026-11-06

Frozen runtime source `31228344f085541867d3b98a49b4905bb4e3e969` includes the
browser workflow, bulk selection, shared worker, strict common inputs, Full HD
and bounded type-gate repair. Root independently inspected retained images and
rehash-compared all 30 full-size worker/CLI PNG pairs plus the selected nine-file
ZIP. These files use 14,580,015 ready-image bytes. Six above-cap rows held exactly.
The independent run follows the prospectively frozen six-source amendment.

The final ordinary desktop and phone runs each produced 15 ready and 12 held
outcomes and delivered 14 selected files with exact names and bytes. All eight
fixed Fit cases and ten resize observations were fully visible. The phone ZIP
phase addendum observed an enabled visible Stop and settled enabled controls.
The initial dim-looking selected controls were a captured 150 ms opacity
transition. Semantic enabled states and subsequent normal keyboard use passed.
External user-chosen folder persistence remains unqualified.

The refreshed native source manifest binds 2,934 files, 70,406,642 bytes and source
digest `b1c2c8a2ae0c33d7357c328c5e935e98270c0488c950c0c75ab5ac5922703d13`.
Actual npm prepare/verify, both complete ordinary editor round trips, all 29
F16/RGBA records, full exported PNG equality, original-trigger cancellation and
25 focused units pass. The selected native package requires designer inspection.
The original failure residual and all earlier evidence remain preserved.

App/scripts type checks and import boundaries pass. Final integration focused
suites pass 187 tests, and all three ordinary builds pass. Standalone and hosted
bundle checkers pass. The Agentic non-Agent aggregate fits its allocation. The
inherited Agentic Agent-family aggregate remains 105,160 gzip bytes over its
1,005,000-byte limit. Seven inherited lint errors, missing service section map,
six UI-contract findings and the historical collision-list failure remain open.

External evidence roots are `qualification/final-build`,
`independent/common-inputs-real-size/hd-run-01`, `independent/combined-final-ui`
and `qualification/integrated-release` under `image-size-pack-20261106`.
Native evidence is `editable-bulk-20261106/independent/combined-final`.
The final UI manifest SHA is
`7500875072f1d0068ac01267427a95237a50201a0c492e3678a89e3123eb6b14`.
Its preservation seal SHA is
`96ea22fc4979f20ffbb67584f7a78ef528834f3b762b59c25a0ec92659d90e73`.
The native machine-readable verdict SHA is
`7f0ac5aa2d5e69dd73cc95754c6f7c90a2b5e4248ddd729fb1cf94ffcec1166d`.
The root release receipt binds these records to the published commit.
