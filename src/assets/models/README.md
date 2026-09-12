# Bundled local segmentation model

`selfie_multiclass_256x256.tflite` is a bundled browser asset for the Local
Segmentation Mask review tool. It is used only for in-browser, same-origin
LiteRT inference. The application does not send the model, source image pixels,
model inputs, logits, candidate masks, or accepted masks to a provider.

## Provenance and integrity

- Upstream source: <https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite>
- Download recorded: 2026-07-31
- Size: 16,371,837 bytes
- SHA-256: `c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0`
- Attribution/license classification: the MediaPipe model card identifies the
  model as Apache-2.0. See the adjacent
  [LICENSE](./selfie_multiclass_256x256.LICENSE.txt) provenance notice and the
  [Apache License 2.0 text](https://www.apache.org/licenses/LICENSE-2.0).

To verify the checked-in asset on macOS, run:

```sh
shasum -a 256 src/assets/models/selfie_multiclass_256x256.tflite
```

The output must match the SHA-256 above. The lazy runtime checks the fetched byte length and
SHA-256 before it compiles the model, and rejects a mismatched same-origin response.

The model is an aid for a human-reviewed mask candidate. It is not a guarantee
of segmentation accuracy, fitness for a particular image, or suitability for
secure redaction. Background inversion is limited to the reviewed Regional Blur
V4 workflow; use Opaque Cover for sensitive information.

LiteRT runtime files are separately served from the same-origin `litert-wasm/` path. Browser cache
behavior, storage availability, and the success of that same-origin transfer depend on the browser
and device.
