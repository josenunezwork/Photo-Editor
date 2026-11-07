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
5. Fit and Native image load visits bind each exact output before selection.
   Show selected names/dimensions/count/bytes before exporting. Accessible Radix
   modal, focus restoration, 390px scrolling, recoverable cold lazy-load failure.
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
