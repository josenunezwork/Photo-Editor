# ADR 0319 — The look model downloads only on the person's yes, and its worker holds that rule

Status: accepted (lane mb-s11-q6, 2026-12-22; written at review). Narrows the first-use download in
[ADR 0157](0157-on-device-object-segmentation.md). Decided by the lane under the owner's delegation of product choices.

## Context

Finding the product on a photo without a plain background needs one on-device model: a single 176 MB file from a
pinned address. The project page already asked before that download, but other screens tried a look on photos and the
model worker fetched the file for whoever asked first. Each new screen had to remember the question.

## Decision

1. **The rule.** The file is requested only after the person presses **Download** or **Try Again** on the question, or
   on a yes they gave earlier on this device and have not taken back. **Not Now** and **Cancel** take the yes back.
2. **The worker holds it.** `objectSegmentation.worker.ts` starts at no and learns the answer only from the page
   client, which reads the recorded choice (`objectModelChoice.ts`). Every request for the file, also one that would
   replace a damaged stored copy, goes through the worker's one gated fetch. `allowObjectModelDownload` is the only
   writer of the yes. A model already stored on the device is used without a yes.
3. **A refused request is an ordinary refusal.** The photo is held for a check, never skipped or marked done. A screen
   the person is using then asks, under the work that stopped, and counts the photos that needed the model.
4. **Cancel stops the download also while a try waits for it.** The try ends as refused. A download that a request
   itself had started on the earlier yes runs to its end, and after Cancel the line says so.

This changes nothing about what leaves the device: the request carries no photo or project data.

## Call sites

| Where | Started by | Without the model and without a yes |
|---|---|---|
| Looks dialog: trying samples | the person | asks; Try Again is offered after the download |
| Looks dialog: preview in the look step | the person's settings | asks under the picture |
| Looks dialog: remove a margin mark, switch a step, remove a step | the person | the look is not saved; asks |
| Looks dialog: save a taught step | the person | the look is not saved; asks |
| Review: prepare drafts for a group, save a margin mark to the look | the person | nothing is staged for that photo or saved; asks |
| Project page: Keep Own Size, Smaller Result | the person | the photo stays needing the person; asks under the row |
| Ask: Save Look | the person | cannot save; asks; Try Again is offered after the download |
| A look's run on the project page | the person | asked before the first run, unless every photo was read as plain (below); after Not Now, runs without it and holds the photos that need it |
| Runs an agent started, and resumed runs | not a press | no question and no download; the photos are held for a check |
| Remembered fixes applied in the background | nobody | stops before asking the worker; the photos stay needing the person |
| Warming a stored model | the page | reads the stored copy only |

A photo the plain-background separation can answer never asks for the model, so it gets no question.

**The project page leaves the question out when no photo can need the model** (added by lane mb-s17-a, 2026-12-22, same
delegation). In a project of at most 24 photos, the page reads each photo on this device with the run's own
plain-background step. If that step alone finds the product on all of them, with an outline the run would keep on the
look's own background, and the look and the learned logos leave the photos' pixels as they are, the suggested look is tried
and applied without the question. This is not a yes: nothing is recorded, nothing is fetched early, and the worker still
refuses the download. Any doubt, error or a read that takes too long asks as before. If a photo of such a run is held for
the model after all, the question appears under its results.

The outline is part of it since 2026-12-26 (lane mb-u5-samplecheck). A product photo with a soft shadow at its foot is
found by the plain-background step, but its quick outline takes some of the shadow in, and there the run wants the model.
Without that second question such photos were tried and run with no question first, and came back held.

The Not Now before a project-page run is kept in memory only, until the person presses **Download…** or leaves the
project page. It is never a yes: the run's requests meet the same worker, which still refuses the download.

After such a run, the line that offers the download counts only photos whose stored reason names the model. A pale photo
held by the last on-device route is held for a check too but not counted, because the same reason is stored for photos
the model is never asked about.

When the person presses **Download…** on that line and the download finishes, the line says to apply the look again. It
starts nothing itself, and the next Apply takes it away.

## What may go on without a new press

This lane allows two cases. Neither changes a photo or sends anything:

- **The look step's preview** is drawn again once the model is here.
- **A try the person started while the download is running** waits for it and then finishes what they pressed. If the
  person leaves the screen first, the try ends and saves nothing.

Two more came with the earlier question on the project page and stay as they were: the **suggested look** tries its
samples once the model is here, and a **watched folder** looks again at the new photos that waited for it, under the
person's own setting for that folder.

Everything else waits for the person: a finished download offers **Try Again**, or leaves the control that started the
work to be pressed again.

A saved yes also covers later downloads (a cleared store, a new model file, a download that broke off) that something
the person starts needs. It does not cover the SAM 2.1 model behind Ask's marks, which is a different file.

## Consequences

- A new screen that uses the model cannot download it by accident. If it forgets the question, its photos are held.
- Tests drive the real page client and worker against a counted network (`objectSegmentation.worker.allowed.test.ts`,
  `projectMethodModelNeed.callSites.test.tsx`, `ProjectLooksDialog.modelNeedList.test.tsx`).
- The command-line batch runs its own copy of the model in Node and is not covered by this record.
