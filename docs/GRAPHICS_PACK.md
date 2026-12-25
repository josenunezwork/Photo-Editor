# Every picture at every size

`graphics:pack` takes a list of finished pictures and a list of sizes, and makes each picture at each exact size. The
whole picture is always kept: it is made smaller until it fits, set in the middle, and the rest is white. Nothing is
cropped or enlarged, and nothing leaves this computer. The other command-line tools are in
[Batch tools](BATCH_TOOLS.md).

```sh
npm run graphics:prepare -- folder ~/work/finished --size square=1080x1080 --size wide=1200x628 --out ~/work/sizes --approved-srgb-white
npm run graphics:pack -- --manifest ~/work/sizes/manifest.json --out ~/work/delivery
npm run graphics:pack -- --verify ~/work/delivery
```

`graphics:prepare` writes the list (`manifest.json`) for you, and `review.txt`, which names the pictures that will not
work and why. Open `proof.html` in the delivery folder to see each result beside its original. `--verify` checks a
delivery again later: every file still there, not one byte changed.

## The manifest

Write it yourself when the pictures lie in different places or a program makes the list:

```json
{
  "schemaVersion": 1,
  "assets": [
    { "id": "Spring hero", "path": "masters/hero.jpg", "sha256": "…", "approved": true, "colorSpace": "srgb",
      "attribution": "Own photo" }
  ],
  "targets": [
    { "id": "Site square", "width": 800, "height": 800, "background": "white" },
    { "id": "Banner", "width": 1200, "height": 628, "background": "white" }
  ]
}
```

- `path` starts at the folder the manifest is in, or is a full path. `sha256` comes from `shasum -a 256 FILE`; a
  picture that has changed since is left out.
- `"approved": true` is your word that somebody looked at the picture, `"colorSpace": "srgb"` that its colors are
  standard sRGB. The tool cannot tell either by itself.
- `attribution` may be left out. No other fields are allowed.

## What it takes, and limits

- PNG with 8 bits a channel, or an ordinary (baseline) JPEG. Pictures with a color profile, camera data (EXIF) or
  animation are refused, because their colors or direction could come out wrong. `studio:camera` turns camera JPEGs into
  plain PNGs.
- See-through places become white.
- Up to 200 pictures, 32 sizes and 1,000 results in one go. A picture may have 32 MB, 8,192 pixels a side and 16
  megapixels; a result 4,096 pixels a side and 8 megapixels.
- A picture smaller than the size you ask for is held, with the reason. `--allow-held` at the first command makes the
  rest.
- The command ends with 0 when everything was made, 2 when some were held, 1 when it stopped or refused.
