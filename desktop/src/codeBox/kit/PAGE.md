# Working on photos and Photoshop files in code

Write the body of an async JavaScript function. The names below are in scope; import nothing. Places are pixels from the top left corner of the canvas; opacity goes from 0 to 1; colors are '#rrggbb'. Lists of layers are **top first**. A command does what it says or throws a sentence with what to do instead. Files that were handed in never change; save under new names. End with `answer`.

**Files**
`files` → names, like 'a.psd', 'old/b.jpg'
`await openFile(name)` .psd .psb, or a photo as one layer → doc · `await readPicture(name)` a photo, upright → picture · `await readText(name)`
`newFile({width, height})` → doc, empty · `doc.saveCopy(name)` · `savePicture(picture, name, {quality: 90})` .png .jpg .webp .tif; quality 1–100 · `saveFile(text, name)` .csv .txt .json
`rename(name, newName)` 'folder/name' puts it in a folder
`answer({say, value, did})` once, at the end. `say`: a sentence to the person. `value`: the bare answer to a question. `did`: 'done', or 'ask' (only the person knows something: ask it in `say`), or 'refuse' (wrong or not possible here: `say` why). Never guess what the files cannot show, never help to deceive; then change nothing. What the person did not name stays as it was: size, ground, shadows, other layers.
`console.log(…)` To look first, leave out `answer`: you see what you printed and the pictures you saved, like a cut-out part made larger, and write again. Nothing of it is kept.

**Look around a doc**
`doc.width` `doc.height` `doc.dpi` (or null) `doc.layers` (outermost)
`doc.list({show, where})` → text, a line for each layer. `show`: any of 'place','text','fonts','color','look','effects'
`doc.all()` every layer, all depths · `doc.find(what)` → list · `doc.one(what)` exactly one, or it throws. `what`: a whole name or path ('Prices/Old', any case), a RegExp on the name, `{kind, text, color, hidden, …}` (values or RegExp), or a function(layer)

**A layer**
Set: `name hidden opacity fillOpacity blendMode clipping maskOff layerColor` (label in the panel)
Read: `kind` ('group' 'picture' 'text' 'shape' 'fill' 'smart object' 'adjustment') `path parent layers shown` (it and its groups are not hidden) `left top right bottom width height` (0 by 0: nothing painted) `text fonts fontSize color colors effects adjustment hasMask embedded` ({name, data}); null when it has none; `color` is null when there are several `colors`
`move({left | right | centerX | byX, top | bottom | centerY | byY})` groups move whole
`resize({width | height | fontSize})` one of them; keeps its shape and its center; words stay words, groups go whole
`put('above' | 'below' | 'inside', other)` `put('top' | 'bottom')` order · `copy()` second one right above; `copy(otherDoc)` · `remove()`
`picture()` stored pixels · `setPicture(picture)` · `draw()` as it shows alone, also a group
`maskPicture()` · `setMask(picture)` light shows, dark or clear hides; null for none
`setText(text)` keeps the styles; only Photoshop redraws the words · `setColor(color, {from})` text, fill, shape; `from`: which of several, or 'all'
`setEffects(effects)` all of them, in ag-psd's words; `{...layer.effects, stroke: […]}` keeps the others; null for none

**On the doc**
`doc.add(picture, {name, left, top})` → layer on top · `doc.group(layers, name)` · `doc.crop({left, top, right, bottom})` beyond the edges makes it larger
`doc.draw()` → the finished picture. Effects, adjustment layers and gradients are refused by name.

**Pictures** are `{width, height, left, top, data}`, RGBA bytes. These give new ones:
`fill(width, height, color)` · `words(text, {size, color, font, bold})` size in pixels · `turn(picture, 90 | 180 | 270)` clockwise
`cut(picture, {left, top, right, bottom})`; without a box: trims clear edges · `resize(picture, {width, height, fit})` fit 'inside', 'cover', 'stretch'; one side is enough
`change(picture, (r, g, b, a, x, y) => [r, g, b, a])` for each pixel not clear
`measure(picture)` → `{box, filled, color, name, brightness}`: painted box or null, painted share 0–1, average color, its `name` like 'dark gray', 0 black–1 white
`areas(picture, (r, g, b, a, x, y) => true or false, {min: 20})` → separate patches, largest first: `{left, top, right, bottom, width, height, pixels, color, name}`

Not possible: new text or adjustment layers (copy one), other turns. Sentences with an apostrophe go into "…" or `…`. There is no `Buffer`, `require` or `document`.

**Examples**
```js
const doc = await openFile('shop.psd'), logo = doc.one('Logo');
logo.move({right: doc.width - 40, bottom: doc.height - 40}).put('top');
doc.saveCopy('shop-new.psd');
answer({say: 'The logo is in the lower right corner.'});
```
```js
const page = newFile({width: 1200, height: 600});
page.add(fill(1200, 600, '#ffffff'), {name: 'Paper'});
for (const [i, name] of files.entries()) page.add(resize(await readPicture(name), {width: 580, height: 580}), {name, left: 10 + i * 600, top: 10});
savePicture(page.draw(), 'both.jpg');
answer({say: 'Both photos are side by side.'});
```
```js
doc.one('Title').setEffects({dropShadow: [{color: '#000000', opacity: 0.4, angle: 90, distance: 8, size: 12}]});
```
```js
const dark = areas(await readPicture('tray.jpg'), (r, g, b) => r + g + b < 200, {min: 400});
answer({say: `${dark.length} dark spots.`, value: dark.length});
```
