# Old specifications that the code still names

Work orders and their reports are not kept in the repo; [docs/README.md](../docs/README.md) names the commit
that has them all. These four stay because a comment in today's code sends its reader to them:

| Page | Read it for | Named by |
| --- | --- | --- |
| [cr7-circle-it.md](cr7-circle-it.md) | Why a mask's row order is carried through a readback unchanged | `src/engine/Compositor.ts` |
| [cp0-contracts-and-decisions.md](cp0-contracts-and-decisions.md) | How many clauses one request to Ask may carry | `src/lib/automation/agent/creativePartner/intentCompiler.ts` |
| [cp2-runtime-and-capabilities.md](cp2-runtime-and-capabilities.md) | Where the limits of a proposed value came from | `src/lib/automation/agent/creativePartner/replyLine.ts` |
| [gia-sam-cross-check.md](gia-sam-cross-check.md) | Why a labelled box also asks the cutout model by name | `scripts/generalImageWorker/service.ts` |

They describe the plan of their day. Where one differs from the code, the code is right, and links in them can lead
to pages that are only in git now.

When a specification has done its work, move the sentence that matters into a comment or a living page and remove the
file. `npm run docs:check` fails when a page in this folder has no row here.
