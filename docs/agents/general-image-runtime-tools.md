# Operating the General Image Runtime

The image loop composes existing native editor operations, SAM, isolated Python,
optional image services and reviewed methods. Installation, actual execution,
visual acceptance and Keep are separate facts. Start with the
[ordinary task workflow](../manual/automation-recipes.md#optional-general-image-task)
and [native SAM setup](../SAM_LOCAL_SETUP.md).

## Choose tools from the task evidence

| Need | Existing path | Evidence to retain |
| --- | --- | --- |
| Locate an object or part | Native SAM on admitted ORIGINAL or accepted CURRENT pixels | Actual inference, source identity and inspected region overlay |
| Measure or compose pixels | Bounded Python in the isolated container | Program, admitted inputs, actual outcome and protection measurements |
| Retain editability | Native adjustments or checked native composition | Admitted source/region and Keep/Undo transaction |
| Synthesize missing content | Explicitly enabled image service | Recipient/sharing, actual response, allowance and independent visual review |
| Reuse an approach | Reviewed method with exact inputs and parameters | Actual method lineage and a fresh candidate review |

For a composite, establish foreground support and a credible replacement background
before solving. Matting estimates alpha and foreground color; it cannot repair a bad
background field. Inspect source, candidate and native details. Outside-mask and
alpha preservation do not establish scene quality. A clipped shadow or appendage
requires a revised plan within existing permission, not automatic permission expansion.

## Configure an exact optional image

Keep the default runtime tag unchanged. The
[matting runtime notes](../../runtime/general-image-worker/README.matting.md) and
[bounded toolkit contract](../../.codex/gia-bounded-image-toolkit.md) define helper
contracts and recorded installation evidence. A new image or architecture needs
its own actual execution evidence under the existing 30-second, 512-MiB,
networkless, read-only, non-root limits before being advertised as qualified.
`automation:image-worker:qualify` targets the default image; it does not qualify
an arbitrary `--docker-image`.

Inspect the selected image through the same local socket the worker will use:

```sh
docker --host "unix://$HOME/.colima/gimpshop-image-agent/docker.sock" \
  image inspect --format '{{.Id}}' 'QUALIFIED_IMAGE_TAG_OR_ID'
```

Prepare a local JSON file with exactly these fields, substituting the immutable
image ID from the reviewed execution record:

```json
{
  "imageId": "sha256:<64 lowercase hexadecimal characters>",
  "revision": "bounded-image-toolkit-v1"
}
```

Use `pymatting-cf-ml-v1` for the legacy matting-only descriptor. The toolkit revision
requires its complete fixed helper set and retains the original matting revision.
Writing this configuration neither performs qualification nor establishes quality.
With credentials supplied through normal local secret management and the exact
app origin known, start the worker:

```sh
npm run automation:image-worker -- \
  --docker-socket "$HOME/.colima/gimpshop-image-agent/docker.sock" \
  --origin http://127.0.0.1:5173 \
  --docker-image 'sha256:REPLACE_WITH_QUALIFIED_IMAGE_ID' \
  --qualified-python-tools /absolute/persistent/path/qualified-python-tools.json
```

Use fixed port 48732 exclusively; stop the current worker before replacing it.
Omitting these flags retains default behavior. Invalid qualification JSON refuses
startup; an actual image mismatch suppresses helper discovery. Only an admitted,
live ordinary planner receives the matched descriptor. Critics, copied JSON and
stale intents cannot claim it. [Tool discovery](general-image-tool-discovery.md)
describes the Node-only boundary. Masks, budgets, provider grants and browser
execution authority remain unchanged.

## Compose the bounded primitives

| Helper | Contract and practical limit |
| --- | --- |
| `matte_foreground` | Finite normalized float32/float64 RGB plus exact `0 / 0.5 / 1` trimap; 3–256 pixels per edge, 1–8,192 unknown pixels and both anchor classes. Returns internal alpha, foreground, unknown count and revision. Source evidence must justify anchors. |
| `compose_foreground_background` | Linear foreground/background mixture over explicit boolean composition support inside allowed support; restores exact source outside permission and source document alpha everywhere. At most 1,024 pixels per edge and 262,144 pixels total. Input masks do not authenticate permission. |
| `warp_perspective_rgba` | Transparent planar artwork using an explicit TL/TR/BR/BL quad; source and output each at most 2,048 pixels per edge and 1,048,576 pixels total. No curved-surface, lighting or occlusion solution. Prefer native editable placement when suitable. |
| `recolor_preserving_luminance` | Explicit diffuse source/reference sample masks guide color transfer while retaining source luminance detail; at most 1,024 pixels per edge, 262,144 edited pixels and 16–65,536 pixels per sample. No weave, reflectance or hidden-geometry transfer. Prefer native adjustments for ordinary color edits. |

Exact signatures and refusal conditions live at the function declarations. Matting
alpha is an internal mixture weight, never document opacity or permission. Keep
float estimates inside the isolated calculation; diagnostic PNGs are display data.
Compose in linear light using an explicitly mapped, complete background, then retain
source-core, permission and document-alpha checks. All generated Python stays inside
Docker, without host execution or runtime package installation.

A warped label is artwork rather than an accepted scene. A recolored chair does not
establish that replacement fabric was applied. Record source/reference correspondence,
actual helper calls and resulting pixels, then review the requested outcome.

## Interpret retained findings and recover evidence

Prior reviews recorded a useful Office alpha/foreground diagnostic with plausible
color decontamination, but no repaired scene. They also recorded a failed
ORIGINAL-detail image-service attempt despite exact protected-pixel checks.
`createExperimentalGeminiOriginalDetailImageService` remains an opt-in Node
experiment with one explicitly reviewed native detail and a 1K carrier; see its
[contract](../../.codex/gia-experimental-original-detail-image.md). Neither recorded
outcome proves superiority or general scene quality.

The reboot recovery found the original temporary experiment directories unavailable.
Committed specs and prior review records preserve descriptions and some hashes;
they do not restore missing image bytes or make those receipts available for a fresh
audit. Distinguish a recorded prior observation from currently accessible evidence.
A ready SAM process is not a segmentation call, a controlled helper run is not
ordinary autonomous planner choice, and an unreviewed candidate is not accepted
CURRENT input. Financial holds are not invoice charges.

Fresh persistent evidence now separately confirms that the exact toolkit image
survived and executed the controlled chair recolor and planar-artwork programs;
see [runtime recovery](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/runtime/RECOVERY.json>).
A fresh PSD save/reopen/subtitle-revision cycle also received
[independent artifact review](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/psd-review/FRESH-ARTIFACT-REVIEW.md>)
for its single-line Arial poster. These runs do not restore lost historical
artifacts or establish autonomous editor execution, general scene quality or
broader typography. The fresh PSD source photograph differs from the old input.

For this recovery, keep new evidence under
`/Users/josenunez/Projects/Photo Editor Research/20261102-recovery/<experiment>/`.
The API owner may use a separate persistent accounting directory and link it from
that root. For later work, choose an explicit persistent experiment root before
execution; a retained worktree's `.artifacts/retained/<experiment>/` is another
option when its lifetime is assured. Record the absolute location, source commit,
input/program/output hashes, immutable runtime image, actual calls, review status
and limitations. Keep originals, failures,
receipts and independent reviews together; do not commit credentials. `/tmp` may be
scratch space, but never the sole retained copy. A Git commit preserves tracked code,
not untracked artifacts or installed Docker images. Before relying on an old result,
confirm its files still exist and match the recorded hashes. Missing evidence requires
recovery or a separately authorized fresh experiment; do not reconstruct a receipt
from an old summary.

The Astra continuation and recovery remain in progress. The owner prohibited code
tests and automated checks: no unit/browser suites, typecheck, lint, docs checks or
builds are run for this documentation recovery. Historical qualification remains
bound to its recorded revision; actual image experiments do not replace deferred checks.
