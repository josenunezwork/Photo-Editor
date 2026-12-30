# Draft: over many photos, a result belongs to the photo the app saw being read, and one photo or question costs itself alone

- Status: accepted
- Date: 2026-12-30
- Decided by: the lane mendsets, from the faults sets-1 to sets-8

## Decision
1. **Which photo a result comes from** is told first by the app's own record: the files the program asked for since the result before. A program that works file by file is believed by that record. When it read everything first, the name decides, and a bare number in a name never against the order in which the files were read. Where the two speak against each other the source is unknown, and Keep adds a new photo in place of a new version.
2. **Going on after Stop** runs the same program over the remaining files. When its results take names of the first half, or belong to no single photo (a list, a sheet), the program runs once more over all files. It asks no model. If that breaks off, both halves stay, and a taken name gets "(2)".
3. **A photo of a set that can no longer be read** is left alone at whatever moment that shows, and the set goes on. A cutter that breaks off is tried twice; when it fails for more than half of the photos the set stops and says that it is the Mac.
4. **A question without an answer is asked twice.** After that a look counts as "nobody has looked at it", so the photo goes to the person. The set ends only when four questions in a row stay silent, when Claude cannot be asked at all, or when the program itself is not answered.
5. **At its price limit a set asks nothing more** and shows what is made; what nobody looked at is for the person to look at. The limit is the same as before. Without a program there is nothing to show, and the card offers no Go On.

## Consequences
- A question that failed may be sent a second time. It counts towards the same limit; nothing else is sent, and nothing is sent to anybody new.
- Going on with a program that numbers its results takes the time of the whole folder again, on this Mac.
- Small pictures for a set are all made from one 640-pixel copy, two whole photos open at a time. Sheets differ by a hair from those of an older app, so a set begun there may ask its first questions anew.
