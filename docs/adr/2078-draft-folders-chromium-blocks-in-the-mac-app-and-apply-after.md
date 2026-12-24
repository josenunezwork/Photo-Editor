# ADR 2078 — Draft: folders Chromium blocks in the Mac app, and Apply after the model question

Date: 2026-12-23. Decided by the lane (product and design decisions are delegated).

**Folders.** Chromium will not hand a page the home folder, the Desktop, Documents, Downloads or a system folder. It asks
the shell, and an unanswered question left the pick waiting for ever. The Mac app now answers every one. The app's own
page, while it is the only page in its session, may use the Desktop, Documents and Downloads when the person chooses or
drops them. It still may not have the home folder or a system folder: a handle to the home folder also reaches the app's
stored keys and the Mac's start-up files, and a linked folder is refused there for the same reason. A refusal shows a
short message.

**Apply.** The first Apply of a look that needs the on-device model asks about its download. Before, either answer only
gave the Apply button back. Now the answer goes on with the Apply the person already pressed: Not Now runs without the
model, and Download runs once the model is here. Cancel, a failed download, closing the window or changing the look
starts nothing. The question is still asked, and nothing is downloaded without a press of Download.
