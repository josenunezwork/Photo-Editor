# ADR 2321 — A new shadow is thrown by the light of its photo, and a light that cannot be mended ends no program

Decided by the lane that built it, 31 December 2026, from the faults that two blind judges had named that day. It changes what
[the record of the desk's tools](2315-a-program-at-the-python-desk-may-call-the-app-s-tools-for.md) says of `shadow` and `relight`.

**Why.** Of the results that were not right, 32 had a fault of light, color or shadow. Seen close, most faulty shadows had one of four causes:
- The kit drew an even gray halo on both sides of a thing, whatever its light.
- At the Python desk the help of `cg.shadow` spoke of a photo and a mask, and not of a thing that is set down somewhere at some size. So programs drew their own: bars, ellipses, glows.
- Plain Python had no tool at all and drew the same.
- Two things that were lit from two sides stood side by side, and nothing said so.

**How a shadow on a floor is drawn now** (`lampShadow.ts`, in the kit, for Ask, for sets and for the desk).
- The thing stands as a few cards on the round of its foot, and above it each piece is as deep as it is wide, so that a bowl on a narrow foot throws a pool, and a wire, a leg and the band of a ring throw a line. Many points of a
  wide lamp, and of the light of the room, throw it on the floor. A place is as dark as the share of those points that it does not see.
- On what it stands is read off finer cells than it is drawn in: in coarse ones the round end of a leg is a pixel wide and passes for a point, and then two feet of a stool hang over their shadow. All that comes down to the floor
  counts, as the heel and the toe of a shoe. What legs carry does not stand out before them.
- What is seen from its corner, as a box, a book or a card, stands on both its lower edges, and it is no higher than its sides: what one sees over them is its top. A pen that lies there lies.
- So it begins at the foot, is deepest there, gets softer with the height that throws it, and has no edge. Below a thing that floats it lies level, even and lighter, for such a thing has no foot.
- At the desk it has died out when its picture ends (`_inside` in `shadows.py`). Where it would still be dark at the border it gets fainter from farther in, the farther the darker it is there, but from no farther in than the foot that
  stands nearest to that border, or the foot would float. Programs lay a shadow, or a finished picture on a plain color, on a larger page, in a mat or beside others, and there a shadow that had run over the border ended in a straight
  line. One that ends in its picture stays as it was, to the pixel. So near the border of a page a shadow is a little shorter than a camera shows it.
- A program can still crop its finished picture beside the thing and lay it on a larger page. So each result is looked through for a shadow that ends in a straight line (`cut_shadow` in `cg.check`), and the writer hears the place and the
  remedy: lay the thing and its shadow on the page itself. A line counts where the ground beside it is even, where it is as straight as a ruler and comes to nothing little by little at both its ends, and where the dark side has the hue
  of the ground and gets darker toward the thing. The edge of a thing, a table, a panel, a card or a mat is none. Where a given photo shows such a line, too, nothing is said.
- A shadow belongs to a thing. So the line counts only where the dark place reaches one that is large beside it and stands out of the dark place, or fills it. A bar that fades out at both sides, a soft panel, a vignette or a soft place
  behind words is drawn so. A thing may stand on such a bar: the bar is known by its other side, which lies equally far away all along. Letters are no such thing: they are many of one size and have one color each, and things in a row have
  light and dark on them.
- It falls away from the light. A shadow in the photo that lies to one side tells from where. Where that lies evenly, or there is none, the two sides of the thing tell it, right at its outline and only where they are of one stuff.
  Where neither tells, it lies evenly around the foot.
- On one ground all shadows fall to one side, that of the first thing that shows its light. Another thing that is lit from the other side is told, with the remedy: mirror it, unless words are on it.
  At the desk this is certain only where both photos show it by their shadows. Where the look of a thing tells it, that may have two colors, and it is a doubt.
- The picture itself tells it, and not the object that held it: a program copies it, writes on it, saves and opens it. At the desk a ground is known again by the pixels of what was set down on it (`lit_grounds.py`), also when it was made
  lighter or warmer as a whole. In the kit an opened file tells it by the shadow that lies in it, held against the ones that its thing throws to either side. Where nothing is known, as on a ground with other things on it or between two
  layers, `.why` says so.

**What changed in the calls at the desk.**
- `cg.shadow(photo, cut, ground=page, at=(x, y), scale=0.5)` sets a thing down and gives it its shadow, and the first line of its help says so. `at` is now the corner of the thing's box, as in `cg.lay`; before it
  was that of the photo. `at=(0, 0)` on a page as large as the picture still means "not moved".
- A cut-out remembers its photo, so `cg.shadow(cut, ground=page)` is enough. One that was turned, mirrored or laid on a clear page goes in alone, too. A photo that was recolored since it was cut out counts with its new color.
  Where both were made smaller after that, the desk makes the photo and the cut-out it knows smaller, too, in each of the usual ways. If just one of the two is still what it knows, the other one was changed, and that one's
  colors are laid. Where both were changed, or neither is known again, the cut-out's own pixels are laid, and `.ok` is False. So it is mostly after `cv2.resize` with `fx=` where the new size does not come out even.
- Several things get one kind of shadow and one side, by a call for each on the same ground, or by one call with a clear page on which they lie apart (`thingsApart.ts`). Each shadow begins at the foot of its own thing. Two kinds on one
  ground are told.
- Without a kind a thing that floats in its photo floats on the new ground, too, but only while it is alone there. With `kind="floor"`, or beside others, it stands.
- Only `kind="own"` raises `cg.NothingFound`. Where the photo ends at the foot of the thing, it is laid without a shadow, `.ok` is False, and `.why` says what to do.
- `cg.relight` gives a photo back that is light enough, and says so. A white place that is none no longer ends the program: the rest of what was asked is done, and `.why` says what was wrong.
- `white=` takes a mask, too, such as that of a white thing. Its lit side tells the color of the lamp.
- The light repair takes 90 hundredths of a cast, and no longer 85: a white vase had stayed cream under a strong yellow lamp. This holds for `fixLight` in the kit as well. It does not take all of it, as
  [ADR 2143](2143-ask-corrects-a-named-color-cast-in-full.md) does for a cast that a person names: what is called white is often a little warm in truth, and then the rest of the photo turns blue.
- The desk remembers the cut-outs whose rim it found good (`known_cuts.py`) and knows them again when a program mirrored or turned them, cropped them, made them smaller or larger, or laid them on a clear page, alone or beside others.
  Their rim is not checked again then, for the photo whose edges could tell is not there. Before, each such cut-out was called doubtful, good results with them, and a doubt has a program written again. It remembers them after the check
  and not before, or each would vouch for itself. One of nearly the same size was cut out with another mask and is checked, and so is one with its photo still under the clear pixels, one from which a piece was taken, and what a program
  cut out by hand, also when it goes into `cg.shadow` alone.
- A cut-out that was cropped at its foot gets its shadow. Only one whose photo ended there gets none.

**What still may not happen.** Nothing outside the shadow changes: the ground stays as it is, and the thing is the one that `cg.lay` lays. A direction, a softness or a strength that a program names is followed and never bettered.

**What is given up.** The app knows the kit's shadow in a layered file again by drawing it once more. Files that were saved with the old drawing, which is a day old, are not known that way any more: their shadow stays a layer like any other.
At the desk a thing is set down with the rim that `cg.lay` gives it. The old tool also took the old ground out of pixels that are fully covered, up to two inside the rim; in the outermost line of them 1 to 9 hundredths of it stay now, where
0 to 7 did. It is seen only enlarged, and it belongs into `edges.own_colors`, where it helps both calls.

**What was measured.** Old and new side by side under random codes, sides by lot, 72 pairs: 21 faulty results made again with their own grounds, sizes and places, the seven sample photos on five grounds and on a wall, and
nine results that had been right. Programs that had drawn a shadow by hand got the tool's call in its place.
- A model of another vendor that saw only the sheets found the new one better in 66, the old one in 5, and no difference in 1. Of those that had been right it found all nine better. Of the five, two are walls, where both are as
  dark as each other by measure; in two its words fit the other side of the pair by measure; one is a bowl that is lit from the other side than the vase beside it, which neither drawing can mend.
- The builder's eye, which knows the new drawing when it sees it, found 65 better, 7 the same and none worse.

| Seconds, 2 megapixels, one Mac | Old | New |
|---|---|---|
| `shadow` on a floor; on a further ground | 0.40 to 0.97 each time | 0.31 to 0.47, then 0.04 to 0.08 |
| `kind="contact"` | 0.29 to 0.51 | 0.08 to 0.12 |
| `kind="wall"` | 0.26 to 0.59 | 0.24 to 0.45 |
| `relight`, by a place; by a mask | 0.06; not there | 0.05; 0.46 to 0.49 |

The strength of the light repair was set by known casts: a yellow lamp, strong and weak, blue shade, green tubes and none, put on two good photos by arithmetic and taken off again by what is white there, the vase and the sole of
a shoe. Mean distance in color (Lab) from the good photo:

| Taken | The white thing | The rest |
|---|---|---|
| 85 hundredths | 2.8 | 2.6 |
| 90 | 2.5 | 2.3 |
| 95 | 2.4 | 2.3 |
| all | 2.5 | 2.4 |

With 90 both came nearer than with 85 in six of the ten cases, stayed the same in two and were farther off in two, the vase under the weak yellow lamp and under green tubes. With 95 the vase's own photo lost what the shoe's won.
Two photos are few: 90 is a little nearer on average, and more than that is not shown. The photo in which the fault was found, the vase under a strong yellow lamp and with dust on it, comes back with its ground at 168/181/198,
as in the good photo, and the lit side of the vase at 226/225/217 where that has 228/226/219. Seen beside the good photo under random codes, ten pairs, 90 came nearer in five, no nearer in four, and in one the old strength did,
the vase under the weak yellow lamp: so said the other vendor's model and the builder's eye, each by itself.

On six photos in two sizes the old check of the rim called 75 of 90 pictures doubtful in which cut-outs of the desk had only been mirrored, cropped, made smaller or larger or laid on a page; now none. Of 72 made by hand, with a
good mask, with one too wide or with a mere box, it tells the same 69 as before.

The look for a cut shadow: of cuts made on purpose, in pictures of up to 1600 pixels, it found all 140 that were 5 or more levels of 255 deep and lay 25 or more pixels from the thing, 24 of 26 fainter ones, and 40 of 44 that lay 8 pixels
beside the thing. Among about a thousand saved results it named eight, and each of these was cut. Of 1040 drawn bars, soft panels, vignettes, stripes and soft places behind words, many with words, a badge or a thing on them, it names 28,
and in half of these a thing stands right in the shade. It takes 0.01 to 0.37 seconds, and at 50 megapixels 0.13 GB more memory than the other checks need.

**Known and left open.**
- A shadow that is cut off right below the foot, within about 8 pixels, is not told, for there the under edge of a pale thing looks the same. Nor is one that fades out within 10 to 30 pixels: the tool draws none such any more.
- A shadow whose thing cannot be told from its page is taken for a drawn one: that of a white box on a page of the same white, of which only the edges are seen, and that of four or more things in a row that have one flat color each.
- The color of an old ground that shines in a clear or white part, as in the sole of a shoe, stays at the desk. The kit has `seeThrough` and `withoutRoomLight` for it, and no call of `cg` reaches them.
- A set measures how deep the shadows of its cards are. That number was taken anew on things cut out of photos. Things that are lit quite evenly and are flat in front, as boxes are, throw less than it says.
- A program that makes the whole photo half as dark by its own arithmetic and then gives it to `cg.shadow` with the older cut-out can get the wrong pixels for the thing with `.ok` True. It was seen on two drawn pictures, a flat
  white thing on nearly white and a soft shade on strong stripes, and not on a real photo.
- The light is read as left or right, not as high or low. A thing that stands close before a wall throws no shadow on it.
- Two things that touch on one clear page count as one thing in one call, and the one behind then seems to float: an outline alone does not tell a second foot from the handle of a mug. A call for each is the way there, and the help says so.
