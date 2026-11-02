# Experimental Gemini ORIGINAL Native Detail

Read `AGENTS.md` and `PLAN.md` first. Baseline is published
`0c6ba072ecc1dd15dd73089a1f1a966a2f883511`. This is a Node-only experiment;
there is no service, browser, model-contract or production-default integration.
The adapter, context helper and focused tests have one owner. The experiment/API
packet owner separately freezes sharing, source assets, prompt and accounting
before any dispatch. This implementation is not permission to dispatch.

## Boundary and API

`createExperimentalGeminiOriginalDetailImageService` in
`scripts/generalImageWorker/geminiImageService.ts` uses the same Interactions
transport, target/mask builder, one-image JPEG geometry validation, decoder and
protected-pixel/alpha restoration as `createGeminiImageService`. It advertises
`gemini-image-jpeg-original-detail-v1`, allows only the existing 1K carrier and
retains the existing minimum reservation and all existing response/tool bounds.
The ordinary constructor and its 1K/2K revisions remain unchanged.

The image request must also name the exact experimental Gemini model, revision
and configured cap in its imageService descriptor; omitted or legacy target-only
provenance refuses before dispatch. The experimental options add exactly one `originalDetail` data record:

- `sharing: 'reviewed-original-native-detail'`, `taskId`, `intentEpoch`;
- `targetPixelSha256`, `maskPixelSha256` (explicit null only for no mask), and
  `originalSourceSha256`, all raw native RGBA SHA256, not compressed-file hashes;
- `original: {width,height,rgbaBase64}`, within the existing source pixel limit;
- `targetRectInOriginal` and `detailRectInOriginal`, exact integer native rectangles.

The detail is wholly inside the target rectangle and ORIGINAL, with each edge at
most 512 pixels. Target rectangle dimensions equal the actual request source.
Full ORIGINAL pixels are verified and a canonical native PNG crop is prepared
without resizing, padding, collage or caller-supplied PNG/URL/path. Only the crop,
source identity/dimensions and immutable binding facts remain in the prepared
context; decoded scratch buffers are zeroed. Target/mask/task/epoch mismatch
refuses as input/notSent before image dispatch, with no target-only fallback.
Bound request fields are rechecked after catalog, response and decoder awaits.
Stop keeps the existing AbortSignal behavior.

After the unchanged target and optional mask parts, the experimental request
appends exactly a read-only identity-reference text part and one native PNG image
part (`type:image`, `mime_type:image/png`, `data:base64`). The text describes native
ORIGINAL coordinates, target-local coordinates and the carrier coordinates
computed from the actual builder offset. Reference pixels do not extend the edit
mask or become a second output. No public result/authority fields are added.

## Office Mapping and Sharing Review

For the proposed Office experiment, ORIGINAL is 1200 × 913 and the actual parent
native target is its 1200 × 640 top crop, not a 100 × 280 target. Pass that raw
native target with `targetRectInOriginal={x:0,y:0,width:1200,height:640}`. The
existing builder derives the 1376 × 768 carrier at offset `(88,64)`.
`detailRectInOriginal={x:550,y:180,width:180,height:180}` therefore maps to native
target-local `(550,180)` and carrier `(638,244)`, with no scaling.

The old external harness prepacked the target carrier. Its 1376 × 768 source must
not be paired with the native 1200 × 640 target rectangle. The packet owner must
freeze the derived native target/mask hashes and exact outbound carrier/crop PNGs
from actual retained assets. Old prose claiming only target+mask are shared or
that references remain local is false for this experiment and must be replaced
in the reviewed packet. The adapter does not interpret or rewrite prompt prose.

Google documents multiple image inputs in its image-generation guide:
https://ai.google.dev/gemini-api/docs/image-generation#use-up-to-14-reference-images
This experiment retains the existing Interactions endpoint and image parts;
it does not migrate transport or qualify semantic identity fidelity.

## Focused Qualification

Run the new `geminiImageService.originalDetail.test.ts` and existing adapter tests,
then scripts typecheck, changed-file ESLint and diff checks. Cover exact first
parts/default compatibility; one appended image; native PNG pixels and mapping;
task/epoch/target/mask/ORIGINAL substitution; unsupported rectangles/extra-image
fields/URLs; immutable preparation and await mutation; strict response/restoration.
No broad suite, build, browser, native inference or provider API runs belong to
this implementation slice. No real-case efficacy, actual provider token usage or
additional budget is established by mock transport qualification.
