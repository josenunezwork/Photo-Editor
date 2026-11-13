# General Image Editing

This guide describes the isolated General Image Task implementation in GIMPshop Web. It is pending combined qualification. Collection capacity is an implementation limit, not demonstrated quality or processing speed across 500 photos.

## Describe an edit and review the result

1. Open a photo, open **Ask** and choose **Set Up the Engine**. The form has three parts — **Connect the Engine**, **Your Request** and **What Is Shared** — and keeps the less common choices under **More Options** and **More Ways to Work**. In **What Should Change**, describe the visible change and what should stay unchanged. For example: “Make the jacket blue while preserving its folds, the face, and the background.”
2. In the setup form, enter the **Engine address** and choose **Connect**. Checking the worker does not share images.
3. Choose **Use Current Photo** to capture the current composite. Add only the references needed for this request with **Add Reference**.
4. In **What Is Shared**, choose whether to share visual evidence with the model. When the engine offers an image service, a second choice sits beside it: **Let the Image Service Edit This Photo** sends the photo itself to the service named there, with image charges up to the limit beside it ($1.00 the first time you tick it). It is off unless you tick it; **More Options** keeps the full description of what the image service may receive. Review **Sharing and Allowance**, the displayed recipients, and the task pace. Choose **Start Task** when the source, request, sharing, and limits are ready. Setup choices become read-only after Start.
5. Compare the candidate with its source. **Side by Side**, **Swipe**, **Toggle**, **Changes**, and **Protected Area** help inspect the result. Check edges, text, lighting, and the requested change yourself. Browser checks establish specific constraints; they do not establish visual quality.
6. Choose **Keep This Result** when satisfied. If model review is absent or does not accept the candidate, an available **Keep — I’ve Checked It** requires your own review. A candidate that fails browser checks cannot be kept. Use **View Photo** to inspect kept layers and Undo history.

After that first task, you do not repeat the setup. While the page stays open, Ask shows **Engine connected**, and
**Show Me** — or any starting point — sends your first request straight to the engine: it reconnects to the same
worker, captures the current photo (inside your selection when there is one) and starts with the sharing, allowance
and pace you chose — and, when you allowed it, the image service and its limit. The connected line names the model
limit and, when the image service is allowed, the image limit too; **Place in a Scene…** and **Remove…** then join the
starting points. If the engine now names a different image service, the setup form opens with that choice cleared for
you to confirm. **Engine Options** opens the full setup again and **Disconnect** forgets it. The connection is kept for
the browser tab only: a reload keeps it and closing the tab forgets it. The worker also prints a link that opens
the editor already pointed at it, so the pairing address does not need to be pasted. If the worker is no longer running, the
ordinary setup form appears with your request intact.

When a result is ready it also appears over your photo in the canvas area. Drag the slider to compare: your
photo is on the left and the result on the right. The card under it says how far review got and offers **Keep**,
**Try Again** and **Discard**. **Try Again** shows one-tap reasons — rough edges, colour off, too strong, too
subtle, changed too much — and sends the one you choose as a correction; you can still type your own in the panel.
**Discard** stops the task and takes the result off the photo; it stays listed in the panel.

The panel says what a task has reserved so far against each limit — the model, and the image service when it is
allowed — under the progress line while it runs and with the result once it ends. These are upper bounds: each
request reserves its ceiling before it runs, and your provider determines the final charge. The layer is only a
view: nothing is added to your document until you choose **Keep**.

While a task works, the canvas area shows a small status line — **Planning**, **Trying an edit**, **Checking it** —
with the time left and **Stop**, and each new attempt appears over your photo as it is made; **Show Photo** switches
back to your own image. After **Keep**, **Do the Same to Other Photos** opens the same request as a collection.

A candidate preview is not yet a kept document edit. Keeping publishes the selected result into the document; Undo provides reversal there. Saving or exporting a document remains a separate action.

Use **Direction for this task** and **Send** to request a correction. A direction sent during work waits for the next safe boundary. **Pause** pauses at a safe boundary; the task time limit continues while held. **Resume** or **Resume With Direction** continues within the remaining limits. **Stop Task** stops the task. Inspect any retained result before starting again.

**First accepted candidate** pauses after an accepted candidate, **All requirements** continues while requirements and limits allow, and **Each candidate** pauses before each candidate review. Model acceptance still warrants your inspection before Keep.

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

A prepared reference method combines one required reference with fresh SAM target localization on each source photo. Add the reference through **Add Reference**, describe the target and result, and review the ordinary task’s sharing and allowance before **Start Task**. SAM finds the target on the source only; the reference supplies the Python edit and independent result review. It is not segmented as a second source.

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

Review the ordinary task’s source, sharing choices, and allowance, attach any needed references with **Add Reference**, and explicitly choose **Start Task**. Collection references are not attached to this task automatically. Review the resulting method and use the existing **Save Method to Project** action when eligible. **Back to Collection** returns to the retained draft and refreshes saved methods. Choose a compatible saved version, review collection settings, sharing, and allowance, then explicitly submit with **Test Trial Photo**.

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

The original collection request becomes an editable draft for the ordinary task. Review it alongside the separately recorded historical outcome, attach needed references with **Add Reference**, and review fresh sharing and allowance before explicitly choosing **Start Task**. **Back to Collection** leaves the original collection outcome, attempt, delivery history, and costs intact, even if the individual edit succeeds. Opening this task does not retry the collection item or transfer its allowance.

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
