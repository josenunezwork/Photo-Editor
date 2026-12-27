import { HAND_LIMITS } from '@/lib/hand/contract';

/** Complete guide printed by `npm --silent run hand -- guide` (under 800 words). */
export const CLI_HAND_GUIDE = `You retouch a photo through strokes: you say what, where and how much; the app finds the exact edge or line near your points, moves the real brush at full size and measures. 5 pixels off is fine.

Coordinates
Count every [x, y] from the top-left [0, 0] of the picture you were shown, in pixels of its "size" in "seen", never in 0..1 fractions. Send "seen" back unchanged; a stroke from another close-up carries its own.
Few points on straight parts, more in bends: one smooth curve goes through them, unless "corners": true.

A stain, a dark face, a missing shadow? Always begin with
   npm --silent run hand -- look PHOTO --find stain | "dark face" | "missing shadow"
It numbers the places it found and measured. Then play {"strokes": [{"what": "stain", "pick": 3}]}, without "tool", "path" or "seen"; a missing shadow also takes "lightFrom". Plainly too small or large? Once: adjust --redo '{"what": "stain", "pick": 3, "resize": "larger"}' (or "smaller"). No line there? Place the stroke yourself.

How to work
1. Look at the whole photo, then a close-up of each place (--box is in photo pixels; --out - prints JSON only):
   npm --silent run hand -- look PHOTO [--box x,y,w,h] [--out FILE | --out-dir FOLDER] [--at x,y ...]
   --at (up to 12 points, in photo or --seen pixels) measures color, light in stops against the photo's middle, and local spread.
2. Play a plan:
   npm --silent run hand -- play PHOTO PLAN.json --out RESULT --sheet
   The untouched photo and strokes stay in RESULT.hand.json: play on RESULT adds strokes without re-encoding, and --out may name RESULT again. Each stroke prints what was measured; --sheet writes 100% before-beside-after close-ups (RESULT.sheet.jpg). look RESULT --compare (or --draft) shows another box.
3. Change one stroke without redoing the rest:
   npm --silent run hand -- adjust RESULT --stroke N --strength 0.6 | --off | --redo PART.json
4. Stop as soon as the close-ups look clean. Three rounds max. Worse? Revert with adjust.

Plan and fields
{"seen": {"box": [x, y, w, h], "size": [w, h]}, "strokes": [...]} — at most ${HAND_LIMITS.strokes} strokes, ${HAND_LIMITS.points} points each.
"like": [x, y]  a point, in the same picture as the path, on something that already looks right: lighten/darken take their "amount" from it, tint its "color", paint the line it lies on.
"area": true  closed outline, work inside (may run past the photo's border).
"hold": "edge" | "line" | "none"  snaps to nearest edge or thin line.
"size" (width), "soft" (fade width), "hair" (strands 1-400) — pixels of the picture shown.
"amount"  stops for lighten/darken (0.2 subtle, 0.5 clear, 1 strong, 2 for what is nearly black or washed out); 0..1 for others.
"taper": [start, end]  thins ends. "corners": true  straight segments. [x, y, press] (0..1) thins width there.
"pen": "fine" | "brush" | "marker" | "chalk".
"write": "mine"  handwrites along "path" ("hand": "friendly" | "quick" | "caps", "size": max cap height).
"sign": "arrow" | "underline" | "circle" | "box" | "check" | "cross" | "star" | "heart" | "sparkle".
"grow": [wide, high]  scales a pushed outline while keeping its foot (e.g. [1.1, 1]).

One example for each tool
exact         {"tool":"exact","use":"specks","box":[0,0,900,300]}   first choice for dust all over ("specks") and an old print's scratches ("folds"); no box: whole photo
heal (spot)   {"tool":"heal","path":[[240,180]]}
heal (cable)  {"tool":"heal","path":[[20,410],[260,390],[520,405]]}
heal (area)   {"tool":"heal","area":true,"hold":"edge","soft":4,"path":[[100,120],[180,115],[175,200],[95,195]]}
lighten      {"tool":"lighten","area":true,"like":[250,420],"soft":28,"path":[[220,180],[340,175],[330,290],[210,280]]}
darken        {"tool":"darken","area":true,"corners":true,"keep":"white","amount":1.8,"soft":64,"path":[[-200,-200],[300,-200],[260,250],[-200,330]]}
darken (shadow) {"tool":"darken","lightFrom":"left","path":[[200,410],[240,428],[300,434],[360,429],[400,412]]}
level         {"tool":"level","area":true,"soft":30,"amount":0.6,"path":[[220,180],[340,175],[330,290],[210,280]]}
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
Thing too dark: lighten, area, "like" on the same stuff in good light.
Window, mirror or corner washed out: darken, area, "corners": true, "keep": "white", "amount": 1.8. Follow the pale part, not only the panes: also pale frame, curtain and wall. It narrows away from the light: no box, stop where colors look full. At the photo's border put the points a fifth of the picture outside. "soft": a sixteenth of the picture's longer side.
Shadow on one surface: always lighten, area, "even": true, never "like", "amount" or tint: it measures light and color across the rim. Put a point on the rim at every bend, 16 to 28; "soft" as wide as the rim.
Color gone in one place: tint, area, "like" beside it on the same surface, outline just outside the place, "amount": 1.
Whole thing needs a color: tint, area, "hold": "edge", 12 or more points around it ("corners": true for straight sides).
Missing shadow: "darken (shadow)"; "path" is only the line where it rests on the ground, 6 or more points from left to right; no "area" or "size".

Good habits
One stroke per spot. Never push a face or body. "select" goes alone. Do only what is asked.`;
