# ADR 2214 — A set works side by side, as far as the Mac allows

Status: accepted (decided by the lane, 29 December 2026; the owner asked for big projects first, with the same results for no more money)

**What may happen now.** One look for a set (off by default, Mac app only) cuts out up to ten photos at once, each in a worker of its own, with up to five copies of the cut-out model. How many follows from the cores and the memory (`src/lib/automation/askSet/sideBySide.ts`); a small Mac does two, as before. The engine takes as many questions at once as the memory allows, four to twelve, and tells the page how many. Questions about the first photos leave while the last are still cut out. Up to four finished photos are stored at once at Keep.

**What stays.** The same questions, the same number of them and the same pictures, to the byte: only the order in time is another. Nothing is asked before Send. The limit on what a set may cost holds. The further copies of the cut-out model never download anything. A photo enters the project and the list that Undo All reads one at a time, so a Keep that is cut off leaves at most one photo without its way back, as before.

**Kept on the device.** The cuts of a set lie beside its answers in the `gimpshop-ask-set` database (version 2, one more store; what version 1 holds stays), for the same seven days, and go when the set is kept or discarded and with "erase everything". They are masks and the colors of a rim. Whoever changes how a photo is cut out raises `MADE_BY`.
