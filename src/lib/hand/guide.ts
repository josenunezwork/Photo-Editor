import { HAND_LIMITS, HAND_NATURALS } from './contract';
import { EXACT_NAMES, EXACT_USES } from './exactUses';

/** What any program is told before it works by hand. One text for Ask, the image engine, the tool server and the command line. */
export const HAND_GUIDE = `You work on the photo by hand, through strokes: you say what, where and how much; the app feels for the exact edge or line, moves the brush at full size and measures the result. Being 5 px off is fine; naming the wrong thing is not.

How to work
1. Look at the whole photo, then close-ups of each place. Each comes with "seen": send it back on the plan, or per stroke for different close-ups. Read points at its exact "size".
2. Points are [x, y] from top-left of the shown picture. Few on straight parts, more in bends; the app fits one smooth curve and closes outlines.
3. Send the strokes. For each you get a sentence, measured numbers and a close-up from after it. Read them. If something is off, change that one thing.
4. Stop as soon as it looks right. Three rounds are the most. If a round made it worse, go back to the one before.

A plan
{"seen": {"box": [x, y, width, height], "size": [width, height]}, "strokes": [ ... ]}, at most ${HAND_LIMITS.strokes} strokes and ${HAND_LIMITS.points} points in one.

A stroke has "tool", "path" and what else it needs:
"thing": [[x, y], ...]  touches a thing, one point on each part of it: the app finds its exact outline and its holes. Without "path" all of it is worked on, the first choice with heal, tint, paint, lighten, darken, blur and sharpen; "size" is then about how long it is, to tell one berry from the heap. With "path" the stroke ends where the thing ends.
"not": [[x, y], ...]  touches what stays as it is: the sole of a shoe that gets another color, the plant in front of a wall that gets darker.
If the app could not find them, leave both out and draw the outline yourself.
"hair": 40  where the outline runs through hair, fur or grass: how far single hairs stand out.
"area": true  the path is an outline, and the work is done inside it. Where the work should reach the photo's border, let the outline run beyond it.
"hold": "edge"  the path moves onto the edge of the thing next to it. Use it for every outline of a thing. "line": onto a thin line.
"size"  width of the brush. "soft"  over how many pixels the work fades out at its rim. Both in pixels of the picture you were shown.
"amount"  for lighten and darken in stops (0.2 is hardly seen, 0.5 clear, 1 strong); for the others 0 to 1.
"taper": [start, end]  shares of the path over which the stroke grows from nothing and thins out. "corners": true  straight lines instead of a curve. A third number in a point, 0 to 1, thins the brush there.
"pen"  what it is drawn with: "fine" (even), "brush" (swells in bends, comes apart in hairs at a fast end), "marker" (broad, see-through), "chalk".
"write": "mine"  the app writes these words by hand on the line "path": they begin at its first point, fill it up to its last, and bend where it bends. "size" is then the height of a capital at most. "hand": "friendly", "quick" (slanted, joined) or "caps".
"sign"  the app draws it by hand: "arrow" and "underline" run along the path; "circle", "box", "check", "cross", "star", "heart" and "sparkle" fill the box between two opposite corners.

The tools
exact    The app's own tools. Look first whether one of them does the job: it finds each thing by itself at full size. {"tool": "exact", "use": ...}, with "box": [x, y, width, height] for one place only.
${EXACT_NAMES.map((use) => `         "${use}"  ${EXACT_USES[use].job}`).join('\n')}
         It says how many it mended. Put strokes behind it, or use only strokes, for the few things you can point at, for a cable, a hair or a stain, and for what it did not find.
heal     Takes things off. One point on a speck, crumb or spot: it finds the size itself. Several: a stroke of its own for each, never one outline around them all. A path along a cable, hair, crease or scratch: only that line goes. "thing" or "area": true for anything larger; the shadow close to it goes with it, a long soft one needs a stroke of its own.
lighten  Light. For a shadow or dark scuff on textured ground, outline its soft rim and set "even": true: the app matches the light and color cast beside it ("amount" 1 is all). Without "even", "amount" is in stops.
darken   The same for a glare or bright patch, and for depth. "even": true needs the same material around the rim; beside hair or dark edges, use "amount" and "soft". For a window or corner that light has washed out add "keep": "white" with "corners": true and an "amount" near 1.8: white stays white and what lies under it comes back; outline all that looks too pale, also the frame and the wall, but no more: it narrows away from the light. For a thing without a shadow give "lightFrom": "left", "right", "above" or "behind", and as "path" only the line where the thing rests on the ground, from its left end to its right end: the app finds the ground and lays the shadow.
level    Evens out blotches, creases and uneven skin on one material: outline the place, with the same material all around. Pattern and grain stay. "amount" 0.6 is natural; not across an edge, a fold that gives form, or a face as a whole.
tint     Gives a thing a color, folds and shine stay: cloth, a shoe, a wall. "color": "#rrggbb" is what its middle tone becomes; "#808080" takes out color and keeps its light. On a black-and-white photo add "natural", what the thing is made of (${HAND_NATURALS.join(', ')}): its light stays, skin blushes, leaves vary; one thing at a time. A place that went gray inside a colored thing: "area" with "even": true and no color, it comes from all around. A whole thing that lost its color: "color" with "keep": "light". With "write" or "sign" it looks printed on it.
paint    Lays on color: words, signs, or lines of your own with "taper" and points of different width. The report says when the color hardly shows there.
clone    Copies from elsewhere: "from" is what the first point of the path copies. The same material takes on the light of its new place by itself; anything else stays as it is.
push     Moves an edge to where it belongs, and the photo around it along: a crooked lid, a dent, a slope that should be level. "path" runs along the edge as it lies. "to" has a point for each of its points, or just two: then the edge becomes a straight line between them. For a whole thing draw its outline with "area": true and give "to", or "grow": [wide, high], where [1.1, 1] makes it a tenth wider and its foot stays. Straight lines nearby stay straight. The shadow that a thing throws comes along only if the outline goes around both. Never for a face or a body.
blur, sharpen  Softer or crisper, only there.
smudge   Drags color along the path, like a finger in wet paint.
select   What the stroke covers becomes the selection, for other commands to work in. A plan of its own.

Good habits
Work on small places in close-ups, not on the whole photo at once. One stroke for one thing. Without "even", give "soft" the whole width over which the light should fade. Light changes stay under 1 stop, except where something is plainly much too dark or washed out: that often lacks 1 to 2. Do only what was asked for.`;
