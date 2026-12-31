# ADR 2283 — The command line makes cards from a list and serves a page for review to this Mac alone

Decided by the lane that built it; the lead read the server whole and approved it as a new use of the network, 31 December 2026. It adds two words to
[ADR 2282](2282-ask-on-the-command-line-has-one-first-word-for-each-thing-a.md).

**What may now happen.**
- `cards` takes a layered file, a list and the folder of a finished run, and makes a card for each row in every size asked for: a `.psd` whose words are
  still text, and a `.jpg`. Code alone does it.
- `review` opens a page in the browser to look through a run: photo and result side by side, each doubt marked at its place, a key for yes and one for no.
- An answer goes into the record of that run. A yes makes the photo **accepted**. It is never called good, since "good" says that code found nothing.
- For this the command listens on the Mac while it runs (`desktop/scripts/ask/askReviewServer.ts`).

**What the server may not do.**
- It listens on 127.0.0.1 alone, at a free port. No other machine reaches it.
- Every address carries 24 random bytes. A request without them, under another host name, or from another page is refused.
- It gives out only the photos and pictures of this run, by number and never by a path. The page loads nothing from the net.
- Its one way to write is an answer of 8 kB at most, into the record. It changes no picture.
- It ends with the command. It is a tool of the command line and in no bundle of the app.

**What still may not happen.**
- No card is made from a photo that is to look at, refused or left. The row says why, and after a yes in `review` the same command makes it.
- No title is made small without a word. Under 80 percent of the size it has in the file the card is to look at, and under 60 percent none is made.
- A coding agent does not answer in `review`: a yes says that a person looked. This is a rule on the page for agents. Nothing in the code can tell who
  pressed the key.

**What was measured.** An earlier proof made 36 cards by hand-written programs from 12 photos in three sizes. A model looked at the 24 of unlike product
photos: 9 could be posted, 9 had a small fault and 6 should not be shown. The cards added no fault to the cut-outs and hid none, so `cards` takes only good
and accepted photos. Ten rows in three sizes take about 20 seconds with this command.

**Not proven.** Lists longer than ten rows, Safari, and a card opened in Photoshop.
