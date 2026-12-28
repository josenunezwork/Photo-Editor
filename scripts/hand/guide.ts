import { HAND_LIMITS } from '@/lib/hand/contract';

/** Complete guide printed by `npm --silent run hand -- guide` (under 800 words). */
export const CLI_HAND_GUIDE = `You retouch a photo through strokes: you say what, where and how much; the app finds the exact edge near your points.

Coordinates
Count [x, y] from the top-left of the picture you were shown, in pixels of its "size" in "seen". Send "seen" back unchanged; a stroke from another close-up carries its own.

Four calls do an everyday wish
1. npm --silent run hand -- guide PHOTO "WISH" --out-dir FOLDER
   This guide, a picture of the whole photo, and numbers on the places the app found, if the wish is about a stain, a dark face, a missing shadow, lost color or a thin line (scratch, stray hair, cable, crease).
2. Read that picture.
3. npm --silent run hand -- play PHOTO '{"strokes": [{"what": "stain", "pick": 3}]}' --out RESULT
   The plan goes right there, in single quotes. A number is best and needs no "tool", "path" or "seen". A missing shadow also takes "lightFrom" if the person names it, a whole thing that lost its color its "color". No number there? Place strokes yourself in the same picture.
4. Read RESULT.sheet.jpg: the whole place before beside after, then close-ups. Right place, all of it, nothing else? Stop.

Only if needed
Other numbers: look PHOTO --find stain | "dark face" | "missing shadow" | "lost color" | "thin line".
A close-up of what is too small to place: look PHOTO --box x,y,w,h (photo pixels) [--out-dir FOLDER]. --at x,y ... (up to 12) measures color and light in stops.
Change one stroke: adjust RESULT --stroke N --strength 0.6 | --off | --redo '{"path": [...]}' ; for a number '{"what": "stain", "pick": 3, "resize": "larger"}' (or "smaller").
More strokes: play on RESULT, --out RESULT. The untouched photo stays.
"check" says what still stands out: mend that once, or --off if worse. A stroke that spoils its place is taken back: outline it better once. Two rounds at most.

Plan and fields
{"seen": {"box": [x, y, w, h], "size": [w, h]}, "strokes": [...]} — at most ${HAND_LIMITS.strokes} strokes, ${HAND_LIMITS.points} points each.
"like": [x, y]  a point on something that already looks right: lighten/darken take their "amount" from it, tint its "color", paint the line it lies on.
"area": true  closed outline, work inside.
"hold": "edge" | "line" | "none"  snaps to nearest edge or thin line.
"size" (width), "soft" (fade width), "hair" (strands 1-400) — pixels shown.
"amount"  stops for lighten/darken (0.2 subtle, 1 strong, 2 nearly black or washed out); 0..1 for others.
"taper": [start, end]  thins ends. "corners": true  straight segments. [x, y, press] (0..1) thins width there.
"pen": "fine" | "brush" | "marker" | "chalk".
"write": "mine"  handwrites along "path" ("hand": "friendly" | "quick" | "caps", "size": max cap height).
"sign": "arrow" | "underline" | "circle" | "box" | "check" | "cross" | "star" | "heart" | "sparkle".
"grow": [wide, high]  scales a pushed outline while keeping its foot (e.g. [1.1, 1]).

One example for each tool
exact         {"tool":"exact","use":"specks","box":[0,0,900,300]}   dust all over ("specks"), an old print's scratches ("folds"); no box: whole photo
heal (spot)   {"tool":"heal","path":[[240,180]]}
heal (cable)  {"tool":"heal","path":[[20,410],[260,390],[520,405]]}
heal (area)   {"tool":"heal","area":true,"hold":"edge","soft":4,"path":[[100,120],[180,115],[175,200],[95,195]]}
lighten       {"tool":"lighten","area":true,"like":[250,420],"soft":28,"path":[[220,180],[340,175],[330,290],[210,280]]}
darken        {"tool":"darken","area":true,"corners":true,"keep":"white","soft":64,"path":[[-200,-200],[300,-200],[260,250],[-200,330]]}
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

Not with strokes
Blur behind a thing, move it, "like this pair": docs/AUTOMATION.md. A folder, white ground, an exact size: docs/BATCH_TOOLS.md.
Which photos of a folder are blurred, crooked, dark or cut off: npm run photos:check -- --in DIR

Which stroke for what
Stain without a number: heal, area.
Cable that leaves its shadow behind: heal, area around both, just clear of the thing it comes out of.
Thing too dark: lighten, area, "like" on the same stuff in good light.
Too bright, light burned in (window, mirror, door, sky, edge, corner): always darken, area, "corners": true, "keep": "white", no "amount": that is measured. Outline all that looks pale, frame and wall too, up to where colors look full: rather too wide. At the photo's border put the points a fifth of the picture outside. "soft": a sixteenth of the picture's longer side.
Shadow on one surface: always lighten, area, "even": true, never "like", "amount" or tint: it measures light and color across the rim. Put a point on the rim at every bend, 16 to 28; "soft" as wide as the rim.
Color gone in one place: tint, area, "even": true, outline just outside the place; no color.
Whole thing lost its color, if it has no number: tint, area, "color", "keep": "light", "hold": "edge", 20 or more points close around it ("corners": true for straight sides).
Missing shadow: "darken (shadow)"; "path" is only the line where it rests on the ground, 6 or more points from left to right.

Good habits
Never push a face or body. "select" goes alone.`;
