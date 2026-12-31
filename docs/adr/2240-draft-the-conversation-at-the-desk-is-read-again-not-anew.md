# ADR 2240 — Draft: the conversation at the desk is read again, not anew

Status: draft. No number: the leader gives it one.

## Context
A hard request takes twenty to thirty questions, and each one tells the whole conversation again. The provider reads the front part at a tenth of the price, as long as it is the same letter for letter. A recolored candle took 27 steps and was worth 2.23 dollars, because it seldom was: twelve pictures fitted into a question, each step showed three to six new ones, and so with nearly every step old pictures left from the front. Old programs were shortened as they aged, with the same effect.

Measured over a relay, 30 December 2026: inside one message the provider finds the front part again only where the question before it ended in a picture. Between two pieces of words it does not. And the `claude` command by itself writes a piece behind ours, with the folder, the day and the budget, and marks only that one; then nothing but the page is ever found again.

## Decision
- Nothing that was said changes, until more than 24 pictures or 60,000 letters are there, or another model goes on that has read nothing yet. Then the old pictures go down to six and the old words are shortened, together (`askDesk/talk.ts`, `withoutOld`). That is the only place that decides it.
- A question of the desk may hold 36 pictures and 120,000 letters. Every other question stays at twelve and 60,000.
- For the desk the command is told to write nothing behind our last piece, and to keep what it read for five minutes instead of an hour. The limit of one dollar for a call is not named there: with one turn it could not end anything, and it stood behind our last piece, too.
- With a key the pictures stand where the words name them, as over the command, and what a question can cost at most is counted from the size of its pictures.
- A thing that is even in itself is found by its own colors first (`flood`), and a found rim is left as it is.

## Consequences
The same 27 answers would have cost about 1.05 dollars. A question gets longer, so a step may send again more of the pictures that were sent before; nothing goes out that did not go out before.

## The time (30 December 2026)
Most steps after the first good state changed nothing that a person sees. So what counts as a fault is now said in one way everywhere: what one sees at 100 %, beside the photo.
- A result is never shown larger than twice its size, and the line of a mask over the photo at most three times. A photo still is, for points are read off it.
- What a program keeps as `result` is shown by itself, whole and where it changed, in the same answer.
- A place is named once. A new hard edge is no sign where the photo has an edge already.
- When whoever looks at the end finds nothing, the result goes out, also when the one who made it has a remark. The remark goes with it.
- How much a typed rim is made even goes by the size of the thing.

Lower effort was tried on one request and took more steps, so it stays as it was. What takes the time now is an outline that is typed as points, 12 to 25 seconds each; only a finder saves that.

## Turned round (30 December 2026, afternoon)

A model that types an outline needs 12 to 25 seconds for it, and what it types is worse than what code finds. So the order is turned:

- **Before the first question** code finds what stands in the photo (`askDesk/found.ts`): whole things by the finder, where this Mac has it; their parts by merging pieces of like color and a graph cut from their boxes (`kit/inBox.ts`); what the whole has besides a part; and thin parts that stand out of a thing and go on in front of it, a wick or a stem (`foundThin.ts`). What has no edge of the photo along its rim is thrown out. It takes 0.1 to 1.5 seconds without the finder's own time. Nothing leaves the device for it, and a photo is searched once: whoever calls `findThings` earlier has it ready.
- **The first question** holds these things numbered on one picture. The answer is one line: `return found[2].color('#7C1F2B', {keep: [4]});`. Names are those of the chain of the toolmap lane (`color`, `away`, `ground`, `find`, `keep`); `recolor` is the same as `color`. What is not among them is found by a box or a spot, `find([x, y])`; a rim is laid anew by `.rim(3)`. A found thing and a mask fit wherever a command takes a thing.
- **`run` with `done`** measures the result, lets both eyes look at the same time and hands it over in the same step. If nobody could look, it goes back to whoever made it. `lines` replaces only some lines of the program before.
- **The eye is told what is counted:** how many pixels are the given photo's own. One called an untouched cloth darker beside a light thing, and that cost a minute.

| Request | before | now | steps | cost |
|---|---|---|---|---|
| candle dark red, with the finder | 156 s | 18.3 and 10.4 s | 9 → 1 | $0.23 → $0.04 |
| candle, without the finder | 156 s | 15.8 s | 9 → 2 | $0.23 → $0.03 |
| headphones cream, with the finder | 390 s | 13.7, 10.8, 10.9 s; once 71 s, before the eye was told the count | 29 → 1 | $0.79 → $0.02 |
| one cap of three away | 98 s | 86 s | 7 → 5 | $0.20 → $0.11 |

The finder's own time is not in these numbers: about 5 seconds on the processor here; in the app it runs on the graphics card. With Haiku as the leader the same line comes out, and so the same picture: 22 and 18 seconds.

**Weak:** a thing that goes still depends on `clear`; a cable on wood took 10 steps. Without the finder a dark thing on dark cloth is not found, and the desk works as before. Each request was run one to three times.

## In the app, and for things that go (30 December 2026, evening)

- **The search starts before the wish is sent.** When Ask says what would leave (words stand in the box), the open photo is read and searched in a worker of its own. Nothing of it leaves the Mac, and no model is fetched for it. A press, a scroll or a key outside of Ask ends it at once, the next letter in Ask begins it again, another photo forgets it. Only on a Mac with 16 GB or more. A wish for the desk that needs the free finder offers its 338 MB before the work, no longer in the middle of it.
- **A thing goes in one call,** `found[2].away()`, and every other spelling of it takes the same way: the dark strip at its foot goes along, the other found things keep their own pixels up to the seam though nobody named them, and where the filling leaves a sliver standing, that goes too. A thing with a body goes by its outline, so the app fills it from the ground around; a cable has none, and there the light of the ground runs through.
- **Two found things share no pixel.** Before, both held the strip between them, and a change of the one took a slice of the other along.
- **A part keeps its own line** where that lies on the edges of the photo as well as the finder's: taking turns between the two gave steps of a pixel or two along a straight side. Measured on seven parts of four photos: as good on five, clearly better on two.
- **An unsure cut comes back on the road, too,** with `sure`, `wrong` and a line that begins with "Careful". From 0.7 on (the share of its rim on edges of the photo) it is worked with and named; below that nothing is built on it before it was mended. Another thing than the one asked for never comes back this way.
- **Mending ends when a mend gained nothing** and only small faults are left. The stronger model is not asked then.

In the built app with real Claude, seconds from the press until the result is seen and until it is checked:

| Request | first run, seen / checked | now, seen / checked | cost now |
|---|---|---|---|
| candle dark red, first of the session | 6.3 / 14.8 | 5.2 / 78.1 | $0.20 |
| the same once more | 3.2 / 25.4 | 2.7 / 10.0 | $0.03 |
| headphones cream | 6.5 / 103.4 | 3.1 / 11.7 | $0.04 |
| backpack burgundy, zip pulls stay (fresh) | 4.1 / 84.1 | 3.3 / 41.9 | $0.09 |
| mug mustard, coffee stays (fresh) | 4.2 / 128.2 | 12.2 / 121.4 | $0.24 |
| sofa cloth (fresh) | 186.8 / 191.8 | broke off: the money for the trial was spent | |

At the desk, outside of the app: the cable away and 4:5 in 18.9 s for $0.03 (seen after 12.6); one cap of three away seen after 8.7 to 26.8 s, but checked only after 169 s for $0.16, because the eye kept finding small things where the two caps touched. A sage and a pink ground took one step each, 30 and 46 s with other work on the machine.

**Weak:** what has to stay (coffee, zips, a blanket) costs the steps, not the color. White and plain grounds still go down the road: whether the desk is quicker for them was not measured side by side. The limit 0.7 was not tried on more photos.

## Checked sooner, and no mark on a good picture (30 December 2026, night)

- **What an eye names has to be there.** Each small place is measured (`askLook/flaws.ts`, from 0.4 on, wherever it was named) and looked at once from close by: that place in the photo and in the result, up to four times enlarged, all places in one question of about two seconds. What neither finds is dropped, never told and never marked. On 36 pictures with a fault put in on purpose the two kept 35, all but one faint patch; of 36 claims about the same places in clean pictures they dropped 31. The measure alone kept too few to stand in for the eye, so both eyes still look first.
- **A true small fault is mended once.** What is left of it then goes out named. When a mend changed nothing but the named places, and these are small, only they are looked at again.
- **What stays keeps its own border.** The part that is named is settled by the colors on both sides, so a rough outline is enough: the strip of old navy under a zip pull and the green band round the coffee came from there, not from the eye. It is moved only where the two sides differ in hue; a cream wick on a cream candle stays as it was named. Between a thing that goes and one that stays, the seam strip goes along.
- **What stays can be named by its color:** leather and brass on a navy bag, a beige blanket on a green sofa, the wood in front of it. Red to green tells more than yellow to blue, for sun and sky move only the second. A white print is told in each pixel, as before. And a found thing that holds other stuff says so beside its number, with the call that leaves it as it is.
- **An old color looks duller beside a new one.** Two looks took untouched coffee for grayer. The close look is told how much of a place is the very same as in the photo, pixel for pixel.
- **With a key, whoever looks thinks as little as in every other look.** Those questions went out with the effort of a leading step; an eye took 8 seconds in place of 4.
- **Other stuff has a border.** What is told by its color must also end somewhere: along its border the photo changes, in light or in hue. A blanket, leather and brass do so on most of it; sun on a sofa and the glow of a wooden table on a mug fade out, and belong to the thing. Without this a mug kept a brown patch and a sofa its sunny places. And a color that was named does not wander toward the thing's own.
- **A box around what has a number is that number.** Asked for the sofa, the model wrote no number but a box and the sofa's color, four times of four, once 60 pixels off. A search from the color brought back a piece. Now the numbered parts of that color in that box are taken together, with the slivers between them from their whole. The desk and a line find alike.

Measured in the Mac app with a key, seconds from Send, seen / checked. The builds differ, so these are single runs, not a middle of three; the load of the Mac was between 25 and 100.

| Request | round before | this round, each run | what held it up |
|---|---|---|---|
| candle dark red, first of the session | 5.2 / 78.1 | 4.3 / 9.8, 7.2 / 13.5, 4.5 / 13.5, 5.0 / 13.2, 4.6 / 14.0 | nothing; before, extra rounds after faults that were named, and no cold start |
| the same once more | 2.7 / 10.0 | 2.5 / 8.2, 2.7 / 35.8 | the wick was bitten, mended since |
| backpack burgundy, leather stays | 3.3 / 41.9 | 3.7 / 7.5, 4.4 / 21.8, 4.4 / 16.2 | blue specks, mended since; a sliver of navy at the zip, still open |
| mug mustard, coffee stays | 12.2 / 121.4 | 6.2 / 55.7, 4.4 / 97.9 | the border of the coffee; not run since the last change |
| sofa rust red | broke off | not done in 80 s | a box that brought back a piece; not run since the last change |
| one cap of three away | 169 checked | not run | the money for the trial was spent |

The last two changes, border and box, were run on the programs the model had written, not with the model: sofa three of three clean, mug whole with its coffee, backpack clean but for that sliver.

**Not taken:** the opened question ("what do you see there?") found 18 of 20 faults, but believed 8 of 20 that were not there. Haiku in place of Sonnet saw 9 of 20.
