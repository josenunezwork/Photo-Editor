# ADR 2055 — ADR draft mb-er-engine-pick: a draft is no longer replaced because the other one "leaves less mark"

Status: draft (lane mb-er-engine-pick, 2026-12-23), decided by the engine round's manager under the owner's delegation.

## Context

A removal makes several drafts on the device. The measured ranking puts one first, and `compareRemovalDrafts` may then
replace it with the second one before anybody sees it, without a model call.

Its first rule swapped on leftover mark alone (`residue`): how much of the mark's contrast against the surround's
average colour a draft still has. A flat fill of that average scores 0 by construction. A draft that correctly rebuilds a
seam, a rail or a shadow under a dark mark is dark there too, and counts as mark left behind. So the rule took out
rebuilt product and put in a grey block.

## Decision

- Leftover mark may keep the second draft out. It never brings it in. It still weighs in through the penalty.
- When it favours the second draft and no other rule decides, the first draft stays and the rule is named. No ranking call
  is added: only a tie asks for one, as before.
- Change outside the mark decides either way, as before (see Not taken).
- The competition result carries `finalistChoice`: the two drafts and the rule that decided.
- `draftChoiceEval.ts` replays this code over a saved bank and prints a table by rule.

## Evidence

Planted marks with a known clean photo. Error is counted per marked pixel over the whole picture: what is left in the
mark plus damage outside it. Better and worse need a 10% and 0.3 level difference.

| Bank | Cases | Changed | Error before → after | Better / worse | By eye, sides hidden |
|---|---|---|---|---|---|
| Saved banks (three) | 635, 499 scored | 45 | 22.03 → 20.12 | 30 / 2 | 31 / 1 of the 32 looked at |
| New marks, seeds 3 and 4 | 158 | 10 | 12.19 → 11.60 | 8 / 1 | 9 / 1 |
| New marks, seeds 5 and 6 | 158, 156 scored | 6 | 12.57 → 11.98 | 6 / 0 | 6 / 0 |

Only the last row is a test of this rule. It was chosen from the first two, then written down with its bar (at least 5
changed, at most 1 worse for 5 better by eye, lower mean) before the marks of seeds 5 and 6 were made. The two new banks
share 79 photos that no earlier bank used. Most of the gain on the saved banks is in one of the three.

Sixteen live requests on the default route: eight had two drafts to choose from, and the old and the new rule chose the
same one in all eight. That shows nothing broke. It does not show the gain.

## Not taken

- **The same limit on outside change.** This was the first version of this lane. Over the saved banks both limits together gave
  22.03 → 20.00, 39 better and 4 worse, but on seeds 3 and 4 they missed the bar set beforehand: 13 better, 6 worse. The outside
  half alone was 4 to 4 there and 4 to 3 on seeds 5 and 6. It lowers the mean slightly and is close to a coin toss per picture.
- **A flat ring fill gives way to a LaMa draft on a plain surround (texture under 3).** Seeds 3 and 4 changed 3 cases where 5
  were required beforehand, so it is not in. On top of this decision it later read 5 to 0 and 8 to 0 on the two new
  banks, and 23 to 5 on the saved ones. It deserves its own test, with two guards still unmeasured: not when LaMa keeps more
  mark ink, and not on a detected bevel rim.

## Known gaps

- `finalistChoice` stops at the competition result. The saved run receipt is written in the turn file, which this
  lane does not own.
- The repository's meter scores the marked pixels only. The whole-picture score above came from a private script.
- The one new-bank loss is large (7.6 → 41.4): on an embossed mark above a perforated panel, LaMa continued the perforation
  over the plain door.
- The signal vote of `replayAb.ts` and the signal rows of the meter use the same function, so their numbers before and
  after this change do not compare.
