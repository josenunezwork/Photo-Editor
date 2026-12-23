# General Image Editing

This guide describes the isolated General Image Task implementation in GIMPshop Web. It is pending combined qualification. Collection capacity is an implementation limit, not demonstrated quality or processing speed across 500 photos.

## Describe an edit and review the result

### Set up a request

Open a photo and **Ask**, then describe the change. A request that needs the engine can be
carried into the engine view. Its button is named for what the press does: **Send to Image Engine** when a
remembered setup starts it at once, **Review and Send…** when it opens the Send card first, and **Open in Image
Engine** otherwise. A layered-source
notice can also offer **Send to the Engine**. Connecting does not share images: open **Image Engine…** to
check status and use **Turn On Image Engine** on desktop. In a browser, choose **Copy Start Command**, run it in
Terminal, then open the link it shows; the page that link opens is connected. If the panel offers **Connect
Image Engine**, choose that instead. Until your first connection the panel also says what the engine is, that
sending an edit sends your words, and your photo if you choose, to an online AI service, and that an edit can
cost money. If the engine is a different version from the page, restart it and, in a browser, open its new link. While
disconnected, the **Image Engine Address** disclosure in Image Engine setup lets you enter a custom address.

For a connected engine's first request, the **Send to the engine** card shows your words, a
thumbnail of the photo (and of any reference), the image-service switch with its money line and
image limit, then optional marking and references. **Esc** or **Back to Ask** closes the card; nothing
leaves this computer. Choose one of:

- **Send with photo** — also sends previews and close-ups of the photo to the named model provider.
- **Send only words to the planner** — the planner receives your words, the photo's
  size, and the names, places and colours of things in it, but no picture; an
  image service that is on still receives the photo.

When Looks from the open project go along, the planner gets their names and descriptions with either
button. If an edit you kept before is close to this request, its steps and settings can go too, without your
earlier words or photo. The card says so in both cases. If a press would send something the card had not
named, such as a Look saved after the card opened, nothing is sent; the card names it and waits for you to press again.

The card names the image service that may receive the whole photo or crops of it when paid image
editing is enabled. This applies to either Send button. A short written instruction goes with the
picture; for a removal it names the object to remove and up to three things beside it, and it no
longer carries reviewer notes or follow-up text. The Send click captures the current
photo and starts the request with the choices shown. Ask remembers the request setup in this tab.
**What leaves this device** holds the full disclosure for the card. **Full setup** opens the full setup for references, masks, edit area, limits and sharing.

If you shared previews earlier in this tab, opening the engine panel gives the current photo to the engine on this
computer, so it is ready when you send. Nothing goes to an online service until you press **Send**. The engine keeps
the photo in memory until newer photos replace it or the engine stops.

When Ask opens the engine because it cannot make your change on this device, it always stops at the Send card and
says so there, even when the tab remembers a setup.

In the full setup, **Use Current Photo** explicitly captures the composite before submission.
**Add Reference** and **Add Mask** attach images, and **Edit Area** chooses how the selection is
used. **Limits** holds the spending limit ($1.50 initial model allowance by default) and pace.
**What leaves this device** holds the full disclosure. **Let the image service edit this photo** starts
enabled when a service is available, with a $2.00 initial image-service allowance. When you
send from Ask with an area marked, the allowance starts at $0.50 instead. Turn it off
here or turn off **Allow paid images** in **Preferences**. **Start** submits the captured photo with these reviewed choices;
it does not capture a replacement automatically. During a request, **Details** →
**Request setup** shows the choices that were used.

To put a logo or other graphic on a product, attach it with **Add Reference** (or attach it in Ask) and say
where it goes. The graphic is placed on this device. If you also tick the attachment for sending to the image
service, the service is asked to print it onto the surface, and the print replaces the on-device placement only
when it matches your graphic. A print that does not match is discarded and asked for once more; both tries are
charged. The paid line then reads **Up to 2 tries** with the most both can hold, before you send. Without the
tick nothing about the graphic is sent or charged. A graphic too close in color to its surface, and a photo
larger than about 2.8 megapixels, keep the on-device placement at no cost.

After the first request, **Send** or a starting point can reuse the kept choices. Requests
with paid image editing show the named image service and the allowance before you send.
A changed image service requires a fresh choice.
**Image Engine…** opens setup again; **Disconnect** forgets the connection. The connection is
kept for the browser tab. A reload keeps it and closing the tab forgets it. If the engine stops, your photo is
unchanged: turn the engine on again on desktop, or in a browser start it again and open its new link. If
**Reconnect** shows, choose it. Ask keeps your words and opens fresh Send review so you can
choose what to share.

### While it runs

The panel shows the current stage, elapsed time, and **Stop**. Stages include **Opening your photo**, **Working out the steps**,
**Finding the part you mean**, **Editing on this device**, **Waiting for the image service**, and **Comparing it with your request**.
Open **Details** to see exact allowances, reservations, and receipts. Reservations are upper bounds.
Your provider determines the final charge.

Each new result appears over the photo. **Checking whether this draft can be kept…** means
a required photo check is still running. **Keep** becomes available once the browser's
integrity checks and any required local-worker check pass. The model may still be reviewing the draft then. Keep stops that review and any further work for the result.
If model review finishes first, a **Checked:** line gives its advice, including any concern.
Detected regions appear as labeled outlines over the captured photo.
These are the engine's reported regions, so inspect whether they identify the intended objects.
Each model call reserves its ceiling before it runs; your provider determines the final charge.

Type in **Direction for this request** and choose **Send** to correct it; a direction sent during work waits for the
next safe point. **Pause After This Draft** pauses between steps (the time limit keeps running); **Resume** or **Resume With Direction**
carries on within the remaining limits.

### The result

When a result is ready the whole result shows over your photo in the canvas area. Hold **Before** (or hold Space or
Enter on it) to see your own photo; **Compare** adds a divider that starts at the edge and can be dragged or moved
with the arrow keys. The panel gives one short result sentence, drawn from the review or the edit summary;
it retains any uncertainty or visual limitation. Read the full review in **Details** and judge
what is on the photo. The photo bar offers **Keep**, **Try Again** and **Discard**.
**Try Again** opens reasons beneath the result: **Edges Look Rough**, **Color Is Off**,
**Too Strong**, **Too Subtle** and **Changed Too Much**. Choosing one sends that correction;
you can also write your own and choose **Try This Correction**. **Discard** stops
the request and takes the result off the photo. Where the result cannot show over the photo (another document is
open), the panel shows it with **Side by Side**, **Swipe**, **Toggle**, **Changes** and **Protected Area**.

Choose **Keep** on the photo or in the panel fallback when satisfied. Model review
is advice, including when it raises a concern or no previews were shared. A failed integrity, mask,
source-currentness or required photo check blocks Keep and shows the reason. Keep adds the result
to your document, and Undo reverses it. Inspect kept layers in the editor's Layers panel and undo
history in History.
After **Keep** or **Discard** the panel returns to Ask with the composer ready and says **Kept.** (with **Undo**
while that Keep remains the newest History command) or **Discarded.** Earlier requests stay reachable through
**Image Engine…**. **Do the Same to Other
Photos** opens the request as a collection; **Continue Request** follows up on the current photo
within the remaining limits.

**First accepted result** pauses after an accepted result, **All requirements** continues while requirements and
limits allow, and **Each result** pauses before each review. Model acceptance still warrants your inspection before
Keep.

### When a request fails

The panel says what failed in one sentence (for example, “No usable answer came back from the engine.”) and then the next step. The engine's own message is in Details → **Activity**.

- **Try Again** is the main action when trying again could help. It starts the same request with the same photo and
  the same choices, and only when you choose it; the sharing sentence and your choices are shown beside it. It is not
  offered when the cause needs a change first (a request that is too large, a spending limit used up, a model key to
  check, or a request the provider rejects), or when anything about the request has changed since Start.
- **New Request** returns to the setup with your words still in the box. Use **Use Current Photo** to capture again in full setup; the send card captures on send. It asks first only when something would be lost — a result that is not kept, or a queued direction.

### Details

**Details** holds everything else, one closed disclosure: what has been set aside, the outcome and open requirements,
**Usage and pace**, **Methods Used**, **Detected objects**, **Request setup**, **Current Requirements**, **Kept
Steps**, **Activity** and **Request Outcomes**. Longer explanations of the counts sit under **About these numbers**
beside them. A failure, a refusal with its next step, and a question that needs your answer are never inside
Details.

When recorded stage boundaries are available, Details shows **Planning + editing** and
**Checking** as minutes and seconds (0:34). These are approximate elapsed stages, including local work and
waiting. Planning and editing have no separate recorded boundary, and the display does not
claim a duration for each model call. **Usage and pace** holds the fuller counts and limits.

## Protect areas and locate objects

Before capturing the current photo, choose whether the current selection means **Edit inside it**, **Protect it**, or **Use whole image**. The selection is captured with the photo. Capture again after changing that choice when prompted.

Alternatively, **Add Mask** supplies a source-sized mask: transparent pixels stay protected and nontransparent pixels may change. A valid mask needs both protected and editable pixels. Inspect the protected-area comparison as well as the edited area.

Region-aware requests can use the paired worker’s available SAM localization to find an object. Describe the intended object clearly; inspect the regions it found and any **Located Editing Area** before accepting the result. A plausible mask does not prove that the requested object was found. Where a saved method includes **Target Localization**, it finds its target again on each original photo; a region from one photo is not reused as another photo’s region. Check **Target description** and **Inspect Localization Details** when available.

## Recolor a neutral object with Color Balance

For a gray, white, or otherwise neutral object, describe the desired tint and what should stay unchanged. The agent can propose a local **Color Balance** adjustment over the original source, limited by the located region and your permitted editing area. It preserves luminosity and remains editable after Keep. Use the same source capture, mask protection, result comparison, **Keep**, and Undo workflow described above.

Inspect the actual color, edges, shading, and texture before keeping. Luminosity preservation does not guarantee an exact target color or unchanged texture, and this capability has not yet received visual qualification. A saved native Color Balance method currently reuses fixed color settings; only its layer name can vary through method settings. Each reuse still needs a fresh result review.

## Create, test, save, and reuse a method

A method records an approach that can be tried on another photo. It is not a promise that every future photo will work.

1. Start with one representative photo and describe the result. The agent can develop and test a method while producing results; there is no separate manual method-creation command to run.
2. Open **Methods Used**. **Inspect Method** shows its purpose, **Use when**, **Do not use when**, settings, references, and available artifact details. Inspect its trial result and review basis.
3. Choose a project under **Project Methods**. **Save Method to Project** becomes available after a qualifying expert review or your explicit human review. A method reviewed by you is identified accordingly; it is not expert qualified.
4. For a later task, choose that project. Use **Let the agent choose project methods**, or **Choose specific methods** and **Show Project Methods**. Review which versions are included before Start.
5. Review the new result on its own merits. **Latest trial passed review** describes that trial, not universal compatibility.

At Start, descriptions of up to eight included project methods may go to the displayed model provider. If the agent chooses a method, its instructions and code are shared with that provider. Review observations can be retained as advisory hints for an exact saved version; they do not qualify another result.

## Reuse a localized method with one reference

A prepared reference method combines one required reference with fresh SAM target localization on each source photo. Add the reference through **Add Reference**, describe the target and result, and review the ordinary request’s sharing and spending limit before **Start**. SAM finds the target on the source only; the reference supplies the Python edit and independent result review. It is not segmented as a second source.

Inspect the located area, source, reference, and actual result before Keep or **Save Method to Project**. Reuse requires matching worker support and the exact reference bound to the reviewed example. A different reference needs a fresh reviewed example; it cannot inherit the old reference’s acceptance. Existing saved methods are not automatically upgraded or requalified. This prepared-reference method version is identified as V4 in method details.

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

Collection photos appear in pages of up to 25 small previews. Switch **Preview display** between **Before** and **After**, then use **Inspect** on an individual photo for available full-size detail. Retained before/after previews remain available after delivery, but full-size result bytes may no longer be retained. A **Full-size result unavailable for inspection.** message does not invalidate the recorded delivery status. Older entries may have only a result preview. These display previews do not approve results or confirm delivery.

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

Storage and run quotas can also pause or prevent work. Deliver retained outputs when storage is full, and review older local runs before starting another. A quota pause, verified image result, completed file write, and successful visual edit are separate facts.

## Check the workflow without a provider

Run `npm run engine -- --smoke` for a one-shot check. It starts an isolated loopback replay server, pairs,
plans one request, validates one deterministic pixel edit, cancels the request and reconnects, then closes the server.
It prints **PASS** and exits with status 0 when all steps complete, or **FAIL** and status 1 otherwise.
It ignores saved settings, reads no credentials, needs no Docker and makes no provider requests.
This checks the local replay protocol; it does not qualify your real provider, sandbox or the browser’s Keep/Undo flow.

Run `npm run engine -- --provider replay --origin http://127.0.0.1:5173` beside the agentic editor.
Replay ignores saved engine settings, needs neither Docker nor credentials, and makes no provider requests.
The editor labels it **Stand-in engine · replay**.
Connect from Ask, allow previews, and submit an engine request. Replay returns a fixed warming plan and a single
editable draft regardless of the wording. Keep it to apply the warming adjustment, then use Undo to return to the
original. Start another request to try cancellation or reconnect to test pairing. Nothing is billed.
It is a workflow check, not a preview of a model's image quality. Unsupported operations are refused locally.
Stop the replay engine with Ctrl+C before starting a real engine on the same port.
For an isolated test listener, replay also accepts `--port`; the editor's normal connection stays on port 48732.

Image requests are priced before generation using the dated standard-price table in
`scripts/generalImageWorker/imagePrices.ts`. OpenAI requests require a successful input token count, reserve the
maximum quality for `auto`, and include all requested images and streaming partials. If the count or model price
is unavailable, or the computed bound exceeds the configured ceiling or remaining allowance, generation is refused.
Gemini reserves its bounded input, thinking, output and image costs. A successful result records that computed
bound, rather than the configured ceiling. No cache discount is assumed. The configured limits are unchanged.

Browser pairings expire after 24 hours without use. New connections evict the oldest idle pairing at capacity;
active requests and live tasks remain protected. If all sessions are busy, Ask reports that the engine has too many
connections and suggests restarting it.
