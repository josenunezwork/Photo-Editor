# General Image Editing

This guide describes the isolated General Image Task implementation in GIMPshop Web. It is pending combined qualification. Collection capacity is an implementation limit, not demonstrated quality or processing speed across 500 photos.

## Describe an edit and review the result

### Set up a request

Open a photo, open **Ask** and choose **Set Up the Engine**, or type a request in Ask's box while the engine is
offered. The panel shows, from top to bottom:

1. **One engine line.** **Engine connected.** when the engine is paired. Otherwise it says the engine is not running
   and gives the command that starts it (`npm run engine`); the link that command prints opens the editor already
   paired. **Enter Address** reveals the address field for pasting the address by hand instead, with **Connect**.
   Connecting does not share images.
2. **Your request.** A request sent from Ask's box shows as its words, with **Change Request** to edit them;
   otherwise **What Should Change** is the box. Describe the visible change and what should stay unchanged, for
   example: “Make the jacket blue while preserving its folds, the face, and the background.” While the box is empty
   and the engine can locate objects, a row of **Region-aware starters** offers starting points; choosing one fills
   the box, and the row goes away once the box has words.
3. **The attach row.** **Use Current Photo** captures the current composite — capture is always your own click, and
   the captured photo shows here before anything is sent. **Add Reference** and **Add Mask** add images. **Edit Area**
   says how the current selection is used (see below).
4. **Limits**, a closed row showing the spending limit and the pace. Open it to change either.
5. **The sharing sentence** says what Start sends and to which model, with one checkbox for sharing previews of your
   photo and, when the engine names an image service, **Let the Image Service Edit This Photo** with its limit ($1.00
   the first time you tick it). Both are off unless you tick them. **What Is Shared** holds the full wording.
6. **Start.** Choices become read-only once the request starts; Details → **Request setup** shows them.

After that first request you do not repeat the setup. While the page stays open, Ask shows **Engine connected**, and
**Show Me** — or any starting point — sends your next request straight to the engine: it reconnects to the same
worker, captures the current photo (inside your selection when there is one) and starts with the sharing, spending
limit and pace you chose — and, when you allowed it, the image service and its limit. The connected line names the
model limit and, when the image service is allowed, the image limit too; **Place in a Scene…** and **Remove…** then
join the starting points. If the engine now names a different image service, the setup opens with that choice cleared
for you to confirm. **Engine Options** opens the full setup again and **Disconnect** forgets it. The connection is
kept for the browser tab only: a reload keeps it and closing the tab forgets it. If the worker is no longer running,
the setup appears with your request intact.

### While it runs

The panel shows one line — the step in plain words, the time left and what has been set aside so far against each
limit — with **Stop**, and one closed **Details**. The canvas area shows the same step (**Planning**, **Trying an
edit**, **Checking it**) with **Stop**, and each new attempt appears over your photo as it is made; **Show Photo**
switches back to your own image. Amounts set aside are upper bounds: each model call reserves its ceiling before it
runs, and your provider determines the final charge.

Type in **Direction for this request** and choose **Send** to correct it; a direction sent during work waits for the
next safe point. **Pause** pauses between steps (the time limit continues); **Resume** or **Resume With Direction**
carries on within the remaining limits.

### The result

When a result is ready it appears over your photo in the canvas area. Drag the slider to compare: your photo is on
the left and the result on the right. The card under it says how far review got and offers **Keep**, **Try Again**
and **Discard**. **Try Again** there shows one-tap reasons — rough edges, colour off, too strong, too subtle, changed
too much — and sends the one you choose as a correction; you can still type your own in the panel. **Discard** stops
the request and takes the result off the photo. Where the result cannot show over the photo (another document is
open), the panel shows it with **Side by Side**, **Swipe**, **Toggle**, **Changes** and **Protected Area**.

Choose **Keep This Result** when satisfied. If model review is absent or does not accept the result, **Keep — I’ve
Checked It** asks for your own review. A result that fails the browser's checks cannot be kept. Nothing is added to
your document until you keep it; Undo reverses a kept result, and **View Photo** shows kept layers and Undo history.
After **Keep**, **Do the Same to Other Photos** opens the same request as a collection, and **Continue Request**
starts a follow-up on the current photo within what remains of the limits.

**First accepted result** pauses after an accepted result, **All requirements** continues while requirements and
limits allow, and **Each result** pauses before each review. Model acceptance still warrants your inspection before
Keep.

### When a request fails

The panel says what failed in one sentence (for example, “The engine or its model service did not return a usable
answer.”) and then the next step. The engine's own message is in Details → **Activity**.

- **Try Again** is the main action when trying again could help. It starts the same request with the same photo and
  the same choices, and only when you choose it; the sharing sentence and your choices are shown beside it. It is not
  offered when the cause needs a change first (a request that is too large, a spending limit used up, a model key to
  check, or a request the provider rejects), or when anything about the request has changed since Start.
- **New Request** returns to the setup with your words still in the box. Capture the photo again with **Use Current
  Photo**. It asks first only when something would be lost — a result that is not kept, or a queued direction.

### Details

**Details** holds everything else, one closed disclosure: what has been set aside, the outcome and open requirements,
**Usage and pace**, **Methods Used**, **Detected objects**, **Request setup**, **Current Requirements**, **Kept
Steps**, **Activity** and **Request Outcomes**. Longer explanations of the counts sit under **About these numbers**
beside them. A failure, a refusal with its next step, and a question that needs your answer are never inside
Details.

## Protect areas and locate objects

Before capturing the current photo, choose whether the current selection means **Edit inside it**, **Protect it**, or **Use whole image**. The selection is captured with the photo. Capture again after changing that choice when prompted.

Alternatively, **Add Mask** supplies a source-sized mask: transparent pixels stay protected and nontransparent pixels may change. A valid mask needs both protected and editable pixels. Inspect the protected-area comparison as well as the edited area.

Region-aware requests can use the paired worker’s available SAM localization to find an object. Describe the intended object clearly; inspect **Object regions** and any **Located Editing Area** before accepting the result. A plausible mask does not prove that the requested object was found. Where a saved method includes **Target Localization**, it finds its target again on each original photo; a region from one photo is not reused as another photo’s region. Check **Target description** and **Inspect Localization Details** when available.

## Recolor a neutral object with Color Balance

For a gray, white, or otherwise neutral object, describe the desired tint and what should stay unchanged. The agent can propose a local **Color Balance** adjustment over the original source, limited by the located region and your permitted editing area. It preserves luminosity and remains editable after Keep. Use the same source capture, mask protection, candidate comparison, **Keep This Result**, and Undo workflow described above.

Inspect the actual color, edges, shading, and texture before keeping. Luminosity preservation does not guarantee an exact target color or unchanged texture, and this capability has not yet received visual qualification. A saved native Color Balance method currently reuses fixed color settings; only its layer name can vary through method settings. Each reuse still needs a fresh result review.

## Create, test, save, and reuse a method

A method records an approach that can be tried on another photo. It is not a promise that every future photo will work.

1. Start with one representative photo and describe the result. The agent can develop and test a method while producing candidates; there is no separate manual method-creation command to run.
2. Open **Methods Used**. **Inspect Method** shows its purpose, **Use when**, **Do not use when**, settings, references, and available artifact details. Inspect its trial result and review basis.
3. Choose a project under **Project Methods**. **Save Method to Project** becomes available after a qualifying expert review or your explicit human review. A method reviewed by you is identified accordingly; it is not expert qualified.
4. For a later task, choose that project. Use **Let the agent choose project methods**, or **Choose specific methods** and **Show Project Methods**. Review which versions are included before Start.
5. Review the new result on its own merits. **Latest trial passed review** describes that trial, not universal compatibility.

At Start, descriptions of up to eight included project methods may go to the displayed model provider. If the agent chooses a method, its instructions and code are shared with that provider. Review observations can be retained as advisory hints for an exact saved version; they do not qualify another result.

## Reuse a localized method with one reference

A prepared reference method combines one required reference with fresh SAM target localization on each source photo. Add the reference through **Add Reference**, describe the target and result, and review the ordinary request’s sharing and spending limit before **Start**. SAM finds the target on the source only; the reference supplies the Python edit and independent result review. It is not segmented as a second source.

Inspect the located area, source, reference, and actual candidate before Keep or **Save Method to Project**. Reuse requires matching worker support and the exact reference bound to the reviewed example. A different reference needs a fresh reviewed example; it cannot inherit the old reference’s acceptance. Existing saved methods are not automatically upgraded or requalified. This prepared-reference method version is identified as V4 in method details.

An ordinary task can prepare its reference from another supported image format; collections require their fixed original PNG. A compatible collection uses the same fixed reference with fresh source localization for each attempted photo, within the original allowance and deadline. Source protection and independent review still apply. This workflow does not establish placement, shading, texture, or occlusion quality.

Saved method and target history may remain inspectable when a worker lacks matching support or a compatibility build disables use. Such history preserves records; it does not restore a current mask, reference registration, task permission, or qualification for a changed reference. Resume still requires the exact inputs and fresh preparation.

## Edit a collection

| Workflow | Use it for | First-result review | Output |
| --- | --- | --- | --- |
| **Edit a Collection** | Explicitly selected files using one saved method, up to 500 entries | **Test Trial Photo** uses the first eligible photo by default, or an optional sample choice | Verified PNGs with separately tracked delivery |

A collection accepts supported PNG, JPEG, and WebP photos within the intake limits. Each photo is limited to 2 megapixels and an encoded size of 32 MiB; unsupported variants may need conversion. A collection checks files sequentially and stages bounded groups instead of holding every decoded photo at once. It processes the selected files; it does not watch a folder for future additions.

For a collection, choose **Project**, **Saved Method**, photos, **Common visual result**, optional **Visible requirements**, and **Method Settings**. Review the worker, sharing recipients, and allowances. **Collection Intake** keeps duplicates, unsupported entries, and unreadable files visible. Choose **Test Trial Photo**, inspect **Original**, **Located Editing Area** when available, and **Verified Result**, then choose **Continue With This Method**. Approval of the trial permits further work; it does not establish quality for the rest of the collection. Leave **Choose a Trial From a Sample** off to use the first eligible photo, or enable it before submitting as described below.

## Develop a method from a collection draft

You can choose a project and collection photos before selecting a saved method. Enter the common result and requirements, choose an eligible photo under **Choose a photo for method development**, then select **Develop a Method From This Photo**. This opens the original as a new editable document and retains the collection draft while you work.

Review the ordinary request’s source, sharing choices, and spending limit, attach any needed references with **Add Reference**, and explicitly choose **Start**. Collection references are not attached to this request automatically. Review the resulting method and use the existing **Save Method to Project** action when eligible. **Back to Collection** returns to the retained draft and refreshes saved methods. Choose a compatible saved version, review collection settings, sharing, and allowance, then explicitly submit with **Test Trial Photo**.

Learning does not start collection processing or replace its originals with an edited learning result. Learning and collection charges remain separate; no charges are refunded or transferred on return. Closing this workspace may discard the temporary draft and require selecting the files again. If the photo opens without a usable source capture, no task starts; inspect the visible document before preparing a fresh task.

## Use one fixed collection reference

For a compatible saved Python reference method, **Shared PNG Reference** lets you **Choose one reference PNG** after choosing the collection photos. Use a PNG up to two megapixels whose retained PNG fits within 8 MiB. Every named reference slot listed under **Used for** receives that same image for every photo. This does not by itself locate a logo, reconstruct an occlusion, or guarantee a matching result.

Review the sharing disclosure before submitting. The paired local worker receives the exact PNG; the displayed model reviewers receive a bounded reference preview with each independent source-and-result review. Reference pixels do not go to an image-generation service in this collection. Optional sample trial selection sees only source photos.

The reference and its named uses stay fixed after submission. If it becomes unavailable, use **Restore the Exact Reference PNG** with the original file. Reattachment checks the original bytes and decoded pixels; it does not restart processing. Then explicitly choose the available **Continue With the Fixed Reference** or **Resume Unattempted Photos** action. A different reference requires a new collection. This reference workflow remains part of the unqualified implementation described at the start of this guide.

## Choose a collection trial from a sample

**Choose a Trial From a Sample** is optional and off by default. With a compatible ready worker, enable it before **Test Trial Photo** to add one model call that chooses from a fixed preview sample. The displayed model receives only those sample previews and the current task and method descriptions. The same original collection allowance must cover selection and the mandatory trial photo; selection does not replace trial processing or your **Continue With This Method** review.

The sample contains between two and twelve distinct eligible photos, totaling at most twelve megapixels of source images. Metadata differences help form the sample; they do not establish coverage of the collection’s subjects or visual difficulties. If too few distinct photos fit, use the first eligible photo instead. Every subsequent result still receives independent checks and review.

**Sample Trial Selection** records the choice and its reason. An uncertain or interrupted choice cannot be retried from that saved collection; start a new collection for a new selection. Original charges and reservations remain recorded. A conclusive outcome may show an explicit first-eligible fallback. Saved history retains sample and choice metadata, without the original contact sheet pixels.

## Optional collection settings adjustment

**Allow one numeric settings adjustment after a negative review** is off by default. Enable it before testing only when the selected saved method and paired worker support it. Eligible methods process the source alone, have bounded numeric settings, and use neither references nor target localization. Review the displayed sharing disclosure: the planner may receive the original and rejected-result previews and negative review findings.

After a valid negative review on a later eligible photo, the model may propose one adjustment to one or two listed settings within their saved ranges. The method, source, other settings, and original deadline stay fixed. The full adjustment and review sequence must fit the same original collection allowance. The adjusted result receives independent checks and review; enabling the option does not mean an adjustment ran or improved the result. The original trial photo still requires your **Continue With This Method** before later photos run.

Inspect **Settings Adjustment Activity** and **Settings Adjustment History** for the recorded findings, adjusted settings, and final outcome. Rejected-result previews are not retained in history. This option permits one bounded settings adjustment, with no further automatic repair cycle.

## Review collection photos and edit an exception

Collection photos appear in pages of up to 25 small previews. Switch **Preview display** between **Before** and **After**, then use **Inspect** on an individual photo for available full-size detail. Retained before/after previews remain available after delivery, but full-size result bytes may no longer be retained. A **Full-size image unavailable** message does not invalidate the recorded delivery status. Older entries may have only a result preview. These display previews do not approve results or confirm delivery.

When collection work is inactive, **Edit Individually** is available for photos marked **Needs repair** or **Unresolved**. It opens the exact original as a new editable document. If the original is unavailable locally, **Choose Original Photo** asks for that one matching file; you do not need to reattach the entire collection or Resume processing.

The original collection request becomes an editable draft for the ordinary task. Review it alongside the separately recorded historical outcome, attach needed references with **Add Reference**, and review fresh sharing and spending limit before explicitly choosing **Start**. **Back to Collection** leaves the original collection outcome, attempt, delivery history, and costs intact, even if the individual edit succeeds. Opening this task does not retry the collection item or transfer its allowance.

## Deliver collection results

Read **Image Processing** and **PNG Delivery** separately. A **Verified results** outcome can still be **Awaiting delivery**. **Written and checked** confirms the delivered PNG bytes, while visual acceptance still depends on the result review.

Choose **Choose Output Folder** to authorize a destination. Delivery creates a new collection folder and new PNG files; original files are never output targets. Folder delivery does not use editor Undo. Choosing a folder alone does not write saved results from history.

If folder delivery is unavailable, **Continue With Retained Downloads** explicitly permits processing with results retained locally. Nothing downloads automatically. Use **Request Download Handoff** for an available result. **Download handoff requested** does not confirm that the file was saved and does not remove the retained result. This fallback has a fixed storage allowance; processing pauses when retained output fills it.

When a destination or storage pause is resolved, use **Resume Processing** if available. Inspect statuses before continuing. Do not interpret a processing-complete message as proof that all files reached disk.

## Stop, reopen, and recover

**Stop** stops future collection work and revokes remaining delivery work. Files already delivered remain in their destination. To deliver verified results retained after Stop, explicitly allow a destination and choose **Deliver Retained PNGs**. This does not restart processing or require the original sources. Another Stop revokes remaining writes.

Opening **Edit a Collection** or **Saved Collections** reads local history without starting work or contacting a provider. After reload, history remains read-only until you explicitly act. For processing recovery:

1. Inspect each photo’s processing and delivery states, exceptions, and remaining allowance.
2. Choose **Reattach Original Photos**. Sources must match the originals; changed or missing files remain visible exceptions.
3. Choose **Resume Unattempted Photos** to continue eligible, proven unattempted photos under the original allowance. Resume does not retry dispatched or uncertain work.

If a stopped trial still has its retained review checkpoint, **Resume Trial Review** reopens that review without reattaching all original files. It does not process another photo or continue the collection automatically; inspect the trial and explicitly decide whether to continue.

For **Delivery uncertain**, inspect the recorded details and use **Check Previous Write** when available. Checking compares the recorded output with the retained verified PNG; it writes no file and does not rerun image processing. A matching PNG can be recorded as written. If the previous write remains unconfirmed, **Review New Output Name** offers a new filename; **Write New PNG** writes the retained verified result after your review. The previous output stays unchanged. Do not rerun image processing simply because delivery is uncertain.

Outside the optional single settings adjustment, a collection exception does not automatically repair the method or retry an unknown attempt. Inspect the details and use a deliberate individual task when another attempt is appropriate.

**Delete Collection** deletes local records and retained results after confirmation. Delivered files remain in their output folder. Preserve any needed retained results before deleting their local collection.

## Understand allowances and pauses

Model, image-service, and total allowances cover the whole collection. Collection Resume retains the original limits and accounting. **Original allowance**, **Reserved or used**, **Current conservative holds**, and **Remaining allowance** explain what remains available.

**Collection Progress** separates verified results, photos in progress, unattempted photos, exceptions, and delivery states. **Accounted total including current holds** includes retained charges and conservative reservations; it is not an invoice. **Configured Models and Providers** lists recipients pinned to this collection, rather than reporting a model call currently in progress.

Reservations and conservative holds are upper estimates, not invoices. Failed or uncertain requests can retain reservations; reopening or resuming does not create a fresh allowance. The provider determines actual charges. A budget hold calls for inspecting remaining limits and retained outcomes, rather than assuming another request can run.

Storage and job quotas can also pause or prevent work. Deliver retained outputs when storage is full, and review older local jobs before starting another. A quota pause, verified image result, completed file write, and successful visual edit are separate facts.
