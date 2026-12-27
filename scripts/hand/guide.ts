import { HAND_LIMITS } from '@/lib/hand/contract';

/** Complete guide printed by `npm --silent run hand -- guide` (under 800 words). */
export const CLI_HAND_GUIDE = `You retouch a photo by hand, through strokes. You say what, where and how much; the app feels for the exact edge or line near your points, moves the real brush at full size and measures the result. Being 5 pixels off is fine; guessing light or color is not.

Coordinates
Count every [x, y] from the top-left [0, 0] of the picture you were shown, in pixels of its exact "size" in "seen" — never 0..1 fractions or full-photo pixels unless "seen" matches. Send "seen" back unchanged. A stroke may carry its own "seen" so strokes from different close-ups fit in one plan.
Give few points on straight parts, more where it bends. The app fits one smooth curve through them (closing an area smoothly unless "corners": true) and snaps to edges or lines when asked.

How to work
1. Look at the whole photo, then a close-up of each place (--box is in photo pixels; --out - prints JSON only):
   npm --silent run hand -- look PHOTO [--box x,y,w,h] [--out FILE | --out-dir FOLDER] [--at x,y ...]
   --at (up to 12 points, in photo pixels or --seen pixels) measures #rrggbb color, light in stops against the photo's middle, and local spread without crossing an edge.
2. Play a plan:
   npm --silent run hand -- play PHOTO PLAN.json --out RESULT --sheet
   The untouched photo and strokes stay in RESULT.hand.json, so running play on RESULT adds strokes without re-encoding, and --out may name RESULT again. Each stroke prints its measured report (naming ignored fields); --sheet writes 100% before-beside-after close-ups of places at risk (RESULT.sheet.jpg). Use look RESULT --compare (or --draft) to check another box.
3. Change one stroke without redoing the rest:
   npm --silent run hand -- adjust RESULT --stroke N --strength 0.6 | --off | --redo PART.json
4. Stop as soon as the 100% close-ups look clean. Three rounds max. If a round made it worse, revert with adjust.

Plan and fields
{"seen": {"box": [x, y, w, h], "size": [w, h]}, "strokes": [...]} — at most ${HAND_LIMITS.strokes} strokes, ${HAND_LIMITS.points} points each.
"like": [x, y]  a point on something that already looks right: the app measures there instead of you guessing. lighten/darken take their "amount" from it, tint its "color", paint the line it lies on.
"area": true  closed outline, work inside (extend past the border to reach the edge).
"hold": "edge" | "line" | "none"  snaps to nearest edge or thin line.
"size" (width), "soft" (fade width), "hair" (strands 1-400) — pixels of the picture shown.
"amount"  stops for lighten/darken (0.2 subtle, 0.5 clear, 1 strong, 2 for what is nearly black or washed out); 0..1 for others.
"taper": [start, end]  thins ends. "corners": true  straight segments. [x, y, press] (0..1) thins width there.
"pen": "fine" | "brush" | "marker" | "chalk".
"write": "mine"  handwrites along "path" ("hand": "friendly" | "quick" | "caps", "size": max cap height).
"sign": "arrow" | "underline" | "circle" | "box" | "check" | "cross" | "star" | "heart" | "sparkle".
"grow": [wide, high]  scales a pushed outline while keeping its foot (e.g. [1.1, 1]).

One example for each tool
exact         {"tool":"exact","use":"specks","box":[0,0,900,300]}   the app's own finder, first choice for dust all over ("specks") and an old print's scratches ("folds"); no box: whole photo
heal (spot)   {"tool":"heal","path":[[240,180]]}
heal (cable)  {"tool":"heal","path":[[20,410],[260,390],[520,405]]}
heal (area)   {"tool":"heal","area":true,"hold":"edge","soft":4,"path":[[100,120],[180,115],[175,200],[95,195]]}
lighten       {"tool":"lighten","area":true,"like":[250,420],"soft":28,"path":[[220,180],[340,175],[330,290],[210,280]]}
darken        {"tool":"darken","area":true,"amount":0.45,"soft":32,"path":[[300,90],[420,95],[410,190],[295,185]]}
tint          {"tool":"tint","area":true,"hold":"edge","soft":2,"color":"#1a3560","amount":0.85,"path":[[140,260],[260,240],[380,290],[360,360],[130,350]]}
paint (line)  {"tool":"paint","like":[90,300],"path":[[110,290],[240,250]]}   a broken line: from where it stops to where it goes on
paint (write) {"tool":"paint","write":"mine","hand":"friendly","pen":"brush","color":"#ffffff","size":44,"path":[[420,180],[560,175]]}
paint (sign)  {"tool":"paint","sign":"arrow","pen":"brush","color":"#ffffff","path":[[570,185],[640,220]]}
clone         {"tool":"clone","size":24,"soft":8,"from":[180,220],"path":[[260,220],[310,225]]}
push          {"tool":"push","path":[[120,80],[220,92],[320,80]],"to":[[120,80],[320,80]]}
blur          {"tool":"blur","size":30,"soft":12,"amount":0.5,"path":[[80,90],[190,95]]}
sharpen       {"tool":"sharpen","size":24,"soft":8,"amount":0.4,"path":[[210,140],[290,145]]}
smudge        {"tool":"smudge","size":18,"soft":6,"amount":0.5,"path":[[300,300],[340,295]]}
select        {"tool":"select","area":true,"hold":"edge","path":[[100,100],[260,100],[260,260],[100,260]]}

Which stroke for what
Face or thing too dark, or a place too bright: lighten/darken, area, "like" on the same stuff in good light (a lit ear or hand; a neck lies in shade, so a face may need 0.4 stops more), wide "soft".
Shadow or stain on one surface: lighten, area, "even": true, outline along the middle of its rim; it measures missing light and color cast across the rim.
Color gone in one place: tint, area, "like" beside it on the same surface, outline just outside the place, "amount": 1.
Whole thing needs a color: tint, area, "hold": "edge", 12 or more points around it ("corners": true for straight sides).
Missing shadow: darken, area, on the ground away from the light; one long side runs exactly along the thing's foot without covering the thing; "amount" 0.7, "soft" half as wide as the shadow. Apart from the foot or hard-rimmed it looks false: check close up.

Good habits
Measure with --at before picking stops or colors. One stroke per spot or thing; never ring many specks together. Never push a face or body. "select" goes in its own plan. Write to new file names; existing files not made by this command are refused. Do only what was asked.`;
