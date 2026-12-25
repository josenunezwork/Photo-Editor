# Ask

Describe what you want to change, see a draft on your photo, then decide whether to keep it.
**Ask** works on the device by default. On-device drafts do not upload your photo or your words.
Nothing changes the document until you choose **Keep**, and **Undo** is right there afterwards.

## Opening Ask

**Show Ask when a photo opens** is on by default in **Edit → Preferences…**. Opening an image
from a file, drop or paste shows Ask beside the photo when the desktop row can hold
Ask, the panels and at least 560 px of canvas (from 1280 px wide). It leaves keyboard
focus where it was. Blank documents, layered projects, hidden panels and narrow
windows keep their usual layout. If Ask has not been downloaded and is unavailable
offline, the photo opens normally; use **Ask** to retry when connected.

**Close Ask** returns the row to the panels and turns this preference off. Your draft
and unsent words stay available for this session. Opening **Ask** yourself restores
it and turns the preference on again. You can also change the preference without
changing the current layout.

Click **Ask** in the editor's top bar or the Project Hub, choose **Window → Ask…**,
or find **Ask** in **Search Commands** (`Cmd/Ctrl+K`). You can write your request before opening a
photo; **Open File…** and **New Canvas** let you choose what to work on without losing your words.

On desktop, Ask sits beside the photo. At widths of at least 1280 px, it can share the row with
the editor panels if at least 560 px remains for the canvas. Its shared-row width starts at
360 px. A smaller window or a wider column can make Ask replace the panels; short and narrow
windows can show a sheet instead. **Show Editor Panels** returns to the tools without discarding
your draft or unsent words. Reopen Ask to continue. **View Photo**, where offered, uncovers the
photo while retaining a small return strip.

The first screen offers a short list of ideas, such as **Clean up**, **White background**, **Remove something…**,
**Blur background** and **Add a shadow**. **Styles** opens the moods and finishing touches. Typing narrows
the list and finds more. Click an idea once to use it. Hovering a supported idea shows a temporary look at
the result; moving away restores the photo. Ideas that need the image engine or use paid images say so. When an area is
selected, only the ideas that can work there are offered.
Secondary controls stay in **More Options**.

## What you can say

Use a short description of the result: a fix, a complaint about the photo, or a mood.
These examples come from Ask's on-device vocabulary, recipes and starting points. They were
checked through the local planner; whether a draft can be shown also depends on the photo and
[its size and layer structure](#photo-size-and-layer-limits).

| Try saying | Examples | What changes |
| --- | --- | --- |
| Light and contrast | “too dark”, “too bright”, “more contrast”, “less contrast”, “slightly brighter”, “softer light” | Lighten or darken the photo; increase or soften contrast. |
| Warmth and color | “too yellow”, “less yellow”, “too blue”, “warmer”, “cooler”, “pink tint”, “green tint”, “magenta tint”, “richer colors”, “more vivid”, “less saturated” | Adjust the overall warmth, green–magenta tint or color intensity. These words do not recolor one object. |
| Black and white | “black and white”, “black & white”, “b&w” | Remove color. “More color” brings some back on the next request. |
| Shadows and highlights | “lift the shadows”, “open shadows”, “deepen the shadows”, “recover the highlights”, “tame highlights”, “the sky is blown out”, “more dynamic range” | Lift or deepen dark tones and soften bright tones; dynamic range combines shadow lift and highlight recovery. This cannot recreate clipped detail. |
| Moods | “golden hour”, “noir”, “cinematic”, “pastel”, “vintage”, “night look”, “high key”, “low key”, “winter”, “autumn”, “moody”, “matte fade” | Try a named combination of light, contrast and color settings. See the mood guide below. |
| Finishing touches | “vignette”, “grain”, “glow”, “sepia”, “film grain”, “white vignette”, “dreamy”, “invert”, “sharper”, “clarity” | Add a vignette, monochrome grain, sepia or glow; invert colors, sharpen detail or adjust clarity. |
| Noise | “reduce noise”, “too noisy”, “denoise” | Clean up noise with the same filter as **Image ▸ Repair & Detail ▸ Denoise…**. **Keep** cleans every pixel at full size; the draft shows a smaller copy. |
| Combinations | “noir with vignette”, “golden hour with grain”, “warm it up and lift the shadows a little” | Put supported changes together in one draft. |
| Photo-aware corrections | “enhance”, “fix the lighting”, “fix the colors”, “make it better”, “fix the white balance” | Choose corrections from the photo’s measured light and color, instead of applying one fixed look. |

A look and a crop or turn can go together, in one message (“rotate it 3 degrees and make it warmer”)
or one after the other, and Ask applies them in the order you asked. On a light background a look
kept to the product stays on the product through the crop or turn, so the white stays white. Some
pairs are still refused, and Ask says why: a turn after a look was kept to the product, a turn with a
vignette, grain or pixel pattern on a photo with a see-through background, and noise reduction with
a crop.

### Colors by name and split toning

Try “make the sky bluer”, “deeper blues”, “greener grass”, “greener leaves”, “bluer water”,
“less red”, “brighter yellows” or “turn the blues teal”. These change a color range:
**all blues in the photo**, for example, including a blue shirt as well as the sky.
Ask's reply names that range. Sky, water, grass and leaves do not create object selections.
Orange shares the yellow range. If the local sample finds almost none of the requested
color, Ask says so and adds no new draft.

“Teal and orange” and “warm highlights and cool shadows” apply split toning: orange in
bright tones and teal in dark tones. “Cool highlights and warm shadows” reverses it.
Use Strength or more/less to steer the amount. This is a color treatment, not an object recolor.

Overall balance requests still work: “too yellow” or “less yellow” reduces warmth,
“too blue” adds warmth, and “pink tint” moves the green–magenta balance.
The optional image engine has a separate **Recolor…** starting point when connected.

### What the moods do

| Mood | Starting treatment |
| --- | --- |
| Golden hour | A little brighter, warmer, slightly pinker and more vivid |
| Winter | Brighter, cooler and less saturated |
| Autumn | Warmer and more vivid |
| Pastel | Brighter with softer contrast and less saturation |
| Night look | Darker, cooler and less saturated |
| High key | Brighter with softer contrast |
| Low key | Darker with stronger contrast |
| Noir | Black and white with stronger contrast |
| Moody | Slightly darker, stronger contrast and less saturation |
| Vintage | Slightly brighter and warmer, with softer contrast and less saturation |
| Cinematic | Stronger contrast, slightly cooler and less saturated |
| Matte Fade | The supported Matte Fade look from the editor's Looks list |

These are editable starting treatments, not scene replacements. “Golden hour” does not add a sun;
“night look” does not invent night-time lighting. Add “a little” or “slightly” for a smaller change.
Simple combinations such as “noir with vignette” share one draft and one **Keep**. Long combinations
can exceed the eight-clause limit, because a mood can include several adjustments; shorten the
request if Ask asks you to.

### Enhance looks at this photo

The **Clean up** idea does the same as typing “enhance”. It previews its correction when you hover, once the
local measurements are ready. Moving away restores the photo. With a selected area, it is offered when the correction
can work inside it; its measurements use that area. Click to make the correction a draft.

“Enhance”, “make it better”, “fix the lighting” and “fix the colors” use a small sample of the
current photo, computed on the device. Ask looks at dark and bright tones, midtone exposure,
contrast, color strength and likely color casts. It uses the whole visible composite, or the
covered pixels when a selection applies, rather than assuming the selected layer is the photo.

It can lift shadows or reduce highlights when one end of the range needs help, adjust overall
exposure, add contrast to a flat photo, or gently balance a color cast. It avoids treating strong
intentional color as a neutral reference when there is not enough evidence. “Fix the lighting”
limits the correction to light; “fix the colors” limits it to color. A balanced photo can receive
**No Change Recommended** instead of an invented edit. Choose **Use Current Photo** to continue.
The sample is an estimate: judge the result on the photo. Highlight recovery cannot reconstruct
detail that was clipped out of the source.

## The loop: request, checked draft, Keep

Here a click picks the shoe, "make it blue" is sent, the draft is compared with the photo, and **Keep** makes it stay:

![A click marks a red shoe, "make it blue" is typed, the blue draft is compared with the photo by a line drawn across it, and kept](../screenshots/ask-recolor.webp)

1. **Write your request and send it.** Press **Enter** or choose **Send**. Use **Shift+Enter**
   for a new line; `Cmd/Ctrl+Enter` also sends. Requests can contain up to 2,000 characters.
   While entering text with an input method, finishing that composition does not send it.
2. **Look at the photo.** The draft appears directly on it. **Checking…** means the preview is
   still being checked; **Keep** becomes available only when those checks finish.
3. **Steer it.** Drag **Strength**, use its less/more controls, or send “more”, “less”, “a bit less”,
   “half as much” or “twice as much”. These change the draft, not the document. If several changes
   make the reference unclear, name the adjustment, such as “less contrast”. Inversion is an
   on/off change, so it has no strength to scale.
4. **Compare.** Click **Before** to see the photo without the draft, and click it again to return. A
   longer press, or holding **H**, shows Before only until you let go. Fit leaves room for the review bar above the photo.
5. **Decide.** **Discard** drops the whole unkept draft, including its accumulated changes; the next
   request starts from the actual photo. **Keep** applies the checked result as one editable
   History step. Previewing, steering and discarding add no History entries.
6. **Continue or undo.** The bar says **Kept.** and offers **Undo** while that edit remains the
   newest undoable change. The editor's ordinary Undo and Redo work when focus is back in the
   editor. “Undo that” or “go back” in Ask instead steps back the last *unkept* change.

### Revisit and revise a request

The latest request and reply stay prominent. Each earlier request is one line that ends with its
outcome: **Kept**, **Discarded**, **Undone** or **No change**. Click a line to read the full words and
reply. **Ask Again**, at the right of a line when you point at it, puts its words back in the box; it
never sends them. If you close the image engine's Send card without sending, **Ask Again** stays in view on that
request and opens the card again, with the words and references you left in it. Sharing and limits start over, as on a new card.
The engine button in the conversation, and sending the same words again, open that card too when it held an image or edited words.

If a request only takes something from an image you have not added, such as “match the look of this image”, Ask sends
nothing and asks for it in the box. Choose **Add Image**, then send again, or say what to change in the photo. A
follow-up on a result you kept still has the image that request began with. An image you add goes with the words you
write beside it; sending an earlier request again leaves it in the box.

Each photo has its own conversation, and it follows the photo as you switch; with several photos open,
the heading over the earlier steps names the photo. A project photo's conversation is there when you
come back to it later, under **Earlier session**. Only the words are saved, so a line there says
**Kept** when the photo still carries that edit and otherwise says nothing about the outcome.

**Clear Steps** removes the earlier lines from the conversation, and **Undo** beside
**Earlier steps cleared.** puts them back until your next request or until you leave the photo. Your
kept edits and History are not touched.

With an empty composer, **Up arrow** recalls the last request without sending it. Further Up
presses move through earlier requests; **Down arrow** moves forward and can return to an empty
field. New text is not overwritten by recall. **Put in Box** on a numbered request also lets
you revise its words. If you already have unsent words, **Review Replacement…** compares them
before **Replace Words**; **Bring Back…** can recover the retained previous wording.
These are text changes, separate from document Undo.

**Clear** beside Send clears only the unsent words. **Cancel Pending Request** withdraws a request
waiting for its first photo check; after work starts, use **Stop**. A changed photo can require
**Continue From This Photo** before the next request. Ask retains the words rather than silently
applying them to a different source.

## Working on one area of the photo

### Subject and background requests

On a supported photo with a clear subject, try **“blur the background”**, **“darken the background”**,
**“brighten the subject”**, **“warm the subject”**, **“color pop”** or **“make the subject pop”**.
“Color pop” keeps the subject colored and makes the background black and white. Ask finds the
subject on the device and shows the proposed area with the draft. It does not change your ordinary
selection. More/Less and Strength keep the same area while adjusting the treatment.

This works best with a clear person or a subject against a plain background. The same local cutout
checks used for marketplace images reject a missing or unreliable subject. Ask then says it could
not find the subject and offers Brush, so you can mark it and ask again. A local model may need to download on first
use, but the photo and request stay on your device: nothing is uploaded for these drafts.
Inspect the boundary carefully. A bright object touching the subject can be taken as part
of it, staying sharp during background blur or colored during color pop. Fine hair and
similar foreground/background colors can also be missed. Blur uses one background radius;
it does not model depth or reconstruct the hidden background.

Subject/background drafts need a supported photo. Ask also accepts a single unlocked,
unmasked cutout layer at full opacity with normal blending and enough visible content. It uses
the cutout's transparency as the subject boundary. Complex layer stacks supported for whole-photo
edits do not automatically support these area edits.
A subject mask does not identify “the sky”, “the grass”, a particular garment or a second car.
Use a reviewed selection or the offered editor tool for a more specific target. An image-engine
alternative appears only when connected; no failed subject request sends your photo automatically.

### Mark and review an area yourself

After preparing a checked draft, open **More Options → Brush on Photo**. Draw on the photo or enter
**Left**, **Top**, **Width** and **Height**, then choose **Preview Rectangle**. **Find Local Match**
can suggest a boundary; inspect it before accepting. Skin is only a skin-pixel estimate, and the
experimental sky estimate needs particular care.

**Refine Boundary** lets you paint **Add** or **Subtract**, change brush size and edge softness,
and undo a boundary change. Choose **Use This Area** to accept the visible boundary. The scope then
reads **Reviewed Area**. **Use Whole Photo** returns to the whole image without losing the area.
**Reviewed Areas… → Use for Next Correction** returns to one of up to three retained areas.

Manually reviewed areas support exposure, warmth, shadows/highlights, grain, sepia, glow and
inversion within the allowed source and resource limits. Vignette is whole-photo only. The
subject/background route above has its own supported treatments; it does not grant every
manually marked area the same capabilities.

## Photo size and layer limits

| Photo or request | Current boundary |
| --- | --- |
| On-device drafts without a protected appearance | No fixed megapixel limit |
| Drafts from a connected model, and any draft with a protected appearance | Up to **3,000,000 pixels (3 MP)** |
| Model drafts of an untouched, opaque, untransformed single raster photo; whole-photo exposure, brightness/contrast, temperature/tint or vibrance/saturation only | Up to **24,000,000 pixels (24 MP)**, with neither edge over **6,000 px** |

On a large photo the on-device draft is drawn at preview size, and **Keep** applies the same edit at full size.
For model drafts, the larger path does not include blur, sharpen, clarity, finishing effects, shadows/highlights,
areas or protection, and adding existing edits can move a photo back to the 3 MP path.
Memory, renderer and individual tool limits can still refuse a photo within these dimensions.

Whole-photo edits can sit above a supported opaque layer stack while preserving its text,
groups, masks and existing effects. Single-layer cutouts are eligible within the ordinary source
limits. A single photo layer whose own mask hides part of it (a mask you painted or inverted, or a
cutout with a mask added) takes looks, crops and turns; Ask leaves the layer and its mask as they
are. Noise reduction, mark removal and subject or background work are refused there, with the mask
as the reason: choose **Layer ▸ Masks ▸ Apply Layer Mask**, then ask again. Completely locked stacks, unsupported structures and other transparent sources can
require another workflow. Ask can explain when to use a smaller copy, an editor tool or an
opaque source. Flattening is an explicit editor action.

## When Ask cannot make the change

If the editor has the right tool, Ask offers a button for it: “rotate left”, “crop” and
“remove the background” are examples. A **Crop: Square (1:1)** or another ratio command opens a
centered crop frame for you to adjust; nothing is cropped until **Apply crop**. See
[Crop presets](transform-and-crop.md#crop-presets-from-ask-or-search-commands).

A tool button runs its named editor action when you click it. Unlike an Ask draft, some editor
commands apply immediately and are marked **Applies** in Search Commands. Inspect that label.

If your first request asks for one change that Ask cannot make, its reply stays in the
conversation and you can start a separate edit. Unsupported parts of a compound request stay
under **Still to Address**. If only part of a request can be drafted,
**Partial Draft → Keep Supported Changes** tells you exactly what you are keeping. The unmade
parts remain listed until you use their **Remove** control; removing a request does not undo an
edit. **What I Understood** in **More Options** shows the interpretation and checks. A check
confirms the claimed edit; it does not decide whether the photo looks better.

When a request needs the image engine and none is connected, Ask gives one reply with
**Turn On Image Engine…**. It does not add a second **Still to Address** card for that same
unmade request. Choose the connection action to open setup; connecting alone starts no edit.

If an image engine is connected, Ask can offer it for changes such as object removal, recoloring
or placing a product in a scene. For other unsupported edits, a connection offer can open the
engine setup before it is connected. Opening that setup does not upload or start work. The first engine send
card shows your words, the source, the service and the spending limit. Choose **Send with photo** or **Send only words to the planner** deliberately. Later requests can reuse your tab's
choices. When Ask opens the engine because it cannot make a change on this device, it always stops at the Send card
and says so there. With paid images on, the
line under Ask's box names the image service and the most it may spend, such as *up to $2.00 for paid images from* and
the service's name. Inspect **More Options** to review setup and sharing. [The engine workflow](general-image-editing.md)
has separate resource and service limits; the on-device limits above are not engine limits.

## Asking about a set of photos

From a project, or with several photos open, a request can cover up to 300 photos. The line above the box says which
photos it covers. Each draft has a number, so you can write “make #2 cooler” or “skip #3”.

**Try One First** drafts only the photo it names; then **Do the Other N** drafts the rest. **Keep N Selected** keeps
the ticked drafts. **Say What’s Wrong** corrects one draft and sends only that photo again. If the set has drafts you have not kept, **Esc** asks before closing the review, and **Discard and
Close** drops them. Photos you already kept stay saved.

When the set needs the image engine and this is its first send in the session, **Review and Send…** asks which photo
to send first and shows that photo's Send card. Nothing is sent until you press Send there.

## Protecting an area

After reviewing an area and keeping the appearance you want, **Protect This Area** asks later
corrections to preserve it. The reference thumbnail shows the appearance being protected.
**Update Protected Appearance → Use This Appearance** replaces that reference only after you
review it; **Release Protection** ends it. Undoing the kept appearance also ends a protection
that depends on it. A refusal leaves the area and kept edits intact.

## Comparing two treatments

In **More Options**, **Compare Exposure**, **Compare Warmth** or **Compare Two Treatments** can
prepare two versions on your photo. **View A on Photo** and **View B on Photo** change only the
preview; **Prefer A**, **Prefer B**, **Neither** and **Too Similar** record your answer. There are
at most three questions per comparison. **Done Comparing** returns to the draft and its **Keep**
control. A preference never keeps a result for you.

## Follow This Edit

Make an edit yourself, then choose **More Options → Follow This Edit…**. Select the first manual
step to include (up to eight consecutive steps), **Check Selected Steps**, inspect Before/After,
and choose **Use This Direction**. This tells Ask which final values to follow without applying
the manual edit twice. Your manual edit remains applied if Ask cannot reuse it. Recheck after
changing the selected steps; saved notes do not stand in for a current check.

## Using a model

**On This Device** is the default editing method. The separate `agentic` build can also offer
**Use a Model** in **More Options**, with a user-supplied OpenAI or Google Gemini key. Saving a key
or selecting a provider sends nothing by itself. Ordinary builds do not offer these direct
browser provider requests.

Before sending, **Review Model Sharing** lists the recipient and model, exact text, selected
images and whether draft previews are included. **Send Reviewed Request** approves only that
review; **Cancel** sends nothing. The displayed allowance is up to six requests, three model draft
attempts, one automatic revision and 120 seconds of active work, expiring after 30 minutes.
Failures count, and providers may charge. A later review does not renew the allowance.

Model drafts have a narrower range of supported treatments and values than on-device drafts.
A model can prepare a draft; only your **Keep** changes the document. Model sharing is separate
from Library Cloud backup and from the image engine's send card.

## Review a Series

After an eligible Keep, **Do the rest like this** opens review for a local Library project.
Choose a saved example matching the kept photo, then select up to 23 other photos. Where offered,
confirm comparable-lighting groups and choose which photos should retain their own color mood.

**Prepare Series Drafts** leaves the sources unchanged. Compare each source and draft, choose the
ones to keep, then **Review Selected Drafts → Keep These … Drafts** saves new Library versions
for just that set. Prior versions remain available. **Review Put Back** reviews restoration of
an exact prior version; later manual work is not silently overwritten. Only local snapshot
sources in projects with Cloud backup off qualify for this workflow.

Each photo in the review uses the same status words as Activity: **Draft ready, not saved**,
**Draft on the way, not saved**, **Needs you**, **Saved as a new version**,
**Earlier version put back**, **Left as it was**, **Couldn’t finish** and **May not have
finished**. The **Needs You** filter shows the photos that need you.

Stopping leaves confirmed saved versions in place. **Review Remaining Photos** lets you consider
unfinished photos separately. Reopening saved outcomes after a reload is read-only; it does not
recreate old previews or restart work.

## Context: what Ask is allowed to remember

Use **More Options → Context** to inspect the project brief, named directions, vetoes, saved
choices and examples on this device. Saving context and including it in a request are separate
choices. Cards distinguish **Included in This Request** from **Used for This Draft**. **Use as
Draft** prepares words for you to edit and send; it does not send them.

### Forget

**Start Fresh for This Ask** leaves saved project context out of the current request without
deleting it. **Forget What This Project Remembers…** shows what will be deleted from that
project's saved Ask context before you confirm. Neither action removes your document edits. A Keep alone is not permission to
save a preference. The visible exchange belongs to this session; deliberately saved project
context is the durable part.

### Arriving from a project

A request sent into Ask from elsewhere waits for you to review it if current work or unsent words
would be replaced. Check the source and included context before using it. Changed saved context
requires another review; it does not silently substitute new instructions.

## Activity

**More Options → Activity** shows assignment and Series outcomes, including unfinished work.
Opening an outcome inspects it; it does not repeat an edit or restart a run.

## Stopping and continuing

**Stop** ends current work without undoing kept edits or discarding the displayed draft and
composer words. **Continue** resumes the assignment when available. If a change cannot be
confirmed, review the reported outcome before continuing.

## More Options

Use **More Options** for the view switcher, **How Ask Works With You**, source/provider controls
and available review tools. **Guide Me**, **Work With Me** and **Finish for Me** change how many
choices Ask brings back; all three still require **Keep**. If Ask cannot load, **Try Again** retries
the surface. See [loading recovery](performance-and-privacy.md#when-a-panel-or-dialog-fails-to-load)
before reloading the editor.

## What leaves your device

On-device interpretation, photo statistics, subject masks, draft checks and saved Ask context
stay on this device. Downloading a local model is not uploading your photo. The one behind **Point** and
**Brush** marks, and the one that finds the product for a look, download only after you press **Download**. Optional model or
image-engine work uses the explicit sharing choices described above. Including saved context
never authorizes a send on its own. Cloud backup has its own separate per-project opt-in.

See [Performance, memory, and privacy](performance-and-privacy.md) for application-wide storage
and network boundaries. The retired reviewed-run workspace is described in [Agent Run](agent-run.md);
current Ask behavior is governed by [ADRs 0099–0105](../adr/README.md).

## Related reading

- [Common workflows](common-workflows.md)
- [Search Commands](shortcuts-and-command-palette.md)
- [Non-destructive adjustments](adjustments.md)
- [History and Undo](history-and-undo.md)
- [Library projects](project-hub.md)
