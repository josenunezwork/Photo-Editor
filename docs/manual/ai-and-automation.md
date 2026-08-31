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

Every consent control in this workspace shows the same disclosure before the checkbox:

> GIMPshop Web does not persist raw provider material locally. Google project logging, retention,
> account terms, and abuse monitoring remain outside app control. On unpaid quota, content may be
> used to improve Google products, so do not send sensitive imagery.

The Optional Region Suggestions consent adds the specifics: the only user content sent is *"exactly
the displayed low-resolution PNG and exact query"*, and *"The browser never receives the API key;
the local companion authenticates separately."*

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

There is no dedicated keyboard shortcut for this workspace; reach it through the Hub. The one other
way in is a handoff: Agent Run can open this same dialog directly on the local-region lane, in which
case it is titled **Local Region Review** and announces that *"no mask, treatment, consent, approval,
provider output, or execution authority was transferred."*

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

The planner is never in the browser. Where it is available, the connection card explains the setup:
run `npm run automation:ai-companion` *"in a local terminal, then use Check Connection. Keep provider
credentials outside the browser."*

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
  Outcome mode a **Cleanup Request Starters** card offers three editable sentences — **Result**,
  **Constraints**, and **Order** — with **Add This Result**, **Add These Constraints**, and **Add
  This Order** buttons. Nothing is sent when you add one: *"Review the exact editable sentence before
  adding it. Nothing is sent."*
- **Photos to Process** — the rollout set, in project order, with **All Eligible**. *"Project
  teaching images are excluded automatically."*
- **Test Photo** — one radio choice out of the selected photos, paged when the list is long. Its
  exact saved low-resolution preview is what may be reviewed and consented to.
- **Planning Quality** (development builds, collapsed) — **Fast Plan (Default, Lower Cost)** or
  **Detailed Plan (Best for subtle matching or complex goals)**, each showing its **Model**,
  **Thinking**, **Provider rounds**, and **Output-token cap per round**. The card states the
  boundary: *"This changes the plan only; it never bypasses the disposable canary."*

A **Next Step** card appears when a required field is missing; its button only moves focus to the
named field. No work starts from it.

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

Available actions: **Run 1 Disposable Local Canary**, **Download Plan JSON**, **Import Another Gemini
Plan**, and — where the plan came from a live attempt — **Revise Request**, which *"stayed local. It
sent nothing, ran no canary, and changed neither the editor, Library, nor Jobs."*

**Model Activity** stays collapsible throughout, and states plainly: *"Remote Planning only. Hidden
reasoning and raw provider output are not recorded or shown."*

### The canary

**Applying Disposable Canary** cannot be cancelled — *"The disposable canary is finishing and cannot
be canceled. The remaining n targets are held."* — and **Review Disposable Canary** then shows
**Canary · Before → Result** side by side, plus the goal and the mutation steps.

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

### After approval

The workspace switches to **Batch Treatment Submitted** (or **Existing Batch Treatment Found** when
your request matched a job already stored), shows a read-only **Current Batch Treatment** status
block, and a **What Happens Next** section. A **Technical Details** disclosure exposes the **Job
ID** only: *"Internal dedupe and plan-correlation markers stay hidden."*

The receipt means the job was **stored**, not that it finished. Pause, resume, cancel, recovery, and
the final report all live in **Jobs** — see [Automation, recipes, and batches](automation-recipes.md).
**Plan Another Treatment** starts over; **View Jobs** opens the ledger.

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

In a static or hosted build the lane is titled **Review an Existing Project Intent Plan** and offers
only **Import Plan JSON** — *"This static build reviews portable Project Intent Plan JSON only. It
has no provider endpoint, provider key, or plan-creation controls."*

### Making a plan (development builds)

1. Type into **What do you want across this project?** (placeholder: *Describe the outcome,
   constraints, priority, and what needs review.*).
2. Select targets, and pick one **Representative planning target** from those that have a local
   thumbnail.
3. **Show What Gemini Sees** prepares the exact painted low-resolution grid locally.
4. Read the disclosure: *"Stays local: project and document titles and IDs, versions, filenames,
   paths, and every other thumbnail or image."*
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
**Show Local Sample Roster** maps the opaque position tokens back to local titles, locally.

If the planner asks to look closer, you do not get an automatic upload. A **Detail Review Required**
panel appears — *"These exact requested detail derivatives require a fresh consent before a separate
reviewed-details request. The overview will be sent again with these displayed details."*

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
current canary, approval, comparison, consent, examples, previews, receipt, and activity. In AI
Treatment the imported plan is labelled **Project Intent Handoff** and **Local Only · Unverified
Proposal · Fresh Canary Required**, with **Review Excluded Items in Project Intent** to go back.
**Copy AI Treatment Handoff** and **Download AI Treatment Handoff** serialize the same draft.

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
5. **Preview Local Result** applies the chosen treatment in a disposable local document.
6. **Approve Result**, then **Download Approved Copy**, then **Confirmed Saved — Next Photo**.

Coordinates you are still typing are not reviewed geometry. Editing a field revokes an earlier
result, and preview stays blocked with **Commit or correct every coordinate field before
previewing.** until every value is valid and committed with Enter or focus loss.

Filenames follow the treatment: `…-cleaned.png` for Content-Aware Fill, `…-covered.png` for Opaque
Cover, `…-blurred.png` for Regional Blur.

### The three treatments

| Option | Label in the app | What it does |
| --- | --- | --- |
| Content-Aware Fill | **Content-Aware Fill — reconstruct nearby texture** | *"reconstructs nearby texture in a new flattened PNG copy"* |
| Opaque Cover | **Opaque Cover — paint solid black** | *"Selected output pixels become exact black at full opacity … This covers pixels only; it does not delete the original."* |
| Regional Blur | **Regional Blur — cosmetic only, not redaction** | A fixed sigma-8 normalized separable Gaussian in linear premultiplied space with clamped edges. **Not secure redaction.** |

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

### Local Segmentation Mask — and the download it triggers

Once the exact Source preview has loaded, a **Local Segmentation Mask** panel appears:

> Runs on this device with the bundled same-origin model. It makes a preview candidate only; it
> cannot select a treatment, approve a result, or send imagery to a provider.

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
  [Performance, memory, and privacy](performance-and-privacy.md).
- **Background candidates are narrower than the others.** A Background candidate can only be used
  with Regional Blur; anything else is refused with *"Background inversion is available only for
  reviewed Regional Blur. Choose Regional Blur or use manual regions."* — and that path is still
  cosmetic blur, still not redaction.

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
Suggestions**. The panel renders only in a development build — it is described as *"This
development-only helper can propose up to four regions; it never adds, previews, or executes a
cleanup itself."*

The flow is deliberately slow: type into **What should be located?** (1–512 normalized characters),
press **Prepare Suggestion Preview**, look at the exact low-resolution PNG and the exact quoted
query that would be sent, tick the consent box (**Send one displayed preview-and-query request to
Google.**), then **Send One Suggestion Request**. **Discard Preview** and **Cancel Request** are
always present, and after an attempt the only way forward is **Prepare New Preview**.

Results arrive as numbered proposals reviewed one at a time — **Proposal 1: …**, with normalized
**X · Y · Width · Height · Area** — and exactly three actions: **Add as Draft**, **Dismiss**,
**Review Next**. Only **Add as Draft** creates an ordinary local region.

If the helper is not available you get **Check Again**, described as sending *"only a local status
request — no image, query, consent, treatment, region, execution, or job action."*

An optional **Request Receipt** can be copied or downloaded. Read its own caveat before trusting it:
*"Portable, unverified correlation evidence only … this receipt does not attest consent, companion
origin, or provider execution."*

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
export."*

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
- [Agent Run](agent-run.md) — the separate natural-language surface, which can hand a reviewed goal
  into **Local Region Review** here.
- [Performance, memory, and privacy](performance-and-privacy.md) — what leaves your device in each
  build, and the three payloads fetched on first use rather than at install.
- [The Project Hub](project-hub.md) — the projects this workspace operates on.
- [docs/CAPABILITY_MATRIX.md](../CAPABILITY_MATRIX.md) — the authoritative shipped / gated /
  not-promised boundary for every lane described here.
- [docs/AUTOMATION.md](../AUTOMATION.md) — the full automation and LLM tooling reference.
