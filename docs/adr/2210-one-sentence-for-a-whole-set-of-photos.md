# ADR 2210 — One sentence for a whole set of photos

Status: proposed, off (no caller in the app yet). Lane askset, 29 December 2026.

**What a person gets.** 12 to 300 photos and one sentence ("same light gray, same size, soft shadow"). Every photo that shows a whole product comes out on the same ground, in the same place and size, in neutral light and with the same shadow. The others are named, each with its reason, and stay as they were.

**Decided**
1. **One program, written once, for one photo.** The model writes a program that sees a single photo; the app runs it for each photo by itself. What makes the set even stands in the program as fixed numbers, so no photo can be off by the model's mood. A run holds one photo in memory, a fault stops one photo, and each finished file is written at once. When the road has `each(photos, …)`, this program is its body.
2. **The writer sees the three photos that differ most** (`three.ts`: the one furthest from the usual, then the least alike), and the sizes of all products in one line. Never all photos.
3. **Code decides what code can.** `photoFacts.ts` cuts the product out with the model on the device and says whether it is whole; `measure.ts` reads place, size, ground, shadow and light, the same way for a given photo and a finished one, so "how even" is one number before and after.
4. **Eyes twice, on sheets.** Once before: twelve photos a sheet, is it a product that can stand alone. Once after: three photos a sheet, each as it was, cut out on a strong color, and as it came out; without the strong color nobody sees a hole on a white ground. What nobody has looked at is never called right.
5. **One more try, with a change of its own, and no new program.** A box to look in, some degrees, a little larger or lower, within limits; or one of two hints for the cut: behind the product is one plain color, or nothing in the product is open (a cloth, a box). So a mended photo cannot leave the set. The better of the two results counts. After that it is left alone.
6. **A stop costs nothing.** What is made is kept under the print of photo, program with its helpers, and own change; answers under what was asked; masks under the photo.
7. **A photo that is too small does not decide the size for all.** The writer is told how large a product may be so that at least half the photos stay sharp. A product enlarged more than 1.8 times is named to look at, one that needs more than three times is left alone.
8. **Holes are only holes when the ground shows through.** On an even ground what has another hue than the ground, is thick, large and ends sharply is part of the product and is filled in, also where it is open to the side; a shadow that took on some color fades out and stays out. A photo that is cut out already keeps its own mask.
9. **Colored paper is not colored light.** The light is made neutral only when the lightest parts of the product carry the same tint as the ground.
10. **One product among other things** (soap between flowers) gets a box at once and is cut out close to it; the headline over the photo stays behind. The box counts only when it says something other than what the device found by itself. One that ends just short of the photo's edge reaches it, so that a product the photo cuts off is seen as such.
11. **A busy Mac is nobody's fault.** When the box gives up by itself, the same run is tried again, nothing is put on record, and no new program is asked for. An answer that cannot be read is asked for once more, then the photo is named to look at.

**Turned down.** A program that sees all photos at once: 45 full photos fill the box. A program for each photo: dear, and no two are alike. The image model for grounds: paid for every photo, and it draws the product anew.

**Sent.** Small pictures of the photos and of the results to the person's own Claude, as Ask does today and says before it sends. Nothing else leaves the device; nothing is paid but these answers.
