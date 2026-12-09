"""Pillow encoder for the two corpus formats the stock CLIs cannot write exactly.

Usage:
  pilEncode.py cmyk-jpeg <width> <height> <raw CMYK ink bytes> <out.jpg>
  pilEncode.py gif <width> <height> <raw index bytes> <raw 768-byte palette> <out.gif>
  pilEncode.py version
"""
import sys

from PIL import Image, __version__


def main(argv: list[str]) -> None:
    mode = argv[1]
    if mode == 'version':
        print(__version__)
        return
    for path in argv[4:]:
        if 'holdout' in path.lower() or 'heldout' in path.lower():
            raise SystemExit('refused held-out path')
    width, height = int(argv[2]), int(argv[3])
    with open(argv[4], 'rb') as handle:
        raw = handle.read()
    if mode == 'cmyk-jpeg':
        # Pillow writes CMYK with the Adobe APP14 marker and Adobe's inverted sample convention.
        Image.frombytes('CMYK', (width, height), raw).save(argv[5], 'JPEG', quality=95, subsampling=0)
    elif mode == 'gif':
        with open(argv[5], 'rb') as handle:
            palette = handle.read()
        image = Image.frombytes('P', (width, height), raw)
        image.putpalette(palette)
        image.save(argv[6], 'GIF', optimize=False)
    else:
        raise SystemExit('unknown mode ' + mode)


if __name__ == '__main__':
    main(sys.argv)
