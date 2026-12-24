# Image harness, Ask sets and project delivery (2026-11-11–21)

Moved word for word from [PLAN.md](../../PLAN.md) on 2026-12-24. Only relative links are rebased for this
directory. Status words, revisions and limits describe the dated checkout each entry names.

### General-image harness cleanup (2026-11-11)

Three research options that saved-wave evidence had already rejected were removed
from the general-image harness: the controller's open-tell ledger and the planner's
tell inventory, the selective and protect paste modes with their replay script, and
the image service's drift-correction apply switch (drift is still measured). The
collateral gate keeps its box helpers in `targetBoxes.ts`. The six mask-composition
golden hashes are unchanged.

When the worker's identity check is ready, the Ask panel now also enables relaxed
accept: a revise verdict with no critical or major finding ends the task. The
identity check still vetoes an accept. This rests on the 2026-11-06 live run that
delivered 11 of 12 tasks without a hard-check failure; no new live wave was run.

The `--planner-provider gemini` launcher option stays. The working-set source pin
was refreshed for the nine affected files and one added file. The native-originals
visual review was not repeated; none of its code paths changed. Focused evidence:
controller and worker suites 2,278 passing, `verify:quick`, `docs:check`, and the
working-set suites. The full gate was not run.

### General-image harness code review (2026-11-11)

Four read-only reviews (controller end paths, prompt contract, provider adapters,
worker service) produced about thirty findings. Each was checked against the code
before any change; the ones below were confirmed and fixed with a covering test.

- **Delivery on failure.** A planner request or worker status check that fails
  while a checked candidate exists now ends the task as partial and hands that
  candidate over (`provider-unavailable` joins the delivery reasons). A best-of
  batch with no accepted rendering delivers its best checked result instead of
  nothing. An identity check still pending at the hard deadline now refines the
  delivery when it settles; the epoch moved after the follow-up captured it.
- **Latency.** The identity check starts beside the critic review instead of after it.
- **Worker lifetime.** Retired task ids were kept forever and counted against the
  128-task cap, so a worker refused every task after its 128th. The remembered ids
  are now bounded by eviction.
- **Crash reporting.** A program that kills the interpreter (exit above 128 other
  than 137) is reported as a program error, not an unavailable runtime.
- **Identity-check readiness.** The status no longer reports ready after the
  segmentation child was stopped. The child is still not respawned; that remains
  the documented rule in the local setup guide.
- **CLI planners.** An executable that differs from the pin is refused with its
  size, path and how to approve it; `--planner-executable-profile` approves a
  build for one worker run.

Reviewed and left: respawning segmentation after a cancel (documented choice), a
superset response schema for cache stability (needs a live comparison), retries
for transient provider errors, per-attempt usage limits for the Claude CLI, the
legacy helper-first prompt switch, and the duplicated CLI adapter code. No live
wave was run; the full gate was not run.

### General-image harness capability round (2026-11-11)

Two further read-only reviews mapped what the planner can do and how candidates are judged. Confirmed findings were
fixed with tests; the contract addition is specified in [`.codex/gia-region-mask-experiments.md`](../../.codex/gia-region-mask-experiments.md).

- **Region masks for programs.** An experiment could receive one region mask and was clamped to it, so
  `add_contact_shadow` could not be given a subject and a floor. An experiment may now name up to three task regions,
  each delivered as `images["<regionId>"]`. In the toolkit container the helper then shadowed 4,692 floor pixels and
  no subject or wall pixel.
- **Target-job helpers.** `measure_product_frame`, `fit_product_to_frame` and `recolor_to_target` ship as source
  preludes. In the container at 1600 px, fit reached 0.849 fill, centred on pure white; recolour moved a CIEDE2000
  distance of 40.3 to 0.57.
- **Relaxed accept on repairs** compared the wrong area: finding boxes are fractions of the frame and the change test
  read them as pixels, so it looked at one corner pixel. They are now converted.
- **Provider handling.** One resend after an OpenAI 429 (nothing was billed); every other failure stays single-shot.
  Claude CLI usage is bounded per attempt instead of summed across retries. A check that could not run is no longer
  described to the planner as an identity change.
- **Prompt.** The planner was told not to import packages while the catalogue's own example needed SciPy; the
  guidance now says NumPy, SciPy and Pillow are available.

Reviewed and left: a per-call timeout for API planners (a test pins the task-deadline bound on purpose), reordering
the delivery rank (persisted and pinned), skipping the critic after a failed identity check, exposing the marketplace
checker and exact-size export to the agent, and the legacy helper-first switch (the runner's critic bench still uses
it). No model was asked to use the new branch or helpers, and no live wave was run. The full gate was not run.

### General-image harness round 3 (2026-11-11)

- **CLI planners, exercised live.** One frozen placement task ran end to end through the Codex CLI twice at no metered
  cost: one run was pixel-exact against the oracle, the other was accepted by the critic with a pixel off. The Claude
  CLI could not be exercised: the standalone CLI on this Mac reports an expired sign-in. The adapter now labels that
  case and the worker prints what to do, instead of a bare provider refusal.
- **Wasted call.** A best-of batch with no accepted rendering no longer dispatches the variant selector.
- **Gemini planner.** Starting a worker with the Gemini planner now warns in the last three weeks before its reviewed
  prices expire (2026-12-01), after which its turns are refused.
- **Qualifier receipt.** The live single-task receipt now carries the stop reason, summary and each candidate's review.

Read and left as deliberate: no refund for a model turn refused with no receipt (it may have run), the quarantine after
a failed container create, and the planner's program diagnostics (the planner already receives class and line).

### General-image harness round 4: live runs through the Codex CLI (2026-11-12)

The first round measured against a real planner. Each task ran through the production controller, worker service,
toolkit sandbox and, where stated, SAM 3.1, with the Codex CLI as planner and critic at no metered cost.

- **A shipped defect, found only by running it.** The multi-mask experiment from the previous round failed at the worker
  every time: the runner parses its request again, and the mask handles were still on it beside the mask assets. A
  planner used the feature as intended on one of the owner's composites and spent 15 experiments on refusals. Fixed; the
  service test now parses what the runner receives, and fails on the old code.
- **Swatch recolour.** The planner called `recolor_to_target` on its first step. The first version clipped 39% of
  pixels and the critic rejected a result that measured 0.34 from the swatch. The helper now treats shading as a
  luminance ratio: same task, CIEDE2000 38.6 to 0.02, no clipping, accepted in 3 calls and 47 s (before: 6 calls, 109 s,
  ended partial).
- **Marketplace framing.** `fit_product_to_frame` was used on the first step and accepted: 0.85 fill, centred, pure
  white, 3 calls, 50 s.
- **Contact shadows on a real composite.** With segmentation the planner passed three mailbox regions to
  `add_contact_shadow`. It kept choosing a softness of 4 px, which three runs in a row judged imperceptible, then rewrote
  the shadow by hand (5 to 8 calls, 154 to 283 s). One sentence of tuning advice in the catalogue, to leave softness at
  its default, gave two runs accepted on the first attempt in 3 calls and 71 to 80 s.
- **`automation:image-worker:live-task`.** The script used for these runs is now a tool: a PNG and a goal in, the
  delivered PNG and a receipt of every step and refusal out.
- **Worker log.** `GENERAL_IMAGE_WORKER_DEBUG=1` makes the worker name the cause of a generic failure on stderr.

These are single tasks on one synthetic scene and one composite, not a wave: they show the paths work and what a planner
does with them, not an acceptance rate. The helper's default strength was left alone; its tests cap it on purpose.

### General-image harness round 5: real composite, recolour and framing (2026-11-12)

Run on one of the owner's composites with SAM 3.1 and the Codex CLI until that CLI reached its usage limit; the last
two changes were then measured offline on the same photo with real SAM masks and in the toolkit container.

- **Recolour keeps details.** On the real photo `recolor_to_target` hit the swatch on its first step (CIEDE2000 0.06)
  but tinted the white number plates and locks, and the critic called that a preservation regression three times (19
  calls, 532 s, delivered as minor). The helper now recolours a pixel in proportion to how much of the surface's own
  saturation it carries, so neutral details stay. A first threshold on chromaticity distance kept 30% of the object;
  the saturation-relative one keeps 2%, the plates and locks.
- **Recolour reaches the edge.** A segmentation mask stops a pixel or two short and leaves a rim of the old colour. The
  helper now grows up to 2 px, and fills holes, into pixels that are plainly the surface's colour and nowhere else
  (5,992 pixels on the photo), and feathers after growing.
- **Framing drops the contaminated rim.** `fit_product_to_frame` pulls the mask in one pixel by default; a real run
  had needed a third attempt to clear an edge fringe (14 calls, 387 s, accepted).
- **Clear refusals.** A Codex CLI at its usage limit now says so once, as the Claude CLI does for an expired sign-in.
- **Live-task receipts** now save every candidate image and record what a refused step asked for.

Not measured: whether the detail and edge changes make the critic accept the recolour on the first attempt. The Codex
CLI ran out before that rerun; the visual check is the before/after render of the same photo.

### Image engine sets and project look review (2026-11-21)

Landed at `2c01a0ecb`. The engine relights locker contents locally before a scoped paid fallback, checks that overlay
removal preserves the underlying structure, and can deliver early when a streamed local draft passes review. Both
bench judges receive native preservation crops. Collection starts with one photo and can run up to four after
**Continue**. Ask Set prepares separate drafts under one confirmed allowance with task-bound whole-photo approval.
Project looks carry sample and size choices into Proof and Apply, retain earlier checks by batch, renew Teach
sharing consent when samples or recipient change, and export the confirmed saved scope. Idle grid preparation is local.

Integration recorded 14,120 unit passes across the broad run and the isolated mailbox rerun, 22 guard probes,
169 Python tests and 83 browser tests. Static, production bundle and chunk checks passed. Spend was $0.

### Editable Ask sets and local image repairs (2026-11-21)

Landed at `5a4f3c4db`. Ask Set uses the single-photo Keep path for native adjustments, editable compositions and
region-locked raster edits. A configured Gemini-to-OpenAI fallback requires a new request, fresh consent and a
sufficient allowance. Local branches can use read-only scene and protection masks within a bounded edit. The engine
improves pane separation and shelf contact, mailbox shadow cleanup, composite seams and silver handle rims. The
landing gate runs the five real-catalogue cases serially when their inputs change, in full and fallback runs,
and in explicit `--only editor-unit` reruns. Changes to Git-ignored catalogue photos require an explicit
editor-unit or full run. ADRs 0165–0178 record the decisions and their integration status.

Integration recorded 7,033 scoped unit passes, all five serial catalogue cases, 11 guard probes, 184 Python tests
and 60 Chromium spec cases. Static, production bundle and chunk checks passed. Ask Set preview wrote zero History
entries and Undo restored all 12 photo composites byte-for-byte, including four above 12 MP. Two closed project
photos also restored their prior editable versions. Spend was $0.

### Local logo removal, editor tools and folder workflows (2026-11-21)

Land7 landed at `ced2df810`. Ask drafts small logo and watermark repairs on-device and keeps an editable
repair layer. Explicit image-engine requests and glass reconstruction open sharing review before sending.
The editor adds selected-pixel copy, reference color matching, background replacement, contact shadow, local
edge refinement and new adjustment-layer shortcuts. Projects can link a folder on import, resume grid Cull
at the last photo, and export the visible scope with a format and a receipt.

Static, build and bundle checks and 472 fresh-page import orders passed. The broad unit run and isolated
rechecks established 28,091 distinct passes, including 1,041 image-runtime and 2,393 worker tests. The Python
helpers passed 193 tests and all 74 requested browser cases passed. A 16 MP marked shop photo kept in one
History step and Undo restored the exact composite. The native crop retained faint lettering. Reference color
matching and background replacement passed exact Undo on real photos, with small floor patches by the soles in
the replacement result. The folder walkthrough exported all 200 linked photos successfully. Spend was $0.

### Ordered Ask drafts and broader engine benchmarks (2026-11-21)

Land8 landed at `06114bb67`. Ask shows supported steps in order, takes follow-ups on a named step and keeps
the local draft available while unsupported steps get a separate sharing review. Standalone logo repair keeps
its own on-device proof. The benchmark adds managed worker readiness, everyday edits, a difficulty ladder and
follow-ups, with dispatch stopping on billing or quota refusals while started calls settle. The 13 hard task
definitions remained byte-identical to land7.

Static, build and bundle checks and 472 fresh-page import orders passed. The merged unit run passed 9,058 tests
and the worker's 2,393 cases passed across two runs and focused retries. Ask passed all 92 follow-up checks and
all 38 browser cases across a run and resume. The 20-request real-photo walkthrough included a 12 MP photo kept
with one History entry and byte-exact Undo at both desktop sizes. Spend was $0.

### Full-project Apply, Review and catalogue delivery (2026-11-21)

Land9 merged in `80eb31368`, with final main pins at `8872a87ea`. One Apply processes the full selected scope
in ordered windows and opens one Review. The `run-project-look` automation command has its own 256-photo
request limit. Review has sticky navigation, a smaller-results filter and a focused Undo All receipt. Saved Looks
can open Teach a Step or re-teach a saved step. Storage refusals preserve completed work, including successful
folder exports if the CSV cannot be written. Catalogue export adds presets, a filename plan and resume.
The [saved-look CLI](../manual/saved-look-cli.md) adds dry runs, JSON summaries, exit statuses and verified resume.

The Chromium rehearsal at both desktop sizes used 300 linked copies of three 320 × 320 shop photos. Apply
took 59.7 s and prepared 300 drafts without changing the saved photos. Keep All took 144.6 s and saved 300
versions. Undo All took 87.5 s and restored all original handles, version lists and file hashes. Catalogue
ZIP delivery took 4.2 s for 300 JPEGs and 300 CSV rows. The run saw zero page errors or cross-origin requests.
The CLI planned 142 photos, delivered 47 output pairs, flagged 95 for review and verified resume with zero
provider requests or spend.

Static, build and bundle checks and 466 fresh-page import orders passed on the landing branch. The report
records 3,293 scoped unit cases across runs and focused retries, 18 browser cases and passing storage and
publication guards. Both engine policy folders passed with 1,041 runtime and 2,389 worker tests.

### Land9 reconciliation with main (2026-11-21)

Land9b merged the land7 revision into the land9 branch in `35b11df3e`, retained the stricter folder picker and
grouped Cull assertions, and refreshed pins in `d2a149c01`. Both commits are in main through `80eb31368`.
The reconciliation passed static, build and bundle checks, all 472 fresh-page import orders, 1,041 runtime
tests and 2,393 worker tests. All 3,295 scoped Vitest cases passed across runs. Each full invocation left a
different CLI timeout that passed in a focused retry. A single all-green scoped invocation was outstanding at
that revision. Browser proof covered production chunk imports.

### Save to Projects, keyboard navigation and earlier drafts (2026-11-21)

Land10 integrated its six branches at `ccdcfa8be`. Land10b reconciled them with main at `c800c52e8`. **Save to Projects** saves
an editable standalone photo locally and updates the same photo on later saves. **Save Project File** remains
the archive action. **Export Image** names the configurable export. Project photo grids and Cull support
keyboard navigation, Ask returns focus to its composer after Keep and Undo, and on-device background drafts
preview before the full mask is refined at Keep. Editor chrome and the image task load on demand. Resize refits
the canvas, notices follow their History entries, and file and project refusals say what to try next.

The branch passed 14,517 editor tests, 1,041 runtime tests and 2,389 worker tests, plus static and standalone
production checks and 476 fresh-page import orders. At both desktop sizes a 2830 × 4245 photo reopened after
Save to Projects and reload. Independent white-background, recolor and exposure requests previewed with zero
History writes, kept in one step and undid exactly. The chained run after Undo either missed the next draft or
changed its composite hash. The reviewed cap recolor tinted the contents and label, and it took 50 forward Tab
presses to reach Ask from the reopened editor. The walkthrough recorded zero outgoing requests and $0 spend.

Export decisions passed five legacy browser cases and paint/warp passed ten. The documentation screenshot
journey reloaded before the Pro dock check, RF2 geometry was interrupted, and the scheduler declined the
remaining suites after retirement. Hosted and agentic builds and integrated cold-start timings remain unverified.

### Ask drafts, project looks and faster batch Keep (2026-11-21)

Land11 merged in `ecc445d01`. The optional engine shows progress, elapsed time and Stop. Reconnect keeps
the request and opens Send review with fresh sharing choices. Ask adds local square framing, editable contact
shadows and typed draft adjustments. Ask Set clears stale guidance after Keep, restores exact editor and
Library state on Undo, and can save compatible kept framing as a Project Look after the person accepts three
passing samples. **Need a check** adds J/K navigation, CSV and a targeted point cutout retry. Saved Looks can
match exposure and white balance to a reference and add a contact shadow. The CLI adds opt-in smaller frames,
grouped exceptions and verified selective resume. **Keep All Ready** prepares several photos before ordered
publication and recovers an interrupted publication from its durable record.

The integrated proof recorded 18,759 scoped unit passes and 484 fresh-page chunk import orders. At both desktop
sizes, local Ask drafts took 170–642 ms on five photos, including a 14.82 MP original. Draft and follow-up left
History empty, Keep added one entry, and Undo restored the original pixels. The browser used a mocked worker
with $0 spend. Crash probes preserved one published photo and five originals. The lane measured 49.19 s to keep
154 linked photos, above its 25 s target.

### Engine live delivery and editable catalogue drafts (2026-11-21)

The engine merge `12f52fb9a` followed a passing live check on `60aa4b2a6` after the earlier crop-schema and
preview-limit failures. Eight qualified workers returned eight selected drafts with zero request refusals,
transport losses or stranded holds. One paid edit settled at $0.054298. Both badge repeats passed all rubric
checks. Glass and recolor remained partial, and the check produced no qualified paid glass edit.

Land12 merged in `7d40b4173`. Ask adds exact square crops with editable masks, reuse across open photos and
local mark removal that protects lettering. Project Review adds **Keep Again**, clearer size holds and a
section-wide **Logo Detail** view. Teach a Step puts suggested samples first and supports replacing a sample
by keyboard. Saved and linked versions use the same linear-light resize, and matte compositing in the 8-bit
and 16-bit writers also runs in linear light.

Land12 recorded 22,107 unit passes and 484 fresh-page import orders. Four browser-checked Keeps each wrote one
History entry and undid exactly. Project Undo restored all 40 photo records after Keep Again. The export
comparison found lower median RGB error on ten downscales and exact white for every clear test pixel.
The shoe cutout halo and bright fringes around protected lettering remain open.

### Browser suite retirement, catalogue delivery and export quality (2026-11-21)

Land13 ended at `7b621baf8`. The Playwright suites and UI census were removed. The saved-look CLI can author
looks, package verified outputs under SKU names, and open the results and holds as an editable Local review
project. Export adds full-chroma JPEG at high quality, lossless WebP, fixed square batches and bounded
downscaling, and preserves eligible PNG bytes when no conversion is needed. The evaluator checks the selected
routes and records matched reports with refusal and ready timing.

The original scoped gate was red. The corrected framebuffer assertion and focused retries produced assembled
proof of 30,692 passes across all 2,499 selected files, with 490 fresh-page chunk import orders checked.
At both desktop sizes, Chromium exported a 12.96 MP source in JPEG, PNG and WebP. The CLI reproduced a
40-file catalogue ZIP byte for byte and opened a 142-document review with 102 holds. Tagged-import alpha,
cross-browser export quality and release-wide verification remain open.

### Teach a Step review and parallel engine evaluation (2026-11-21)

Land14's tip `0786cbb18` is in the integrated history. Teach a Step improves its mask overlays and
colour-matched legend, uses the held step's output to choose the default step type, and names the connected
recipient in the sharing choice. The evaluator can run a configurable worker pool behind its loopback router, shares
reservations across processes, and accepts the controller's synchronous Stop. The commits add tests for
budget races, worker recovery and stable report ordering. The land14 integration receipt was unavailable.

### Engine photo checks and gentle Ask adjustments (2026-11-21)

Land15 ended at `bac73efca`. Required photo checks determine when the preview can be kept. Model review can
still be pending. Measured defects can send the affected crop back for repair and appear in the draft verdict.
Coordinated Ask edits preserve gentle exposure and warmth amounts as editable adjustments. The evaluator stops
filtered as well as full runs if a reported edit charge exceeds its reservation.

The combined suite passed 14,644 tests, and all 490 fresh-page chunk import orders passed after isolating the
pixel worker's math imports. In Chromium, K was blocked during the required check, Keep wrote one History
entry while model review was pending, and Undo restored the original. A 15.05 MP photo kept +0.12 EV and
+16% warmth as editable effects. The live check delivered ten drafts with verdicts and settled $0.163244 across
three edits. Both badge trials passed. Glass, mailbox text and recolor still failed the visual rubric.

### Large linked catalogues and Culling (2026-11-21)

Land16 ended at `876700b78`. Apply, Keep and Undo reuse revision-checked project reads. Library v11 moves
eligible linked file handles out of the main project row on the next write, and Apply bounds its worker pool
by renderer memory. Culling mounts the visible part of the filmstrip and loads it when Culling opens.

In Chromium on Apple Metal, 500 linked photos reached Review in 125.35 s. **Keep All Ready** saved 155 results
in 14.97 s and left 345 for review. **Undo All Kept** restored all 155 in 12.31 s. All 500 file links and
thumbnail digests matched the originals, with zero saved versions left. A renderer kill during the second
publication preserved the first Keep and left the interrupted photo unchanged and marked uncertain. The
browser run used photos up to 2.682 MP. The lane passed 2,917 catalogue tests and 492 chunk import orders.
