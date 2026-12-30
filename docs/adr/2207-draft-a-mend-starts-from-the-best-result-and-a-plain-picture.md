# ADR 2207 — Draft: a mend starts from the best result, and a plain picture with a sign is looked at, too

Status: draft, lane askproof, 29 December 2026. Goes with [the one road of Ask](2208-one-wish-one-program-and-the-program-calls-the-photo-tools.md). Off by default, like the road itself.

**Why.** A second program is sometimes worse than the first. The writer then mended the worse one. And a picture that no photo tool had a hand in was never looked at by somebody else, even when our own code had found a sign of a fault in it.

**What.**
1. `takeRoad` tells the writer which program made the best result so far, and the prompt says to start from that one. Its text is the last thing that is left out of a prompt that is too long. A worse result sends only its whole picture.
2. A picture from a photo tool is looked at close, always. A plain one is looked at close when our own code finds a sign, or when a result of the same wish was in doubt before.
3. A thing that a hand held is cut out, the hand is drawn away, and the thing is set down level. The writer's page says so.
4. `recolor` takes the light of the old color off the ground around the thing.
5. The look before Done may send a good result back, so a mend never takes its place by itself. Two witnesses are needed: less was found against the newer one, and the same judge, who sees both side by side, does not like the older one better. It is asked twice, the second time in the other order, because it leans to the one shown first. On 15 pairs of a good and a bad result that two others had judged, this never gave a good one away and took all 13 mends that had a fault to mend. The side-by-side look alone gave one away there, and one more (J12) in a live run.
6. A cut that calls itself good is looked at once more by the small model (from cx/mb-u5-cutedge), so that a missing piece does not pass in silence.
7. When a result brings a canvas of another size, or hides the photo, the outline of the place that was worked on goes out. On a canvas of another size the finished layer is not outlined either: its box counts from the new corner and would be drawn from the old one.
8. A picture that has none of the shapes the image model draws goes out a little squeezed. Its drawing is held against the shape that was sent, not the photo's own; before, a banner of 2400 by 900 was paid for and then refused.
9. A kept thing holds the photo's pixels in its middle. From its rim inward new light runs out softly, and only where the photo's own pixels are under it. Where only the light is another one, a drawing fades out over a longer way.
10. The writer of the last mend is told that it is the last and must end with `answer`. A trial run in its place had thrown a good result away.

**Why not by signs alone.** On 57 results that were judged before, the look found 28 of 33 bad ones and sent back 8 of 24 good ones. The signs alone found 13 of 33 and named 11 of 24 good ones.

**What is sent.** Nothing of a new kind, always to the same provider, as the text before the press says: for a plain picture with a sign one look more; for each cut that calls itself good up to two small questions with the part of the photo around it; after a mend two questions with both results, small.

**What it gave.** The same 15 jobs, each result seen by two fresh judges who did not know which way made it. Right by both: the old step-by-step way 4; this road 7 in its first live run and 10 in the last one. Seven jobs are better than the old way and one is worse, which is just short of the 8 to 1 that counts as shown. All 15 took 1,405 s instead of 3,247, 707,000 tokens instead of 1,271,000, and $1.71 instead of $3.34. The jobs were mended after their first try, so this says nothing yet about photos nobody has seen.

**Open.** J03 (edges called rough; an earlier live run was right), J07 (a cloud of the old light in one of two drawings), J08 (the small model picks another green each time), J09 (chrome mirrors the place the thing stood in, and neither the look nor a mend gets it right), J13 (the judges part over the navy).
