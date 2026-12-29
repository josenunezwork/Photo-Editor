# Working on Photoshop files and pictures in code

Write the body of an async function in JavaScript. The names below are in scope; there is nothing else to import. Places are pixels of the canvas from its top left corner; opacity goes from 0 to 1; colors are '#rrggbb'. Lists of layers are **top first**. A command does what it says or throws a sentence that tells what to do instead. The opened file is never changed; save copies. Print answers with `console.log`.

**Files**
`openFile(path)` .psd .psb, or a photo as one layer → doc · `newFile({width, height})` → doc
`doc.saveCopy(path)` → `{notes}`: what is not as one would expect in the copy. Print them.
`readPicture(path)` → picture · `await savePicture(picture, path, {quality})` .png .jpg .webp .tif
An existing file is only replaced with `{replace: true}` as the last argument.

**Look around**
`doc.width` `doc.height` `doc.layers` (outermost ones)
`doc.list({show, where})` → text, a line for each layer. `show` any of 'place','text','fonts','color','look','effects'
`doc.all()` → every layer at any depth
`doc.find(what)` → list, `doc.one(what)` → exactly one, or it throws. `what`: a whole name or path ('Prices/Old', any case), a RegExp on the name, `{kind, text, hidden, …}` (values or RegExp), or a function(layer)

**A layer**
Set: `name hidden opacity fillOpacity blendMode` ('multiply', 'pass through'…) `clipping maskOff layerColor` (label in the panel: 'red', 'none'…)
Read: `kind` ('group' 'picture' 'text' 'shape' 'fill' 'smart object' 'adjustment') `path parent layers` (of a group) `shown` (it and its groups are not hidden) `left top right bottom width height text fonts fontSize color effects adjustment hasMask embedded` ({name, data} of a smart object). `null` when it has none.
`move({left | right | centerX | byX, top | bottom | centerY | byY})` one value for each direction; groups move whole
`put('above' | 'below' | 'inside', other)` `put('top' | 'bottom')` order · `copy()` → second one right above; `copy(otherDoc)` · `remove()`
`picture()` stored pixels · `setPicture(picture)` · `draw()` as it shows alone, also a group
`maskPicture()` whole canvas · `setMask(picture)` light shows, dark, clear and outside hides; `setMask(null)`
`setText(text)` keeps the styles; the picture of the words is made anew by Photoshop only · `setColor(color)` of text, fill, shape
`setEffects(effects)` all of them, in ag-psd's words; `{...layer.effects, stroke: [...]}` keeps the others; null for none

**On the file**
`doc.add(picture, {name, left, top})` → layer on top · `doc.group(layers, name)` → group
`doc.crop({left, top, right, bottom})` the canvas; beyond its edges makes it larger · `doc.draw()` → the finished picture. Effects, adjustment layers and gradients cannot be drawn and are refused by name.

**Pictures** are `{width, height, left, top, data}`, RGBA bytes. These give a new one:
`fill(width, height, color)` · `cut(picture, {left, top, right, bottom})` in canvas places; without a box: trims clear edges
`resize(picture, {width, height, fit})` fit 'inside' (default), 'cover', 'stretch'; one side is enough
`change(picture, (r, g, b, a, x, y) => [r, g, b, a])` for each pixel that is not clear
`measure(picture)` → `{box, filled, color, brightness}`: painted box or null, painted share 0–1, average color, 0 black–1 white

There is no command for: new text layers (copy one, then `setText`), new adjustment layers, turning, drawing words. Say so instead of making something up.

**Examples**
```js
const doc = openFile('shop.psd');
console.log(doc.list({show: ['text'], where: {kind: 'text'}}));
```
```js
const logo = doc.one('Logo');
logo.move({right: doc.width - 40, bottom: doc.height - 40}).put('top');
console.log(doc.saveCopy('shop-logo.psd').notes);
```
```js
const old = doc.one('Product'), box = {width: old.width, height: old.height};
const photo = resize(readPicture('new.jpg'), {...box, fit: 'cover'});
old.setPicture({...photo, left: old.left, top: old.top});
```
```js
for (const color of doc.one('Colors').layers) {
  for (const other of doc.one('Colors').layers) other.hidden = other.path !== color.path;
  await savePicture(doc.draw(), `${color.name}.png`);
}
```
```js
doc.one('Title').setEffects({dropShadow: [{color: {r: 0, g: 0, b: 0}, opacity: 0.4, angle: 90,
  distance: {units: 'Pixels', value: 8}, size: {units: 'Pixels', value: 12}}]});
```
