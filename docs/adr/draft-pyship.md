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
- No program runs without the lock. At each start the Python asks macOS whether it is closed in, and tries fifteen forbidden things, which takes a few thousandths of a second: to read the number of this Mac, its name, the print of its system, the words another process was started with, the table of the home network, and who uses this Mac;
  to open a server, to reach the network, to ask a service of the system, to start a program or itself again, to leave memory behind, and to write in its own code, in the Python, and beside its folder. If it is not closed in, or one goes through, it closes itself in by rules of its own (`desktop/python/ownlock.py`, `ownlock.sb`), tries all again, and ends if one still goes through.
- The packaging fails unless the packaged app runs a cell with every library, and refuses sixteen forbidden things with both holds, with the outer one alone and with its own alone. With neither, or with
  a gap in the outer one, it must not open. A test runs the same without a lock, where every one goes through: so a refusal says something.
- The app fetches nothing for its Python and writes nothing into itself. The packaging lays the Python anew from the checked files each time, stops where any file of the app names the home folder or the account of whoever builds it, and asks
  for the seal once more after all checks have run.
- A library that changes its version without a changed line in `pinned.json` is refused.
- No signing identity, no notary service and no way of publishing comes with this record.

**How the two holds differ.** `sandbox-exec` lays the outer one before Python starts, by `lock.sb`; it has to let Python itself start. The Python lays its own by `ownlock.sb`, which is a text of its own: it refuses by name what must not go through, for
`deny default` does not cover everything, and starting any program, this Python too, is among it. They do not lie over each other: macOS closes a process in once and refuses a second call. So its own is laid only where nothing closed the process in. Where the
outer one holds with a gap that these tries find, the desk does not open; a gap that they do not try stays open. Both stand on the same way of macOS, which Apple does not document for others.

**scikit-image is gone**, 44 MB on the disk with what only it needs. `cg` never used it. Two saved programs did, for changes between RGB, Lab and HSV, which OpenCV does too, and not to the last digit: on sample photos
a color comes back at most 0.5 to 0.64 of one step of 255 away, on random colors 1.3, and at most a quarter of a percent of the pixels of a sample change.

**What was measured.** One Mac with 30 cores. The packaged app takes 634 MB on the disk, about 415 without the Python and its code; as a ZIP 256 MB against 181, as a disk image 241. In an app whose signatures this Mac had never seen the Python was
ready after 0.5 s and the first program done after 1.0 s; later 0.3 and 0.7 s. While the Mac was very busy the same took 11 and 13 s the first time. The quiet start took under 5 s in the background class. The app's check was whole in a folder with spaces,
on a read-only disk image and after a move, and its seal was whole afterwards.

**Known and left open.**
- Signing with a Developer ID is written for and was never tried: there is no identity. Without one, the Python needs an exception so that it may load its own libraries (`desktop/python/adhoc.entitlements`); with one it gets none, and that this is
  enough is not proven. Electron needs exceptions of its own then, which are not written. Until then other people's Macs warn before they open the app.
- It was not tried on a Mac without developer tools, nor on macOS 15.
- The app shows the licences of its Python and that Python's packages (the app menu, Licenses of Python and Its Packages). Those of Electron, of Chromium and of the npm packages are still missing in the app, as before this change. They are a
  piece of their own, and it has to come before the app goes to other people.
- A program can still read the name of the person's account in `sys.orig_argv` and in the path of its working folder. A later piece closes this: the folder that a program works in will lie under a path without the name.
- The App Sandbox, the way that Apple supports, needs a real identity and was not tried.
- OpenCV brings video code that we do not use, about 27 MB. One of our own could leave it out.
- `scripts/gate/edges/network/desktop-scripts.txt` names a new door: the script that fetches the pinned files.
