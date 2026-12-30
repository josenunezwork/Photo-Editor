# ADR 2219 — One look for a whole project, made with the person's own Claude

Status: draft. Lane joinsets, 29 December 2026. Off: only in the Mac app started with `--program-box`.

## What was wrong
A sentence such as "all on the same light gray, same size, same soft shadow" was answered by the set on the device, which
cuts, centers and fills but cannot give a set one shadow or judge whether sixty results belong together. The lane before
this one could, but only from the command line.

## What holds now
- **Told before Send.** On a project, a sentence that asks for one look over 2 to 300 photos opens a card: how many photos,
  what goes to Claude, about what it costs and how long it takes. Nothing is cut out, asked or paid before that press.
- **What is sent:** the person's words, and small pictures of the photos and of the results, to their own Claude account
  through the engine on this Mac; only the small model. Photos go as `001.jpg`, never by their names. Nothing is painted.
- **Every answer is stored before it is used** (`gimpshop-ask-set`, seven days, on this device). Stop, a closed window or a
  crash loses no paid answer: going on asks only what was not answered. A question already on its way at Stop is still heard.
- **One window makes a set.** A browser lock per project (`askSetJob`) is held for the run. A second window is told so.
- **The amount is a promise.** A run that passes four times the amount named, plus 5 cents, stops and says so.
- **Keep is the project's own:** one Undo step for the set, Undo All takes back everything, and only good results are ticked.
- **Photos that do not fit are left as they were**, each with its reason: people, prints, products that leave the frame.
- **Cut out with the model saved looks use**, not with the Mac's own models: those are for the editor alone
  (`desktopNativeSegmentation.test.ts`). If that model is not on the device, the set says so and sends nothing.

## What this costs
Cutting out is done again after a stop, because covers are not stored: about a minute of the Mac's time, no money.
A sentence said before the engine is found goes to the set on the device, as before.
