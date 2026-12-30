# ADR 2225 — Draft: a finished job that went wrong says so

Status: draft, lane saysdone, 29 December 2026. The signs of our own code (1, 2) work wherever `writeProgram` does. The second look (3, 4) is in the app since the leader's decision of the same night (`askLook/again.ts`, called by both roads of Ask and by `runWishes.ts --looker`).

**Why.** Nearly every wrong result of the small model says "Done". Read one by one, the wrong ones show it: in the layers of the file, in a list with rows left over beside photos left over, or to somebody who looks at the photos again.

**What.**
1. `kit/signs.ts`: things that lay apart and lie on each other now; new words that only Photoshop can draw and that will run off the page; a see-through picture that is almost empty. What is clipped to a layer lies on it on purpose and is no sign.
2. `programBox/leftOver.ts`: photos that got no name from a list while rows of the list went to no photo. Silent when the answer names both itself.
3. `askLook/told.ts`: where an answer speaks of photos and no picture was made, the small model sees the photos again, larger, and what was said of each. It is not asked where a list calls the photos by number, or where nothing is said of a single photo.
4. A doubt counts only when a second question confirms it: alone and large, with both opinions and not whose they are (`told.ts`), or with the place close, the other results and the names of the files (`weighed.ts`). Without that, two of five good pictures were doubted.
5. Photoshop files are not looked at by the model in this loop: their pictures may still show old words, and the signs cover them.

A doubt goes to the writer first, which may write one more program. What is still in doubt afterwards is told to the person in a sentence. A look that got no answer, a photo that cannot be read and photos beyond the first 36 are no doubt: they are named as not looked at a second time.

**One look, not two.** What a photo tool made, and every picture in which our own code finds a sign, is looked at close while the program is written (draft-askroad.md). Such a result is asked about no second time. The second look is for the rest: plain pictures, and what is said of photos. A photo that was turned or mirrored is measured by our own code (`askLook/turned.ts`), and whoever looks is told that this is on purpose.

**What is sent.** With the second look, the given photos go to the model provider once more, at up to 760 pixels, a doubted one at up to 1000, with the beginnings of the person's lists. Until now the photos of an answer without a picture left only small. The Send card says so before the yes; it also says when a photo is so small that it leaves whole. Who keeps the pictures back gets no second look, and nothing of them leaves. The writer may be asked once more, within the number of times the card names. The new Ask itself is off by default.

**Measured.** 319 wishes, Haiku, one run each on the same day. Wrong and silent: 35 before; 29 with the signs alone; 15 with the second looks, which mended 7 more, spoiled none and put a doubt on 7. Right: 281 before, 294 after. Doubted though the judge says right: 6, of which 3 show a real fault, 2 are false and 1 only says that no answer came.
