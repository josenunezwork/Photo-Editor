# ADR draft — On a Claude plan the strongest model leads a hard wish from its first program on

Decided by the owner, 31 December 2026: "Let Opus lead hard wishes in the new Ask from the start when the person uses a Claude plan. By key it stays
Sonnet." It works only in the new Ask, which is off unless a person turns it on, and in a wish from the command line.

**Who leads.** `askDesk/whoLeads.ts`, `ask-face-lazy/hardRoad.ts`

| Wish | Way | First | After a failure |
|---|---|---|---|
| hard | plan | Opus, on the short road and at the desk | Opus again; Sonnet once Opus gives no answer |
| easy | plan | Sonnet | Opus writes the third program; at the desk Opus goes on when Sonnet is stuck |
| any | key, or a `claude` command that is not known to be on a plan | Sonnet | Sonnet |

- **`sizeOfWish` says what is hard** (`askDesk/whoLeads.ts`), from the words of the wish alone, in English, German, Spanish and French: one part in another color,
  something taken away, lettering on a thing that is replaced or follows it, a poster or another made thing with several parts, a repair, several photos that must match or
  several results from one, a thing in a scene. `hardKind` (`askDesk/whoGoes.ts`) still decides alone whether a wish goes straight to the desk.
- **Small, and so Sonnet's, is a wish only when nearly all of it is accounted for**: size, crop, format, straightening, a plain ground, lighter or darker, a border, words to write, a logo, blur and questions, which it did well.
  The name of a file, words that are to be written and what shall not be done are not read as a wish. A nod such as “a bit less” is as hard as the wish before it.
- **Whatever is left over makes it unsure, and then Opus leads**: an order in a word that is not known (“ditch the hanger”), too many unknown words, another language. A small wish led by Opus costs a little of the plan, a hard one led by Sonnet gives a wrong picture.
- **When Opus gives no answer** (the plan has no more of it, an error, no answer in time) Sonnet does the same step and all after it, and Opus is not asked again for this wish.
  An answer that was waited for for a minute and did not come is not waited for a second time where somebody else can go on: one such wait takes half of the desk's time.
  The person reads it while it happens and beside the result, and when the time is over they read how much of it went by without an answer. When the plan has nothing left for Sonnet either, it ends as before.
- The card names Opus and says that it uses more of the plan. The command line says it in its one question.

**What a plan is.** The `claude` command can be signed in with a Claude plan or with a Console account, which is billed by use. The app read only that somebody is signed in, and took both for a plan.
Now it reads what `claude auth status` says of it, anew each time the card is made (`desktop/src/cliAccounts.ts`): a plan only where the command names a claude.ai sign-in with no key and one of the plans whose price includes their use (Pro, Max, Ultra, Team; the list with its sources stands in the code); billed where a key or another provider answers; otherwise nobody knows, as with Enterprise, whose seats may hold no use.
Opus is asked only on a plan, also as the next model and when the desk is stuck. In the other two cases the card says that it costs money, or may, and that the app cannot hold it to an amount: the command takes no limit from us. The command line then takes no `--most` and runs for nobody who is not there.
A plan, too, costs money past its limit once a person has switched usage credits on. The command does not say whether they are, so every card of a plan says that it may.
The names of the kinds come from the command itself; its answer was read on a Mac with a plan, and nobody had a Console account to try.

**What still may not happen.** Opus is never asked with a key: it has no price in the table. What is sent, when, what is asked first, the number of
programs, the steps and minutes at the desk and the spending limits are as they were. A question that Opus did not answer counts as one, as it did for the third program.
A set of more than 8 photos, wishes about files without the photo tools and `mend` keep their own writers.

**What it rests on.** Twelve hard wishes, each once, judged blind. The kit led by Sonnet: 3 right, 3 nearly and 6 wrong in one go; 3, 2 and 7 at the desk.
At the desk led by Opus: 4, 5 and 3. Easy wishes stay with Sonnet: 24 of 24 usable there.

**How well it tells them apart.** Of the twelve hard wishes Opus now leads 11 (4 by `hardKind` alone); of two lists of 84 mixed ones 35 and 46 (11 and 9), 29 of these only because something in them was not known. The second list is made of unusual wishes, so more than half of it is unsure.
180 new wishes in four languages, written by somebody who had not seen the rule and not read until it was done: 133 of 140 hard ones went to Opus and 29 of 40 easy ones to Sonnet, a third of the easy ones made to mislead. Some causes of the misses were mended afterwards, so that list proves nothing more.

**What stays weak.** Words are only a sign. Of the hard ones that Sonnet still gets most name a thing that sounds like a border (“the frame of the bike in black”). Called hard and easy in truth: a coral badge, a white logo.
A better way, such as one word asked of a small model, belongs in `sizeOfWish` and nowhere else. No saved run shows Opus leading the short road with this kit; the figures above are from the desk.
