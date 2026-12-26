# ADR 2124 — Draft ADR: a Look asks the object model before it holds a plain photo for old background

Status: proposed, 25 December 2026, decided by the fixsuggest lane on the instruction that Suggest a Look must not turn
down plain product photos. Amends "Classical admission takes priority" in
[ADR 0157](0157-on-device-object-segmentation.md) and the consequence of
[ADR 2121](2121-draft-adr-an-outline-is-checked-against-the-photo-before-it.md) that a product in the backdrop's own
colour may be held though its outline is right.

Of 32 product photos a white Look could cut out eleven, and it held ten of those for old background. Two things were
wrong. The quick outline separates by colour, so on a graded backdrop it took the ground and its shadow in, and the photo
was rightly held although a good outline was at hand. And both counts of old background go by colour alone: a mug's
shaded side on a sheet of its own blue, or white knit on a white wall, counted as backdrop even inside a right outline.

- **The object model is asked before a photo is held.** When the quick outline would be held on the Look's background,
  the model may draw the same product closer. Its outline stands in only if it lies inside the quick one, keeps most of
  it, leaves out nothing but ground, and is not a person. Otherwise the quick outline stays and the photo is held as before.
- **A model's outline is a second witness.** Colours that agree with the backdrop are the product's own where the photo
  itself has an edge right at that outline. Old ground runs on past an outline without a step, so it still counts.
- **An outline drawn too wide is seen at any width.** For a model's outline the share that runs through plain ground,
  where the photo has no edge at all, may be 8 % at most. Colours alone see such a ring only a few pixels deep.
- **No gap is opened where the model is sure of product.** Stone, knit and glaze in the backdrop's colour came out with
  holes. Over real gaps the model is hardly ever sure, so they still open.
- **A missing model is the reason given.** If the model is not on the device, the photo waits for it by that name
  instead of being held for its background, and Suggest a Look shows the question with Download.
- **Up to eight samples are swapped in** while fewer than three pass, so one photo that cannot be done does not stop the rest.

An outline drawn by colour is counted and drawn exactly as before. The witness is read from the receipt's route, so no
saved format changes.

All eleven pass now. Ten right outlines were then spoiled on purpose, each in nine ways: a ring, a side, a top or a strip
under the foot of old ground left in. All ten right ones passed, and 86 of the 90 spoiled ones were held or mended. Three
of the other four hold ground as white as the Look, and one a rim of 1 px.

Left as before: the 21 photos no route cuts out. Most stand on busy surfaces, where the model has been wrong too often to
answer alone, and one product is taken for a person.
