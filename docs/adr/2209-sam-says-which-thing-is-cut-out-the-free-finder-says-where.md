# ADR 2209 — SAM says which thing is cut out, the free finder says where its rim is

Status: draft. `cutOut` takes SAM as a new optional port, and nothing in the app hands it one yet. Decided by lane asksam on
29 December 2026.

## What was decided
- **SAM is asked first where it is set up, by box and by name.** Its answers are weighed by its own score, by how much of the box
  they fill, by how far they bear each other out, and by how much of their outline was crumbs. A reading that is
  mostly crumbs loses weight.
- **A doubtful cut by SAM does not end the search.** The old way runs as well and wins when its cut is clean and has all of what SAM
  saw. That gave back the paper band on a ball of yarn and the metal on a cork ring.
- **The free finder draws the rim.** SAM's outline has 288 steps on its long side, the free finder's 1,024. Along SAM's line the free
  finder's rim is taken, but only where it ends there too. Where it runs on, into the tray under a candle, or
  has nothing inside of the line, as in white on white, SAM's own line stays.
- **What a jar holds belongs to it.** A hole in SAM's outline stays open only when it shows colors of the ground and the other
  readings do not contradict it. A hole that SAM filled is opened by the app's own `openToGround`, but only where the free finder
  is not sure of the thing either: without that condition it tore the white label off a bottle.
- **What lies on a thing comes along only when the words say “with”.** Else it is left out, and the report says so.
- **SAM's cut is never refused because the free finder disagrees.** In a crowded place it is the free finder that is wrong more
  often; a disagreement asks for a look.
- **Without a box SAM looks for the thing by its name** (`findNamedThing`, not a second finder). Where several fit, the answer names their
  boxes and asks which one is meant.
- **Without SAM all goes on as before,** and each cut that is not clean says that a better one is possible with SAM set up. The
  same holds for a SAM that breaks off.

## What was tried and left out
- The app's own edge steps for a found subject (`settleSubjectEdge`, `fitSubjectOutline`, `settleStrands`) along SAM's line: on
  scenes with a known truth as good as the plain line (96.81 and 96.82 % alike), slower, and on a jar and a spoon plainly worse
  than the free finder's rim.
- `closeFinderHoles`: it filled the handle of a mug, whose ground is of several colors.
- Taking over whatever the free finder sees beside SAM's thing: it brought back the cloth, the spoon and the glasses.
- Closing every narrow bite in SAM's outline: it took in the edge of what stands in front. A bite is closed only where the
  free finder ends there too.

## What it reaches
An independent eye judged the cuts of both ways mixed, without knowing which was which.

| Photos | Usable, old way | Usable, with SAM | Wrong without a word, old way | with SAM |
|---|---|---|---|---|
| 30 cases from 23 photos never used, judged once | 15 | 18 | 3 | 3 |
| 56 known ones | 39 | 43 | 2 | 5 |

- The 30 were judged before the last two rules (the old way's clean cut wins, `openToGround`); they are not measured on new photos.
  The 56 judged again after them, by themselves: 42 usable and 8 wrong without a word. One of the 8, the torn label, is mended since.
- On 34 scenes with a known truth 28 are at least 97 % right, against 11 before, and none below that says `yes`.
- A cut takes about 4.3 s with SAM loaded, alone or three side by side; loading takes about 15 s more. SAM needs 2.9 GB, the
  program itself up to 2.3 GB.

**The aim was nine in ten. It is not reached.** What is left: small holes with the ground's own white in them, ground between leaves,
cords and handles that end in the air, parts hidden by a hand or by fur, and print that runs up to the rim. The
report does not see the first three.
