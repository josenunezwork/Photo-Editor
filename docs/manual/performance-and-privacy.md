# Speed, storage and privacy

What is kept on your computer, what works without the internet, what is sent anywhere, and what to do when it gets slow or
full.

**In short:** your photos stay on your computer unless you choose to send one. The normal app has no account, no tracking
and no server that takes your pictures. Your projects live in this browser, so keep a copy as a file of anything you cannot
lose.

## Where your work is kept

| What | Where |
| --- | --- |
| Photos you open from your computer | Stay where they are, unchanged. You edit a copy |
| Projects, their photos, versions and looks | In this browser, on this computer |
| What you said to Ask, and which photos are **Delivered** | In this browser, for as long as you keep the photo or project |
| Unsaved work | A recovery copy in this browser, a few seconds after each change |
| Exported photos | Where you save them |

Another browser or another computer does not see your projects, except those you
[back up online](hosted-access.md#back-up-a-project-online) in the version with a sign-in. To move or keep them, use
**Back Up Project** (see [Projects](project-hub.md#portable-project-archives-gimpshoproj)), or save a photo with its layers
as a file.

A browser may clear its storage when the disk is nearly full, and "clear site data" or a private window removes everything.
Two things help:

- On the Projects page, **Storage ▸ Keep on This Device** asks the browser not to clear your projects. The app also asks by
  itself the first time you save.
- **Preferences** (Cmd+, or Ctrl+,) shows how much is used, such as "13 MB of 10 GB". The Storage button in Projects also
  lists the largest projects.

## Unsaved work after a crash

If the browser or the computer stops, open the app again: a line says **Unsaved work on "photo"** with **Restore** and
**Review…**. Restoring brings back the picture with its layers and masks, but not the Undo steps. Until you decide, the
copies stay under **File ▸ More Saving ▸ Review Recovery Copies…**.

A note at the bottom of the window means that a photo has no recovery copy at the moment:

| Note | What to do |
| --- | --- |
| **Not protected** | The browser blocks storage, often because the window is private. Save your work as a file |
| **Storage full** | Delete old recovery copies or projects you no longer need. Do not use the browser's "clear site data": it removes your projects too |
| **Recovery limit** | This photo is too large for a copy. Save the project yourself |
| **Autosave failed** | Save now, then reload the page |
| **No copy yet** | The last changes are still being copied, longer than usual. Keep the page open until the note goes, or save the project |

## Offline, and installing as an app

<a id="offline-and-installing-as-an-app"></a>
Open the app once with a connection and leave it open for a minute. From then on it starts and works without the internet:
opening, editing, Ask on this device, projects, saving and export.

**To install it**, use your browser's own Install action (in Chrome and Edge an icon at the right of the address bar; in
Safari **File ▸ Add to Dock**). It then has its own window, and in Chrome and Edge your computer offers it under "Open with"
for photos.

A few large parts are not included, because many people never need them. Each is downloaded on first use, once, and kept:

| Part | Needed for | Size |
| --- | --- | --- |
| Finding the product | White backgrounds, cut-outs and looks that cut out the product | 176 MB |
| The better finder | Cut-outs of the new Ask in the Mac app | 162 MB |
| Finding what you click | Clicking or brushing an object for Ask | 97 MB |
| Filling larger areas | Removing a large thing in front of a busy background | 204 MB, or 16 MB where the computer is too slow for it |
| Selecting a subject, enlarging, camera RAW | **Select Subject**, enlarging a photo, opening a RAW file | smaller |

The app asks before the first three. These parts then run on your computer; your photo is not sent. Use each once while you
are online if you want to work offline later.

When a new version is ready, a note offers **Reload**. Nothing reloads by itself, and unsaved work is copied first; the
Undo steps are lost.

## What leaves your device

**Normally: nothing.** Opening, editing, Ask on this device, projects and export send no photo, no file name and no usage
data anywhere. There is no tracking and no advertising.

These are the exceptions, and each starts only with you:

| When | What is sent | To |
| --- | --- | --- |
| You agree to download one of the large parts above | Only the request for the file. The other side sees your network address, as with every download | Hugging Face, which stores the files; for the better finder also jsDelivr |
| You turn on the [image engine](general-image-editing.md) and press **Send** | The photo or a part of it, and your words. A card first shows what goes out, and to whom | The service the card names |
| You type a wish for the [new Ask](ask.md#using-a-model) in the Mac app and press Enter or **Ask** | Your words; the names of the photo, its layers or your files; small pictures of your photo; for a closer look places in it at full size, and a very small photo as a whole; what was made, in pictures, and what the programs wrote about it; what is in a list you add, and the words in a layered file. With a Claude plan, Claude’s own program on your Mac adds the e-mail address and number of your account, a number for your Mac and which system it runs; Codex adds your account and your own notes for it (AGENTS.md). The line at the box says who gets what first, and **See What Is Sent** shows all of it. A picture by a paid image service is asked for separately, with its price | Claude, by your own plan or key, or the other AI command the line names |
| You use a model with your own key in Ask, in versions that have it | A reduced picture and your words, after you have seen both. When Ask works by hand, close-ups of that photo too, and the card says so | OpenAI or Google, whichever you chose |
| You use a version with a [sign-in](hosted-access.md) | Your email address and that you are active; a project only if you turn on its cloud backup | The service that runs that version |

Exported photos do not say where and with which camera a photo was taken; the app leaves that out. Two ways keep it:
**Convert Photos…** if you turn on **Keep place and camera data**, and the [command for retouching one photo by
hand](automations.md), which always does. Your name and copyright are
in the file only if you type them into the Export window.

If something goes wrong, press **F8** (or the bell at the bottom right once messages have arrived) for **Copy diagnostics**: a short list of errors without photos, names
or folders. It is copied for you to paste into a report; the app does not send it.

## Remove your data

- One project: delete it in Projects, then choose **Delete Permanently…** under **Recently deleted**. Its prepared pictures
  go with it.
- Everything in this browser: use your browser's "clear site data" for this page. This also removes your projects and cannot
  be undone, so back them up first. Photos on your disk are not touched.
- A project you [backed up online](hosted-access.md#back-up-a-project-online): neither of these removes its copy in your
  account. Delete that one under **In cloud** on the Projects page.

## When it is slow or a photo is too large

Editing uses the graphics chip of your computer. These things help, in this order:

1. Close photos you do not need. Up to 24 can be open.
2. Close other tabs that show video or 3D.
3. Hide or merge layers with strong blurs, shadows and glows; those cost the most.
4. Work on a smaller copy.

**View ▸ Diagnostics ▸ Performance HUD** (Pro; or search for "performance") shows how long a picture takes to draw and how much memory the
photo uses. **Run benchmark (60×)** measures the slowest case and freezes the window for a moment.

| Message | What it means |
| --- | --- |
| "This would pass the photo's … memory limit, so nothing was changed." | The new size or layer needs too much memory. Choose a smaller size or delete layers. One photo may use 1 GB; in Chrome, Edge and the Mac app 2 GB on a computer with 16 GB of memory and 3 GB with 32 GB |
| "This edit is too large to keep earlier undo history" | Only this one step can be undone |
| "The photo display was interrupted." | The graphics chip restarted. Wait; the app picks up by itself. If it cannot, it says so and offers **Reload** |
| "The photo display was reset, … some older steps can no longer be undone." | The graphics chip restarted and your photo is back. There was no room to keep a copy for every step, so Undo goes back less far |

## When a panel or dialog fails to load

**Try Again** loads just that part, and your open work stays. Without a connection it may be a part that was never downloaded
on this computer. After an update a part can need a reload: the button then says **Reload to Update**, and your unsaved work
is offered again afterwards. If the app cannot save something first, it names it; save that yourself before you choose
**Reload and Risk Unsaved Work**.
