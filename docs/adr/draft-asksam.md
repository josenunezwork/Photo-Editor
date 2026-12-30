# SAM says which thing is cut out, the free finder says where its rim is

Status: draft. `cutOut` takes SAM as a new optional port, and nothing in the app hands it one yet. Decided by lane asksam on
29 December 2026.

## What was decided
- **SAM is asked first where it is set up, by box and by name.** Its answers are weighed by its own score, by how much of the box
  they fill, by how far they bear each other out, and by how much of their outline was crumbs. A reading that is
  mostly crumbs does not end the search: the old way runs as well and wins when it is clean.
- **The free finder draws the rim.** SAM's outline has 288 steps on its long side, the free finder's 1,024. Along SAM's line the free
  finder's rim is taken, but only where it ends there too. Where it runs on, into the tray under a candle, or
  has nothing inside of the line, as in white on white, SAM's own line stays.
- **What a jar holds belongs to it.** A hole in SAM's outline stays open only when it shows colors of the ground and the other
  readings do not contradict it.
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
