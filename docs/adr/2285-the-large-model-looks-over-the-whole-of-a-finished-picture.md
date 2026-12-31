# ADR 2285 — The large model looks over the whole of a finished picture

Decided by the lead, 31 December 2026, after a measure of four ways to look. It counts on the short road of **New Ask**, which is off by default, and for
a wish from the command line.

**Before.** The small model looked at a finished picture, and the large one was asked only about what the small one had found.

**What may now happen.**
- The large model, at low effort, answers the one question about the whole picture. The small one keeps the close parts and the edges. This holds too
  for results that no photo tool had a hand in, such as words, formats and labels.
- After a mend that cut or cleared something, a second look goes over the edges again. It can ask up to seven more questions a picture. That number is
  read from the code and was not measured.
- **The price a person is told first changed with it:** a simple wish by key is said to cost about 5 cents and not 4.

**For sets, a person may choose less.** The default stays that of [ADR 2271](2271-a-set-is-worked-out-group-by-group-each-group-with-one-line.md): the
large model looks at every result. A mode in which it sees only what code doubts, and two photos of each group, is built (`askSet/byGroups.ts`), and no
door offers it yet. On 14 planted faults code alone named 11, the large model 13 and both together all 14. So about one in five of the faults that the
default finds could go out unseen.

**What still may not happen.**
- That mode is never the default. A door that offers it says beside the choice what it can miss, and a result that nobody looked at is handed on with that word.
- A look decides nothing about spending: it lies under the most that the person was told.
- Nothing new is sent. The same pictures go to the same person's Claude.

**What was measured.** 94 judged pictures of the sample wishes, 46 wrong and 48 good. The eye of before sent 35 of the 46 wrong ones back, the new one 43.
Of the 48 good ones 10 were sent back before and 14 now; 13 of those 14 were "nearly right". A look costs about 1.1 cents more at the median and no more
time. Low against medium effort made no difference that could be told from chance.

**Not proven.** No whole wish was run with the new eye, so more right pictures at the end is not shown. One model judged, on seven sample photos. With a
key only about three such looks fit under the limit at once, so a wish with six pictures may take longer.
