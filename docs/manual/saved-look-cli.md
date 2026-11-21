# Apply a saved look from the command line

Run these commands from the GIMPshop Web checkout with its npm dependencies installed.
Use **Make These Consistent → Saved Looks → More → Save Look to a File…** to get a
`.look.json` from the current editor. Use a folder containing only the source photos.
Nested product folders are supported. Choose a new output directory outside the input tree
and put the redirected logs beside it.

```sh
npm run automation:agent-preflight
npm --silent run method -- run --help

npm --silent run method -- run --method /shop/studio.look.json \
  --in /shop/photos --out /shop/studio-results --dry-run > /shop/studio-plan.json

npm --silent run method -- run --method /shop/studio.look.json \
  --in /shop/photos --out /shop/studio-results --json \
  > /shop/studio-summary.json 2> /shop/studio-progress.log
```

The dry run checks the look, parameters, paths and input file metadata without
decoding images, starting workers or creating output. `planned` means a file
passed these prechecks. Its contents and the look’s image checks are evaluated in
the real run. Supply the same optional flags on both commands.

The run reads PNG, JPEG and WebP. Symlinks, unsupported files and photos that fail
checks get `needs-check` rows and processing continues. The command uploads no
photos and sends no provider requests. A look that needs a subject can use the
installed local SAM runtime. The optional local IS-Net fallback can download its
pinned model on first use. Set `GIMPSHOP_LOCAL_OBJECT_MODEL=off` before both
commands if the session must avoid that download.

With `--json`, stdout is one JSON object and stderr carries progress and fatal
errors. Keep `npm --silent` so npm does not add its own banner. Read the counts and
`photos` array. Each row has `source` relative to `--in`, `status` and `reason`.
`outputPath` is the verified PNG path relative to `--out`, or `null` when no
complete pair was delivered. Only use `written` rows as batch output.
`needs-check/` contains review drafts with both a PNG and editable `.gimpshop`
project where the method produced a candidate. The full `receipt.json` has all
output hashes and reasons. `exceptions.json` lists the failed checks.

Use `--allow-smaller` to try one smaller frame at the same aspect ratio when enlargement is the
only failed check. Successful fallback rows record the actual dimensions and `smaller-frame`.
`exceptions.json` groups holds by reason and suggests the next action. Open `needs-check.html`
to inspect each held photo. `--escalate --image-cost-micros N` plans requests for possible or
confirmed on-product text overlays. Adding `--yes` writes `engine-queue.json` locally.

| Exit | Meaning |
| --- | --- |
| 0 | All photos were written, or all files passed dry-run prechecks. |
| 2 | The summary includes photos that need a check. Read their reasons and keep the successful rows. |
| 1 | Invocation failed validation or the run could not finish. Read stderr and inspect the output directory before retrying. |

To continue an interrupted run, use the same command, input and output with
`--resume`. Keep the look, parameters, auxiliary inputs, `--allow-smaller` setting, and runtime settings
the same. The CLI verifies already journaled sources and outputs, retains their
completed verdicts and continues unfinished photos. A temporary failure, such as
a local model being unavailable, can be retried. The receipt and review reports
reflect the latest verified journal state. `resumed` counts the journaled
photos reused. A file written before its journal row is reused if its bytes
match the regenerated output. If bytes conflict, start a new `--out` without
`--resume`. Use a new directory when changing inputs or settings, too. Run one
writer at a time against an output directory.
