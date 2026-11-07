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
