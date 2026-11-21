# FSRCNN ×4 super-resolution model

GIMPshop Web uses this 45,756-byte LiteRT model to estimate luminance detail on
the device. It uses the pretrained FSRCNN ×4 weights published by Saafke under
[Apache-2.0](./fsrcnn-x4-160.LICENSE.txt). The converted model retains the
upstream weights and fixes the input size for bounded, overlapping tiles.

- [Upstream graph and weights](https://github.com/Saafke/FSRCNN_Tensorflow/blob/6a4812c4ef1c4f5947d79beafa32a05a6eb4a94d/models/FSRCNN_x4.pb)
- Upstream SHA-256 `5c68d18db561aed8ead4ffedf1b897ea615baaf60ebf6c35f8e641f8fa4a21bf`
- Converted SHA-256 `567638b215ac331ba47adca201618471e298520b8a7a8760e970e60fbc06a428`

The TensorFlow 2.19.0 conversion imports the frozen GraphDef into a
`tf.function`, mapping `IteratorGetNext:0` to a float32 tensor of shape
`[1, 160, 160, 1]` and returning `NHWC_output:0`. The default
`tf.lite.TFLiteConverter.from_concrete_functions` emits the graph without
quantization, custom operators or runtime dependencies beyond LiteRT.
