# ADR 2252 — Draft — Ask goes by the person's Claude plan or by their own API key

Status: draft, decided by the owner on 30 December 2026 (one plain choice, the same in the app and on the command line). The new Ask stays off by default.
This changes one sentence of ADR 2198 ("A key for a paid service is not used for programs") and adds a key to ADR 0265's store.

## What may now happen
- A person may add their own Claude API key in Accounts. It lies in the store of the other keys (`provider-keys.json`, encrypted with
  the system's keychain). Unlike the two older keys it is never given to the page: the shell sends the questions itself.
- One saved choice, *Claude plan* or *API key* (`ask-way.json` in the app's folder), holds for the app and for `npm run ask`.
- With the key, the writer and the small looks go straight to Claude's Messages API, up to twelve side by side, fewer when Claude says
  there are too many. The page and the pictures are kept there for a few minutes (prompt caching), which makes the next question cheaper.
- Before Send the card begins with "Claude plan", or with "API key", its price and the most it can come to; then who gets what.
- The choice stands first in Power while the new Ask is on. What only the image engine uses is closed below it; with the new Ask off, Power is as before.

## What still may not happen
- Nothing goes from the plan to the key by itself. Nobody having chosen means the plan. The key becomes the choice only by a press: on it, or by
  saving a key where there is no plan. At the plan's limit the bar offers the key once, for that one turn, with its price.
- The shell asks with the key only while the key is the saved choice, or for that one turn. A card that named one way never goes the other.
- One press never costs more than was said: the most each question can cost is set aside before it leaves; what may have been
  paid counts as paid. A wish never passes 2 dollars, whatever the page says.
- No key as an argument, in a log, an error, a result file or the environment of the plan's own `claude` command, which would use it.
- A model without a price in `KEY_PRICES` is not asked with a key; so the largest model writes only on the plan.

## Limits
- The command line cannot read the key the app keeps: only the app can decrypt it. Another program
  would need the key of the keychain in plain text, or a door in the app through which every program on this Mac could spend the person's money.
  So it takes `ANTHROPIC_API_KEY` from the environment.
- Pictures by an image model go the way they went before, with their own price.
