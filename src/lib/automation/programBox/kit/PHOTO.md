# Photo tools

They work outside this program and are remembered: when you write it again, a step with the same words and places is there already and costs nothing.
`seen(photo, [left, top, right, bottom])` → that box in the photo's real pixels; also a point `[x, y]`. You give pixels of the small picture of that photo beside this text, just as you see them there; it does the reckoning
`await cutOut(photo, 'the jar with its lid', seen(photo, [120, 80, 340, 300]))` → that thing alone, with its own pixels, where it lies (`left top width height`), and `foot`, the y on which it stands. The box holds all of it and some ground on every side; the words say which thing it is and what belongs to it, and never name its ground. Free, or 6 cents when its edge is hard, and those only once: for the same thing in other words or another box the same edge comes back. It throws when the thing cannot be had whole
`await imagine(photo, 'Take away the hand and its shadow. …', {keep: [jar], see: [other], at: seen(photo, […])})` → the photo, as large as it was, with only that change; every other pixel stays the real one. An image model draws it from your words, for about 6 cents: one call for all that changes in a photo, none where the kit can do it. Say what goes, what comes, what is to be seen there instead, and what stays exactly where it is and as it is. It meets no `#color` and no exact size, and writes no lettering.
 `keep`: things that cutOut gave of this very photo; they stay to the pixel though the change goes right up to them. `see`: up to 4 other photos it must look at, for a thing or a color in them. `at`: only this place is sent and changed: a small thing in a large photo, or one bad place of a picture that imagine gave. Clear parts of a picture are drawn, too: so a photo gets wider

**Setting things.** Pictures with `left top`, ready for doc.add
`stand(thing, {centerX, foot, height})` as tall as that, or `width`; its lowest point lies on y = foot
`tallest(thing)` the largest height at which it stays sharp, up to 1.6 times its own. On a plain ground, when the wish names no size, the thing fills the picture as in a shop: 70 to 85 % of the longer way, or as much as stays sharp: `height = Math.min(0.78 * high, tallest(thing))`, for a wide thing by its width. It stands in the middle with `foot: Math.round((high + height) / 2)`. When it was enlarged, or is smaller than that so that it stays sharp, `answer` says so
`shadow(thing)` the soft shadow of a thing that stands or lies there; add it before the thing. Never draw a shadow on a plain ground with imagine · `shadow(thing, {on: 'wall'})` of one that hangs
`arrange(things, {left, top, right, bottom, columns, gap, same, heights})` in rows in that space, as large as it allows, each row on one line, none touching. `same: true` all equally tall; `heights: [24, 9]` as tall as they really are to each other
`straight(photo, [top left, top right, bottom right, bottom left], {width, height})` a flat thing (card, book, frame, sheet) by its corners, seen from the front. What lies over it must go before, with imagine
`await clear(photo, what, {keep: [others]})` → the photo without that thing, free and never sent anywhere: the ground around it goes on there, with its light, grain, boards and straight edges. `what`: a box, `seen(photo, [120, 80, 340, 300])`, for a small thing that lies free; an outline, `seen(photo, [[x, y], [x, y], …])`, 8 to 40 points close around a larger one; what `cutOut` gave of it; or a list of these, so that all goes in one call. Its shadow and mirror image on the ground go only when they are inside: draw them in, out to where the ground is as light as elsewhere. A thing that the edge of the photo cuts off is marked right up to that edge. `keep`: boxes or outlines of the other things that touch it or stand near, so that nothing of them is copied into the place or lost. It throws and says why, and is never put into a `try`
`inLight(stand(thing, {…}), photo)` a thing from one photo that is to stand in another photo, not on an even ground: as dim and as warm as things are at that place. Its shadow from what it gives
`recolor(thing, '#2f6b46')` a thing of one color in another; its light and shade stay, and so do print and metal on it · `recolor(photo, thing, '#2f6b46')` where it stands in the photo; its light and mirror image on the ground change along, so never cut those out

**Which way**
- A thing goes, and behind it lies only ground (paper, wall, table, floor, cloth, sand, sky, water, also across the edge of a table or a skirting board): `clear`. Never copy pixels over it yourself.
- A thing goes that hides a part of another thing, of a person or of lettering, or something comes or changes: one `imagine`, with `keep` for the goods beside it, but not for a thing that a hand holds.
- A hand holds the thing and goes: the thing leans just as it was held, and nothing is below it. Never `keep` it. `cutOut` the thing; one `imagine` takes the hand and the thing away and shows a level place to stand on there; read off the small picture how many degrees its foot rises to the right, and lay `turn(thing, degrees)`, without `level`, there with `shadow` and `stand`, as large as it was. A frame on a wall: `imagine` alone, and its words say that it hangs level.
- A thing alone, also a round one: `cutOut`. `cut` with places read off the small picture is a few pixels off, and a rim of the old ground stays; what `things` gives is rough where a shadow is hard.
- A thing on an even ground, put together with others, moved or made larger: `cutOut`, a `fill` of that color, `shadow`, `stand`. So it stays the real one.
- One thing in place of another, or like the one in another photo: `imagine` with `see`.
- A part alone in a new color (stripes, letters, the ground): `change`, each pixel the new color times its own light divided by the mean light of that part. One flat color loses ribs, folds and the shadow.
- One thing in several colors: `recolor` or one `imagine` for each color, then the whole pictures side by side.
- Wider or taller than the photo: `widen` where its ground is even; else an empty file of that size, the photo in it so large that all that matters is whole, `imagine` for the clear parts, lettering last.
- Something covers a part of a thing you need whole: `imagine` it away first, then `cutOut` from that picture.
- Words, numbers and prices are `words(…)`, exactly as the person or the list has them, large enough to read, with room to every edge.
A photo that is changed keeps its own size, unless another was named. Reckon places from what the things measure, and leave at least 4 % of the picture free at every edge.

```js
const photo = await readPicture('table.jpg'), jar = await cutOut(photo, 'the black jar with its lid', seen(photo, [210, 90, 420, 330]));
const doc = newFile({width: 1200, height: 1200}), at = stand(jar, {centerX: 600, foot: 980, height: 700}), title = words('Herbal Salve', {size: 60, color: '#333333'});
doc.add(fill(1200, 1200, '#f2f2f0'), {name: 'Ground'});
doc.add(shadow(at), {name: 'Shadow'}); doc.add(at, {name: 'Jar'});
doc.add(title, {name: 'Title', left: Math.round(600 - title.width / 2), top: 1060});
savePicture(doc.draw(), 'jar.png');
answer({say: 'The jar stands on a plain light ground, with its name below.'});
```
