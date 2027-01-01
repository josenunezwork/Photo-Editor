# ADR draft — The Mac app carries the Python of the desk

Decided by the owner, 31 December 2026 (the Python goes into the app; no Intel; macOS 15 or newer); how it is made, signed and locked was decided by the lane that built it.
Off: no part of the app starts a program at the desk yet. The app starts its Python in two cases only: in its own check, and once ahead after an install, with a cell of our own.

**Why.** The desk worked only where a developer had made its Python. Fetching one at the first use would save 74 MB of the download, and would need a place of ours, a second signature, and an answer for every broken download.

**What may now happen.**
- `desktop/scripts/deskPython.mjs` makes the Python from the files that `desktop/python/pinned.json` names, from their makers (python-build-standalone on GitHub, PyPI). It refuses a file whose length or SHA-256 is another. A
  developer or the packaging runs it, never the app.
- The app and the working copies use the same one. Its place carries a print of the list, so a changed list makes a new Python beside the old one. `requirements.txt` is gone.
- `desktop/scripts/packDeskPython.mjs` puts it into the app with the code of the desk and one file with all licences, and signs every program and library before the app is signed around them.
- After an install or an update the app runs one small cell, when nobody has touched the Mac for half a minute, in the background class of macOS and not in Low Power Mode (`desktop/src/warmPython.ts`). macOS looks at every library before
  its first use; so nobody waits for that.

**What still may not happen.**
- No program runs without the lock. At each start the Python tries to open a server and to list who uses this Mac. If either goes through, it closes itself in by the same rules (`desktop/python/ownlock.py`), tries again, and ends if it still can.
- The packaging fails unless the packaged app runs a cell with every library, and refuses nine forbidden things with both holds, with the outer one alone and with its own alone, and does not open with neither.
- The app fetches nothing for its Python and writes nothing into itself. The packaging asks for its seal once more after all checks have run.
- A library that changes its version without a changed line in `pinned.json` is refused.
- No signing identity, no notary service and no way of publishing comes with this record.

**The two holds do not lie over each other.** macOS closes a process in once; a second call is refused, whatever the first lock allows. So the Python's own hold is laid only where it finds itself open. Both read the same `lock.sb`: a gap in those
rules is a gap in both. And both stand on a way of macOS that Apple does not document for others.

**scikit-image is gone**, 44 MB on the disk with what only it needs. `cg` never used it. Two saved programs did, for changes between RGB, Lab and HSV, which OpenCV does too: on random colors the way back differs by less than a tenth of one step of 255.

**What was measured.** @@MEASURED@@

**Known and left open.**
- Signing with a Developer ID is written for and was never tried: there is no identity. Without one, the Python needs an exception so that it may load its own libraries (`desktop/python/adhoc.entitlements`); with one it gets none, and that this is
  enough is not proven. Electron needs exceptions of its own then, which are not written. Until then other people's Macs warn before they open the app.
- It was not tried on a Mac without developer tools, nor on macOS 15.
- The App Sandbox, the way that Apple supports, needs a real identity and was not tried.
- OpenCV brings video code that we do not use, about 27 MB. One of our own could leave it out.
- `scripts/gate/edges/network/desktop-scripts.txt` names a new door: the script that fetches the pinned files.
