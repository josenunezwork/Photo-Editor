# ADR 2263 — The new Ask gives what is good, names what is not, and hands out no empty picture, no torn outline and no silent end

Status: proposed, lane widefix, 30 December 2026. It works only in the new Ask, which is off unless a person turns it on.

## What was decided
- **A refused cut is kept, and at the end somebody looks once more** (`askRoad/goodEnough.ts`). The strict look refuses for any flaw. When no
  cutter passed, the small model sees the photo and the refused cut on a strong flat ground and says good, small or bad. Good goes out;
  small goes out with the flaw named. A cut that holds a neighbor never does. Loose crumbs are taken off first, and where the look
  saw holes, the same cut with its holes filled is asked about first (`withoutHoles.ts`). One question more, only after a refusal.
- **An outline by hand is not handed out when a look faulted it** on a new ground, or missed what was asked (`neverOut.ts`). The photo stays,
  the person reads what was wrong and what helps: a photo where it lies free, their own cut with Quick Selection, a hard edge from an image model.
- **An empty picture never goes out.** That is measured, not asked: 99.7 % one color where the photo shows more. Neither does one of which
  a look says that the thing is gone or the page is blank, whatever else it answered.
- **A set gives its good photos and names the others** (`withoutOne.ts`). One photo that cannot be cut no longer ends all: in the last try the
  program runs without it. A photo of which nothing was made without a word is a fault that its writer hears, and so does it hear that a program that
  stopped saved nothing. An outline drawn by hand counts only against the photo it was drawn on.
- **"The backgrounds stay" is no wish for cut-outs**: such a set is not sent through the machinery for one look (`setRunWords.ts`).
- **A crop is held against what the photo is about** (`cropCuts.ts`): its box is found in the photo and in the crop. Cut off, the writer hears it and
  the person too if it stays, unless they asked for a part. A side the photo itself ends counts only at the top, where a head is.
- **A box around what goes is an eye's box** (`acrossEdge.ts`). The corner of a neighbor in it stays, the end of the thing that sticks out goes.
  Both need a hard edge against the ground there; on rock, water and folds the rule holds back. Where what stays was drawn over what goes, only that stays
  which hangs together with the rest of it (`clearMark.ts`).
- **On an even ground the light runs through from edge to edge** (`programBox/kit/clear.ts`): a curve fitted right around the place, and what it leaves over at the edges
  run out over it. Grain is taken only from pieces without an edge. That ended the smudges on mugs. On a wall whose light
  no curve follows it runs through as well, but only where nothing crosses the edge of the box, or of one up to 1.8 % larger, and the photo does not end there.
- **Around a box the ground is looked at twice** (`programBox/kit/clear.ts`), first wide, and where that shows more than one ground, close. Words on a mug
  were refused only because the mug ends not far from them.
- **The photo as it was is never handed out as done.** If no pixel changed and a look misses what was asked, the person reads that it was not done.
  One reason for it is mended too: a place read off the small picture is a list, programs asked it for `box.left`, and with that nothing changed, without
  a word (6 of 235 programs). Now it has its four sides by name as well (`programBox/kit/photoTools.ts`).
- **A rest is cleared on top.** "A small m is still there" used to refuse the whole filling; now its writer clears the rest on the picture that was made.
- **Every end has words**: what happened, that the photo is as it was, and what to do.

## What it rests on
Asked live, every question to Haiku, about $1.70 in all; the pictures judged by eye, for the fresh requests without knowing which was old and which new.
- **The saved misses again.** Refused cuts, 28: 4 are right now and 1 nearly, 12 that went out torn end in words, 10 keep the small flaw that is told, and one crop
  still cuts its jar but says so. Removals, 35: 3 more are right, none of the right ones is lost. Sets: 3, 3 and 5 good photos where nothing or less came, and a row of
  eight mugs of one height.
- **48 fresh requests, old against new.** Right: 28 before, 31 now. Five are new (two mugs or titles, a wall, a disc, a set of cards), two were lost by another first
  program of the writer, which is written before any of this code runs. **Wrong pictures handed out: 13 before, 2 now**; no new silent one. The aim of 6 more right
  in 24 was not met. Two of the five, and a ring set that now gives 3 of its 4, were mended after a miss in this same round, so they are no blind proof: as it ran
  first it was 29 right and 3 wrong ones handed out.
- Of 177 boxes that saved programs gave to `clear`, 44 went the free way before and go it unchanged; 5 more do now, all clean.

## What was tried and dropped
- Filling an even ground from the app's side as well: the box takes those places first, so it was a second copy of the same thing.
- Other words for the last look's “plain”, which reads like “plain towel”: 69 saved questions, three wordings, no difference. The small model says yes to nearly all
  that is suspected; in the app the large one decides there.
- Counting all boxes of one removal as one place, so that a line of words is no neighbor of the next: no better on the picture.
- Running the light through without the fitted curve: right on the mug, but it flattened a round highlight by 11 steps of 255.

## What stays weak
- Most things that end in words need a better cutter or a picture model: a drum before a drum, a headset on cloth, a ring on stone.
- Haiku as the last judge says yes to nearly every suspicion, so right removals are refused now and then (a pencil beside a card, gold letters on a towel). In the app
  the larger model decides there; that was not measured here.
- In a set each picture is looked at alone, and "nothing to compare with" comes back as a doubt.
- A crop that has to cut the thing is told, not solved: the way out is a wider ground.
