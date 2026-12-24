# Ask, editor and project screens (2026-11-12 – 2026-12-05)

Moved word for word from [PLAN.md](../../PLAN.md) on 2026-12-24. Only relative links are rebased for this
directory. Status words, revisions and limits describe the dated checkout each entry names.

## Simpler UI programme, ASK1–ASK5 (2026-11-12)

**Simpler UI programme (2026-11-12, owner direction).** Four directions were approved: Ask becomes photo, box and
button; one primary action per screen; plain words for machinery terms; and results shown as the image with
**Keep** / **Try Again**. ASK1 (the empty Ask panel, [spec](../../.codex/ask1-first-screen.md)) has landed with unit
coverage and a browser check; its browser specs were updated but the full e2e suites have not been run. Round 2 the same day
renamed the task panel's and Ask's machinery words, added a plain result headline over the existing before/after
compare, folded the running task's record into one remembered **Details** disclosure, and matched the Start
screen's workflow buttons. ASK2 ([spec](../../.codex/ask2-one-box.md)) then made Ask's own box start an engine task once one has been
set up by hand in the page session; it is covered by unit tests only and has not been run against a live worker.
ASK3 ([spec](../../.codex/ask3-result-on-canvas.md)) then put a ready result over the photo with a before/after
slider, **Keep**, **Try Again** reasons and **Discard**; its placement was checked against the live canvas but no
real task has been run through it. ASK4 ([spec](../../.codex/ask4-engine-experience.md)) then added work shown on the
photo, the after-Keep repeat, a sample entry, the tab-kept connection with the worker's link (ADR 0097), the
**Layer Tools** disclosure and the quieter **Jobs** launcher. ASK5 then rebuilt the engine's first-time setup as three parts, put a
picture of the photo in Ask, and stated the time and spending limits before a request. The standalone build still
carries no engine connection (ADR 0046, ADR 0090): changing that is an artifact decision with its own
qualification, not a layout change. `npm run engine` now starts the worker from saved
settings after a startup check (`engine:doctor`). A review of removal candidates found none safe to delete as first
scoped: the older segmenter is the editor's own Select Subject and the marketplace batch, collections are built on
the Set (cohort) store and its saved data, and intermediate tasks reach the protocol, controller and service. The harness reduction ([spec](../../.codex/gia-harness-reduction.md)) then removed the private intermediate images (Lane C), keeping the worker protocol at `general-image-v13` because saved collection records carry it. Lane B then removed **Edit a Set**: collections keep the contact-sheet sample trial, the persisted digest literals and the `imageCohorts` store (now only the shared quota row), and saved Set records are purged on the first collection open. Lane A then made SAM 3.1 the only segmenter (ADR 0098): editor selection speaks the neutral `sam-selection-v1` protocol, SAM 2.1 and its flags are deleted, and the marketplace box fallback, not yet re-measured on SAM 3.1, runs as `sam31-box`. A first-request review then found the bundled sample refused every
on-device request (the edits serve one layer; the sample has seven): Ask now explains, offers **Flatten Image**,
opens the sample flattened, and shows starting points that match what is connected. Five real engine tasks were then run with an API planner, two
from the command line and three through the app (first attempt on the photo at 47 s; results at 142 s, 151 s and
48 s; Keep and the one-box start both exercised). The run found and fixed an app-only schema keyword the provider
refuses, a development-remount abort of the automatic connect, a result card that covered the photo, and a late
token removal. The rough-edges round ([spec](../../.codex/gia-rough-edges.md)) Lane 1 then named why a model turn was refused with a closed cause and a next step in the panel, lowered the default model allowance to $1.50, and made `npm run engine` offer the named helpers with `qualified-python-tools installed`; it has unit coverage only. Lane 2 then cleaned SAM 3.1 masks at the source (specks and pinholes under 0.2 % of the subject; a mask that would change by more than 5 % is left alone, so the three scattered box masks stay scattered), added `refine_mask_edges` and made `recolor_to_target` use it by default, and set the contact-shadow default to 0.5 by measurement on product photos; it has unit tests and offline measurement only, no live task. Two more live tasks with the named helpers offered then confirmed the rough-edges round: the tote recolour was
accepted in one attempt in 78 s with a clean lower edge (151 s and "nearly there" before), and the contact shadow
helper produced a visible soft shadow in 41 s. Lane 3 then gave `recolor_to_target` a `protect_mask=` that unmixes the edge between a kept
detail and the recoloured surface (the tote's label fringe 430 → 0 pixels offline) and told the planner to use it; unit tests and offline measurement only, the live tote run is next. Open from that round: wrong SAM 3.1 box masks that cleanup rightly leaves alone, and uncleaned delivery-gate masks. The full gate was then run for the first time since these rounds: static, build, both browser suites (496
tests), census and bundle are green after four spec repairs and a Start-screen fix; the unit corpus is 25,600 of
25,602 with the two remaining failures needing Node v24.20.0 on a machine running v26. Live with `protect_mask`: the first run failed because a step named four region masks against a limit of three
(raised to five); the tote then measured 5 leftover red-orange pixels against 547 but took 320 s and was delivered
"minor", and the armchair was accepted in 245 s on its fourth attempt. Reviewer strictness varies run to run and most
first attempts are sent back as a preservation regression: that loop, not the helpers, is now the main cost. Lane 4 then unmixed the recolour's outer contour and kept light borders whole (`recolor-to-target-v7`: the tote's outer source-colour pixels 853 → 3 offline), gave the planner edge counts, and kept the reviewer's own revise summary; unit tests and offline measurement only, the live tote and armchair runs are next. With edge unmixing (`recolor-to-target-v7`) the tote was accepted on its first attempt twice, in 53 s and 59 s
(320–330 s and never accepted before). The armchair still takes three attempts (217–258 s): its reviewer objection is
no longer edges but fine upholstery texture softened by a pale-to-dark recolour, which is the next thing to fix.
Lane 5 then carried a recoloured surface's fine texture across at its own lightness amplitude (`recolor-to-target-v8`, `texture=1`: the armchair's texture ratio 0.71 → 0.86 offline, 0.56 with `keep_details=False` because its deepest seams cannot be repeated in navy) and reports it as `textureRatio`; unit tests and offline measurement only, the live armchair runs are next.
SAM 3.1 has a single size, already installed; the worker runs it at half precision, unmeasured. With the texture term (`recolor-to-target-v8`) the armchair was accepted in 69 s on its first attempt and in 135 s on
its second (217–258 s and three attempts before); the tote is still accepted first try (55 s). SAM 3.1 settings were
measured: full precision and larger working sizes do not help; asking by name as well as by box identified and
repaired all three wrong box masks on eleven photos, provided text answers are not capped at four masks (not yet
built). Three image-service tasks (scene, label removal, completing a cut-off product) were all accepted; the one-box
path cannot reach image services yet and the live-task tool records no spend. Both then landed: the SAM cross-check (label on a box, unreliable flag, twelve text masks; 3 of 11 wrong box masks
repaired with no false alarm) and image services from Ask's box with a reserved-spend line. Live after the merge: the pressure cooker (56 s) and fire-pit table (48 s) — the photos whose box masks were wrong —
were each accepted on the first attempt, and a scene request sent from Ask's own box in the app delivered in 81 s
with the reserved-spend line showing. With the image service allowed the planner used it for a simple contact
shadow (three attempts, most of the model limit); the planner is now told to call an exact-fit helper first. Still an owner decision: whether to retire Agent Run
and Ask's on-device route. Next: a live run of the whole path with a signed-in planner. Open: the browser suites
have not run on any round; the task panel was not viewed with a live task; the manual still says "candidate" in prose; controller summaries still say "critic"; and the
floating **Jobs** button was left where it is because the census records no collision for it.

## ASK6 — uncluttered Ask (2026-11-13)

**ASK6 — uncluttered Ask (2026-11-13, [spec](../../.codex/ask6-uncluttered-ask.md)).** Four parallel lanes. Before a first request Ask shows its
title, five starting points, the box and **Show Me**, with one **More Options** below; the many-layers notice and the
engine line answer a request instead of preceding it. The engine's setup is one status line, an attach row, and closed
**Limits** and **What Is Shared** rows (392 words to 148); capture and Start stay explicit (ADR 0091, ADR 0097). A
running request shows one line and one **Details**, and a ready result is compared on the photo only. The loading
sheet names Ask. Proof: static checks and build, 25,579 unit tests (the working-set entry test under Node 24.20.0),
214 and 282 browser tests, the census unchanged, and the bundle budget. Not proven: no live engine request has been
run through the new running and result views. Open: the Agent Run exit and the collection and methods routes stay
inside **More Options**; "task" wording remains inside **Details**; `docs/manual/general-image-editing.md` describes
the earlier setup.

## UX10 — calm by default (2026-11-13)

**UX10 — calm by default (2026-11-13, [spec](../../.codex/ux10-20261113-calm-by-default.md)).** First round of the owner's whole-app
programme: six parallel lanes, each showing what the current content needs. Ask after a request keeps the conversation
and at most one decision above the box; the view switcher, involvement and secondary actions live in **More Options**,
which closes when an action starts and can no longer cover a decision. A request the quick edits cannot make offers
**Open in the Engine** with the words carried. The engine panel states a failure's cause and offers **Try Again**;
**New Request** keeps the words. Layers hides search, filters and match buttons under eight layers behind **Find
Layers**; History hides search and chips under twelve entries behind **Find in History** and folds counters into one
line; Color shows field, hex and swatches in Essentials with the rest in **More**. Ask's canvas card shows only when
Ask needs the person and takes the **Next** strip's place; the engine's link opens Ask. A live request then exposed a
shipped defect, fixed here: with previews not shared (the default) the app rejected its own planner request before
sending it. Proof: `verify`; 25,652 unit tests; 214 and 282 browser tests; census (baseline: one more truncated label
at 1280×560, phone Color clipped 11 to 7); bundle budget after deleting dormant copy and one unmounted component, with
the Agent Run on-demand line repriced 735 to 736 kB (it was 735.13 before the round). Not proven: a complete live
engine result (the planner's usage limit was reached). Open: `pythonPreludes.test.ts` leaves 4,998 of a required
5,000 characters under Node 24.20.0; the **Next** strip overlaps Jobs by 4×10 px at 1024×768 with a fine pointer;
install-precache headroom is 0.21 kB; `library-offline…shipped…:371` fails before and after the round.

## UX11 — say it once (2026-11-13)

**UX11 — say it once (2026-11-13, [spec](../../.codex/ux11-20261113-say-it-once.md)).** Second round of the whole-app programme: four
lanes removing repetition from the chrome. The Start screen is the drop area with **Open File**, a row of New Canvas,
Paste Image and Open Sample Document, and one remembered **More starting options** (eleven entry points to six; this
supersedes ASK4's "no button moved" boundary for that screen). The status bar keeps save state and the hint; the zoom,
document name and tool name each appear once elsewhere; the top-bar name-and-zoom chip is gone; the options bar ends
in the layer size; dock and panel-header badges show only when they carry information. The Inspector's text section
loses its instruction paragraphs (four placement actions are one icon row). The **Next** strip is one row that drops
whole suggestions and no longer meets the Jobs button at 1024×768. The browser pass found and fixed a stranding
defect from this round: concurrent lock probes hid a waiting recovery checkpoint, so **Review Recovery Checkpoints**
never showed after a reload; probes now run one at a time and the Start screen re-reads when the inventory changes.
Proof: 214 and 282 browser tests; census baseline lowered (truncated labels fall in every context; one Inspector row
straddles the scroll edge at 1280×560); bundle budget (install-precached 1459.07 of 1460 kB). Open: about a dozen
canonical documentation screenshots show the earlier chrome; `pythonPreludes.test.ts` still fails under Node 24.20.0.

## UX12 — dialogs that fit (2026-11-13)

**UX12 — dialogs that fit (2026-11-13, [spec](../../.codex/ux12-20261113-dialogs-that-fit.md)).** Five lanes, planned from a measured
survey of 46 dialogs. Export for Web opens in Essentials as a simple form that fits without scrolling (860×634; it was
860×876 scrolling 2.7 screens), with one remembered **More export options** for the full form; both forms send the
same request. The recovery review is two sentences, **About recovery**, and **Not Now · Delete… · Restore**. Twelve
small dialogs lose summaries that restate their fields and end in one primary action; Layered Export shows one step
per phase. Prepare Image Sizes, Automation Jobs and Marketplace-Ready Images size to their content. In Pro the tool
rail takes two columns above the phone breakpoint so all 26 tools show; the command palette says its count and Esc
once; a dialog's close tooltip no longer opens from automatic focus (it was swallowing the first Esc). Checkpoint
after this round: default suite 213 of 215 and Agent Run 280 of 282 before four spec repairs, each then passing alone;
agentic and shipped builds run for the first time in three rounds; census baseline moved for the rail; bundle within
budget (install-precached 1459.77 of 1460 kB); all 13 canonical screenshots regenerated. Not re-run in full after the
repairs. Open: `library-offline…shipped…:371` fails before and after.

## UX13 — a Pro workspace that fits (2026-11-13)

**UX13 — a Pro workspace that fits (2026-11-13, [spec](../../.codex/ux13-20261113-pro-that-fits.md)).** Three lanes, each proving its own
surface in a browser so integration stays small (owner direction: checks must not slow the rounds). The Pro dock's
divider works again (a floor larger than any split had pinned the Inspector at 240 px); the default is 63/37, four
whole layer rows and a 36 % Inspector at 1440×900. The options bar shows every Brush and Text control at 1440×900 and
moves whole groups into one **More** popover below that, replacing paging. SAM's footer no longer covers its address
field and names what is missing; each shortcut is listed once; Pixel Provenance opens on its answer (76 words; it was
796). Checked: typecheck, lint, the unit folders touched, the lanes' own spec files, and one look in the browser. Not
run this round: the full suites, the census, the build-backed suites, the bundle budget. Open for the next
checkpoint: install-precache headroom; the Layers panel's 270 px of fixed chrome in Pro.

## UX14 — room to work (2026-11-13)

**UX14 — room to work (2026-11-13, [spec](../../.codex/ux14-20261113-room-to-work.md)).** Four desktop lanes (a phone and tablet lane
was stopped on owner direction: desktop first). Pro Layers loses 65 px of fixed chrome — the dock's group-label rows
and the row repeating the selected layer's name; lock and **Clip** sit on the Layer Tools row — so Pro shows five
rows at 1440×900 and three at 1280×720 (four and one before). The Project Hub's one-icon row is gone, the open action
is **Open File** everywhere, twin documents are told apart by tab number, and a project's page puts its secondary
actions in **Project options** so the first document starts at y 272 (544 before). "Make it warmer" was never
refused by the router: Ask's quick edits accept only an opaque photo and said so with the wrong sentence; a photo
with transparent areas now gets its own, and "more vivid" and "more saturated" resolve. A bundle diet traced the
real module graph and deleted unreached members and exports: install-precached 1461.79 → 1459.36 kB. Checked:
typecheck, lint, 4,307 unit tests in the folders touched, the lanes' own spec files, one look in the browser. Not run:
the full suites, the census, the build-backed suites. Open: two storage collectors that were deleted had never been
wired, so memory exemplars and spatial masks are never pruned; the PSD capability report ships 1.39 kB that only a
contract test reads.

## MAGIC1 — the photo answers (2026-11-13)

**MAGIC1 — the photo answers (2026-11-13, [spec](../../.codex/magic1-20261113-the-photo-answers.md)).** Owner direction: make the
AI side feel magical, on desktop. Landed: the photo is admitted in the background and the Keep check runs under
120 ms; a starting point drafts on one click and auditions on hover; a bar over the photo carries strength (− / slider
/ +), **Hold to See Before**, **Discard** and **Keep**, then "Kept." with **Undo**; Ask writes a reply line and offers
**A bit more / A bit less / Undo that**; relative follow-ups resolve; on-device requests use the editor's native ranges
and black and white ([ADR 0099](../adr/0099-on-device-ask-uses-native-ranges.md)); Ask works with a selection and can
keep a draft to the selected area; on-device whole-photo requests are admitted on layered documents as one adjustment
layer above the stack ([ADR 0100](../adr/0100-on-device-ask-layered-backdrop.md), decided by the planning session,
not individually reviewed by the owner). Engine: one send card, regions shown on the photo during the wait, Kept + Undo,
low reasoning effort for routine planning and review (recolour 43.5 s → 28.6 s; background change did not improve),
local pre-warm of later photos after a kept sharing choice. Open: the unmet-work card and refusal sentence stay beside
the reply line (CP1 §13.4, R27, R70/R102 pin them); region batching needs a protocol change; warming before the first
send is forbidden by ADR 0097. Lanes proved their own surfaces; the full suites, census and bundle budget on the
combined tree are the checkpoint that follows this entry.

## MAGIC2 — asking, wherever you are (2026-11-13)

**MAGIC2 — asking, wherever you are (2026-11-13, [spec](../../.codex/magic2-20261113-ask-everywhere.md)).** Landed: the Next
strip reads the newest change, previews on hover, offers **Ask…**, and suggests what follows; instant operations and
multi-effect looks get a **Less / More / Undo** pill (not for Inspector-origin additions); menu items that add an
effect audition on hover and apply exactly what was shown; Search Commands serves on-device requests and gained
aliases; File > Make Marketplace-Ready Images starts from the open photo, offers an on-device cutout (portrait model:
other subjects may return an empty mask) and **Open Result**; from 1440 px Ask sits beside the panel dock. Also the
same day, as bounded fixes: offline no longer requests on-demand chunks it cannot have; Ask's load failure offers
**Try Again** (an in-place retry cannot recover once the browser's own script request has failed — pinned in the
shipped spec); Pro Layers shows whole rows; expired Ask exemplars and orphaned region masks are reclaimed. Open: menu
preview first-hover cost is shader linking inside the engine (no asynchronous program preparation exists); other lazy
surfaces in `AppShell.tsx` still cache a failed load.

## RETIRE1 — one AI surface (2026-11-13)

**RETIRE1 — one AI surface (2026-11-13, [spec](../../.codex/retire1-20261113-one-ai-surface.md), [ADR 0101](../adr/0101-ask-only-ai-surface.md)).**
Owner decision: "ask is the only AI surface going foward". The legacy Agent Run and Autopilot surface is removed with
its tests: 238 source modules, 213 unit-test files and 30 browser specs (about 181,000 lines); shared modules that Ask
or the engine import stay under their old names, including the `editor.window.agent-run` command, which opens Ask. No
stored record is deleted or migrated. Ask's **More Options** no longer offers the older model-backed workspace. The
on-demand Agent family fell from 758 kB to 334 kB gzip; budgets are unchanged and due a recorded reprice. The offline
pipelines under `scripts/` were audited and kept: every one had feature work through 2026-11-06. The pre-retirement
commit is tagged `before-retire1` locally.

## Scoped landing gate before browser suite retirement (2026-11-13)

**Scoped landing gate before browser suite retirement (2026-11-13).** At this checkpoint, the gate selected
static checks, editor unit tests, the default browser suite, the Ask and engine journeys, the census and the
bundle budget. It added engine-worker and offline-pipeline tests when their source paths changed. An unknown base
or changed test infrastructure ran everything. The full gate on the merged tree took about 17.5 minutes on a quiet
machine. Verify took 78 s, the unit corpus took 512 s (23,546 tests), the default browser suite took 241 s (225),
Ask and engine took 113 s (52), the census took 103 s and the bundle check took 1 s.
The [current working agreement](../../PLAN.md#working-agreement-current) describes the checks after retirement.

## MAGIC3 — Ask drafts far more on the device (2026-11-14)

**MAGIC3 — Ask drafts far more on the device (2026-11-14).** Twenty Codex lanes in four waves. On the device Ask now
drafts everyday words and complaint forms, eight more moods, vignette, grain, sepia, glow, invert and
shadows/highlights (ADR 0102), a photo-aware Enhance from the photo's own statistics (ADR 0103), combined requests, and
subject/background requests such as "blur the background" through the shared on-device cutout (ADR 0104); a model is
still held to the seven CP2 operations. Requests Ask cannot draft offer the editor's tool (crop presets, rotate, flip,
export), from the alias table Search Commands uses. Ask's first screen leads with Enhance and chips for fixes, moods and
finishing touches; Enter sends; the draft bar no longer covers the photo; Ask and the dock share the row from 1280 px;
Discard drops the whole unkept draft. Also: a native Shadows-Highlights effect (GEGL), crop preset commands, retryable
lazy surfaces with a checkpoint-confirmed reload, a plain-background cutout for marketplace images, idle and menu-open
shader preparation, and the Agent-family bundle budget repriced to 375 kB. Full gate GREEN on the merged tree: unit
corpus 24,299 tests, default browser 237, Ask and engine 61, census, bundle (entry 279.5, boot 651.7, install-precache
1458.3 of 1466, Agent 348.4 of 375, non-Agent 537.5 of 543 kB gzip). Open: background blur has only synthetic-image
evidence (no portrait fixture in the repo); follow-up "more"/"less" replies drop the Background/Subject name; the two
tight budgets need either a recorded raise or real eviction (a lane found no dead code worth 40 kB); finishing and
regional drafts are qualified to 3 MP on opaque sources.

## MAGIC4 — the engine answers on the photo (2026-11-14)

**MAGIC4 — the engine answers on the photo, and a faster gate (2026-11-14).** Ask: colours by name and split toning
(`color-range`, `split-tone`; ADR 0102 amendment), refined subject masks with Subject/Background kept in follow-up
replies, a compact transcript, Enter to send with the send button in the composer row, Enhance hover and area chip, one
message with one Connect action when a request needs the engine. Engine: a finished result shows in full with
hold-to-see Before and optional Compare; the panel is one line while working and one sentence when done, the rest under
Details; Keep and Discard return to Ask. Verified live with a paid request on a procedural portrait. Budgets: install
precache 1510 kB and non-Agent on-demand 560 kB, recorded. Gate (FASTGATE2): every failure is reported in one run
(`--fail-fast` restores the old behaviour); the scoped gate runs change-related unit tests plus 21 named guards and falls
back to the whole corpus on infrastructure changes; `npm run pins` refreshes the mechanical pins and the gate checks them
first; the released-source assertion runs in `gate:full` only; Ask journeys overlap the census (about 96 s saved). A
gate after an infrastructure change still takes about 18 minutes; a gate for an ordinary change has not been timed yet.
Open: background blur has no real-portrait evidence; the engine's one-sentence description still says "candidate".

## MAGIC5 — large photos and the command-line catalogue path (2026-11-14)

**MAGIC5 — large photos, engine Keep on arrival and the command-line catalogue path (2026-11-14).** Ask drafts preview
at screen size and Keep applies at full size, lifting the 3 MP limit (ADR 0106; drafts measured at 12, 24 and 48 MP); an
engine result can be kept when it arrives (ADR 0107); parameterised commands report exact outcomes; `catalogue:prepare`,
`catalogue:tone` (`correctPhotoTone`, ADR 0108) and the cutout stage run a product catalogue unattended behind one
conductor (ADR 0109); `automation:agent-preflight` and `automation-agent-kit/AGENT_RULES.md` let Codex or the
Antigravity CLI drive the batch path; AGENTS.md rewritten to 14 kB. Eight lanes were merged before one gate and it came
back red in every group; an integration lane repaired it: Keep with saved project context (a commit tail had become
asynchronous), Ask code loading at cold start, radial symmetry controls evicted into More, the Pro layer list collapsing
at 1280×720, and the conductor rejecting held cutouts. Gate GREEN on the repaired tree: 24,793 unit tests, default
browser 259, Ask and engine 73, census, bundle (entry 280.5, boot 655.5, install-precache 1467.0 of 1510, Agent 358.9 of
375, non-Agent 539.0 of 560 kB gzip). Open: no real photographs in the repo, so every look is judged on procedural
images; the Pro Layers panel shows one row at 1280×720 while a blend-mode note is open; 48 MP recovery is unqualified;
Keep on arrival is checked only against the fake worker; gate after two or three lanes that share a contract, not eight.

## MAGIC6 — Graphite theme and Ask on the stage (2026-11-15)

**MAGIC6 — Graphite theme, Ask on the stage, a real-photo library and six engine features (2026-11-15).** The chrome
is neutral Graphite with a coral signature reserved for Ask (ADR 0112); Ask gives the photo the stage (ADR 0111) and its
suggestions carry live thumbnails; the Pro dock keeps layer room (ADR 0110). A git-ignored library of 279 real
photographs (`tests/fixtures/photos/`) and `npm run photos:judge` (ADR 0113) audit Ask's drafts; a first round of
planner fixes cut added clipping from 612 to 351 on the 1,674 requests both runs completed. A kept Ask look applies to
a set of open photos (ADR 0114). The image engine gained pairing and send estimates (0115), follow-ups that continue
(0116), three candidates (0117), wait and reveal on the photo (0118) and area edits that preserve the rest (0119). One
gate on the combined tree: 2,037 unit files, default and Ask/engine browser suites and bundle green; census red on one
truncated composer hint, shortened and re-run green. Open: the engine refuses whole-photo requests above 4.2 MP; no real
paid engine request has exercised the new features; the engine result bar covers the photo; drafts take 2.6 s at 12–24
MP and 6.3 s above; 351 drafts still add clipping; set apply stops at the 1 GiB session limit; light theme not started.

## MAGIC7 — photo-first start and fast drafts (2026-11-15)

**MAGIC7 — photo-first start, comparing tiles, a clear engine result, large photos and fast drafts (2026-11-15).** The
Project Hub starts with a photo and two local samples (ADR 0120); Ask's starting points show the change as a split tile
with a hover preview on the photo (0121); the engine result row is 42 px with one steering box and a masked partial
preview (0122); whole-photo engine requests scale the outbound copy and composite back at full size, removing the 4.2 MP
refusal (0123); on-device drafts render at screen size with a GPU identity check for Keep (0124; lane-measured first
draft about 80 ms and Keep 180–270 ms at 12–48 MP); on-device Ask answers "already bright enough" instead of staging an
unchanged draft and no longer tints white product backgrounds (0125; nearly-identical drafts 10 of 637 to 1 of 1,312,
unrequested casts 94 to 3). One gate on the combined tree: default and Ask/engine browser suites green and 25,048 unit
tests green; red on the copy contract (cache keys spelled `WxH`), the bundle (the GPU proof chunk now sits behind Ask's
first-use boundary) and the census (the hub's last link scrolls at 1280 × 560, accepted); each fixed and its step re-run
green, the whole gate not re-run. Open: no real paid engine request has exercised any of this; engine Keep blocks the
main thread 0.5–1.2 s on large photos; background blur takes 2.2 s at 24 MP (subject cutout on the CPU); added clipping
is still 19 % of drafts; the Agent on-demand bundle is at 374.7 of 375 kB; quick-fix tiles look alike; one narrow-viewport
engine spec failed once; no guard against module-level constants read across chunks; light theme not started.

## MAGIC8 — load-order guard and fast cutouts (2026-11-15)

**MAGIC8 — load-order guard, per-photo starting tiles, non-blocking engine Keep, mood roll-off and fast cutouts
(2026-11-15).** The gate's bundle step loads every built chunk and fails on a load-order crash; Ask shows three starting
tiles chosen for the photo, with colour-removing looks limited to one (ADR 0126); engine Keep on a large photo no longer
blocks the main thread (0127; lane-measured 0.7–0.85 s at 24 MP, longest task about 40 ms); Cinematic, Moody and Noir roll
off instead of clipping and the photo audit counts visible tonal loss (0128); subject cutouts are cached per document
version and refined on the GPU (0129; background draft about 0.55 s cold at 24 MP). One gate on the combined tree, run
while the next lanes were starting: static checks, 2,052 unit files, Ask/engine browser suite and census green; default
browser suite red on twelve cases of one stale test that clicked a tile no longer always shown (now types the request, 12
of 12 pass); bundle red by 1.3 kB on the 375 kB Ask limit, which is being raised to 450 kB. `gate-green` not moved.
Process changes the same day: lanes run typecheck and their own tests only, the next batch never waits for the gate, and
lanes write no ADR, changelog or pins. Open: Cinematic and Moody read weak on high-range photos; local Keep above 24 MP
takes 1.0–1.35 s; enclosed background is not treated as background; no real paid engine request has exercised any of this.

## MAGIC9 — limits, waits and dialogs (2026-11-15 to 2026-11-16)

**MAGIC9 — limits, waits and dialogs met on real photographs (2026-11-15 to 2026-11-16).** Thirty-five lanes landed on
local main: Ask follow-ups, more everyday phrasings and white-background protection; fast wand, export, sampling and
subject cutouts; opening large photos and a second photo without the memory refusal; tiled Image Size, Flip and Rotate
on 24–50 MP documents; recovery that keeps up with layered work; exact Undo across raster tools; Curves, layer mask and
Free Transform controls; quieter dialogs and notifications; a Layers panel that shows rows; start-up weight cut to
670 kB boot against a 680 kB limit. Decisions are in ADR 0143. Checked on the merged tree: typecheck, lint, docs,
comments, pins, production build, bundle and chunk load. Not yet run on the merged tree: the landing gate and the
browser suites. `gate-green` not moved; nothing pushed. Open: flip and rotate take about 26 s at 24 MP; a 50 MP 2×
enlargement is refused; the brush-speed lane is still being reconciled with the Undo rule; no paid engine check.

## PM2 — project screens, second wave (2026-12-05)

**PM2 — project screens, second wave (2026-12-05).** Eight lanes built 17 of the 21 design cards queued after the
2026-12-03 pivot (cards in `cx/pmqa`, `cx/pmmethod`, `cx/pmhub`, `cx/pmkeys`, `cx/pmerrors`, `cx/pmonboard`; now archived
under `refs/archive/2026-12-05/branches/`). Planned by Fable; built by Fable (held, hub list, resume, storage, Review
keys) and Sonnet (export copy, logo default, Edit Look); integrated by Opus. A held photo is reported as held, not ready
to keep, on the strip, the Review tab and the section heading ([ADR 0193](../adr/0193-a-held-photo-is-reported-as-held.md)).
The hub hides its empty state during a first import, keeps sort, colours and place for the session
([ADR 0194](../adr/0194-session-only-continuity-for-the-projects-list.md)), and offers Archive Project on the card.
Export says what a Look export remembers, carries the audit CSV choice, and names photos a kept-only export leaves out.
The logo scope line counts checked photos past 256, and a detected recurring logo is removed by default on a new Look
([ADR 0195](../adr/0195-detected-recurring-logo-removed-by-default.md)). A run stopped by a closed tab offers Resume,
one missing original no longer blocks the rest, and focus moves between Pause and Resume. The 4 GiB prepared-results
limit is reported as "no room left" instead of an unreadable original. Review has one tab stop per section, focus to the
next card after Keep, H to Hold, Home/End, and inspector J/K/F/B keys that keep Fit across photos. Saved Looks gain
**Edit Look…** and the sample picker a **Find a sample** field. Saved-Look output is unchanged (equivalence entries for
five job files). The landing also repaired a red gate on main: two unclassified tooling tests, a stale folder-scan
contract, four lint errors, a dialog-title test, two byte-identity pins left stale by intended 12-03 changes, and the
first-use closure ceiling (three chunk re-pins: largest closure 1502 → 1461 kB; local-upscale 1505 → ~246 kB).
Proof: lane unit tests, typecheck, pins, and the landing gate. Not proven: no browser walk of the new screens.
Open from this wave: pmhub-2 export receipts, pmmethod-3 sample Inspect, pmkeys-4b export Escape back to Review,
pmerrors-4 worker watchdog (needs a real crash measurement first), pmerrors-1 Free action and the 4 GiB limit re-base
(owner decisions), the "Stopped · Resume" strip label, an Edit Look Save-gate test, per-file Grant Access prompts, and
detaching agent-run (~495 kB) from the project-method closure.

## Harness Phase 1 rejected for qualification

- ⚪ **Harness Phase 1 rejected for qualification.** The isolated rerun hit its $3.50 admission cap with
  131 of 177 photo receipts and 11 terminal planner refusals (6.21%). It exited 2 without a valid score.
  The ledger update in `80c834ec0` retains the diagnostic totals. The benchmark stopped before the blind
  judge could measure improvement between rounds.

## Node 24 bundle qualification

- ✅ **Node 24 bundle qualification** — resolved on 2026-09-12 by AUTOPILOT1's
  production minification and dependency-routing work. The final standalone
  artifact at `99a2d3a0` measures 346.03/351.00 kB for non-Agent on demand, with
  every other byte, shape and precache gate also passing on Node 24.20.0.
  [Final evidence](../../.codex/autopilot1-one-prompt-mode.md#verification-evidence).
  The cleanup round originally reproduced the non-Agent
  aggregate failure on its starting revision: 351.53 kB gzip against 351 kB,
  compared with 351.51 kB after cleanup. Both artifacts passed when measured with
  the installed Node 26 compressor, which did not qualify the required Node 24
  gate.
  [Matched measurements](../../.codex/cleanup-docs-20260912.md#bundle-baseline-investigation).
  The subsequent UI round measured 351.50 kB before its changes and 351.53 kB
  afterward on Node 24.20.0 with unchanged budgets; the aggregate still failed then.
  [UI-round measurements](../../.codex/ux-20260912-editor-experience.md#fresh-baseline-evidence).
  UI round 2 measured 351.52 kB on both its baseline and final executable source
  at the reported precision; that dated result preceded the resolution above.
  [Round 2 measurements](../../.codex/ux2-20260912-workflow-clarity.md#verification-evidence).

## Agent selection-mask resources

- ✅ **Agent selection-mask resources** — resolved by FIX1's native resource
  allocation and exact undo/redo; the repair includes selection-derived pixel
  coverage and refusal without a resource bridge.
  **Status note (2026-09-28):** current execution and Canvas wiring confirm that
  this earlier checkbox was stale. [FIX1 evidence](../../.codex/fix1-20260916-ci-fences-tooling.md).

## Series-intent browser intermittency

- ✅ **Series-intent browser intermittency** — FIX1 traced HUNT1's timeout to a
  late companion route probe overwriting the kept-run status. The guarded writer
  preserves that status and its witness; a regression failed on the original
  source and 72 browser repetitions passed under the reproducing load.
  **Status note (2026-09-28):** the current guard and regression remain present;
  this closes the stale checkbox using [FIX1's recorded evidence](../../.codex/fix1-20260916-ci-fences-tooling.md).

## Agent Run focus handoff `kept-typing`

- ✅ **Agent Run focus handoff `kept-typing`** — UX10 added the persistent
  Review waiting notice and focus-only route to protected plan/proposal decisions.
  **Status note (2026-09-19):** closed by UX10; its full gate and browser evidence
  are recorded in [the UX10 receipt](../../.codex/ux10-agent-experience.md).
