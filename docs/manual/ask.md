# Ask

**Ask** is the plain-language surface for editing a photo. You describe the change you want, Ask
prepares a draft on your own photo, checks it, and shows it to you. Nothing enters your document
until you press **Keep** — and a Keep is one ordinary editor change that native **Undo** reverses.

This chapter is the reference for Ask itself. The older, step-by-step
[Agent Run](agent-run.md) workspace is a separate surface reached from inside Ask through
**End Ask & Open Agent Run** (inside **More Options**); if you are looking for proposal cards, the trust
dial, the Ledger drawer or Reviewed Procedures, that is the chapter you want.

---

## What Ask is, and what it is not

**It is:**

- A request-and-review loop. You write a sentence; Ask interprets it, prepares a draft on the photo
  it is bound to, checks that draft against the request, and offers **Keep**.
- Local by default. The **On This Device** route needs no network. The **Use a Model** route exists
  only in the separately built `agentic` artifact, is chosen explicitly, and cannot send anything
  until you approve an exact **Review Model Sharing** card.
- Separate from Cloud backup. A model request shares only the text and images named in its review
  card with the provider you selected. It does not enable, create, or change a Library project's
  Cloud-backup setting.
- Non-destructive and reversible. One Keep is one editable change with one entry in History.
  Drafts you never keep add nothing to History, and nothing is flattened.
- Honest about what it could not do. Parts of a request Ask cannot make stay listed as
  **Still to Address** rather than being silently dropped, and each one carries a **Withdraw**
  control, which is the only way one leaves.

**It is not:**

- A second editor. Ask works with a small set of treatments (below). Anything outside them is
  reported as **Needs another editing workflow**, not attempted.
- A file manager or a publisher. Beyond the **Open Photo…** and **Create Document** shortcuts it
  offers when there is no photo yet, Ask does not save, export, upload or delete anything. Saving
  Library versions happens only through **Review a Series**, and only after you review the exact
  drafts you selected.
- A conversation that is stored. The exchange you see is display-only for the current assignment.
  What *is* saved is what you deliberately save in **Context**.
- A quality promise. "Edit verified" means the change Ask claimed was actually made, not that the
  picture is better.

Ask ships in ordinary builds. It is absent only from a build made with agent surfaces compiled
out, which removes every entry point described below rather than showing one that fails.

---

## Opening Ask

| Where | What you click or type |
| --- | --- |
| Project Hub | The **Ask** button in the hub header (accessible name **Open Ask**). It leaves the hub and opens Ask over the editor. |
| Editor top bar | The **Ask** button (accessible name **Open Ask**; its tooltip repeats *Open Ask* and *Describe a change, then review the draft on your photo*). |
| Menu | **Window ▸ Panels ▸ Ask…** |
| Command palette | `Cmd/Ctrl+K`, then search for **Ask** — *agent run* still matches it as a keyword. |

Opening Ask does not switch you to the Pro workspace and does not rearrange your docks. While a run
of the specialized Agent Run workspace is still active, the hub button, the top-bar button and the
menu item are all disabled and say why: **Finish or stop the current Agent Run before opening
Ask**.

### Drafting a request from the command palette

Type a sentence rather than a command name into `Cmd/Ctrl+K` and the palette offers
**Continue in Ask…**, marked **Draft only**, with the keyboard hint *Enter to draft in Ask*. Taking
it opens Ask with your words already in the composer and **nothing sent**. The offer refuses rather
than overwriting anything:

- **Shorten this request to 2,000 characters before bringing it into Ask.**
- **Your current Ask draft is still there. Send or clear it before bringing in another request.**
- **Another request is waiting in Ask. Review it before bringing in this request.**

### You do not need a photo open first

Ask opens with the scope line **No Photo Yet** and still accepts your words. It shows
**Your words are ready. Choose a photo, then send your request when you are ready.**, with
**Open Photo…** and **Create Document** beside it. Once a document exists the line becomes
**Ready to check this photo when you send your request.** and sending the request checks the photo
first. Your typed words — and your caret position in them — survive all of this.

---

## The Ask workspace at a glance

Ask uses the Agent workspace's own frame: a resizable column beside the canvas on a wide viewport,
and a full-height sheet over the canvas on a narrow one. It always has the same four bands:

1. **The header.** The title **Ask**, the scope — **This Photo**, **Reviewed Area** or
   **No Photo Yet** — and the name of the photo this request is bound to (labelled *Photo*). Beside
   the title sit the escapes: an icon button named **Show Editor Panels** and, where Ask is a sheet
   over the canvas, **View Photo**. When the scope is an area, **Use Whole Photo** returns it to the
   whole photo.

   The view switcher (**Conversation**, **Context**, **Activity**) and the **How Ask Works With You**
   control stay in **More Options**, before and after a request; the header never holds them.

   Before your first request the panel is deliberately short: the header (title and escapes only;
   the scope and photo name are read out to assistive technology but not shown, because the photo is
   on the canvas), a row of **starting points**, the composer and **Show Me**. The starting points
   match what is available: **Warmer**, **Brighter**, **More Contrast**, **More Vivid** and **Sharper**
   for Ask's own quick edits, or **White Background**, **Add a Shadow** and **Recolor…** while the
   engine is connected — plus **Place in a Scene…** and **Remove…** when your engine setup lets the
   image service edit the photo. Each writes a request into the composer for you to edit and send;
   choosing one sends nothing. Everything else is in the one closed **More Options** disclosure below
   the composer: the view switcher, **How Ask Works With You**, a short description of what Ask does
   (nothing changes your document until you choose **Keep**), the model controls where the build has
   them, and **End Ask & Open Agent Run**. A picture of the photo appears only where Ask covers the
   canvas. With no photo open, the same space shows where to drop or choose one, and **Try a Sample**
   opens the bundled sample document.

   Problems answer a request rather than precede it. Ask's quick edits work on a single-layer photo:
   after you send a request on a layered document, the panel says so and offers **Flatten Image**
   (Undo restores the layers). The engine's status line appears the same way, after a send or while
   **More Options** is open. If a request is one the quick edits cannot make, the panel lists what
   they can change and offers the same starting points.

2. **The status band.** One visible status sentence (a refusal or the engine's reply takes the
   place of the stage line), **Protected Area**, and at most one pending decision. **Stop** shows only
   while something is running, and **Continue** when it is the next step. **Mark Area** appears here
   only when Ask asks you for an area. **Latest Request**, **Mark Area**, **Reviewed Areas…**,
   **Follow This Edit…**, **Compare Two Treatments**, **Do the rest like this** and **Stop** for a
   settled request are in **More Options**, so they stay one step away whichever view you are in. An
   action that is not available is not shown, nor its explanation. A demonstration to review opens
   **More Options** for you.

   When a request is one Ask's quick edits cannot make and the image engine is offered or connected,
   the reply is one sentence and one **Open in the Engine** button. It opens the engine's panel with
   your words in its request box; it starts nothing, and the engine's first request still needs your
   own **Start**.

3. **The decision band.** The one thing being asked of you right now, or the **Keep** control, or
   the receipt for the edit you just kept. It keeps its place — the body above it is what scrolls.

4. **The composer.** The text field and its send button, pinned to the bottom.

### Getting back to the editor without losing anything

**Show Editor Panels** (the panels icon beside the title) returns you to the editor panels, and only that.
It does not discard or
keeps a draft, ends the assignment, or changes your document. Your draft, exchange, unsent words,
and caret position remain available when you reopen Ask. While the editor panels are showing, a
short strip stays over the canvas with the current stage text, an **Open Ask** button to come back,
and **Stop** when stopping is available.

**View Photo** asks for that same uncovered view of the photo: the sheet steps back to the strip.
It appears only where a surface is actually covering the canvas — beside the column the photo is
already in view, so the control is not offered.

---

## Choosing how involved you want to be

The **How Ask Works With You** control offers three modes:

| Mode | What it means |
| --- | --- |
| **Guide Me** | Help me make the important decisions. |
| **Work With Me** | Make progress and bring me the choices that matter. |
| **Finish for Me** | Prepare your best editable result for me to keep. |

**Finish for Me** adds one clarifying line — *Prepares a draft; Keep applies it.* — because that is
the boundary the mode does **not** cross: no mode ever keeps, saves, shares or publishes anything
on your behalf. Modes change only how many choices Ask brings back to you.

If you change the mode mid-step, the control says **Applies after this step**. When only one mode
is available for the current work, the control shows that mode's name as plain text instead of a
menu.

---

## The loop: request, checked draft, Keep

[![Ask beside the canvas on a settled checked draft: the Ask Draft Preview label over the photo, the Checked Draft stage line, and an enabled Keep](../screenshots/ask-checked-draft.jpg)](../screenshots/ask-checked-draft.jpg)

<sub>Keyless on-device route on a bundled sample photo · the canvas carries the **Ask Draft Preview** label, so the draft is shown and not applied · stage line settled on **Checked Draft** · **Keep** enabled with its one-editable-change reason · nothing kept yet, so the status bar still reads *No unsaved changes* and History is unchanged · the request sits above with **What I Understood** closed · click for full resolution</sub>

1. **Write the request.** The field is labelled **What would you like to change?** the first time
   and **What would you change next?** afterwards, with matching placeholders *Describe the change
   you want* and *Continue shaping this photo*. It holds up to 2,000 characters, shown as a running
   count. `Cmd/Ctrl+Enter` sends; plain `Enter` starts a new line.

2. **Send it** with **Show Me**. Once there is a request to build on, the button becomes
   **Change Direction**; when Ask has asked you something, it becomes **Reply**.

3. **Watch the stage line.** It moves through **Understanding Your Request…**,
   **Preparing a Direction…**, **Preparing Your Draft…** and **Checking Draft…**, and settles on
   **Checked Draft** or **Ready for your next direction.**

4. **Read the draft on the canvas, not in the panel.** On a large photo the real full-resolution
   pixels are shown before the check finishes. While that is true the stage line reads
   **Checking Draft…**, a **Draft Preview** chip appears, and screen readers hear *A draft preview
   is showing while this draft is checked.* **Keep is deliberately disabled during this window**,
   with the reason *The exact draft has not finished checking. Keep is unavailable.* When the exact
   frame settles, the chip goes and Keep becomes available.

5. **Keep it.** The decision band reads **Review This Draft** and offers **Keep**, explained as
   *Keep applies this checked draft as one editable change. You can undo it in History.* While it
   commits the label is **Keeping This Draft…**; if you had already typed the next direction, the
   band says *Keeping this edit. Your next direction is ready.*

6. **Read the receipt.** After a Keep the band shows **Kept**, the sentence *Kept. You can continue
   from this version.*, and a **What Changed** list built from your own wording. The receipt clears
   as soon as the next draft starts, or if you change the photo yourself.

7. **Undo is ordinary.** `Cmd/Ctrl+Z` reverses a kept Ask edit exactly like any other command, and
   `Cmd/Ctrl+Shift+Z` puts it back. Undo after a Keep also withdraws that draft's authority — Ask
   will not re-keep something you have undone.

### Revisit and revise a request

Your messages carry stable **Request** numbers. **Use as Draft** copies that request's exact words
into an empty composer so you can revise and send them against the current photo. It waits while
source admission or another incoming request is pending, and keeps any words you are already writing.
It does not submit a request or restore an earlier sharing agreement.

When unsent words are the only obstacle, **Review Replacement…** compares your current words with
that numbered request. **Replace Draft** stages the historical words against the current context
and retains one previous draft; Cancel changes nothing. It does not send either request.
**Restore Previous Draft…** reviews restoration of the retained words and their original context
metadata. If that context is stale, the existing Send checks still apply. Restore consumes the
retained slot; **Discard Previous Draft** clears it explicitly. Another occupied replacement waits
until you restore or discard, so it cannot silently overwrite that backup.

The previous draft survives editing, navigation, collapse and submission within the same Ask
session. Ending or replacing the session clears it. A changed draft, incoming request, source check
or composition retires the open review rather than applying stale words. Stopping or stopped Ask
also refuses replacement/restoration and retires an open review while preserving the previous draft.
This recovery is separate
from native document Undo and preserves the empty-composer rule for saved-context **Use as Draft**.

**Clear Unsent Words** appears only while the composer has text; it clears the composer and returns
to its text field. An admitted request keeps
running. **Latest Request** (in **More Options**) takes you to the newest user message when you
choose it; new messages
and updates preserve your reading position.

While the first request is checking its photo, **Cancel Pending Request** withdraws that queued
request and keeps your words. The photo check may still finish; cancellation prevents the request
from being sent afterward. Wait for the check to settle before choosing **Show Me** again.
Once the request starts, use **Stop**. Editing the composer creates a newer draft, even if you
return to the same wording, so an earlier submission cannot clear those newer words.

### What Ask can actually change

Whole-photo requests map to seven treatments: **Exposure**, **Brightness and Contrast**,
**Temperature and Tint**, **Vibrance and Saturation**, **Clarity**, **Gaussian Blur** and
**Sharpen**. A correction aimed at a reviewed area is narrower — exposure and warmth only — and
tint is a whole-photo quality.

Ask's quick edits reach as far as the Inspector's own sliders: warmth, vibrance, saturation,
brightness, contrast and clarity up to ±100 %, exposure up to ±8 stops. Each **more** goes further
until the slider's end, and Ask then says that is as far as it goes. **Black and white**
(**monochrome**, **grayscale**) removes all colour, and **more colour** brings some back; the
**B&W Film** look, with grain and a vignette, stays in Looks. A model-drafted request keeps
narrower limits.

There is one edge worth knowing: while an assignment holds exactly one reviewed area and no
protected area, whole-photo requests are limited to exposure and warmth too. Adding a protected
area, or a second reviewed area, moves the assignment onto the wider set.

Anything else is reported, never guessed at. In the **What I Understood** list each part of
your request carries its own state — **Supported change**, **Needs a reviewed area**,
**Needs your answer**, **Needs another editing workflow**, **Not supported here yet** or
**Already satisfied** — and, once a draft has been checked, its outcome: **Edit verified**,
**The previews of your photo support this**, **Confirmed by you**, **Needs your judgment**,
**This requirement was not met** or **Not completed**.

### When only part of a request can be made

If some of what you asked for cannot be done, Ask does not quietly ship the rest. The decision band
reads **Partial Draft**, the Keep control becomes **Keep Supported Changes**, and its explanation
is *Keep applies the supported changes as one editable change. The parts of your request that were
not made stay listed here.* The unmet parts stay visible under **Still to Address** in the
conversation, and a result that really was partial keeps that label after you keep it.

A part left over from an earlier request stays listed there too, but it does not make your next
request partial: that request is reviewed and kept under **Review This Draft** and **Keep**.
Each listed part Ask could not make carries **Withdraw**, which removes only that part, announces
*That part of your request was withdrawn. Everything else is unchanged.*, changes no pixels and
keeps nothing. Parts Ask did make have no Withdraw; those are undone in History. Carried parts
never count against a new request's eight-clause limit.

If nothing should change, Ask says so instead of inventing an edit: **No Change Recommended**,
*No change is recommended for this request. The current photo remains unchanged.*, with
**Use Current Photo** to dismiss the preview.

### When Ask needs something back from you

| Decision | What you see |
| --- | --- |
| **One Detail to Resolve** / **Choose One** | *Tell me which part you would like to change. Your reply will stay with this request.* and a **Write a Reply** button that puts the caret in the composer. |
| **Try Another Revision** | *Prepare another draft for the unresolved part of your request. Your current result stays available.* with **Try This Revision**. |
| **Choose a Direction** | A comparison — see [Comparing two treatments](#comparing-two-treatments). |
| **Review the Area** | The area review panel — see [Working on one area](#working-on-one-area-of-the-photo). |
| **Review Sharing** | The model sharing card — see [Using a model](#using-a-model). |
| **Review Required** | *The last change could not be confirmed. Review the known outcome before continuing.* Nothing further runs until it is resolved. |

### Refusals you may meet

Every refusal names what is retained. A few of the common ones:

| Message | What happened |
| --- | --- |
| **Open or create a document to preview an edit** | Ask has no photo yet. |
| **The photo changed. Your words and the earlier direction are retained.** | The document moved on underneath the assignment. **Continue From This Photo** rebinds to its current state. |
| **These words refer to an earlier view. Review their context before sending.** | The words in the composer were written against a photo that is no longer the one bound here. |
| **The exact draft has not finished checking. Keep is unavailable.** | The draft on screen is still a preview. |
| **This request includes a change this workflow cannot make yet.** | Outside the supported treatments. |
| **Choose and review an area for this part of your request.** | The request is local but no area has been reviewed. |
| **This photo or draft exceeds the currently supported resource limit.** | Too large for the path this request needs. |
| **This sharing agreement’s limits have been used. Review the retained result before continuing.** | The model agreement's limits are spent. |
| **The selected model is unavailable. Your local request and draft are retained.** | The model route failed; local work is untouched. |

---

## Working on one area of the photo

1. Prepare a checked draft first. **Mark Area** is not shown until then.
2. Choose **Mark Area** in **More Options** (or above the box, when Ask asks you for an area). The decision band becomes **Review the Area** with the **Review Area**
   panel in it, and where Ask was covering the canvas it steps back so you can draw on the photo.
3. Draw on the photo, or type a rectangle. The panel's fields are **Left**, **Top**, **Width** and
   **Height**, with **Preview Rectangle** to stage them. The instruction reads *Mark an area on the
   photo or enter a rectangle below.*
4. Optionally choose **Find Local Match**. Ask proposes boundaries under **Proposed local
   boundaries** — **Drawn Area**, **Subject**, **Background**, **Skin Estimate** and
   **Sky Estimate (Experimental)**. Two of them carry their own warnings: *Skin is an estimate of
   skin pixels. It does not identify the whole face.* and *Sky is an experimental top-edge estimate.
   Inspect its boundary carefully.* If nothing matches you keep what you drew:
   *No clear local match was found. Your marked area is still available.*
5. Optionally choose **Refine Boundary** and paint the edge with **Add** and **Subtract**, a
   **Brush size** and an **Edge softness**, plus **Undo Boundary Change**, **Redo Boundary Change**,
   **Reset Boundary** and **Cancel Refinement**. The panel says what you are editing —
   *Add or subtract from the boundary. Use This Area accepts the boundary you can see.* — and it is
   fully keyboard-operable: *Use arrow keys to move the brush, Shift for larger steps, and Space to
   paint. Escape cancels an unfinished stroke before leaving refinement.*
6. Accept it with **Use This Area**. Before you do, the panel reports the size of what you are
   accepting: the number of pixels in the marked area, and how many of them have a soft boundary.

Once an area is accepted the header scope reads **Reviewed Area**: *The marked area will receive
your next correction. The rest of this view stays unchanged for that correction.* **Use Whole
Photo** in the header goes back to whole-photo scope, and the area you reviewed is not thrown away.

Choose **Reviewed Areas…** in **More Options** to inspect areas retained by the current assignment graph and return
to one after using Whole Photo. Selecting an area only inspects it; **Use for Next Correction**
changes the target explicitly for an editable area. Protection-only areas can be inspected but cannot
be used as correction targets. Switching performs no correction, new adoption or provider request
and keeps your composer draft intact.

The small coverage view is approximate mask coverage, not a photographic preview or preservation
proof. If Ask is busy, inspect the area again when it is ready; that temporary refusal does not mean
the area was lost. A changed source, assignment or page departure retires an open inspection.
A fresh review after a legitimate Keep can reuse a still-valid area;
stale or unavailable areas are not silently replaced. Returning to an area does not consume another
of the three reviewed-area bindings.

While replacing an unaccepted boundary, Ask keeps one previous boundary available. Canceling the
redraw restores it, including the chosen local-match proposal. Rectangle fields remain drafts until
**Preview Rectangle**; **Use This Area** is unavailable while the edited rectangle is unpreviewed.
If the new rectangle is invalid, **Use Previous Boundary** restores the earlier boundary explicitly.
Escape restores a pending replacement before dismissing the whole review. Stop or a changed source
retires the review, including its recoverable boundary.

An assignment can hold up to three reviewed areas. At the limit Ask offers choices rather than
overwriting one: *This draft already has every reviewed area it can hold. Nothing was removed.* —
revise an area you already reviewed, remove a treatment you have not kept, or finish the assignment
and start a new one from the photo you kept.

---

## Protecting an area

Once you have a reviewed area and a kept appearance, the **Protected Area** block offers
**Protect This Area**, explained as *Later corrections will change the rest of the photo and keep
this area as it is now.*

A protection names an appearance you actually looked at. When it is held, the block shows the
caption **Keep this area as shown in** beside the exact reference thumbnail, plus *This area is
protected. Its reference is the appearance shown here.* Whether the preservation was exact is not
asserted up front — *Exact preservation is reported by the check that runs before Keep.*

- **Update Protected Appearance** proposes a newer appearance and shows it beside the current one:
  *This is the appearance a protection update would keep. Nothing changes until you accept it.*
  Accept with **Use This Appearance** or decline with **Keep the Current Reference**. Once you
  accept, the block says *The protected appearance now names the photo you just accepted.*
- **Release Protection** ends it. The block says *Protection released. Later corrections can change
  this area again.*, goes back to offering **Protect This Area**, and removes nothing else.
- A native **Undo** that removes the kept appearance a protection names also ends the protection,
  because the appearance it pointed at no longer exists — and it is announced the same way.
  Re-protecting afterwards is one click.

When protection is not possible the block says why and states plainly that
*Nothing was removed. Your reviewed areas and every kept edit are unchanged.* — for example
*Review an area with Use This Area before protecting it.*, *Keep the appearance you want to protect
first. A protection names a photo you inspected, not a draft.* or *The photo is larger than the
checked resource limit for a frozen reference on this device.* It then lists what you can do
instead.

---

## Comparing two treatments

In **More Options**, with one eligible property, **Compare Exposure** or **Compare Warmth** starts
that comparison directly. With both, **Compare Two Treatments** first lets you choose the property and shows its
current value. Opening or dismissing the chooser performs no image work. A stale choice asks you
to reopen it against the current draft; it never substitutes a newer draft silently.

Starting a chosen comparison prepares two real candidates on your own photo and asks you to pick.
The card is titled **Choose the Warmth** or **Choose the Light**, and reads *Compare the treatments,
then choose what feels closer*.

- The two candidates are labelled **A** and **B**, each captioned with the exact adjustment it
  carries. **View A on Photo** and **View B on Photo** switch the native preview in every layout.
  Desktop keeps both thumbnails visible; a narrow layout shows the viewed thumbnail. Viewing does
  not choose a preference. While a switch is preparing, the view controls and Done remain focusable
  but unavailable; Stop remains available. A failed preview explains how to leave the comparison.
- Answer with **Prefer A**, **Prefer B**, **Neither** or **Too Similar**. A counter tracks
  *n of 3 questions answered*.
- **Done Comparing** ends the comparison; **Stop** stops it while it is still preparing.
- After three answers: *You have answered three questions. Return to your choice or start another
  comparison.*
- If the two candidates do not actually differ on this photo, the card says so: *These settings do
  not produce a clear difference on this photo.*

Comparing publishes nothing and writes no History. When you finish, the card goes and the ordinary
**Keep** control comes back on the favourite — one Keep, one History entry, still yours to make.
Words you had already typed in the composer are untouched throughout.
Comparing the other property requires a separate explicit comparison.

---

## Follow This Edit

If you would rather show than describe, make the change yourself in the editor and then hand it to
Ask.

1. Choose **Follow This Edit…** in **More Options**.
2. The panel — **Choose Your Manual Edit** — asks you to *Choose the first manual step since your
   last kept result or accepted direction. Every newer step is included, up to eight.* Each option
   reads *Start with “…” · N steps*. Choosing it stages the complete chronological suffix under
   **Selected Steps**, oldest to newest. Staging does not capture pixels or check the direction.
3. Choose **Check Selected Steps** to request fresh native evidence for that exact range.
   **Follow This Edit** then shows the values you changed, **Before** and **After**, with an
   optional note (*Optional note for this review*). The important sentence is *This uses the final
   values as a direction. It does not apply your edit twice or save a preference.*
4. **Use This Direction** turns it into a direction in Ask: *Your direction is ready in Ask. Your
   manual edit remains applied.*

Your manual edit is never rolled back — that sentence appears in every refusal too. If the steps
you picked cannot become a reusable direction, Ask says which reason applies (History changed, the
span includes changes that cannot be reused, the values are outside the supported range, and so
on) and leaves your edit exactly where it is.

You can stage another starting step while the checked review and its note remain below.
**Use This Direction** is unavailable while the staged range differs. **Return to Checked Steps**
restores that selection without another capture; **Check Selected Steps** instead replaces it with
fresh evidence for the new range.

After a stopped check or a temporary inability to verify the direction, **Recheck Selected Steps**
requests fresh evidence for the same range once the earlier check settles. It cannot restore an
expired History range or bypass a recovery requirement.

When a check displaces your authored note, **Previous Note** retains one note of up to 2,000 UTF-16
units with its originating steps, including after a failed check. The note may come from another
range on the same live History list. **Use Previous Note** restores
only those words into an eligible fresh checked review, with its steps selected, no work pending
and its new note empty. It cannot overwrite new words or restore earlier proof, review identity or
permission. **Use This Direction** remains a separate choice.

Closing, foreground departure, History invalidation or accepted global Stop retires the staged
choices and retained note. Stop revokes a pending check; an already-issued direction acceptance
still settles through the native stopped-outcome classification. A later canvas pointer, wheel or
keyboard gesture cancels a pending focus return from checking without cancelling the check itself.

---

## Using a model

The model route is off by default, and in most builds it is not there at all: **Model requests are
unavailable in this build.** Direct browser provider sources exist only in the separately built
`agentic` artifact, with a key you supply. Saving a key makes that source selectable; it does not
approve a request or share a photo.

Where it does exist, open **More Options** below the composer to find **Editing Method**:

- **On This Device** — the default. No network request.
- **Use a Model** — plus a **Model Provider** choice of **OpenAI** or **Google Gemini**, the exact
  model name, your stored key, and the standing reminder *Review the photo, words, and provider
  before starting model work.*

Selecting the model route does **not** send anything. The next request stops on a **Review Sharing**
decision holding the **Review Model Sharing** card, which shows exactly what would leave the
device:

- the recipient (provider and model);
- **Selected Images** — every image with its label (*Original photo*, *Reviewed reference*,
  *Current edit*), pixel size and byte size, and the ceiling each shared image is held to;
- **Selected Text** — the words themselves;
- **Supported Treatments** — the treatments the agreement covers;
- whether draft previews are included (*Includes previews of drafts developed from these photos for
  model checking and revision.*) or not (*Draft previews are not included in this agreement.*);
- if project context is included, the reminder that *Selected project context is included only
  through the text shown here.*

The limits are stated on the card: **Up to 6 requests, 3 model draft attempts, 1 automatic
revision and 120 seconds of active work. This agreement expires 30 minutes after you send it.**
Two more sentences say what that really means: *Failed requests and model draft attempts count
toward these limits. Changing involvement or keeping a draft does not renew them.* and *Request
counts do not specify a price. Your provider may charge for these requests.* A later review of the
same agreement does not top it up — *The remaining limits and original expiry stay in effect.
This review does not renew them.*

**Send Reviewed Request** sends it; **Cancel** does not. If the agreement changes or lapses while
you are reading it, the card refuses rather than sending something else: *This sharing review can
no longer be approved. Cancel to close it.*

This is provider sharing, not Cloud backup. The key stays in this browser's `gimpshop-library`
storage and is not written into a project, recipe, receipt, export, or Cloud backup. Cloud backup,
where a signed-in hosted user has enabled it for one project, has its own project-level review and
uploads only the bounded project data described in [The Project Hub](project-hub.md#cloud-backup-hosted-builds-only).

A model can prepare and check drafts. It cannot keep them — *The model can prepare and check
editable drafts within this agreement. Keep applies a draft.*

---

## Review a Series

**Review a Series** applies one kept treatment across photos in a local Library project. Open it
from **Activity**, or, right after a Keep, from **Do the rest like this** in the status band —
*Keeps this kept edit as the example and opens series review. Nothing is prepared until you choose
photos.*

1. **Choose the Saved Example.** Pick the **Project** and the **Saved Example** that matches the edit
   you just kept. The consequence is spelled out: *Choose the saved Library photo that matches the
   example you just kept. Save the current edit as a Library version first if its saved photo is
   older.* Only local snapshots in a project with Cloud backup off qualify. Then **Open Series
   Review**. If the Library list cannot be read, **Retry Library Read** rereads it while keeping
   project and example choice explicit. If initial setup of that selection fails, **Retry Project
   Read** rereads the same project and example; **Choose Another Project** returns to the chooser.
   These controls are available only before any Series preparation or retained review work.
   They do not prepare drafts, stop work or discard a prepared review.
2. **Choose the Series Photos.** Tick each photo you want to consider — the checkbox is named
   *Consider this photo* — up to 23 alongside the example. Photos shot under comparable light can be grouped — **Start a Lighting
   Group** on a photo begins one, **Use as Example** names its example, and **These photos have
   comparable lighting** is the confirmation you have to give per group. Mark any photo whose own
   colour should survive with **Preserve this photo’s color mood**. Ask states what this step does
   and does not do: *Preparing drafts leaves the source photos unchanged. Saving requires a separate
   review of the exact selected drafts.*
3. **Prepare Series Drafts.** A contact sheet fills in, filterable by **All**, **Needs Attention**,
   **Changed**, **Unchanged** and **Excluded**, with a running count. Each photo carries its own
   status — *Checked draft; not saved*, *Needs a decision*, *Could not prepare*, *Unchanged
   recommendation*, *Excluded by you*, and so on. **Compare Source and Draft** shows the pair, and
   **Select draft for Keep** is the tick that puts one in the next step.
   Within the comparison, **Previous Photo** and **Next Photo** inspect the photos from the filter
   used when you opened it. The position counts navigation, not approval. Select the displayed draft
   beside the images, or leave it unselected; viewing alone never chooses it. **Return to Selected
   Drafts** moves to the existing exact-set review. Each traversal loads one source; a Library
   thumbnail or changed-source disclosure remains distinct from an exact matching source preview.
   Changing the filter or Series ends that comparison sequence. **Close Comparison** returns to its
   opener when it is still visible, otherwise to the Series heading.
4. **Review Selected Drafts**, then **Keep These *n* Drafts**. This is the only step that writes:
   *Save new Library versions for only the selected drafts below. Prior versions remain available.*
5. Each saved photo then offers **Review Put Back**, which opens **Review the Previous Version**
   naming the exact version and its date. Confirm with **Put Back the Previous Version** —
   *Restore only the exact reviewed Library head. Later manual work is preserved.* — or back out
   with **Cancel Put Back**.

**Stop Preparing** and **Stop Remaining Work** stop cleanly: *Stopping leaves confirmed saved
versions in place. Any current transaction must settle before its result is known.* Photos that
never started can be picked up again with **Review Remaining Photos**, as a separate set.

While this Ask session retains a live Series, its Activity card returns to that exact review,
including your ordered draft choices. You can inspect the current busy Series. A different retained
Series stays unavailable until the current work settles; open it explicitly afterward. Opening a
review prepares and saves nothing.

Saved Series metadata survives a reload. Without retained live resources, reopening a result from
**Activity** gives you a read-only **Saved Series Review**: *This view shows saved outcomes only. Historical previews and native draft
resources are unavailable; opening the review does not restart work.*

---

## Context: what Ask is allowed to remember

Everything Ask remembers is something you saved on purpose, in one Library project, on this device.
The **Context** view says so at the top: *Saving keeps this context on this device. Sharing with a
model requires a separate review.*

Choose a project under **Project Context** and you see its saved records — a **Named Direction**, a
**Veto**, a **Saved Choice**, the **Project Brief**. Each card says when it was saved, whether it is
**Included in This Request** or **Not Included in This Request**, and whether it was
**Used for This Draft** or **Not Used for This Draft**, along with its state: **Available to
Propose**, **Needs Interpretation**, **Reference Unavailable** or **Withdrawn**. Each card carries
**Inspect**, **Include in This Ask** / **Remove From This Ask**, and **Delete** (or
**Delete Saved Direction**).

**Refresh Context** re-reads the project. **Include Project Brief in This Ask** is a separate tick,
and **Edit Project Brief** opens the brief editor in place (**Close Brief Editor** leaves it).

Use **Edit Included Context** to choose several records and the brief together. Proposed checkboxes
stay local while you review additions, removals and the brief's contents. The cards continue to show
what is actually included and what the current draft has used. **Apply Context Selection** installs
the complete selection once. Cancel and an unchanged Apply leave the current context as it was.

Applying changed context ends the current unkept attempt review and releases its retained drafts;
kept edits remain in editor History. If the list, brief or installed context changes, **Review Updated
List** makes the current content inspectable before another Apply. Newly saved records are not
automatically selected. An empty proposal uses the separate **Start Fresh** action. An inclusion
failure may already have withdrawn earlier context, so follow the displayed recovery instead of
assuming the old assignment is still installed. Saving context and sharing with a model remain
separate decisions.

What you can save:

- **Save Direction…** — a named direction with a preview and the treatment properties you tick.
  *Saved preview and selected treatment properties; the full-resolution source is not duplicated.*
  It needs a checked whole-photo temperature draft first: *Show a checked whole-photo temperature
  draft before saving this direction.*
- **Save for Later** — an **Unresolved choice** in your own words. *Save this unresolved choice in
  this project. Up to three choices can be saved.*
- **Write a Veto…** — a boundary, saved through a **Remember This Veto** form with a **Scope** of
  **This Edit** or **This Project**. Ask never infers a preference from a Keep:
  *Save this choice for this project. Keep alone does not save a preference.*

A written intention is exactly that, and Ask refuses to dress it up: *This is a written intention.
It is not a measured guarantee or a compared preference.* **Use for This Edit** — on the veto form,
or on an inspected record — sends its words as this assignment's live request. It saves nothing,
and it does not touch whatever you have already typed in the composer.

An inspected saved choice or written veto also offers **Use as Draft**. It copies the exact displayed
words into an empty composer and returns to Conversation. Edit them freely, then send them separately.
Existing text, including whitespace, active composition, pending incoming text or a photo check keeps
staging unavailable. A changed saved record must be inspected again. Staging alone neither includes
context nor resolves a choice, changes a candidate, saves a preference or starts an assignment.

**Edit Saved Words…** compares the original and proposed wording of a saved question or written
veto. It preserves the record's kind, reference, origin, assignment and resolved status. Cancel or
unchanged Save writes nothing. Changed Save withdraws included context before storage settles;
even a refused write does not reinstall it, and the current attempt may be lost. Review Context
before including it again.

If the record changes or storage refuses the update, your proposal remains an inert draft.
**Review Updated Record** reads the current version for another explicit comparison; it neither
merges words nor retries Save. Feedback distinguishes storage acknowledgement from observing the
saved revision in refreshed Context. Leaving the review retires its controls while an already-issued
storage write can still finish. Editing saved words does not send a request or resolve a question.

**Inspect** a record for the rest: **Rename Direction…**, **Mark Resolved** for a choice you have
settled, **Delete Reference and Dependent Context**, **Close Inspection**, and
**Use as Project Instruction…**. That last one promotes a line into the project brief and shows a
**Project Brief Change** diff — **Current** against **After This Change**, into the **Keep** or
**Avoid** list — which changes nothing until you choose **Save to Project Brief**. Saving the brief
leaves saved context untouched.

**Start Fresh for This Ask** leaves saved project context out of the current ask without deleting
anything: *Leave saved project context out of this ask. Saved records and kept edits remain.*

Deleting is described in terms of the bytes that actually go. **Delete** reports one of
*Deleted from this project, including the preview image this direction saved.*, *Deleted from this
project. Its preview image was kept because it is saved or referenced independently.* or
*Deleted from this project. Its reference image was already saved separately and was kept.*
Deleting context never rewinds an edit: *Deleting saved context changes future use. It does not
undo edits already kept.*

A reference image you add for this session is held back on purpose: *This image is for inspection
in this session. It is not included in editing instructions or model requests.*
Choosing a replacement clears the previous session image while the new image is inspected.
If the replacement is unavailable, use **Choose Local Reference** to select an image again.
The chooser states this inspection-only purpose before selection and reports checking, readiness,
or refusal beside the image, separately from Save-form feedback. Choose PNG, JPEG or WebP within
8 MiB of encoded file data and 2,097,152 decoded pixels. A capacity refusal can concern either limit;
choose a smaller image. Unreadable or unavailable images keep an explicit choose-again/another route.

### Forget

**Forget This Project’s Companion Context…** removes everything Ask saved for one project:

> Deletes this project’s saved directions, choices, vetoes and their companion previews. Your
> photos, saved versions, the project itself and its project brief remain, and a record-free marker
> is kept so earlier drafts cannot be treated as current again.

It asks twice — **Forget Companion Context**, then **Confirm: Forget Companion Context**, with
**Keep This Context** to back out — and warns *This cannot be undone. Other projects are not
affected.* Afterwards it reports exactly how many records and previews went, and the project reads
*This project’s companion context was forgotten. Photos, saved versions and the project brief
remain.*

### Arriving from a project

Sending a project into Ask from elsewhere queues it rather than replacing your work. Ask shows
*A saved project selection is ready to review. Nothing is included until you choose it.* — or, if
a request or unsent draft is already open, *This project selection is queued while the current
request or unsent draft is open.* **Review Queued Project Context** claims it when you are
ready, and **Include Reviewed Project Context** is the step that actually includes anything.

The project's return card offers **Refresh Context** after an unreadable or outdated inventory.
While refreshing, a previously displayed snapshot remains historical and cannot create a fresh
handoff. Refreshing or reviewing never starts an assignment or sends context to a provider.

If saved choices or the project brief changed after queuing, Ask explains which parts changed or
became unavailable. **Review Updated Selection** stages the current versions of the original
eligible choices. Newly added choices remain available through their individual controls; removed
choices are listed as omissions. A separate inclusion action is required. Further changes invalidate
that review again. An empty replacement exposes a separate **Start Fresh** action; it never silently
starts fresh. A failed or superseded read cannot renew the review.

The acknowledgement distinguishes context included in the workspace from context already consumed
by a draft. The inclusion button stays mounted through completion so its keyboard focus target
survives. Background refresh and review completion do not navigate.

---

## Activity

**Saved Open Questions** shows eligible unresolved questions from the project you explicitly
selected in Context. With no project selected, **Choose a Context Project** opens the existing
chooser. **Review Question** opens the exact current Context inspection. It preserves composer
text and pending Context drafts; changed, resolved or unreadable records require fresh review.

Existing **Use as Draft** copies the words into an empty composer for editing and a separate Send.
**Mark Resolved** remains a separate explicit decision. Opening a question does not include it in
Ask, resolve it, send a request or change the document. A failed context read keeps old inventory
unavailable until a successful fresh read.

**Activity** lists this request, retained live Series reviews and saved-only Series results, grouped into
**Needs Attention**, **Current Work**, **Parked Work** and **Completed Results**. It is not a
second History, and says so: *Activity records request and Library results. Native document Undo
and History remain in the editor.*

Each card carries a truthful outcome — *Kept in the editor*, *Checked draft; not saved*,
*Saved version confirmed*, *Work stopped*, *Could not complete*, *Completion unconfirmed*,
*Previous version restored* — with **Open Review** and, where it applies, **Stop**. Saved series
records are metadata only: *Historical snapshots are unavailable. Saved metadata does not restart
work.* If a saved metadata read is partial, Activity says so and offers **Refresh Saved Reviews**;
that refresh only rereads local records.

**Open Review** on a live card returns to that exact retained review. **Stop Remaining Work**
uses that Series’ existing Stop action. A saved-only card opens its historical record and cannot
restart or stop work. The same Series appears once when both live and saved information exists.
If a live destination is no longer available, Activity explains the refusal and stays open. The
Activity control inside an Ask-mounted Series returns to this same list.

Saved examples identify their ordinal, saved time, and
recorded treatment metadata. Their **Use** and **Delete** controls name the exact example, and
deleting one moves focus to the next available example.

---

## Stopping and continuing

**Stop** appears whenever stopping is possible, including on the canvas strip while Ask is out of
the way. Stopping ends the work in progress; it does not undo an edit you already kept, and it does
not discard the draft on screen or the words in the composer. The announcement is exact:
*Work stopped. Review any edit already kept.*

**Continue** resumes the assignment. A checked draft you had not kept is still on screen after a
Stop, so you can go on correcting *that* draft rather than starting over.

---

## More Options, and the specialized workspace

**More Options** is Ask's one collapsed section, below the composer. Before and after a first
request it holds the view switcher and **How Ask Works With You**; before one it also holds the
supported-treatment description, and after one the secondary actions (**Latest Request**, **Mark
Area**, **Reviewed Areas…**, **Follow This Edit…**, **Compare Two Treatments**, **Do the rest like
this**). In every state it holds the **Editing Method** controls described above and
**End Ask & Open Agent Run**, which opens the specialized workspace with pace and review controls.

It ends the Ask session — its draft is not carried across — and opens the
[Agent Run](agent-run.md) intake, where **Make It**, the pace, **Mark a region** and **Steps** sit
beside the goal with the Agent Run intake and the **Watch / Decide** regions, Ledger drawer and trust dial. It refuses
while a Keep is still settling: *Wait for this Keep to settle before ending Ask*.

If Ask itself cannot load, it says so without touching your work — *Ask could not load. Your
current photo and edits are unchanged.* — and offers **Try Again** alongside the same
**End Ask & Open Agent Run** exit.

---

## What leaves your device

On the default **On This Device** route: nothing. Ask's planner, its drafts, its checks, its saved
context and its series records are all local, and the Library and project files it reads are the
ones already on this device.

On the **Use a Model** route, in the `agentic` artifact only: exactly the images, text and
treatments listed on the **Review Model Sharing** card you approved, to the provider and model
named on it, within the stated allowance. Saving or including context authorises nothing by itself
— *No model sharing is authorized by saving or including this context.* Included context reaches a
model only as the text printed on that card, and a reference image you added for inspection is held
back entirely.

See [Performance, memory, and privacy](performance-and-privacy.md) for the whole-application
statement of what each build sends.

---

## Related reading

- [Agent Run](agent-run.md) — the specialized workspace reached from the conversation, with
  per-step proposals, budgets, rollback and run history.
- [Common workflows](common-workflows.md) — the shortest routes through the app, including this one.
- [History, undo, and the visual scrubber](history-and-undo.md) — where a kept Ask edit lands.
- [The Project Hub](project-hub.md) — projects, saved versions and the Library that
  **Review a Series** writes to.
- [AI and automation](ai-and-automation.md) — the project-first treatment lanes, which are a
  different surface from Ask.
- [Capability matrix](../CAPABILITY_MATRIX.md) — the project-wide statement of what is shipped,
  what is gated, and what is not promised.
