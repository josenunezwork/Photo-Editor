# ADR draft — The cut-out model takes up to eight threads in a command, at most half the cores

Decided by the lead, 31 December 2026, on the numbers below.

**Why.** A cut-out asks the model three times, and that was most of the time a program at the Python desk waited for its first picture. The model ran on a quarter of the cores and at most four, a number from
the time when several workers shared a Mac without a rule of their own. Such workers have had that rule since (`liteRtNodeThreadsForWorkers`), and it is not changed.

**What may now happen.** A process that is told nothing takes half the cores, at most eight, so two commands at once never ask for more than there are. `GIMPSHOP_OBJECT_MODEL_THREADS` still decides where it is set.

**The numbers.** One photo, a fresh process each time, seconds for reading the model and three looks, on a Mac with 18 cores that did nothing else, and with one and three other busy processes for each core:

| Threads | Quiet | One a core | Three a core |
|---|---|---|---|
| one, the build without threads | 13.2 to 13.7 | 16.0 | 46.4 |
| 2 | 7.2 | 8.7 | 24.6 |
| 4, as before | 3.9 | 5.1 | 13.6 |
| 8 | 2.3 | 3.4 | 8.1 |
| 16 | 1.5 | 2.7 | 5.9 |

Whole cut-outs on a Mac with 30 cores at a load of 18 to 26, three rounds (two for the last line with 8, for other work was slowed in the third):

| | 4 threads | 8 threads | Most memory, 4 and 8 |
|---|---|---|---|
| one | 5.1 to 5.3 s | 3.2 to 3.4 s | 1.74 and 1.75 GB |
| two in one process, which takes one look after the other | 9.9 to 10.1 s for both | 6.0 to 6.7 s for both | 1.78 and 1.82 GB |
| two processes | 5.2 to 5.4 s each | 3.4 to 4.1 s each | 1.74 and 1.78 GB each |

The answer was the same to the byte in every run of a table. The work in all stayed nearly the same: 13 to 18 s of processor time for one, whatever the count.

**What it does not do.** Sixteen threads are quicker still; eight leaves a busy Mac some room, which is a judgement. A Mac with eight cores gets four threads where it had two, and was not measured.
