# A Second Outline for Batch Photos

Optional, for the command line only. When a batch run cannot outline a product and has no picture of it,
a second model on your computer can draw the outline. The picture it leads to is something to look at, never
a finished one: the photo stays held until you accept its picture on the review sheet.

The object model Method already uses (IS-Net) gets such a second try without any setup, but only where a busy
scene or something that looks like a person kept it from being used. The model below is asked first when you
set it up, and about more photos. The browser editor does neither.

## What you need

- About 7 GB of free memory while it runs, and about 5 seconds for each photo it is asked about.
- A Python with `numpy` and `onnxruntime` (tested with onnxruntime 1.32.0 on an Apple silicon Mac).
- The model file: BiRefNet V2 lite, 16-bit ONNX, 72,118,460 bytes. This project does not include it or
  download it.

| | |
|---|---|
| Published at | `ZhengPeng7/BiRefNet-V2_lite-DIS5K` on Hugging Face, file `onnx/model_fp16.onnx` |
| SHA-256 | `e43369393a48ff4fd4d3ece9bc5fb42fab89a94777a2115787edae3b87891a31` |
| Licence | MIT, and the DINOv3 License as well, because the model is built on Meta's DINOv3 weights. Both texts are beside the file; read them before you use or share it. |

A file with another size or SHA-256 is refused.

## Turn it on

Add both settings to `~/.config/gimpshop/engine.json`, as absolute paths:

```json
{
  "outline-python": "/opt/outline/venv/bin/python",
  "outline-weights": "/opt/outline/model_fp16.onnx"
}
```

`npm run automation:agent-preflight -- --pipelines` says whether both paths exist. Then run the same
command as before. A release that was already finished tries only the photos that need it.

If the model cannot run, the command says why in one line, the report repeats it, and the run finishes
as it would have without the model. The next run tries again.

## What it does

`npm run catalogue:release` asks about a photo only when the saved Look held it because its own outline failed, there
is no other reason, and there is no picture. It leaves alone photos held for text or a logo, products the
photo cuts off, photos with their own transparency, and a held picture you have already accepted.

The photo then goes through the Look again with the new outline. If the Look's checks pass, the row's
`draft` in `report.json` becomes that picture (`stage: "second-outline"`), and `secondOutline` on the row says what to check. If
they do not, the row keeps the draft it had. The report's own `secondOutline` lists every photo asked
about. Outlines and pictures are in the `second-outline` folder.

`npm run method -- run` does the same and writes `second-outline.json` beside `receipt.json`. In the
receipt those photos stay held.

Look at each picture beside its original. In our tests on 72 photos from other shops, one of the twelve pictures it led to
had holes in the product, and every automatic check had passed it.

## Turn it off

Remove both settings. The next run shows the drafts it showed before.
`GIMPSHOP_LOCAL_OBJECT_MODEL=off` turns IS-Net off everywhere, also for this. You can delete the model file and
the `second-outline` folders.
