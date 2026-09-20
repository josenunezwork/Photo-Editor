# The AI & Automation workspace

**AI & Automation** is the per-project workspace you reach from the Project Hub. It holds five
related workflows, and they are deliberately not the same thing:

| Lane | What it does | Does it edit anything? |
| --- | --- | --- |
| **AI Treatment** (including **Batch Treatment**) | Plans one bounded whole-image treatment, tests it on one disposable copy, then queues new PNG copies for every target | Only after you approve; it writes **new copies**, never your originals |
| **Full Project Request** (Project Intent) | Plans and reviews a broad project request | **No.** Planning only, always |
| **Mark Regions Locally** (Local Region Treatment) | You mark exact rectangles on one photo and choose Content-Aware Fill, Opaque Cover, or Regional Blur | Produces one new flattened PNG per photo, which you download |
| **Adaptive Batch Treatment** | A provider-free local writer whose only operation is active-layer opacity, plus one transparent PNG export per target | Only after you approve; new browser downloads |
| **Reusable recipe** | The deterministic recipe lane, queued to **Jobs** | Only after you queue it |

This chapter covers the first four plus Project Intent. The fifth — recipes, parameters, variant
queues, batches, and the **Jobs** ledger — is
[Automation, recipes, and batches](automation-recipes.md), which this chapter defers to for
everything about durable jobs.

---

## Read this before you use it for privacy

This workspace carries the app's most consequential warnings. They are quoted here exactly as the
app words them, because paraphrasing them softens them.

### Regional Blur is not redaction

The **Choose Local Treatment** fieldset in Local Region Treatment carries a permanent, danger-styled
warning above the three options, not a tooltip and not a first-run notice:

> Regional Blur is cosmetic only, not redaction: details can remain recognizable or recoverable. Use
> Opaque Cover for sensitive information.

The **Regional Blur** radio option is itself labelled **Regional Blur — cosmetic only, not
redaction**, is described by that warning through `aria-describedby`, and the explanatory line under
the fieldset repeats it when Regional Blur is the current choice:

> Fixed full-resolution Gaussian blur is cosmetic only, not secure redaction: details can remain
> recognizable or recoverable. Use Opaque Cover for sensitive information, then review the exact PNG.

The same sentence appears in two further places: the **Regional Blur May Fit** advisory that a
recognised local goal can raise in the AI Treatment composer, and the **Choose a Regional
Treatment** capability-gap card. Inside the data model, the blur's own treatment descriptor records
`privacyClass: 'cosmetic-only-not-redaction'`, and that literal string is part of what a Regional
Blur receipt is validated against.

**If you are blurring a face, a licence plate, a screen, a badge, or a document to protect someone,
choose Opaque Cover instead.** Opaque Cover is described as making *"Selected output pixels become
exact black at full opacity in a new flattened PNG copy"* — and even that line adds *"This covers
pixels only; it does not delete the original."*

### A person marks the regions; nothing marks them for you

The treatment radio group starts with nothing selected, and the fieldset says so:

> Choose one before previewing. This is a human decision; no model or provider can select it.

If you try to preview before choosing, the blocked button explains itself with **Choose a local
treatment before previewing.** Every assistive path in this lane is explicitly non-authoritative:

- The local goal advisory adds *"A local goal advisory is local advice only; choose yourself."*
- A suggested region carried in from Agent Run is *"display-only advice, not a selection, mask,
  treatment, approval, or execution authority."*
- **Optional Region Suggestions** *"never adds, previews, or executes a cleanup itself."*
- A local segmentation candidate *"cannot select a treatment, approve a result, or send imagery to a
  provider."*
- Reused geometry from a previous photo is *"percentage-position drafts, not semantic localization
  for this photo."*

### Do not send sensitive imagery to the planner

Every provider-planning consent control in this workspace shows the same disclosure before the
checkbox:

> GIMPshop Web does not persist raw provider material locally. Google project logging, retention,
> account terms, and abuse monitoring remain outside app control. On unpaid quota, content may be
> used to improve Google products, so do not send sensitive imagery.

The Optional Region Suggestions consent adds the specifics: the only user content sent is *"exactly
the displayed low-resolution PNG and exact query"*, and *"The browser never receives the API key;
the local companion authenticates separately."* This provider disclosure is separate from Cloud
backup: consenting to planning neither enables backup nor uploads the project archive.

### Cancelling does not un-send

While a planning request is in flight, the workspace footer reads *"Planning is active. Use the
visible cancel action before leaving; content already sent cannot be retracted."* **Cancel Planning**
*"stops local waiting, cannot retract content already sent to Google, and never retries
automatically."* The same is true of an optional region-suggestion request.

### A download request is not a saved file

Every output in this workspace leaves through the ordinary browser download path. After you press
**Download Approved Copy** the lane says *"Download requested. Keep this reviewed copy open until
you confirm it saved."* and waits for you to press **Confirmed Saved — Next Photo**. Confirming is
your assertion, not the app's.

### Adaptive Project Analysis can reveal more than one photo does

When **Full Project Request** switches to contact sheets, it warns before consent:

> These lower-resolution sheets can reveal cross-image relationships. Review that privacy impact
> before consenting. This is one current local selection, not a watched folder or an all-project
> scan.

---

## Opening the workspace

1. Open the Project Hub — **Window ▸ Project Hub**, or **Cmd/Ctrl+Shift+P**.
2. Open a saved project that has at least one document.
3. In the **Documents** header row, choose the **AI & Automation** button (accessible name *Open AI
   and automation for this project*). Its tooltip reads *Choose an AI treatment, planning-only
   project request, local region treatment, or reusable recipe*.

The button only appears when the project has documents, and it is disabled while bulk ingest is
still running, with the reason **Finish adding files before automating this project.** — the
workspace snapshots your document list, so it stays shut until that list has settled.

The dialog is titled **Automate Project**, and it announces on open:

> Batch Treatment is the primary guided workflow. Freeze a local scope, review a plan, test one
> photo, then approve new copies.

There is no dedicated keyboard shortcut for this workspace; reach it through the Hub. Agent Run
does not open it: a spatial goal in Agent Run pauses that run in place into the same
[Local Region Treatment](#mark-regions-locally--local-region-treatment) lane (see
[When a goal needs a region](agent-run.md#when-a-goal-needs-a-region)), and nothing about that
pause enters this dialog.

### Closing it

**Close** is disabled while anything irreversible is pending — an enqueue, a canary, a planning
request, or a local preview being prepared. The footer always states the current reason, for
example *"Wait for the disposable canary to finish before closing this workspace."* If local region
work is merely unsaved rather than in flight, closing asks first, through a **Discard Local Work?**
dialog offering **Keep Editing** or **Discard Local Work**.

---

## AI Treatment

AI Treatment is the workspace's landing lane. Its promise, stated on the first screen, is:

> Start with the outcome you want. GIMPshop Web shows the complete plan before you explicitly run
> one disposable local canary, then waits for approval before exporting project copies.

### What your build gets

The composer is gated on `import.meta.env.DEV`, so what you see depends on the build:

| Build | First screen | Can it plan? |
| --- | --- | --- |
| Local development (`npm run dev`) | **What result do you want?** — Batch Treatment, the two approach cards, Full Project Request, Mark Regions Locally | Yes, through the **Local Gemini companion** |
| Static / hosted / installed | **Run an Imported Treatment Plan** | No. Import a validated plan; the screen states it *"never contains a companion endpoint, provider key, or remote-planning form"* |

Both builds run the canary and the approval locally, and both keep **Mark Regions Locally**, **Use a
Recipe Instead**, and **Full Project Request** available as links at the foot of the screen.

The development planner runs through a same-device companion rather than the browser. Where it is
available, the connection card explains the setup: run `npm run automation:ai-companion` *"in a
local terminal, then use Check Connection. Keep provider credentials outside the browser."*

### Batch Treatment: the guided path

In a development build the highlighted card is **Batch Treatment**, whose button is **Start Batch
Treatment**. It opens **Batch Treatment Scope**, headed *AI Treatment*, which freezes a target set by
local rules:

> Create a one-time local Batch Treatment mission from images currently in this Library project, not
> a watched folder. Manual matching makes zero provider requests.
>
> Originals are never overwritten. Later approval creates new PNG copies through browser download
> requests.

You type a goal into **What should this bounded treatment do?** — *"Use a concrete treatment goal.
Manual matching below is app-owned and makes zero provider calls."* — then narrow with the **Local
Match Rules** fieldset: **Flag** (**Picked**, **Rejected**, **Unflagged**), **At least rating**,
**Orientation** (**Landscape**, **Portrait**), **Source kind** (**Original file**, **Local
snapshot**), **Title contains**, **Match Priority** (**Project order**, **Highest rating first**,
**Newest added first**), and **Maximum matches**. A **Current Local Rules** section reads the active
rules back, with **Reset All Local Rules** to clear them. The footer button reads **Freeze n
Targets**.

A frozen scope is then read-only in the composer, which says: *"This exact target set and test photo
are frozen. Edit Scope reopens local matching; confirm a new scope to freeze it again."* A progress
rail titled **Batch Treatment** runs across the top with four steps — **Scope**, **Plan**, **Test &
Review**, **Run**. It is presentation only.

Some rules of the matching screen:

- It is a one-time local view of images already in the current Library project. It does not watch
  a folder, open original files, start a job, or contact a provider.
- The local matcher downloads on its first successful use and is then available offline from the
  browser's runtime cache. If you are offline before you have opened it once, AI Treatment stays
  open and offers **Try Batch Treatment Again** or **Back to AI Treatment**; that failed load freezes
  no scope, contacts no provider, and changes no document or job.
- Matching can inspect a project with more than 1,000 images, but the frozen selection and the
  later queued batch can contain no more than **1,000 targets**. If more match, narrow the rules or
  set **Maximum matches** to 1,000 or fewer.
- The selected-photo review shows 25 targets at a time and can search the selected set by local
  title; the current Test Photo stays named above the page. Select one previewable matched image
  as the **Test Photo** before you confirm. Confirming freezes both the exact set and the Test
  Photo; **Reset All Local Rules** returns to an unrestricted match and asks you to choose the Test
  Photo again.
- After the freeze, **Photos to Process** and **Test Photo** are shown in 50-row pages rather than
  mounting the whole project; each list announces its visible range and page. This keeps goal
  typing responsive on the largest admitted scope without changing the frozen targets or the
  approval boundary.
- **Match Priority** is only a membership aid when **Maximum matches** is set — **Highest rating
  first** with a maximum of 20 selects the top 20 matching images — and after confirmation the batch
  still processes in the current project order.
- A thumbnail is accepted only as a bounded local PNG, JPEG, or WebP data URL; a URL-looking value
  in imported or damaged Library metadata is treated as unavailable rather than loaded.

The confirmed Test Photo has two deliberately separate later uses. Its bounded preview, together
with the separately reviewed goal, can be the sole provider planning content only after you inspect
it and give separate consent; its local source is what the disposable local canary uses. The
remaining selected images are not sent for planning.

#### Gemini Rule Helper (local development only)

In a local development build, **Gemini Rule Helper** can interpret one short metadata-matching
sentence. Review the exact normalized sentence shown in the helper, check its consent box, then
choose **Interpret Local Rule**. One attempt can make up to two bounded remote requests if one
correction is needed, and it sends only the sentence you reviewed — no project membership, image,
thumbnail, title, path, or other project metadata is attached.

If a supported metadata interpretation comes back, the app strictly revalidates the proposed local
rule and shows every predicate, ordering choice, and maximum. Choose **Replace Local Match Rules** to
apply it; until then it changes nothing. Visual or subject-matter criteria stop for human review,
unsupported criteria create no rule, and a failed or cancelled attempt never auto-selects photos,
starts a treatment, or retries.

#### Batch Treatment Scope provenance

Behind an unchanged AI Treatment review, the frozen scope can travel with the durable local **Jobs**
plan as **Batch Treatment Scope** provenance: the exact local criteria, a correlation-only
fingerprint, the selected project-order ids and count, and the previewable Test Photo. It is
retained only while that exact target order remains unchanged and the Test Photo is the sole
approved canary — if you review 20 matching photos and choose the third as the Test Photo, the scope
survives only while the final rollout still contains those same 20 photos in project order with the
third as the approved canary. Changing the rollout set, using a project teaching image, choosing
another Test Photo, importing a plan, or arriving through a Project Intent handoff omits the
provenance instead of carrying an outdated correlation. The plan attachments, reviewed recipe,
source witnesses, and canary evidence — not the scope — remain the authority to run work; after a
job is stored it never re-runs matching to choose targets.

The scope is checked before permission, after the current project reload, and inside the local
canary session, and persists only in this device's local Jobs plan. It is never sent to the
companion, a provider, hosted or upload services, logs, the clipboard, CSV, a Planning Receipt, or
the terminal Jobs report. If a scope-bearing plan is too large to queue (the plan limit is 256 KiB),
reduce the reviewed target set. How Jobs displays it is described in
[Automation recipes](automation-recipes.md#model-activity-and-batch-treatment-scope).

### Choosing an approach

Two cards form a radio group labelled *AI treatment approach*:

- **Describe the Outcome** — *"No Before/After images are required. Describe the finished result in
  your own words; GIMPshop Web plans compatible steps and flags anything it cannot run safely."*
- **Match a Before & After** — *"Show the result you want. GIMPshop Web transfers compatible color
  and tone treatment, not subjects or composition."* You supply an **Original** and a **Desired
  Result**, either as uploads (*PNG, JPEG, or WebP · up to 20 MiB*) or by picking two distinct
  previewable images already in the project.

**Continue** moves to the composer. **Change Approach** returns.

### The composer

The composer's fields, in order:

- **Supported scope** — a fixed statement of what a single treatment may contain: *"safe whole-image
  photo adjustments, one audited frozen Vivid, Matte Fade, or Sepia look, an optional pre-treatment
  resize, and fixed text on compatible canvases, then export flattened PNG copies"*, and *"Subject or
  composition replacement and selections are not supported."*
- **What should change?** (or **Optional Goal** in Before & After mode) — free text. In Describe the
  Outcome mode a **Cleanup Request Starters** card offers three editable sentences — **Result**
  (*"Apply the supported Dehaze and Denoise actions for a cleaner whole-image result."*),
  **Constraints** (*"Use only supported whole-image photo actions; do not add a look, resize, or
  text layer."*), and **Order** (*"First apply Dehaze, then Denoise, then export the PNG copy."*) —
  with **Add This Result**, **Add These Constraints**, and **Add This Order** buttons. Nothing is
  sent when you add one: *"Review the exact editable sentence before adding it. Nothing is sent."*
  Adding only updates the draft; it never prepares a preview, runs a canary, edits the project, or
  queues Jobs. A changed draft revokes one-attempt consent and follows the normal material-goal
  reset while preserving already-prepared exact preview bytes; the app adds no exact duplicate and
  never truncates a fragment that would exceed the request limit. Review the exact preview again
  and grant fresh consent before planning.
- **Photos to Process** — the rollout set, in project order, with **All Eligible**; the first screen
  states how many photos are selected. *"Project teaching images are excluded automatically."* A
  status line reports `N project teaching images · M rollout targets` — two project teaching images
  normally mean two fewer rollout targets — and teaching images can never become the Test Photo or
  enter the approved job. An uploaded example removes no project image from rollout. If the
  teaching choices leave zero rollout targets, planning is unavailable until you choose different
  teaching images or add another runnable project image.
- **Test Photo** — one radio choice out of the selected photos, paged when the list is long. Its
  exact saved low-resolution preview is what may be reviewed and consented to (the preflight calls
  it the **Planning Preview**). An item without a saved preview can still be batch-eligible but
  cannot be the Test Photo until local preview bytes exist.
- **Planning Quality** (development builds, collapsed) — **Fast Plan (Default, Lower Cost)** or
  **Detailed Plan (Best for subtle matching or complex goals)**, each showing its **Model**,
  **Thinking**, **Provider rounds**, and **Output-token cap per round**. Fast is
  `gemini-3.5-flash-lite` with minimal thinking, `AUTO` tool choice, a 2,048-token output budget,
  and at most three rounds; Detailed — offered only when the companion reports it available — is
  `gemini-3.6-flash` with medium thinking, `AUTO`, an 8,192-token budget, and at most six rounds.
  Your selection is a hard budget: there is no fallback or automatic escalation. The card states
  the boundary: *"This changes the plan only; it never bypasses the disposable canary."*

A **Next Step** card appears when a required field is missing; its button only moves focus to the
named field. No work starts from it.

Exact-source browser read access may prompt only when you explicitly run the disposable local
canary or an approved batch, and it may not prompt again if access was already granted. That read
permission stays local.

**Treatment v3 grammar.** A treatment runs in one fixed order: optional resize, safe photo actions,
an optional exact audited Vivid / Matte Fade / Sepia look, fixed text, then a fixed PNG export. Text
in v3 requires the leading resize; a v2 no-resize text plan works only for same-size
snapshot-backed selections, and handle-backed or mixed-size text targets need the resize. Text
positions must be exact in-bounds integers, and intentional non-blank whitespace is preserved.
Handle-backed sources are rechecked with a local SHA-256 exact-byte witness before use; older
metadata-only handle jobs fail closed. Slow work and the post-encode download are lease-fenced, and a
stopped or interrupted job is never replayed automatically — review it and start a new job.

### What Gemini sees, and consenting

Before you can consent you must look at exactly what would be sent. **Show What Gemini Sees**
prepares the low-resolution, grid-painted previews locally — *"The grid is painted into each image;
it is never recreated with CSS. Preparing a preview does not contact Gemini."*

A **Gemini Request Preflight** table then itemises **Selected route**, **Exact previews**,
**Planning Preview**, **Canary and exports**, **Consent and transfer**, and **Provider boundary**,
with **Review Exact Previews** to jump back.

The consent checkbox is one bounded attempt, not one network round: *"Start one … planning attempt
with up to n Google provider requests."* Its policy line adds that *"Provider corrections stay
within this attempt; they are not automatic retries. Provider charges may apply. Original project
files and Library history remain on this device; the key is not exposed to browser code."*

The submit button is **Send to Gemini & Review Plan**, and an adjacent live region lists whatever
still blocks it.

### Reviewing the plan

The plan screen is headed **Treatment Plan Ready** and identifies its provenance — **Planned by
Local Gemini companion**, **Imported validated recipe**, or **Project Intent Handoff**. It shows the
goal, the ordered steps, a **Planner Details** disclosure with provider and model labels, and a
**Review Decision** section whose boundary reads:

> Review the complete treatment steps above. Running one disposable canary is a separate local
> action; it does not contact Gemini, approve the plan, or queue the rollout.

The **Review Decision** prompt asks: *"Does this plan match the requested result, constraints, and
step order?"* Where a prior plan exists, **Plan Changes** shows what differs against that baseline.

Available actions: **Run 1 Disposable Local Canary**, **Download Plan JSON**, **Import Another Gemini
Plan**, and — where the plan came from a live attempt — **Revise Request**, which *"stayed local. It
sent nothing, ran no canary, and changed neither the editor, Library, nor Jobs."* Revise Request
restores the draft and exact previews (*"Draft restored. Update the request, then review the exact
previews and confirm fresh consent before sending again."*), revokes the current plan, canary, and
approval authority, keeps only a local comparison baseline, and requires fresh one-attempt consent
before sending again. Until a new attempt, the previous audit is collapsed as **Previous Attempt
Activity** with *"This plan was discarded. Nothing ran locally."*; a later valid plan can show
**Plan Changes** against that baseline. Imported plans use the replacement/import controls instead.

**Import Another Gemini Plan** brings in another valid plan for local **Plan Changes** review. It
compares safe counts and labels only and never approves or runs work; a valid reimport always
starts a fresh review and revokes earlier canary evidence, even when the plan is identical, so a
fresh disposable canary is required before any later approval.

**Model Activity** stays collapsible throughout, and states plainly: *"Remote Planning only. Hidden
reasoning and raw provider output are not recorded or shown."* It shows only the reported
route/model, bounded stage and round, elapsed time and "up to"/"max" ceilings, and a sanitized
validated receipt; imported and legacy plans omit that receipt. Provider corrections stay within
the attempt: one structurally safe but invalid proposal may receive exactly one validation-only
correction if a round remains, and a first response that is prose with no function call may use a
remaining round for a fixed submit-only instruction — the app never replays the provider's prose.
Unsafe, unknown, oversized, authority-bearing, secret-bearing, binary-like, or mixed-error input is
rejected rather than corrected.

#### Gemini Request Preflight

Before **Send to Gemini & Review Plan**, the preflight shows the route you selected — not an
automatic recommendation — with its exact configured model, thinking level, provider-round ceiling,
and per-round output-token cap. It also summarizes the exact prepared image roles and count, the
Planning Preview target, the local rollout count, and the boundary of a separate local canary before
approval and one local render/export attempt per selected target afterwards (each attempt produces
one new flattened PNG only when it succeeds; it can skip or fail, and originals stay unchanged). Its
preview jump returns you to the exact gridded images and their transfer state. The preflight itself
is local: it does not contact Gemini, consume consent, or guarantee provider cost, timing, image
quality, or that a plan will be accepted. **Check Connection** and **Recheck Connection** likewise
refresh local readiness only, without contacting a provider or discarding your goal, chosen target,
prepared preview, or consent.

#### Planning Receipt

For an eligible local-companion treatment plan, a **Planning Receipt** can be copied or downloaded
as soon as the plan is ready, again during canary review before approval, and — after you queue
the reviewed plan — from **Jobs**. It is labelled **Unverified Reported Planner** and is a local
correlation handoff, not a billing record, a provider attestation, or permission to queue, retry,
or run work. It includes only the reported route/model/role and safe planning activity; actual
usage, goals, prompts, images, provider output, credentials, and project/job/target identity are
not included. Imported and legacy plans have no receipt. In Jobs, **Acknowledge Alert** on a
needs-attention job clears that acknowledgement without changing the job's status, warnings,
reports, target-results CSV, receipts, or artifacts, and the record stays in **History**.

### The canary

**Applying Disposable Canary** cannot be cancelled — *"The disposable canary is finishing and cannot
be canceled. The remaining n targets are held."* — and **Review Disposable Canary** then shows
**Canary · Before → Result** side by side, plus the goal and the mutation steps. In Before & After
mode, review **Original → Desired Result** separately from **Canary Before → Canary Result** —
the first is what you asked for, the second is what the recipe actually did.

Its scope is stated so you do not over-read it:

> This canary proves the exact recipe on one representative target, not identical appearance across
> heterogeneous targets. Remaining targets reuse the same reviewed steps; review the reports after
> rollout.

From here: **Adjust Goal**, **Discard Treatment**, **Download Plan JSON**, or **Approve & Queue n
Targets**. Approval revalidates the plan against the current project and refuses a stale review with
**Run a fresh disposable local canary before approval.** After approval the closing note is
explicit: *"The canary was discarded, so it is safely rerun with the approved target subset. The
queued job attempts one flattened PNG copy per target; originals remain unchanged."*

### Capability gaps

When a request needs something outside the safe envelope, a yellow **Use a Compatible Treatment**
card explains:

> This request needs target, selection, or UI-sensitive tools outside safe project replay. Narrow it
> to a safe whole-image treatment that may combine one audited Vivid, Matte Fade, or Sepia look,
> optional resize, and fixed text on compatible canvases.

If the gap is *regional*, the card is titled **Choose a Regional Treatment** instead, leads with
**Mark Regions Locally**, and carries the redaction warning quoted at the top of this chapter.
Either card also offers **Revise Goal**, **Use a Whole-Image Recipe Instead**, and — from a Fast
Plan — **Try Detailed Plan**.

Why a regional request stops here: the `A1`–`F6` planning grid is deliberately not a selection
tool. It is a reduced, model-only view of one representative target, so its coordinates cannot
safely select full-resolution pixels or be copied to other images with different crops,
orientations, layouts, or sources. A generic capability gap is not treated as a coordinate request.

When **Describe the Outcome** recognizes a high-confidence supported local goal it can show a fixed
advisory badge for **Content-Aware Fill**, **Opaque Cover**, or **Regional Blur** — or no
recommendation for a mixed, ambiguous, or unsupported request. The strict local classifier may only
recommend; it never selects a treatment, does not repeat, store, or change your request, consumes
no consent, opens no provider connection, and changes no later provider payload. Unsupported and
ambiguous wording fails closed with no recommendation.

### After approval

The workspace switches to **Batch Treatment Submitted** (or **Existing Batch Treatment Found** when
your request matched a job already stored), shows a read-only **Current Batch Treatment** status
block, and a **What Happens Next** section. A **Technical Details** disclosure exposes the **Job
ID** only: *"Internal dedupe and plan-correlation markers stay hidden."*

The receipt means the job was **stored**, not that it finished. Pause, resume, cancel, recovery, and
the final report all live in **Jobs** — see [Automation, recipes, and batches](automation-recipes.md).
**Plan Another Treatment** starts over; **View Jobs** opens the ledger.

### The measured readings beside an outcome

A finished job can carry a second, purely descriptive record: for each target the batch touched,
what the pixels did between the committed state before the recipe ran and the committed state
after. Eight deterministic checks compute it on this device from numbers the run already held —
clipped highlights and shadows, the grey-world white-balance ratio, the highlight-to-shadow zone
spread, chromatic pixels pinned at a gamut edge, emptied tone-histogram bins, and mean perceptual
change. Nothing is sent anywhere and no provider sees any of it.

Read it as a description of movement, never as a verdict:

- **It changes nothing.** A reading cannot fail a job, mark it as needing attention, retry it, undo
  it, put a target back, or reorder the ledger. The job's own outcome sentence and its verification
  badge are exactly what they were before these readings existed, and the disclosure sits beside
  them rather than in front of them.
- **A check that could not be measured says so**, and never reads as clean — the standing failure
  mode of any measurement surface is silence that looks like approval.
- **The digest leads with what is unsure.** Targets whose evidence is incomplete are listed first,
  then the ones carrying findings, then the rest; at most eight target rows are shown with an exact
  count of any overflow.
- **None of it grants anything.** The record carries no authority of any kind, and it cannot
  reconstitute a consent, a grant, or a choice you made earlier.

The same eight checks also speak on the editor canvas, where they describe a single hand edit rather
than a batch — see **Guard** in
[Using GIMPshop Web with assistive technology](accessibility.md#agent-run-with-assistive-technology),
which documents the whole surface, keyboard first. Guard appears only in a session where you have
explicitly chosen the on-device planner as the Agent Run source and still have that choice; it is
never inferred from a missing key, an absent companion, or a default, and a provider seat never
shows it.

---

## Full Project Request — planning only, always

**Full Project Request** (called **Project Intent** in its plan format and its receipts) is reached
from the AI Treatment first screen, under *Need a broader plan?*:

> Plan and review a broad project request. It does not execute or edit anything.

Its own header repeats the boundary and extends it:

> Create and review a broad project plan. Nothing was edited. Future execution requires a separate
> current-state, schema, consent, and canary review.

That is the whole point of the lane. It has no bridge to the editor, no canary, no **Jobs** entry,
and no proposal execution. The disclosure block above the consent checkbox says it in one line:
*"Planning only: this cannot execute, create Jobs, or authorize a canary."*

Leaving a local Project Intent draft, plan, comparison, or reviewer work asks for an explicit
discard decision. **Back** keeps the local review mounted; discard removes only that local planning
state and still cannot edit, queue, or authorize work.

In a static or hosted build the lane is titled **Review an Existing Project Intent Plan** and offers
only **Import Plan JSON** — *"This static build reviews portable Project Intent Plan JSON only. It
has no provider endpoint, provider key, or plan-creation controls."*

### Making a plan (development builds)

1. Type into **What do you want across this project?** (placeholder: *Describe the outcome,
   constraints, priority, and what needs review.*).
2. Select targets, and pick one **Representative planning target** from those that have a local
   thumbnail.
3. **Show What Gemini Sees** prepares the exact painted `A1`–`F6` grid locally. Small Library
   previews are enlarged locally before grid painting so every cell is at least 48 px — a 160 × 100
   thumbnail becomes 461 × 288 while retaining the full frame — which makes the overlay more
   readable but cannot restore absent detail. If the required 288 px short edge cannot fit the
   image budget or maximum edge, preparation stops safely.
4. Read the disclosure: *"Stays local: project and document titles and IDs, versions, filenames,
   paths, and every other thumbnail or image."* What does go to Google, with a ready companion, is
   the typed goal, that displayed preview, the selected-target count, the frozen compact index of
   all 19 safe capabilities, and bounded tool schemas. The same-device loopback companion
   additionally receives the project identity/version plus representative and ordered-target
   identity/version witnesses, only to validate and compile the plan locally; it does not forward
   those witnesses to Google. The frozen disclosure shown in the workspace *is* the instruction the
   route uses; its neutral, structure-only `batchRecipe` example must not be copied unless your goal
   independently calls for it, and the disclosure fails safely rather than truncating a contract if
   its 16 KiB limit would be exceeded (the exact schemas and wrapper rules are in
   [Automation and LLM Tooling](../AUTOMATION.md#full-project-request-planning-only)).
5. Tick the consent checkbox — *"I allow one Local Gemini planning attempt. The selected route is
   frozen for this consent. Google receives only the items listed in the preflight. Provider charges
   may apply."*
6. Choose **Create Planning-Only Plan**.

An unsafe goal is refused before consent, and is not sent: *"This stays local and was not sent.
GIMPshop Web does not redact planning goals; remove it before provider consent."*

### Adaptive Project Analysis

With 13 or more previewable selected targets, the preview section changes from **What Gemini Sees**
to **Adaptive Project Analysis**: *"For this larger selection, GIMPshop Web samples bounded local
thumbnails into one or two low-resolution contact sheets. Preparing them does not contact Gemini."*

At most two 6 × 6 sheets are built from at most 72 candidates, with the representative pinned first,
and the counts are shown exactly: *"Sampled local overview: n included of m selected; k omitted."*
**Show Local Sample Roster** maps the opaque position tokens (such as `S1-A1`) back to local titles,
for your review only; no title, id, path, EXIF, file handle, original, non-sampled thumbnail, or
whole project is sent.

The overview call receives the displayed goal, the visible sample count, the exact displayed
contact sheets, and a strict read-only visual-analysis schema — not the selected-target count, the
capability index, or the planning schema. Gemini may accept the overview or request one to six
opaque positions for closer review. When it accepts, a newly constructed planning responder in that
same consented attempt receives the same sheets again together with the selected-target count,
capability index, and bounded planning schema. A request for details instead ends that attempt.

If the planner asks to look closer, you do not get an automatic upload. A **Detail Review Required**
panel appears — *"These exact requested detail derivatives require a fresh consent before a separate
reviewed-details request. The overview will be sent again with these displayed details."* The app
creates and shows only the exact bounded local thumbnail derivatives for the requested positions —
it does not read an original, ask for file permission, or send a second request by itself — and the
reviewed-details request is stateless: it includes the displayed overview sheets and those displayed
derivatives, nothing more.

### Reading the plan

A finished plan opens with **Planning-only review** and a count of current targets, then:

- **Replayable Batch** — targets, editable or mutation steps, exports, operator notes (content
  omitted), and the canary classification, with the serialized plan behind **Technical Details**.
- **Proposal Review** — one-time and planning-only proposal counts, plus canary classifications
  (*required*, *unsupported*, *not applicable*).
- **Review Lanes** — **One-Time Review**, **Planning-Only Capabilities**, and **Capability Gaps**
  (*None identified.* when there are none).
- **Revise Current Plan**, which stages one revision against a retained **Current Baseline** marked
  **Stored Locally** / **Review Only** / **Unverified Proposal**, with **Stage Revised Plan for
  Comparison** and **Return to Current Plan**.

Every requested outcome must be assigned to the replayable batch, a one-off action, or a capability
gap. The direct replayable recipe has no parameter tokens, permits at most 64 steps and 16 tags, and
requires one exact form for every step; only the 22 batch-safe photo actions are admitted. In
Project Intent V1, Content-Aware Fill, Match Color To Below, and Extract Palette must be capability
gaps — V1 has no durable per-target selection or compatible-layer evidence, and Extract Palette
changes shared workspace swatches — and the compiler and the imported-plan parser enforce this
rather than treating those three as a reviewable batch. **Start Over** asks for confirmation before
clearing the local plan and review/handoff state, and changes no project document.

The plan is tied to the current project, ordered target set, target revisions, and representative.
Editing the goal, changing the representative or its thumbnail, importing a plan, or starting over
cancels and fences active planning, clears consent, and prevents a late result from being used.
Changing the target selection keeps the prepared grid but changes the provider-visible
selected-target count, so it invalidates the plan and requires fresh consent. During active
planning the dialog blocks its X button, Escape, outside dismissal, footer **Close**, and **Back**;
**Cancel Planning** is the explicit recovery path (it cannot retract content already sent), and
normal dismissal resumes when planning is idle.

#### Reviewer Annotations

Mark each review item **Unreviewed**, **Agree**, **Disagree**, or **Defer**, with an optional local
note of up to 256 UTF-8 bytes; an unsafe note is rejected with fixed recovery guidance rather than
silently changed. Annotations are advisory — they do not change the plan or approve, authorize,
canary, queue, or execute anything. **Copy Review Summary** and **Download Review Summary** create a
local, privacy-safe Markdown handoff that records its source as a **local companion proposal** or an
**imported plan**, plus safe labels, counts, decisions, validated notes, and a correlation-only plan
fingerprint. A local companion proposal was created through the same-device companion, which may
make a separately consented remote request; that source is not verification, approval, provider
authentication, or proof that the proposal was entirely local. The summary excludes model prose,
project/target identifiers, tool arguments, capability-gap text, and operator-note content.

#### Plan Comparison

Importing a second valid Project Intent Plan while reviewing one stages it locally and keeps the
current plan, annotations, and prepared handoff intact. **Plan Comparison** shows safe aggregate
target and lane changes plus allowlisted replayable step changes; it is never provider input,
approval, or execution authority. For an identical candidate choose **Dismiss Comparison**; for a
changed one choose **Keep Current Plan** or **Replace Current Plan**, which revalidates the candidate
and project at that moment and, if still current, replaces the plan, starts fresh **Unreviewed**
annotations, and clears the old handoff, review feedback, and local Model Activity. Nothing is sent,
queued, or run by either action.

**Copy Comparison Summary** and **Download Comparison Summary** create the fixed local Markdown
file `gimpshop-project-plan-comparison.md`, with only the two source labels plus safe aggregate
target, lane, snapshot/metadata, private-review-reference-change, and allowlisted
replayable-step-change signals — no outcomes or prompts, ids or fingerprints, recipe/model/
capability-gap/annotation prose, images, or paths. The comparison is revalidated before copying or
downloading; stale state fails safely and leaves the current plan unchanged.

**Review Candidate Plan** opens a modal labelled **Local Review**, **Unverified Proposal**, and
**Current Plan Unchanged** that identifies a **Local Companion Proposal** or **Imported Plan** and
shows the requested outcome (or the imported-plan fallback), scope totals, allowlisted replayable
steps, and a correlation-only fingerprint. The exact candidate JSON stays out of the page until you
choose **Show Exact Candidate JSON** — read its warning first, because the payload may include
identifiers, model-authored text, arguments, capability-gap prose, and paths already present in the
candidate. **Copy Candidate JSON** revalidates the comparison and writes the canonical bytes to the
clipboard ("Copied locally" means the browser's clipboard-write promise resolved, not that the
operating system persisted it); **Download Candidate JSON** saves the fixed file
`gimpshop-project-intent-candidate.json`. Revealing, copying, closing, or downloading never
replaces the plan, clears annotations, consumes consent, contacts a provider, creates Jobs, runs a
canary, approves work, or changes the editor or Library.

In a development build, the revision can also be sent to Gemini: the task-first screen puts the
revision text first and explains that the retained baseline is stored locally, unverified, and not
approved. A **Local Companion Proposal** may seed the retained request; an **Imported Plan** starts
with an empty revision goal. You then make a fresh representative preview and confirm fresh
one-attempt consent (the same remote-data disclosure as the initial request). Google receives only
the disclosed revision text, the gridded representative, the selected-target count, the capability
index, and bounded schemas; the loopback companion additionally receives the identity/version
witnesses described above and does not forward them. The retained plan and its review artifacts,
titles, filenames, paths, and other images do not leave the device. The revised result is staged in
the same **Plan Comparison**; cancelling, failure, and late or stale results leave the baseline in
place, and a changed project invalidates it. Static and production builds omit the provider
revision but can import and review plans and use the same local review exports.

### Handing a plan to AI Treatment

The **AI Treatment Handoff** card, badged **Local Only** and **Unverified**, is the only bridge out
of this lane:

> Prepare a local handoff for a separate AI Treatment review. Nothing is sent, queued, run, or
> approved. Compatibility is AI Treatment v3 review grammar.

**Prepare Local Handoff** produces a draft that states its lane counts and is marked **Canary
Required**:

> This is not a runnable Gemini Plan. Provider consent, canary evidence, and approval are not
> included or reused. Its fingerprint detects changed bytes only and is not authority. One-time
> review and capability gaps remain review context, not treatment steps.
>
> Only the replayable batch transfers to a fresh AI Treatment review. One-off actions and capability
> gaps stay here. Nothing is sent, run, approved, or queued.

**Review in AI Treatment** then asks **Start a Fresh AI Treatment Review?** before it clears the
current canary, approval, comparison, consent, examples, previews, receipt, and activity. At that
action the app revalidates the handoff against the current project and converts only the compatible
replayable recipe, the exact ordered targets, and the exact representative; its provenance is
neutral local conversion, not a model result. The one-time and planning-only counts are checked
pairwise against the canonical handoff and the current source plan, so mixed lanes stay correctly
identified. In AI Treatment the imported plan is labelled **Project Intent Handoff** and **Local
Only · Unverified Proposal · Fresh Canary Required**, with **Review Excluded Items in Project
Intent** to go back.

**Copy AI Treatment Handoff** and **Download AI Treatment Handoff** produce the fixed file
`gimpshop-project-intent-treatment-handoff.json`. It serializes the complete exact source plan —
plan/project/target ids, recipe metadata, fixed text and operator notes, one-time-action arguments,
capability-gap prose, and any paths already present in the plan — so the visible lane counts are
*not* a privacy-safe projection of that file. It excludes reviewer annotations and is review
material only, never a provider request, consent reuse, canary evidence, approval, Jobs request, or
execution authority.

If the plan is not eligible you are told why: *"This replayable batch is outside AI Treatment v3
review grammar, so it remains review-only and cannot prepare an AI Treatment handoff."*

---

## Mark Regions Locally — Local Region Treatment

This is the lane where you, personally, mark exactly which pixels get treated. It is available in
every build, needs no Before & After example, and makes no provider request of its own:

> Manual treatment and its reviewed result stay local. No Before/After or example images are needed.
> The original and Library project stay unchanged; only a new flattened PNG copy can download.

Reach it from **Mark Regions Locally** — on the AI Treatment first screen (under *Need exact local
cleanup?*), from a **Regional Blur May Fit** / **Content-Aware Fill May Fit** / **Opaque Cover May
Fit** advisory raised by your typed goal, or from a **Choose a Regional Treatment** capability gap.
The lane is headed **Local Region Treatment** and badged **Local Only** / **No Provider Upload** (or
**Manual Treatment Local** / **Optional Consent Required** where optional suggestions exist).

### Working one photo at a time

The header tracks position — *Target n of m*, plus download-request and skipped counts. For each
target:

1. **Load Source Locally** materialises the exact full-resolution source. **Skip Target** moves on
   (with a **Skip This Target?** confirmation once you have work in progress).
2. Three panels appear: **Source**, **Mask**, and **Result**.
3. **Choose Local Treatment** — see below. Nothing is preselected.
4. Mark regions: drag on the **Mask** panel, or press **Add Region** and type **X %**, **Y %**,
   **Width %**, **Height %**. Up to **8** regions, and combined coverage is capped at **50%** of the
   source. The heading reads, for example, `Regions (3/8) · 18.4% coverage`.
5. **Preview Local Result** builds a canonical full-resolution alpha8 mask from your regions and
   applies the chosen treatment in a disposable local document.
6. **Revise Regions** discards the preview; **Approve Result** — only after inspecting the exact
   PNG — then **Download Approved Copy**, then **Confirmed Saved — Next Photo**. On the final
   target the button reads **Confirmed Saved — Finish**, and focus moves to the completion status.

Coordinates you are still typing are not reviewed geometry. Editing a field revokes an earlier
result, and preview stays blocked with **Commit or correct every coordinate field before
previewing.** until every value is valid and committed with Enter or focus loss. A changed project
revision, target, or local source immediately withdraws the approval, download, saved-confirmation,
and draft-reuse actions. **Skip Target** and **Close Local Treatment** confirm before discarding
unapproved regions and results; already requested downloads are unchanged, and closing creates no
resumable job — reopen the lane, reload the source, and review afresh. Inside Agent Run — from
**Mark a region** at the intake, or when a spatial goal pauses a run — the same lane opens as a
pause and its settle control reads **Return to This Run** rather than **Return to AI Treatment**.

Filenames follow the treatment: `…-cleaned.png` for Content-Aware Fill, `…-covered.png` for Opaque
Cover, `…-blurred.png` for Regional Blur.

### The three treatments

| Option | Label in the app | What it does |
| --- | --- | --- |
| Content-Aware Fill | **Content-Aware Fill — reconstruct nearby texture** | *"reconstructs nearby texture in a new flattened PNG copy"* |
| Opaque Cover | **Opaque Cover — paint solid black** | *"Selected output pixels become exact black at full opacity … This covers pixels only; it does not delete the original."* |
| Regional Blur | **Regional Blur — cosmetic only, not redaction** | A fixed sigma-8, 53-tap normalized separable Gaussian in linear premultiplied space with clamped edges. **Not secure redaction.** |

Regional Blur is bounded by a hard source-size limit of **12,582,912 pixels**
(`SPATIAL_REGIONAL_GAUSSIAN_BLUR_MAX_SOURCE_PIXELS`), checked before Regional Blur source readback
or blur-specific GPU allocation. Sources above that fixed contract limit show this actionable notice
before Preview; pressing Preview is refused before transient preparation or mask staging:
**Regional Blur is limited to Sources of 12,582,912 pixels. Content-Aware Fill and Opaque Cover use
a larger shared mask limit; try one of those, or use a smaller copy of this photo.**

Approving a result also produces a downloadable **Review Receipt** — Content-Aware Fill a V1 receipt,
Opaque Cover a V2, Regional Blur the fixed-name `regional-blur.spatial-treatment-receipt.json` (and
`regional-blur-background.spatial-treatment-receipt.json` for the background-mask variant). The lane
states what a receipt is and is not:

> The receipt contains local project/document identifiers and cryptographic binding metadata, but no
> source pixels, mask bytes, paths, prompts, provider output, credentials, or hidden reasoning.

Concretely, the approval and local execution receipt bind the target, the exact local source, the
full-resolution mask, the chosen operation, the reviewed PNG digest, and the operation's exact +1
editor-revision witness, so a later composite cannot silently replace the reviewed result. The
receipts record (where their schema permits) the target display title, project/document identifiers
and materialized-layer label, the handle witness or snapshot source binding, mask dimensions, byte
length, digest, bounds, selected-pixel count, and coverage, operation and binding fingerprints,
approval time and reviewed-result digest, and execution revisions, bounds, output digest, and time.
The V3 receipt also records render precision, sRGB PNG encoding, and the verification basis
`pre-post-full-resolution-composite-png-decoded-rgba8-v1`: for Regional Blur the app decodes the
exact pre-treatment and final full-resolution composite PNGs and compares every RGBA8 channel
outside the canonical mask — decoded one Blob at a time, never as Base64 copies — and only that
verified final Blob can become the reviewed, approved, and downloaded PNG. This is not a comparison
of compressed PNG bytes and does not claim that the selected pixels changed. If a partial local
mutation fails, no result is reviewable until byte-exact original readback confirms rollback. The
receipt download, like the PNG download, is only a browser request, not confirmed persistence.

### Local Segmentation Mask — and the download it triggers

Once the exact Source preview has loaded, a **Local Segmentation Mask** panel appears:

> Runs on this device with the bundled same-origin model. It makes a preview candidate only; it
> cannot select a treatment, approve a result, or send imagery to a provider.

Nothing from this step — source pixels, model inputs, logits, the candidate, or the mask — goes to a
provider. If it cannot make a useful candidate, continue with the manual rectangle workflow.

Choose a **Candidate** — **Subject**, **Background**, **Skin**, or **Experimental Sky Estimate** —
set a **Threshold** between 0.35 and 0.80, and press **Generate Candidate**. The overlay shows the
proposed mask in blue over your exact source; **Use This Mask** is a separate, explicitly human step
that replaces your manual rectangles for the next preview. **Use Manual Regions** goes back.

Two things to know:

- **This is where the big download lives.** The local segmentation model and its LiteRT runtime —
  roughly **26 MB raw for the device-selected runtime plus model**, per [Overview and first run](overview.md) — are deliberately *not* precached at
  install. They are fetched the first time you open Local Region Treatment and cached afterwards.
  This is behind **Local Region Treatment**, **not** the Automation panel. If you install the app,
  go offline, and then open this lane for the first time, it will not load; see
  [Performance, memory, and privacy](performance-and-privacy.md). The model itself is about
  16.4 MB; the shipped LiteRT set contains compat and default runtime pairs and the browser selects
  one, so a device's first use transfers roughly 26 MB raw for the selected loader/runtime plus
  model, while the full static set — both JavaScript loaders and the notice included — is
  35,621,077 bytes (about 35.6 MB). This is local inference, not a provider image request, and not
  a promise that a candidate will be accurate for your image. Model source, SHA-256, and licence
  attribution are in [`src/assets/models/README.md`](../../src/assets/models/README.md).
- **Background candidates are narrower than the others.** Choose **Regional Blur** before accepting
  a Background candidate. Only that accepted Background handle can enter the Regional Blur path: it
  retains the reviewed subject mask and applies its *complement* only for that blur. It cannot
  choose Content-Aware Fill or Opaque Cover — anything else is refused with *"Background inversion
  is available only for reviewed Regional Blur. Choose Regional Blur or use manual regions."* — and
  it never becomes a reusable general selection. The receipt records the stored-subject /
  applied-complement provenance without mask bytes, and that path is still cosmetic blur, still not
  redaction.

**Experimental Sky Estimate** is flagged as what it is: *"a local top-edge heuristic, not a semantic
model class. Review it carefully."* Changing the source, candidate, or threshold discards the
candidate and asks for a fresh one.

### Reusing geometry between photos

After a confirmed download, the next target may offer **Last Approved Region Draft** as dashed
overlays, with **Reuse as Drafts** and **Start Fresh**. This is geometry only:

> Reuse copies editable local drafts only. It does not carry a treatment, preview, approval,
> download, receipt, or provider authority.

The new target still needs its own treatment choice and its own review.

### Optional Region Suggestions (local development only)

**Help Me Locate Regions With Gemini…** is a collapsed disclosure containing **Optional Region
Suggestions**. The panel renders only in a development build with a ready local Gemini companion
and `GIMPSHOP_REGION_SUGGESTIONS=1` — with the Keychain-backed credential wrapper that is
`~/.config/ai-keys/run.zsh env GIMPSHOP_REGION_SUGGESTIONS=1 npm run automation:ai-companion`, and
opening that server sends nothing. It is described as *"This development-only helper can propose up
to four regions; it never adds, previews, or executes a cleanup itself."* Manual cleanup stays
local even when it is available.

The flow is deliberately slow: type into **What should be located?** (1–512 normalized characters),
press **Prepare Suggestion Preview**, look at the exact low-resolution PNG and the exact quoted
query that would be sent, tick the consent box (**Send one displayed preview-and-query request to
Google.**), then **Send One Suggestion Request**. **Discard Preview** and **Cancel Request** are
always present, and after an attempt the only way forward is **Prepare New Preview**. If the goal
you reviewed is a strict recognized local treatment and already-normalized visible text of 1–512
characters, its text can be prefilled into **What should be located?** as a locator hint only — it
chooses no treatment, marks no region, prepares no image, grants no consent, contacts no provider,
approves and executes nothing, and creates no Jobs; generic, unsafe, invalid, and unrecognized goals
leave the field blank. After **Next Photo** the editable query may remain, but the preview, request
binding, consent, and suggestion artifact are reset.

What is sent is exactly the displayed PNG — each edge at most 512 px — and the exact query; no
Before/After pair, full-resolution source or result, local file names or paths, project ids, source
hashes, or Library history. The browser never receives the API key; consent is used when the
request begins, and one 45-second deadline covers the full request including response reading. A
recognized post-dispatch HTTP failure keeps the same fixed recovery while the attempt remains
conservatively *sent or may have been sent*; only the exact busy/rate-limit no-dispatch response
proves the provider was not contacted.

Results arrive as numbered proposals reviewed one at a time — **Proposal 1: …**, with normalized
**X · Y · Width · Height · Area** — and exactly three actions: **Add as Draft**, **Dismiss**,
**Review Next**. Proposals are visible only on the exact PNG that was sent, and **Area** is Width ×
Height in normalized percentage space, not a confidence score or a selected-pixel count. The review
choices are memory-only — they persist nothing and never retry a provider — and only **Add as
Draft** creates an ordinary editable local region; deleting that draft reopens its proposal so you
can add it again. There is no bulk acceptance.

If the helper is not available you get **Check Again**, described as sending *"only a local status
request — no image, query, consent, treatment, region, execution, or job action."* It never retries
automatically and preserves your query: when availability recovers, focus returns to the query;
when it stays unavailable, focus stays on **Check Again**.

An optional **Request Receipt** can be copied or downloaded as the fixed
`gimpshop-region-suggestion-request-receipt.json` correlation handoff. Read its own caveat before
trusting it: *"Portable, unverified correlation evidence only … this receipt does not attest
consent, companion origin, or provider execution."* — nor its requested model. Its preview, query,
provider-id digests, and timestamp can correlate and are not secrets; it omits raw query and image
bytes, coordinates, labels, project/source ids, paths, credentials, provider output, reasoning,
treatment, approval, and Jobs authority, and copying or downloading it is only a browser request.

### Finishing

When the last target is done the lane shows *Local review complete: n download requests · m
skipped.* and a **Return to AI Treatment** button.

---

## Adaptive Batch Treatment

Adaptive Batch Treatment sits behind the reusable-recipe lane. Choose **Use a Recipe Instead** from
AI Treatment to reach the recipe plan (**1. Sources**, **2. Recipe**, **3. Variables**, **Review
Plan**), and the workspace footer then offers **Adaptive Batch Treatment…** beside **Queue
Automation**. **Back to Recipe Plan** returns. It is a provider-free local writer with one
operation:

> Local-only, provider-free active-layer opacity treatment. Originals are preserved; batch outputs
> are new browser downloads. No pixels, project files, Library records, or raw goals leave this
> device.

Its envelope is displayed as a fixed table before you do anything:

| Field | Value |
| --- | --- |
| **Targets** | your reviewed targets · maximum 1,000 |
| **Limits** | 1 local mutation per target · 1 local sample |
| **Operation** | Active-layer opacity only (1–9,999 basis points) |
| **Output** | Transparent PNG, 1×, "-adaptive" suffix |

The sequence is **Configure Local Envelope** → pick a **Bounded target subset** and a **Disposable
canary source** → **Inspect Test Photo Locally** → **Run Disposable Test** → **Approve & Queue**.

The proposal step shows the measured and proposed opacity in basis points and notes *"This test is
transient: it has no export and restores the source tab."* The review step, **Exact Local Canary
Review**, shows before/after previews marked *local memory only*, a preview digest, and the
per-target contract: *"Per target: measure, resolve, record decision before mutation, verify before
export."* Choose **Approve & Queue** only after the test's native revision and postcondition are
shown. **Jobs** then records progress, the per-target decision and verification receipts, and
export metadata — never source or output bytes.

Where an editor runtime is not available the lane says so rather than degrading: **Local disposable
canary is unavailable in this editor context.**

This is a closed writer. It admits no other layer, effect, visibility, mask, or spatial change, and
no arbitrary recipe steps — see the *Adaptive Batch Treatment (Project L local writer)* row of
[docs/CAPABILITY_MATRIX.md](../CAPABILITY_MATRIX.md).

---

## What ships where

| Thing | Availability |
| --- | --- |
| **AI & Automation** workspace, all four lane entries | Every build. Reached from a Project Hub project |
| **Mark Regions Locally** / Local Region Treatment, including its receipts | Every build |
| **Local Segmentation Mask** (Subject / Background / Skin / Experimental Sky Estimate) | Every build; downloads its model and runtime on first use |
| **Adaptive Batch Treatment** | Every build, wherever an editor runtime is available |
| AI Treatment **composer** and **Send to Gemini & Review Plan** | Local development only (`import.meta.env.DEV`). Static and hosted builds show **Run an Imported Treatment Plan** |
| AI Treatment **plan import**, **canary**, **approval**, **queue** | Every build |
| **Full Project Request** plan *creation* | Local development only. Static and hosted builds show **Review an Existing Project Intent Plan** |
| **Full Project Request** plan *import and review* | Every build |
| **Optional Region Suggestions** inside Local Region Treatment | Local development only; the panel is not rendered otherwise |
| **Planning Quality**, **Gemini Request Preflight**, **What Gemini Sees** | Local development only (they describe a provider request) |
| **Gemini Rule Helper** in Batch Treatment Scope, and sending a Project Intent revision to Gemini | Local development only |

Note that Agent Run is a different surface with different availability — it and its keyless
on-device planner ship everywhere. Its Gemini companion is development-only; the separate
`agentic` artifact may offer explicitly selected BYO-key sources. See
[Agent Run](agent-run.md). `docs/CAPABILITY_MATRIX.md` is authoritative if any table here disagrees
with it.

---

## What can go wrong

**The AI & Automation button is greyed out**
Either the project has no documents, or files are still being added: **Finish adding files before
automating this project.** Wait for ingest to settle.

**"This project is no longer available."**
The project was removed while the workspace was open. Close and reopen from the Hub.

**"Open the photo in this project and re-add it so a saved local preview exists before planning."**
Your chosen test photo has no saved low-resolution preview, so there is nothing reviewable to
consent to. **Return to Project** takes you back to fix it.

**"Recheck Connection" / "Connection unavailable"**
The Local Gemini companion is not running. Development builds only; run
`npm run automation:ai-companion` in a terminal. Plan import remains available either way.

**"Local Canary Unavailable"**
The browser session cannot coordinate edits across tabs. You may still send a planning request,
review the plan, and download it — *"A local canary and approval require a browser session that can
coordinate edits across tabs."*

**"Plan Import Needs Your Review"**
An imported plan failed validation. *"Importing a local plan file does not contact Gemini or retry
planning."* Use **Choose Another Plan**.

**"Run a fresh disposable local canary before approval."**
The plan, the review session, or the project changed after the canary ran, so the approval binding
no longer holds. The workspace drops you back to the composer.

**"Choose a Regional Treatment"** / **"Use a Compatible Treatment"**
The request needs something outside safe whole-image replay. The regional variant sends you to
**Mark Regions Locally** — and repeats that Regional Blur is not secure redaction.

**"Choose a local treatment before previewing."** / **"Mark at least one local region before
previewing."**
Nothing is preselected in Local Region Treatment, by design. Choose one of the three, then mark at
least one region.

**"Reduce coverage below 50% before previewing, or clear the authored regions and start again."**
Your regions cover more than half the source. **Clear Authored Regions** resets them.

**"Commit or correct every coordinate field before previewing."**
A coordinate field is still being edited. Press Enter or move focus. The message deliberately never
echoes the value you typed.

**"Local read permission was denied. Retry Load Source Locally or Skip this photo."** / **"This
Source is unavailable. Relink or re-add it, then retry Load Source Locally or Skip this photo."**
The exact local source could not be read. Re-grant or relink it in the Hub.

**"This device cannot prepare this Source at its full resolution. Use a device with sufficient
graphics capability."**
The lane refuses to substitute a GPU-downscaled source. There is no lower-quality fallback and that
is deliberate.

**"This device could not generate a local segmentation candidate. Keep using manual regions or try
again."**
The LiteRT runtime or the model could not run here. Manual rectangles still work.

**"The Source changed. Generate a fresh local candidate before using a mask."**
A candidate is bound to one exact source. Regenerate.

**"Background inversion is available only for reviewed Regional Blur. Choose Regional Blur or use
manual regions."**
A Background candidate cannot authorize Content-Aware Fill or Opaque Cover.

**"Optional region suggestions are unavailable."**
Expected outside a local development build, and whenever the companion is not reachable. Mark and
treat regions manually, or press **Check Again**.

**"The possible region is ambiguous. Mark the exact region locally instead."**
The suggestion could not be resolved to a usable rectangle. Mark it yourself.

**"This replayable batch is outside AI Treatment v3 review grammar…"** / **"This plan has no
replayable batch…"**
The Project Intent plan stays review-only; there is nothing eligible to hand off.

**"This project changed while planning. Review the current project and confirm fresh consent before
another provider attempt."**
Consent is bound to the project state you reviewed. Re-check and re-consent.

**"The prior request was sent or may have been sent. GIMPshop Web cannot retract content already
sent to Google; confirm fresh consent before another provider attempt."**
Exactly what it says. A cancelled request is not an un-sent request.

**"Automation is unavailable because this browser session cannot coordinate edits across tabs…"**
The Web Locks API is missing or the context is insecure, so queueing is refused rather than degraded.
See [Automation, recipes, and batches](automation-recipes.md).

**A job was queued but no files appeared**
Exports are browser download *requests*. Check your browser's download destination and its "ask
where to save" setting, then read the report in **Jobs**.

---

## Related chapters and references

- [Automation, recipes, and batches](automation-recipes.md) — the reusable-recipe lane, project
  batches, and the **Jobs** ledger this workspace queues into.
- [Agent Run](agent-run.md) — the one automation intake, whose region pause hosts this same
  **Local Region Treatment** lane inside a run.
- [Performance, memory, and privacy](performance-and-privacy.md) — what leaves your device in each
  build, and the three payloads fetched on first use rather than at install.
- [The Project Hub](project-hub.md) — the projects this workspace operates on.
- [docs/CAPABILITY_MATRIX.md](../CAPABILITY_MATRIX.md) — the authoritative shipped / gated /
  not-promised boundary for every lane described here.
- [docs/AUTOMATION.md](../AUTOMATION.md) — the full automation and LLM tooling reference,
  including the exact
  [Full Project Request planning schemas](../AUTOMATION.md#full-project-request-planning-only).
