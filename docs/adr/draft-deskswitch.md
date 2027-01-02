# ADR draft — What a Mac needs before Ask works at the Python desk

Decided by the lead and built by the lane, 1 January 2027. The setting `gimpshop:askAtPythonDesk` stays off, so nothing changes for anybody yet. Goes on from ADR 2331, 2333 and 2336.

**What may now happen, with the setting on in the Mac app.**
- The packaged app carries the desk's host. Its smoke check has the host do a small job, without Claude, and a package in which that fails is not finished.
- Each wish is given to the desk or to today's road when Ask looks at what would be sent. Today's road takes it where the Mac has less than 16 GB or does not say how much it has,
  where the desk is not ready, and where the desk cannot do that wish. All such reasons stand in `deskOrToday.ts`. The line about memory goes once the desk has been tried on a smaller Mac.
- Keep saves the files that nobody doubts and those the person accepted. The others wait on the card, and the desk keeps the job until nothing of it waits.
- At the end of a program its own code tells which lines the result is made of (`cg/feeds.py`). What a tool said against its own work in any other line is no doubt about the result, so it
  neither stands on the card nor calls a larger model.

**What still may not happen.**
- A wish that the desk still has of before is never lost: it comes up first, whichever road the next one takes.
- A file without an answer is never saved, and a file that was saved is not offered a second time while the window is open.
- Where the code of a program cannot be followed (files, classes, `exec`, tools that work through files), no doubt goes that way. The pixels alone decide, as before.
