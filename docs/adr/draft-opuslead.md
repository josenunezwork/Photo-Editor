# ADR draft — On a Claude plan the strongest model leads a hard wish from its first program on

Decided by the owner, 31 December 2026: "Let Opus lead hard wishes in the new Ask from the start when the person uses a Claude plan. By key it stays
Sonnet." It works only in the new Ask, which is off unless a person turns it on, and in a wish from the command line.

**Who leads.** `askDesk/whoLeads.ts`, `ask-face-lazy/hardRoad.ts`

| Wish | Way | First | After a failure |
|---|---|---|---|
| hard | plan | Opus, on the short road and at the desk | Opus again; Sonnet once Opus gives no answer |
| easy | plan | Sonnet | Opus writes the third program; at the desk Opus goes on when Sonnet is stuck |
| any | key | Sonnet | Sonnet |

- **`sizeOfWish` says what is hard** (`askDesk/whoLeads.ts`), from the words of the wish alone, in English, German, Spanish and French: one part in another color,
  something taken away, lettering on a thing that is replaced or follows it, a poster or another made thing with several parts, a repair, several photos that must match or
  several results from one, a thing in a scene. `hardKind` (`askDesk/whoGoes.ts`) still decides alone whether a wish goes straight to the desk.
- **What is plainly small stays with Sonnet**: size, crop, format, straightening, a plain ground, lighter or darker, a border. So do words, a logo, blur and questions, which it did well.
- **When no word of it is known, Opus.** A small wish led by Opus costs a little of the plan, a hard one led by Sonnet gives a wrong picture.
- **When Opus gives no answer** (the plan has no more of it, an error, no answer in time) Sonnet does the same step and all after it, and Opus is not asked again for this wish.
  The person reads it while it happens and beside the result. When the plan has nothing left for Sonnet either, it ends as before.
- The card names Opus and says that it uses more of the plan. The command line says it in its one question.

**What still may not happen.** Opus is never asked with a key: it has no price in the table. What is sent, when, what is asked first, the number of
programs, the steps and minutes at the desk and the spending limits are as they were. A question that Opus did not answer counts as one, as it did for the third program.
A set of more than 8 photos, wishes about files without the photo tools and `mend` keep their own writers.

**What it rests on.** Twelve hard wishes, each once, judged blind. The kit led by Sonnet: 3 right, 3 nearly and 6 wrong in one go; 3, 2 and 7 at the desk.
At the desk led by Opus: 4, 5 and 3. Easy wishes stay with Sonnet: 24 of 24 usable there.

**How well it tells them apart.** Of the twelve hard wishes Opus now leads 11 (4 by `hardKind` alone); of two lists of 84 mixed ones 30 and 34 (11 and 9), 14 of these only because no word was known.
Forty new wishes, ten in each language, written by somebody who had not seen the patterns: 35 right at first, English 9, German 7, Spanish 10, French 9. The causes of the five were
mended afterwards, so the same forty prove nothing more.

**What stays weak.** Words are only a sign. Missed: a catalog picture with a price tag in a corner. Called hard and easy in truth: a coral badge, a white logo. In a language that is not one of the four a wish goes to
Opus unless a word looks known. A better way, such as one word asked of a small model, belongs in `sizeOfWish` and nowhere else. No saved run shows Opus leading the short road with this kit;
the figures above are from the desk.
