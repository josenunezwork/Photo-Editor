# Draft ADR — Helium on the CLI ladder over the person’s Gemini plan (`--helium agy`)

Decided by the owner, 1 January 2027 ("Helium on the ladder over the person's own Gemini plan (agy), only when asked for"). Amends `draft-heliumstep.md` and [ADR 2308](2308-a-wish-by-a-python-program-may-climb-a-ladder-of-models-the.md).

**What may now happen.**
- On `npm run ask -- python --ladder` (or `--start …`), passing `--helium agy` asks Helium (`gemini-helium-low`, thinking low) through the person’s signed-in `agy` command (ACP over stdio with `--sandbox`, `--include-default-customizations=false`, `--disable-telemetry`, `mcpServers: []`) in place of a Google API key, for that one run only.
- Before the person’s yes, the confirmation sentence names Google and says that Helium is asked over their Gemini plan with the `agy` command, that `agy` is an agent whose tools cannot be switched off for certain, and to use it only for pictures and files that they trust.
- Each question runs in a fresh, empty `0o500` folder under the OS temp directory (outside the repository and the person’s folders), with an allow-listed environment holding no key, token, or secret, inline text/images only (no paths in the words), and removes the folder after. Two questions side by side never share a folder or an ACP session.
- `agy` is checked for the exact model (`gemini-helium-low`, thinking low). No Google API key money is spent; `ladder.json` records `"plan"` (`helium: "plan"` and `way: "plan"` on Helium steps) together with token counts when `agy` reports them.
- On the first sign of any tool (tool call, permission request, file method, command/terminal method), the question ends at once, its answer is thrown away, the process group and its children are killed, and the ladder stops in one sentence without retrying or going on to Opus. Time limit, answer size limit, Stop, and a closed terminal likewise end the process and its children.
- Missing `agy`, not signed in, plan used up, wrong/missing model, and timeout each stop with a plain sentence and no other model takes Helium’s place.

**What still may not happen.**
- `--helium agy` is never the default, never saved to settings, never chosen automatically when a Google API key is missing, and never offered in the Mac app or to batch runs over other people’s folders.
- No key, token, or secret is ever passed into `agy`’s environment or words, and no model silently replaces Helium when `agy` fails or is missing.
- Nothing is sent to Google or Claude before the person’s yes.
