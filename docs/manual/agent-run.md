# Agent Run

Agent Run is the bounded automation surface in GIMPshop Web. In its reviewed workflow, you describe
an outcome in plain words; it proposes **one validated operation at a time**; you review each
proposal and each result. Nothing it proposes touches your document until you approve that specific
step, and every change it makes is an ordinary editor command you can undo.

There is one intake. You state the goal once, and what you put beside it — nothing, a slower
**Pace**, a marked region, or a step list — declares which of four consent rungs the run is minted
under. With the pace at **Don't stop**, the single **Make It** gesture starts a bounded task on a new
editable output and lets the agent continue through supported steps without routine approval
prompts. With the pace at **Review each edit**, the same seat reads **Prepare Exact Preview** and
the reviewed workflow described in the rest of this chapter governs every edit. The rungs, the
pace, and the pauses a run can take are described under
[Make It](#make-it-one-prompt-four-consent-rungs).

This chapter is the reference for the whole surface: the **Ask / Watch / Decide** regions of the
dedicated Agent workspace, the **Ledger** drawer, consent, the trust dial, the difference between
what the agent may *spend* and what it may *change*, keyless on-device planning versus provider
runs, the keyboard path through a run, and [Make It](#make-it-one-prompt-four-consent-rungs) — the
one intake and its four consent rungs.

Agent Run has its own full-height workspace. Opening it keeps your current workspace mode, panel
visibility, and dock layout unchanged.

---

## What Agent Run is, and what it is not

**It is:**

- A local planner or an explicitly selected provider source that proposes one bounded, named editor
  operation per turn. Provider sources exist only in their documented hosted, local-companion, or
  `agentic` artifact boundary.
- A review pipeline. Every proposal is validated on your device against the document as it actually
  is, presented to you with its exact values, and applied only after you approve it.
- Reversible. Each applied edit is a native history command, so **Undo** works normally, and the
  workspace additionally offers whole-run rollback and per-checkpoint rewind.

**It is not:**

- A general-purpose agent. It cannot read your filesystem, drive your browser, open files, save
  files, or run scripts.
- A durable job runner. An interactive run lives in the tab. The workspace says so plainly: the
  receipt panel reads "It is not saved to Jobs."
- A promise of quality. A verdict badge says whether an edit hit the measurement it claimed, not
  whether the picture looks better.

The default keyless planner makes **no network request at all**. Provider-backed sources are
separate, explicitly selected routes with their own transfer consent. See
[Keyless on-device planning versus provider runs](#keyless-on-device-planning-versus-provider-runs).

---

## Opening and closing the workspace

There are four direct entry points, and all four do exactly one thing — open **Ask**:

| Where | What you click or type |
| --- | --- |
| Editor top bar | **Open Ask** (tooltip "Open Ask — Describe a change, then review the draft on your photo"). It is hidden while the Project Hub is open. |
| Project Hub with no source document | **Open Ask**. A **Make It** task can start from this no-source entry and create its ordinary blank output canvas. |
| Menu | **Window ▸ Panels ▸ Ask…** |
| Command palette | `Cmd+K` (`Ctrl+K`), then search for **Ask** — *agent run* still matches it as a keyword. The command id is `editor.window.agent-run`. |

Ask is a surface in its own right, and it has its own chapter — [Ask](ask.md). Read that one
unless you specifically need what is below.

This specialized workspace is one explicit step further in. Ask's **Conversation** includes
**End Ask & Open Agent Run** — inside **Advanced Details** before a first request, at the top of the conversation body after one. It disposes the Ask session and does not carry its draft
across, which is why the button refuses while a Keep is still settling ("Wait for this Keep to
settle before ending Ask").

There is a fifth, indirect route into Ask: the **Automation** panel keeps an **Open Ask** button
("Describe a change, then review the draft on your photo") so the surface stays findable from the
dock it used to live in. That panel is itself Pro-workspace only — the Ask entry points above are
not.

Clicking any of these a second time while Ask is already open re-focuses it rather than doing
nothing.

**Opening it does not switch you to Pro.** Essentials stays Essentials. Closing the workspace hands
the right column straight back to whatever dock was there before.

### Layout, width, and the narrow presentation

Above roughly 900 px of viewport width the workspace is a **resizable column beside the canvas**.
The canvas stays visible on purpose — the agent's work is on the image, and a surface that hides
the image to show text about the image would be the wrong surface.

- Width is clamped to **380–640 px**, default **460 px**, and is remembered on this device.
- The drag handle between canvas and column is a keyboard control too. Its accessible name is
  "Resize the Agent workspace, *N* px wide", and its tooltip reads "Drag to resize the Agent
  workspace. Double-click to reset. Arrow keys adjust width." Left/Right arrows move by 16 px,
  Shift+Arrow by 48 px, **Home** jumps to the minimum and **End** to the maximum, and double-click
  resets to 460 px.
- At **899 px or narrower** there is no canvas left to stage beside a 380 px column, so the
  workspace presents instead as a **full-height sheet over the canvas** (`role="dialog"`,
  `aria-modal`). Escape closes the sheet — but only from its own chrome, never from inside the run
  surface, so Escape typed while you are working in the run still belongs to the run.

Close the workspace with the **Close the Agent workspace** button (the X in the workspace header).

The workspace is not shown while the **Project Hub** is open or while you are in **Zen mode**; the
top-bar **Ask** button is likewise hidden behind the Project Hub. Leaving either brings the
workspace back if it was open.

---

## Make It: one prompt, four consent rungs

Every run starts from the same goal field. What you supply beside the goal declares the run's
**proof rule** — the consent rung its task grant is minted under — before anything runs:

| Rung | What you do at intake | Proof rule | What witnesses each edit |
| --- | --- | --- | --- |
| Task | State the goal and press **Make It** with the pace at **Don't stop** | `task` | A per-call exact-call proof; the run works on a new editable copy |
| Watch | Set the pace to **Review each edit** | `each-mutation` | You approve an exact preview of every edit on the open document |
| Region | Press **Mark a region**, then mark or accept a region | `marked-region` | A one-use mask capability minted by your marking, plus a byte-exact outside-the-mask check |
| Steps | Press **Steps**, then paste or load a procedure | `checked-local` | A one-use activation minted by an exact local preview of the step list |

A rung narrows what the model can reach; it never widens it. The model cannot reach the region or
steps rungs at all — only your gesture, at intake or inside a pause, can. The rule is fixed when the
grant is minted and travels with the run to its terminal result. The run's status block is titled
**Autopilot**; that word names the task rung's status and outcome messages, not a separate workflow.

### The pace

**Pace** sits below the goal field with three choices: **Don't stop**, **Review plan**, and
**Review each edit**. **Review plan** means “Review the plan, then run”: approve the ordered plan
once, then let its listed reversible edits run; other edits still wait for review.
It is a session-only intake control, not a trust setting: it is never written to the tighten-only
trust memory and never changes the Session Review Policy dial. Under **Review each edit** the dial's
current mode governs, verbatim, and the disclosure's output line reads "Each edit is applied to
“*name*” itself, after you approve an exact preview of it."

When local **Don't stop** has no document, its blocker offers **Open or Create a Document…**.
When the open document is not in a Library project, it offers **Open Library Projects…**.
Both preserve your request and Pace. Choose or create a project and use its
**Add Current Document** control to store the document; opening the screen alone starts no run.

### Mark and Steps

Two buttons under the goal field open a reviewed moment — a **pause** — before the run starts.
**Mark a region** opens the region pause, the
[Local Region Treatment](ai-and-automation.md#mark-regions-locally--local-region-treatment) lane
hosted inside this run; once a region is marked the button reads **Region marked — change it** and
the run will be minted `marked-region`. **Steps** opens the steps pause, where you paste or load a
procedure exactly as [Reviewed procedures](reviewed-procedures.md) describes. A step list admitted
there declares `checked-local`, but a **Make It** task that needs terminal checked-local proof
requires **Procedure V3**. V1 and V2 procedures remain available through their existing reviewed
local runners; they do not enable Make It, and the pause names the V3 requirement rather than
inventing a proof or silently upgrading a procedure. **Back to Request** closes the pre-run form, preserves the admitted
step list and returns focus to **Review Steps** beside the prompt. During a paused run,
**Close Steps** leaves the run paused. A pause spends no
turn, provider request, observation, or edit attempt, and it mints its own one-use capability beside
the grant rather than widening the grant.

### Start a task

Use the task rung when you want the app to carry a bounded, supported editing task from one initial
request to an editable result. It is useful for an outcome such as “Make this feel like a warm
evening portrait” when you are comfortable with the selected model choosing conservative,
schema-valid values and compatible observed targets. It is not a way to grant unrestricted access
to the editor or your device.

1. Open **Ask**, open **Advanced Details**, and choose **End Ask & Open Agent Run**.
2. Enter the complete task in the goal field and leave the pace at **Don't stop**. This is the only
   task wording the run uses; it does not pause for routine clarification questions.
3. Read the inline disclosure, **What this authorizes**, then choose **Make It**.

Before **Make It**, the disclosure names the source document or new canvas, selected route,
provider and exact model. For a provider route, it also says that the submitted prompt,
provider-safe document metadata, and bounded current/result previews are shared with that named
recipient, and that provider charges may apply. The disclosure is part of the action: choosing a
provider, entering a key, or opening Agent Run does not start a task.

When the intake cannot start a run, one line under **Make It** says why — the first that applies,
in this order: "Finishing the previous task…", "Local automation is not ready yet.", "Operation
policy is unavailable. Reopen Agent Run and try again.", "The editable-output service is not ready
yet.", and "Choose a configured model before pressing Make It." With no provider the disclosure's
model line reads **None configured**, and **Configure Model** moves you to the **Run source** seat
in the same workspace; it does not start or continue a task. When a human-selected provider route
is available, its route label keeps the exact model visible rather than reducing it to a generic
provider name.

The configured route and original source selected at **Make It** stay fixed until the task reaches
its terminal result. Autopilot never adopts a later route setting, model, recipient, or source tab
mid-task. **Make Another** starts a fresh setup, with a new prompt, source and route disclosure;
it does not resume the earlier task's authority.

After **Make It**, Autopilot creates the output first. With an open document, that output is a new,
unsaved editable tab with its own model, native raster and mask resources, and Undo history. The
original stays open and is never the execution target. With no open document, the output is the
ordinary 1600 × 1000 transparent canvas. The output has no source file handle, save destination,
Library link, project link, or Cloud backup destination.

There is no **Prepare Exact Preview**, proposal approval, review-continuation, or final **Keep**
step under the task rung. The visible **Stop** control remains available throughout. Autopilot runs its
own fresh checks between supported steps and leaves the output available for ordinary manual edits
and Undo when it settles.

### What the task can do

Autopilot uses the existing typed, locally validated editor tools. It can choose conservative
schema-valid effect, look, layer, geometry, text, selection, and layer-mask operations when they
are supported and their exact operation pins admit them. The model must propose concrete
parameters for those choices. A selection or mask still has to pass its typed parser, current
target, resource, checkpoint, and commit checks before the editor applies it.

The task cannot open, save, export, download, copy to the clipboard, access another document, use
Cloud backup, change an account or payment setting, discover credentials, start a job, or control a
browser, shell, or filesystem. A request that includes one of those outcomes can finish as a
truthful partial or unsupported result; it does not turn into a new permission question or silently
switch to another provider.

### Fixed limits and copy admission

The allowance begins with the initial submit, including the time needed to admit and create the
output. Its counters are independent and only move forward:

| Limit | Allowance | How it is counted |
| --- | ---: | --- |
| Runtime | 6 minutes | Starts with **Make It**, including copy admission and creation. |
| Model turns | 24 | A task cannot start another turn after this allowance is spent. |
| Provider requests | At most 2 per turn, 48 total | A request spends its slot before it is sent. |
| Mutation attempts | 8 | Failed attempts and a checked same-run revert both spend an attempt; none are refunded. |
| Visual observations | 12 | Fresh visual checks are separately counted from numeric inspection. |

Creating a copy also has a dedicated exact-witness admission budget of **128 MiB**. It covers the
original tab’s model and history together with the new output model; it is separate from the
editor’s usual tab and document capacity. A very large selection can therefore make Autopilot
refuse *before* it allocates GPU copy resources even though the editor can otherwise keep editing
that document. The refusal leaves the original alone. Choose a smaller source or clear an unneeded
large selection, then submit a new task if you want to try again.

### Stop and result states

**Stop** revokes the task synchronously before it cancels waiting work. It blocks later provider
dispatch and later commits; material already sent to a provider cannot be recalled. An atomic native
commit that had already entered its synchronous final step can still settle, and the result reports
that fact instead of hiding it.

Layer creation waiting for the editing lock cancels immediately when you press **Stop**. It does
not wait for another operation to release the lock, and it adds no document or History change.

Autopilot reports one factual outcome:

| Outcome | What it means |
| --- | --- |
| Result created | The editable output was created and the completed supported work has local evidence. This is not a claim that the result is aesthetically good. **Make Another** clears the prior prompt and opens fresh setup. |
| Partial | Supported work was retained, while the remaining request could not be completed under this task. **Make Another** clears the prior prompt and opens fresh setup. |
| Unsupported | The requested work is outside the typed task boundary or the selected route cannot perform it. **Edit Request** retains the original prompt so you can revise it. |
| Stopped | You stopped the task. An output remains only if it had already been safely created or committed. **Edit Request** retains the original prompt. |
| Budget reached | A fixed allowance was spent; Autopilot does not continue, reset counters, or ask for a second approval. **Edit Request** retains the original prompt. |
| Uncertain | The app cannot prove a publication or cleanup outcome. It retains and quarantines possible output rather than retrying or deleting it. **View Output** is the only offer when an output was retained; with none, **Edit Request** retains the original prompt. |
| Failed | A local or configured-route failure ended the task. It does not fall back to another provider or request credentials mid-run. **Edit Request** retains the original prompt. |

If a task settles while native output publication is still resolving, its counts-only history waits
for that publication to settle instead of guessing whether an output exists. That history records
terminal facts only; it cannot restore an executable grant or resume Autopilot.

Any terminal state that retains an output offers **View Output**, which closes the workspace and
puts that output tab in view. **Uncertain** never offers a retry: inspect the quarantined state
before deciding what to do manually.

### What Autopilot does not promise

The selected provider may be useful for broad language and creative intent, but a finished task is
not a quality verdict and does not prove that a model understands every ambiguous request. Local
checks report what they actually observed, not whether an image is “better.” Mocked orchestration
can prove the one-prompt control flow; it is not evidence of broad live-model quality. The
[implementation record](../../.codex/autopilot1-one-prompt-mode.md) records the completed checks
and their limits, and identifies the unrun live-provider and native-accessibility checks.

## The Ledger drawer toggle

The reviewed Agent Run workspace header also carries **Ledger**. It expands a full-width drawer beneath
the workspace and the canvas holding this run's receipts and your stored run history. Its tooltip
is "Show past runs and receipts" when closed and "Hide the run ledger" when open. The drawer starts
**closed** — it is history, not the run — and remembers your choice on this device.

---

## The shape of the workspace

Under the workspace's own **Agent Run** heading ("Describe an outcome, then review the exact preview
and every edit.") the regions appear in this order, with a separate Ledger drawer:

| Region | Heading | Its one-line summary, as rendered |
| --- | --- | --- |
| Intake | *(no visible heading; named "Agent Run" for assistive technology)* | "Say what you want. Nothing runs and nothing is shared until you approve it." |
| Stream | **Watch** | "Progress, the exact preview, and the live account of each step." |
| Decision | **Decide** | "Every edit is reviewable and reversible from here." |
| Ledger | **Run ledger** | No summary line — the drawer is named "Run ledger" for assistive technology and holds receipts and history. |

**Decide** appears when there is a review, result, receipt or recovery action to show. When its
last item disappears while it owns keyboard focus, focus returns to **Watch**. A control you
have already focused elsewhere keeps focus. **Start Over** returns focus to the preserved
request and scrolls it into view for editing.

**Watch** says when the plan or exact proposal is ready for your decision. After you approve a
proposal, it reports the local checks while they run. These live messages add no extra receipts.

Above the regions sit three things that belong to the whole surface:

- **Explore Local Planner** (or, when a companion is enabled, **Explore *N* Capabilities**) — opens
  the capability browser (the **Capability Gallery**), a searchable catalog sorted into
  **Available Now**, **Needs Your Input**, and **Not Yet Automated** — what Agent Run can propose,
  what needs a step from you, and what is manual only. Selecting an entry drafts a bounded goal or
  opens a human-owned local handoff; it never runs anything. The gallery is descriptive: a card
  cannot select a region, a file destination, or a source tab, or run an unavailable capability.
- **Agent Operation Policy** — opens the policy editor. Its summary line reads "*N* of *M*
  tightened", or "No classes tightened" when none are, or "Unreadable · reviewing everything".
- A source status pill and **Run Settings & Privacy** describe the same active source,
  including the source locked into an exact preview. **On-device** identifies only the
  local planner. Direct-key sources name **OpenAI (your API key)** or **Gemini (your API key)**;
  selecting either source does not claim its key is armed or its connection is ready.
  Hosted and companion Gemini show readiness for that exact route, or an unavailable
  state when it cannot be used. The recipient-labelled consent card describes the
  exact data proposed for sharing.

### Pace, Mark, and Steps

Below that sit the intake's own controls: the **Pace** choice (**Don't stop** / **Review plan** /
**Review each edit**) and the **Mark a region** and **Steps** buttons, described under
[Make It](#make-it-one-prompt-four-consent-rungs). Nothing here is a vendor choice: in the shipped
keyless build a run is planned entirely on-device by the local planner, and where a Gemini
companion is configured the same intake runs against it. The **Run source** disclosure tells you
which source is active. A human-imported `agent-procedure-v1`, `agent-procedure-v2`, or
`agent-procedure-v3` JSON enters through **Steps**, not through a workflow of its own. During a
checked-local Make It pause, replacing or clearing a V3 procedure cannot reopen the legacy path;
only another V3 procedure can provide the required terminal witness until the task stops.

Only one automation holds the shared execution lease at a time: while a run, a pause, or an exact
recovery holds it, the intake controls are locked until it finishes or is stopped. The authority
profile is not picked here — it follows the rung declared at intake (see
[Automation Authority](#automation-authority)) — so changing the pace, marking a region, or
admitting a step list is part of stating the goal, not a mode switch.

---

## Ask: stating a goal

### The goal field

The field is labelled **Agent Run goal** and placeholdered "Describe the outcome you want". It is
capped at **2,000 characters**; a live counter appears beside the label as soon as you type
anything. At the cap you get: "This goal has reached the 2000-character limit. Nothing you typed was
changed; shorten the goal to add more."

`Cmd+Enter` (`Ctrl+Enter`) **inside the goal field** performs whatever the pipeline's *current
primary action* is, exactly as the buttons present it. Before a preview exists that is **Prepare
Exact Preview** — preparing is local, free, and consentless, so the chord every chat surface has
trained you on always does the next thing. Once a preview and consent are current it submits the
run, the same action as the Watch primary button (**Ask Local Planner For A Proposal** / **Review
& Continue**); while a proposal is waiting for you it jumps to the proposal review below, and
during renderer recovery it prepares the recovery preview. When the primary action is genuinely
disabled — no document open, renderer down — the chord does nothing, and the reason printed under
the button is the answer.

Editing the goal is a teardown gesture: it revokes any exact preview you had prepared and any
consent you had given. That is deliberate — consent is attached to the exact text and the exact
preview it was granted for.

While a run is going, the goal and the choices beside it stay locked. The reason is printed once
under the goal: a run is going, and these stay locked until it ends or you Stop it.

### Compose an ordered local request

**Compose Local Request…** lets you build a request from one to seven distinct supported whole-image
edits. Set each operation's numeric values, move it Up or Down, and inspect the generated text.
Unfinished values stay in the draft; the complete request must preserve every operation, value and
position through the local planner before it can replace the goal. Sharpen keeps its native default
strength and exposes only the radius and threshold supported by this request grammar.
Values that the native number formatter represents with an exponent are unavailable in this
composer; it explains the restriction before replacing the goal. If ongoing work blocks entry,
the launcher explains that refusal. A stale goal, source or target requires fresh review.

**Use This Request**, or **Replace Goal with This Request** when a goal is already present, changes
only the goal through the ordinary editing path. Prepare and Run remain separate actions. Cancel
preserves the original goal. A changed goal, source or target makes the older draft unable to replace
it; close and start a fresh composer. Existing preview and consent teardown still applies to a
confirmed goal replacement.

### Local Reference Descriptions

The **Local Reference Descriptions** disclosure turns local images into inspectable text that you
may add to the goal. It accepts dropped or selected PNG, JPEG, and WebP files through **Describe
Local Images…**, the prepared document preview through **Describe Prepared Preview Locally**, local
Library thumbnails through **Browse Library Thumbnails**, and closed run outcomes through **Browse
Finished Outcomes**. A brief holds at most four attachments, 8 MiB of encoded source bytes, and
8 MiB of decoded RGBA bytes in total.

For an image, choose **Style reference**, **Before example**, or **After example**, add an optional
caption, expand **Show Exact Goal Text**, and then explicitly choose **Add This Description to My
Goal**. The image bytes remain local and are never attached to an Agent Run request. A prepared
active-document preview keeps its separate preview-consent boundary. A finished outcome contributes
bounded outcome metrics only — closed assertion numbers, never its earlier goal, receipt, tool
names, or pixels. Once description text is added, it is ordinary editable goal text; a provider
source may send that text under the run's normal source, arming, and exact-preview consent.

Some details worth knowing:

- **Add This Description to My Goal** appends the visible text without replacing or truncating what
  you wrote; you can edit or delete it in the goal field like any other text.
- Adding a description invalidates an existing preview and consent, exactly as editing the goal
  does, so prepare and review a fresh exact preview before running.
- A refusal (over the four-reference, 8 MiB encoded, or 8 MiB decoded ceiling) keeps every earlier
  reference.
- Library **versions** are not available here; a Library document choice uses its stored local
  thumbnail, which is at most 192 px on its longest edge.
- At review, Agent Run says how many local references exist, how many locally generated
  descriptions remain in the goal, that those descriptions travel like text you type when a
  provider is selected, and that an active-document preview has its own separate image consent.

### The preflight badge

A quiet period after you stop typing, a badge appears under the field with a local, on-device guess
about whether this goal is the kind of thing Agent Run can do. It is **advisory**: it cannot block a
run, change consent, or alter what is sent.

| Badge | What it means |
| --- | --- |
| **Looks Like Agent Run Work** | Every capability the goal matched can be proposed through Agent Run. "This is a local guess, not a promise: each proposed edit still waits for your preview, consent, and approval." |
| **Needs A Step From You** | The goal matches work that needs you to choose a target, mark a region, or make the gesture. Expect a local handoff rather than an automated edit. |
| **Outside Agent Run** | The goal matches work Agent Run cannot do. "Do it with the editor tools; the agent can explain the workflow but cannot perform it." |
| **Not Specific Enough Yet** | Nothing in the local catalog clearly matches. "Name the outcome and the thing it applies to, or start from one of the suggestions." |
| **Rewrite As A Goal** | The text reads as an instruction to the model, or names something the surface refuses outright. "Describe the outcome you want; approvals, reviews, and consent stay yours either way." |

Each verdict carries an icon as well as a colour, and matched capabilities are listed as chips
tagged **Agent Run**, **Local review**, or **Manual**.

The badge ranks your goal against **the planner that will actually run it**. The on-device planner's
vocabulary is much smaller than the provider catalog, so a goal that reads as supported under a
companion build may read as "the on-device planner runs a small closed set of explicit
non-destructive commands, and this goal is outside it" in the shipped build. That is the honest
answer, not a downgrade.

### Look: checking this photo before you ask for anything

A secondary button labelled **Look**, sitting under the primary action and its disclosure. It
appears only on a workspace whose seat is *proven* to be the on-device planner, only while the goal
field is empty and no run is live, and only when a document is open — otherwise it is not there at
all, and a provider intake renders exactly what it renders today. With no document open the button
is disabled and says why: "Open or create a document to check its look."

Pressing it measures the photograph you already have open, on this device:

> Look checks this photo locally for clipping, color cast, and low contrast. Nothing changes until
> you approve a suggestion.

The measurement is one bounded pass — nine tiles in a fixed 3 × 3 grid, plus one whole-image
reading — and it never runs on its own. Opening a document, switching tabs, or leaving the
workspace open does not start it; only this button does. If any tile cannot be measured, the whole
result is refused rather than reported as clean.

What comes back is at most **three findings**, each one measured, each one naming a shipped
correction: Auto Levels for clipped highlights or shadows, Auto White Balance for a gray-world
colour cast, Auto Contrast for a narrow tone range. A finding reads like this:

> Highlights are clipped 9.0% in the upper left. Preview Auto Levels for the whole active photo
> layer.

Each finding is a row in a **Look findings** region and a numbered pin on the photograph itself, at
the tile it was measured in. Hovering a row or a pin, or moving focus to one, **previews** the
correction on the canvas — the document, its revision and your History are untouched, and Escape
puts the committed photo back. Nothing has been applied.

Applying it is a separate press. Click the same row again, press Enter or Space on it, or press
the **Approve** button that appears beside the audition. That publishes exactly one edit, as one
ordinary undoable History step, and then says so: "Auto Levels kept as one undoable step." A
**Look check** follows it — a local before/after measurement of the same whole-image numbers,
labelled as its own check and never as a prediction. It can only say *Matched Look check*, *Did not
match Look check*, or that the edit was kept but the result could not be measured. It never keeps
or reverts anything by itself, and it never invents a pass.

Two honest limits. Look offers a correction only when the document is a single unlocked,
full-canvas photo layer with no mask, style, transform or live selection — because on anything
else the tiles it measured and the layer the correction would change are not the same pixels, and
it says so rather than guessing. And Auto Levels **stretches** a tone range; it cannot rebuild
detail that is already clipped away, which is why the copy never says "recover".

Look adds no provider anything: no request, no tool, no consent, no wire field. Every number in it
came from this device.

### After an edit: where it actually landed

On the keyless seat, once one of the agent's edits has been applied and reviewed, the photograph
points at what moved. The change comparison the result review already computes — the same bounded
before/after reading behind the heatmap — is also reduced to at most **three change hotspots**: the
connected regions where the picture actually changed most. Each one is a numbered pin in a **Change
hotspots** region, captioned with the largest movement that was honestly measured:

> Change hotspot 1 of 2. Luminance +6.0%. Activate to inspect what contributed.

Three things about that sentence are deliberate. It names a *movement*, never a defect — a changed
area is not a problem. It falls back to "Changed pixels 4.2%" rather than naming a movement it
could not measure. And a smooth, whole-image edit produces **one** hotspot covering the frame,
because that is what happened; three is a ceiling, not a quota.

Activating a pin opens the ordinary **Pixel Provenance** reading at that point — the same
human-only inspector the Inspect tool opens — with one extra line: the agent step that made the
change, named beside the real render stage it created, as *Agent step 2 · checkpoint 3*. The stage
below it keeps its own value and its own contribution; the line is a caption, not a checkpoint. If
anything has moved since — an undo, another edit, a reordered effect — the line is simply absent
and you get the ordinary reading.

The marks are temporary and powerless. They retire with the frame they describe, they disappear
while the canvas is showing anything else (a history scrub, a comparison, Quick Mask), and no tap
on one — first, second, or twentieth — changes the document, keeps an edit, or reverts one. They
appear on the keyless seat only: a run driven by a provider gets exactly the post-commit review it
got before.

### Review the plan, then run

The pace's middle position (it was a checkbox labelled **Plan Mode**):

> Let the agent describe two to eight ordered, operation-named steps first, and approve them once.
> Approving re-times review for exactly those steps in reversible edit classes (selections, masks,
> text, non-destructive effects, layer properties); reads and everything else still pause, and any
> departure tears the plan down

Choosing that position grants nothing and starts nothing. It sits with the goal because it describes *how
this run will be reviewed*, not what it will do. The toggle locks while a run is live.

You do not need to arm it for a plan to be offered. When the on-device planner matches one of its
multi-step "look" recipes, it offers the plan card automatically — the checkbox is a preference
that pre-expands the plan surface, not a prerequisite. Approving on the card remains the only
gesture that accepts a plan (ADR 0013, amended 2026-08-12). Declining a plan ends the multi-step
path for that goal: the recipe is never run as individual steps without an approved plan, and the
refusal says so plainly — "You declined this plan. Approve a plan to run a multi-step plan, or
state a single-step goal." 

When a plan arrives, a **Review This Plan** card appears in Ask, listing the ordered steps with
their tool, operation, target, and effect, and telling you how many of them change the document.
Your two answers are **Approve Plan** and **Decline Plan** — nothing else in the app can approve a
plan.

For an ordinary reviewed plan, **Approve through this step** narrows its included prefix, with
at least two steps retained. **Review this step exactly** makes an included change pause before
execution even when other run permissions could defer review. Each control identifies its step.
The card's allowance, preview and approval use the same edited candidate. Changing the candidate
retires the previous preview and strength release and asks for preview-sharing consent again.

An excluded step receives no plan allowance. Later proposals still follow the current run
permissions and remaining limits; narrowing a plan does not promise that the whole run ends there.
Departure from the plan drops that approval. Exact-review strength changes belong to the later
proposal review. Instant and Autopilot retain their existing behavior.

- Approving is an explicit, plan-scoped allowance grant. The card names the exact number of listed
  edits, turns, and visual checks before the gesture. It may authorize more than the standard
  four-edit segment (up to eight listed edits), but it grants no new tools or targets: only the
  ordered steps shown on the card can use that allowance. Every change still takes its own
  checkpoint and follows the native execution gates and current review permissions.
- Declining authorizes none of the listed steps. A multi-step local recipe ends with a plain refusal;
  a provider run may continue only through a fresh, separately reviewed proposal path.
- If the agent departs from the approved order, plan approval is dropped. Later proposals follow
  the current run permissions and remaining limits. Nothing is undone and the run continues.
- A plan may not be approved after the run has already changed the document, may not exceed the
  capped plan allowance shown on the card, and a run reviews at most one plan. A planless run keeps
  the standard four-edit allowance.

Where a step's values come from a **shipped preset** — the fixed, audited constants this app ships
for qualitative asks like "warm this up a bit" — the step's card row shows the preset's label
marked "— shipped preset values" and lists every concrete value that will run (for example
"Color temperature — temperature 0.18 · tint 0.04"). Whoever proposed the step chose only the
preset's name, never a number: the values are the same system constants either seat uses for that
look, and approving the plan approves exactly the displayed values. Both the provider seat and the
on-device planner reach a preset this way — the on-device planner through the direction-only route
described under **Starters and recent goals** — and both are held to the identical displayed
values. A step that later tries to run with
values different from the ones the card showed is treated as departing from the plan. Plan approval
is dropped, and later proposals follow the current run permissions and remaining limits.

The card also carries an optional, initially unchecked preview checkbox. For a provider source it
reads **Keep sharing bounded previews while this plan runs** and explains that the current image,
pre-edit image, heatmap, and requested crop together count as one shared preview. For the local
planner it instead reads **Keep using reviewed previews on this device while this plan runs** and
says those same parts are used locally and nothing leaves the browser. The grant is never persisted.
Its live chip reads **Sharing previews · Stop** for a provider or **Using previews on this device ·
Stop** for the local planner, with a 44 px-high **Stop** button.

### Run source

A collapsed disclosure labelled **Run source**, whose summary shows the source that will actually be
used.

- **Local planner** — "Deterministic and on-device: no network request, no account. Same review and
  Undo as every edit."
- **Gemini (companion)** — only offered where a local companion is enabled. "Uses the local Gemini
  companion for proposals." / "Needs the local Gemini companion, which is not connected."
- **Gemini (hosted service)** — only offered on the hosted app, signed in, where an owner has
  deployed the hosted Agent Run service and no dev companion is ready. Its copy is deliberately the
  provider-grade one, never the shortened on-device copy: "Sends your goal text and bounded
  observations to Google Gemini through the GIMPshop hosted service. Every edit still needs your
  review here." The service holds the provider key — this browser never does — and the segment
  consent for this source names the hosted service explicitly. If the service is unavailable, is
  disabled, or a turn fails, the workspace falls back to the local planner exactly as it does with
  an absent companion, and nothing is sent without the segment consent below.
- **OpenAI (your API key)** / **Gemini (your API key)** — offered only by the `agentic` artifact
  after the matching key has been stored on this device. The option says which company receives the
  goal and bounded observations, that the request is billed to the stored key, and that every edit
  still needs local review.

Where a companion or hosted service is eligible for automatic fallback, the disclosure says so:
"Chosen automatically: the local planner is used while the Gemini companion is unavailable." (with
the hosted service named instead where it is the provider path). A BYO-key source is never selected
by `auto`; you must choose it yourself. The selector locks once a run is live — a source never
changes mid-run — and changing it tears down preview and consent exactly as editing the goal does.

### Starters and recent goals

A collapsed disclosure titled **Starters & Recent Goals** (summary: "*N* starters · *N* recent ·
drafting only"). It sits *after* the primary action deliberately, so the goal field and the button
you are about to press both fit on the first screen at narrow widths.

The disclosure stays collapsed on first use. Open it when you want an example or a recent goal;
keyboard users can focus its summary and press Enter or Space. Selecting a starter drafts the
request, closes the disclosure, and returns focus to the goal field.

- **Starters** insert fixed draft text into the goal field. In the shipped keyless build these are
  the on-device planner's own fifteen bounded edits: Exposure, Brightness and Contrast, Vibrance,
  Color Temperature, Sharpen, Vignette, Clarity, Posterize, Solarize, Invert, Sepia, Layer Opacity,
  Hide the Layer, Show the Layer, Blend Mode. Six of them now say only what you want, not what
  number to use — "Make it a little warmer.", "Make it a little brighter.", "Raise exposure a
  little.", "Make it sharper.", "Add a touch of vignette.", "Add a little clarity." — because the
  planner answers those with a shipped preset (see **Direction-only asks** below). The other nine
  still name their settings, because posterize levels, a solarize threshold, an opacity percentage
  and a blend mode are choices no direction word can make for you.
- **Recent Goals** lists up to four distinct goals from your local run history, each with its
  outcome tone and how long ago it ended. Clicking one drafts it back into the field.

Both lists only ever write draft text. Neither starts a run, grants consent, or transfers authority.
The note beneath is the whole storage story: "Goals are stored on this device only. Delete them in
Run History at the bottom of this panel."

For layer visibility, you can also say **“Make the active layer hidden”**, **“Make the active layer
visible”**, **“Turn the active layer off”** or **“Turn the active layer on.”** These use the same
preview, consent and approval flow. The exact proposal shows **Visibility: Hidden** or
**Visibility: Visible**, and applying it adds one reversible History entry. A request containing
opposing visibility directions refuses; revise it to name the state you want.

Beyond the fifteen single-step starters, the on-device planner also recognises a small fixed set of
multi-step "look" recipes — for example "Give this a warm vintage look.", "Give this a punchy
contrast look.", "Convert this portrait to black-and-white with a tone adjustment.", "Give this
portrait a warm, soften treatment.", and "Select the background, mask it, and add a vignette."
Stating one of these plainly is enough: the plan card is offered whether or not Plan Mode is
armed, and nothing runs until you approve it.

The planner can also **compose a plan from your own sentence** when no single starter matches. A
goal like "Warm it up and sharpen." splits on its own punctuation and connecting words ("and",
"then"); if every part matches exactly one supported single-step action, the parts become one
ordered plan for the same review card. This is strict on purpose: a part that is ambiguous or
unrecognised refuses the whole goal — with the refusal quoting the exact words it could not place —
rather than guessing, and a goal with more than seven parts refuses as too long. A composed plan's
values still come only from what you typed
([ADR 0027](../adr/0027-local-planner-clause-synthesis.md)): the direction-only route below applies
to single-action goals, never to a sentence that asks for two edits at once.

#### Direction-only asks

A goal that names one action and one direction, with no number at all, no longer refuses. "Make it
a little warmer." offers a two-row plan: the bounded baseline read, then one edit whose values come
from this app's own **shipped preset** table. The card shows the preset's name and every concrete
value before you approve — "Warm slightly — shipped preset values · temperature 0.18 · tint 0.04" —
so you always approve numbers you can see. The planner chooses only the preset's *name*; the
numbers are fixed constants this repository ships and tests, and nothing and no one invents one.
This works whether or not Plan Mode is armed, and approving is still the only thing that runs it.

Thirteen phrasings are recognised across six actions: warmer or cooler; brighter or darker; punchy
or plain added contrast; exposure raised or lowered; sharper; a touch of vignette; and clarity added
or reduced. Everything else still refuses honestly, and deliberately:

- **A number you did state is never replaced.** "Make it warmer 500." is out of range, so it refuses
  — it does not quietly become 0.18. The same goes for a half-typed value or a stray sign.
- **Direction is required.** Bare "vignette" or "exposure" says nothing about which way, so it
  refuses rather than assuming.
- **Two directions refuse.** "Warmer and cooler", or "a little less vignette", is a contradiction,
  not a choice for the app to make.
- **A region is never widened to the whole photo.** "Warm only the background" or "sharpen the face"
  refuses; the on-device planner does not do regional work, and an approved plan must never become
  permission to treat the whole image instead.
- **"Make it more vivid." still refuses.** Nothing in the app's numeric vocabulary measures colour
  saturation, so there is no honest way to check such an edit afterwards — and rather than promise a
  check it cannot make, the planner says no. Vibrance therefore keeps its number-naming starter.

Anything outside this list is unchanged: unrecognised, ambiguous, unsafe and multi-part goals refuse
exactly as before, and "Make it pop somehow." is still a refusal with its usual redirect.

### Try These Options — when a refusal can still offer something

Two of the refusals — "this goal matches none of the closed set" and "no complete bounded command
could be derived" — now carry a small **Try These Options** group underneath them, on the on-device
planner only. The refusal itself is untouched: the same sentence, the same reason, the same **Show
What It Can Do** button beneath it. What is new is two to four shipped local Looks, chosen by an
exact word table in the app (there is no search, no ranking, and nothing is generated), each of
which you can look at before deciding.

- **Looking is free.** Hover an option with a mouse, or move to it with the arrow keys, and the
  whole canvas shows what that Look would do. Nothing is applied, History does not move, and the
  live caption says so — it ends "Press Enter to approve it, or Escape to restore." Escape puts
  your document back; a second Escape closes the group.
- **Applying is a separate press.** Enter on the option you are looking at, or the **Approve**
  button beside the group, applies it as **one** undoable edit. On a phone the first tap shows the
  Look and the second tap on the same option approves it; tapping a different option starts over.
- **One edit per refusal.** After a Look is applied the group closes and says so. Undo works
  normally, and asking again gives you a fresh group.
- **If the document changes while you are looking** — you edit it in another tab, or the canvas is
  busy with a History scrub or a Before/After comparison — nothing is applied and the group says
  what happened. If no shipped option matches the goal at all, the group says so and **Show What It
  Can Do** is still the route.

Two things changed about the plans themselves. Every multi-step plan now **begins with one
inspection step** — a bounded numeric read that costs an observation, never an edit — so the run
has a baseline to measure its own work against. And steps whose effect is honestly predictable now
**carry a prediction** ("Agent predicts: …") that the outcome check measures after the edit; steps
whose effect depends on the image (a colour-range selection, a mask) deliberately predict nothing
rather than inventing a number. This is what makes **Undo & Try Again** reachable for multi-step
runs: an edit that misses its stated prediction can now be measured, undone, and re-attempted under
the same review rules as everything else.

### Continuing from a previous run

When a run ends at `budget-exhausted` or `needs-user-input`, Watch offers **Continue in a New Run**.
Taking it puts the previous goal into a fresh editable draft, and Ask shows a **Continuing from your
last run** card:

> This is a new run with a fresh budget. Its goal is editable, and you will review a new exact
> preview and consent again.

This is not a resume. It creates no run identity, journal, receipt, rewind ledger, or carried-over
authority, and the summary it shows carries no handles, document identities, coordinates,
revisions, filenames, or model text. **Dismiss** removes the card and leaves your goal alone.

Continuing now also keeps your working posture so you do not re-arrange the run: the run source
stays pinned to the one the previous segment actually used, Plan Mode stays as you left it, and
when the previous segment could not serve every part of your goal, both cards list that remainder
under **Not done in the last segment** so you can see what is still open. That list stays on this
device — it never travels to a provider.

Two things are never carried: the preview and the consent. Every new segment prepares its own
fresh exact preview and asks for your consent again before anything is sent. And a continued
segment will not switch provider quietly: if the run source no longer matches the previous
segment's — you changed it, or a connection changed underneath it — the start is refused once with
an explanation, and the next start is an ordinary fresh run on the source now selected.

---

## Run Settings & Privacy

At the foot of the workspace is a collapsed disclosure, **Run Settings & Privacy** (summary shows
the active authority profile and a live turn count).

### Automation Authority

Three profiles. The profile is not chosen here; it follows the rung declared at intake —
**Interactive S** for a reviewed run (`each-mutation`), **Procedure M** for a step list
(`checked-local`) — and the disclosure's summary reports which one is active. The task rung's
allowance is the fixed limits table under [Make It](#fixed-limits-and-copy-admission), not a
profile's meters:

| Profile | Detail, as rendered |
| --- | --- |
| **Interactive S** | Standard run: "Standard run · 20 turns, 4 edits, 12 views · review after every edit". An approved plan instead shows "Current approved plan" with that plan's displayed turn, edit, and view allowance and "listed steps only". |
| **Procedure M** | "Runs locally · up to 16 edits · review after every edit by default; separately approved checked-local spans may include up to four edits" — declared by opening a step list with **Steps**, never chosen here |
| **Project L** | "Durable Batch Treatment · route to Jobs · no interactive mutation" |

Everything in this chapter's Ask/Watch/Decide flow is **Interactive S**. Under **Project L**, the
durable Jobs route, the run surface is replaced with a notice: "Project L is a durable Jobs route. Interactive Gemini and
Reviewed Procedure execution are unavailable here. Open Jobs to plan or monitor Batch Treatment."

While a bounded action or exact recovery holds the execution lease, the profiles are frozen:
"Authority profiles are temporarily unavailable while a bounded action or exact recovery holds the
execution lease."

### The budget meters

Under Interactive S, three meters show live spend: **Turns *n*/20**, **Edits *n*/4**, **Views
*n*/12**. The same numbers appear as burndown bars in Watch while a run is in flight.

### Session Review Policy — the trust dial

A section headed **Session Review Policy**:

> This session-only dial changes how review is presented. It does not save a preference, grant
> execution authority, or alter an active lease.

Three settings:

- **Review Every Change** — the default. "Interactive S. Review each proposed mutation before the
  run continues."
- **Review At Milestones** — available only where a verified Procedure M audit projection exists,
  which means a step list admitted through **Steps**; otherwise it explains why not. Its baseline
  description is
  "Procedure M only: up to four checked-local mutations between exact reviews."
- **Review Destructive Only** — permanently disabled here: "Unavailable in this project."

Changing the dial is a teardown gesture, stated in a warning box: "Changing policy revokes any exact
preview, consent, and unconsumed output, mask, or candidate grant. A fresh reviewed path is still
required before execution."

If milestone review stops being available mid-session, the dial falls back on its own and tells you:
"Milestone review is no longer available for this session, so it returned to Review Every Change.
Existing previews, consent, and unconsumed grants were revoked."

### Session Operation Allowlist

Inside the dial, per-class grants:

> Allowing a class defers its review to the next milestone (segment end or budget exhaustion) for
> this document and run only. Grants are never saved, are not execution authority, and every
> mutation keeps its checkpoint and witness.

Two classes can be allowlisted:

- **Non-Destructive Effects** — "Covers adding, tuning, disabling, or removing scalar-safe
  adjustment and filter effects. No pixels are baked." It does not cover pixel edits, selections,
  transforms, masks, text, exports, deletions, or any other class.
- **Layer Properties** — "Covers visibility, opacity, blend mode, and compatible adjustment-layer
  settings on an observed layer." It does not cover creating, deleting, reordering, merging, or
  rasterizing layers.

Granting takes two clicks: **Allow Until Milestone…**, then **Confirm Allow** (or **Cancel**, also
reachable with Escape). A live grant shows as a chip with its own **Revoke**, plus **Revoke All
Grants**, and the expiry note: "Expires with this document and run, or after 30 minutes."

Anything else is refused outright: "That operation class cannot be allowlisted. Destructive,
selection, spatial, export, and cross-document classes always review every change."

### Agent Operation Policy

Opened from the header button. This is a **tighten-only** policy stored in this browser:

> Choose how much review each kind of agent operation needs in this browser. Every setting here adds
> review; it never grants anything.

Per class you may choose **Allow** ("No policy opinion — this class is reviewed exactly as it would
be with no policy"), **Ask** ("Always review this class before it runs, even when a session grant
would defer it"), or **Block** ("Refuse this class before a review card is ever created"). **Copy
Policy** and **Review Pasted Policy** move it to another browser; **Reset to Catalog Defaults**
removes the stored document entirely.

Your policy always wins over a session grant. If it blocks a class, the operation is refused before
you are ever asked: "Your Agent Operation Policy blocks this kind of operation, so it was refused
before you were ever asked to approve it. Nothing was changed and no budget was used."

### Save Checkpoint to Jobs

A button that stores a safe-boundary checkpoint for a current or restored run. A newly prepared
preview alone does not make it available. It stays disabled without a prepared preview, during a
run, and while a proposal is under review. A restored checkpoint carries **no** execution authority.

This manual save is optional: at every eligible safe boundary Agent Run already writes a
compare-and-swap-protected local recovery checkpoint by itself. After a reload, Agent Run rechecks
the current document and directs you to the required recovery phase — reopen the source, rebind
roles when applicable, or prepare and review a fresh exact preview. If an effect may have settled
unclearly, recovery is quarantined for review rather than replayed, and an interrupted or restored
conversation always requires a fresh review segment.

If another safe boundary arrives while a checkpoint is being saved, Agent Run keeps one pending
request for the latest progress. After a successful write it rechecks the current run and safe
boundary before saving again. It does not automatically retry a failed or refused write. A confirmed
older checkpoint is labeled as earlier progress when newer work is still unsaved; keep the tab open
until current coverage is confirmed. Stop, source replacement and departure retire pending work.

If storage confirms that this run's earlier checkpoint is missing, **Save New Recovery Checkpoint**
offers an explicit replacement at an eligible safe boundary. It consumes that attempt once and
does not recreate a deleted checkpoint automatically. Newer safe progress may wait during the save;
it can update the replacement only after that replacement is confirmed. A failed, unconfirmed or
retired replacement leaves the new checkpoint unconfirmed and does not trigger a retry.

If a checkpoint cannot open because another run or preparation owns the workspace, or its final
read cannot be confirmed, the foreground recovery notice stays separate from background checkpoint
saving. **Show Saved Job** returns to that exact job for inspection. It does not resume execution,
acknowledge the job, or restore earlier consent. Dismissing the notice changes presentation only.

### Park Run & Close

The same save, offered where you actually leave. Closing the workspace over a live run raises the
close confirm, and when a safe checkpoint can be written it offers a third door beside **Keep
Working** and **Close & Discard Run**: **Park Run & Close** saves the local recovery checkpoint to
Jobs first, then closes. If the save cannot be written, nothing closes — the dialog stays open and
says so. Mid-action there is no safe point, so the confirm has only its usual two doors; Stop first
if you want to park. Reloading or closing the tab over a live run asks the browser to prompt first,
whatever your document's saved state.

Park waits for the same checkpoint writer and requires confirmed coverage of the current progress,
including after retaining the goal text. An older saved boundary is insufficient to close the workspace.

Parking also keeps **your own goal text** on this device (never uploaded, deletable, erased with
Erase Local Data). Continuing the checkpoint from Jobs then drafts that exact sentence back into the
goal box — as a draft only. The run itself never comes back: no proposal, no permission to change
anything, and continuing always starts with a fresh exact preview and your consent.

### Google Gemini Transfer Details

This disclosure exists for the local companion and hosted Gemini routes. It is the full, itemised
statement of what that provider turn sends: the displayed goal, an exact bounded preview (never more than
1024 px on an edge), a name-, text-, path- and local-ID-free observation, bounded numeric read
results (only after an inspection, and at most four recent pixel-derived numbers), and up to 24
sanitized progress receipts, with the ceilings for the run spelled out. It never includes a general
editor-command list, raw reasoning, raw model output, file paths, local ids, or a credential. When
Local Outcome Memory is enabled and a separate provider workflow and consent apply, a small,
redacted, classification-only projection of past outcomes may be offered to the provider; it
carries no image data and changes no authority.

The `agentic` artifact puts its direct-provider boundary under **Provider keys** instead. The key
field is write-only; storing a key authorizes nothing. After you select **OpenAI (your API key)** or
**Gemini (your API key)**, a separate per-run checkbox names the recipient, the turn/request ceiling,
the goal and bounded observations that may ride, and that every edit still needs review.

Two more things ride a provider run since the IMP43 round, both bounded and both named where they
happen:

- **A result check can send more than one picture.** When the run verifies an edit, the review may
  carry the current image, the pre-edit image, a locally computed change heatmap, and — if the
  agent asked to look closer at a rectangle — a close-up crop of exactly that area. The consent
  surface names every part before anything is sent (see
  [The consent checkbox](#the-consent-checkbox)), and all the parts together spend **one** visual
  observation, not several.
- **The agent is told how its own edit measured.** After a checked edit or a refused proposal, the
  next turn carries the measured numbers — what was expected, what was observed, and how far short
  it fell — or the closed reason a proposal was refused. These are numbers computed on this device
  from the same receipts you can read; the agent can never write them, and they grant nothing.

When the selected source is the local planner there is no transfer disclosure; in its place is a
plain statement:

> Local planner is deterministic and on-device. It makes no network request, needs no account, and
> every proposed edit still goes through the same review and native Undo.

For **OpenAI (your API key)** and **Gemini (your API key)**, the header names the provider
and Settings describes direct transfer from this browser to that recipient. The local-planner
paragraph does not appear for these sources. **Provider keys** still controls arming, and the
recipient-labelled preview consent describes the exact data proposed for sharing. If an exact
preview locks a source, the header and Settings continue to describe that locked source.

---

## Consent and the exact preview

Nothing runs from a goal alone. The sequence is always: **prepare an exact preview → give consent
for a bounded segment → review each proposal → review each result.**

### Preparing the preview

The primary action in Ask reads **Prepare Exact Preview**, then **Preparing Exact Preview…**, then
**Refresh Exact Preview** once one exists. Until this browser session prepares its first preview,
one quiet line sits under the button: "The agent works from an exact snapshot of your document that
you see first. Nothing runs until you approve each step." It disappears from the first preparation
onward and is never stored anywhere. If the button is disabled, the reason is printed underneath:

- "Describe the outcome you want to continue."
- "Open or create a document before preparing an Agent Run preview."
- "Local automation is not ready yet."
- "Keep or undo each deferred edit in the milestone review before starting a new run."
- "Connect *the run source's provider* before preparing a preview, or switch the run source to the
  local planner." (the provider is named from the active run source, per
  [ADR 0046](../adr/0046-byo-key-browser-provider-transport.md))

When it succeeds: "The exact preview is ready. Review what will be sent, then approve the next turn."
Focus moves to the review heading above the preview. If you started typing or opened a
dialog while preparation finished, focus stays there and **Review waiting** offers a route
back. **Go to review** only navigates; consent stays unchecked. If preparation fails, focus
returns to **Prepare Exact Preview** when it can do so without interrupting your typing.
Watch then shows the preview image with its exact encoded size — "Encoded preview: *W* × *H* px.
Inspect the full canvas at 100% for fine artifacts."

[![Agent Run exact preview with the local no-network acknowledgement still unchecked](../screenshots/agent-run-local-preview.jpg)](../screenshots/agent-run-local-preview.jpg)

<sub>Keyless local planner · exact reviewed preview prepared · no-network acknowledgement still unchecked · no proposal or edit has run · click for full resolution</sub>

### The consent checkbox

Under the preview, the consent control. Its wording depends entirely on the run source.

**Local planner (the shipped path):**

> The local planner runs entirely in this browser: this exact preview, your goal, and observations
> are used only on this device. No network request is made and nothing is sent to any provider.

with the checkbox reading "I approve running the deterministic local planner against this reviewed
exact preview for a segment of up to 20 turns and 4 edits. Nothing leaves the browser, and review is
required after every edit."

**Gemini companion (local development only):**

> Interactive S sends Google Gemini this exact preview, your displayed goal, provider-safe
> observations, and bounded progress receipts for this reviewed segment. Do not send sensitive
> imagery.

with a matching checkbox and a note that later turns in the consented segment may send the goal,
observations, and sanitized receipts, and that typed mid-run feedback also leaves the device and
consumes a turn. The limit on Stop is stated in **Google Gemini Transfer Details** rather than here:
"Stop can discard a late result and prevent new local actions, but it cannot retract content already
sent to Google."

**Direct OpenAI or Gemini source (`agentic` artifact only):** the **Provider keys** arming checkbox
first authorizes spending the selected stored key for this run. The exact-preview consent then names
the real recipient, the bounded image parts and observations that may leave the device, and the
per-turn review boundary. Changing the source, document, or run withdraws the arming grant; storing a
key never substitutes for either arming or preview consent.

Under a provider source, when the review about to be consented would carry more than the single
current image, one extra sentence appears above the checkbox naming exactly what rides — for
example: "This review sends the current image, the pre-edit image, a change heatmap, and a
close-up crop of the 300 × 200 px rectangle at (10, 20) to the provider." The close-up exists
because the agent may ask to inspect one rectangle of the document more closely; you see the
crop's exact pixel size and position in that sentence before anything is sent. Everything the
sentence names travels together as **one** visual observation against the run's budget — a
multi-part review is one consented look, not several.

Both variants end with the same limit: **"This does not grant edit, region, treatment, or UI
authority."** Consent is permission to *proceed with the segment*, not permission to change the
document. Each individual edit is still approved separately.

### Keeping reviewed previews for the rest of a segment

After at least one mutation, a post-commit review may offer a second, initially unchecked checkbox.
It is disabled until you consent to the preview directly above it. The rendered local-planner copy
begins **Keep using reviewed previews on this device for the next *N* edits in this segment**; the
provider variant begins **Keep sending bounded previews to** the named recipient **for the next *N*
edits in this segment, without asking again**.

The word **edits** in those strings is imprecise. The runtime stores *N* as a visual-observation
allowance: the smaller of the remaining visual-observation budget and four. Each later preview
observation that the grant consents automatically spends one; the already consented preview where
you check the box spends none. This is preview-use or preview-transfer consent only. It never
resolves a proposal, advances a paused run, or grants a result decision; the one-proposal automatic
undo choice described below is a separate control.

A live chip shows the remaining count and a 44 px-high **Stop** button. Stop revokes the grant
immediately; reaching zero returns to asking on every preview, and any unspent grant expires after
30 minutes. On a later preview that the grant consented automatically, unticking the primary preview
consent also revokes it. On the manually consented card where you created the grant, use **Stop**.
Changing the source or goal, ending the run, or any other consent teardown also removes the standing
grant.

### What breaks consent

Consent for a segment ends when any of these happens, and a fresh exact preview is then required:

- You edit the goal.
- You change the run source.
- You change the Session Review Policy ("You changed the review policy, so the earlier preview and
  consent no longer apply.").
- You change what the intake declares — the pace, a marked region, or an admitted step list — so
  the run would be minted under a different rung.
- You press **Stop**, or the run ends.
- A fresh visual check is needed and neither a live plan-preview grant nor a live segment-preview
  grant covers it ("Checking the result means sending a fresh picture of the document. Prepare a new
  exact preview and give consent to continue.").

---

## Watch: while the run works

### The status panel

One card, always saying which of five things is true, in words as well as colour:

| Label | When |
| --- | --- |
| **Idle** | Nothing in flight. |
| **Working** | Preparing a preview, requesting a turn, or applying an action. Carries a spinner. |
| **Waiting for you** | Awaiting consent, or paused for your decision. This is the only state that takes an accent border — an accent edge means "this is blocked on you". |
| **Finished** / **Stopped** | The run settled. |
| **Failed** | The last step failed and nothing is in flight. Announced as an alert. |

Under the label is the current status sentence — one of a closed set of local strings, never model
text. During a provider turn the panel also shows the four ordered stages of that turn as ticks:
"Preparing one bounded turn for Gemini…", "Request sent to Gemini…", "Receiving Gemini's response…",
"Validating the proposal on this device…". The local planner's equivalent is "The local planner is
choosing one bounded next action on this device. Nothing leaves the browser."

Narration the model itself produced, where it exists, appears in exactly one place and is always
labelled **Agent says**. It is never mixed into a status line, a plan, or a receipt.

### The budget HUD

While a run is live, a **Run budget meter** shows burndown bars grouped by the two kinds of budget
(see [Cost budgets are not authority budgets](#cost-budgets-are-not-authority-budgets)):

- **Capacity** — turns and visual observations. A new run refills these.
- **Authority** — edits. A new run does not refill your exposure to unreviewed change.

Each axis reads "*Label* *used*/*cap*" plus a pressure word once it stops being ample, and each is a
`progressbar` for assistive technology. Only **critical** and **exhausted** pressure interrupt a
screen reader. Beneath the bars is the **Elapsed** clock. Provider latency deliberately does not
appear here; it lives in the step journal in the Ledger, where it can be accurate.

### The controls

- The primary button changes label with the run's state: **Ask Local Planner For A Proposal** /
  **Ask Gemini For A Proposal**, **Planning Locally…** / **Waiting for Gemini…**, **Applying Local
  Action…**, **Review & Continue**, **Go to Proposal Review ↓**, **Prepare Recovery Preview**.
  While a proposal is waiting for your decision, **Go to Proposal Review ↓** stays enabled and
  moves focus to the proposal card in Decide below. It approves nothing and starts no new turn.
  Choose **Approve** or **Start Over** beside the exact values being reviewed.
- **Pause** appears while a run is in flight. "Pausing. The action already running will finish
  first."
- **Stop** appears in the same row while running: "Stopping. Nothing new will start and any late
  results are thrown away, though an action already running may finish first."
  In a browser-provider run, it also immediately revokes that run's key authorization. A fresh
  run requires renewed provider arming and preview consent.
- Before a run starts, a prepared preview offers **Discard Preview**. This discards the preview
  and its consent; the document is unchanged.
- After a run, with no work in flight, the same button becomes **Clear Run & Receipts**, and the line beneath says
  exactly what it costs you: "Clear Run & Receipts keeps applied edits, which remain undoable. Use
  Undo to revert an edit."

A known mechanical failure shows **What Happened**, **Document**, and **Try Again** facts,
followed by one **Prepare New Exact Preview** action and one **Clear Run & Receipts** action.
Preparing again requires fresh preview consent. Uncertain edits keep their guarded recovery.

The line under the primary button always states what will happen next: "After the local review
above, Agent Run presents each proposed mutation for explicit local approval. An approved reversible
edit then pauses at Applied — Review Result."

---

## Decide: reviewing a proposal and a result

### The proposal card

[![Agent Run local proposal decision with the predicted effect, Approve, and Start Over visible](../screenshots/agent-run-local-proposal-review.jpg)](../screenshots/agent-run-local-proposal-review.jpg)

<sub>The shipped keyless planner stopped before approving the proposed edit · the exact 0.1 Brightness and Contrast values are asserted in the review region above this card · revision and History remain unchanged, with zero requests to a non-app origin · click for full resolution</sub>

When a proposal arrives, Decide shows its exact bounded values under **Exact proposal review
details** — **Target**, **Operation**, and every bounded value, or "Bounded values: none" — closing
with:

> These exact bounded local values will be checked again before this reversible edit can run.

If the proposal states an expected measurement, it is shown as a line beginning **Agent predicts:**
— for example "median brightness +2% to +8%". The label is deliberate: the prediction is the
agent's own claim, not the system's, and it is what the verdict badge will later be judged against
— the prediction is the agent's; the measurement against it is made on this device. Expectations
render in percent with at most one decimal; the underlying measurement, receipts, and journal keep
the exact basis-point values.

For a retry-eligible mutation under the default **Review Every Change** posture, the prediction also
has an initially unchecked, per-proposal checkbox:

> Undo automatically if this misses the prediction above

Its supporting copy is explicit: "Optional and off by default. If this misses the prediction above,
the edit is undone and the planner tries once more — the new attempt still comes back to you for
review. Applies to this one proposal only and never carries over." Checking it neither approves nor
executes the proposal. If you then approve that exact proposal, the workspace mints a one-use grant.
When a matching result misses the displayed prediction and the operation is still eligible for
repair, that grant attempts the revert without a later **Undo & Try Again** click. A proven undo is
recorded and returns the edit allowance while the run-wide refund limit has room. It opens a
re-attempt only when the attempt and convergence limits also allow one; otherwise the repair loop
ends. When a re-attempt is permitted, its new proposal still returns for ordinary review. A stale or
mismatched grant falls back to the ordinary repair-decision path below, which offers **Undo & Try
Again** only when those same limits allow it.

### Previewing the proposal, and comparing exact options

Where the change is previewable, **Preview** shows its exact result. On-device proposals
already shown on the canvas use **Show on Canvas** to return to that view. **Compare Options**
appears when the proposal has at least two distinct, valid adjustable options.
Continuous strength is available only when the entire edit has an adjustable amount;
visibility, blend-mode and parameterless edits keep their exact review without a strength control.

> Previews render locally in a disposable branch that is restored before anything else happens. They
> apply nothing and consume no run budget.

The rendered image is captioned "Uncommitted preview: *W* × *H* px. Approving above is still the
only way to apply this edit." **Compare Options** opens one focused local preview with **Subtle**,
**Proposed**, and **Strong** choices. Every choice names its exact adjustable values and units before
you use it. **Proposed** starts selected; arrow keys move through the radio choices, **Back to
Proposal** restores the ordinary review, and choosing reports "Staged a different option. Nothing
was applied and no budget was used — review the exact values, then approve when you are ready."
The chosen option still returns to the separate proposal review; it is not approval.

Some proposals cannot be previewed, and the surface says so rather than pretending: "This kind of
change cannot be previewed on this device. Review its exact values before approving."

### Frame suggestions: what the frame did to the pixels

While a frame is on the canvas, a **Frame suggestions** region beneath the frame chip carries at
most two measured readings of that exact frame — for example `Printer — Highlight clipping
increased 2.4%. Protect.` Each reading is taken on this device by comparing the committed
photograph with the speculative frame you are looking at, and it is re-taken when the frame
changes: move the strength handle and the readings describe the position you moved to, while a
position that clips nothing has nothing to say. Checks that could not be measured are stated
("2 checks not measured") rather than reported as clean, and the region carries the evaluator's
own standing sentence: these checks measure whether the pixels moved as the run claimed, not the
photograph.

The readings are advisory and carry no authority. Nothing in this region keeps, reverts, rewinds,
re-scrubs, or approves anything; **Approve** is still the only press that applies a frame, and
`Approve Plan` is still the only press that approves a plan. A reading offers to switch you to
another frame only when one is already registered in the same list, would actually reduce the
measurement it names, and introduces no new clipping — otherwise it is plain text rather than a
control, because a greyed button would imply an action exists.

The first release speaks about clipped highlights and clipped shadows only. The other six checks
are measured and available in detail, but stay out of the two-reading line until their accuracy has
been established against a dated review corpus. Nothing measured here leaves the device, and
provider runs are unchanged.

The same readings appear in two more places, and both describe pixels rather than offering
anything. Under an **Instant** window's run-history filmstrip, each frame carries the readings of
its own edit — the comparison is always that edit against the state immediately before it, never
against whichever frame you happen to have selected — so moving along the filmstrip tells you which
edit introduced what. A history frame is a committed state, so its reading is text with no control
at all: selecting one still only previews it, and `Rewind to This Point…` remains the only thing
that reverses anything. And while a **Look** finding is auditioning its correction, the same
reading appears beside it on a phone, describing the staged correction against the photograph it
was measured on; it goes away with the audition. An edit or a frame that was not measured shows no
reading line rather than claiming that its checks came back clean.

### Why this step?

A collapsed, locally derived disclosure titled **Why this step?**. It states, in words, the facts a
decision actually rests on: **What it does**, **Scope**, **Capability**, **Availability**,
**Operation class**, **Destructive?** ("Not destructive" / "Consequential" / "Changes nothing"),
**Reversibility**, **Authority**, **When is this reviewed?** ("Reviewed now, by you" or "Deferred to
the next milestone"), **Expectation**, and **Source**. It approves nothing.

### Your four answers

The **Agent Run Conversation** card carries the decision buttons:

- **Approve** — apply this one edit.
- **Start Over** — reject this proposal and return to the editable request. The request stays in
  the field, which receives focus unless you have moved to another control or opened a dialog;
  prepare a fresh exact preview before starting another run.
- **Stop** — end the run.
- **Reject with feedback** — a text field (1–500 characters) that steers the *next* turn instead of
  starting over, sent with **Send Feedback & Continue**. Under a provider run this is the one thing
  that sends your own typed words. The explanation names the run’s recipient, Google Gemini or
  OpenAI. Feedback stays within the consented segment, uses one turn and grants no edit authority.
  If you have not given the consent that names typed feedback, it is refused and nothing is sent.
  The ready status marks feedback prepared for continuation; it does not confirm delivery.
  Unsent text stays through Preview and Compare Options. Choosing a different proposal retains it
  with a reminder that it was written for the previous proposal. Choose **Use Feedback for This
  Proposal**, complete an edit, or **Clear Feedback** before sending. Reuse sends nothing, and a
  cancelled or unchanged text composition does not reconcile it. Stop, Start Over, approval or a
  new review retires the draft; it is not saved in a checkpoint.

### After an edit is applied

An approved edit pauses the run at **Applied — Review Result**:

> One change was applied to the document, and it returned a valid receipt. You can undo it. Nothing
> has checked how it looks yet, so review the result.

Decide then shows the before/after evidence and two answers, **Keep Result** and **Undo**.

**The diff viewer.** Where both a before and an after raster exist, they are shown through an
interactive comparator with a segmented **Comparison mode** control: **Side-by-side**, **Wipe**
(draggable and arrow-key divider), **Onion-skin** (an **After opacity** slider), and **Heatmap**
(a locally computed **Change heatmap**; unavailable modes say "No heatmap was produced for this
checkpoint"). A **Changed parameters** row lists each scalar delta as its own chip. The images are
locally derived and the captions are local text — no model prose enters this component. There is no
zoom or pan; the fit is fixed.

**Reviewing on a phone-width screen.** Below a 900px viewport the whole workspace becomes a
full-height modal sheet, and every review layout responds to the panel's own width rather than the
window's: whenever the panel is narrower than 480px, the before/after pairs and the Keep/Undo
answer pair stack full-width instead of splitting into a cramped two-up. **Side-by-side** in that
stacked form is the intended phone diff — Before above After, no gesture needed. **Wipe** and
**Onion-skin** work by touch as they do by mouse: the wipe divider is a 44px-wide drag handle
(full-size even when parked at either edge), and page scrolling never steals its drag. One rule
holds on every pointer type: a decision is only ever a press on a labelled button. Swiping,
flicking, long-pressing, or double-tapping a review card keeps, undoes, approves, or reverts
nothing.

**The verdict badge.** If the step declared an expectation, an advisory badge follows:

| Verdict | Label |
| --- | --- |
| pass | **Matched expectation** |
| fail | **Did not match expectation — undo recommended** |
| unverifiable | **Not verifiable** |

Beneath it, always: "This check is advisory. It never keeps or reverts an edit by itself."

**Saving a planning example.** An optional checkbox, **Save a local planning example**, off by
default: "Stores only closed local capability/action classifications and fixed result counts for
future local planning; never your goal, provider text, document IDs, pixels, previews, or receipts."
This is **Local Outcome Memory**: opt-in, typed outcome classifications rather than your goal text,
pixels, names, paths, or provider output. **Keep Result** records an example only for a closed,
human-accepted, proven-settled result, and the store is an advisory local ranking aid — it grants no
authority and changes no proposal.

### The repair offer

If an edit misses its stated expectation, Decide offers to undo it and try a different approach.
The card is headed **Undo This Attempt & Try Again?**:

> This edit didn't do what it said it would. You can undo it and let the planner try a different
> approach — an undone attempt doesn't count against this run's edit limit. Nothing is undone until
> you choose, and a new attempt still waits for your review.

It shows **Attempt *n* of 3 for this expectation** and the measured per-metric gap in exact
percentage points (“median brightness — 2.4 percentage points short of the expected change”).
Small nonzero gaps remain visible. The exact basis-point telemetry
(comparator, observed value, target band, signed shortfall) sits behind the collapsed
**Measurement details** disclosure and in the receipts — the audit trail stays basis-point exact.

The measurement now also teaches the agent. On the turn after a verdict, the planner or provider is
told — as numbers, never prose — what was expected, what was measured, and how far short each
metric fell, and the pre-edit inspection numbers are kept beside the fresh ones so it can compare
its own before and after. A re-attempt is therefore aimed rather than blind. These figures are
computed on this device from the same receipts you can read; the agent can never write them, and
they grant nothing — an informed re-attempt still waits for your review like every other proposal.

Your two answers are **Undo & Try Again** (styled destructively — it discards an applied edit in one
click) and **Keep Reviewing**.

Under the default **Review Every Change** posture, leaving **Undo automatically if this misses the
prediction above** unchecked keeps the ordinary boundary: your later **Undo & Try Again** click is
what performs the revert, and the refund rests on that revert being proven. If the one-use opt-in
grant still matches an eligible failed result, the run instead attempts the authorized revert
automatically. A proven revert is recorded and returns allowance when the run-wide refund cap permits;
it advances to a re-attempt only if the attempt and convergence rules also permit one. Review deferred
to a milestone is the separate automatic path. See
[Repair economics](#repair-economics-what-a-failed-attempt-costs).

### Milestone review

If review was deferred to a milestone, Decide shows **Milestone Review — Deferred Edits**:

> These allowlisted non-destructive edits were applied with their checkpoints and journal receipts,
> and their exact review was deferred to this milestone. Keep or undo each edit before this run can
> finish. Undo works newest first.

Each card shows its turn, its before/after evidence through the same diff viewer, its verdict badge,
and two answers: **Keep Edit** and **Undo Edit**. On a card whose verdict is *fail*, one plain
sentence follows the badge: "Undo is the recommended answer for this card." — words only, by
design; the visual hierarchy of the two answers does not change, because the verdict is advisory
and salience would lend it authority it does not have. Cards are listed newest first because undo
is only provable newest first. Until you settle them all, a new run is blocked with "Keep or undo
each deferred edit in the milestone review before starting a new run."

A deferred edit that misses its expectation is undone automatically. Because review was already
deferred here, this path needs no per-proposal repair checkbox. It is one of the two repair paths
that may revert and re-attempt without a later click; the other is the one-proposal opt-in under the
default posture above (see [Repair economics](#repair-economics-what-a-failed-attempt-costs)). The
run stays open for that re-attempt rather than closing: "That edit did not match its stated
expectation, so it was undone and its edit allowance was returned. The run is still open; prepare a
fresh preview and consent to let it try a different approach."

### Undoing the whole run, or part of it

Two controls sit at the bottom of Decide once a run has proven changes — on every run, a **Make
It** task and a reviewed run alike, because a task's edits land in the same History. The checkpoint
list and the newest-first **Keep** / **Undo** cards above them render for every run on the same
terms.

**Undo This Entire Run…** takes two presses. The confirmation names exactly what will happen:

> Rolling back will press native Undo *N* times to remove this run's *M* committed changes,
> returning the document from revision *A* to revision *B*. Each undone change stays available to
> native Redo in History.

Then **Confirm: Undo Entire Run** or **Cancel**. On success: "Rolled back this entire run: *N*
changes undone with native Undo; the document returned to revision *B*. Redo remains available in
History."

**Rewind to Checkpoint *k*…** does the same for a point *inside* the run, keeping the earlier
changes ("Or return to a point inside this run, keeping the earlier changes"). Same two-press shape,
same wording discipline, same native Undo underneath.

Neither control uses a timer, auto-confirms, or retries an unverified outcome, and an open
confirmation is withdrawn the moment its plan stops being valid. An unavailable plan explains itself
as a quiet line rather than as a disabled mystery button.

### Saving a settled run as a procedure

Once a run has a terminal receipt, **Reuse This Run** can produce exact source-only Procedure V3
JSON through **Copy Procedure JSON** or **Download Procedure JSON**. A fully finished, settled run
also offers **Save to Skill Library** under a local lineage name you choose. Saving creates the next
immutable device-only version and does not bind, preview, import, or run it. A separate **Review
Saved Skill** gesture opens the verified durable source in the steps pause of this workspace's
intake, with empty role bindings; schedule acknowledgement, an exact preview, activation, and review are required again.
Proven partial runs keep the portable JSON actions but cannot enter the Skill Library through this
card. See [Reviewed Procedures](reviewed-procedures.md#how-do-i-record-a-procedure-from-a-run) for
the source and refusal boundaries.

### Applying a settled run to more images

Beneath the procedure block, a settled run with at least one committed edit may offer **Apply This
Result to More Images** (ADR 0028). The offer appears only when *every* committed edit can be
expressed as a reusable automation recipe step — photo actions, portable looks, plain text layers,
explicit canvas resizes, and (ADR 0030) newly added non-destructive effects, adjustment layers,
and layer-property edits, which mint as **mint-only steps** carrying the exact values you
reviewed, frozen at mint. When any edit cannot (selection, mask, or layer-stack changes,
transforms, edits to an *existing* effect, restricted photo actions), the card withholds the offer
and lists exactly which edits blocked it, one closed line per edit — a partial recipe that
silently dropped a committed edit would claim to replay a result it does not produce.

Accepting does three local things and then stops: it saves a recipe draft named **Reviewed Agent
Run Result** (tagged `agent-run-recipe-mint-v1` so Jobs rows show its reviewed interactive origin)
into this device's custom recipe library, adds the current image to the local project you chose (or
a fresh one), and opens the existing **Automate Project** workspace. Nothing is queued by the
offer: the workspace still requires its own project review, target selection, test photo, and
explicit queue action, exactly as for any hand-written recipe. The draft carries no goal text and
no document identity — only the closed recipe steps themselves; layer-scoped edits replay on each
batch image's active layer.

**Save Recipe & Open Automate Project** reports recipe storage separately from adding the photo
and opening the project. **Check Saved Recipe** compares the exact retained ID and full recipe;
**Retry Saving This Recipe** keeps that identity. A confirmed retry requires an explicit Continue
before the first photo handoff. The existing photo-addition path can return without a durable
storage acknowledgement, so its result remains labelled unconfirmed.

When the project identity is known, recovery opens that project without adding the photo again or
creating another recipe. Otherwise use the retained recipe details and Projects. Departure, Stop,
Clear or source/History changes retire the attempt; already-issued native work may still finish.
None of these recovery controls queues a job or repeats the photo handoff automatically.

Mint-only steps exist *only* because this mint saved them: they are valid in your recipe library
and the project batch lane when the recipe carries the mint tag, and every import or
provider-plan path — pasted recipe JSON, agent commands, Full Project plans, AI-treatment
artifacts — refuses them outright (`minted-step-not-ingestible`), even if something forges the
tag (ADR 0030).

### When a goal needs a region

Some goals are recognised as spatial. Such a goal never reaches a provider: the run **pauses in
place** into the region pause — the same
[Local Region Treatment](ai-and-automation.md#mark-regions-locally--local-region-treatment) lane
that **Mark a region** opens before a run — and the workspace reports the run as paused while it
is open. The pause states its authority plainly:

> Region processing stays local. This workflow starts with no mask, treatment, approval, or
> execution authority from Gemini.

Agent Run may suggest an outline, but you redraw or explicitly accept it: "You mark the regions and
choose the treatment — Agent Run does not." **Return to This Run** settles the pause and resumes
the run; cancelling it returns you to the run with nothing settled. Either way the run's identity,
counters, and grant survive: the pause spends no turn, provider request, observation, or edit
attempt, and it narrows the grant rather than widening it.

---

## The Ledger drawer

Open it with the **Ledger** button in the workspace header. It holds two things: this run's evidence,
and your stored history.

### This run's receipt

- A handoff summary — "Local, bounded handoff: *N* journal entries and *M* numeric inspections. It
  is not saved to Jobs." — with **Copy Run Receipt** and **Download Run Receipt**. The receipt
  contains only the bounded model/profile and budget labels, the run state (including an in-flight
  `active`), safe journal fields, and numeric-inspection summaries, and it reports proven mutations
  separately from mutation-authority units consumed. It omits the goal, preview and image bytes,
  local ids, paths, provider output and ids, reasoning, and credentials. It is not a durable Job, a
  billing or provider record, proof that a download saved, or permission to continue a run.
- **Step journal** (open by default, with its own step count) — one row per step: `Turn n · kind ·
  tool`, then `outcome · sideEffect · revision A → B · summaryCode`. A reverted repair attempt is
  highlighted so you cannot skim past it. Where a provider was used, the provider latency line
  follows: "Provider requests *n* · last *n* ms · max *n* ms".
- **What happened, in order** (open by default, with its receipt count) — the operator-facing
  timeline, each row headed **Preview Ready**, **Applied — Review Result**, **Review Required**,
  **Local Check Complete**, **Local Review Opened**, **Skipped**, **Stopped Safely**, **Needs
  Attention**, or **Run Update**.
- If any attempt was reverted, a **Repaired run** notice: "Repair: *n* reverted attempts, *m* edit
  allowances returned. Each was proven undone and left nothing to review." plus "Every attempt,
  including each reverted one, is still recorded in this run's step journal."

Where a mixed goal was partitioned — the on-device planner served some clauses and handed the rest
back — the receipt carries that remainder so "partially done" can never read as "done" in the
durable record. The receipt tail (and the stored run's detail in Run History) repeats the plan
card's wording under **"Not included in this run — these stayed yours:"**, listing each of your own
unserved clauses with its reason, and the copied or downloaded receipt carries the same
`unservedClauses` list — your own trimmed clause text plus a closed reason code, never model text.
Runs that were not partitioned carry no such section at all.

### Run History

A collapsed disclosure, **Run History** — "Recent run receipts · stored on this device only".
Opening it loads **Agent Run History**:

> Stored on this device only. Receipts and goal text never leave this browser and can be deleted at
> any time.

If saving the current run's receipt cannot be confirmed, a notice appears above **Run History**,
even while it is collapsed. Applied edits remain unchanged. This notice concerns that receipt;
loading the existing history list can still succeed. The app does not automatically retry the
append. A later run, Clear, or a different document retires the earlier notice.

Up to **50** terminal runs are kept, newest first, in a browser-local database. Each row shows its
outcome tone, when it ended, its terminal status, its proven-edit count, an outcome badge
(**Matched expectation** / **Did not match expectation** / **Not verifiable**) and, where relevant,
**Repaired · *n* reverted attempts**, plus the first 80 characters of your goal.

**Insights.** A collapsed **Insights** disclosure above the list — "Outcomes, tools, and effort
across stored runs · this device only" — charts stored run outcomes by tone, turns per stored run,
mean provider latency per stored run, and recorded stop reasons. It reads no store of its own and
starts nothing.

**Compare.** **Compare Runs** turns on selection checkboxes; pick exactly two, then **Compare
Selected Runs**. The toolbar states the caveat up front: "Receipts carry no document identity, so
this compares run shape, not the same image." The dialog (**Compare Two Agent Runs**) shows the
**Earlier run** and **Later run** side by side with an aligned journal (**Changed**, **Only in the
earlier run**, **Only in the later run**) and whole-image metric deltas, plus explicit **Comparison
caveats** where a comparison could not be made.

**Replay.** **Replay Stored Run** opens a step-through viewer for one stored receipt. It reads
stored local data only — it starts nothing, re-executes nothing, approves nothing, and sends nothing
anywhere; receipts carry no pixels, so it walks the run's events and numbers rather than its images.
Controls are **Previous Step** / **Next Step**, a **Replay position** slider, and **Play Replay** /
**Pause Replay**. From the keyboard: ← and → step one frame, **Home** and **End** jump to the ends,
and **Page Up** / **Page Down** jump between turns. Automatic playback is switched off entirely when
the device requests reduced motion, and the viewer says so.

The first time you open **Replay Stored Run** or **Compare Selected Runs** in a session, a short line
says which one is loading while its code arrives.

**Opening one run.** Selecting a row shows the goal you typed, an outcome card, **Stored run
measures** (Turns, Proven edits, Mutation authority, Visual observations, Elapsed, Provider
requests — the three budgeted ones stated against their allowance), the stored step journal, and any
numeric inspections. Actions:
**Copy Run Receipt**, **Download Run Receipt**, **Use as New Goal**, **Replay Stored Run**, **Delete
Stored Run**, and **Back to Stored Runs**.

**Use as New Goal** drafts the stored text and nothing else: "Goal text returned for a new draft. No
run started and no consent was granted."

**Deleting.** Both deletions confirm, and both say what survives:

> Delete this stored Agent Run? Its receipt and stored goal text are removed permanently. Applied
> edits in your documents are not affected. This cannot be undone.

with **Delete Run** / **Keep Stored Run**, and **Clear All Stored Runs** / **Delete All Runs** /
**Keep Stored Runs** for the whole list.

---

## The keyboard path

Agent Run has its own keymap, live only while focus is inside the workspace and never while you are
typing in a field or inside a dialog. Open the cheat sheet with **⌥K** (macOS) or **Alt+K**
elsewhere — that chord is the way in, and the dialog itself is titled **Agent Run Keyboard
Shortcuts**.

| Chord (mac / other) | Action | Live when |
| --- | --- | --- |
| **⌘↩** / **Ctrl+Enter** | Prepare the exact preview when that is the next step | Before a preview exists, when Prepare is enabled and nothing is pending |
| **⌥P** / **Alt+P** | Prepare or refresh the exact local preview | Before the run, when Prepare is enabled |
| **⌥S** / **Alt+S** | Stop the active run | While the run is working |
| **⌘↩** / **Ctrl+Enter** | Approve the proposal under review | When a proposal is waiting for you |
| **⌥R** / **Alt+R** | Start over instead of approving | When a proposal is waiting for you |
| **⌥F** / **Alt+F** | Move focus to the reject-with-feedback field | When a proposal is waiting for you |
| **Esc** | Return from the open Compare Options sheet | While that sheet is open |
| **⌥K** / **Alt+K** | Open this shortcut list | Any time |

Points worth knowing:

- The cheat sheet is generated from the same table the keystrokes resolve against, and marks each
  row **Not available right now** when its control is unavailable — in text, not by dimming alone.
  "A shortcut whose control is unavailable right now does nothing at all; it never queues an action
  for later."
- **⌥S** stops a *running* run only. It can never reach the button's other face, **Clear Run &
  Receipts**.
- **⌘↩** / **Ctrl+Enter** appears twice above on purpose: the chord names the *current primary
  action*. While a proposal is waiting it approves; otherwise, before a preview exists, it
  prepares one. The two states can never be live at once, and a chord whose action is unavailable
  still does nothing at all.
- `Cmd+Enter` inside the goal field is a separate binding, owned by the field rather than by this
  keymap, and it follows the same primary-action rule — see "Ask: stating a goal".
- A held key does not re-approve, re-stop, or re-prepare; auto-repeat is ignored.
- The editor's own tool shortcuts are switched off inside the workspace, so typing a bare letter in
  the goal field will not change your active tool.
- When the workspace opens — and each time you use an entry point while it is already open — focus
  lands on the goal field, and it never takes focus away from somewhere you deliberately put it.
- If a plan or proposal arrives while you type or use a nested dialog, **Review waiting** announces
  the decision without moving your caret. **Go to review** brings the current decision into view;
  it does not approve or reject anything, and an open nested dialog keeps focus until you leave it.

---

## Keyless on-device planning versus provider runs

This is the single most important boundary on the surface.

**What ships in the default built app (hosted, installed, or offline):** the whole Agent Run
workspace, with the **deterministic on-device local planner** always available. That source needs no
API key, account, companion process, backend, or network request. This became true in ADR 0024;
before it, every production build tree-shook Agent Run away entirely.

**What is local development only:** the **Gemini companion**. It requires a local Vite `serve`
server started with the Keychain-backed wrapper —

```
~/.config/ai-keys/run.zsh npm run automation:agent-companion
```

— and its transport, provider endpoint, and model identity are **absent from build output**. In a
built standalone app the **Run source** disclosure offers only **Local planner**, the header pill
reads **On-device**, and the Google Gemini transfer disclosure does not exist.

**Separate `agentic` artifact:** ADR 0046 defines an opt-in build that can offer browser-native
OpenAI and Gemini sources using a key the operator supplies. Those transports are compiled out of
standalone and hosted artifacts. Saving a key only makes its source selectable; it does not grant a
request. A run still needs its explicit source choice, exact preview, arming/consent gesture, and
per-edit review. The key stays in the client-only Library database and is never written to a project,
recipe, receipt, export, or Cloud backup; its only purposeful egress is to the provider the operator
selected. See [ADR 0046](../adr/0046-byo-key-browser-provider-transport.md).

Agent Run's UI is gated by `__AGENT_RUNS__`, which defaults on in every build. The same-device
companion is gated separately by `__LOCAL_AI_COMPANION__`, which is only ever true under `serve`
with `GIMPSHOP_LOCAL_AI=1`; direct BYO-key transports additionally require the distinct
`__AGENTIC_PROVIDERS__` artifact gate.

**A cost you should know about.** Agent Run's code is downloaded on demand, not at install. The
current bundle gate reports its size; this manual does not pin that volatile build output. The
feature body arrives the first time you open the workspace and is cached from then on. Opening it
for the first time **while offline** will therefore fail in the ordinary
"not cached" way rather than silently.

**The on-device planner is small, and honest about it.** It serves a closed set of explicit
non-destructive commands. When your goal is outside that set it refuses before anything runs: "The
local planner serves a small closed set of explicit non-destructive commands, and this goal matches
none of them. Try a local planner starter, or use the manual editor." Where a companion *is*
available, and only there, that refusal adds "The Gemini source may handle it."

A refusal is a redirect, not a wall: beneath the refusal notice a secondary button, **Show What It
Can Do**, expands the **Starters & Recent Goals** disclosure below and moves focus there, so "then
what *can* it do?" is answered by the same list a starter click drafts from. The button changes
nothing about the refusal itself and runs nothing.

Whichever source proposes, **the review pipeline is identical**: same validation, same checkpoints,
same exact preview, same approval, same Undo.

---

## Budgets: what the agent may spend versus what it may change

### Cost budgets are not authority budgets

Agent Run classifies its budgets structurally before it tunes any number (ADR 0025):

- **Cost budgets** are provider-capacity settings — turns, visual observations, planning rounds,
  output tokens, dispatch interval. Raising one lets the agent *look and think* more.
- **Authority budgets** are document-control settings — the mutation count, the requirement for your
  confirmation, UI gates, and the command allowlist. Raising one lets the agent *change* more without
  review, and that always requires its own decision record.

The live grant for an Interactive S run is **20 turns / 4 edits / 12 visual observations**. The
protocol's outer ceilings are 32 turns, 8 mutations, and 24 visual observations, and the retained
journal is capped at 48 entries. A provider turn may make one initial request plus one same-turn
correction, so the overall request ceiling is twice the active turn grant, and each request is
capped at 4,096 output tokens. The budget HUD
groups the meters by exactly this distinction — **Capacity** and **Authority** — and states what
running out of each one costs you, because "Edits 3/4" is frightening until you know it is a ceiling
on unreviewed editing rather than a countdown to a locked-out application.

Running out is a normal, stated outcome, not an error:

- "This run has used all of its turns, so nothing more will start. Review the result, or prepare a
  new exact preview for a new run."
- "This run has used all of the changes it was allowed to make. Review the result, or start a new
  run."
- "This run has used all of its visual checks. Start a new run to keep going."

### Repair economics: what a failed attempt costs

A repair attempt that is **provably reverted** returns the mutation-authority unit it consumed
(ADR 0026). The rules, exactly:

- **Only a proven revert refunds.** A failed, partial, or unproven revert refunds nothing and ends
  the repair loop for that step immediately: "A failed attempt could not be proven undone, so nothing
  further was attempted and the run is closed."
- **At most 3 attempts per expectation**, and **at most 8 reverted attempts per run**. Reaching
  either stops the run with its own distinct message.
- **A non-converging loop stops early.** If an attempt does not move the measurement strictly closer
  to its target than the previous one, the run stops rather than trying the same thing again: "A
  repeated attempt did not get any closer to the stated expectation, so the run stopped instead of
  trying the same thing again. The document was left unchanged."
- **Cost budgets are still spent.** Turns and visual observations are consumed per attempt and are
  never refunded. Iteration is paid for in capacity, not in authority.
- **Confirmation is never reusable.** A destructive or external command is never auto-retried, and
  approving one attempt does not authorize another. Every re-attempt prepares a fresh preview for
  fresh consent.
- **A refund never erases a record.** Every attempt, including every reverted one, stays in the
  journal and the receipt — which is why a three-attempt repair reads as "3 attempts, 2 reverted, 1
  committed" and not as a first-try success.

The practical guarantee: the worst you can be exposed to without review is still **4 committed
edits**, plus attempts each proven to have left no trace.

---

## What can go wrong

These are real states the surface can reach, with the app's own wording and what it does about each.

**Nothing to run against.**
"Open or create a document before preparing an Agent Run preview." The primary action stays disabled
until a document exists.

**The goal is outside what the planner can do.**
"The local planner would not take this goal, so it stopped. Nothing left the browser and nothing was
changed." The preflight badge usually warns you before you spend anything.

**The goal is ambiguous.**
"This goal matches more than one on-device command equally well, so nothing would be proposed. Name
one operation explicitly." Nothing is guessed.

**The agent has no tool for it.**
"Agent Run has no command for that. Rephrase it as an edit it supports, or make the change yourself
in the editor." Related refusals name the missing precondition instead — "This edit needs an editable
layer. Select one, then prepare a new exact preview."

**The agent keeps proposing the same rejected thing.**
"Gemini proposed the same action again, and it still could not be supported or proven. The run
stopped. Rephrase the goal, or make the change yourself in the editor." When a refusal has a
teachable reason, the agent is first told that closed reason with a corrective hint and gets a
chance to propose something different; the run stops on the third identical rejection. A refusal
with no teachable reason keeps the older two-strike stop.

**Your policy blocked it.**
"Your Agent Operation Policy blocks this kind of operation, so it was refused before you were ever
asked to approve it. Nothing was changed and no budget was used." If the same blocked class is
proposed again the run stops and points at the fix: "Rephrase the goal, or set that operation to
Allow or Ask in Agent Operation Policy."

**Your saved policy could not be read.**
"Your saved Agent Operation Policy could not be read. Until it can, every operation is reviewed
before it runs and nothing is blocked. The saved value was left untouched — fix it, or choose Reset
to Catalog Defaults." It fails toward more review, not less.

**The document changed underneath the run.**
"The document changed while the action was running, so the run stopped." Or, for a stale turn: "The
document or the list of available commands changed, so this turn is out of date. Prepare a new exact
preview." Or, at the fence: "The run stopped: it could not confirm that the document and the list of
available commands are still the ones it started with."

**An edit landed but the receipt was incomplete.**
"The document was changed, but the action did not return a complete receipt, so exactly what changed
is not known. Look at the document before continuing. Undo may be available." The stronger form
stops the run: "The document may have been changed — the action returned no complete receipt, so
this is not certain. Agent Run stopped. Check the document, and undo if you need to."

**A pixel edit could not prove it undid itself.**
"A pixel edit could not confirm that it undid itself. Agent Run stopped. Check the document, and
undo if you need to." And, when the state is genuinely uncertain: "A pixel edit could not be
verified, so what is on the canvas now is uncertain. Look at the image, and reload the document if it
looks wrong. Do not retry this run."

**The canvas stopped rendering after a change committed.**
"The change was made, but the canvas stopped rendering before the result could be checked. Prepare a
recovery preview to see it, or undo the change." The primary action becomes **Prepare Recovery
Preview**, available once the renderer returns. If the run was not stopped, the recovered exact
preview starts a new *unchecked* review — you must give fresh consent before any later provider
turn. If you pressed **Stop**, or the run aborted, recovery is local-only and terminal: it lets you
inspect the committed edit or decide to **Undo**, but it cannot resume the run or send another
request.

**A preview could not be rolled back cleanly.**
"The preview was rolled back, but the editor could not prove the document is exactly as it was. Open
History and check the last few steps before you continue."

**A rollback or rewind could not be verified.**
"Undoing the whole run could not be verified, so the document may not be where you expect. Open
History and settle it with Undo or Redo before continuing." The control shows this as **Rollback
needs attention** and never retries on your behalf.

**A stored rewind offer cannot be proven in this page session.**
The offer does not silently vanish; it explains itself as "Rewind unavailable: …" with the coded
reason.

**A run could not save its restore point.**
When a run starts on a document tracked in a Library project, pressing Run first saves an ordinary
Library version of the document as it was before the run, and the stored run's History row later
offers **Reopen pre-run version**. That offer is deliberately bounded, and its own copy says so:
reopening opens the saved pre-run version as a **new document tab** — it does not change the
document you are working in, it does not preserve the document's identity (a reopened version is a
new document with new layer identities), and edits made after the run started are not in it. When
the version cannot be saved — the document is not in a Library project, all five version slots are
in use, the document exceeds this device's snapshot budget, or the capture fails — the run proceeds
exactly as it would have, with a persistent notice: "This run is not snapshot-protected — …" plus
the coded reason. Saving a restore point never evicts a version you saved by hand and never
silently downgrades an editable capture to a flattened one; and a stored offer whose Library
snapshot is no longer on this device shows itself as unavailable with the reason rather than
disappearing.

**Run history is unavailable.**
"History unavailable. Stored runs could not be opened on this device; the editor and any applied
edits are unaffected." with a **Retry** button. A history failure never affects a run. Individual
unreadable entries are counted and skipped rather than hiding the whole list.

**Copying a receipt fails.**
"Could not copy the run receipt. You can download it instead." A download is a *request*: "Run
receipt download requested. Confirm it saved."

**The companion is not connected** *(local development only)*.
"The local Gemini companion is not running. Start it with `~/.config/ai-keys/run.zsh npm run
automation:agent-companion`, then check again." Related states cover a wrong profile, a busy
companion, rate limiting, timeouts, and unavailability — all of which end with the document
unchanged and the same remedy: prepare a new exact preview.

---

## Boundaries and cross-references

- **Not a Jobs runner.** An interactive run is memory-only and says "It is not saved to Jobs." Keep
  the tab open while using it. **Save Checkpoint to Jobs** stores a checkpoint that carries no
  execution authority.
- **No files, no exports, no downloads by the agent.** Agent Run may request one bounded export
  declaration for your review; it cannot encode, mint export authority, request a download, or choose
  a destination. Removing that request reports "You turned down the export request. Nothing was
  prepared and nothing was downloaded."
- **No spatial authority.** Recognised region goals pause the run in place into the region pause,
  where you mark the regions and choose the treatment.
- **Colour and geometry limits.** Agent Run may choose only foreground, background, or last-picked
  for Color Range, or derive a selection from the observed active layer's bounds or text outline. No
  RGB value, pixel sample, coordinate, or region crosses the boundary.
- **Live-provider behaviour is unproven.** The evidence lanes for the companion path are narrow and
  explicitly scoped; see `docs/CAPABILITY_MATRIX.md`, which is authoritative about what is shipped,
  what is gated, and what is not promised. Do not treat the synthetic evaluator, provider/protocol
  tests, or the narrow operator-only browser checks as a general model or editing-quality
  guarantee.
- **No project scope yet.** Project Hub selections do not transfer into Agent Run. The
  project-scope pill and recipe-project default sit behind an internal optional handoff that no
  current product surface supplies, so neither is visible. Choose batch targets in **AI &
  Automation**; Agent Run does not carry, narrow, or queue a target list.
- **The capability catalog is a discovery aid.** The generated
  `automation-agent-kit/manifest/agent-run-capabilities.json` is the authoritative list of what
  Agent Run can propose; it is not a browser bridge or a provider schema.

### What the protocol admits, and the authority labels

The validated local protocol has 18 canonical tool names: status; whole-image and rectangle
inspection; recipe validation and application; active-layer properties; adjustments;
non-destructive and whole-raster transforms; a same-run revert; canvas resize; audited portable
looks; text; scalar-safe non-destructive effects; nonspatial selection algebra; compatible
layer-stack and style actions; layer-mask management; and a bounded export request for human
review. Those names are not provider declarations: each provider turn receives the same fixed,
goal-independent 17-function catalog (plus the separate plan declaration on an eligible first turn),
and local parsers and policy still decide what can proceed. A provider `gimpshop.apply_photo_action`
call is converted locally to `gimpshop.apply_recipe`; `gimpshop.validate_recipe` and
`gimpshop.apply_recipe` remain local protocol entries. Inspection is read-only and reports only
selected numeric image measurements.

What those tools can actually reach:

- The **53 eligible effects** come from the editor registry and accept only scalar-safe parameters.
- **Text** supports closed safe CSS font stacks and explicitly requested typography — size, weight,
  stretch, tracking, line height, alignment, colour, and italic.
- **Selection** tools can refine an existing whole-document selection but cannot locate an object,
  colour, logo, or text.
- **Layer-stack** tools organize compatible layers and apply built-in style presets without
  changing pixel content.
- `transform_layer` changes transform metadata, never raster pixels; whole-layer **Flip Horizontal**
  and **Flip Vertical** are the only checked-local raster pixel transforms (see
  [Transform and crop](transform-and-crop.md#not-available)).

The capability catalog records *availability* and *authority* separately. **agent-run** rows with
**agent-with-review** authority are ready in Agent Run whenever their document and source
requirements hold — the Local planner ships by default, while companion, hosted, and direct-key
sources appear only inside their separate build and readiness gates — and every source still needs
local checks, an exact review, and fresh consent. **Checked-local** is the narrower whole-raster-flip
row, which adds renderer and snapshot proof. **Reviewed-local** means you choose the target or
source and approve the exact preview yourself; **manual-only** means you complete the action
yourself. These labels describe authority, not a claim of Photoshop equivalence.

## Local review tools for agent work

A handful of surfaces exist to help you review local work around a run. None enables or selects a
provider route on its own, and none sends pixels to a provider on its own.

- **Compare Local Opacity Candidates** renders two to six disposable thumbnails for the active
  layer's opacity only. Choose one, then choose **Apply Selected**. A suggested order, when shown,
  is only advice. Applying runs one new reversible, revision-checked active-layer-opacity command;
  closing or discarding the comparison changes nothing.
- **Output Review** prepares an export for human review: declare the export settings and one to
  eight files, choose **Prepare Local Export Review**, approve the local encoding, inspect every
  prepared artifact, then choose **Request Browser Download** once for that bounded set. The one-use
  approval is tied to the current document state; your browser chooses the destination, and the app
  cannot confirm the files were persisted — an uncertain browser request is not retried
  automatically (see [Saving and export](saving-and-export.md#automation-and-agent-exports)).
- **Place Embedded Document Copy**, in the same Output Review surface, combines work from tabs:
  choose the source tab, review the local source preview and the target, then place it. It embeds
  a reversible copy in the target and retains no path, handle, or live link to the source tab.
- **Local Segmentation Mask** candidates for region work, and the **Procedure Skill Library** for
  reusing a reviewed V3 source, are described in [AI & Automation](ai-and-automation.md#local-segmentation-mask--and-the-download-it-triggers)
  and [Reviewed procedures](reviewed-procedures.md) respectively.

Related chapters and documents:

- [Overview and first run](overview.md) — where the Agent workspace sits in the application window.
- [History and undo](history-and-undo.md) — the native history every agent edit lands in, and the
  visual scrubber the rollback messages point you at.
- `docs/AUTOMATION.md` — the automation reference, including the companion lifecycle and canaries.
  Its [opt-in live Gemini browser evaluation](../AUTOMATION.md#opt-in-live-gemini-browser-evaluation)
  is an operator-only real-browser check, separate from ordinary use of Agent Run.
- `docs/CAPABILITY_MATRIX.md` — the authoritative shipped / gated / unsupported boundary.
- ADR [0024](../adr/0024-keyless-agent-run-ships.md) — keyless Agent Run ships.
- ADR [0025](../adr/0025-cost-budgets-are-not-authority-budgets.md) — cost budgets are not authority
  budgets.
- ADR [0026](../adr/0026-repair-attempts-refund-on-proven-revert.md) — repair attempts refund
  mutation authority on proven revert.
