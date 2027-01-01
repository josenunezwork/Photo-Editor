# ADR draft: with an API key, a wish is held to its amount whatever its words are

Status: draft.

Before a question leaves, what it can cost at most is set aside. Its words were reckoned by letters, and by what earlier answers of the wish said. Words much denser than those before them could take a wish past its amount: made-up wishes did.

- **The utmost is a token for each byte** of the words, since no token is smaller, with the pictures by their size. Where that and the answer fit in what is left, that is set aside and the question goes. Most questions go this way.
- **Where it does not fit, Claude counts the question first** (`/v1/messages/count_tokens`). [Its page](https://platform.claude.com/docs/en/build-with-claude/token-counting) says: free, with a limit of its own of some thousands a minute, with the system page, tools and pictures in base64. Our questions have no tools.
- **The count is an estimate.** The page says that the bill may differ "by a small amount" and names no number. So 5 percent is our own margin. Once an answer of the wish was billed further from its count, that distance is taken on top. Never less is set aside than by usual words, whatever the count says, and never more than the utmost. A bill more than 5 percent above its count could still pass the amount, by some cents at most in our trials; only the utmost rules that out.
- **Without a count within ten seconds the utmost decides.** Then a wish near its end can be refused that would have gone before.
- **Where Claude refuses the key at the count**, that is the answer, not the price.
- **The Python desk in the app counts nothing.** There the utmost decides always, as its own note says. `npm run ask -- python --with key` is a wish like any other by key: it does ask for a count where it could be close.
- **Nothing new leaves the Mac.** The count gets the same page, words and pictures, at the same address with the same key. It is asked only for a question that would have been sent before this change; one that is too dear by usual words is refused first, as before, and nothing of it is sent.
- **A question can be counted and then refused**, when its count is too high for what is left. Its words and pictures did go to Claude then, for the count alone, after the person's yes and free.
- The amounts themselves are unchanged. The card and the command now say "held to" an amount, not "never more than", because the count is an estimate.
