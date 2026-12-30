# ADR 2197 — A thing is cut out by three looks, and the cut says itself whether it can be used

Status: draft. The tools are in `src/lib/automation/cutTool/`; nothing in the app calls them yet. Decided by lane askcut on
29 December 2026.

## What was decided
- **No new finder.** The free model of the app looks twice, near and with more room, and the colors of the photo are the third
  opinion. The outline comes from the model, the inside from the colors: on real shop photos the model lost pale parts inside
  of a thing (a patch, a scarf's pattern, a pearl petal), and the colors alone lost handles and thin parts of the outline.
- **A cut has one of three answers.** `yes` needs no eyes, `look` needs one look, `no` is an error the program reads. Each doubt
  is a sentence that says what is wrong and what to do about it.
- **A paid cut is asked for only after a `no`,** or when nothing was found. After a `look` that somebody found wrong, the caller
  passes the paid cut in as the finder. The tool itself never pays.
- **What stands in front is known by its foot.** It stands lower in the picture than the thing behind it, so a cut that
  reaches a little past the bottom of its box asks for a look; past a side it takes more. This needs a box drawn close around
  the thing itself.
- **`stand` refuses rather than guesses:** a side at which the photo ended the thing may only lie on that edge of the new
  picture, nothing is enlarged more than 1.3 times, and nothing whole hangs over an edge.
- **The shadow where a thing touches is deeper in a real place than on paper.** The soft shadow the app gives a product on white
  looked thin between other things: in blind pairs the deeper one was better in all eight places where it differs. A shadow
  thrown to one side gets one where the thing touches as well.

## What was tried and left out
- Asking the model again about only the lower part, to see whether something stands in front: it missed the hard case and
  raised four false alarms in 25 clean cuts.
- A step in the lower outline as a sign of two things: clean cuts reach 2.8 % of the height, the missed one 2.6 %.
- How well the rim follows the photo's edge, measured in shares of the rim: no relation to what an independent eye found bad.
  How wide the rim fades out has one, and is what the report says now.

## What this does not do
- It does not finish a part that is hidden or cut off; that is the image model's work.
- A thing in front that ends inside of the box can still come along unnoticed.
- With the free finder alone about two of three cuts of real shop photos can be used as they are (19 of 28 on photos never used
  to tune it); the other nine asked for a look by themselves. Things partly hidden, fur on fur and pale cloth on a pale ground
  are what is left, and they are for the paid cut or the image model.
